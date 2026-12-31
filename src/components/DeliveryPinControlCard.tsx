import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { getActiveRoleUrl } from '../utils/storeIsolation';
import {
  AlertTriangle,
  Ban,
  Bike,
  Bot,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  MapPin,
  MessageCircle,
  Pencil,
  PhoneCall,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  UserX,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  DeliveryPartnerKycApplication,
  SellerKycStatus,
  StoreSettings,
} from '../types';
import { updateDeliveryKycStatusInCloud } from '../utils/firebaseStoreSync';
import {
  addAdminRider,
  AdminRiderAccount,
  approveAdminRiderKyc,
  deleteAdminRider,
  fetchAdminRiders,
  PublicRiderSummary,
  rejectAdminRiderKyc,
  updateAdminRider,
} from '../utils/serverAuthClient';

interface DeliveryPinControlCardProps {
  storeSettings: StoreSettings;
  onUpdateStoreSettings: (settings: StoreSettings) => void;
  onStatusChanged?: () => void;
  deliveryKycApplications?: DeliveryPartnerKycApplication[];
  onUpdateLocalDeliveryKycStatus?: (
    riderId: string,
    status: SellerKycStatus,
    extra?: { rejectionReason?: string }
  ) => void;
}

export const DeliveryPinControlCard: React.FC<DeliveryPinControlCardProps> = ({
  storeSettings,
  onUpdateStoreSettings,
  onStatusChanged,
  deliveryKycApplications = [],
  onUpdateLocalDeliveryKycStatus,
}) => {
  const [riders, setRiders] = useState<AdminRiderAccount[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  // Add New Rider form state
  const [showAddForm, setShowAddForm] = useState<boolean>(false);
  const [addName, setAddName] = useState<string>('');
  const [addMobile, setAddMobile] = useState<string>('');
  const [addPin, setAddPin] = useState<string>('');
  const [showAddPin, setShowAddPin] = useState<boolean>(false);
  const [addingRider, setAddingRider] = useState<boolean>(false);

  // Per-rider UI state
  const [revealedPinIds, setRevealedPinIds] = useState<Record<string, boolean>>(
    {}
  );
  const [copiedRiderId, setCopiedRiderId] = useState<string | null>(null);
  const [editingPinRiderId, setEditingPinRiderId] = useState<string | null>(
    null
  );
  const [editPinValue, setEditPinValue] = useState<string>('');
  const [showEditPin, setShowEditPin] = useState<boolean>(false);
  const [editingProfileRiderId, setEditingProfileRiderId] = useState<string | null>(
    null
  );
  const [editNameValue, setEditNameValue] = useState<string>('');
  const [editMobileValue, setEditMobileValue] = useState<string>('');
  const [busyRiderId, setBusyRiderId] = useState<string | null>(null);
  const [confirmDeleteRiderId, setConfirmDeleteRiderId] = useState<
    string | null
  >(null);
  const [rejectingKycId, setRejectingKycId] = useState<string | null>(null);
  const [kycRejectReason, setKycRejectReason] = useState<string>('');
  const [previewPhoto, setPreviewPhoto] = useState<{
    url: string;
    title: string;
  } | null>(null);

  const [errorMsg, setErrorMsg] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState<string>('');

  const syncToStoreSettings = useCallback(
    (nextPublicRiders: PublicRiderSummary[], updatedAt: string) => {
      const primaryVersion = nextPublicRiders[0]?.pinVersion || 1;
      onUpdateStoreSettings({
        ...storeSettings,
        deliveryPin: undefined,
        deliveryPinVersion: primaryVersion,
        deliveryPinUpdatedAt: updatedAt || new Date().toISOString(),
        deliveryRidersSync: nextPublicRiders.map((r) => ({
          id: r.id,
          name: r.name,
          mobileMasked: r.mobileMasked,
          active: r.active,
          pinVersion: r.pinVersion,
          pinLength: r.pinLength,
        })),
      });
      onStatusChanged?.();
    },
    [storeSettings, onUpdateStoreSettings, onStatusChanged]
  );

  const loadRiders = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await fetchAdminRiders();
      if (res.ok) {
        setRiders(res.riders);
      } else if (res.error) {
        setErrorMsg(res.error);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRiders();
  }, [loadRiders]);

  const kycByRiderId = useMemo(() => {
    const map = new Map<string, DeliveryPartnerKycApplication>();
    for (const app of deliveryKycApplications) {
      map.set(app.id, app);
    }
    return map;
  }, [deliveryKycApplications]);

  const aiFlaggedRiders = useMemo(
    () =>
      (storeSettings.aiSecurityFlags || []).filter(
        (f) => f.role === 'delivery' && !f.resolved
      ),
    [storeSettings.aiSecurityFlags]
  );

  const handleDismissRiderFlag = (flagId: string) => {
    const nextFlags = (storeSettings.aiSecurityFlags || []).map((f) =>
      f.id === flagId ? { ...f, resolved: true } : f
    );
    onUpdateStoreSettings({
      ...storeSettings,
      aiSecurityFlags: nextFlags,
    });
  };

  const pendingKycQueue = useMemo(() => {
    const list: DeliveryPartnerKycApplication[] = [];
    const seen = new Set<string>();
    for (const app of deliveryKycApplications) {
      if (app.status === 'pending_kyc' || app.status === 'pending_review') {
        list.push(app);
        seen.add(app.id);
      }
    }
    for (const rider of riders) {
      if (rider.kycStatus === 'pending_kyc' && !seen.has(rider.id)) {
        list.push({
          id: rider.id,
          fullName: rider.name,
          mobile: rider.mobile,
          vehicleType: rider.vehicleType || 'बाइक / स्कूटी (Bike / Scooty)',
          homeAddress: rider.homeAddress || '',
          city: rider.city || 'Kasganj',
          pincode: rider.pincode || '207123',
          gpsLat: rider.gpsLat || 0,
          gpsLng: rider.gpsLng || 0,
          liveSelfieUrl: '',
          liveVehiclePhotoUrl: '',
          status: 'pending_review',
          aiConfidenceScore: rider.aiConfidenceScore,
          aiSummary: rider.aiSummary,
          aiFlags: rider.aiFlags,
          submittedAt: rider.kycSubmittedAt || rider.updatedAt || '',
          submittedTimestamp: Date.now(),
        });
      }
    }
    return list.sort(
      (a, b) => (b.submittedTimestamp || 0) - (a.submittedTimestamp || 0)
    );
  }, [deliveryKycApplications, riders]);

  const activeCount = riders.filter((r) => r.active).length;

  const handleAddNewRider = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');
    const cleanName = addName.trim();
    const cleanMobile = addMobile.replace(/\D/g, '').slice(-10);
    const cleanPin = addPin.replace(/\D/g, '').slice(0, 6);

    if (cleanName.length < 2) {
      setErrorMsg('कृपया डिलीवरी बॉय का पूरा नाम दर्ज करें।');
      return;
    }
    if (cleanMobile.length !== 10) {
      setErrorMsg('कृपया सही 10 अंकों का मोबाइल नंबर दर्ज करें।');
      return;
    }
    if (cleanPin.length < 4 || cleanPin.length > 6) {
      setErrorMsg('कृपया 4 से 6 अंकों (0-9) का यूनिक PIN दर्ज करें।');
      return;
    }

    setAddingRider(true);
    try {
      const res = await addAdminRider({
        name: cleanName,
        mobile: cleanMobile,
        pin: cleanPin,
      });
      if (!res.ok) {
        setErrorMsg(res.error || 'नया डिलीवरी बॉय नहीं जुड़ सका।');
        return;
      }
      setRiders(res.riders);
      if (res.rider?.id) {
        setRevealedPinIds((prev) => ({ ...prev, [res.rider!.id]: true }));
      }
      syncToStoreSettings(res.publicRiders, res.updatedAt);
      setAddName('');
      setAddMobile('');
      setAddPin('');
      setShowAddForm(false);
      setSuccessMsg(
        `✅ "${cleanName}" को डिलीवरी स्टाफ में जोड़ दिया गया है! अब वे अपने व्यक्तिगत PIN से लॉगिन कर सकते हैं।`
      );
    } finally {
      setAddingRider(false);
    }
  };

  const handleSaveRiderPin = async (rider: AdminRiderAccount) => {
    setErrorMsg('');
    setSuccessMsg('');
    const cleanPin = editPinValue.replace(/\D/g, '').slice(0, 6);
    if (cleanPin.length < 4 || cleanPin.length > 6) {
      setErrorMsg('नया PIN 4 से 6 अंकों (0-9) का होना चाहिए।');
      return;
    }
    setBusyRiderId(rider.id);
    try {
      const res = await updateAdminRider(rider.id, { newPin: cleanPin });
      if (!res.ok) {
        setErrorMsg(res.error || 'PIN अपडेट नहीं हो सका।');
        return;
      }
      setRiders(res.riders);
      setRevealedPinIds((prev) => ({ ...prev, [rider.id]: true }));
      setEditingPinRiderId(null);
      setEditPinValue('');
      syncToStoreSettings(res.publicRiders, res.updatedAt);
      setSuccessMsg(
        `✅ "${rider.name}" का नया PIN सेव हो गया! केवल उनके फ़ोन का पुराना सेशन तुरंत लॉगआउट कर दिया गया है (बाकी राइडर्स पर कोई असर नहीं)।`
      );
    } finally {
      setBusyRiderId(null);
    }
  };

  const handleSaveRiderProfile = async (rider: AdminRiderAccount) => {
    setErrorMsg('');
    setSuccessMsg('');
    const cleanName = editNameValue.trim();
    const cleanMobile = editMobileValue.replace(/\D/g, '').slice(-10);
    if (cleanName.length < 2) {
      setErrorMsg('कृपया डिलीवरी बॉय का सही नाम (कम से कम 2 अक्षर) दर्ज करें।');
      return;
    }
    if (cleanMobile.length > 0 && cleanMobile.length !== 10) {
      setErrorMsg('कृपया सही 10 अंकों का मोबाइल नंबर दर्ज करें।');
      return;
    }
    setBusyRiderId(rider.id);
    try {
      const res = await updateAdminRider(rider.id, {
        name: cleanName,
        ...(cleanMobile.length === 10 ? { mobile: cleanMobile } : {}),
      });
      if (!res.ok) {
        setErrorMsg(res.error || 'नाम / मोबाइल नंबर अपडेट नहीं हो सका।');
        return;
      }
      setRiders(res.riders);
      setEditingProfileRiderId(null);
      setEditNameValue('');
      setEditMobileValue('');
      syncToStoreSettings(res.publicRiders, res.updatedAt);
      setSuccessMsg(
        `✅ डिलीवरी बॉय "${cleanName}"${cleanMobile ? ` (+91 ${cleanMobile})` : ''} की जानकारी अपडेट हो गई!`
      );
    } finally {
      setBusyRiderId(null);
    }
  };

  const handleToggleRiderActive = async (rider: AdminRiderAccount) => {
    setErrorMsg('');
    setSuccessMsg('');
    const nextActive = !rider.active;
    setBusyRiderId(rider.id);
    try {
      const res = await updateAdminRider(rider.id, { active: nextActive });
      if (!res.ok) {
        setErrorMsg(res.error || 'राइडर स्टेटस बदल नहीं सका।');
        return;
      }
      setRiders(res.riders);
      syncToStoreSettings(res.publicRiders, res.updatedAt);
      setSuccessMsg(
        nextActive
          ? `🟢 "${rider.name}" को अनब्लॉक (Active) कर दिया गया है — वे अब लॉगिन कर सकते हैं।`
          : `🔴 "${rider.name}" को तुरंत ब्लॉक (Blocked) कर दिया गया है — उनका ऐप एक्सेस बंद हो गया है।`
      );
    } finally {
      setBusyRiderId(null);
    }
  };

  const handleRemoveRider = async (rider: AdminRiderAccount) => {
    setErrorMsg('');
    setSuccessMsg('');
    setBusyRiderId(rider.id);
    try {
      const res = await deleteAdminRider(rider.id);
      if (!res.ok) {
        setErrorMsg(res.error || 'राइडर डिलीट नहीं हो सका।');
        return;
      }
      setRiders(res.riders);
      setConfirmDeleteRiderId(null);
      syncToStoreSettings(res.publicRiders, res.updatedAt);
      setSuccessMsg(
        `🗑️ "${rider.name}" को डिलीवरी स्टाफ से हटा दिया गया है और उनका एक्सेस स्थायी रूप से बंद कर दिया गया है।`
      );
    } finally {
      setBusyRiderId(null);
    }
  };

  const handleApproveDeliveryKyc = async (app: DeliveryPartnerKycApplication) => {
    setBusyRiderId(app.id);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await approveAdminRiderKyc(app.id);
      if (!res.ok) {
        setErrorMsg(
          res.error || 'डिलीवरी KYC अप्रूव नहीं हो सका। कृपया दोबारा प्रयास करें।'
        );
        return;
      }
      await updateDeliveryKycStatusInCloud(app.id, 'approved');
      onUpdateLocalDeliveryKycStatus?.(app.id, 'approved');
      setRiders(res.riders);
      syncToStoreSettings(res.publicRiders, res.updatedAt);
      setSuccessMsg(
        `✅ "${app.fullName}" (${app.vehicleType}) का डिलीवरी KYC अप्रूव और आईडी तुरंत चालू (Active) हो गई! अब वे +91 ${app.mobile} व PIN से लॉगिन कर सकते हैं।`
      );
    } finally {
      setBusyRiderId(null);
    }
  };

  const handleRejectDeliveryKyc = async (app: DeliveryPartnerKycApplication) => {
    const cleanReason =
      kycRejectReason.trim() ||
      'लाइव सेल्फ़ी या वाहन फ़ोटो स्पष्ट नहीं है — कृपया सही विवरण के साथ पुनः आवेदन करें।';
    setBusyRiderId(app.id);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await rejectAdminRiderKyc(app.id, cleanReason);
      if (!res.ok) {
        setErrorMsg(
          res.error || 'डिलीवरी KYC रिजेक्ट नहीं हो सका। कृपया दोबारा प्रयास करें।'
        );
        return;
      }
      await updateDeliveryKycStatusInCloud(app.id, 'rejected_kyc', {
        rejectionReason: cleanReason,
      });
      onUpdateLocalDeliveryKycStatus?.(app.id, 'rejected_kyc', {
        rejectionReason: cleanReason,
      });
      setRiders(res.riders);
      setRejectingKycId(null);
      setKycRejectReason('');
      syncToStoreSettings(res.publicRiders, res.updatedAt);
      setSuccessMsg(
        `❌ "${app.fullName}" का डिलीवरी KYC आवेदन अस्वीकृत (Rejected) कर दिया गया। कारण: ${cleanReason}`
      );
    } finally {
      setBusyRiderId(null);
    }
  };

  const handleCopyRiderPin = async (rider: AdminRiderAccount) => {
    if (!rider.activePin) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(rider.activePin);
      } else {
        throw new Error('Clipboard unavailable');
      }
    } catch {
      try {
        const el = document.createElement('textarea');
        el.value = rider.activePin;
        el.setAttribute('readonly', '');
        el.style.position = 'fixed';
        el.style.opacity = '0';
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        document.body.removeChild(el);
      } catch {
        // Ignore clipboard fallback errors
      }
    }
    setCopiedRiderId(rider.id);
    window.setTimeout(() => {
      setCopiedRiderId((cur) => (cur === rider.id ? null : cur));
    }, 2000);
  };

  const deliveryAppUrl = getActiveRoleUrl('delivery');

  return (
    <section
      aria-label="Individual Riders and PIN Control"
      className="rounded-2xl border-2 border-[#1D4ED8]/30 bg-white shadow-sm overflow-hidden"
    >
      {/* Header */}
      <div className="px-4 sm:px-5 py-3.5 text-white flex flex-wrap items-center justify-between gap-2 bg-gradient-to-r from-[#0F172A] via-[#1E3A8A] to-[#1D4ED8]">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-9 h-9 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
            <Users className="w-5 h-5 text-[#FFE500]" />
          </span>
          <div className="min-w-0">
            <h3 className="font-display font-extrabold text-sm sm:text-base leading-tight">
              🛵 डिलीवरी बॉय अलग PIN व सिंगल-पर्सन ब्लॉक नियंत्रण (Single-Rider PIN &amp; Block Control)
            </h3>
            <p className="text-[11px] text-blue-100 mt-0.5">
              हर डिलीवरी बॉय का अपना अलग PIN है — किसी एक राइडर को Block करने पर केवल वही राइडर लॉक होगा, बाकी सभी राइडर्स डिलीवरी करते रहेंगे।
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="px-2.5 py-1 rounded-lg border text-[11px] font-extrabold inline-flex items-center gap-1 bg-emerald-500/25 text-emerald-100 border-emerald-300/40">
            <ShieldCheck className="w-3.5 h-3.5" />
            {activeCount}/{riders.length} Active
          </span>
          <button
            type="button"
            onClick={() => void loadRiders()}
            disabled={loading}
            title="Refresh Riders List"
            className="w-8 h-8 rounded-lg bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
            />
          </button>
        </div>
      </div>

      <div className="p-4 sm:p-5 space-y-4">

        {/* 1A. AI-FLAGGED DELIVERY BOYS (ALERT-ONLY — MANUAL OWNER BLOCK/UNBLOCK) */}
        {aiFlaggedRiders.length > 0 && (
          <div className="p-3.5 rounded-2xl bg-amber-50 border-2 border-amber-300 space-y-2">
            <p className="text-xs font-extrabold text-amber-950 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                🤖 ऑटो-सुरक्षा अलर्ट: {aiFlaggedRiders.length} डिलीवरी पार्टनर चेतावनी (कोई राइडर ऑटो-ब्लॉक नहीं हुआ)
              </span>
            </p>
            <div className="space-y-2">
              {aiFlaggedRiders.slice(0, 5).map((flag) => {
                const matchedRider = riders.find(
                  (r) =>
                    r.id === flag.userId ||
                    (flag.mobile &&
                      r.mobile === flag.mobile.replace(/\D/g, '').slice(-10))
                );
                return (
                  <div
                    key={flag.id}
                    className="p-2.5 rounded-xl bg-white border border-amber-200 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-slate-900">
                        🛵 {flag.name}{' '}
                        <span className="font-mono text-slate-600">
                          ({flag.mobile})
                        </span>
                      </p>
                      <p className="text-[11px] font-bold text-red-800">
                        ⚠️ {flag.reason}
                      </p>
                      <p className="text-[10px] text-slate-500">
                        🕒 {flag.timestampLabel}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {matchedRider && (
                        <button
                          type="button"
                          disabled={busyRiderId === matchedRider.id}
                          onClick={() => void handleToggleRiderActive(matchedRider)}
                          className={`h-8 px-2.5 rounded-lg text-[11px] font-extrabold cursor-pointer ${
                            matchedRider.active
                              ? 'bg-red-600 hover:bg-red-700 text-white'
                              : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                          }`}
                        >
                          {matchedRider.active
                            ? '🚫 Block Only This Rider'
                            : '✅ Unblock (चालू करें)'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDismissRiderFlag(flag.id)}
                        className="h-8 px-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] font-bold text-slate-700 cursor-pointer"
                      >
                        ✓ Dismiss
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 1B. PENDING DELIVERY PARTNER LIVE CAMERA AI KYC VERIFICATION QUEUE */}
        <div
          className={`rounded-2xl border-2 p-3.5 sm:p-4 space-y-3 ${
            pendingKycQueue.length > 0
              ? 'bg-amber-50/95 border-amber-400 shadow-sm'
              : 'bg-blue-50/60 border-blue-200'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  pendingKycQueue.length > 0
                    ? 'bg-amber-500 text-white'
                    : 'bg-[#1D4ED8] text-white'
                }`}
              >
                <Camera className="w-5 h-5" />
              </div>
              <div>
                <h4 className="font-display font-extrabold text-xs sm:text-sm text-slate-900 flex flex-wrap items-center gap-2">
                  <span>
                    🆕 नए डिलीवरी पार्टनर स्मार्ट KYC जाँच (Pending Delivery KYC)
                  </span>
                  {pendingKycQueue.length > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-black">
                      {pendingKycQueue.length} लंबित (Pending)
                    </span>
                  )}
                </h4>
                <p className="text-[11px] font-semibold text-slate-600">
                  लाइव सेल्फ़ी, वाहन फ़ोटो व GPS लोकेशन जांचकर 1-Tap Approve या Reject करें।
                </p>
              </div>
            </div>
          </div>

          {pendingKycQueue.length === 0 ? (
            <div className="rounded-xl bg-white/85 border border-blue-200 px-3.5 py-2.5 text-xs font-bold text-blue-950 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                अभी कोई नया डिलीवरी पार्टनर KYC लंबित नहीं है। नया आवेदन आते ही यहाँ
                तुरंत दिखेगा।
              </span>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3">
              {pendingKycQueue.map((app) => {
                const isBusy = busyRiderId === app.id;
                const hasGps =
                  Boolean(app.gpsLat) &&
                  Boolean(app.gpsLng) &&
                  (app.gpsLat !== 0 || app.gpsLng !== 0);
                const mapsUrl = `https://www.google.com/maps?q=${app.gpsLat},${app.gpsLng}`;

                return (
                  <div
                    key={app.id}
                    className="rounded-2xl bg-white border-2 border-amber-300 p-3.5 space-y-3 shadow-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h5 className="font-display font-extrabold text-sm sm:text-base text-slate-900">
                            🛵 {app.fullName}
                          </h5>
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-black">
                            ⏳ स्मार्ट जांच पेंडिंग
                          </span>
                          {typeof app.aiConfidenceScore === 'number' && (
                            <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-900 border border-indigo-200 text-[10px] font-black inline-flex items-center gap-1">
                              <Bot className="w-3 h-3" />
                              <span>स्मार्ट स्कोर: {app.aiConfidenceScore}%</span>
                            </span>
                          )}
                        </div>
                        <p className="text-xs font-bold text-blue-800 mt-0.5 inline-flex items-center gap-1">
                          <Bike className="w-3.5 h-3.5" />
                          <span>{app.vehicleType}</span>
                        </p>
                        {(app.aiSummary ||
                          (Array.isArray(app.aiFlags) &&
                            app.aiFlags.length > 0)) && (
                          <div className="mt-1.5 p-2 rounded-lg bg-amber-50 border border-amber-200 text-[11px] font-bold text-amber-950 space-y-0.5">
                            {app.aiSummary && <p>🤖 {app.aiSummary}</p>}
                            {Array.isArray(app.aiFlags) &&
                              app.aiFlags.map((flag, idx) => (
                                <p key={idx} className="text-red-800">
                                  ⚠️ {flag}
                                </p>
                              ))}
                          </div>
                        )}
                        <div className="mt-1 flex flex-wrap items-center gap-3 text-xs">
                          <a
                            href={`tel:+91${app.mobile}`}
                            className="inline-flex items-center gap-1 font-mono font-extrabold text-blue-800 hover:underline"
                          >
                            <PhoneCall className="w-3.5 h-3.5 text-blue-600" />
                            <span>+91 {app.mobile}</span>
                          </a>
                          {app.submittedAt && (
                            <span className="text-[11px] font-semibold text-slate-500">
                              🕒 {app.submittedAt}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Live Selfie & Live Vehicle Photo */}
                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-50">
                        {app.liveSelfieUrl ? (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewPhoto({
                                url: app.liveSelfieUrl,
                                title: `📸 लाइव सेल्फ़ी — ${app.fullName}`,
                              })
                            }
                            className="relative w-full h-32 block cursor-pointer"
                          >
                            <img
                              src={app.liveSelfieUrl}
                              alt={`Live Selfie - ${app.fullName}`}
                              className="w-full h-full object-cover"
                              loading="lazy"
                              decoding="async"
                            />
                            <span className="absolute bottom-1.5 right-1.5 px-2 py-0.5 rounded-md bg-slate-900/75 text-white text-[10px] font-bold inline-flex items-center gap-1">
                              <ZoomIn className="w-3 h-3" />
                              <span>बड़ा देखें</span>
                            </span>
                          </button>
                        ) : (
                          <div className="h-32 flex items-center justify-center text-[11px] font-bold text-slate-400 p-2 text-center">
                            सेल्फ़ी उपलब्ध नहीं
                          </div>
                        )}
                        <p className="text-[10px] font-extrabold text-center text-slate-700 py-1 bg-slate-100">
                          📸 लाइव सेल्फ़ी (Selfie)
                        </p>
                      </div>

                      <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-50">
                        {app.liveVehiclePhotoUrl ? (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewPhoto({
                                url: app.liveVehiclePhotoUrl,
                                title: `🛵 वाहन फ़ोटो — ${app.fullName} (${app.vehicleType})`,
                              })
                            }
                            className="relative w-full h-32 block cursor-pointer"
                          >
                            <img
                              src={app.liveVehiclePhotoUrl}
                              alt={`Live Vehicle - ${app.fullName}`}
                              className="w-full h-full object-cover"
                              loading="lazy"
                              decoding="async"
                            />
                            <span className="absolute bottom-1.5 right-1.5 px-2 py-0.5 rounded-md bg-slate-900/75 text-white text-[10px] font-bold inline-flex items-center gap-1">
                              <ZoomIn className="w-3 h-3" />
                              <span>बड़ा देखें</span>
                            </span>
                          </button>
                        ) : (
                          <div className="h-32 flex items-center justify-center text-[11px] font-bold text-slate-400 p-2 text-center">
                            वाहन फ़ोटो उपलब्ध नहीं
                          </div>
                        )}
                        <p className="text-[10px] font-extrabold text-center text-slate-700 py-1 bg-slate-100">
                          🛵 वाहन / बैग की लाइव फ़ोटो
                        </p>
                      </div>
                    </div>

                    {/* Address & GPS Link */}
                    {(app.homeAddress || hasGps) && (
                      <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
                        {app.homeAddress && (
                          <p className="font-semibold text-slate-800 flex items-start gap-1.5">
                            <MapPin className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                            <span>
                              {app.homeAddress}, <strong>{app.city}</strong> — PIN:{' '}
                              <strong className="font-mono">{app.pincode}</strong>
                            </span>
                          </p>
                        )}
                        {hasGps && (
                          <a
                            href={mapsUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-blue-700 hover:underline"
                          >
                            <span>📍 Google Maps पर लाइव GPS लोकेशन देखें</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    )}

                    {/* Approve / Reject Controls */}
                    {rejectingKycId === app.id ? (
                      <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 space-y-2">
                        <p className="text-xs font-extrabold text-red-900">
                          अस्वीकार करने का कारण लिखें:
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {[
                            'सेल्फ़ी साफ़ नहीं है',
                            'वाहन की फ़ोटो साफ़ नहीं दिखी',
                            'GPS लोकेशन/पता सही नहीं मिला',
                          ].map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => setKycRejectReason(preset)}
                              className="px-2 py-1 rounded-lg bg-white border border-red-200 text-[10px] font-bold text-red-800 hover:bg-red-100 cursor-pointer"
                            >
                              {preset}
                            </button>
                          ))}
                        </div>
                        <input
                          type="text"
                          value={kycRejectReason}
                          onChange={(e) => setKycRejectReason(e.target.value)}
                          placeholder="रिजेक्ट करने का कारण..."
                          className="w-full h-9 px-3 rounded-lg bg-white border border-red-300 text-xs font-semibold text-slate-900"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleRejectDeliveryKyc(app)}
                            className="flex-1 min-h-[38px] rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer"
                          >
                            🚫 कन्फर्म Reject करें
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRejectingKycId(null);
                              setKycRejectReason('');
                            }}
                            className="min-h-[38px] px-3 rounded-xl bg-white border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleApproveDeliveryKyc(app)}
                          className="min-h-[42px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>✅ Approve &amp; Activate Rider</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setRejectingKycId(app.id);
                            setKycRejectReason('');
                          }}
                          className="min-h-[42px] px-3 rounded-xl bg-red-50 hover:bg-red-100 border border-red-300 text-red-800 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Ban className="w-4 h-4" />
                          <span>🚫 Reject KYC</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 2. ADD NEW RIDER BUTTON & FORM */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs sm:text-sm font-extrabold text-[#1E3A8A]">
              रजिस्टर्ड डिलीवरी राइडर्स ({riders.length})
            </p>
            <p className="text-[11px] text-slate-500">
              किसी एक राइडर का PIN बदलने या ब्लॉक करने पर बाकी राइडर्स बिना रुकावट काम करते रहेंगे
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setShowAddForm((prev) => !prev);
              setErrorMsg('');
              setSuccessMsg('');
            }}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#1D4ED8] to-[#0F766E] hover:opacity-95 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
          >
            {showAddForm ? (
              <>
                <X className="w-4 h-4" />
                <span>बंद करें (Close)</span>
              </>
            ) : (
              <>
                <UserPlus className="w-4 h-4" />
                <span>+ नया डिलीवरी बॉय जोड़ें (Add New Rider)</span>
              </>
            )}
          </button>
        </div>

        {showAddForm && (
          <form
            onSubmit={(e) => void handleAddNewRider(e)}
            className="rounded-xl border-2 border-blue-200 bg-blue-50/50 p-4 space-y-3"
          >
            <p className="text-xs font-extrabold text-[#1E3A8A] flex items-center gap-1.5">
              <Plus className="w-4 h-4" />
              <span>नया डिलीवरी बॉय अकाउंट बनाएं</span>
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] font-bold text-[#3E2723] mb-1">
                  पूरा नाम (Rider Full Name) *
                </label>
                <input
                  type="text"
                  maxLength={48}
                  required
                  value={addName}
                  onChange={(e) => setAddName(e.target.value)}
                  placeholder="जैसे: Rahul Sharma"
                  className="w-full h-10 px-3 rounded-lg bg-white border border-slate-300 text-xs font-bold text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#3E2723] mb-1">
                  मोबाइल नंबर (10-digit Mobile) *
                </label>
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  required
                  value={addMobile}
                  onChange={(e) =>
                    setAddMobile(e.target.value.replace(/\D/g, '').slice(0, 10))
                  }
                  placeholder="98XXXXXXXX"
                  className="w-full h-10 px-3 rounded-lg bg-white border border-slate-300 text-xs font-mono font-bold text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#3E2723] mb-1">
                  यूनिक PIN (4 से 6 अंक) *
                </label>
                <div className="relative">
                  <input
                    type={showAddPin ? 'text' : 'password'}
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={addPin}
                    onChange={(e) =>
                      setAddPin(e.target.value.replace(/\D/g, '').slice(0, 6))
                    }
                    placeholder="जैसे: 4589 या 223344"
                    className="w-full h-10 pl-3 pr-9 rounded-lg bg-white border border-slate-300 text-xs font-mono font-extrabold tracking-[0.2em] text-[#0F172A] placeholder:tracking-normal placeholder:font-sans focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowAddPin((p) => !p)}
                    aria-label={showAddPin ? 'Hide PIN' : 'Show PIN'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    {showAddPin ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>
            </div>
            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="min-h-[38px] px-3.5 rounded-lg bg-white border border-slate-300 text-xs font-bold text-slate-700 cursor-pointer"
              >
                रद्द करें
              </button>
              <button
                type="submit"
                disabled={addingRider}
                className="min-h-[38px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {addingRider
                    ? 'जुड़ रहा है...'
                    : '✅ डिलीवरी बॉय सेव करें (Save Rider)'}
                </span>
              </button>
            </div>
          </form>
        )}

        {/* 3. FEEDBACK MESSAGES */}
        {errorMsg && (
          <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs font-bold text-red-800">
            {errorMsg}
          </div>
        )}
        {successMsg && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs font-bold text-emerald-800">
            {successMsg}
          </div>
        )}

        {/* 4. REGISTERED RIDERS LIST */}
        {loading ? (
          <div className="py-6 text-center text-xs font-bold text-slate-500">
            डिलीवरी स्टाफ सूची लोड हो रही है...
          </div>
        ) : riders.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-5 text-center text-xs text-slate-600">
            अभी कोई डिलीवरी बॉय रजिस्टर नहीं है। ऊपर{' '}
            <strong>&quot;+ नया डिलीवरी बॉय जोड़ें&quot;</strong> बटन पर क्लिक करें।
          </div>
        ) : (
          <div className="space-y-3">
            {riders.map((rider) => {
              const isRevealed = Boolean(revealedPinIds[rider.id]);
              const isEditingPin = editingPinRiderId === rider.id;
              const isBusy = busyRiderId === rider.id;
              const isConfirmDelete = confirmDeleteRiderId === rider.id;
              const isCopied = copiedRiderId === rider.id;
              const kycDoc = kycByRiderId.get(rider.id);
              const riderVehicle = kycDoc?.vehicleType || rider.vehicleType;
              const riderAddress = kycDoc?.homeAddress || rider.homeAddress;
              const riderCity = kycDoc?.city || rider.city;
              const riderPincode = kycDoc?.pincode || rider.pincode;
              const riderGpsLat = kycDoc?.gpsLat ?? rider.gpsLat;
              const riderGpsLng = kycDoc?.gpsLng ?? rider.gpsLng;
              const riderAiScore =
                kycDoc?.aiConfidenceScore ?? rider.aiConfidenceScore;
              const hasRiderGps =
                typeof riderGpsLat === 'number' &&
                typeof riderGpsLng === 'number' &&
                (riderGpsLat !== 0 || riderGpsLng !== 0);
              const maskedPin = '•'.repeat(
                rider.activePin ? rider.activePin.length : rider.pinLength || 6
              );
              const waTarget =
                rider.mobile && rider.mobile.length === 10
                  ? `91${rider.mobile}`
                  : '';
              const waShareHref = rider.activePin
                ? `https://wa.me/${waTarget}?text=${encodeURIComponent(
                    `🛵 *ZivkoShop Delivery App — आपका पर्सनल लॉगिन*\n👤 नाम: *${rider.name}*\n🔗 App Link: ${deliveryAppUrl}\n🔐 आपका व्यक्तिगत PIN: *${rider.activePin}*\n(कृपया अपना PIN किसी को न बताएं)`
                  )}`
                : '';

              return (
                <div
                  key={rider.id}
                  className={`rounded-xl border-2 p-3.5 space-y-3 transition-colors ${
                    rider.active
                      ? 'border-slate-200 bg-slate-50/70'
                      : 'border-red-200 bg-red-50/50'
                  }`}
                >
                  {/* Top Row: Rider Identity + Status Badge */}
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-display font-extrabold text-sm text-[#0F172A]">
                          {rider.name}
                        </p>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold border ${
                            rider.active
                              ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                              : 'bg-red-100 text-red-800 border-red-300'
                          }`}
                        >
                          {rider.active
                            ? '🟢 चालू / Active'
                            : '🔴 बंद / Blocked'}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-[10px] font-bold text-slate-600">
                          PIN v{rider.pinVersion}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 mt-1 text-xs text-slate-600">
                        {rider.mobile ? (
                          <a
                            href={`tel:+91${rider.mobile}`}
                            className="font-mono font-bold text-[#1D4ED8] hover:underline inline-flex items-center gap-1"
                          >
                            <PhoneCall className="w-3 h-3" />
                            <span>+91 {rider.mobile}</span>
                          </a>
                        ) : (
                          <span className="text-slate-400">No mobile</span>
                        )}
                        {rider.updatedAt && (
                          <span className="text-[10px] text-slate-500">
                            Updated:{' '}
                            {new Date(rider.updatedAt).toLocaleString('en-IN', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        )}
                        {riderVehicle && (
                          <span className="px-1.5 py-0.5 rounded bg-blue-50 border border-blue-200 text-[10px] font-bold text-blue-900">
                            🛵 {riderVehicle}
                          </span>
                        )}
                        {typeof riderAiScore === 'number' && (
                          <span className="px-1.5 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-[10px] font-black text-indigo-900">
                            🛡️ स्मार्ट: {riderAiScore}%
                          </span>
                        )}
                      </div>
                      {(riderAddress || hasRiderGps || kycDoc?.liveSelfieUrl || kycDoc?.liveVehiclePhotoUrl) && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                          {riderAddress && (
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="w-3 h-3 text-rose-600 shrink-0" />
                              <span>
                                {riderAddress}
                                {riderCity ? `, ${riderCity}` : ''}
                                {riderPincode ? ` - ${riderPincode}` : ''}
                              </span>
                            </span>
                          )}
                          {hasRiderGps && (
                            <a
                              href={`https://www.google.com/maps?q=${riderGpsLat},${riderGpsLng}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-blue-700 font-extrabold hover:underline inline-flex items-center gap-0.5"
                            >
                              <span>📍 GPS Maps</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                          {kycDoc?.liveSelfieUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewPhoto({
                                  url: kycDoc.liveSelfieUrl,
                                  title: `📸 लाइव सेल्फ़ी — ${rider.name}`,
                                })
                              }
                              className="px-2 py-0.5 rounded bg-white border border-slate-300 text-[10px] font-bold text-slate-800 hover:bg-slate-100 cursor-pointer"
                            >
                              📸 Selfie देखें
                            </button>
                          )}
                          {kycDoc?.liveVehiclePhotoUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewPhoto({
                                  url: kycDoc.liveVehiclePhotoUrl,
                                  title: `🛵 वाहन फ़ोटो — ${rider.name}`,
                                })
                              }
                              className="px-2 py-0.5 rounded bg-white border border-slate-300 text-[10px] font-bold text-slate-800 hover:bg-slate-100 cursor-pointer"
                            >
                              🛵 Vehicle देखें
                            </button>
                          )}
                        </div>
                      )}
                      {rider.kycStatus === 'rejected_kyc' && rider.kycRejectionReason && (
                        <p className="mt-1 text-[11px] font-bold text-red-700">
                          🚫 KYC Rejected: {rider.kycRejectionReason}
                        </p>
                      )}
                    </div>

                    {/* Individual PIN Display + Eye Toggle */}
                    <div className="flex flex-wrap items-center gap-1.5 bg-white border border-blue-200 rounded-xl px-2.5 py-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-[#1D4ED8]" />
                      <span className="font-mono font-black text-sm tracking-[0.22em] text-[#0F172A] tabular-nums">
                        {isRevealed
                          ? rider.activePin || 'Change PIN'
                          : maskedPin}
                      </span>
                      <button
                        type="button"
                        disabled={!rider.activePin}
                        onClick={() =>
                          setRevealedPinIds((prev) => ({
                            ...prev,
                            [rider.id]: !prev[rider.id],
                          }))
                        }
                        title={isRevealed ? 'Hide PIN' : 'Show PIN'}
                        className="p-1 rounded-md hover:bg-slate-100 text-slate-600 cursor-pointer disabled:opacity-40"
                      >
                        {isRevealed ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                      {rider.activePin && (
                        <button
                          type="button"
                          onClick={() => void handleCopyRiderPin(rider)}
                          title="Copy PIN"
                          className="p-1 rounded-md hover:bg-slate-100 text-slate-600 cursor-pointer"
                        >
                          {isCopied ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Per-Rider Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {/* 0) Edit Rider Name & Phone */}
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        if (editingProfileRiderId === rider.id) {
                          setEditingProfileRiderId(null);
                        } else {
                          setEditingProfileRiderId(rider.id);
                          setEditNameValue(rider.name);
                          setEditMobileValue(rider.mobile || '');
                          setEditingPinRiderId(null);
                          setConfirmDeleteRiderId(null);
                        }
                      }}
                      className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>नाम / फ़ोन बदलें</span>
                    </button>

                    {/* 1) Change Individual PIN */}
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        if (isEditingPin) {
                          setEditingPinRiderId(null);
                          setEditPinValue('');
                        } else {
                          setEditingPinRiderId(rider.id);
                          setEditPinValue('');
                          setEditingProfileRiderId(null);
                          setConfirmDeleteRiderId(null);
                        }
                      }}
                      className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>PIN बदलें (Change PIN)</span>
                    </button>

                    {/* 2) Block / Unblock Individual Rider */}
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleToggleRiderActive(rider)}
                      className={`min-h-[34px] px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 ${
                        rider.active
                          ? 'bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300'
                          : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      }`}
                    >
                      {rider.active ? (
                        <>
                          <UserX className="w-3.5 h-3.5" />
                          <span>🚫 Block Only This Rider</span>
                        </>
                      ) : (
                        <>
                          <UserCheck className="w-3.5 h-3.5" />
                          <span>✅ Unblock (चालू करें)</span>
                        </>
                      )}
                    </button>

                    {/* Share Login via WhatsApp */}
                    {waShareHref && (
                      <a
                        href={waShareHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white text-[11px] font-extrabold inline-flex items-center gap-1"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>WhatsApp PIN</span>
                      </a>
                    )}

                    {/* 3) Remove Rider */}
                    {isConfirmDelete ? (
                      <div className="inline-flex items-center gap-1.5 bg-red-100 border border-red-300 rounded-lg px-2 py-1">
                        <span className="text-[10px] font-extrabold text-red-900">
                          हटाएं?
                        </span>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleRemoveRider(rider)}
                          className="px-2 py-0.5 rounded bg-red-600 hover:bg-red-700 text-white text-[10px] font-extrabold cursor-pointer"
                        >
                          हाँ, डिलीट करें
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteRiderId(null)}
                          className="px-2 py-0.5 rounded bg-white text-slate-700 border border-slate-300 text-[10px] font-bold cursor-pointer"
                        >
                          नहीं
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setConfirmDeleteRiderId(rider.id);
                          setEditingPinRiderId(null);
                        }}
                        className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-white hover:bg-red-50 text-red-700 border border-red-200 text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>डिलीट करें</span>
                      </button>
                    )}
                  </div>

                  {/* Inline Edit Name & Mobile Form */}
                  {editingProfileRiderId === rider.id && (
                    <div className="rounded-xl bg-white border border-slate-300 p-3 grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="text"
                        value={editNameValue}
                        onChange={(e) => setEditNameValue(e.target.value)}
                        placeholder="डिलीवरी बॉय का नाम"
                        className="h-10 px-3 rounded-lg bg-slate-50 border border-slate-300 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-800"
                      />
                      <input
                        type="tel"
                        inputMode="numeric"
                        maxLength={10}
                        value={editMobileValue}
                        onChange={(e) =>
                          setEditMobileValue(
                            e.target.value.replace(/\D/g, '').slice(0, 10)
                          )
                        }
                        placeholder="10-अंकों का मोबाइल नंबर"
                        className="h-10 px-3 rounded-lg bg-slate-50 border border-slate-300 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-800"
                      />
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleSaveRiderProfile(rider)}
                          className="flex-1 h-10 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer"
                        >
                          {isBusy ? 'Saving...' : '✅ सेव करें'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingProfileRiderId(null)}
                          className="h-10 px-3 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Inline Change Individual PIN Input */}
                  {isEditingPin && (
                    <div className="rounded-xl bg-white border border-blue-200 p-3 flex flex-col sm:flex-row sm:items-center gap-2">
                      <div className="relative flex-1">
                        <input
                          type={showEditPin ? 'text' : 'password'}
                          inputMode="numeric"
                          maxLength={6}
                          value={editPinValue}
                          onChange={(e) =>
                            setEditPinValue(
                              e.target.value.replace(/\D/g, '').slice(0, 6)
                            )
                          }
                          placeholder={`${rider.name} का नया 4-6 अंकों का PIN`}
                          className="w-full h-10 pl-3 pr-9 rounded-lg bg-slate-50 border border-slate-300 text-xs font-mono font-extrabold tracking-[0.2em] text-[#0F172A] placeholder:tracking-normal placeholder:font-sans focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowEditPin((p) => !p)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 cursor-pointer"
                        >
                          {showEditPin ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={isBusy || editPinValue.length < 4}
                          onClick={() => void handleSaveRiderPin(rider)}
                          className="h-10 px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer"
                        >
                          {isBusy ? 'Saving...' : '✅ नया PIN सेव करें'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPinRiderId(null);
                            setEditPinValue('');
                          }}
                          className="h-10 px-3 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Live KYC Selfie / Vehicle Photo Zoom Lightbox */}
      {previewPhoto && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[70] bg-slate-950/85 flex items-center justify-center p-4"
          onClick={() => setPreviewPhoto(null)}
        >
          <div
            className="max-w-lg w-full rounded-2xl bg-white overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold truncate">
                {previewPhoto.title}
              </span>
              <button
                type="button"
                onClick={() => setPreviewPhoto(null)}
                className="w-8 h-8 rounded-lg bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 bg-slate-100 flex items-center justify-center">
              <img
                src={previewPhoto.url}
                alt={previewPhoto.title}
                className="max-h-[75vh] w-auto object-contain rounded-xl"
                loading="lazy"
                decoding="async"
              />
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
