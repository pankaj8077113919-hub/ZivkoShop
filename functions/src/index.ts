import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import * as admin from 'firebase-admin';
import { onRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { defineSecret } from 'firebase-functions/params';
import { z } from 'zod';

admin.initializeApp();
const db = admin.firestore();

const ZIVKO_WEBHOOK_SECRET = defineSecret('ZIVKO_WEBHOOK_SECRET');

async function appendAuditLog(entry: {
  actor: string;
  module:
    | 'zivkoFestivalEngine'
    | 'zivkoCampaignScheduler'
    | 'zivkoOrderEngine'
    | 'zivkoRiskGuard';
  action: string;
  entityId: string;
  summary: string;
}): Promise<void> {
  const id = `aud_${randomUUID()}`;
  await db.collection('audit_logs').doc(id).set({
    id,
    ...entry,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    immutable: true,
  });
}

/* -------------------------------------------------------------------------- */
/*  1. Scheduled Festival Theme & 20-Day Campaign Auto-Activation / Expiry     */
/* -------------------------------------------------------------------------- */

export const zivkoFestivalCampaignScheduler = onSchedule(
  {
    schedule: 'every 15 minutes',
    region: 'asia-south1',
    timeZone: 'Asia/Kolkata',
  },
  async () => {
    const now = admin.firestore.Timestamp.now();
    const nowMs = now.toMillis();

    // Activate or expire festival_themes using server timestamps
    const festSnap = await db.collection('festival_themes').get();
    for (const docSnap of festSnap.docs) {
      const data = docSnap.data();
      const startMs = Date.parse(String(data.startsAt ?? ''));
      const endMs = Date.parse(String(data.endsAt ?? ''));
      if (Number.isNaN(startMs) || Number.isNaN(endMs)) continue;

      const shouldBeActive = nowMs >= startMs && nowMs <= endMs;
      if (data.active !== shouldBeActive) {
        await docSnap.ref.update({
          active: shouldBeActive,
          updatedBy: 'zivkoFestivalEngine',
          updatedAt: now,
        });
        await appendAuditLog({
          actor: 'scheduler',
          module: 'zivkoFestivalEngine',
          action: shouldBeActive ? 'FESTIVAL_ACTIVATED' : 'FESTIVAL_EXPIRED',
          entityId: docSnap.id,
          summary: `${data.title ?? docSnap.id} transitioned to active=${shouldBeActive}`,
        });
      }
    }

    // Enforce 20-day max campaign ceiling and auto-expire campaigns
    const campSnap = await db.collection('campaigns').get();
    for (const docSnap of campSnap.docs) {
      const data = docSnap.data();
      const startMs = Date.parse(String(data.startsAt ?? ''));
      const rawEndMs = Date.parse(String(data.endsAt ?? ''));
      if (Number.isNaN(startMs) || Number.isNaN(rawEndMs)) continue;

      const cappedEndMs = Math.min(rawEndMs, startMs + 20 * 24 * 60 * 60 * 1000);
      const shouldBeActive = nowMs >= startMs && nowMs <= cappedEndMs;

      if (data.active !== shouldBeActive) {
        await docSnap.ref.update({
          active: shouldBeActive,
          updatedAt: now,
        });
        await appendAuditLog({
          actor: 'scheduler',
          module: 'zivkoCampaignScheduler',
          action: shouldBeActive ? 'CAMPAIGN_ACTIVATED' : 'CAMPAIGN_EXPIRED',
          entityId: docSnap.id,
          summary: `Campaign ${docSnap.id} transitioned to active=${shouldBeActive}`,
        });
      }
    }

    // Release expired stock_reservations older than 15 minutes
    const expiredRes = await db
      .collection('stock_reservations')
      .where('status', '==', 'held')
      .where('expiresAt', '<', now.toDate().toISOString())
      .limit(100)
      .get();

    for (const resDoc of expiredRes.docs) {
      await db.runTransaction(async (tx) => {
        const fresh = await tx.get(resDoc.ref);
        if (!fresh.exists || fresh.data()?.status !== 'held') return;
        const r = fresh.data()!;
        const productRef = db.collection('products').doc(String(r.productId));
        const prodSnap = await tx.get(productRef);
        if (prodSnap.exists) {
          const variants = Array.isArray(prodSnap.data()?.variants) ? [...prodSnap.data()!.variants] : [];
          const idx = variants.findIndex((v: { variantId?: string }) => v.variantId === r.variantId);
          if (idx >= 0) {
            variants[idx] = { ...variants[idx], stock: Number(variants[idx].stock ?? 0) + Number(r.quantity ?? 0) };
            tx.update(productRef, { variants });
          }
        }
        tx.update(resDoc.ref, { status: 'released', releasedAt: now });
        const movRef = db.collection('inventory_movements').doc(`mov_${randomUUID()}`);
        tx.set(movRef, {
          sku: r.sku,
          delta: Number(r.quantity ?? 0),
          reason: 'release',
          referenceId: r.masterOrderId,
          createdAt: now,
        });
      });
    }
  }
);

/* -------------------------------------------------------------------------- */
/*  2. Atomic Multi-Vendor Checkout + Stock Reservation + Seller Order Split   */
/* -------------------------------------------------------------------------- */

const CheckoutInputSchema = z.object({
  idempotencyKey: z.string().min(8).max(120),
  customerName: z.string().min(2).max(80),
  customerPhone: z.string().regex(/^\d{10}$/),
  addressLine: z.string().min(5).max(200),
  pincode: z.string().regex(/^\d{6}$/),
  paymentMethod: z.enum(['UPI', 'CARD', 'NETBANKING', 'COD']),
  couponCode: z.string().optional(),
  items: z
    .array(
      z.object({
        productId: z.string().min(2),
        variantId: z.string().min(2),
        size: z.string().min(1),
        quantity: z.number().int().min(1).max(10),
      })
    )
    .min(1)
    .max(20),
});

export const zivkoCreateAtomicOrder = onRequest({ region: 'asia-south1', cors: true }, async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const parsed = CheckoutInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid checkout payload', details: parsed.error.flatten() });
    return;
  }

  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  let uid: string;
  try {
    const decoded = await admin.auth().verifyIdToken(authHeader.slice(7));
    uid = decoded.uid;
  } catch {
    res.status(401).json({ error: 'Invalid identity token' });
    return;
  }

  const payload = parsed.data;

  // Duplicate payment / order idempotency guard
  const existingSnap = await db
    .collection('orders')
    .where('userId', '==', uid)
    .where('idempotencyKey', '==', payload.idempotencyKey)
    .limit(1)
    .get();

  if (!existingSnap.empty) {
    res.status(200).json({ reused: true, order: existingSnap.docs[0].data() });
    return;
  }

  const masterOrderId = `ZKO-${Date.now()}-${randomUUID().slice(0, 6).toUpperCase()}`;
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  try {
    const createdOrder = await db.runTransaction(async (tx) => {
      let subtotal = 0;
      const bySeller = new Map<string, { sellerId: string; sellerName: string; sellerCity: string; items: unknown[] }>();

      for (const item of payload.items) {
        const prodRef = db.collection('products').doc(item.productId);
        const prodSnap = await tx.get(prodRef);
        if (!prodSnap.exists) {
          throw new Error(`Product ${item.productId} not found`);
        }
        const prod = prodSnap.data()!;
        const variants = Array.isArray(prod.variants) ? [...prod.variants] : [];
        const vIdx = variants.findIndex((v: { variantId?: string }) => v.variantId === item.variantId);
        if (vIdx < 0) {
          throw new Error(`Variant ${item.variantId} unavailable`);
        }
        const variant = variants[vIdx];
        if (Number(variant.stock ?? 0) < item.quantity) {
          throw new Error(`Insufficient stock for ${variant.sku}`);
        }

        // Decrement stock atomically and log reservation + movement
        variants[vIdx] = { ...variant, stock: Number(variant.stock) - item.quantity };
        tx.update(prodRef, { variants });

        const resRef = db.collection('stock_reservations').doc(`res_${randomUUID()}`);
        tx.set(resRef, {
          reservationId: resRef.id,
          masterOrderId,
          productId: item.productId,
          variantId: item.variantId,
          sku: variant.sku,
          quantity: item.quantity,
          expiresAt,
          status: payload.paymentMethod === 'COD' ? 'committed' : 'held',
        });

        const movRef = db.collection('inventory_movements').doc(`mov_${randomUUID()}`);
        tx.set(movRef, {
          sku: variant.sku,
          delta: -item.quantity,
          reason: payload.paymentMethod === 'COD' ? 'commit' : 'reserve',
          referenceId: masterOrderId,
          createdAt: new Date().toISOString(),
        });

        const unitPrice = Number(variant.price);
        const lineTotal = unitPrice * item.quantity;
        subtotal += lineTotal;

        const seller = prod.seller ?? { sellerId: 'unknown', name: 'Zivko Seller', city: 'India' };
        if (!bySeller.has(seller.sellerId)) {
          bySeller.set(seller.sellerId, {
            sellerId: seller.sellerId,
            sellerName: seller.name,
            sellerCity: seller.city,
            items: [],
          });
        }
        bySeller.get(seller.sellerId)!.items.push({
          productId: item.productId,
          variantId: item.variantId,
          sku: variant.sku,
          title: prod.title,
          colorName: variant.colorName,
          size: item.size,
          quantity: item.quantity,
          unitPrice,
          lineTotal,
        });
      }

      const deliveryFee = subtotal >= 499 ? 0 : 49;
      const totalAmount = subtotal + deliveryFee;

      const sellerOrderIds: string[] = [];
      for (const [sellerId, group] of bySeller.entries()) {
        const soId = `${masterOrderId}-${sellerId.slice(-4).toUpperCase()}`;
        sellerOrderIds.push(soId);
        tx.set(db.collection('seller_orders').doc(soId), {
          sellerOrderId: soId,
          masterOrderId,
          customerId: uid,
          sellerId,
          sellerName: group.sellerName,
          sellerCity: group.sellerCity,
          status: payload.paymentMethod === 'COD' ? 'confirmed' : 'pending_payment',
          items: group.items,
          createdAt: new Date().toISOString(),
        });
      }

      const masterDoc = {
        masterOrderId,
        userId: uid,
        idempotencyKey: payload.idempotencyKey,
        customerName: payload.customerName,
        customerPhone: payload.customerPhone,
        addressLine: payload.addressLine,
        pincode: payload.pincode,
        paymentMethod: payload.paymentMethod,
        paymentStatus: payload.paymentMethod === 'COD' ? 'cod_due' : 'pending',
        status: payload.paymentMethod === 'COD' ? 'confirmed' : 'pending_payment',
        subtotal,
        deliveryFee,
        totalAmount,
        sellerOrderIds,
        createdAt: new Date().toISOString(),
      };

      tx.set(db.collection('orders').doc(masterOrderId), masterDoc);
      return masterDoc;
    });

    await appendAuditLog({
      actor: uid,
      module: 'zivkoOrderEngine',
      action: 'ORDER_CREATED_ATOMIC',
      entityId: masterOrderId,
      summary: `Master order created with ${createdOrder.sellerOrderIds.length} vendor splits`,
    });

    res.status(201).json({ order: createdOrder });
  } catch (err) {
    res.status(409).json({ error: err instanceof Error ? err.message : 'Checkout conflict' });
  }
});

/* -------------------------------------------------------------------------- */
/*  3. Webhook-Only Payment Confirmation (HMAC-SHA256 Verified)                */
/* -------------------------------------------------------------------------- */

export const zivkoPaymentWebhook = onRequest(
  { region: 'asia-south1', secrets: [ZIVKO_WEBHOOK_SECRET] },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).send('Method Not Allowed');
      return;
    }

    const signature = String(req.headers['x-zivko-signature'] ?? '');
    const secret = ZIVKO_WEBHOOK_SECRET.value();
    const rawBody = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(req.body);
    const expected = createHmac('sha256', secret).update(rawBody).digest('hex');

    const sigBuf = Buffer.from(signature, 'utf8');
    const expBuf = Buffer.from(expected, 'utf8');
    if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
      res.status(401).send('Invalid webhook signature');
      return;
    }

    const { eventId, masterOrderId, paymentReference, status } = req.body as {
      eventId: string;
      masterOrderId: string;
      paymentReference: string;
      status: 'captured' | 'failed';
    };

    const eventRef = db.collection('payment_events').doc(eventId);
    const already = await eventRef.get();
    if (already.exists) {
      res.status(200).json({ duplicate: true });
      return;
    }

    await db.runTransaction(async (tx) => {
      tx.set(eventRef, { eventId, masterOrderId, paymentReference, status, receivedAt: new Date().toISOString() });
      const orderRef = db.collection('orders').doc(masterOrderId);
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists) return;

      if (status === 'captured') {
        tx.update(orderRef, {
          paymentStatus: 'paid',
          paymentReference,
          status: 'confirmed',
          webhookVerifiedAt: new Date().toISOString(),
        });
      } else {
        tx.update(orderRef, { paymentStatus: 'failed' });
      }
    });

    await appendAuditLog({
      actor: 'payment_webhook',
      module: 'zivkoRiskGuard',
      action: status === 'captured' ? 'WEBHOOK_PAYMENT_VERIFIED' : 'WEBHOOK_PAYMENT_FAILED',
      entityId: masterOrderId,
      summary: `Event ${eventId} processed via HMAC signature check`,
    });

    res.status(200).json({ ok: true });
  }
);
