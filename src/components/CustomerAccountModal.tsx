import React, { useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  ArrowLeft,
  Bell,
  CheckCircle2,
  Copy,
  KeyRound,
  LogOut,
  Mail,
  MapPin,
  MessageCircle,
  PackageSearch,
  PhoneCall,
  Save,
  ShieldCheck,
  Smartphone,
  Store,
  Tag,
  Trash2,
  Truck,
  UserCircle2,
  Wallet,
  XCircle,
} from 'lucide-react';
import { formatINR } from '../data/products';
import { auth } from '../firebase';
import { SavedAddress, StoreOrder, StoreSettings } from '../types';
import {
  dispatchAiSecurityAlert,
  isFakeOrInvalidIndianMobile,
  normalizeTenDigitMobile,
} from '../utils/aiSecurityMonitor';
import { LegalPageTab } from './LegalPolicyPage';

const ADDRESS_BOOK_KEY = 'pmm_v2_saved_addresses';
const CUSTOMER_AUTH_KEY = 'pmm_v2_customer_auth';

interface CustomerAccountModalProps {
  isOpen: boolean;
  myOrdersCount: number;
  orders?: StoreOrder[];
  walletBalance?: number;
  storeSettings: StoreSettings;
  onClose: () => void;
  onSaveCustomerMobile: (mobile: string) => void;
  onOpenMyOrders: () => void;
  onOpenWallet?: () => void;
  onOpenCustomerChat?: () => void;
  onOpenCustomerCall?: () => void;
  onOpenDeliveryApp?: () => void;
  onOpenSellerApp?: () => void;
  onOpenLegalPage?: (tab: LegalPageTab) => void;
}

function loadSavedAddresses(): SavedAddress[] {
  try {
    const raw = window.localStorage.getItem(ADDRESS_BOOK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export const CustomerAccountModal: React.FC<CustomerAccountModalProps> = ({
  isOpen,
  myOrdersCount,
  orders = [],
  walletBalance = 0,
  storeSettings,
  onClose,
  onSaveCustomerMobile,
  onOpenMyOrders,
  onOpenWallet,
  onOpenCustomerChat,
  onOpenCustomerCall,
  onOpenDeliveryApp,
  onOpenSellerApp,
  onOpenLegalPage,
}) => {
  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>([]);
  const [label, setLabel] = useState<string>('Home');
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [address, setAddress] = useState('');
  const [landmark, setLandmark] = useState('');
  const [cityState, setCityState] = useState('');
  const [pincode, setPincode] = useState('');
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // Mobile OTP / Email Customer Login State
  const [loginMethod, setLoginMethod] = useState<'mobile_otp' | 'email'>('mobile_otp');
  const [otpMobileInput, setOtpMobileInput] = useState('');
  const [generatedLoginOtp, setGeneratedLoginOtp] = useState('');
  const [otpVerifyInput, setOtpVerifyInput] = useState('');
  const [verifiedMobile, setVerifiedMobile] = useState<string>(() => {
    try {
      const raw = window.localStorage.getItem(CUSTOMER_AUTH_KEY);
      if (!raw) return '';
      const parsed = JSON.parse(raw) as { mobile?: string };
      return parsed.mobile || '';
    } catch {
      return '';
    }
  });
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [signedInEmail, setSignedInEmail] = useState<string>(
    () => auth.currentUser?.email || ''
  );
  const [authLoading, setAuthLoading] = useState(false);
  const [authStatusMsg, setAuthStatusMsg] = useState<string | null>(null);
  const [authErrorMsg, setAuthErrorMsg] = useState<string | null>(null);
  const [copiedCouponCode, setCopiedCouponCode] = useState<string | null>(null);

  // Pincode availability checker
  const [checkPinInput, setCheckPinInput] = useState('');
  const [checkedPin, setCheckedPin] = useState('');

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setSignedInEmail(user?.email || '');
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const list = loadSavedAddresses();
    setSavedAddresses(list);
    if (list.length > 0) {
      const primary = list[0];
      setLabel(primary.label || 'Home');
      setName(primary.customerName || '');
      setMobile(primary.customerMobile || '');
      setAddress(primary.address || '');
      setLandmark(primary.landmark || '');
      setCityState(primary.cityState || '');
      setPincode(primary.pincode || '');
      setCheckPinInput(primary.pincode || '');
    }
    setSaveNotice(null);
    setFormError(null);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const shopName = storeSettings.shopName || 'Pankaj Mega Mart';
  const rawWaDigits = (
    storeSettings.whatsappNumber ||
    storeSettings.ownerCallNumber ||
    storeSettings.supportPhone ||
    '918077113919'
  ).replace(/\D/g, '');
  const whatsappDigits =
    rawWaDigits.length === 10
      ? `91${rawWaDigits}`
      : rawWaDigits.length >= 11
        ? rawWaDigits
        : '918077113919';
  const ownerEmail =
    storeSettings.ownerEmail?.trim() || 'pankaj8077113919@gmail.com';

  const contactWaUrl = `https://wa.me/${whatsappDigits}?text=${encodeURIComponent(
    `Hello ${shopName}, I have a query about my account / delivery${
      name ? ` (Name: ${name}` : ''
    }${mobile ? `, Mobile: ${mobile})` : name ? ')' : ''}.`
  )}`;

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const cleanMobile = normalizeTenDigitMobile(mobile);
    const cleanPin = pincode.replace(/\D/g, '');

    if (!name.trim()) {
      setFormError('Please enter your full name.');
      return;
    }
    if (cleanMobile.length !== 10 || isFakeOrInvalidIndianMobile(cleanMobile)) {
      void dispatchAiSecurityAlert(
        {
          role: 'customer',
          name: name.trim(),
          mobile: mobile.trim() || cleanMobile || 'Invalid',
          reason: 'कस्टमर अकाउंट में नकली / अमान्य मोबाइल नंबर दर्ज',
          details: `Entered Mobile: ${mobile.trim() || cleanMobile}`,
          severity: 'warning',
          cooldownKey: `cust_fake_acct_${mobile.trim()}`,
        },
        storeSettings
      );
      setFormError('Please enter a valid 10-digit Indian mobile number.');
      return;
    }
    const blockedList = (storeSettings.blockedCustomerMobiles || []).map((m) =>
      normalizeTenDigitMobile(m)
    );
    if (blockedList.includes(cleanMobile)) {
      setFormError(
        `🚫 एडमिन द्वारा आपका खाता बंद कर दिया गया है (+91 ${cleanMobile})।`
      );
      return;
    }
    if (!address.trim() || !cityState.trim()) {
      setFormError('Please enter your delivery address and city/state.');
      return;
    }
    if (cleanPin.length !== 6) {
      setFormError('Please enter a valid 6-digit pincode.');
      return;
    }

    const entry: SavedAddress = {
      id: `addr-${Date.now()}`,
      label: label || 'Home',
      customerName: name.trim(),
      customerMobile: cleanMobile,
      address: address.trim(),
      landmark: landmark.trim(),
      cityState: cityState.trim(),
      pincode: cleanPin,
    };

    const existing = loadSavedAddresses().filter(
      (a) =>
        !(
          a.customerMobile === cleanMobile &&
          a.address.toLowerCase() === entry.address.toLowerCase() &&
          a.pincode === cleanPin
        )
    );
    const next = [entry, ...existing].slice(0, 6);
    try {
      window.localStorage.setItem(ADDRESS_BOOK_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
    setSavedAddresses(next);
    onSaveCustomerMobile(cleanMobile);
    setCheckPinInput(cleanPin);
    setCheckedPin(cleanPin);
    setSaveNotice(
      'Profile & delivery address saved! Checkout & My Orders will auto-sync with this mobile.'
    );
  };

  const handleDeleteSavedAddress = (id: string) => {
    const next = savedAddresses.filter((a) => a.id !== id);
    setSavedAddresses(next);
    try {
      window.localStorage.setItem(ADDRESS_BOOK_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const handleSelectSavedAddress = (addr: SavedAddress) => {
    setLabel(addr.label || 'Home');
    setName(addr.customerName || '');
    setMobile(addr.customerMobile || '');
    setAddress(addr.address || '');
    setLandmark(addr.landmark || '');
    setCityState(addr.cityState || '');
    setPincode(addr.pincode || '');
    setCheckPinInput(addr.pincode || '');
    onSaveCustomerMobile(addr.customerMobile || '');
  };

  const evaluatePin = (pin: string) => {
    const clean = pin.replace(/\D/g, '');
    if (clean.length !== 6) return null;
    const matched = (storeSettings.serviceablePincodes || []).find(
      (p) => p.pincode === clean
    );
    if (matched) {
      return {
        serviceable: true,
        text: `Delivery available to ${matched.city} (${clean}) · Est. ${matched.deliveryDays}${
          matched.codAvailable ? ' · COD & UPI Available' : ' · Prepaid UPI Only'
        }`,
      };
    }
    if (storeSettings.restrictToServiceablePincodes) {
      return {
        serviceable: false,
        text: `Sorry, delivery is currently unavailable for pincode ${clean}. Contact us on WhatsApp for assistance.`,
      };
    }
    return {
      serviceable: true,
      text: `Pan-India delivery available to ${clean} · Est. 3–5 business days · COD & UPI Accepted`,
    };
  };

  const pinStatus = evaluatePin(checkedPin);

  return (
    <div
      role="region"
      aria-label="Customer Account and Profile"
      className="w-full max-w-full min-h-screen bg-[#D81B60] relative z-10 flex flex-col box-border overflow-x-hidden"
    >
      {/* Sticky Native Header */}
      <div className="sticky top-0 z-30 w-full max-w-full bg-[#C2185B] text-white border-b border-white/20 px-3 sm:px-6 py-2 flex items-center justify-between gap-2 box-border">
        <button
          type="button"
          onClick={onClose}
          aria-label="वापस जाएं / Go Back"
          className="pointer-events-auto relative z-30 min-h-[44px] h-11 px-3 rounded-xl bg-white/15 active:bg-white/25 text-white font-bold text-sm inline-flex items-center gap-1.5 shrink-0 cursor-pointer touch-manipulation"
        >
          <ArrowLeft className="w-5 h-5 shrink-0" />
          <span>वापस जाएं</span>
        </button>
        <div className="flex items-center gap-1.5 min-w-0">
          <UserCircle2 className="w-5 h-5 text-white shrink-0" />
          <h2 className="font-display font-extrabold text-sm sm:text-base truncate">
            My Account &amp; Help
          </h2>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 w-full max-w-2xl mx-auto px-3 sm:px-6 py-4 pb-10 space-y-5 box-border overflow-x-hidden">
          {/* Customer Login: Mobile OTP & Email Login */}
          <div className="p-4 rounded-2xl bg-white border border-white/30 shadow-md space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-9 h-9 rounded-xl bg-pink-50 text-[#D81B60] flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </span>
                <div>
                  <h3 className="font-display font-extrabold text-sm text-slate-900">
                    🔐 ग्राहक लॉगिन (Mobile OTP / Email Login)
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {verifiedMobile || signedInEmail
                      ? 'आपका खाता सत्यापित व सक्रिय है'
                      : 'ऑर्डर व वॉलेट सिंक रखने के लिए मोबाइल OTP या ईमेल से लॉगिन करें'}
                  </p>
                </div>
              </div>
              {(verifiedMobile || signedInEmail) && (
                <button
                  type="button"
                  onClick={async () => {
                    setVerifiedMobile('');
                    setGeneratedLoginOtp('');
                    setOtpVerifyInput('');
                    setAuthStatusMsg(null);
                    try {
                      window.localStorage.removeItem(CUSTOMER_AUTH_KEY);
                    } catch {
                      // ignore
                    }
                    if (auth.currentUser) {
                      await signOut(auth).catch(() => undefined);
                    }
                  }}
                  className="h-8 px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Logout</span>
                </button>
              )}
            </div>

            {verifiedMobile && (
              <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-extrabold text-emerald-900 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>📱 सत्यापित मोबाइल: +91 {verifiedMobile}</span>
              </div>
            )}
            {signedInEmail && (
              <div className="p-2.5 rounded-xl bg-indigo-50 border border-indigo-200 text-xs font-extrabold text-indigo-900 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-indigo-600 shrink-0" />
                <span>📧 ईमेल लॉगिन: {signedInEmail}</span>
              </div>
            )}

            {!verifiedMobile && !signedInEmail && (
              <>
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100">
                  <button
                    type="button"
                    onClick={() => {
                      setLoginMethod('mobile_otp');
                      setAuthErrorMsg(null);
                      setAuthStatusMsg(null);
                    }}
                    className={`h-9 rounded-lg text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                      loginMethod === 'mobile_otp'
                        ? 'bg-[#D81B60] text-white shadow-2xs'
                        : 'text-slate-700'
                    }`}
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    <span>Mobile OTP</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLoginMethod('email');
                      setAuthErrorMsg(null);
                      setAuthStatusMsg(null);
                    }}
                    className={`h-9 rounded-lg text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                      loginMethod === 'email'
                        ? 'bg-[#D81B60] text-white shadow-2xs'
                        : 'text-slate-700'
                    }`}
                  >
                    <Mail className="w-3.5 h-3.5" />
                    <span>Email Login</span>
                  </button>
                </div>

                {loginMethod === 'mobile_otp' ? (
                  <div className="space-y-2.5">
                    <div className="flex gap-2">
                      <input
                        type="tel"
                        inputMode="numeric"
                        maxLength={10}
                        value={otpMobileInput}
                        onChange={(e) =>
                          setOtpMobileInput(
                            e.target.value.replace(/\D/g, '').slice(0, 10)
                          )
                        }
                        placeholder="10-अंकों का मोबाइल नंबर"
                        className="flex-1 h-10 px-3 rounded-xl bg-slate-50 border border-slate-300 text-sm font-bold text-slate-900 tabular-nums focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setAuthErrorMsg(null);
                          const clean = normalizeTenDigitMobile(otpMobileInput);
                          if (
                            clean.length !== 10 ||
                            isFakeOrInvalidIndianMobile(clean)
                          ) {
                            setAuthErrorMsg(
                              'कृपया सही 10-अंकों का भारतीय मोबाइल नंबर डालें।'
                            );
                            return;
                          }
                          const code = String(
                            Math.floor(1000 + Math.random() * 9000)
                          );
                          setGeneratedLoginOtp(code);
                          setOtpVerifyInput('');
                          setAuthStatusMsg(
                            `इन-ऐप वेरिफ़िकेशन OTP तैयार है: ${code}`
                          );
                        }}
                        className="h-10 px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold whitespace-nowrap cursor-pointer"
                      >
                        OTP पाएं
                      </button>
                    </div>
                    {generatedLoginOtp && (
                      <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 space-y-2">
                        <p className="text-[11px] font-extrabold text-amber-950 flex items-center gap-1.5">
                          <KeyRound className="w-3.5 h-3.5 text-amber-700" />
                          <span>
                            वेरिफ़िकेशन OTP (In-App):{' '}
                            <span className="font-mono text-sm tracking-widest bg-white px-2 py-0.5 rounded border border-amber-300">
                              {generatedLoginOtp}
                            </span>
                          </span>
                        </p>
                        <div className="flex gap-2">
                          <input
                            type="tel"
                            inputMode="numeric"
                            maxLength={4}
                            value={otpVerifyInput}
                            onChange={(e) =>
                              setOtpVerifyInput(
                                e.target.value.replace(/\D/g, '').slice(0, 4)
                              )
                            }
                            placeholder="4-अंकों का OTP डालें"
                            className="flex-1 h-10 px-3 rounded-xl bg-white border border-amber-300 text-center font-mono font-black text-base tracking-[0.35em] text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setAuthErrorMsg(null);
                              if (otpVerifyInput.trim() !== generatedLoginOtp) {
                                setAuthErrorMsg(
                                  'गलत OTP! ऊपर दिख रहा 4-अंकों का कोड डालें।'
                                );
                                return;
                              }
                              const clean = normalizeTenDigitMobile(otpMobileInput);
                              setVerifiedMobile(clean);
                              setMobile(clean);
                              onSaveCustomerMobile(clean);
                              try {
                                window.localStorage.setItem(
                                  CUSTOMER_AUTH_KEY,
                                  JSON.stringify({ mobile: clean })
                                );
                              } catch {
                                // ignore
                              }
                              setGeneratedLoginOtp('');
                              setAuthStatusMsg(
                                `मोबाइल नंबर +91 ${clean} लॉगिन हो गया!`
                              );
                            }}
                            className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer"
                          >
                            Verify &amp; Login
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="email"
                        value={emailInput}
                        onChange={(e) => setEmailInput(e.target.value)}
                        placeholder="Email (उदा. name@gmail.com)"
                        className="h-10 px-3 rounded-xl bg-slate-50 border border-slate-300 text-xs sm:text-sm font-semibold text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
                      />
                      <input
                        type="password"
                        value={passwordInput}
                        onChange={(e) => setPasswordInput(e.target.value)}
                        placeholder="Password (कम से कम 6 अक्षर)"
                        className="h-10 px-3 rounded-xl bg-slate-50 border border-slate-300 text-xs sm:text-sm font-semibold text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={authLoading}
                        onClick={async () => {
                          setAuthErrorMsg(null);
                          setAuthStatusMsg(null);
                          const cleanEmail = emailInput.trim();
                          if (!cleanEmail.includes('@') || passwordInput.length < 6) {
                            setAuthErrorMsg(
                              'कृपया सही ईमेल व कम से कम 6 अक्षरों का पासवर्ड डालें।'
                            );
                            return;
                          }
                          setAuthLoading(true);
                          try {
                            await signInWithEmailAndPassword(
                              auth,
                              cleanEmail,
                              passwordInput
                            );
                            setAuthStatusMsg('ईमेल से सफलतापूर्वक लॉगिन हो गया!');
                          } catch {
                            try {
                              await createUserWithEmailAndPassword(
                                auth,
                                cleanEmail,
                                passwordInput
                              );
                              setAuthStatusMsg('नया ईमेल खाता बन गया व लॉगिन हो गया!');
                            } catch (err) {
                              setAuthErrorMsg(
                                err instanceof Error
                                  ? err.message
                                  : 'ईमेल लॉगिन नहीं हो सका।'
                              );
                            }
                          } finally {
                            setAuthLoading(false);
                          }
                        }}
                        className="flex-1 h-10 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-extrabold cursor-pointer"
                      >
                        {authLoading ? 'लॉगिन हो रहा है...' : 'Email से लॉगिन / साइनअप'}
                      </button>
                      <button
                        type="button"
                        disabled={authLoading}
                        onClick={async () => {
                          setAuthErrorMsg(null);
                          setAuthLoading(true);
                          try {
                            await signInWithPopup(auth, new GoogleAuthProvider());
                            setAuthStatusMsg('Google ईमेल से लॉगिन हो गया!');
                          } catch (err) {
                            setAuthErrorMsg(
                              err instanceof Error
                                ? err.message
                                : 'Google लॉगिन पूरा नहीं हो सका।'
                            );
                          } finally {
                            setAuthLoading(false);
                          }
                        }}
                        className="h-10 px-3.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-900 text-xs font-extrabold cursor-pointer"
                      >
                        Google Login
                      </button>
                    </div>
                  </div>
                )}

                {authErrorMsg && (
                  <p className="text-xs font-bold text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-2">
                    {authErrorMsg}
                  </p>
                )}
                {authStatusMsg && !authErrorMsg && (
                  <p className="text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-2">
                    ✅ {authStatusMsg}
                  </p>
                )}
              </>
            )}
          </div>

          {/* Order Update Notifications & Active Coupon Offers */}
          <div className="p-4 rounded-2xl bg-white border border-white/30 shadow-md space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-8 h-8 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                  <Bell className="w-4 h-4" />
                </span>
                <div>
                  <h3 className="font-display font-extrabold text-sm text-slate-900">
                    🔔 ऑर्डर अपडेट व ऑफ़र सूचनाएं (Notifications &amp; Coupons)
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    लाइव ऑर्डर स्टेटस और उपलब्ध डिस्काउंट कूपन
                  </p>
                </div>
              </div>
            </div>

            {orders.length > 0 && (
              <div className="space-y-1.5">
                {orders.slice(0, 3).map((ord) => (
                  <button
                    key={ord.orderId}
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenMyOrders();
                    }}
                    className="w-full p-2.5 rounded-xl bg-slate-50 hover:bg-pink-50 border border-slate-200 text-left flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-slate-900 truncate">
                        📦 {ord.orderId} · {ord.status}
                        {ord.reachedCustomerAt ? ' (राइडर दरवाज़े पर)' : ''}
                      </p>
                      <p className="text-[11px] text-slate-600 truncate">
                        {ord.trackingLocationNote ||
                          (ord.deliveryOtp && ord.status !== 'Delivered'
                            ? `डिलीवरी OTP: ${ord.deliveryOtp} — सामान मिलने पर ही बताएं`
                            : `कुल बिल: ${formatINR(ord.grandTotal)}`)}
                      </p>
                    </div>
                    <span className="text-[11px] font-extrabold text-[#D81B60] shrink-0">
                      देखें →
                    </span>
                  </button>
                ))}
              </div>
            )}

            {(storeSettings.coupons || []).filter((c) => c.enabled !== false).length > 0 && (
              <div className="space-y-1.5 pt-1 border-t border-slate-100">
                <p className="text-[11px] font-extrabold text-slate-700 flex items-center gap-1">
                  <Tag className="w-3.5 h-3.5 text-[#D81B60]" />
                  <span>सक्रिय कूपन कोड (Checkout में लगाएं):</span>
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {(storeSettings.coupons || [])
                    .filter((c) => c.enabled !== false)
                    .map((cpn) => (
                      <button
                        key={cpn.code}
                        type="button"
                        onClick={() => {
                          try {
                            void navigator.clipboard.writeText(cpn.code);
                          } catch {
                            // ignore
                          }
                          setCopiedCouponCode(cpn.code);
                          setTimeout(() => setCopiedCouponCode(null), 1800);
                        }}
                        className="px-2.5 py-1.5 rounded-xl bg-pink-50 hover:bg-pink-100 border border-pink-200 text-xs font-extrabold text-[#AD1457] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <span className="font-mono">{cpn.code}</span>
                        <span className="text-[10px] font-bold text-slate-600">
                          ({cpn.type === 'percent' ? `${cpn.value}% OFF` : `₹${cpn.value} OFF`})
                        </span>
                        <Copy className="w-3 h-3" />
                        {copiedCouponCode === cpn.code && (
                          <span className="text-[10px] text-emerald-700">Copied!</span>
                        )}
                      </button>
                    ))}
                </div>
              </div>
            )}
          </div>

          {/* Customer Wallet Quick Card ("👛 मेरा वॉलेट") */}
          {onOpenWallet && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenWallet();
              }}
              className="w-full p-4 rounded-2xl bg-white border border-white/30 shadow-md text-left flex items-center justify-between gap-3 cursor-pointer touch-manipulation active:scale-[0.99] transition-transform"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-11 h-11 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                  <Wallet className="w-5 h-5" />
                </span>
                <div className="min-w-0">
                  <p className="font-display font-extrabold text-sm sm:text-base text-slate-900">
                    👛 मेरा वॉलेट (My Wallet)
                  </p>
                  <p className="text-[11px] font-semibold text-slate-500 truncate">
                    रिफंड व कैशबैक बैलेंस देखें और ऑर्डर में इस्तेमाल करें
                  </p>
                </div>
              </div>
              <div className="text-right shrink-0">
                <p className="font-display font-black text-base sm:text-lg text-emerald-700 tabular-nums">
                  {formatINR(walletBalance)}
                </p>
                <span className="text-[11px] font-extrabold text-[#D81B60]">
                  खोलें →
                </span>
              </div>
            </button>
          )}

          {/* Customer Care Quick Bar (Customer Chat & Customer Call) */}
          {(onOpenCustomerChat || onOpenCustomerCall) && (
            <div className="p-3.5 rounded-2xl bg-white border border-white/30 shadow-md space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="font-display font-extrabold text-sm text-gray-900">
                  {shopName} — Customer Care
                </p>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600">
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                  ऑनलाइन
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {onOpenCustomerChat && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenCustomerChat();
                    }}
                    className="min-h-[44px] h-11 px-3 rounded-xl bg-[#F43397] active:bg-[#DB2777] text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer touch-manipulation"
                  >
                    <MessageCircle className="w-4 h-4 shrink-0" />
                    <span>Customer Chat</span>
                  </button>
                )}
                {onOpenCustomerCall && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenCustomerCall();
                    }}
                    className="min-h-[44px] h-11 px-3 rounded-xl bg-gray-900 active:bg-gray-800 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer touch-manipulation"
                  >
                    <PhoneCall className="w-4 h-4 shrink-0" />
                    <span>Customer Call</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Quick Shortcuts: My Orders + Contact Store on WhatsApp */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenMyOrders();
              }}
              className="min-h-[44px] h-11 px-4 rounded-xl bg-gray-900 hover:bg-gray-800 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer touch-manipulation"
            >
              <PackageSearch className="w-4 h-4 shrink-0" />
              <span>My Orders ({myOrdersCount})</span>
            </button>
            <a
              href={contactWaUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] h-11 px-4 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <MessageCircle className="w-4 h-4 shrink-0" />
              <span>WhatsApp Support</span>
            </a>
          </div>

          {/* Delivery Pincode Availability Checker */}
          <div className="p-3.5 rounded-2xl bg-white border border-white/30 shadow-md space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs sm:text-sm font-bold text-[#231713]">
              <Truck className="w-4 h-4 text-[#3E2723]" />
              <span>Check Delivery Availability by Pincode</span>
            </div>
            <div className="flex gap-2">
              <input
                type="tel"
                inputMode="numeric"
                maxLength={6}
                value={checkPinInput}
                onChange={(e) =>
                  setCheckPinInput(e.target.value.replace(/\D/g, '').slice(0, 6))
                }
                placeholder="Enter 6-digit Pincode"
                className="flex-1 h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm text-[#231713] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#3E2723]"
              />
              <button
                type="button"
                onClick={() => setCheckedPin(checkPinInput)}
                disabled={checkPinInput.length !== 6}
                className="h-10 px-4 rounded-lg bg-[#3E2723] disabled:opacity-50 text-[#FACC15] text-xs sm:text-sm font-bold whitespace-nowrap"
              >
                Check
              </button>
            </div>
            {pinStatus && (
              <div
                className={`p-2.5 rounded-lg text-xs font-semibold flex items-start gap-2 ${
                  pinStatus.serviceable
                    ? 'bg-emerald-50 text-[#15803D] border border-emerald-200'
                    : 'bg-red-50 text-red-700 border border-red-200'
                }`}
              >
                {pinStatus.serviceable ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span>{pinStatus.text}</span>
              </div>
            )}
          </div>

          {/* Save Customer Profile & Delivery Address Form */}
          <form
            onSubmit={handleSaveProfile}
            className="p-4 rounded-2xl bg-white border border-white/30 shadow-md space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display font-bold text-sm text-[#231713] flex items-center gap-1.5">
                <MapPin className="w-4 h-4 text-[#5D4037]" />
                <span>Saved Profile &amp; Delivery Address</span>
              </h3>
              <div className="flex items-center gap-1">
                {(['Home', 'Shop', 'Family'] as const).map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => setLabel(tag)}
                    className={`px-2 py-0.5 rounded text-[11px] font-bold border ${
                      label === tag
                        ? 'bg-[#3E2723] text-[#FACC15] border-[#3E2723]'
                        : 'bg-[#F7F3EE] text-[#5D4037] border-[#E7DFD6]'
                    }`}
                  >
                    {tag}
                  </button>
                ))}
              </div>
            </div>

            {saveNotice && (
              <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-semibold text-[#15803D]">
                {saveNotice}
              </div>
            )}
            {formError && (
              <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs font-semibold text-red-700">
                {formError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-bold text-[#5D4037] mb-1">
                  Full Name *
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your full name"
                  className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm text-[#231713] focus:outline-none focus:ring-2 focus:ring-[#3E2723]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#5D4037] mb-1">
                  10-Digit Mobile Number *
                </label>
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  value={mobile}
                  onChange={(e) =>
                    setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))
                  }
                  placeholder="e.g. 9876543210"
                  className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm text-[#231713] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#3E2723]"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-[#5D4037] mb-1">
                House / Street / Market Address *
              </label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="House No., Colony / Mohalla, Road"
                className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm text-[#231713] focus:outline-none focus:ring-2 focus:ring-[#3E2723]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] font-bold text-[#5D4037] mb-1">
                  Landmark (Optional)
                </label>
                <input
                  type="text"
                  value={landmark}
                  onChange={(e) => setLandmark(e.target.value)}
                  placeholder="Near temple / school"
                  className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm text-[#231713] focus:outline-none focus:ring-2 focus:ring-[#3E2723]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#5D4037] mb-1">
                  City &amp; State *
                </label>
                <input
                  type="text"
                  value={cityState}
                  onChange={(e) => setCityState(e.target.value)}
                  placeholder="e.g. Kasganj, UP"
                  className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm text-[#231713] focus:outline-none focus:ring-2 focus:ring-[#3E2723]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#5D4037] mb-1">
                  Pincode *
                </label>
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={6}
                  value={pincode}
                  onChange={(e) =>
                    setPincode(e.target.value.replace(/\D/g, '').slice(0, 6))
                  }
                  placeholder="6-digit PIN"
                  className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm text-[#231713] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#3E2723]"
                />
              </div>
            </div>

            <button
              type="submit"
              className="w-full h-10 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-[#2B1B17] text-sm font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <Save className="w-4 h-4" />
              <span>Save Profile &amp; Address</span>
            </button>
          </form>

          {/* Saved Address Book List */}
          {savedAddresses.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-bold text-white uppercase tracking-wide">
                Saved Addresses ({savedAddresses.length})
              </p>
              <div className="space-y-2">
                {savedAddresses.map((addr) => (
                  <div
                    key={addr.id}
                    className="p-3 rounded-xl bg-white border border-white/30 shadow-sm flex items-start justify-between gap-2 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectSavedAddress(addr)}
                      className="text-left min-w-0 flex-1"
                    >
                      <span className="inline-block px-1.5 py-0.5 rounded bg-[#3E2723] text-[#FACC15] text-[10px] font-bold mr-1.5">
                        {addr.label}
                      </span>
                      <span className="font-bold text-[#231713]">
                        {addr.customerName} · {addr.customerMobile}
                      </span>
                      <p className="text-[#5D4037] mt-0.5 leading-snug">
                        {addr.address}
                        {addr.landmark ? `, Near ${addr.landmark}` : ''},{' '}
                        {addr.cityState} - {addr.pincode}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSavedAddress(addr.id)}
                      aria-label={`Remove saved address ${addr.label}`}
                      className="p-1.5 rounded-lg text-red-700 hover:bg-red-50 shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Direct Store Contact Info */}
          <div className="p-3.5 rounded-2xl bg-white border border-white/30 shadow-md flex flex-wrap items-center justify-between gap-2 text-xs text-[#5D4037]">
            <div>
              <p className="font-bold text-[#231713]">{shopName}</p>
              <p>
                {storeSettings.shopAddress || 'Kasganj, UP'} • {ownerEmail}
              </p>
            </div>
            <a
              href={`mailto:${ownerEmail}`}
              className="h-9 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-[#3E2723] font-bold inline-flex items-center gap-1.5"
            >
              <Mail className="w-3.5 h-3.5" />
              <span>Email Support</span>
            </a>
          </div>

          {/* Discreet Partner Portal & Legal Policy Footer */}
          <div className="pt-3 mt-1 border-t border-white/25 flex flex-wrap items-center justify-between gap-2 text-[11px] text-pink-100">
            <div className="flex flex-wrap items-center gap-2">
              {onOpenDeliveryApp && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenDeliveryApp();
                  }}
                  className="inline-flex items-center gap-1.5 py-1.5 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-white font-semibold transition-colors cursor-pointer touch-manipulation"
                >
                  <Truck className="w-3.5 h-3.5" />
                  <span>Delivery Partner Login</span>
                </button>
              )}
              {onOpenSellerApp && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSellerApp();
                  }}
                  className="inline-flex items-center gap-1.5 py-1.5 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-white font-semibold transition-colors cursor-pointer touch-manipulation"
                >
                  <Store className="w-3.5 h-3.5" />
                  <span>Seller / Shopkeeper Login</span>
                </button>
              )}
            </div>
            {onOpenLegalPage && (
              <div className="flex flex-wrap items-center gap-3 font-bold">
                <button
                  type="button"
                  onClick={() => onOpenLegalPage('privacy')}
                  className="text-[#FFE500] hover:underline cursor-pointer"
                >
                  Privacy Policy (गोपनीयता नीति)
                </button>
                <button
                  type="button"
                  onClick={() => onOpenLegalPage('terms')}
                  className="text-white/95 hover:underline cursor-pointer"
                >
                  Terms
                </button>
                <button
                  type="button"
                  onClick={() => onOpenLegalPage('refund')}
                  className="text-white/95 hover:underline cursor-pointer"
                >
                  Refund Policy
                </button>
              </div>
            )}
          </div>
      </div>
    </div>
  );
};
