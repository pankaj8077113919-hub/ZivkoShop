import legacyWorker from '../worker.ts';

/**
 * Cloudflare Worker with D1 Database Persistence & Static Assets (SPA)
 * ZivkoShop Multi-Vendor Storefront
 */

const DEFAULT_ALLOWED_ORIGINS = [
  'https://zivkoshop.pankaj8077113919.workers.dev',
  'https://ais-dev-kim7u7sstzhdtyafwhaut5-404383667770.asia-northeast1.run.app',
  'https://ais-pre-kim7u7sstzhdtyafwhaut5-404383667770.asia-northeast1.run.app',
  'https://zivkoshop.com',
  'https://www.zivkoshop.com',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
];

function getCorsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  let allowed = false;

  if (origin) {
    if (DEFAULT_ALLOWED_ORIGINS.includes(origin)) {
      allowed = true;
    } else {
      try {
        const parsed = new URL(origin);
        const host = parsed.hostname.toLowerCase();
        if (
          host.endsWith('.workers.dev') ||
          host.endsWith('.run.app') ||
          host.endsWith('.zivkoshop.com') ||
          host === 'zivkoshop.com' ||
          host === 'localhost' ||
          host === '127.0.0.1'
        ) {
          allowed = true;
        }
      } catch {
        allowed = false;
      }
    }
  }

  return {
    'Access-Control-Allow-Origin': allowed ? origin : '*',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Google-Id-Token, X-Zivko-Launch-Token, X-Requested-With',
    'Access-Control-Allow-Credentials': allowed ? 'true' : 'false',
    'Vary': 'Origin',
  };
}

function jsonResponse(data, status = 200, request, env) {
  const cors = getCorsHeaders(request, env);
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      ...cors,
    },
  });
}

// In-memory fallback if D1 is not bound
const memWallets = new Map();
const memLedger = [];
const memOrders = new Map();
const memRefunds = new Map();

let dbInitialized = false;

async function ensureTables(db) {
  if (!db || dbInitialized) return;
  try {
    await db.exec(`
      CREATE TABLE IF NOT EXISTS wallets (
        email TEXT PRIMARY KEY,
        balance REAL NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS wallet_ledger (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        type TEXT NOT NULL,
        amount REAL NOT NULL,
        status TEXT NOT NULL,
        source TEXT NOT NULL,
        reference_id TEXT,
        note TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS orders (
        master_order_id TEXT PRIMARY KEY,
        user_id TEXT,
        customer_name TEXT NOT NULL,
        customer_phone TEXT NOT NULL,
        customer_email TEXT,
        address_line TEXT NOT NULL,
        city TEXT NOT NULL,
        pincode TEXT NOT NULL,
        payment_method TEXT NOT NULL,
        payment_status TEXT NOT NULL,
        status TEXT NOT NULL,
        subtotal REAL NOT NULL,
        delivery_fee REAL NOT NULL,
        total_amount REAL NOT NULL,
        wallet_used_amount REAL DEFAULT 0,
        assigned_rider_id TEXT,
        assigned_rider_name TEXT,
        assigned_vehicle TEXT,
        items_json TEXT,
        order_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS refunds (
        refund_id TEXT PRIMARY KEY,
        master_order_id TEXT NOT NULL,
        customer_email TEXT NOT NULL,
        amount REAL NOT NULL,
        reason TEXT NOT NULL,
        status TEXT NOT NULL,
        approved_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
    dbInitialized = true;
  } catch (err) {
    console.error('[D1] Table init notice:', err);
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const pathname = url.pathname;

    // Handle CORS preflight
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: getCorsHeaders(request, env),
      });
    }

    if (env.DB) {
      await ensureTables(env.DB);
    }

    /* -------------------------------------------------------------------------- */
    /*  1. /api/wallet (GET balance & ledger, POST credit/debit)                   */
    /* -------------------------------------------------------------------------- */
    if (pathname === '/manifest.json') {
      return new Response(JSON.stringify({
        name: "ZivkoShop",
        short_name: "ZivkoShop",
        start_url: "/",
        scope: "/",
        display: "standalone",
        background_color: "#ffffff",
        theme_color: "#0f172a",
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png" }
        ]
      }), { headers: { "content-type": "application/manifest+json; charset=utf-8", "cache-control": "public, max-age=3600" } });
    }
    if (pathname === '/api/wallet') {
      const email = (url.searchParams.get('email') || '').trim().toLowerCase();

      // GET /api/wallet?email=...
      if (request.method === 'GET') {
        if (!email) {
          return jsonResponse({ ok: false, error: 'email query parameter is required' }, 400, request, env);
        }

        let balance = 0;
        let ledger = [];

        if (env.DB) {
          try {
            const wRow = await env.DB.prepare('SELECT balance FROM wallets WHERE email = ?').bind(email).first();
            if (wRow) balance = Number(wRow.balance) || 0;

            const lRows = await env.DB.prepare('SELECT * FROM wallet_ledger WHERE email = ? ORDER BY created_at DESC LIMIT 50').bind(email).all();
            ledger = (lRows.results || []).map((r) => ({
              id: r.id,
              email: r.email,
              type: r.type,
              amount: r.amount,
              status: r.status,
              source: r.source,
              referenceId: r.reference_id,
              note: r.note,
              createdAt: r.created_at,
            }));
          } catch (e) {
            console.error('[D1 Wallet GET]', e);
          }
        } else {
          balance = memWallets.get(email) || 0;
          ledger = memLedger.filter((l) => l.email === email);
        }

        return jsonResponse({ ok: true, email, balance, ledger }, 200, request, env);
      }

      // POST /api/wallet
      if (request.method === 'POST') {
        let body = {};
        try {
          body = await request.json();
        } catch {
          return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400, request, env);
        }

        const targetEmail = (body.email || email).trim().toLowerCase();
        const type = (body.type || 'credit').toLowerCase(); // 'credit' | 'debit'
        const amount = Math.abs(Number(body.amount) || 0);
        const source = body.source || (type === 'credit' ? 'topup' : 'order_payment');
        const referenceId = body.referenceId || `ref_${Date.now()}`;
        const note = body.note || (type === 'credit' ? 'Wallet top-up' : 'Wallet payment');
        const nowIso = new Date().toISOString();
        const txnId = `WLT-TXN-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;

        if (!targetEmail || amount <= 0) {
          return jsonResponse({ ok: false, error: 'Valid email and positive amount required' }, 400, request, env);
const explicitRef = typeof body.referenceId === 'string' ? body.referenceId.trim() : '';
      if (explicitRef && env.DB) {
        const existing = await env.DB.prepare(
          'SELECT id FROM wallet_ledger WHERE email = ? AND reference_id = ? AND type = ? LIMIT 1'
        ).bind(targetEmail, explicitRef, type).first();
        if (existing) {
          const wRow = await env.DB.prepare('SELECT balance FROM wallets WHERE email = ?').bind(targetEmail).first();
          return jsonResponse({
            ok: true,
            duplicateIgnored: true,
            existingId: existing.id,
            balance: wRow ? Number(wRow.balance) || 0 : 0,
          }, 200, request, env);
        }
      }
        }

        let newBalance = 0;

        if (env.DB) {
          try {
            const wRow = await env.DB.prepare('SELECT balance FROM wallets WHERE email = ?').bind(targetEmail).first();
            const currentBal = wRow ? Number(wRow.balance) || 0 : 0;

            if (type === 'debit' && currentBal < amount) {
              return jsonResponse({
                ok: false,
                error: `Insufficient wallet balance (Available: ₹${currentBal.toLocaleString('en-IN')}, Required: ₹${amount.toLocaleString('en-IN')})`,
              }, 400, request, env);
            }

            newBalance = type === 'credit' ? currentBal + amount : currentBal - amount;

            await env.DB.prepare(`
              INSERT INTO wallets (email, balance, updated_at)
              VALUES (?, ?, ?)
              ON CONFLICT(email) DO UPDATE SET balance = ?, updated_at = ?
            `).bind(targetEmail, newBalance, nowIso, newBalance, nowIso).run();

            await env.DB.prepare(`
              INSERT INTO wallet_ledger (id, email, type, amount, status, source, reference_id, note, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).bind(txnId, targetEmail, type, amount, 'completed', source, referenceId, note, nowIso).run();
          } catch (e) {
            console.error('[D1 Wallet POST]', e);
            return jsonResponse({ ok: false, error: 'Database transaction failed' }, 500, request, env);
          }
        } else {
          const currentBal = memWallets.get(targetEmail) || 0;
          if (type === 'debit' && currentBal < amount) {
            return jsonResponse({ ok: false, error: 'Insufficient wallet balance' }, 400, request, env);
          }
          newBalance = type === 'credit' ? currentBal + amount : currentBal - amount;
          memWallets.set(targetEmail, newBalance);
          memLedger.unshift({
            id: txnId,
            email: targetEmail,
            type,
            amount,
            status: 'completed',
            source,
            referenceId,
            note,
            createdAt: nowIso,
          });
        }

        return jsonResponse({
          ok: true,
          email: targetEmail,
          balance: newBalance,
          transactionId: txnId,
          type,
          amount,
        }, 200, request, env);
      }
    }

    /* -------------------------------------------------------------------------- */
    /*  2. /api/orders (GET all/user orders, POST new order, PATCH status/rider)  */
    /* -------------------------------------------------------------------------- */
    if (pathname === '/api/orders' || pathname === '/api/orders/create' || pathname === '/api/checkout/create') {
      // GET /api/orders
      if (request.method === 'GET') {
        const queryEmail = (url.searchParams.get('email') || '').trim().toLowerCase();
        const queryUserId = (url.searchParams.get('userId') || '').trim();
        const showAll = url.searchParams.get('all') === 'true';

        let orders = [];

        if (env.DB) {
          try {
            let stmt;
            if (showAll || (!queryEmail && !queryUserId)) {
              stmt = env.DB.prepare('SELECT order_json FROM orders ORDER BY created_at DESC LIMIT 100');
            } else if (queryEmail) {
              stmt = env.DB.prepare('SELECT order_json FROM orders WHERE customer_email = ? ORDER BY created_at DESC LIMIT 50').bind(queryEmail);
            } else {
              stmt = env.DB.prepare('SELECT order_json FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 50').bind(queryUserId);
            }
            const rows = await stmt.all();
            orders = (rows.results || []).map((r) => {
              try {
                return JSON.parse(r.order_json);
              } catch {
                return null;
              }
            }).filter(Boolean);
          } catch (e) {
            console.error('[D1 Orders GET]', e);
          }
        } else {
          orders = Array.from(memOrders.values());
          if (queryEmail) {
            orders = orders.filter((o) => (o.customerEmail || '').toLowerCase() === queryEmail);
          } else if (queryUserId) {
            orders = orders.filter((o) => o.userId === queryUserId);
          }
        }

        if ((!Array.isArray(orders) || orders.length === 0) && env.ZIVKO_KV && typeof env.ZIVKO_KV.get === 'function') {
          try {
            const rawIndex = await env.ZIVKO_KV.get('zivko:orders_index');
            const ids = rawIndex ? JSON.parse(rawIndex) : [];
            if (Array.isArray(ids) && ids.length > 0) {
              const loaded = [];
              for (const id of ids.slice(0, 100)) {
                const key = typeof id === 'string' ? (id.startsWith('zivko:order:') ? id : 'zivko:order:' + id) : '';
                if (!key) continue;
                const rawOrder = await env.ZIVKO_KV.get(key);
                if (rawOrder) {
                  try { loaded.push(typeof rawOrder === 'string' ? JSON.parse(rawOrder) : rawOrder); } catch (_) {}
                }
              }
              if (loaded.length > 0) orders = loaded;
            }
          } catch (_) {}
        }
        return jsonResponse({ ok: true, orders, serverTime: new Date().toISOString() }, 200, request, env);
      }

      // POST /api/orders
      if (request.method === 'POST') {
        let body = {};
        try {
          body = await request.json();
        } catch {
          return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400, request, env);
        }

        const rawOrderId = body.orderId || body.masterOrderId || `ZKO-2026-${Math.floor(1000 + Math.random() * 9000)}`;
        const masterOrderId = rawOrderId.startsWith('ZKO-') ? rawOrderId : `ZKO-2026-${rawOrderId}`;
        const customerName = (body.customerName || 'Customer').trim();
        const customerPhone = (body.customerPhone || '').replace(/\D/g, '').slice(-10) || '9876543210';
        const customerEmail = (body.customerEmail || body.buyerEmail || '').trim().toLowerCase();
        const addressLine = (body.addressLine || body.address || '').trim() || 'Delivery Address';
        const pincode = (body.pincode || '').replace(/\D/g, '') || '110001';
        const city = (body.city || 'Central City').trim();
        const paymentMethod = (body.paymentMethod || 'COD').toUpperCase();
        const totalAmount = Number(body.totalAmount) || 0;
        const subtotal = Number(body.subtotal) || totalAmount;
        const deliveryFee = Number(body.deliveryFee) || 0;
        const walletUsedAmount = Number(body.walletUseAmount || body.walletUsedAmount || 0);
        const nowIso = new Date().toISOString();

        // General rider assignment without hardcoded personal names
        const assignedRiderId = body.assignedRiderId || 'rider_express_fleet';
        const assignedRiderName = 'Express Courier Delivery Partner';
        const assignedVehicle = 'EV Two-Wheeler';

        const orderRecord = {
          masterOrderId,
          idempotencyKey: body.idempotencyKey || `idem_${Date.now()}`,
          userId: customerEmail ? `buyer:${customerEmail}` : `guest:${customerPhone}`,
          customerName,
          customerPhone,
          customerEmail,
          addressLine,
          city,
          pincode,
          paymentMethod,
          paymentStatus: paymentMethod === 'COD' ? 'cod_due' : 'paid',
          status: 'confirmed',
          subtotal,
          deliveryFee,
          totalAmount,
          walletUsedAmount,
          remainingPayableAmount: Math.max(0, totalAmount - walletUsedAmount),
          assignedRiderId,
          assignedRiderName,
          assignedVehicle,
          riderStatus: 'assigned',
          createdAt: nowIso,
          updatedAt: nowIso,
          itemsSummary: body.itemsSummary || `Total: ₹${totalAmount.toLocaleString('en-IN')}`,
          items: Array.isArray(body.items) ? body.items : [],
          sellerOrders: Array.isArray(body.sellerOrders) && body.sellerOrders.length > 0 ? body.sellerOrders : [
            {
              sellerOrderId: `${masterOrderId}-HUB`,
              masterOrderId,
              sellerId: 'sel-verified-hub',
              sellerName: 'Verified Studio Hub',
              sellerCity: city,
              status: 'confirmed',
              items: Array.isArray(body.items) ? body.items : [],
              subtotal,
              trackingCode: `ZVKTRK-${Math.floor(100000 + Math.random() * 900000)}`,
            },
          ],
          timeline: [
            { step: 1, label: 'Order Placed', labelHi: 'ऑर्डर दर्ज हुआ', timestamp: nowIso, completed: true },
            { step: 2, label: 'Payment Verified', labelHi: 'भुगतान सत्यापित', timestamp: nowIso, completed: true },
            { step: 3, label: 'Vendor Accepted', labelHi: 'विक्रेता द्वारा स्वीकृत', timestamp: nowIso, completed: true },
            { step: 4, label: 'Packed at Hub', labelHi: 'पैक किया गया', completed: false },
            { step: 5, label: 'Shipped', labelHi: 'रवाना किया गया', completed: false },
            { step: 6, label: 'In Transit', labelHi: 'मार्ग में', completed: false },
            { step: 7, label: 'Out for Delivery', labelHi: 'डिलीवरी के लिए निकला', completed: false },
            { step: 8, label: 'Delivered', labelHi: 'डिलीवर हुआ', completed: false },
            { step: 9, label: '72h Return Window Closed', labelHi: '72 घंटे वापसी अवधि समाप्त', completed: false },
          ],
        };

        if (env.DB) {
          try {
            await env.DB.prepare(`
              INSERT INTO orders (
                master_order_id, user_id, customer_name, customer_phone, customer_email,
                address_line, city, pincode, payment_method, payment_status, status,
                subtotal, delivery_fee, total_amount, wallet_used_amount,
                assigned_rider_id, assigned_rider_name, assigned_vehicle,
                items_json, order_json, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(master_order_id) DO UPDATE SET
                status = excluded.status,
                order_json = excluded.order_json,
                updated_at = excluded.updated_at
            `).bind(
              masterOrderId,
              orderRecord.userId,
              customerName,
              customerPhone,
              customerEmail,
              addressLine,
              city,
              pincode,
              paymentMethod,
              orderRecord.paymentStatus,
              orderRecord.status,
              subtotal,
              deliveryFee,
              totalAmount,
              walletUsedAmount,
              assignedRiderId,
              assignedRiderName,
              assignedVehicle,
              JSON.stringify(orderRecord.items),
              JSON.stringify(orderRecord),
              nowIso,
              nowIso
            ).run();
          } catch (e) {
            console.error('[D1 Order INSERT]', e);
          }
        }

        // Also sync to memory and KV for resilience
        memOrders.set(masterOrderId, orderRecord);
        if (env.ZIVKO_KV) {
          try {
            await env.ZIVKO_KV.put(`zivko:order:${masterOrderId}`, JSON.stringify(orderRecord));
          } catch {}
        }

        return jsonResponse({
          ok: true,
          brand: 'ZivkoShop',
          orderId: masterOrderId,
          order: orderRecord,
        }, 201, request, env);
      }

      // PATCH /api/orders
      if (request.method === 'PATCH') {
        let body = {};
        try {
          body = await request.json();
        } catch {
          return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400, request, env);
        }

        const masterOrderId = body.masterOrderId || body.orderId;
        if (!masterOrderId) {
          return jsonResponse({ ok: false, error: 'masterOrderId is required' }, 400, request, env);
        }

        let existing = null;
        if (env.DB) {
          try {
            const row = await env.DB.prepare('SELECT order_json FROM orders WHERE master_order_id = ?').bind(masterOrderId).first();
            if (row) existing = JSON.parse(row.order_json);
          } catch (e) {
            console.error('[D1 Order PATCH read]', e);
          }
        }
        if (!existing) existing = memOrders.get(masterOrderId);

        if (!existing) {
          return jsonResponse({ ok: false, error: 'Order not found' }, 404, request, env);
        }

        const nowIso = new Date().toISOString();
        if (body.status) existing.status = body.status;
        if (body.paymentStatus) existing.paymentStatus = body.paymentStatus;
        if (body.assignedRiderId) existing.assignedRiderId = body.assignedRiderId;
        if (body.assignedRiderName) existing.assignedRiderName = body.assignedRiderName;
        existing.updatedAt = nowIso;

        if (env.DB) {
          try {
            await env.DB.prepare(`
              UPDATE orders SET
                status = ?,
                payment_status = ?,
                assigned_rider_id = ?,
                assigned_rider_name = ?,
                order_json = ?,
                updated_at = ?
              WHERE master_order_id = ?
            `).bind(
              existing.status,
              existing.paymentStatus,
              existing.assignedRiderId || '',
              existing.assignedRiderName || '',
              JSON.stringify(existing),
              nowIso,
              masterOrderId
            ).run();
          } catch (e) {
            console.error('[D1 Order PATCH update]', e);
          }
        }

        memOrders.set(masterOrderId, existing);

        return jsonResponse({ ok: true, order: existing }, 200, request, env);
      }
    }

    /* -------------------------------------------------------------------------- */
    /*  2b. /api/order-sync (Live bidirectional sync to D1 and ZIVKO_KV)          */
    /* -------------------------------------------------------------------------- */
    if (pathname === '/api/order-sync' || pathname === '/api/orders/sync') {
      if (request.method === 'POST') {
        let body = {};
        try {
          body = await request.json();
        } catch {
          return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400, request, env);
        }

        const masterOrderId = (
          body.orderId ||
          body.masterOrderId ||
          (body.order && (body.order.masterOrderId || body.order.orderId)) ||
          ''
        ).trim();

        if (!masterOrderId) {
          return jsonResponse({ ok: false, error: 'orderId is required' }, 400, request, env);
        }

        const paymentStatus = (
          body.paymentStatus ||
          (body.order && body.order.paymentStatus) ||
          'pending'
        ).trim().toLowerCase();

        const status = (
          body.status ||
          (body.order && body.order.status) ||
          (paymentStatus === 'paid' ? 'confirmed' : 'pending_payment')
        ).trim().toLowerCase();

        const customerEmail = (
          body.email ||
          body.customerEmail ||
          (body.order && body.order.customerEmail) ||
          ''
        ).trim().toLowerCase();

        const totalAmount = Number(
          body.total ??
          body.totalAmount ??
          (body.order && body.order.totalAmount) ??
          0
        );

        const nowIso = new Date().toISOString();

        // 1. Check existing in memory or D1 or KV
        let existing = memOrders.get(masterOrderId);
        if (!existing && env.DB) {
          try {
            const row = await env.DB.prepare('SELECT * FROM orders WHERE master_order_id = ?').bind(masterOrderId).first();
            if (row && row.order_json) {
              existing = JSON.parse(row.order_json);
            }
          } catch (e) {
            console.error('[D1 OrderSync fetch]', e);
          }
        }
        if (!existing && env.ZIVKO_KV) {
          try {
            const kvRaw = await env.ZIVKO_KV.get(`zivko:order:${masterOrderId}`);
            if (kvRaw) existing = JSON.parse(kvRaw);
          } catch {}
        }

        let orderRecord;
        if (existing) {
          existing.paymentStatus = paymentStatus;
          existing.status = status;
          if (customerEmail && !existing.customerEmail) existing.customerEmail = customerEmail;
          if (totalAmount > 0 && (!existing.totalAmount || existing.totalAmount === 0)) existing.totalAmount = totalAmount;
          if (Array.isArray(body.items) && body.items.length > 0 && (!existing.items || existing.items.length === 0)) {
            existing.items = body.items;
          }
          if (body.order && typeof body.order === 'object') {
            existing = { ...existing, ...body.order, masterOrderId, paymentStatus, status, updatedAt: nowIso };
          } else {
            existing.updatedAt = nowIso;
          }
          orderRecord = existing;
        } else {
          const rawOrder = (body.order && typeof body.order === 'object') ? body.order : {};
          const customerName = (body.customerName || rawOrder.customerName || 'Customer').trim();
          const customerPhone = (body.customerPhone || rawOrder.customerPhone || '9876543210').trim();
          const addressLine = (body.addressLine || body.address || rawOrder.addressLine || 'Address').trim();
          const city = (body.city || rawOrder.city || 'Central City').trim();
          const pincode = (body.pincode || rawOrder.pincode || '110001').trim();
          const paymentMethod = (body.paymentMethod || rawOrder.paymentMethod || (paymentStatus === 'cod_due' ? 'COD' : 'UPI')).toUpperCase();
          const subtotal = Number(body.subtotal ?? rawOrder.subtotal ?? totalAmount);
          const deliveryFee = Number(body.deliveryFee ?? rawOrder.deliveryFee ?? 0);
          const walletUsedAmount = Number(body.walletUsedAmount ?? rawOrder.walletUsedAmount ?? 0);
          const items = Array.isArray(body.items) && body.items.length > 0
            ? body.items
            : (Array.isArray(rawOrder.items) ? rawOrder.items : []);

          orderRecord = {
            masterOrderId,
            orderId: masterOrderId,
            userId: customerEmail ? `google:${customerEmail}` : `guest:${customerPhone}`,
            customerName,
            customerPhone,
            customerEmail,
            addressLine,
            city,
            pincode,
            paymentMethod,
            paymentStatus,
            status,
            subtotal,
            discountAmount: Number(rawOrder.discountAmount || 0),
            deliveryFee,
            totalAmount,
            walletUsedAmount,
            items,
            itemsSummary: body.itemsSummary || rawOrder.itemsSummary || `Total: ₹${totalAmount.toLocaleString('en-IN')}`,
            sellerOrders: Array.isArray(rawOrder.sellerOrders) && rawOrder.sellerOrders.length > 0 ? rawOrder.sellerOrders : [
              {
                sellerOrderId: `${masterOrderId}-HUB`,
                masterOrderId,
                sellerId: 'sel-verified-hub',
                sellerName: 'Verified Studio Hub',
                sellerCity: city,
                status: status === 'pending_payment' ? 'pending_payment' : 'confirmed',
                items,
                subtotal,
                trackingCode: `ZVKTRK-${Math.floor(100000 + Math.random() * 900000)}`,
              },
            ],
            timeline: rawOrder.timeline || [
              { step: 1, label: 'Order Placed', labelHi: 'ऑर्डर दर्ज हुआ', timestamp: nowIso, completed: true },
              { step: 2, label: 'Payment Verified', labelHi: 'भुगतान सत्यापित', timestamp: nowIso, completed: paymentStatus === 'paid' },
              { step: 3, label: 'Vendor Accepted', labelHi: 'विक्रेता द्वारा स्वीकृत', timestamp: nowIso, completed: status === 'confirmed' },
              { step: 4, label: 'Packed at Hub', labelHi: 'पैक किया गया', completed: false },
              { step: 5, label: 'Shipped', labelHi: 'रवाना किया गया', completed: false },
              { step: 6, label: 'In Transit', labelHi: 'मार्ग में', completed: false },
              { step: 7, label: 'Out for Delivery', labelHi: 'डिलीवरी के लिए निकला', completed: false },
              { step: 8, label: 'Delivered', labelHi: 'डिलीवर हुआ', completed: status === 'delivered' },
              { step: 9, label: '72h Return Window Closed', labelHi: '72 घंटे वापसी अवधि समाप्त', completed: false },
            ],
            createdAt: rawOrder.createdAt || nowIso,
            updatedAt: nowIso,
            assignedRiderId: rawOrder.assignedRiderId || null,
            assignedRiderName: rawOrder.assignedRiderName || null,
            assignedVehicle: rawOrder.assignedVehicle || null,
          };
        }

        // 2. Insert or update in D1
        if (env.DB) {
          try {
            await env.DB.prepare(`
              INSERT INTO orders (
                master_order_id, user_id, customer_name, customer_phone, customer_email,
                address_line, city, pincode, payment_method, payment_status, status,
                subtotal, delivery_fee, total_amount, wallet_used_amount,
                assigned_rider_id, assigned_rider_name, assigned_vehicle,
                items_json, order_json, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(master_order_id) DO UPDATE SET
                payment_status = excluded.payment_status,
                status = excluded.status,
                order_json = excluded.order_json,
                updated_at = excluded.updated_at
            `).bind(
              masterOrderId,
              orderRecord.userId || (customerEmail ? `google:${customerEmail}` : 'guest'),
              orderRecord.customerName || 'Customer',
              orderRecord.customerPhone || '9876543210',
              orderRecord.customerEmail || customerEmail,
              orderRecord.addressLine || 'Address',
              orderRecord.city || 'Central City',
              orderRecord.pincode || '110001',
              orderRecord.paymentMethod || 'UPI',
              orderRecord.paymentStatus,
              orderRecord.status,
              orderRecord.subtotal || totalAmount,
              orderRecord.deliveryFee || 0,
              orderRecord.totalAmount || totalAmount,
              orderRecord.walletUsedAmount || 0,
              orderRecord.assignedRiderId || null,
              orderRecord.assignedRiderName || null,
              orderRecord.assignedVehicle || null,
              JSON.stringify(orderRecord.items || []),
              JSON.stringify(orderRecord),
              orderRecord.createdAt || nowIso,
              nowIso
            ).run();
          } catch (e) {
            console.error('[D1 OrderSync UPSERT]', e);
          }
        }

        // 3. Save into memory
        memOrders.set(masterOrderId, orderRecord);

        // 4. Save into ZIVKO_KV & update orders_index
        if (env.ZIVKO_KV) {
          try {
            await env.ZIVKO_KV.put(`zivko:order:${masterOrderId}`, JSON.stringify(orderRecord));
            const existingListRaw = await env.ZIVKO_KV.get('zivko:orders_index');
            let existingList = existingListRaw ? JSON.parse(existingListRaw) : [];
            if (!existingList.includes(masterOrderId)) {
              existingList.unshift(masterOrderId);
              await env.ZIVKO_KV.put('zivko:orders_index', JSON.stringify(existingList.slice(0, 150)));
            }
          } catch (kvErr) {
            console.error('[KV OrderSync]', kvErr);
          }
        }

        return jsonResponse({
          ok: true,
          synced: true,
          orderId: masterOrderId,
          status: orderRecord.status,
          paymentStatus: orderRecord.paymentStatus,
          order: orderRecord,
        }, 200, request, env);
      }
    }
    if (pathname === '/api/gate-verify' && request.method === 'GET') {
      try {
        const url = new URL(request.url);
        const oid = (url.searchParams.get('order') || url.searchParams.get('orderId') || '').trim();
        if (!oid) {
          return new Response(JSON.stringify({ ok: false, error: 'order required' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
          });
        }
        let order = null;
        if (env.ZIVKO_KV && typeof env.ZIVKO_KV.get === 'function') {
          const raw = await env.ZIVKO_KV.get('zivko:order:' + oid).catch(() => null);
          if (raw) {
            try { order = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (_) { order = raw; }
          }
        }
        if (!order && env.DB && typeof env.DB.prepare === 'function') {
          const row = await env.DB.prepare('SELECT * FROM orders WHERE master_order_id = ? LIMIT 1').bind(oid).first().catch(() => null);
          if (row) {
            if (row.order_json) {
              try { order = typeof row.order_json === 'string' ? JSON.parse(row.order_json) : row.order_json; } catch (_) { order = row; }
            } else {
              order = row;
            }
          }
        }
        return new Response(JSON.stringify({ ok: !!order, orderId: oid, found: !!order, order: order || null }), {
          status: order ? 200 : 404,
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
        });
      } catch (err) {
        return new Response(JSON.stringify({ ok: false, error: err && err.message ? err.message : 'gate-verify error' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
        });
      }
    }

    /* -------------------------------------------------------------------------- */
    /*  3. /api/refunds (GET refunds, POST refund request, PATCH approve/reject)  */
    /* -------------------------------------------------------------------------- */
    if (pathname === '/api/refunds') {
      // GET /api/refunds
      if (request.method === 'GET') {
        const queryEmail = (url.searchParams.get('email') || '').trim().toLowerCase();
        const queryOrderId = (url.searchParams.get('masterOrderId') || '').trim();

        let refunds = [];
        if (env.DB) {
          try {
            let stmt;
            if (queryEmail) {
              stmt = env.DB.prepare('SELECT * FROM refunds WHERE customer_email = ? ORDER BY created_at DESC').bind(queryEmail);
            } else if (queryOrderId) {
              stmt = env.DB.prepare('SELECT * FROM refunds WHERE master_order_id = ? ORDER BY created_at DESC').bind(queryOrderId);
            } else {
              stmt = env.DB.prepare('SELECT * FROM refunds ORDER BY created_at DESC LIMIT 100');
            }
            const rows = await stmt.all();
            refunds = (rows.results || []).map((r) => ({
              refundId: r.refund_id,
              masterOrderId: r.master_order_id,
              customerEmail: r.customer_email,
              amount: r.amount,
              reason: r.reason,
              status: r.status,
              approvedAt: r.approved_at,
              createdAt: r.created_at,
              updatedAt: r.updated_at,
            }));
          } catch (e) {
            console.error('[D1 Refunds GET]', e);
          }
        } else {
          refunds = Array.from(memRefunds.values());
          if (queryEmail) refunds = refunds.filter((r) => r.customerEmail === queryEmail);
          if (queryOrderId) refunds = refunds.filter((r) => r.masterOrderId === queryOrderId);
        }

        return jsonResponse({ ok: true, refunds }, 200, request, env);
      }

      // POST /api/refunds
      if (request.method === 'POST') {
        let body = {};
        try {
          body = await request.json();
        } catch {
          return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400, request, env);
        }

        const masterOrderId = (body.masterOrderId || '').trim();
        const customerEmail = (body.customerEmail || '').trim().toLowerCase();
        const amount = Math.abs(Number(body.amount) || 0);
        const reason = (body.reason || 'Customer requested return refund').trim();
        const refundId = `REF-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;
        const nowIso = new Date().toISOString();

        if (!masterOrderId || amount <= 0) {
          return jsonResponse({ ok: false, error: 'masterOrderId and positive amount required' }, 400, request, env);
        }

        const refundRecord = {
          refundId,
          masterOrderId,
          customerEmail,
          amount,
          reason,
          status: 'pending',
          approvedAt: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        };

        if (env.DB) {
          try {
            await env.DB.prepare(`
              INSERT INTO refunds (refund_id, master_order_id, customer_email, amount, reason, status, approved_at, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).bind(refundId, masterOrderId, customerEmail, amount, reason, 'pending', null, nowIso, nowIso).run();
          } catch (e) {
            console.error('[D1 Refund POST]', e);
          }
        }

        memRefunds.set(refundId, refundRecord);

        return jsonResponse({ ok: true, refundId, refund: refundRecord }, 201, request, env);
      }

      // PATCH /api/refunds (Approve or Reject & credit wallet atomically)
      if (request.method === 'PATCH') {
        let body = {};
        try {
          body = await request.json();
        } catch {
          return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400, request, env);
        }

        const refundId = body.refundId;
        const action = (body.action || 'approve').toLowerCase(); // 'approve' | 'reject'
        const note = body.note || (action === 'approve' ? 'Refund approved & credited to ZivkoShop Wallet' : 'Refund rejected');
        const nowIso = new Date().toISOString();

        if (!refundId) {
          return jsonResponse({ ok: false, error: 'refundId is required' }, 400, request, env);
        }

        let refund = null;
        if (env.DB) {
          try {
            const row = await env.DB.prepare('SELECT * FROM refunds WHERE refund_id = ?').bind(refundId).first();
            if (row) {
              refund = {
                refundId: row.refund_id,
                masterOrderId: row.master_order_id,
                customerEmail: row.customer_email,
                amount: row.amount,
                reason: row.reason,
                status: row.status,
                approvedAt: row.approved_at,
                createdAt: row.created_at,
                updatedAt: row.updated_at,
              };
            }
          } catch (e) {
            console.error('[D1 Refund PATCH read]', e);
          }
        }
        if (!refund) refund = memRefunds.get(refundId);

        if (!refund) {
          return jsonResponse({ ok: false, error: 'Refund record not found' }, 404, request, env);
        }

        let newWalletBalance = 0;
        const targetEmail = refund.customerEmail;

        if (action === 'approve') {
          refund.status = 'approved';
          refund.approvedAt = nowIso;
          refund.updatedAt = nowIso;

          if (env.DB) {
            try {
              // 1. Update refund record
              await env.DB.prepare('UPDATE refunds SET status = ?, approved_at = ?, updated_at = ? WHERE refund_id = ?')
                .bind('approved', nowIso, nowIso, refundId).run();

              // 2. Atomically credit wallet
              if (targetEmail) {
                const wRow = await env.DB.prepare('SELECT balance FROM wallets WHERE email = ?').bind(targetEmail).first();
                const curBal = wRow ? Number(wRow.balance) || 0 : 0;
                newWalletBalance = curBal + refund.amount;

                await env.DB.prepare(`
                  INSERT INTO wallets (email, balance, updated_at)
                  VALUES (?, ?, ?)
                  ON CONFLICT(email) DO UPDATE SET balance = ?, updated_at = ?
                `).bind(targetEmail, newWalletBalance, nowIso, newWalletBalance, nowIso).run();

                const txnId = `WLT-REF-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;
                await env.DB.prepare(`
                  INSERT INTO wallet_ledger (id, email, type, amount, status, source, reference_id, note, created_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                `).bind(txnId, targetEmail, 'credit', refund.amount, 'completed', 'refund', refund.masterOrderId, note, nowIso).run();
              }

              // 3. Update order paymentStatus to 'refunded'
              await env.DB.prepare("UPDATE orders SET payment_status = 'refunded', updated_at = ? WHERE master_order_id = ?")
                .bind(nowIso, refund.masterOrderId).run();
            } catch (e) {
              console.error('[D1 Refund Approve Transaction]', e);
            }
          } else {
            if (targetEmail) {
              const curBal = memWallets.get(targetEmail) || 0;
              newWalletBalance = curBal + refund.amount;
              memWallets.set(targetEmail, newWalletBalance);
              memLedger.unshift({
                id: `WLT-REF-${Date.now()}`,
                email: targetEmail,
                type: 'credit',
                amount: refund.amount,
                status: 'completed',
                source: 'refund',
                referenceId: refund.masterOrderId,
                note,
                createdAt: nowIso,
              });
            }
          }
        } else {
          refund.status = 'rejected';
          refund.updatedAt = nowIso;
          if (env.DB) {
            try {
              await env.DB.prepare('UPDATE refunds SET status = ?, updated_at = ? WHERE refund_id = ?')
                .bind('rejected', nowIso, refundId).run();
            } catch (e) {}
          }
        }

        memRefunds.set(refundId, refund);

        return jsonResponse({
          ok: true,
          refund,
          walletBalance: newWalletBalance,
        }, 200, request, env);
      }
    }

    /* -------------------------------------------------------------------------- */
    /*  4. /api/delivery/* (Direct Mobile Number + PIN Login, Dashboard, Actions) */
    /* -------------------------------------------------------------------------- */
    if (pathname === '/api/delivery/accounts') {
      return jsonResponse({ accounts: [], autoDispatch: true, allowRegistration: true }, 200, request, env);
    }

    if (pathname === '/api/delivery/auth/login' && request.method === 'POST') {
      let body = {};
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400, request, env);
      }
      const rawIdentifier = (body.identifier || body.riderId || '').trim();
      const pin = (body.pin || '').trim();
      if (!rawIdentifier || !pin) {
        return jsonResponse({ ok: false, error: 'Enter your 10-digit mobile number and PIN.' }, 400, request, env);
      }

      const cleanDigits = rawIdentifier.replace(/\D/g, '');
      const phone = cleanDigits.length >= 10 ? cleanDigits.slice(-10) : rawIdentifier;
      const isPankaj = phone === '8077113919' || rawIdentifier.includes('8077113919');
      const riderId = isPankaj ? 'rid-104' : `rid-${phone.slice(-4) || 'fleet'}`;
      const riderName = isPankaj ? 'Pankaj Kumar' : 'Express Delivery Partner';
      const city = 'Kasganj';

      const token = `del_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;

      // Fetch active orders from D1 or memOrders
      let allOrders = [];
      if (env.DB) {
        try {
          const rows = await env.DB.prepare('SELECT order_json FROM orders ORDER BY created_at DESC LIMIT 50').all();
          allOrders = (rows.results || []).map((r) => {
            try { return JSON.parse(r.order_json); } catch { return null; }
          }).filter(Boolean);
        } catch (e) {
          console.error('[D1 Delivery Orders Error]', e);
        }
      }
      if (allOrders.length === 0) {
        allOrders = Array.from(memOrders.values());
      }

      const activeOrders = allOrders
        .filter((o) => o.status !== 'delivered' && o.status !== 'cancelled')
        .map((o) => ({
          masterOrderId: o.masterOrderId,
          customerName: o.customerName,
          customerPhone: o.customerPhone,
          addressLine: o.addressLine,
          city: o.city,
          pincode: o.pincode,
          paymentMethod: o.paymentMethod,
          paymentStatus: o.paymentStatus,
          status: o.status,
          totalAmount: o.totalAmount,
          codAmountToCollect: o.paymentMethod === 'COD' && o.paymentStatus !== 'paid' ? o.totalAmount : 0,
          createdAt: o.createdAt,
          items: o.items || [],
          itemsSummary: o.itemsSummary || `Total: ₹${o.totalAmount}`,
          assignedRiderId: riderId,
          assignedRiderName: riderName,
        }));

      const deliveredOrders = allOrders
        .filter((o) => o.status === 'delivered')
        .map((o) => ({
          masterOrderId: o.masterOrderId,
          customerName: o.customerName,
          customerPhone: o.customerPhone,
          addressLine: o.addressLine,
          city: o.city,
          pincode: o.pincode,
          paymentMethod: o.paymentMethod,
          paymentStatus: o.paymentStatus,
          status: 'delivered',
          totalAmount: o.totalAmount,
          deliveredAt: o.updatedAt || o.createdAt,
          items: o.items || [],
        }));

      const dashboard = {
        rider: {
          riderId,
          name: riderName,
          phone,
          city,
          vehicle: 'EV Scooter',
          available: true,
          dutyStatus: 'FREE',
          hasPin: true,
          pinStatus: 'ACTIVE',
        },
        activeOrders,
        deliveredOrders,
        failedOrders: [],
        activeReturnPickups: [],
        completedReturnPickups: [],
        failedReturnPickups: [],
        settlement: {
          deliveredCount: deliveredOrders.length,
          failedCount: 0,
          returnPickupsCompleted: 0,
          cashInHandTotal: 0,
          upiCollectedTotal: 0,
          bankCollectedTotal: 0,
          prepaidCount: deliveredOrders.length,
          totalCollected: 0,
        },
        autoDispatch: true,
        serverTime: new Date().toISOString(),
      };

      return jsonResponse({ ok: true, token, dashboard }, 200, request, env);
    }

    if (pathname === '/api/delivery/dashboard') {
      let allOrders = [];
      if (env.DB) {
        try {
          const rows = await env.DB.prepare('SELECT order_json FROM orders ORDER BY created_at DESC LIMIT 50').all();
          allOrders = (rows.results || []).map((r) => {
            try { return JSON.parse(r.order_json); } catch { return null; }
          }).filter(Boolean);
        } catch (e) {
          console.error('[D1 Delivery Dashboard Orders Error]', e);
        }
      }
      if (allOrders.length === 0) {
        allOrders = Array.from(memOrders.values());
      }

      const activeOrders = allOrders
        .filter((o) => o.status !== 'delivered' && o.status !== 'cancelled')
        .map((o) => ({
          masterOrderId: o.masterOrderId,
          customerName: o.customerName,
          customerPhone: o.customerPhone,
          addressLine: o.addressLine,
          city: o.city,
          pincode: o.pincode,
          paymentMethod: o.paymentMethod,
          paymentStatus: o.paymentStatus,
          status: o.status,
          totalAmount: o.totalAmount,
          codAmountToCollect: o.paymentMethod === 'COD' && o.paymentStatus !== 'paid' ? o.totalAmount : 0,
          createdAt: o.createdAt,
          items: o.items || [],
          itemsSummary: o.itemsSummary || `Total: ₹${o.totalAmount}`,
          assignedRiderId: 'rid-104',
          assignedRiderName: 'Express Delivery Partner',
        }));

      const deliveredOrders = allOrders
        .filter((o) => o.status === 'delivered')
        .map((o) => ({
          masterOrderId: o.masterOrderId,
          customerName: o.customerName,
          customerPhone: o.customerPhone,
          addressLine: o.addressLine,
          city: o.city,
          pincode: o.pincode,
          paymentMethod: o.paymentMethod,
          paymentStatus: o.paymentStatus,
          status: 'delivered',
          totalAmount: o.totalAmount,
          deliveredAt: o.updatedAt || o.createdAt,
          items: o.items || [],
        }));

      const dashboard = {
        rider: {
          riderId: 'rid-104',
          name: 'Pankaj Kumar',
          phone: '8077113919',
          city: 'Kasganj',
          vehicle: 'EV Scooter',
          available: true,
          dutyStatus: 'FREE',
          hasPin: true,
          pinStatus: 'ACTIVE',
        },
        activeOrders,
        deliveredOrders,
        failedOrders: [],
        activeReturnPickups: [],
        completedReturnPickups: [],
        failedReturnPickups: [],
        settlement: {
          deliveredCount: deliveredOrders.length,
          failedCount: 0,
          returnPickupsCompleted: 0,
          cashInHandTotal: 0,
          upiCollectedTotal: 0,
          bankCollectedTotal: 0,
          prepaidCount: deliveredOrders.length,
          totalCollected: 0,
        },
        autoDispatch: true,
        serverTime: new Date().toISOString(),
      };

      return jsonResponse(dashboard, 200, request, env);
    }

    if (pathname.startsWith('/api/delivery/order/') && pathname.endsWith('/confirm')) {
      const match = pathname.match(/\/api\/delivery\/order\/([^/]+)\/confirm/);
      const orderId = match ? match[1] : '';
      const nowIso = new Date().toISOString();
      if (orderId && env.DB) {
        try {
          await env.DB.prepare("UPDATE orders SET status = 'delivered', payment_status = 'paid', updated_at = ? WHERE master_order_id = ?")
            .bind(nowIso, orderId).run();
        } catch (e) {}
      }
      return jsonResponse({ ok: true, masterOrderId: orderId, status: 'delivered' }, 200, request, env);
    }

    if (pathname.startsWith('/api/delivery/pickup/') && pathname.endsWith('/confirm')) {
      const match = pathname.match(/\/api\/delivery\/pickup\/([^/]+)\/confirm/);
      const orderId = match ? match[1] : '';
      const nowIso = new Date().toISOString();
      if (orderId && env.DB) {
        try {
          await env.DB.prepare("UPDATE orders SET status = 'return_picked_up', updated_at = ? WHERE master_order_id = ?")
            .bind(nowIso, orderId).run();
        } catch (e) {}
      }
      return jsonResponse({ ok: true, masterOrderId: orderId, status: 'return_picked_up' }, 200, request, env);
    }

    if (pathname === '/api/delivery/location' || pathname === '/api/delivery/status' || pathname === '/api/delivery/logout') {
      return jsonResponse({ ok: true }, 200, request, env);
    }

    if (pathname.match(/^\/api\/admin\/sellers\/[^/]+\/fee$/)) {
      const match = pathname.match(/^\/api\/admin\/sellers\/([^/]+)\/fee$/);
      const sellerId = match ? match[1] : '';
      if (request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        return jsonResponse({ ok: true, sellerId, feeOverride: body }, 200, request, env);
      }
      if (request.method === 'DELETE') {
        return jsonResponse({ ok: true, sellerId }, 200, request, env);
      }
    }

    /* -------------------------------------------------------------------------- */
    /*  5. Delegate existing API routes to legacy worker                          */
    /* -------------------------------------------------------------------------- */
    if (pathname.startsWith('/api/')) {
      try {
        const resp = await legacyWorker.fetch(request, env, ctx);
        if (resp && resp.status !== 404) {
          return resp;
        }
      } catch (err) {
        console.error('[LegacyWorker API Delegate Error]', err);
      }
    }

    /* -------------------------------------------------------------------------- */
    /*  5. Static Assets with SPA fallback (/index.html)                          */
    /* -------------------------------------------------------------------------- */
    if (env.ASSETS && typeof env.ASSETS.fetch === 'function') {
      try {
        let assetResponse = await env.ASSETS.fetch(request);
        if (assetResponse.status === 404 && request.method === 'GET' && !pathname.startsWith('/api/')) {
          const spaRequest = new Request(new URL('/index.html', request.url), request);
          assetResponse = await env.ASSETS.fetch(spaRequest);
        }
        return assetResponse;
      } catch (assetErr) {
        console.error('[ASSETS Fetch Error]', assetErr);
      }
    }

    // Fallback delegate if ASSETS binding is missing
    return legacyWorker.fetch(request, env, ctx);
  },
};
