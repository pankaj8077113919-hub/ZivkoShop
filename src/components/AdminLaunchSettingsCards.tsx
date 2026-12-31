import React, { useEffect, useState } from 'react';
import {
  Building2,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Globe,
  IndianRupee,
  KeyRound,
  Link2,
  MapPin,
  MessageCircle,
  PhoneCall,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Store,
  Truck,
} from 'lucide-react';
import {
  Product,
  SellerKycApplication,
  SellerKycStatus,
  ServiceablePincode,
  StoreOrder,
  StoreSettings,
} from '../types';
import {
  formatIndianDisplayPhone,
  getAllowedPincodeList,
  isLocalDeliveryMode,
  normalizeIndianPhone10,
  normalizeIndianPhone91,
} from '../utils/inventory';
import {
  fetchServerSecretsStatus,
  ServerSecretsStatus,
} from '../utils/serverAuthClient';
import { AdminCustomerControlCard } from './AdminCustomerControlCard';
import { AdminSellersTab } from './AdminSellersTab';
import { DeliveryPinControlCard } from './DeliveryPinControlCard';

interface AdminLaunchSettingsCardsProps {
  storeSettings: StoreSettings;
  onUpdateStoreSettings: (settings: StoreSettings) => void;
  products?: Product[];
  orders?: StoreOrder[];
  sellerKycApplications?: SellerKycApplication[];
  onUpdateLocalSellerKycStatus?: (
    sellerId: string,
    status: SellerKycStatus,
    extra?: { rejectionReason?: string; commissionPercent?: number }
  ) => void;
  onUpdateProduct?: (productId: string, updates: Partial<Product>) => void;
  onDeleteProduct?: (productId: string) => void;
}

const NEARBY_KASGANJ_TOWNS: { name: string; pincode: string }[] = [
  { name: 'Kasganj', pincode: '207123' },
  { name: 'Soron', pincode: '207403' },
  { name: 'Ganjdundwara', pincode: '207242' },
  { name: 'Etah', pincode: '207001' },
  { name: 'Sahawar', pincode: '207245' },
  { name: 'Patiali', pincode: '207243' },
];

export const AdminLaunchSettingsCards: React.FC<
  AdminLaunchSettingsCardsProps
> = ({
  storeSettings,
  onUpdateStoreSettings,
  products = [],
  orders = [],
  sellerKycApplications = [],
  onUpdateLocalSellerKycStatus,
  onUpdateProduct,
  onDeleteProduct,
}) => {
  // 0. Custom Delivery Charge Control State (Firestore storeConfig/settings)
  const [deliveryFeeInput, setDeliveryFeeInput] = useState<string>(() =>
    String(
      typeof storeSettings.deliveryFee === 'number' &&
        Number.isFinite(storeSettings.deliveryFee)
        ? Math.max(0, Math.round(storeSettings.deliveryFee))
        : 40
    )
  );
  const [freeThresholdInput, setFreeThresholdInput] = useState<string>(() =>
    String(
      typeof storeSettings.freeDeliveryThreshold === 'number' &&
        Number.isFinite(storeSettings.freeDeliveryThreshold)
        ? Math.max(0, Math.round(storeSettings.freeDeliveryThreshold))
        : 499
    )
  );
  const [allDeliveryFree, setAllDeliveryFree] = useState<boolean>(
    Boolean(storeSettings.allDeliveryFree)
  );
  const [chargeSavedMsg, setChargeSavedMsg] = useState('');
  const [copiedAppLinkId, setCopiedAppLinkId] = useState<string | null>(null);

  const appOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin.replace(/\/+$/, '')
      : '';

  const directAppLinks = [
    {
      id: 'customer',
      title: 'Customer Store Link (ग्राहक स्टोर)',
      subtitle: 'Grahakon ko bhejein — seedha Pankaj Mega Mart storefront khulega',
      pwaName: 'Pankaj Mega Mart',
      url: `${appOrigin}/`,
      altPath: '/',
      badgeClass: 'bg-pink-100 text-[#AD1457] border-pink-200',
      iconBgClass: 'bg-[#D81B60]/10 text-[#D81B60] border-[#D81B60]/20',
      Icon: Store,
      whatsappText: `🛍️ *Pankaj Mega Mart — Online Shopping*\nKasganj ka apna bharosemand online store! Ghar baithe order karein:\n${appOrigin}/`,
    },
    {
      id: 'delivery',
      title: 'Delivery Boy App Link (डिलीवरी बॉय ऐप)',
      subtitle: 'Delivery rider ko bhejein — seedha Delivery Boy Panel khulega',
      pwaName: 'Pankaj Mega Mart Delivery',
      url: `${appOrigin}/?mode=delivery`,
      altPath: '/delivery',
      badgeClass: 'bg-blue-100 text-blue-800 border-blue-200',
      iconBgClass: 'bg-blue-100 text-blue-700 border-blue-200',
      Icon: Truck,
      whatsappText: `🛵 *Pankaj Mega Mart Delivery — Delivery Boy App*\nIs link ko khol kar "Add to Home Screen" karein aur apna Delivery PIN daal kar orders deliver karein:\n${appOrigin}/?mode=delivery`,
    },
    {
      id: 'admin',
      title: 'Owner Admin Panel Link (ओनर एडमिन पैनल)',
      subtitle: 'Sirf Owner ke liye — seedha Admin PIN Login screen khulegi',
      pwaName: 'Pankaj Mega Mart Admin',
      url: `${appOrigin}/?mode=admin`,
      altPath: '/admin',
      badgeClass: 'bg-amber-100 text-[#3E2723] border-amber-300',
      iconBgClass: 'bg-[#3E2723]/10 text-[#3E2723] border-[#3E2723]/20',
      Icon: ShieldCheck,
      whatsappText: `🔐 *Pankaj Mega Mart Admin — Owner Control Panel*\nDirect Admin Login Link (Add to Home Screen as "Pankaj Mega Mart Admin"):\n${appOrigin}/?mode=admin`,
    },
  ] as const;

  const handleCopyAppLink = async (id: string, url: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        throw new Error('Clipboard API unavailable');
      }
    } catch {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = url;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        // Ignore clipboard fallback error
      }
    }
    setCopiedAppLinkId(id);
    window.setTimeout(() => {
      setCopiedAppLinkId((current) => (current === id ? null : current));
    }, 2200);
  };

  // 0B. Delivery OTP Security Toggle State
  const [requireDeliveryOtp, setRequireDeliveryOtp] = useState<boolean>(
    storeSettings.requireDeliveryOtp !== false
  );
  const [otpSavedMsg, setOtpSavedMsg] = useState('');

  // 0C. Master Contact & Number Control State (Firestore storeConfig/settings)
  const [ownerCallNumber, setOwnerCallNumber] = useState<string>(() =>
    normalizeIndianPhone10(
      storeSettings.ownerCallNumber || storeSettings.supportPhone || '8077113919'
    )
  );
  const [masterWhatsappInput, setMasterWhatsappInput] = useState<string>(() =>
    normalizeIndianPhone10(storeSettings.whatsappNumber || '8077113919')
  );
  const [masterCareInput, setMasterCareInput] = useState<string>(() =>
    normalizeIndianPhone10(storeSettings.supportPhone || '8077113919')
  );
  const [deliverySupportNumber, setDeliverySupportNumber] = useState<string>(
    () =>
      storeSettings.deliverySupportNumber
        ? normalizeIndianPhone10(storeSettings.deliverySupportNumber, '')
        : ''
  );
  const [masterOwnerEmail, setMasterOwnerEmail] = useState<string>(
    storeSettings.ownerEmail || 'pankaj8077113919@gmail.com'
  );
  const [masterContactSavedMsg, setMasterContactSavedMsg] = useState('');

  // 1. Delivery Area & Scaling Settings State
  const [deliveryMode, setDeliveryMode] = useState<'local' | 'all-india'>(() =>
    isLocalDeliveryMode(storeSettings) ? 'local' : 'all-india'
  );
  const [allowedPincodesText, setAllowedPincodesText] = useState<string>(() =>
    getAllowedPincodeList(storeSettings).join(', ')
  );
  const [deliverySavedMsg, setDeliverySavedMsg] = useState('');

  // 2. Store Profile & Policies State
  const [shopName, setShopName] = useState(
    storeSettings.shopName || 'Pankaj Mega Mart'
  );
  const [shopAddress, setShopAddress] = useState(
    storeSettings.shopAddress || 'Kasganj, Uttar Pradesh - 207123'
  );
  const [gstinInput, setGstinInput] = useState(storeSettings.gstin || '');
  const [supportPhone, setSupportPhone] = useState(
    storeSettings.supportPhone || '+91 80771 13919'
  );
  const [whatsappNumber, setWhatsappNumber] = useState(
    storeSettings.whatsappNumber || '918077113919'
  );
  const [ownerEmail, setOwnerEmail] = useState(
    storeSettings.ownerEmail || 'pankaj8077113919@gmail.com'
  );
  const [supportHours, setSupportHours] = useState(
    storeSettings.supportHours || '10:00 AM - 9:00 PM'
  );
  const [returnPolicyDetails, setReturnPolicyDetails] = useState(
    storeSettings.returnPolicyDetails ||
      'Within Kasganj (207123), size exchange or defective item return is available within 3 days of delivery provided original tags, bill, and packaging are intact.'
  );
  const [shippingPolicyDetails, setShippingPolicyDetails] = useState(
    storeSettings.shippingPolicyDetails ||
      'Same-day or next-day (within 24 hours) doorstep delivery across Kasganj (207123). Standard courier timelines (3–6 business days) apply when All India delivery is enabled.'
  );
  const [profileSavedMsg, setProfileSavedMsg] = useState('');

  // 3. Server Secrets Status State (read-only masked indicators)
  const [secretsStatus, setSecretsStatus] =
    useState<ServerSecretsStatus | null>(null);
  const [loadingSecrets, setLoadingSecrets] = useState(false);

  useEffect(() => {
    setDeliveryFeeInput(
      String(
        typeof storeSettings.deliveryFee === 'number' &&
          Number.isFinite(storeSettings.deliveryFee)
          ? Math.max(0, Math.round(storeSettings.deliveryFee))
          : 40
      )
    );
    setFreeThresholdInput(
      String(
        typeof storeSettings.freeDeliveryThreshold === 'number' &&
          Number.isFinite(storeSettings.freeDeliveryThreshold)
          ? Math.max(0, Math.round(storeSettings.freeDeliveryThreshold))
          : 499
      )
    );
    setAllDeliveryFree(Boolean(storeSettings.allDeliveryFree));
  }, [
    storeSettings.deliveryFee,
    storeSettings.freeDeliveryThreshold,
    storeSettings.allDeliveryFree,
  ]);

  useEffect(() => {
    setDeliveryMode(isLocalDeliveryMode(storeSettings) ? 'local' : 'all-india');
    setAllowedPincodesText(getAllowedPincodeList(storeSettings).join(', '));
  }, [
    storeSettings.deliveryMode,
    storeSettings.restrictToServiceablePincodes,
    storeSettings.allowedPincodesText,
  ]);

  useEffect(() => {
    setRequireDeliveryOtp(storeSettings.requireDeliveryOtp !== false);
  }, [storeSettings.requireDeliveryOtp]);

  useEffect(() => {
    setOwnerCallNumber(
      normalizeIndianPhone10(
        storeSettings.ownerCallNumber ||
          storeSettings.supportPhone ||
          '8077113919'
      )
    );
    setMasterWhatsappInput(
      normalizeIndianPhone10(storeSettings.whatsappNumber || '8077113919')
    );
    setMasterCareInput(
      normalizeIndianPhone10(storeSettings.supportPhone || '8077113919')
    );
    setDeliverySupportNumber(
      storeSettings.deliverySupportNumber
        ? normalizeIndianPhone10(storeSettings.deliverySupportNumber, '')
        : ''
    );
    setMasterOwnerEmail(
      storeSettings.ownerEmail || 'pankaj8077113919@gmail.com'
    );
  }, [
    storeSettings.ownerCallNumber,
    storeSettings.whatsappNumber,
    storeSettings.supportPhone,
    storeSettings.deliverySupportNumber,
    storeSettings.ownerEmail,
  ]);

  useEffect(() => {
    setShopName(storeSettings.shopName || 'Pankaj Mega Mart');
    setShopAddress(
      storeSettings.shopAddress || 'Kasganj, Uttar Pradesh - 207123'
    );
    setGstinInput(storeSettings.gstin || '');
    setSupportPhone(storeSettings.supportPhone || '+91 80771 13919');
    setWhatsappNumber(storeSettings.whatsappNumber || '918077113919');
    setOwnerEmail(storeSettings.ownerEmail || 'pankaj8077113919@gmail.com');
    setSupportHours(storeSettings.supportHours || '10:00 AM - 9:00 PM');
    if (storeSettings.returnPolicyDetails) {
      setReturnPolicyDetails(storeSettings.returnPolicyDetails);
    }
    if (storeSettings.shippingPolicyDetails) {
      setShippingPolicyDetails(storeSettings.shippingPolicyDetails);
    }
  }, [
    storeSettings.shopName,
    storeSettings.shopAddress,
    storeSettings.gstin,
    storeSettings.supportPhone,
    storeSettings.whatsappNumber,
    storeSettings.ownerEmail,
    storeSettings.supportHours,
    storeSettings.returnPolicyDetails,
    storeSettings.shippingPolicyDetails,
  ]);

  const loadSecretsStatus = async () => {
    setLoadingSecrets(true);
    try {
      const status = await fetchServerSecretsStatus();
      setSecretsStatus(status);
    } finally {
      setLoadingSecrets(false);
    }
  };

  useEffect(() => {
    void loadSecretsStatus();
  }, []);

  const parsedPincodes = Array.from(
    new Set(
      allowedPincodesText
        .split(/[\s,;]+/)
        .map((s) => s.replace(/\D/g, ''))
        .filter((s) => s.length === 6)
    )
  );

  const handleToggleNearbyPin = (pin: string) => {
    const current = new Set(parsedPincodes);
    if (current.has(pin)) {
      if (current.size > 1) current.delete(pin);
    } else {
      current.add(pin);
    }
    setAllowedPincodesText(Array.from(current).join(', '));
    setDeliverySavedMsg('');
  };

  const handleSaveDeliveryCharge = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedFee = Math.max(
      0,
      Math.round(Number(deliveryFeeInput === '' ? 0 : deliveryFeeInput) || 0)
    );
    const parsedThreshold = Math.max(
      0,
      Math.round(
        Number(freeThresholdInput === '' ? 0 : freeThresholdInput) || 0
      )
    );
    const nextSettings: StoreSettings = {
      ...storeSettings,
      deliveryFee: parsedFee,
      freeDeliveryThreshold: parsedThreshold,
      allDeliveryFree,
      telegramBotToken: '',
    };
    onUpdateStoreSettings(nextSettings);
    setDeliveryFeeInput(String(parsedFee));
    setFreeThresholdInput(String(parsedThreshold));
    setChargeSavedMsg(
      allDeliveryFree || parsedFee === 0
        ? 'सेव हो गया! पूरे स्टोर पर डिलीवरी FREE (₹0) चालू है। (Saved: Free Delivery ₹0 active across Cart, Bill & Receipts)'
        : `सेव हो गया! डिलीवरी चार्ज ₹${parsedFee} और ₹${parsedThreshold}+ ऑर्डर पर फ़्री डिलीवरी लागू हो गई है।`
    );
  };

  const handleToggleAllDeliveryFree = () => {
    const nextAllFree = !allDeliveryFree;
    setAllDeliveryFree(nextAllFree);
    const parsedFee = Math.max(
      0,
      Math.round(Number(deliveryFeeInput === '' ? 40 : deliveryFeeInput) || 0)
    );
    const parsedThreshold = Math.max(
      0,
      Math.round(
        Number(freeThresholdInput === '' ? 499 : freeThresholdInput) || 0
      )
    );
    const nextSettings: StoreSettings = {
      ...storeSettings,
      deliveryFee: parsedFee,
      freeDeliveryThreshold: parsedThreshold,
      allDeliveryFree: nextAllFree,
      telegramBotToken: '',
    };
    onUpdateStoreSettings(nextSettings);
    setChargeSavedMsg(
      nextAllFree
        ? '🎉 पूरे स्टोर पर फ़्री डिलीवरी (₹0) चालू कर दी गई है! (Saved to Firestore)'
        : `डिलीवरी चार्ज वापस ₹${parsedFee} (₹${parsedThreshold}+ पर फ़्री) पर सेट हो गया है।`
    );
  };

  const handleToggleRequireDeliveryOtp = () => {
    const nextReq = !requireDeliveryOtp;
    setRequireDeliveryOtp(nextReq);
    onUpdateStoreSettings({
      ...storeSettings,
      requireDeliveryOtp: nextReq,
      telegramBotToken: '',
    });
    setOtpSavedMsg(
      nextReq
        ? '🔐 डिलीवरी OTP अनिवार्य चालू (ON) है — डिलीवरी बॉय को ग्राहक का 4-अंकों का कोड डालना ज़रूरी होगा।'
        : 'डिलीवरी OTP अनिवार्यता बंद (OFF) कर दी गई है — डिलीवरी बॉय सीधे ऑर्डर Delivered मार्क कर सकेगा।'
    );
  };

  const handleApplyPrimaryNumberEverywhere = () => {
    const primary10 = normalizeIndianPhone10(ownerCallNumber, '8077113919');
    const primary91 = normalizeIndianPhone91(primary10, '918077113919');
    const displayPhone = formatIndianDisplayPhone(primary10);
    setOwnerCallNumber(primary10);
    setMasterWhatsappInput(primary10);
    setMasterCareInput(primary10);
    setDeliverySupportNumber(primary10);
    setSupportPhone(displayPhone);
    setWhatsappNumber(primary91);
    onUpdateStoreSettings({
      ...storeSettings,
      ownerCallNumber: primary10,
      whatsappNumber: primary91,
      supportPhone: displayPhone,
      deliverySupportNumber: primary10,
      ownerEmail: masterOwnerEmail.trim() || 'pankaj8077113919@gmail.com',
      telegramBotToken: '',
    });
    setMasterContactSavedMsg(
      `✅ मुख्य नंबर ${displayPhone} हर जगह (Owner Call, WhatsApp, Customer Care, Delivery Support, Bill व Footer) लागू और सेव हो गया!`
    );
  };

  const handleSaveMasterContacts = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanOwner10 = normalizeIndianPhone10(ownerCallNumber, '8077113919');
    const cleanWa10 = normalizeIndianPhone10(
      masterWhatsappInput || cleanOwner10,
      cleanOwner10
    );
    const cleanWa91 = normalizeIndianPhone91(cleanWa10, '918077113919');
    const cleanCare10 = normalizeIndianPhone10(
      masterCareInput || cleanOwner10,
      cleanOwner10
    );
    const cleanCareDisplay = formatIndianDisplayPhone(cleanCare10);
    const cleanDeliverySupport = deliverySupportNumber.trim()
      ? normalizeIndianPhone10(deliverySupportNumber, '')
      : '';
    const cleanEmail =
      masterOwnerEmail.trim() || 'pankaj8077113919@gmail.com';

    setOwnerCallNumber(cleanOwner10);
    setMasterWhatsappInput(cleanWa10);
    setMasterCareInput(cleanCare10);
    setDeliverySupportNumber(cleanDeliverySupport);
    setMasterOwnerEmail(cleanEmail);
    setSupportPhone(cleanCareDisplay);
    setWhatsappNumber(cleanWa91);
    setOwnerEmail(cleanEmail);

    onUpdateStoreSettings({
      ...storeSettings,
      ownerCallNumber: cleanOwner10,
      whatsappNumber: cleanWa91,
      supportPhone: cleanCareDisplay,
      deliverySupportNumber: cleanDeliverySupport,
      ownerEmail: cleanEmail,
      telegramBotToken: '',
    });
    setMasterContactSavedMsg(
      `✅ सभी कॉन्टैक्ट नंबर व ईमेल Firestore में सेव हो गए! Call (${cleanCareDisplay}), WhatsApp (${cleanWa10}), Bill, Footer व Customer Care तुरंत अपडेट हो गए।`
    );
  };

  const handleSaveDeliverySettings = (e: React.FormEvent) => {
    e.preventDefault();
    const finalPins = parsedPincodes.length > 0 ? parsedPincodes : ['207123'];
    const existingMap = new Map(
      (storeSettings.serviceablePincodes || []).map((p) => [p.pincode, p])
    );
    const syncedServiceable: ServiceablePincode[] = finalPins.map((pin) => {
      const existing = existingMap.get(pin);
      if (existing) return existing;
      const town = NEARBY_KASGANJ_TOWNS.find((t) => t.pincode === pin);
      return {
        pincode: pin,
        city: town ? `${town.name}, Uttar Pradesh` : `PIN ${pin}`,
        deliveryDays:
          pin === '207123'
            ? 'Same-day / Within 24 hrs'
            : '1–2 business days',
        codAvailable: true,
      };
    });

    const isLocal = deliveryMode === 'local';
    const nextSettings: StoreSettings = {
      ...storeSettings,
      deliveryMode,
      restrictToServiceablePincodes: isLocal,
      allowedPincodesText: finalPins.join(', '),
      serviceablePincodes: syncedServiceable,
      telegramBotToken: '',
    };
    onUpdateStoreSettings(nextSettings);
    setAllowedPincodesText(finalPins.join(', '));
    setDeliverySavedMsg(
      isLocal
        ? `Saved! Local Pincodes Only active (${finalPins.join(', ')}). Other pincodes are blocked at checkout.`
        : 'Saved! All India Delivery is now active — any valid 6-digit Indian pincode can place orders.'
    );
  };

  const handleSaveProfilePolicies = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPhoneDigits = whatsappNumber.replace(/\D/g, '') || '918077113919';
    const cleanGstin = gstinInput
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 15);
    const nextSettings: StoreSettings = {
      ...storeSettings,
      shopName: shopName.trim() || 'Pankaj Mega Mart',
      shopAddress: shopAddress.trim() || 'Kasganj, Uttar Pradesh - 207123',
      gstin: cleanGstin,
      supportPhone: supportPhone.trim() || '+91 80771 13919',
      whatsappNumber: cleanPhoneDigits,
      ownerEmail: ownerEmail.trim() || 'pankaj8077113919@gmail.com',
      supportHours: supportHours.trim() || '10:00 AM - 9:00 PM',
      returnPolicyDetails: returnPolicyDetails.trim(),
      shippingPolicyDetails: shippingPolicyDetails.trim(),
      telegramBotToken: '',
    };
    setGstinInput(cleanGstin);
    onUpdateStoreSettings(nextSettings);
    setProfileSavedMsg(
      cleanGstin
        ? `Saved! Invoices will now print as "TAX INVOICE" with GSTIN ${cleanGstin}.`
        : 'Saved! Invoices will print as "RETAIL INVOICE / BILL OF SUPPLY" (No GSTIN).'
    );
  };

  return (
    <div className="space-y-4">
      {/* 00. DIRECT APP LINKS & SEPARATE PWA INSTALL CARD */}
      <section
        aria-label="Direct App Links"
        className="rounded-2xl border-2 border-indigo-200 bg-white shadow-sm overflow-hidden"
      >
        <div className="px-4 sm:px-5 py-3.5 bg-gradient-to-r from-[#312E81] via-[#4338CA] to-[#1D4ED8] text-white flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
              <Link2 className="w-5 h-5 text-[#FFE500]" />
            </span>
            <div className="min-w-0">
              <h3 className="font-display font-extrabold text-sm sm:text-base leading-tight">
                🔗 अलग-अलग ऐप लिंक (Direct App Links)
              </h3>
              <p className="text-[11px] text-indigo-100 mt-0.5">
                Customer, Delivery Boy, Dukaandar (Seller) aur Owner ke liye 4 alag direct links &amp; alag Home Screen PWA apps
              </p>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-lg bg-white/15 border border-white/25 text-[11px] font-extrabold inline-flex items-center gap-1 shrink-0">
            <Smartphone className="w-3.5 h-3.5 text-[#FFE500]" />
            4 Separate PWA Apps
          </span>
        </div>

        <div className="p-4 sm:p-5 space-y-3">
          {directAppLinks.map((item) => {
            const IconComp = item.Icon;
            const isCopied = copiedAppLinkId === item.id;
            const waShareHref = `https://wa.me/?text=${encodeURIComponent(item.whatsappText)}`;

            return (
              <div
                key={item.id}
                className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 flex flex-col gap-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span
                      className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${item.iconBgClass}`}
                    >
                      <IconComp className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-extrabold text-[#3E2723] leading-snug">
                        {item.title}
                      </p>
                      <p className="text-[11px] text-[#6D4C41] mt-0.5">
                        {item.subtitle}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-md border text-[10px] font-extrabold shrink-0 ${item.badgeClass}`}
                  >
                    Home Screen: {item.pwaName}
                  </span>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <div className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-white border border-slate-200 text-xs font-mono text-slate-700 truncate select-all">
                    {item.url}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleCopyAppLink(item.id, item.url)}
                      className={`px-3 py-2 rounded-lg text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                        isCopied
                          ? 'bg-emerald-600 text-white'
                          : 'bg-[#3E2723] hover:bg-[#2B1B18] text-white'
                      }`}
                    >
                      {isCopied ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          Copied!
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copy Link
                        </>
                      )}
                    </button>
                    <a
                      href={waShareHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-2 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      WhatsApp Share
                    </a>
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={`Open ${item.pwaName}`}
                      className="px-2.5 py-2 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-bold inline-flex items-center gap-1 transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open
                    </a>
                  </div>
                </div>
                {isCopied && (
                  <div className="px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-300 text-emerald-900 text-xs font-extrabold">
                    ✅ लिंक क्लिपबोर्ड पर कॉपी हो गया! अब इसे सीधे WhatsApp पर पेस्ट करके भेज सकते हैं।
                  </div>
                )}
                {item.altPath !== '/' && (
                  <p className="text-[11px] text-slate-600">
                    Short URL भी काम करता है:{' '}
                    <span className="font-mono font-bold text-slate-800">
                      {appOrigin}
                      {item.altPath}
                    </span>
                  </p>
                )}
              </div>
            );
          })}

          <div className="rounded-xl bg-indigo-50/80 border border-indigo-200 px-3.5 py-2.5 text-[11px] text-indigo-950 leading-relaxed">
            <strong className="font-extrabold">📱 Separate App Install Tip:</strong>{' '}
            हर लिंक को Chrome / Safari में खोलकर <strong>&quot;Add to Home Screen&quot;</strong> करें — Customer फ़ोन पर{' '}
            <strong>&quot;Pankaj Mega Mart&quot;</strong>, राइडर फ़ोन पर <strong>&quot;Pankaj Mega Mart Delivery&quot;</strong>, और Owner फ़ोन पर{' '}
            <strong>&quot;Pankaj Mega Mart Admin&quot;</strong> अलग ऐप की तरह इंस्टॉल होगा।
          </div>
        </div>
      </section>

      {/* 00. CUSTOMER & AI ALERT-ONLY CONTROL CENTER */}
      <AdminCustomerControlCard
        storeSettings={storeSettings}
        orders={orders}
        onUpdateStoreSettings={onUpdateStoreSettings}
      />

      {/* 00A. SELLERS AI KYC & MANAGEMENT RIGHT ABOVE DELIVERY STAFF */}
      <section
        aria-label="Sellers Smart KYC & Management"
        className="rounded-2xl border-2 border-teal-300 bg-white p-3.5 sm:p-4 shadow-sm"
      >
        <AdminSellersTab
          products={products}
          orders={orders}
          storeSettings={storeSettings}
          sellerKycApplications={sellerKycApplications}
          onUpdateLocalSellerKycStatus={onUpdateLocalSellerKycStatus}
          onUpdateStoreSettings={onUpdateStoreSettings}
          onUpdateProduct={(pid, updates) => onUpdateProduct?.(pid, updates)}
          onDeleteProduct={onDeleteProduct}
        />
      </section>

      {/* 00B. OWNER MASTER CONTROL: DELIVERY BOY PIN & ACCESS LOCK */}
      <DeliveryPinControlCard
        storeSettings={storeSettings}
        onUpdateStoreSettings={onUpdateStoreSettings}
      />

      {/* 0. CUSTOM DELIVERY CHARGE CONTROL (SAVED IN FIRESTORE storeConfig) */}
      <section
        aria-label="Custom Delivery Charge Control"
        className="rounded-2xl border-2 border-[#D81B60]/30 bg-white shadow-sm overflow-hidden"
      >
        <div className="px-4 sm:px-5 py-3.5 bg-gradient-to-r from-[#AD1457] via-[#C2185B] to-[#D81B60] text-white flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center shrink-0">
              <IndianRupee className="w-5 h-5 text-[#FFE500]" />
            </span>
            <div className="min-w-0">
              <h3 className="font-display font-extrabold text-sm sm:text-base leading-tight">
                डिलीवरी चार्ज कंट्रोल (Custom Delivery Charge Control)
              </h3>
              <p className="text-[11px] text-pink-100 mt-0.5">
                Cart, Checkout, Printable Bill, WhatsApp, Email &amp; Telegram receipts mein turant apply hota hai
              </p>
            </div>
          </div>
          <span
            className={`px-2.5 py-1 rounded-lg border text-[11px] font-extrabold shrink-0 ${
              allDeliveryFree || Number(deliveryFeeInput) <= 0
                ? 'bg-emerald-500 text-white border-emerald-300'
                : 'bg-white/15 text-white border-white/25'
            }`}
          >
            {allDeliveryFree || Number(deliveryFeeInput) <= 0
              ? 'FREE Delivery (₹0)'
              : `₹${Number(deliveryFeeInput) || 0} (Free ≥ ₹${Number(freeThresholdInput) || 0})`}
          </span>
        </div>

        <form
          onSubmit={handleSaveDeliveryCharge}
          className="p-4 sm:p-5 space-y-4"
        >
          {/* 1-Tap Storewide Free Delivery Toggle Switch */}
          <div
            className={`p-3.5 rounded-xl border-2 flex items-center justify-between gap-3 transition-colors ${
              allDeliveryFree
                ? 'bg-emerald-50 border-emerald-400'
                : 'bg-pink-50/50 border-[#D81B60]/20'
            }`}
          >
            <div className="min-w-0">
              <p className="font-display font-extrabold text-xs sm:text-sm text-slate-900 flex items-center gap-1.5">
                <Sparkles
                  className={`w-4 h-4 shrink-0 ${
                    allDeliveryFree ? 'text-emerald-600' : 'text-[#D81B60]'
                  }`}
                />
                <span>
                  पूरे स्टोर पर फ़्री डिलीवरी चालू करें (Make All Delivery Free ₹0)
                </span>
              </p>
              <p className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                {allDeliveryFree
                  ? 'ON — Har order par delivery charge ₹0 (FREE) lagega, chahe order kitne ka bhi ho.'
                  : 'OFF — Niche diya gaya Delivery Charge aur Free Delivery Minimum Order apply hoga.'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={allDeliveryFree}
              aria-label="पूरे स्टोर पर फ़्री डिलीवरी चालू करें (Make All Delivery Free ₹0)"
              onClick={handleToggleAllDeliveryFree}
              className={`relative inline-flex h-7 w-13 shrink-0 items-center rounded-full transition-colors cursor-pointer touch-manipulation focus:outline-none focus:ring-2 focus:ring-[#D81B60] focus:ring-offset-1 ${
                allDeliveryFree ? 'bg-emerald-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                  allDeliveryFree ? 'translate-x-7' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          {/* Two Simple Input Boxes */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="admin-custom-delivery-fee"
                className="block text-xs font-extrabold text-slate-800 mb-1"
              >
                डिलीवरी चार्ज (Delivery Charge ₹)
              </label>
              <input
                id="admin-custom-delivery-fee"
                type="number"
                min={0}
                step={1}
                value={deliveryFeeInput}
                onChange={(e) => {
                  setDeliveryFeeInput(e.target.value);
                  setChargeSavedMsg('');
                }}
                placeholder="40"
                className="w-full h-11 px-3 rounded-xl bg-slate-50 border border-slate-300 text-sm font-extrabold tabular-nums text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
              />
              <div className="flex flex-wrap items-center gap-1.5 mt-2">
                {[0, 20, 30, 40, 50].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setDeliveryFeeInput(String(preset));
                      setChargeSavedMsg('');
                    }}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-bold border cursor-pointer touch-manipulation transition-colors ${
                      Number(deliveryFeeInput) === preset
                        ? 'bg-[#D81B60] text-white border-[#D81B60]'
                        : 'bg-white text-slate-700 border-slate-300 hover:border-[#D81B60]'
                    }`}
                  >
                    ₹{preset}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label
                htmlFor="admin-free-delivery-threshold"
                className="block text-xs font-extrabold text-slate-800 mb-1"
              >
                फ़्री डिलीवरी न्यूनतम ऑर्डर (Free Delivery Above ₹)
              </label>
              <input
                id="admin-free-delivery-threshold"
                type="number"
                min={0}
                step={1}
                value={freeThresholdInput}
                onChange={(e) => {
                  setFreeThresholdInput(e.target.value);
                  setChargeSavedMsg('');
                }}
                placeholder="499"
                className="w-full h-11 px-3 rounded-xl bg-slate-50 border border-slate-300 text-sm font-extrabold tabular-nums text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
              />
              <div className="flex flex-wrap items-center gap-1.5 mt-2">
                {[299, 499, 699, 999].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setFreeThresholdInput(String(preset));
                      setChargeSavedMsg('');
                    }}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-bold border cursor-pointer touch-manipulation transition-colors ${
                      Number(freeThresholdInput) === preset
                        ? 'bg-[#D81B60] text-white border-[#D81B60]'
                        : 'bg-white text-slate-700 border-slate-300 hover:border-[#D81B60]'
                    }`}
                  >
                    ₹{preset}+
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              className="min-h-[44px] h-11 px-4 rounded-xl bg-[#D81B60] hover:bg-[#AD1457] text-white text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 shadow-xs cursor-pointer touch-manipulation"
            >
              <Save className="w-4 h-4" />
              <span>डिलीवरी चार्ज सेव करें (Save Delivery Charge)</span>
            </button>
          </div>

          {chargeSavedMsg && (
            <p className="text-xs font-bold text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{chargeSavedMsg}</span>
            </p>
          )}
        </form>
      </section>

      {/* 0B. ZERO-COST 4-DIGIT DELIVERY OTP CONTROL */}
      <section
        aria-label="Delivery OTP Security Toggle"
        className="rounded-2xl border-2 border-emerald-400/50 bg-white shadow-sm overflow-hidden"
      >
        <div className="p-4 sm:p-5 space-y-3">
          <div
            className={`p-3.5 rounded-xl border-2 flex items-center justify-between gap-3 transition-colors ${
              requireDeliveryOtp
                ? 'bg-emerald-50 border-emerald-400'
                : 'bg-slate-50 border-slate-200'
            }`}
          >
            <div className="min-w-0">
              <p className="font-display font-extrabold text-xs sm:text-sm text-slate-900 flex items-center gap-1.5">
                <KeyRound
                  className={`w-4 h-4 shrink-0 ${
                    requireDeliveryOtp ? 'text-emerald-700' : 'text-slate-500'
                  }`}
                />
                <span>
                  🔐 डिलीवरी OTP अनिवार्य रखें (Require Delivery OTP)
                </span>
              </p>
              <p className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                {requireDeliveryOtp
                  ? 'ON (Zero SMS Cost) — हर नए ऑर्डर पर 4-अंकों का OTP ग्राहक को दिखेगा (डिलीवरी बॉय से छिपा रहेगा)। सही OTP डाले बिना डिलीवरी बॉय ऑर्डर Delivered नहीं कर पाएगा।'
                  : 'OFF — डिलीवरी बॉय बिना 4-अंकों का OTP डाले ऑर्डर Delivered कर सकता है। ओनर Admin Panel से हमेशा सीधे Delivered कर सकते हैं।'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={requireDeliveryOtp}
              aria-label="डिलीवरी OTP अनिवार्य रखें (Require Delivery OTP)"
              onClick={handleToggleRequireDeliveryOtp}
              className={`relative inline-flex h-7 w-13 shrink-0 items-center rounded-full transition-colors cursor-pointer touch-manipulation focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:ring-offset-1 ${
                requireDeliveryOtp ? 'bg-emerald-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                  requireDeliveryOtp ? 'translate-x-7' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
          {otpSavedMsg && (
            <p className="text-xs font-bold text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{otpSavedMsg}</span>
            </p>
          )}
        </div>
      </section>

      {/* 0C. MASTER CONTACT & NUMBER CONTROL (SAVED IN FIRESTORE storeConfig) */}
      <section
        aria-label="Master Contact and Number Control"
        className="rounded-2xl border-2 border-[#D81B60]/30 bg-white shadow-sm overflow-hidden"
      >
        <div className="px-4 sm:px-5 py-3.5 bg-gradient-to-r from-[#880E4F] via-[#C2185B] to-[#D81B60] text-white flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center shrink-0">
              <PhoneCall className="w-5 h-5 text-[#FFE500]" />
            </span>
            <div className="min-w-0">
              <h3 className="font-display font-extrabold text-sm sm:text-base leading-tight">
                मास्टर कॉन्टैक्ट व नंबर कंट्रोल (Master Contact &amp; Number Control)
              </h3>
              <p className="text-[11px] text-pink-100 mt-0.5">
                एक जगह से सभी Call, WhatsApp, Customer Care, Delivery Support व Email नंबर बदलें — हर जगह तुरंत लागू होंगे
              </p>
            </div>
          </div>
        </div>

        <form
          onSubmit={handleSaveMasterContacts}
          className="p-4 sm:p-5 space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="master-owner-call"
                className="block text-xs font-extrabold text-slate-800 mb-1"
              >
                a) मुख्य मालिक मोबाइल / कॉल नंबर (Owner Call Number)
              </label>
              <input
                id="master-owner-call"
                type="tel"
                inputMode="numeric"
                value={ownerCallNumber}
                onChange={(e) => {
                  setOwnerCallNumber(e.target.value);
                  setMasterContactSavedMsg('');
                }}
                placeholder="8077113919"
                className="w-full h-11 px-3 rounded-xl bg-slate-50 border border-slate-300 text-sm font-mono font-bold text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
              />
            </div>

            <div>
              <label
                htmlFor="master-whatsapp-number"
                className="block text-xs font-extrabold text-slate-800 mb-1"
              >
                b) WhatsApp ऑर्डर व रसीद नंबर (WhatsApp Order Receipt Number)
              </label>
              <input
                id="master-whatsapp-number"
                type="tel"
                inputMode="numeric"
                value={masterWhatsappInput}
                onChange={(e) => {
                  setMasterWhatsappInput(e.target.value);
                  setMasterContactSavedMsg('');
                }}
                placeholder="8077113919"
                className="w-full h-11 px-3 rounded-xl bg-slate-50 border border-slate-300 text-sm font-mono font-bold text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
              />
            </div>

            <div>
              <label
                htmlFor="master-care-number"
                className="block text-xs font-extrabold text-slate-800 mb-1"
              >
                c) कस्टमर केयर हेल्पलाइन नंबर (Customer Care Call Number)
              </label>
              <input
                id="master-care-number"
                type="tel"
                inputMode="numeric"
                value={masterCareInput}
                onChange={(e) => {
                  setMasterCareInput(e.target.value);
                  setMasterContactSavedMsg('');
                }}
                placeholder="8077113919"
                className="w-full h-11 px-3 rounded-xl bg-slate-50 border border-slate-300 text-sm font-mono font-bold text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
              />
            </div>

            <div>
              <label
                htmlFor="master-delivery-support"
                className="block text-xs font-extrabold text-slate-800 mb-1"
              >
                d) डिलीवरी बॉय / सहायता नंबर (Delivery Support Number — Optional)
              </label>
              <input
                id="master-delivery-support"
                type="tel"
                inputMode="numeric"
                value={deliverySupportNumber}
                onChange={(e) => {
                  setDeliverySupportNumber(e.target.value);
                  setMasterContactSavedMsg('');
                }}
                placeholder="वैकल्पिक डिलीवरी बॉय WhatsApp / कॉल नंबर"
                className="w-full h-11 px-3 rounded-xl bg-slate-50 border border-slate-300 text-sm font-mono font-bold text-slate-900 placeholder:font-sans placeholder:text-xs placeholder:font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="master-owner-email"
                className="block text-xs font-extrabold text-slate-800 mb-1"
              >
                e) मालिक ईमेल पता (Owner Notification Email)
              </label>
              <input
                id="master-owner-email"
                type="email"
                value={masterOwnerEmail}
                onChange={(e) => {
                  setMasterOwnerEmail(e.target.value);
                  setMasterContactSavedMsg('');
                }}
                placeholder="pankaj8077113919@gmail.com"
                className="w-full h-11 px-3 rounded-xl bg-slate-50 border border-slate-300 text-sm font-semibold text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleApplyPrimaryNumberEverywhere}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 border-2 border-amber-300 text-amber-950 text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 cursor-pointer touch-manipulation"
            >
              <span>
                🔄 एक ही नंबर हर जगह लागू करें (Apply Primary Number Everywhere)
              </span>
            </button>

            <button
              type="submit"
              className="min-h-[44px] px-4 py-2 rounded-xl bg-[#D81B60] hover:bg-[#AD1457] text-white text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 shadow-xs cursor-pointer touch-manipulation"
            >
              <Save className="w-4 h-4" />
              <span>💾 नंबर सेव करें (Save Numbers)</span>
            </button>
          </div>

          {masterContactSavedMsg && (
            <p className="text-xs font-bold text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{masterContactSavedMsg}</span>
            </p>
          )}
        </form>
      </section>

      {/* 1. SCALABLE DELIVERY AREA & PINCODE SETTINGS */}
      <section
        aria-label="Delivery Area and Scaling Settings"
        className="rounded-2xl border-2 border-[#D81B60]/25 bg-white shadow-sm overflow-hidden"
      >
        <div className="px-4 sm:px-5 py-3.5 bg-gradient-to-r from-[#880E4F] via-[#AD1457] to-[#D81B60] text-white flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center shrink-0">
              <Truck className="w-5 h-5 text-[#FFE500]" />
            </span>
            <div className="min-w-0">
              <h3 className="font-display font-extrabold text-sm sm:text-base leading-tight">
                Delivery Area &amp; Scaling Settings
              </h3>
              <p className="text-[11px] text-pink-100 mt-0.5">
                Start locally in Kasganj (207123) and scale to nearby towns or All India anytime
              </p>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-lg bg-white/15 border border-white/25 text-[11px] font-extrabold">
            {deliveryMode === 'local'
              ? `Local Mode (${parsedPincodes.length || 1} PIN)`
              : 'All India Active'}
          </span>
        </div>

        <form onSubmit={handleSaveDeliverySettings} className="p-4 sm:p-5 space-y-4">
          {/* Mode Toggle Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => {
                setDeliveryMode('local');
                setDeliverySavedMsg('');
              }}
              className={`p-3.5 rounded-xl border-2 text-left flex items-start gap-3 transition-colors cursor-pointer touch-manipulation ${
                deliveryMode === 'local'
                  ? 'border-[#D81B60] bg-pink-50/70'
                  : 'border-slate-200 bg-slate-50/50 hover:border-slate-300'
              }`}
            >
              <span
                className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                  deliveryMode === 'local'
                    ? 'bg-[#D81B60] text-white'
                    : 'bg-slate-200 text-slate-600'
                }`}
              >
                <MapPin className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <p className="font-display font-extrabold text-xs sm:text-sm text-slate-900">
                  (A) Local Pincodes Only
                </p>
                <p className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                  Accept orders only from your allowed pincodes list (Default: Kasganj 207123).
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setDeliveryMode('all-india');
                setDeliverySavedMsg('');
              }}
              className={`p-3.5 rounded-xl border-2 text-left flex items-start gap-3 transition-colors cursor-pointer touch-manipulation ${
                deliveryMode === 'all-india'
                  ? 'border-emerald-600 bg-emerald-50/70'
                  : 'border-slate-200 bg-slate-50/50 hover:border-slate-300'
              }`}
            >
              <span
                className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                  deliveryMode === 'all-india'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-200 text-slate-600'
                }`}
              >
                <Globe className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <p className="font-display font-extrabold text-xs sm:text-sm text-slate-900">
                  (B) All India Delivery
                </p>
                <p className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                  Remove pincode restrictions and accept any valid 6-digit Indian pincode.
                </p>
              </div>
            </button>
          </div>

          {/* Allowed Pincodes Comma-Separated Input */}
          <div className="space-y-2">
            <label
              htmlFor="admin-allowed-pincodes"
              className="block text-xs font-bold text-slate-800"
            >
              Allowed Pincodes (Comma-separated, e.g. 207123, 207403, 207242)
            </label>
            <input
              id="admin-allowed-pincodes"
              type="text"
              value={allowedPincodesText}
              onChange={(e) => {
                setAllowedPincodesText(e.target.value);
                setDeliverySavedMsg('');
              }}
              placeholder="207123"
              className="w-full h-11 px-3 rounded-xl bg-slate-50 border border-slate-300 text-sm font-mono font-bold text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
            />

            {/* 1-Click Nearby Area Expansion Chips */}
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              <span className="text-[11px] font-bold text-slate-500 mr-1">
                Quick Add Nearby Towns:
              </span>
              {NEARBY_KASGANJ_TOWNS.map((town) => {
                const active = parsedPincodes.includes(town.pincode);
                return (
                  <button
                    key={town.pincode}
                    type="button"
                    onClick={() => handleToggleNearbyPin(town.pincode)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border inline-flex items-center gap-1 cursor-pointer touch-manipulation transition-colors ${
                      active
                        ? 'bg-[#D81B60] text-white border-[#D81B60]'
                        : 'bg-slate-50 text-slate-700 border-slate-300 hover:border-[#D81B60]'
                    }`}
                  >
                    {active ? (
                      <CheckCircle2 className="w-3 h-3" />
                    ) : (
                      <Plus className="w-3 h-3" />
                    )}
                    <span>
                      {town.name} ({town.pincode})
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              className="min-h-[44px] h-11 px-4 rounded-xl bg-[#D81B60] hover:bg-[#AD1457] text-white text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 shadow-xs cursor-pointer touch-manipulation"
            >
              <Save className="w-4 h-4" />
              <span>Save Delivery Area Settings</span>
            </button>
          </div>

          {deliverySavedMsg && (
            <p className="text-xs font-bold text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{deliverySavedMsg}</span>
            </p>
          )}
        </form>
      </section>

      {/* 2. STORE PROFILE & BUSINESS POLICIES */}
      <section
        aria-label="Store Profile and Policies"
        className="rounded-2xl border-2 border-[#D81B60]/20 bg-white shadow-sm overflow-hidden"
      >
        <div className="px-4 sm:px-5 py-3.5 bg-slate-900 text-white flex items-center gap-2.5">
          <span className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
            <Building2 className="w-5 h-5 text-[#FFE500]" />
          </span>
          <div className="min-w-0">
            <h3 className="font-display font-extrabold text-sm sm:text-base leading-tight">
              Store Profile &amp; Policies
            </h3>
            <p className="text-[11px] text-slate-300 mt-0.5">
              Displayed on Footer policy modals, Customer Care WhatsApp/Call links &amp; Printable Invoices
            </p>
          </div>
        </div>

        <form onSubmit={handleSaveProfilePolicies} className="p-4 sm:p-5 space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-800 mb-1">
                Store Name
              </label>
              <input
                type="text"
                value={shopName}
                onChange={(e) => setShopName(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-slate-50 border border-slate-300 text-xs sm:text-sm font-semibold text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-800 mb-1">
                Support Hours
              </label>
              <input
                type="text"
                value={supportHours}
                onChange={(e) => setSupportHours(e.target.value)}
                placeholder="10:00 AM - 9:00 PM"
                className="w-full h-10 px-3 rounded-xl bg-slate-50 border border-slate-300 text-xs sm:text-sm font-semibold text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-bold text-slate-800 mb-1">
                Store Address
              </label>
              <input
                type="text"
                value={shopAddress}
                onChange={(e) => setShopAddress(e.target.value)}
                placeholder="Kasganj, Uttar Pradesh - 207123"
                className="w-full h-10 px-3 rounded-xl bg-slate-50 border border-slate-300 text-xs sm:text-sm font-semibold text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
              />
            </div>

            <div className="sm:col-span-2 p-3 rounded-xl bg-indigo-50/70 border border-indigo-200 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="store-gstin-input"
                  className="text-xs font-extrabold text-indigo-950"
                >
                  GSTIN Number (वैकल्पिक — यदि उपलब्ध हो)
                </label>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-extrabold ${
                    gstinInput.trim()
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-200 text-slate-800'
                  }`}
                >
                  {gstinInput.trim()
                    ? 'Bill Title: TAX INVOICE'
                    : 'Bill Title: RETAIL INVOICE / BILL OF SUPPLY'}
                </span>
              </div>
              <input
                id="store-gstin-input"
                type="text"
                maxLength={15}
                value={gstinInput}
                onChange={(e) => {
                  setGstinInput(
                    e.target.value
                      .toUpperCase()
                      .replace(/[^A-Z0-9]/g, '')
                      .slice(0, 15)
                  );
                  setProfileSavedMsg('');
                }}
                placeholder="खाली छोड़ें (बिना GST बिल के लिए) या 15-अंकों का GSTIN डालें (e.g. 09ABCDE1234F1Z5)"
                className="w-full h-10 px-3 rounded-xl bg-white border border-indigo-300 text-xs sm:text-sm font-mono font-bold uppercase tracking-wider text-slate-900 placeholder:font-sans placeholder:normal-case placeholder:tracking-normal placeholder:text-xs placeholder:font-medium focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-800 mb-1">
                Customer Care Phone (Call)
              </label>
              <input
                type="text"
                value={supportPhone}
                onChange={(e) => setSupportPhone(e.target.value)}
                placeholder="+91 80771 13919"
                className="w-full h-10 px-3 rounded-xl bg-slate-50 border border-slate-300 text-xs sm:text-sm font-mono font-semibold text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-800 mb-1">
                WhatsApp Number (with 91)
              </label>
              <input
                type="text"
                value={whatsappNumber}
                onChange={(e) => setWhatsappNumber(e.target.value)}
                placeholder="918077113919"
                className="w-full h-10 px-3 rounded-xl bg-slate-50 border border-slate-300 text-xs sm:text-sm font-mono font-semibold text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-bold text-slate-800 mb-1">
                Customer Care Email
              </label>
              <input
                type="email"
                value={ownerEmail}
                onChange={(e) => setOwnerEmail(e.target.value)}
                placeholder="pankaj8077113919@gmail.com"
                className="w-full h-10 px-3 rounded-xl bg-slate-50 border border-slate-300 text-xs sm:text-sm font-semibold text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-bold text-slate-800 mb-1">
                Return &amp; Exchange Policy
              </label>
              <textarea
                rows={2}
                value={returnPolicyDetails}
                onChange={(e) => setReturnPolicyDetails(e.target.value)}
                className="w-full p-2.5 rounded-xl bg-slate-50 border border-slate-300 text-xs sm:text-sm text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-bold text-slate-800 mb-1">
                Shipping &amp; Delivery Policy
              </label>
              <textarea
                rows={2}
                value={shippingPolicyDetails}
                onChange={(e) => setShippingPolicyDetails(e.target.value)}
                className="w-full p-2.5 rounded-xl bg-slate-50 border border-slate-300 text-xs sm:text-sm text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
              />
            </div>
          </div>

          <button
            type="submit"
            className="min-h-[44px] h-11 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 cursor-pointer touch-manipulation"
          >
            <Save className="w-4 h-4 text-[#FFE500]" />
            <span>Save Store Profile &amp; Policies</span>
          </button>

          {profileSavedMsg && (
            <p className="text-xs font-bold text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{profileSavedMsg}</span>
            </p>
          )}
        </form>
      </section>

      {/* 3. SERVER SECRETS & RAZORPAY GATEWAY SECURITY STATUS (MASKED) */}
      <section
        aria-label="Server Secrets and Payment Gateway Security Status"
        className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden"
      >
        <div className="px-4 sm:px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#D81B60]" />
            <h3 className="font-display font-extrabold text-xs sm:text-sm text-slate-900">
              Server Secrets &amp; Payment Gateway Security
            </h3>
          </div>
          <button
            type="button"
            onClick={() => void loadSecretsStatus()}
            disabled={loadingSecrets}
            className="h-8 px-2.5 rounded-lg bg-white border border-slate-300 text-slate-700 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loadingSecrets ? 'animate-spin' : ''}`}
            />
            <span>Refresh Status</span>
          </button>
        </div>

        <div className="p-4 space-y-2.5">
          <p className="text-[11px] text-slate-600 leading-relaxed">
            Sensitive keys (<code className="font-mono">TELEGRAM_BOT_TOKEN</code>,{' '}
            <code className="font-mono">RAZORPAY_KEY_ID</code>,{' '}
            <code className="font-mono">RAZORPAY_KEY_SECRET</code>) are loaded strictly on the server from{' '}
            <strong>Settings → Secrets</strong> and are never stored in browser storage or frontend code.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase text-slate-500">
                  TELEGRAM_BOT_TOKEN
                </p>
                <p className="font-mono font-bold text-xs text-slate-800 tracking-widest mt-0.5">
                  {secretsStatus?.telegramConfigured
                    ? '••••••••••••••'
                    : 'Not Set'}
                </p>
              </div>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-extrabold shrink-0 ${
                  secretsStatus?.telegramConfigured
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {secretsStatus?.telegramConfigured ? 'Server Active' : 'Add in Secrets'}
              </span>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase text-slate-500">
                  RAZORPAY_KEY_ID &amp; SECRET
                </p>
                <p className="font-mono font-bold text-xs text-slate-800 tracking-wider mt-0.5 truncate">
                  {secretsStatus?.razorpayConfigured
                    ? secretsStatus.razorpayKeyPreview || '••••••••••••••'
                    : 'Not Set'}
                </p>
              </div>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-extrabold shrink-0 ${
                  secretsStatus?.razorpayConfigured
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {secretsStatus?.razorpayConfigured ? 'Gateway Live' : 'Add in Secrets'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>
              Admin Panel &amp; Delivery Boy Panel PINs are verified exclusively on the server using salted scrypt hashes and session tokens.
            </span>
          </div>
        </div>
      </section>
    </div>
  );
};
