import React, { useMemo, useState } from 'react';
import { formatINR } from '../data/products';
import { DailySettlementBatch, StoreOrder, StoreSettings } from '../types';

interface AdminSettlementAuditSectionProps {
  orders: StoreOrder[];
  storeSettings: StoreSettings;
  onViewInvoice?: (order: StoreOrder) => void;
}

export const AdminSettlementAuditSection: React.FC<
  AdminSettlementAuditSectionProps
> = ({ orders, storeSettings, onViewInvoice }) => {
  const [search, setSearch] = useState('');
  const [subView, setSubView] = useState<'batches' | 'orders' | 'ledger'>(
    'batches'
  );

  const batches = useMemo<DailySettlementBatch[]>(() => {
    return [...(storeSettings.dailySettlementBatches || [])].sort(
      (a, b) => (b.closedAtMs || 0) - (a.closedAtMs || 0)
    );
  }, [storeSettings.dailySettlementBatches]);

  const historicalOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders
      .filter((o) => {
        const isHist =
          Boolean(o.archived || o.riderArchived) ||
          o.status === 'Delivered' ||
          o.status === 'Cancelled' ||
          o.status === 'Refund Initiated' ||
          o.status === 'Replacement Ordered';
        if (!isHist) return false;
        if (!q) return true;
        return (
          o.orderId.toLowerCase().includes(q) ||
          (o.customerName || '').toLowerCase().includes(q) ||
          (o.deliveredByRiderName || o.assignedRiderName || '')
            .toLowerCase()
            .includes(q)
        );
      })
      .sort(
        (a, b) =>
          (b.deliveredAt || b.riderArchivedAt || b.createdTimestamp || 0) -
          (a.deliveredAt || a.riderArchivedAt || a.createdTimestamp || 0)
      );
  }, [orders, search]);

  const scrapEntries = storeSettings.damagedScrapLedger || [];
  const totalSettledCod = useMemo(
    () => batches.reduce((s, b) => s + (Number(b.codCash) || 0), 0),
    [batches]
  );
  const totalSettledUpi = useMemo(
    () => batches.reduce((s, b) => s + (Number(b.upiQr) || 0), 0),
    [batches]
  );
  const globalCommission =
    storeSettings.commissionConfig?.globalPercent ?? 10;

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-slate-900 text-white p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display font-extrabold text-base sm:text-lg">
            🧾 हिसाब / Settlement &amp; Audit
          </h3>
          <p className="text-xs text-slate-300 mt-0.5">
            डेली क्लोज़ बैच, आर्काइव ऑर्डर इतिहास, कमीशन व डैमेज/स्क्रैप लेजर (लाइव स्क्रीन से अलग सुरक्षित)।
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-xs font-extrabold tabular-nums">
          <span className="px-3 py-1.5 rounded-xl bg-white/10">
            बैच: {batches.length}
          </span>
          <span className="px-3 py-1.5 rounded-xl bg-emerald-500/20 text-emerald-200">
            COD बंद: {formatINR(totalSettledCod)}
          </span>
          <span className="px-3 py-1.5 rounded-xl bg-indigo-500/20 text-indigo-200">
            UPI-QR बंद: {formatINR(totalSettledUpi)}
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            { id: 'batches', label: `🔒 डेली बैच (${batches.length})` },
            {
              id: 'orders',
              label: `📦 आर्काइव / पूरे ऑर्डर (${historicalOrders.length})`,
            },
            {
              id: 'ledger',
              label: `⚖️ कमीशन व स्क्रैप (${scrapEntries.length})`,
            },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setSubView(item.id)}
            className={`min-h-[40px] px-3.5 rounded-xl text-xs font-extrabold border cursor-pointer touch-manipulation ${
              subView === item.id
                ? 'bg-[#3E2723] text-white border-[#3E2723]'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {subView === 'batches' && (
        <div className="space-y-2.5">
          {batches.length === 0 ? (
            <div className="rounded-2xl bg-white border border-slate-200 p-8 text-center text-xs font-bold text-slate-500">
              अभी कोई दिन का क्लोज़ बैच लॉक नहीं हुआ है। राइडर जब &ldquo;दिन का हिसाब बंद करें&rdquo; दबाएंगे, स्थायी रिकॉर्ड यहाँ दिखेगा।
            </div>
          ) : (
            batches.map((batch) => (
              <div
                key={batch.id}
                className="rounded-2xl bg-white border border-slate-200 p-3.5 shadow-2xs space-y-2 text-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-extrabold text-sm text-slate-900">
                      {batch.dateLabel} · 🛵 {batch.riderName} ({batch.riderId})
                    </p>
                    <p className="text-[11px] text-slate-500">
                      बैच ID: {batch.id} · बंद समय: {batch.approvedAt} · स्वीकृति:{' '}
                      {batch.settledBy}
                    </p>
                  </div>
                  <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-900 border border-emerald-300 text-[10px] font-extrabold">
                    {batch.alertSent ? '✅ लॉक व अलर्ट भेजा' : '🔒 स्थायी बैच'}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 font-extrabold tabular-nums text-[11px]">
                  <div className="p-2 rounded-lg bg-slate-50 border border-slate-200">
                    डिलीवर: {batch.deliveredCount}
                  </div>
                  <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-950">
                    COD Cash: {formatINR(batch.codCash)}
                  </div>
                  <div className="p-2 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-950">
                    UPI-QR: {formatINR(batch.upiQr)}
                  </div>
                  <div className="p-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-950">
                    रिटर्न: {batch.returnsCount}
                  </div>
                  <div className="p-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-950">
                    कुल ऑर्डर: {batch.orderIds.length}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {subView === 'orders' && (
        <div className="space-y-2.5">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Order ID, ग्राहक या राइडर नाम से खोजें..."
            className="w-full sm:max-w-sm h-10 px-3 rounded-xl bg-white border border-slate-300 text-xs font-semibold text-slate-900"
          />
          <div className="rounded-2xl bg-white border border-slate-200 overflow-x-auto">
            <table className="w-full min-w-[680px] text-xs">
              <thead className="bg-slate-100 text-slate-800 font-extrabold">
                <tr>
                  <th className="p-2.5 text-left">Order ID</th>
                  <th className="p-2.5 text-left">ग्राहक</th>
                  <th className="p-2.5 text-left">राइडर</th>
                  <th className="p-2.5 text-left">पेमेंट</th>
                  <th className="p-2.5 text-right">राशि</th>
                  <th className="p-2.5 text-center">OTP</th>
                  <th className="p-2.5 text-left">स्थिति</th>
                  <th className="p-2.5 text-center">बिल</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {historicalOrders.slice(0, 60).map((o) => {
                  const payLabel =
                    o.paymentMethod === 'COD'
                      ? o.deliveryPaymentCollectionMode === 'UPI / QR'
                        ? 'COD (UPI/QR)'
                        : 'COD Cash'
                      : 'Prepaid';
                  const riderName =
                    o.deliveredByRiderName ||
                    o.assignedDeliveryBoyName ||
                    o.assignedRiderName ||
                    '—';
                  return (
                    <tr key={`audit-${o.orderId}`}>
                      <td className="p-2.5 font-extrabold tabular-nums">
                        {o.orderId}
                      </td>
                      <td className="p-2.5 font-semibold text-slate-700">
                        {o.customerName}
                      </td>
                      <td className="p-2.5 font-semibold text-slate-700">
                        {riderName}
                      </td>
                      <td className="p-2.5">{payLabel}</td>
                      <td className="p-2.5 text-right font-extrabold tabular-nums">
                        {formatINR(o.grandTotal)}
                      </td>
                      <td className="p-2.5 text-center">
                        {o.deliveryOtpVerified ||
                        o.returnRequest?.pickupOtpVerified
                          ? '✅'
                          : '—'}
                      </td>
                      <td className="p-2.5">
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 text-[10px] font-bold">
                          {o.status}
                          {o.codCashSettled ? ' · Settled' : ''}
                        </span>
                      </td>
                      <td className="p-2.5 text-center">
                        {onViewInvoice ? (
                          <button
                            type="button"
                            onClick={() => onViewInvoice(o)}
                            className="text-[11px] font-extrabold text-indigo-700 hover:underline cursor-pointer"
                          >
                            देखें
                          </button>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {historicalOrders.length === 0 && (
              <p className="p-6 text-center text-xs font-bold text-slate-500">
                कोई आर्काइव ऑर्डर नहीं मिला।
              </p>
            )}
          </div>
        </div>
      )}

      {subView === 'ledger' && (
        <div className="space-y-3">
          <div className="rounded-2xl bg-white border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-extrabold text-slate-900">
              ग्लोबल कमीशन दर: {globalCommission}%
            </span>
            <span className="font-bold text-slate-600">
              कैटेगरी नियम:{' '}
              {Object.keys(storeSettings.commissionConfig?.categoryPercents || {})
                .length}{' '}
              · सेलर नियम:{' '}
              {Object.keys(storeSettings.commissionConfig?.sellerOverrides || {})
                .length}
            </span>
          </div>

          <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-2">
            <p className="text-xs font-extrabold text-slate-900">
              🗑️ डैमेज / स्क्रैप रिटर्न लेजर ({scrapEntries.length})
            </p>
            {scrapEntries.length === 0 ? (
              <p className="text-xs text-slate-500">
                अभी कोई डैमेज/स्क्रैप प्रविष्टि नहीं है।
              </p>
            ) : (
              <div className="divide-y divide-slate-100 text-xs">
                {scrapEntries.slice(0, 40).map((entry) => (
                  <div
                    key={entry.id}
                    className="py-2 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div>
                      <p className="font-extrabold text-slate-900">
                        {entry.title} (Qty: {entry.qty})
                      </p>
                      <p className="text-[11px] text-slate-500">
                        ऑर्डर: {entry.orderId} · कारण: {entry.reason} ·{' '}
                        {entry.routedAt}
                      </p>
                    </div>
                    <span className="px-2 py-0.5 rounded-md bg-rose-100 text-rose-900 text-[10px] font-extrabold">
                      बिक्री स्टॉक से बाहर
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-2">
            <p className="text-xs font-extrabold text-slate-900">
              🛡️ एडमिन दुकान निरीक्षण लॉग ({(storeSettings.adminSellerAuditLogs || []).length})
            </p>
            {(storeSettings.adminSellerAuditLogs || []).length === 0 ? (
              <p className="text-xs text-slate-500">
                अभी कोई एडमिन दुकान निरीक्षण लॉग नहीं है।
              </p>
            ) : (
              <div className="divide-y divide-slate-100 text-xs">
                {(storeSettings.adminSellerAuditLogs || [])
                  .slice(0, 40)
                  .map((log) => (
                    <div
                      key={log.id}
                      className="py-2 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div>
                        <p className="font-extrabold text-slate-900">
                          {log.shopName} · {log.action}
                        </p>
                        {log.details && (
                          <p className="text-[11px] text-slate-500">
                            {log.details}
                          </p>
                        )}
                      </div>
                      <span className="text-[10px] font-bold text-slate-500 tabular-nums">
                        {log.at}
                      </span>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminSettlementAuditSection;
