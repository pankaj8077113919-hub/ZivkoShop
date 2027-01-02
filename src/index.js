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
        const explicitRef = String(body.referenceId || body.reference_id || '').trim();
        const referenceId = explicitRef || `ref_${Date.now()}`;
        const note = body.note || (type === 'credit' ? 'Wallet top-up' : 'Wallet payment');
        const nowIso = new Date().toISOString();
        const txnId = `WLT-TXN-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;

        if (!targetEmail || amount <= 0) {
          return jsonResponse({ ok: false, error: 'Valid email and positive amount required' }, 400, request, env);
        }

        let newBalance = 0;

        if (env.DB) {
          try {
            if (explicitRef) {
              const existing = await env.DB.prepare(
                'SELECT id FROM wallet_ledger WHERE email = ? AND reference_id = ? AND type = ? LIMIT 1'
              ).bind(targetEmail, explicitRef, type).first();

              if (existing) {
                const walletRow = await env.DB.prepare(
                  'SELECT balance FROM wallets WHERE email = ? LIMIT 1'
                ).bind(targetEmail).first();

                return jsonResponse({
                  ok: true,
                  email: targetEmail,
                  balance: Number(walletRow?.balance ?? 0),
                  transactionId: existing.id,
                  type,
                  amount,
                  duplicateIgnored: true,
                }, 200, request, env);
              }
            }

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
            const msg = String(e?.message || e || '');
            if (explicitRef && (msg.includes('UNIQUE') || msg.includes('idx_wallet_ledger_email_ref_type'))) {
              const walletRow = await env.DB.prepare(
                'SELECT balance FROM wallets WHERE email = ? LIMIT 1'
              ).bind(targetEmail).first();
              const existingRow = await env.DB.prepare(
                'SELECT id FROM wallet_ledger WHERE email = ? AND reference_id = ? AND type = ? LIMIT 1'
              ).bind(targetEmail, explicitRef, type).first();

              return jsonResponse({
                ok: true,
                email: targetEmail,
                balance: Number(walletRow?.balance ?? 0),
                transactionId: existingRow?.id || txnId,
                type,
                amount,
                duplicateIgnored: true,
              }, 200, request, env);
            }

            console.error('[D1 Wallet POST]', e);
            return jsonResponse({ ok: false, error: 'Database transaction failed' }, 500, request, env);
          }
        } else {
          if (explicitRef) {
            const existingMem = memLedger.find(
              (l) => l.email === targetEmail && l.referenceId === explicitRef && l.type === type
            );
            if (existingMem) {
              return jsonResponse({
                ok: true,
                email: targetEmail,
                balance: memWallets.get(targetEmail) || 0,
                transactionId: existingMem.id,
                type,
                amount,
                duplicateIgnored: true,
              }, 200, request, env);
            }
          }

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
              UPDATE orders
              SET status = ?, payment_status = ?, assigned_rider_id = ?, assigned_rider_name = ?, order_json = ?, updated_at = ?
              WHERE master_order_id = ?
            `).bind(
              existing.status,
              existing.paymentStatus,
              existing.assignedRiderId || null,
              existing.assignedRiderName || null,
              JSON.stringify(existing),
              nowIso,
              masterOrderId
            ).run();
          } catch (e) {
            console.error('[D1 Order PATCH write]', e);
          }
        }

        memOrders.set(masterOrderId, existing);
        if (env.ZIVKO_KV) {
          try {
            await env.ZIVKO_KV.put(`zivko:order:${masterOrderId}`, JSON.stringify(existing));
          } catch {}
        }

        return jsonResponse({ ok: true, orderId: masterOrderId, order: existing }, 200, request, env);
      }
    }

    if (legacyWorker && typeof legacyWorker.fetch === 'function') {
      return legacyWorker.fetch(request, env, ctx);
    }

    if (env.ASSETS && typeof env.ASSETS.fetch === 'function') {
      return env.ASSETS.fetch(request);
    }

    return jsonResponse({ ok: false, error: 'Not found' }, 404, request, env);
  },
};
