import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ClipboardCheck,
  ClipboardCopy,
  Flame,
  Megaphone,
  MessageCircle,
  Mic,
  MicOff,
  PackagePlus,
  Percent,
  RefreshCw,
  Send,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Stethoscope,
  TrendingDown,
  TrendingUp,
  Volume2,
  VolumeX,
  Wrench,
  XCircle,
  Zap,
} from 'lucide-react';
import { formatINR } from '../data/products';
import {
  DeliveryPartnerKycApplication,
  HeroBanner,
  MasterOperatingLogEntry,
  Product,
  SellerKycApplication,
  SellerKycStatus,
  StoreComplaint,
  StoreOrder,
  StoreSettings,
  VideoAd,
} from '../types';
import { computeMasterAccountingLedger } from '../utils/aiMasterEngine';
import { AdminLaunchSettingsCards } from './AdminLaunchSettingsCards';
import { AiMagicAddStudio } from './AiMagicAddStudio';
import { InstantAlertsSetupCard } from './InstantAlertsSetupCard';
import { MasterAiInboxSection } from './MasterAiInboxSection';
import {
  AiCleanupRunResult,
  buildSpokenHindiAccountReport,
  computeAutoRepairPlan,
  FullAppAuditReport,
  generateFreshOfferAndBanner,
  generateProductsFromHindiCommand,
  runFullAppAudit,
  speakAdminHindi,
  stopAdminHindiSpeech,
} from '../utils/adminAutopilotEngine';
import {
  AiProductAutoFillResult,
  autoFillProductWithAi,
  buildCompleteAiProductFromQuickInput,
} from '../utils/categoryThumbnails';
import {
  buildWhatsAppPromoMessage,
  buildWhatsAppPromoUrl,
  computeBestSellerAndRestockInsights,
  getProductThumb,
} from '../utils/growthTools';
import {
  isSpeechRecognitionSupported,
  SpeechRecognitionInstance,
  startVoiceRecognition,
} from '../utils/voiceSupport';

interface AdminAutopilotTabProps {
  products: Product[];
  orders: StoreOrder[];
  complaints: StoreComplaint[];
  heroBanners: HeroBanner[];
  videoAds?: VideoAd[];
  storeSettings: StoreSettings;
  onAddProduct: (product: Product) => void;
  onUpdateProduct?: (productId: string, updates: Partial<Product>) => void;
  onDeleteProduct?: (productId: string) => void;
  onBulkUpdateProducts: (nextProducts: Product[]) => void;
  onUpdateHeroBanners: (banners: HeroBanner[]) => void;
  onUpdateVideoAds?: (ads: VideoAd[]) => void;
  onUpdateStoreSettings: (settings: StoreSettings) => void;
  onRunAiCleanupNow: () => Promise<AiCleanupRunResult>;
  lastCleanupResult: AiCleanupRunResult | null;
  isRunningCleanup: boolean;
  onOpenPromoForProduct?: (product: Product) => void;
  abandonedCartsPendingCount?: number;
  onJumpToCartRecovery?: () => void;
  onJumpToTab?: (
    tab: 'products' | 'banners' | 'analytics' | 'categories'
  ) => void;
  onEditProductManually?: (product: Product) => void;
  autoTriggerStoreUpdateKey?: number;
  focusMagicAddKey?: number;
  sellerKycApplications?: SellerKycApplication[];
  onUpdateLocalSellerKycStatus?: (
    sellerId: string,
    status: SellerKycStatus,
    extra?: { rejectionReason?: string; commissionPercent?: number }
  ) => void;
  deliveryKycApplications?: DeliveryPartnerKycApplication[];
  masterLogs?: MasterOperatingLogEntry[];
  isRunningMasterCycle?: boolean;
  onRunMasterCycleNow?: () => void;
  onOpenMasterReportModal?: (section?: 'report' | 'inbox') => void;
  onUpdateComplaint?: (
    complaintId: string,
    updates: Partial<
      Pick<
        StoreComplaint,
        'status' | 'adminNote' | 'aiReply' | 'autoResolvedAt' | 'resolvedAt'
      >
    >
  ) => void;
  onUpdateOrderTrackingNote?: (orderId: string, note: string) => void;
  onAssignOrderRider?: (
    orderId: string,
    riderId: string,
    riderName: string,
    note?: string
  ) => void;
  onResolveSecurityFlag?: (flagId: string) => void;
  onJumpToOrder?: (orderId: string) => void;
  onAppendMasterLogs?: (logs: MasterOperatingLogEntry[]) => void;
}

const AUTO_ADD_PRESETS = [
  { label: '🧥 5 विंटर जैकेट व स्वेटर', cmd: '5 नए विंटर जैकेट और स्वेटर जोड़ दो' },
  { label: '🛒 किराना के 5 सामान', cmd: 'किराना के 5 सामान जोड़ दो' },
  { label: '👗 5 महिला कुर्ती व साड़ी', cmd: '5 महिला कुर्ती और साड़ी जोड़ दो' },
  { label: '👔 5 मेंस शर्ट व जींस', cmd: '5 मेंस शर्ट और जींस जोड़ दो' },
  { label: '👟 5 जूते व फुटवियर', cmd: '5 नए जूते और फुटवियर जोड़ दो' },
  { label: '🧒 5 बच्चों के कपड़े', cmd: '5 बच्चों के कपड़े जोड़ दो' },
];

export const AdminAutopilotTab: React.FC<AdminAutopilotTabProps> = ({
  products,
  orders,
  complaints,
  heroBanners,
  videoAds = [],
  storeSettings,
  onAddProduct,
  onUpdateProduct,
  onDeleteProduct,
  onBulkUpdateProducts,
  onUpdateHeroBanners,
  onUpdateVideoAds,
  onUpdateStoreSettings,
  onRunAiCleanupNow,
  lastCleanupResult,
  isRunningCleanup,
  onOpenPromoForProduct,
  abandonedCartsPendingCount = 0,
  onJumpToCartRecovery,
  onJumpToTab,
  onEditProductManually,
  autoTriggerStoreUpdateKey = 0,
  focusMagicAddKey = 0,
  sellerKycApplications = [],
  onUpdateLocalSellerKycStatus,
  deliveryKycApplications = [],
  masterLogs = [],
  isRunningMasterCycle = false,
  onRunMasterCycleNow,
  onOpenMasterReportModal,
  onUpdateComplaint,
  onUpdateOrderTrackingNote,
  onAssignOrderRider,
  onResolveSecurityFlag,
  onJumpToOrder,
  onAppendMasterLogs,
}) => {
  const masterLedger = useMemo(
    () =>
      computeMasterAccountingLedger({
        orders,
        products,
        storeSettings,
      }),
    [orders, products, storeSettings]
  );
  const [commandInput, setCommandInput] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [showAddPresets, setShowAddPresets] = useState(false);
  const [isAuditing, setIsAuditing] = useState(false);
  const [isRepairing, setIsRepairing] = useState(false);
  const [auditReport, setAuditReport] = useState<FullAppAuditReport | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [actionLog, setActionLog] = useState<{
    title: string;
    details: string[];
    tone: 'success' | 'info' | 'warning';
    time: string;
  } | null>(null);
  const [recentlyAdded, setRecentlyAdded] = useState<Product[]>([]);
  const [quickTitle, setQuickTitle] = useState('');
  const [quickPrice, setQuickPrice] = useState('');
  const [quickPreview, setQuickPreview] =
    useState<AiProductAutoFillResult | null>(null);
  const [quickSelectedImage, setQuickSelectedImage] = useState('');
  const [promoProductId, setPromoProductId] = useState<string>(
    () => products[0]?.id || ''
  );
  const [copiedQuickPromo, setCopiedQuickPromo] = useState(false);

  const insights = useMemo(
    () => computeBestSellerAndRestockInsights(products, orders, 3),
    [products, orders]
  );

  const selectedPromoProduct = useMemo(
    () => products.find((p) => p.id === promoProductId) || products[0] || null,
    [products, promoProductId]
  );

  const quickPromoMessage = useMemo(
    () =>
      selectedPromoProduct
        ? buildWhatsAppPromoMessage(selectedPromoProduct, storeSettings)
        : '',
    [selectedPromoProduct, storeSettings]
  );

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const voiceSupported = isSpeechRecognitionSupported();

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
      stopAdminHindiSpeech();
    };
  }, []);

  const logAction = (
    title: string,
    details: string[],
    tone: 'success' | 'info' | 'warning' = 'success'
  ) => {
    setActionLog({
      title,
      details,
      tone,
      time: new Date().toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
      }),
    });
  };

  // 1. Auto-Add Products
  const handleAutoAddProducts = (cmd: string) => {
    const cleanCmd = cmd.trim() || '5 नए विंटर जैकेट और स्वेटर जोड़ दो';
    const { createdProducts, summaryHindi } = generateProductsFromHindiCommand(
      cleanCmd,
      products,
      storeSettings.freeDeliveryThreshold
    );
    createdProducts.forEach((p) => onAddProduct(p));
    setRecentlyAdded(createdProducts);
    logAction(
      'नए सामान Firestore में जोड़े गए',
      [
        summaryHindi,
        ...createdProducts.map(
          (p) => `• ${p.title} — ${formatINR(p.price)} (${p.discountPercent}% OFF, स्टॉक: 25)`
        ),
      ],
      'success'
    );
    speakAdminHindi(
      `${createdProducts.length} नए प्रोडक्ट्स पंकज मेगा मार्ट में जोड़ दिए गए हैं।`,
      () => setIsSpeaking(true),
      () => setIsSpeaking(false)
    );
  };

  // 1b. Quick Single-Product AI Auto-Fill & Save to Firestore
  const handleQuickAutoFillPreview = () => {
    const cleanName = quickTitle.trim();
    if (!cleanName) return;
    const parsedPrice = Number(quickPrice) > 0 ? Number(quickPrice) : undefined;
    const ai = autoFillProductWithAi({
      title: cleanName,
      price: parsedPrice,
      availableCategories: storeSettings.categories,
    });
    setQuickPreview(ai);
    setQuickSelectedImage(ai.image);
    if (!quickPrice.trim()) {
      setQuickPrice(String(ai.price));
    }
  };

  const handleQuickSaveAiProduct = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = quickTitle.trim();
    if (!cleanName) return;
    const parsedPrice = Number(quickPrice) > 0 ? Number(quickPrice) : undefined;
    const created = buildCompleteAiProductFromQuickInput({
      title: cleanName,
      price: parsedPrice,
      imageOverride: quickSelectedImage || undefined,
      availableCategories: storeSettings.categories,
    });
    onAddProduct(created);
    setRecentlyAdded((prev) => [created, ...prev.slice(0, 5)]);
    setQuickTitle('');
    setQuickPrice('');
    setQuickPreview(null);
    setQuickSelectedImage('');
    logAction(
      '✅ नया प्रोडक्ट ऑटो-फ़ोटो व विवरण के साथ Firestore में सेव हुआ!',
      [
        `• ${created.title} (${created.primaryCategory}) — ${formatINR(created.price)} (MRP ${formatINR(created.mrp)}, ${created.discountPercent}% OFF)`,
        `• ${created.primaryCategory} कैटेगरी की टॉप फ़ोटो भी अपने आप अपडेट हो गई है!`,
      ],
      'success'
    );
    speakAdminHindi(
      `${created.title} पंकज मेगा मार्ट में ऑटो फ़ोटो और विवरण के साथ जोड़ दिया गया है।`,
      () => setIsSpeaking(true),
      () => setIsSpeaking(false)
    );
  };

  // 2. Full App A-to-Z Audit
  const handleRunFullAudit = async (overrideParams?: {
    products?: Product[];
    storeSettings?: StoreSettings;
    heroBanners?: HeroBanner[];
  }) => {
    setIsAuditing(true);
    try {
      const report = await runFullAppAudit({
        products: overrideParams?.products ?? products,
        orders,
        complaints,
        storeSettings: overrideParams?.storeSettings ?? storeSettings,
        heroBanners: overrideParams?.heroBanners ?? heroBanners,
      });
      setAuditReport(report);
      if (report.isHealthy) {
        logAction(
          '✅ पूरा ऐप 100% सही चल रहा है!',
          [
            `हेल्थ स्कोर: ${report.scorePercent}% · सभी 5 मॉड्यूल पास हुए।`,
            'Firebase सिंक, ओनर अलर्ट्स, प्रोडक्ट्स, ऑर्डर बिल और मोबाइल लेआउट बिल्कुल दुरुस्त हैं।',
          ],
          'success'
        );
      } else {
        logAction(
          `⚠️ जांच में ${report.allIssues.length} गड़बड़ियाँ मिलीं`,
          report.allIssues.map((i) => `• ${i.messageHindi}`),
          'warning'
        );
      }
      return report;
    } finally {
      setIsAuditing(false);
    }
  };

  // 3. 1-Tap Auto-Repair All + Re-Audit until Green
  const handleAutoRepairAll = async () => {
    setIsRepairing(true);
    try {
      const plan = computeAutoRepairPlan({
        products,
        storeSettings,
        heroBanners,
      });

      if (plan.productsChanged) {
        onBulkUpdateProducts(plan.nextProducts);
      }
      if (plan.settingsChanged) {
        onUpdateStoreSettings(plan.nextSettings);
      }
      if (plan.bannersChanged) {
        onUpdateHeroBanners(plan.nextBanners);
      }

      // Immediately re-run audit with the repaired data so status turns green
      const freshReport = await handleRunFullAudit({
        products: plan.nextProducts,
        storeSettings: plan.nextSettings,
        heroBanners: plan.nextBanners,
      });

      logAction(
        freshReport.isHealthy
          ? '🔧 सभी गड़बड़ियाँ ठीक हो गईं — अब पूरा ऐप 100% सही है!'
          : '🔧 ऑटो-रिपेयर पूरा हुआ',
        plan.fixedSummaryHindi,
        'success'
      );

      speakAdminHindi(
        freshReport.isHealthy
          ? 'बधाई हो पंकज जी! सभी गड़बड़ियाँ ठीक हो गई हैं और अब आपका पूरा ऐप सौ प्रतिशत सही चल रहा है।'
          : 'ऑटो रिपेयर पूरा हो गया है। बचे हुए बिंदुओं की जानकारी स्क्रीन पर देखें।',
        () => setIsSpeaking(true),
        () => setIsSpeaking(false)
      );
    } finally {
      setIsRepairing(false);
    }
  };

  // 4. Fresh Offer & Banner Update
  const handleCreateFreshOfferAndBanner = () => {
    const { nextSettings, nextBanners, summaryHindi } =
      generateFreshOfferAndBanner(storeSettings, heroBanners);
    onUpdateStoreSettings(nextSettings);
    onUpdateHeroBanners(nextBanners);
    logAction(
      '📢 नया ऑफ़र टिकर और बैनर लाइव हुआ',
      [summaryHindi, `नया टिकर: ${nextSettings.offerTicker}`],
      'success'
    );
    speakAdminHindi(
      'आज का नया ऑफ़र और बैनर पंकज मेगा मार्ट पर लाइव हो गया है।',
      () => setIsSpeaking(true),
      () => setIsSpeaking(false)
    );
  };

  // 5. Speak Full Hindi Account Summary Aloud
  const handleSpeakAccountSummary = () => {
    if (isSpeaking) {
      stopAdminHindiSpeech();
      setIsSpeaking(false);
      return;
    }
    const { summary, spokenText } = buildSpokenHindiAccountReport(
      orders,
      complaints
    );
    logAction(
      '📊 आज का पूरा हिसाब (लाइव रिपोर्ट)',
      [
        `• आज के ऑर्डर: ${summary.todayOrdersCount} (${formatINR(summary.todayRevenue)})`,
        `• कुल स्टोर कमाई: ${formatINR(summary.totalRevenue)}`,
        `• पेंडिंग डिलीवरी: ${summary.pendingOrdersCount} | कैंसिल ऑर्डर: ${summary.cancelledOrdersCount}`,
        `• खुली शिकायतें (#CMP): ${summary.openComplaintsCount}`,
      ],
      'info'
    );
    speakAdminHindi(
      spokenText,
      () => setIsSpeaking(true),
      () => setIsSpeaking(false)
    );
  };

  // Hindi Command Router
  const executeHindiCommand = (rawCmd: string) => {
    const cmd = rawCmd.trim();
    if (!cmd) return;
    setCommandInput('');

    if (/जांच|जाँच|audit|check|हेल्थ|health|कमी|गड़बड़ी|चेक/i.test(cmd)) {
      if (/ठीक|fix|repair|रिपेयर/i.test(cmd)) {
        void handleAutoRepairAll();
      } else {
        void handleRunFullAudit();
      }
      return;
    }
    if (/ठीक|fix|repair|रिपेयर|स्टॉक भर/i.test(cmd)) {
      void handleAutoRepairAll();
      return;
    }
    if (/बैनर|banner|ऑफर|ऑफ़र|offer|टिकर|सेल/i.test(cmd) && !/जोड़|add/i.test(cmd)) {
      handleCreateFreshOfferAndBanner();
      return;
    }
    if (/हिसाब|बोलकर|कमाई|बिक्री|summary|report|सुना/i.test(cmd)) {
      handleSpeakAccountSummary();
      return;
    }
    // Default: Add Products from command
    handleAutoAddProducts(cmd);
  };

  const handleToggleVoiceCommand = () => {
    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }
    recognitionRef.current = startVoiceRecognition({
      lang: 'hi-IN',
      onStart: () => setIsListening(true),
      onResult: (transcript, isFinal) => {
        setCommandInput(transcript);
        if (isFinal && transcript.trim()) {
          setIsListening(false);
          executeHindiCommand(transcript);
        }
      },
      onEnd: () => setIsListening(false),
      onError: () => setIsListening(false),
    });
  };

  const handleCopyRepairPrompt = async () => {
    if (!auditReport) return;
    try {
      await navigator.clipboard.writeText(auditReport.aiStudioRepairPrompt);
      setCopiedPrompt(true);
      window.setTimeout(() => setCopiedPrompt(false), 2600);
    } catch {
      // Fallback textarea copy
      const el = document.createElement('textarea');
      el.value = auditReport.aiStudioRepairPrompt;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
      setCopiedPrompt(true);
      window.setTimeout(() => setCopiedPrompt(false), 2600);
    }
  };

  return (
    <div className="space-y-5 max-w-4xl mx-auto pb-8">
      {/* ऑटो-सिस्टम स्टोर मैनेजर: Mode Toggle, स्मार्ट मैजिक ऐड, 1-Click Auto-Update & Manual Controls */}
      <AiMagicAddStudio
        products={products}
        heroBanners={heroBanners}
        videoAds={videoAds}
        storeSettings={storeSettings}
        onAddProduct={onAddProduct}
        onUpdateProduct={(productId, updates) =>
          onUpdateProduct?.(productId, updates)
        }
        onDeleteProduct={(productId) => onDeleteProduct?.(productId)}
        onBulkUpdateProducts={onBulkUpdateProducts}
        onUpdateHeroBanners={onUpdateHeroBanners}
        onUpdateVideoAds={(ads) => onUpdateVideoAds?.(ads)}
        onUpdateStoreSettings={onUpdateStoreSettings}
        onJumpToTab={(tab) => onJumpToTab?.(tab)}
        onEditProductManually={onEditProductManually}
        autoTriggerStoreUpdateKey={autoTriggerStoreUpdateKey}
        focusMagicAddKey={focusMagicAddKey}
      />

      {/* Instant Email & Telegram Alerts Setup Card (Right below स्मार्ट मैजिक ऐड) */}
      <InstantAlertsSetupCard
        storeSettings={storeSettings}
        onUpdateStoreSettings={onUpdateStoreSettings}
      />

      {/* Delivery Area & Scaling Settings, Store Profile & Policies, and Masked Server Secrets */}
      <AdminLaunchSettingsCards
        storeSettings={storeSettings}
        onUpdateStoreSettings={onUpdateStoreSettings}
        products={products}
        orders={orders}
        sellerKycApplications={sellerKycApplications}
        onUpdateLocalSellerKycStatus={onUpdateLocalSellerKycStatus}
        onUpdateProduct={onUpdateProduct}
        onDeleteProduct={onDeleteProduct}
      />

      {/* Top Hero Command Center Card */}
      <div className="rounded-2xl bg-gradient-to-br from-[#FFF1F7] via-white to-[#FFF7ED] border-2 border-[#F43397]/25 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-gradient-to-r from-[#F43397] to-[#FB641B] text-white flex items-center justify-center shrink-0">
              <Bot className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h3 className="font-display font-extrabold text-base sm:text-lg text-gray-900 truncate">
                ऑटो-सिस्टम मैनेजर — स्टोर ऑटोपायलट
              </h3>
              <p className="text-xs text-gray-600">
                बस हिंदी में लिखें या बोलें — सामान जोड़ना, जांच, रिपेयर, बैनर व हिसाब सब 1 टैप में!
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSpeakAccountSummary}
            className={`min-h-[40px] h-10 px-3.5 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer touch-manipulation ${
              isSpeaking
                ? 'bg-red-600 text-white'
                : 'bg-gray-900 text-[#FFE500]'
            }`}
          >
            {isSpeaking ? (
              <>
                <VolumeX className="w-4 h-4" />
                <span>बोलना बंद करें</span>
              </>
            ) : (
              <>
                <Volume2 className="w-4 h-4" />
                <span>📊 बोलकर हिसाब सुनें</span>
              </>
            )}
          </button>
        </div>

        {/* Hindi Command Input + Voice Mic */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            executeHindiCommand(commandInput);
          }}
          className="flex flex-col sm:flex-row gap-2"
        >
          <div className="relative flex-1 flex items-center">
            <input
              type="text"
              value={commandInput}
              onChange={(e) => setCommandInput(e.target.value)}
              placeholder='लिखें या बोलें: "5 नए विंटर जैकेट जोड़ दो" या "पूरे ऐप की जांच करो"'
              className="w-full h-12 pl-4 pr-12 rounded-xl bg-white border border-pink-200 text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-[#F43397]"
            />
            {voiceSupported && (
              <button
                type="button"
                onClick={handleToggleVoiceCommand}
                aria-label={isListening ? 'आवाज़ रोकें' : 'हिंदी में बोलें'}
                className={`absolute right-1.5 w-9 h-9 rounded-lg flex items-center justify-center cursor-pointer touch-manipulation ${
                  isListening
                    ? 'bg-red-600 text-white animate-pulse'
                    : 'bg-pink-50 text-[#F43397] active:bg-pink-100'
                }`}
              >
                {isListening ? (
                  <MicOff className="w-4 h-4" />
                ) : (
                  <Mic className="w-4 h-4" />
                )}
              </button>
            )}
          </div>
          <button
            type="submit"
            disabled={!commandInput.trim()}
            className="min-h-[48px] h-12 px-5 rounded-xl bg-gradient-to-r from-[#F43397] to-[#FB641B] disabled:opacity-50 text-white text-sm font-extrabold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer touch-manipulation"
          >
            <Send className="w-4 h-4" />
            <span>कमांड चलाएँ</span>
          </button>
        </form>

        {/* 1-Tap 24x7 AI Cleanup & Auto-Manage Primary CTA */}
        <div className="space-y-2.5">
          <button
            type="button"
            onClick={async () => {
              const res = await onRunAiCleanupNow();
              logAction(
                '⚡ ऑटो-सफाई व सेटअप पूरा हुआ',
                res.detailsHindi,
                'success'
              );
              speakAdminHindi(
                `ऑटो सफाई पूरी हो गई। ${res.spamToDelete.length} फालतू मैसेज हटाए गए, ${res.autoResolvedComplaints.length} सवालों के जवाब दिए गए और ${res.ordersToArchive.length} पुराने ऑर्डर आर्काइव किए गए।`,
                () => setIsSpeaking(true),
                () => setIsSpeaking(false)
              );
            }}
            disabled={isRunningCleanup}
            className="w-full min-h-[52px] py-3 px-4 rounded-xl bg-gradient-to-r from-[#059669] to-[#0D9488] active:opacity-90 text-white font-display font-extrabold text-sm sm:text-base inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer touch-manipulation disabled:opacity-70"
          >
            {isRunningCleanup ? (
              <>
                <RefreshCw className="w-5 h-5 animate-spin text-[#FFE500]" />
                <span>स्पैम सफाई, ऑटो-रिप्लाई व ऑर्डर आर्काइव चल रहा है...</span>
              </>
            ) : (
              <>
                <Zap className="w-5 h-5 text-[#FFE500] shrink-0" />
                <span>⚡ अभी सब कुछ ऑटो-सफाई व सेट करें (ऑटो-सफाई चलाएँ)</span>
              </>
            )}
          </button>

          {/* Auto-Archive Retention Picker (3 / 7 / 15 Days) */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white border border-pink-100 text-xs">
            <span className="font-bold text-gray-800">
              पुराने Delivered/Cancelled ऑर्डर ऑटो-आर्काइव समय:
            </span>
            <div className="flex items-center gap-1.5">
              {([3, 7, 15] as const).map((days) => {
                const active = (storeSettings.autoArchiveDays || 7) === days;
                return (
                  <button
                    key={days}
                    type="button"
                    onClick={() =>
                      onUpdateStoreSettings({
                        ...storeSettings,
                        autoArchiveDays: days,
                      })
                    }
                    className={`min-h-[34px] px-3 rounded-lg font-extrabold text-xs cursor-pointer touch-manipulation ${
                      active
                        ? 'bg-[#F43397] text-white'
                        : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                    }`}
                  >
                    {days} दिन
                  </button>
                );
              })}
            </div>
          </div>

          {lastCleanupResult && (
            <div className="px-3 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-950 space-y-1">
              <p className="font-extrabold">
                {lastCleanupResult.summaryBadgeHindi} ({lastCleanupResult.ranAt})
              </p>
              {lastCleanupResult.detailsHindi.map((line, i) => (
                <p key={i} className="text-[11px] font-medium text-emerald-900">
                  {line}
                </p>
              ))}
            </div>
          )}

          {/* Primary Prominent Full App A-to-Z Audit CTA */}
          <button
            type="button"
            onClick={() => void handleRunFullAudit()}
            disabled={isAuditing}
            className="w-full min-h-[50px] py-2.5 px-4 rounded-xl bg-gray-900 active:bg-gray-800 text-white font-display font-extrabold text-sm sm:text-base inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer touch-manipulation disabled:opacity-70"
          >
            {isAuditing ? (
              <>
                <RefreshCw className="w-5 h-5 animate-spin text-[#FFE500]" />
                <span>पूरे ऐप और Firebase की जांच हो रही है...</span>
              </>
            ) : (
              <>
                <ShieldCheck className="w-5 h-5 text-[#FFE500]" />
                <span>🔍 पूरे ऐप की A-to-Z जांच करें (Full App Audit)</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Autonomous AI Master Control Summary + 24/7 Unified Master AI Inbox */}
      {onOpenMasterReportModal && (
        <div className="rounded-2xl bg-gradient-to-r from-slate-900 via-indigo-950 to-[#880E4F] text-white p-4 flex flex-wrap items-center justify-between gap-3 shadow-sm">
          <div className="min-w-0 space-y-1">
            <p className="font-display font-extrabold text-sm sm:text-base inline-flex items-center gap-1.5">
              <span>🛡️ ऑटो-सिस्टम इंजन — Autonomous Mode:</span>
              <span className="px-2 py-0.5 rounded-full bg-emerald-500 text-white text-[10px]">
                {storeSettings.aiAutopilotEnabled !== false ? 'ACTIVE' : 'PAUSED'}
              </span>
            </p>
            <p className="text-[11px] sm:text-xs text-pink-100">
              आज की बिक्री: <strong>{formatINR(masterLedger.todayGrossRevenue)}</strong> · शुद्ध मुनाफ़ा: <strong>{formatINR(masterLedger.todayPlatformCommissionNet)}</strong> · सेलर शेयर: <strong>{formatINR(masterLedger.todaySellerPayoutShare)}</strong> · ऑटो कार्य: <strong>{masterLogs.length}</strong>
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {onRunMasterCycleNow && (
              <button
                type="button"
                onClick={onRunMasterCycleNow}
                disabled={isRunningMasterCycle}
                className="min-h-[38px] px-3 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 text-[#FFE500] ${
                    isRunningMasterCycle ? 'animate-spin' : ''
                  }`}
                />
                <span>ऑटो-चलाएँ</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenMasterReportModal('report')}
              className="min-h-[38px] px-3.5 rounded-xl bg-[#FFE500] hover:bg-yellow-300 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <span>📊 आज का संपूर्ण ऑटो-हिसाब देखें</span>
            </button>
          </div>
        </div>
      )}

      {onUpdateComplaint && onUpdateOrderTrackingNote && (
        <MasterAiInboxSection
          orders={orders}
          complaints={complaints}
          products={products}
          storeSettings={storeSettings}
          deliveryKycApplications={deliveryKycApplications}
          onUpdateComplaint={onUpdateComplaint}
          onUpdateOrderTrackingNote={onUpdateOrderTrackingNote}
          onAssignOrderRider={onAssignOrderRider}
          onResolveSecurityFlag={onResolveSecurityFlag}
          onJumpToOrder={onJumpToOrder}
          onAppendMasterLogs={onAppendMasterLogs}
        />
      )}

      {/* 4 Quick 1-Tap Autopilot Action Buttons */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => setShowAddPresets((prev) => !prev)}
          className="min-h-[56px] p-3.5 rounded-xl bg-white border border-gray-200 active:bg-pink-50 text-left flex items-center gap-3 cursor-pointer touch-manipulation"
        >
          <span className="w-10 h-10 rounded-xl bg-pink-50 text-[#F43397] flex items-center justify-center shrink-0">
            <PackagePlus className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <p className="font-display font-extrabold text-sm text-gray-900">
              ➕ नए सामान अपने आप जोड़ें
            </p>
            <p className="text-[11px] text-gray-500">
              Auto-Add Products (हिंदी विवरण, कीमत, MRP व स्टॉक सहित)
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => void handleAutoRepairAll()}
          disabled={isRepairing}
          className="min-h-[56px] p-3.5 rounded-xl bg-white border border-gray-200 active:bg-emerald-50 text-left flex items-center gap-3 cursor-pointer touch-manipulation disabled:opacity-60"
        >
          <span className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
            <Stethoscope className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <p className="font-display font-extrabold text-sm text-gray-900">
              🩺 ऐप की कमी जाँचें और ठीक करें
            </p>
            <p className="text-[11px] text-gray-500">
              फोटो, कीमत, 0-स्टॉक व सेटिंग्स 1 टैप में ऑटो-ठीक करें
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={handleCreateFreshOfferAndBanner}
          className="min-h-[56px] p-3.5 rounded-xl bg-white border border-gray-200 active:bg-amber-50 text-left flex items-center gap-3 cursor-pointer touch-manipulation"
        >
          <span className="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
            <Megaphone className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <p className="font-display font-extrabold text-sm text-gray-900">
              📢 आज का नया ऑफ़र और बैनर बनाएँ
            </p>
            <p className="text-[11px] text-gray-500">
              टॉप टिकर व हीरो बैनर तुरंत Firestore में अपडेट करें
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={handleSpeakAccountSummary}
          className="min-h-[56px] p-3.5 rounded-xl bg-white border border-gray-200 active:bg-indigo-50 text-left flex items-center gap-3 cursor-pointer touch-manipulation"
        >
          <span className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-700 flex items-center justify-center shrink-0">
            <Volume2 className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <p className="font-display font-extrabold text-sm text-gray-900">
              📊 बोलकर पूरा हिसाब सुनाएँ
            </p>
            <p className="text-[11px] text-gray-500">
              आज के ऑर्डर, कमाई (₹), पेंडिंग, कैंसिल व शिकायतें सुनें
            </p>
          </div>
        </button>
      </div>

      {/* Quick Abandoned Cart Recovery Shortcut Banner */}
      {onJumpToCartRecovery && (
        <button
          type="button"
          onClick={onJumpToCartRecovery}
          className="w-full p-3.5 rounded-2xl bg-gradient-to-r from-amber-50 to-orange-50 border border-amber-200 flex items-center justify-between gap-3 text-left cursor-pointer touch-manipulation active:opacity-90"
        >
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
              <ShoppingCart className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <p className="font-display font-extrabold text-sm text-amber-950 truncate">
                🛒 अधूरे ऑर्डर / कार्ट ग्राहक (Cart Recovery)
              </p>
              <p className="text-[11px] text-amber-800">
                {abandonedCartsPendingCount > 0
                  ? `${abandonedCartsPendingCount} ग्राहकों ने कार्ट में सामान छोड़ा है — 1 टैप में ZIVKO50 WhatsApp ऑफ़र भेजें!`
                  : 'जब कोई ग्राहक कार्ट भरकर ऑर्डर छोड़ेगा, यहाँ तुरंत उसकी लिस्ट दिखेगी।'}
              </p>
            </div>
          </div>
          <span className="px-3 py-1.5 rounded-xl bg-amber-600 text-white text-xs font-extrabold shrink-0">
            {abandonedCartsPendingCount > 0
              ? `${abandonedCartsPendingCount} देखें →`
              : 'खोलें →'}
          </span>
        </button>
      )}

      {/* AI Best-Seller & Restock Advisor Card */}
      <div className="rounded-2xl bg-white border-2 border-indigo-100 overflow-hidden shadow-xs">
        <div className="px-4 py-3.5 bg-gradient-to-r from-indigo-950 via-slate-900 to-indigo-900 text-white flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <TrendingUp className="w-5 h-5 text-[#FFE500]" />
            </span>
            <div className="min-w-0">
              <h4 className="font-display font-extrabold text-sm sm:text-base truncate">
                📊 स्मार्ट बेस्ट-सेलर और रीस्टॉक सलाहकार (Business Advisor)
              </h4>
              <p className="text-[11px] text-indigo-200">
                लाइव Firestore ऑर्डर ({insights.totalValidOrders}) और {products.length} प्रोडक्ट्स का विश्लेषण
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] font-bold">
            <span className="px-2.5 py-1 rounded-lg bg-emerald-500/20 text-emerald-200 border border-emerald-400/30">
              {insights.totalUnitsSold} पीस बिके
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-rose-500/25 text-rose-100 border border-rose-400/30">
              {insights.lowStockItems.length} कम स्टॉक
            </span>
          </div>
        </div>

        <div className="p-4 space-y-4">
          {/* 1. Top Selling Items & Sizes to Restock */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="font-display font-extrabold text-xs sm:text-sm text-emerald-900 inline-flex items-center gap-1.5">
                <Flame className="w-4 h-4 text-orange-500 shrink-0" />
                <span>सबसे ज़्यादा बिकने वाला माल (Top Selling Items &amp; Sizes to Restock)</span>
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {insights.topSellers.slice(0, 4).map((item, idx) => (
                <div
                  key={item.productId}
                  className="p-2.5 rounded-xl bg-emerald-50/60 border border-emerald-200/80 flex items-center justify-between gap-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-6 h-6 rounded-lg bg-emerald-600 text-white text-[11px] font-extrabold flex items-center justify-center shrink-0">
                      #{idx + 1}
                    </span>
                    {item.image && (
                      <img
                        src={item.image}
                        alt={item.title}
                        className="w-10 h-10 rounded-lg object-cover border border-emerald-200 shrink-0 bg-white"
                        loading="lazy"
                        decoding="async"
                      />
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-gray-900 truncate">
                        {item.title}
                      </p>
                      <p className="text-[11px] text-emerald-800 font-semibold tabular-nums">
                        {item.totalQtySold > 0
                          ? `${item.totalQtySold} पीस बिके · ${formatINR(item.revenue)}`
                          : `टॉप रेटेड (${item.category})`}
                      </p>
                      {item.topSizesToRestock.length > 0 && (
                        <p className="text-[10px] text-gray-600 truncate">
                          रीस्टॉक साइज:{' '}
                          <strong className="text-gray-900">
                            {item.topSizesToRestock
                              .map((s) =>
                                s.soldQty > 0 ? `${s.size} (${s.soldQty})` : s.size
                              )
                              .join(', ')}
                          </strong>
                        </p>
                      )}
                    </div>
                  </div>
                  {item.currentProduct && onOpenPromoForProduct && (
                    <button
                      type="button"
                      onClick={() => onOpenPromoForProduct(item.currentProduct!)}
                      className="px-2 py-1.5 rounded-lg bg-[#25D366] text-white text-[10px] font-extrabold shrink-0 cursor-pointer"
                      title="WhatsApp प्रचार बनाएँ"
                    >
                      📲 प्रचार
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* 2. Slow-Moving Items Needing a Discount Offer */}
          <div className="space-y-2 pt-2 border-t border-gray-100">
            <p className="font-display font-extrabold text-xs sm:text-sm text-amber-900 inline-flex items-center gap-1.5">
              <TrendingDown className="w-4 h-4 text-amber-600 shrink-0" />
              <span>धीमी बिक्री वाला माल (Slow-Moving Items — डिस्काउंट ऑफ़र की ज़रूरत)</span>
            </p>
            {insights.slowMovers.length === 0 ? (
              <p className="text-xs text-emerald-700 bg-emerald-50 px-3 py-2 rounded-xl">
                ✅ शानदार! आपके सभी प्रोडक्ट्स अच्छी गति से बिक रहे हैं।
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {insights.slowMovers.slice(0, 4).map((entry) => {
                  const thumb = getProductThumb(entry.product);
                  return (
                    <div
                      key={entry.product.id}
                      className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200/80 space-y-2"
                    >
                      <div className="flex items-center gap-2.5">
                        {thumb && (
                          <img
                            src={thumb}
                            alt={entry.product.title}
                            className="w-10 h-10 rounded-lg object-cover border border-amber-200 shrink-0 bg-white"
                            loading="lazy"
                            decoding="async"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-extrabold text-gray-900 truncate">
                            {entry.product.title}
                          </p>
                          <p className="text-[11px] text-amber-900 tabular-nums">
                            बिक्री: {entry.totalQtySold} · अभी {formatINR(entry.product.price)} ({entry.currentDiscount}% OFF)
                          </p>
                          <p className="text-[10px] font-bold text-emerald-700">
                            सुझाव: {entry.suggestedDiscount}% OFF ({formatINR(entry.suggestedPrice)}) करें
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {onUpdateProduct && entry.suggestedPrice < entry.product.price && (
                          <button
                            type="button"
                            onClick={() => {
                              onUpdateProduct(entry.product.id, {
                                price: entry.suggestedPrice,
                                discountPercent: entry.suggestedDiscount,
                                isHotDeal: true,
                                featuredLabel: 'Hot Deal',
                              });
                              logAction(
                                '🏷️ धीमे प्रोडक्ट पर डिस्काउंट ऑफ़र लागू हुआ!',
                                [
                                  `• ${entry.product.title}: नई कीमत ${formatINR(entry.suggestedPrice)} (${entry.suggestedDiscount}% OFF + Hot Deal टैग)`,
                                ],
                                'success'
                              );
                            }}
                            className="flex-1 min-h-[32px] px-2.5 rounded-lg bg-amber-600 text-white text-[11px] font-extrabold inline-flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <Percent className="w-3 h-3" />
                            <span>{entry.suggestedDiscount}% OFF लगाएँ</span>
                          </button>
                        )}
                        {onOpenPromoForProduct && (
                          <button
                            type="button"
                            onClick={() => onOpenPromoForProduct(entry.product)}
                            className="min-h-[32px] px-2.5 rounded-lg bg-[#25D366] text-white text-[11px] font-extrabold inline-flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <MessageCircle className="w-3 h-3" />
                            <span>📲 प्रचार</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 3. Low Stock Alert (< 3 pieces left) */}
          <div className="space-y-2 pt-2 border-t border-gray-100">
            <p className="font-display font-extrabold text-xs sm:text-sm text-rose-900 inline-flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>कम स्टॉक अलर्ट (Items with &lt; 3 pieces left)</span>
            </p>
            {insights.lowStockItems.length === 0 ? (
              <p className="text-xs text-emerald-700 bg-emerald-50 px-3 py-2 rounded-xl">
                ✅ अभी किसी भी प्रोडक्ट में 3 से कम पीस का स्टॉक संकट नहीं है।
              </p>
            ) : (
              <div className="space-y-2">
                {insights.lowStockItems.slice(0, 6).map((item) => {
                  const thumb = getProductThumb(item.product);
                  return (
                    <div
                      key={item.product.id}
                      className="p-2.5 rounded-xl bg-rose-50/80 border border-rose-200 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        {thumb && (
                          <img
                            src={thumb}
                            alt={item.product.title}
                            className="w-10 h-10 rounded-lg object-cover border border-rose-200 shrink-0 bg-white"
                            loading="lazy"
                            decoding="async"
                          />
                        )}
                        <div className="min-w-0">
                          <p className="text-xs font-extrabold text-gray-900 truncate">
                            {item.product.title}
                          </p>
                          <p className="text-[11px] font-bold text-rose-700">
                            {item.lowVariants
                              .slice(0, 3)
                              .map((v) => `${v.color} (${v.size}): ${v.qty} पीस`)
                              .join(' · ')}
                          </p>
                        </div>
                      </div>
                      {onUpdateProduct && (
                        <button
                          type="button"
                          onClick={() => {
                            const refilledColors = (item.product.colors || []).map(
                              (col) => {
                                const nextSizeStock: Record<string, number> = {
                                  ...(col.sizeStock || {}),
                                };
                                (item.product.sizes || []).forEach((sz) => {
                                  if ((nextSizeStock[sz] ?? 0) < 3) {
                                    nextSizeStock[sz] = 10;
                                  }
                                });
                                return {
                                  ...col,
                                  inStock: true,
                                  sizeStock: nextSizeStock,
                                };
                              }
                            );
                            onUpdateProduct(item.product.id, {
                              inStock: true,
                              colors: refilledColors,
                            });
                            logAction(
                              '📦 स्टॉक रीस्टॉक हो गया (+10 पीस)',
                              [`• ${item.product.title} के सभी कम साइज में 10 पीस स्टॉक अपडेट कर दिया गया।`],
                              'success'
                            );
                          }}
                          className="min-h-[34px] px-3 rounded-lg bg-rose-600 text-white text-xs font-extrabold shrink-0 cursor-pointer touch-manipulation"
                        >
                          +10 स्टॉक भरें
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 1-Tap WhatsApp Promo & Catalog Share Generator (Inside AI Manager) */}
      {selectedPromoProduct && (
        <div className="rounded-2xl bg-gradient-to-br from-emerald-50 via-white to-green-50 border-2 border-emerald-200 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="font-display font-extrabold text-sm text-emerald-950 inline-flex items-center gap-1.5">
                <MessageCircle className="w-4 h-4 text-[#25D366]" />
                <span>📲 1-टैप WhatsApp प्रचार बनाएँ (Create Promo &amp; Share)</span>
              </h4>
              <p className="text-[11px] text-emerald-800">
                किसी भी प्रोडक्ट का आकर्षक हिंदी + English WhatsApp संदेश तुरंत बनाकर ग्राहकों को भेजें।
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <select
              value={selectedPromoProduct.id}
              onChange={(e) => setPromoProductId(e.target.value)}
              aria-label="Select product for WhatsApp promo"
              className="flex-1 h-11 px-3 rounded-xl bg-white border border-emerald-200 text-xs sm:text-sm font-bold text-gray-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} — {formatINR(p.price)} ({p.discountPercent}% OFF)
                </option>
              ))}
            </select>
            {onOpenPromoForProduct && (
              <button
                type="button"
                onClick={() => onOpenPromoForProduct(selectedPromoProduct)}
                className="min-h-[44px] px-4 rounded-xl bg-white border border-emerald-300 text-emerald-900 text-xs font-extrabold shrink-0 cursor-pointer"
              >
                ✏️ मैसेज एडिट करें
              </button>
            )}
          </div>

          <pre className="p-3 rounded-xl bg-white border border-emerald-100 text-[11px] text-gray-800 whitespace-pre-wrap font-sans leading-relaxed max-h-44 overflow-y-auto">
            {quickPromoMessage}
          </pre>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href={buildWhatsAppPromoUrl(quickPromoMessage)}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#25D366] hover:bg-[#1ebe5d] text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-1.5 shadow-xs"
            >
              <MessageCircle className="w-4 h-4 shrink-0" />
              <span>📲 WhatsApp पर भेजें</span>
            </a>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(quickPromoMessage);
                } catch {
                  // Ignore clipboard fallback errors
                }
                setCopiedQuickPromo(true);
                window.setTimeout(() => setCopiedQuickPromo(false), 2000);
              }}
              className="min-h-[44px] px-4 rounded-xl bg-white border border-emerald-300 text-emerald-900 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {copiedQuickPromo ? (
                <>
                  <ClipboardCheck className="w-4 h-4 text-emerald-600" />
                  <span>✅ कॉपी हो गया!</span>
                </>
              ) : (
                <>
                  <ClipboardCopy className="w-4 h-4" />
                  <span>मैसेज कॉपी करें</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Quick Single-Product AI Auto-Fill & Save Card */}
      <form
        onSubmit={handleQuickSaveAiProduct}
        className="rounded-2xl bg-white border-2 border-pink-100 p-4 space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <h4 className="font-display font-extrabold text-sm text-gray-900 inline-flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-[#F43397]" />
              <span>⚡ 1-टैप नया प्रोडक्ट जोड़ें (सिर्फ़ नाम व कीमत लिखें)</span>
            </h4>
            <p className="text-[11px] text-gray-500">
              ऑटो-सिस्टम अपने आप सटीक फ़ोटो, कैटेगरी, MRP, % OFF और हिंदी + English विवरण भरकर सीधे Firestore में सेव करेगा और टॉप कैटेगरी फ़ोटो अपडेट करेगा।
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
          <input
            type="text"
            value={quickTitle}
            onChange={(e) => {
              setQuickTitle(e.target.value);
              if (quickPreview) setQuickPreview(null);
            }}
            placeholder='प्रोडक्ट का नाम लिखें (जैसे: Men Woollen Sweater, Ladies Kurti, Sports Shoes)'
            className="sm:col-span-6 h-11 px-3 rounded-xl bg-gray-50 border border-gray-200 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#F43397]"
          />
          <input
            type="number"
            min={1}
            value={quickPrice}
            onChange={(e) => setQuickPrice(e.target.value)}
            placeholder="कीमत ₹ (जैसे 599)"
            className="sm:col-span-2 h-11 px-3 rounded-xl bg-gray-50 border border-gray-200 text-sm tabular-nums text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#F43397]"
          />
          <button
            type="button"
            onClick={handleQuickAutoFillPreview}
            disabled={!quickTitle.trim()}
            className="sm:col-span-4 min-h-[44px] px-3 rounded-xl bg-pink-50 border border-pink-200 text-[#F43397] disabled:opacity-50 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer touch-manipulation"
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>✨ ऑटो-सिस्टम से फ़ोटो व विवरण भरें</span>
          </button>
        </div>

        {quickPreview && (
          <div className="p-3 rounded-xl bg-[#FFF8FB] border border-pink-200 space-y-2.5">
            <div className="flex items-start gap-3">
              <img
                src={quickSelectedImage || quickPreview.image}
                alt={quickTitle}
                className="w-16 h-16 rounded-xl object-cover border border-pink-200 shrink-0 bg-white"
                loading="lazy"
                decoding="async"
              />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="px-2 py-0.5 rounded-full bg-pink-100 text-[#F43397] text-[10px] font-extrabold">
                    {quickPreview.primaryCategory}
                  </span>
                  <span className="text-xs font-extrabold text-gray-900 tabular-nums">
                    {formatINR(Number(quickPrice) || quickPreview.price)}
                  </span>
                  <span className="text-[11px] line-through text-gray-400 tabular-nums">
                    {formatINR(quickPreview.mrp)}
                  </span>
                  <span className="text-[11px] font-extrabold text-emerald-600">
                    {quickPreview.discountPercent}% OFF
                  </span>
                </div>
                <p className="text-[11px] text-gray-700 line-clamp-2 leading-relaxed">
                  {quickPreview.description}
                </p>
              </div>
            </div>

            {quickPreview.alternativeImages.length > 1 && (
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                <span className="text-[10px] font-bold text-gray-500 shrink-0">
                  फ़ोटो बदलें:
                </span>
                {quickPreview.alternativeImages.map((imgUrl) => (
                  <button
                    key={imgUrl}
                    type="button"
                    onClick={() => setQuickSelectedImage(imgUrl)}
                    className={`w-10 h-10 rounded-lg overflow-hidden border-2 shrink-0 cursor-pointer ${
                      (quickSelectedImage || quickPreview.image) === imgUrl
                        ? 'border-[#F43397]'
                        : 'border-gray-200'
                    }`}
                  >
                    <img
                      src={imgUrl}
                      alt="Option"
                      className="w-full h-full object-cover"
                      loading="lazy"
                      decoding="async"
                    />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={!quickTitle.trim()}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-gradient-to-r from-[#F43397] to-[#FB641B] disabled:opacity-50 text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-1.5 shadow-xs cursor-pointer touch-manipulation"
          >
            <PackagePlus className="w-4 h-4 shrink-0" />
            <span>सीधे Firestore में सेव करें (Auto-Photo &amp; Live)</span>
          </button>
        </div>
      </form>

      {/* Expandable 1-Tap Category Auto-Add Presets */}
      {showAddPresets && (
        <div className="rounded-2xl bg-pink-50/60 border border-pink-200 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="font-display font-extrabold text-sm text-gray-900 inline-flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-[#F43397]" />
              <span>1 टैप में कौन से 5 नए सामान जोड़ने हैं?</span>
            </p>
            <button
              type="button"
              onClick={() => setShowAddPresets(false)}
              className="text-xs font-bold text-gray-500 px-2 py-1 cursor-pointer"
            >
              बंद करें
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {AUTO_ADD_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => handleAutoAddProducts(preset.cmd)}
                className="min-h-[44px] px-3 py-2 rounded-xl bg-white border border-pink-200 active:bg-[#F43397] active:text-white text-gray-900 text-xs font-bold text-left cursor-pointer touch-manipulation"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Action Confirmation Log */}
      {actionLog && (
        <div
          className={`rounded-2xl border p-4 space-y-2 ${
            actionLog.tone === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
              : actionLog.tone === 'warning'
                ? 'bg-amber-50 border-amber-200 text-amber-950'
                : 'bg-blue-50 border-blue-200 text-blue-950'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <p className="font-display font-extrabold text-sm">
              {actionLog.title}
            </p>
            <span className="text-[11px] font-semibold opacity-75">
              {actionLog.time}
            </span>
          </div>
          <div className="space-y-1 text-xs leading-relaxed">
            {actionLog.details.map((line, i) => (
              <p key={i}>{line}</p>
            ))}
          </div>
        </div>
      )}

      {/* Full App A-to-Z Audit Report Card (Hindi) */}
      {auditReport && (
        <div className="rounded-2xl bg-white border border-gray-200 overflow-hidden shadow-xs">
          {/* Status Banner */}
          <div
            className={`p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
              auditReport.isHealthy
                ? 'bg-emerald-600 text-white'
                : auditReport.hasCriticalErrors
                  ? 'bg-red-600 text-white'
                  : 'bg-amber-500 text-gray-950'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {auditReport.isHealthy ? (
                <CheckCircle2 className="w-6 h-6 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-6 h-6 shrink-0 mt-0.5" />
              )}
              <div>
                <h4 className="font-display font-extrabold text-sm sm:text-base">
                  {auditReport.isHealthy
                    ? '✅ पूरा ऐप 100% सही चल रहा है — कोई गड़बड़ी नहीं है!'
                    : '⚠️ ऐप में ये गड़बड़ियाँ मिली हैं:'}
                </h4>
                <p className="text-xs opacity-90 mt-0.5">
                  जांच समय: {auditReport.checkedAt} · ऐप हेल्थ स्कोर:{' '}
                  {auditReport.scorePercent}%
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleRunFullAudit()}
              disabled={isAuditing}
              className="min-h-[40px] px-3.5 rounded-xl bg-white/20 active:bg-white/30 text-current text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer touch-manipulation"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isAuditing ? 'animate-spin' : ''}`}
              />
              <span>दोबारा जांचें</span>
            </button>
          </div>

          {/* Issue List & 1-Tap Auto-Repair CTA */}
          {!auditReport.isHealthy && (
            <div className="p-4 bg-red-50/60 border-b border-red-100 space-y-3">
              <ul className="space-y-1.5">
                {auditReport.allIssues.map((issue) => (
                  <li
                    key={issue.id}
                    className="flex items-start gap-2 text-xs sm:text-sm font-semibold text-gray-900"
                  >
                    {issue.severity === 'error' ? (
                      <XCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    )}
                    <span>{issue.messageHindi}</span>
                  </li>
                ))}
              </ul>

              <div className="flex flex-col sm:flex-row gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleAutoRepairAll()}
                  disabled={isRepairing}
                  className="flex-1 min-h-[48px] h-12 px-4 rounded-xl bg-emerald-600 active:bg-emerald-700 text-white font-display font-extrabold text-sm inline-flex items-center justify-center gap-2 cursor-pointer touch-manipulation disabled:opacity-60"
                >
                  <Wrench className="w-4 h-4 shrink-0" />
                  <span>
                    {isRepairing
                      ? 'ऑटो-रिपेयर चल रहा है...'
                      : '🔧 सभी गड़बड़ियाँ अभी ठीक करें (Auto-Fix All)'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleCopyRepairPrompt()}
                  className="min-h-[48px] h-12 px-4 rounded-xl bg-white border border-gray-300 active:bg-gray-100 text-gray-900 font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer touch-manipulation"
                >
                  {copiedPrompt ? (
                    <>
                      <ClipboardCheck className="w-4 h-4 text-emerald-600" />
                      <span>✅ कॉपी हो गया!</span>
                    </>
                  ) : (
                    <>
                      <ClipboardCopy className="w-4 h-4 text-gray-600" />
                      <span>📋 तकनीकी रिपेयर आदेश कॉपी करें</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {/* 5 Detailed Module Verification Cards */}
          <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-3">
            {auditReport.modules.map((mod) => (
              <div
                key={mod.id}
                className={`rounded-xl border p-3.5 space-y-1.5 ${
                  mod.status === 'pass'
                    ? 'bg-emerald-50/40 border-emerald-200'
                    : mod.status === 'warn'
                      ? 'bg-amber-50/50 border-amber-200'
                      : 'bg-red-50/50 border-red-200'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="font-display font-extrabold text-xs sm:text-sm text-gray-900">
                    {mod.titleHindi}
                  </p>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0 ${
                      mod.status === 'pass'
                        ? 'bg-emerald-600 text-white'
                        : mod.status === 'warn'
                          ? 'bg-amber-500 text-gray-950'
                          : 'bg-red-600 text-white'
                    }`}
                  >
                    {mod.status === 'pass'
                      ? '✅ सही है'
                      : mod.status === 'warn'
                        ? '⚠️ चेतावनी'
                        : '❌ गड़बड़ी'}
                  </span>
                </div>
                <p className="text-xs font-semibold text-gray-700">
                  {mod.summaryHindi}
                </p>
                <div className="pt-1 space-y-0.5 text-[11px] text-gray-600">
                  {mod.detailsHindi.map((d, idx) => (
                    <p key={idx}>{d}</p>
                  ))}
                </div>
              </div>
            ))}
          </div>

          {/* Copy Prompt Footer even when Healthy */}
          {auditReport.isHealthy && (
            <div className="px-4 pb-4 flex justify-end">
              <button
                type="button"
                onClick={() => void handleCopyRepairPrompt()}
                className="min-h-[40px] px-3.5 rounded-xl bg-gray-100 active:bg-gray-200 text-gray-800 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer touch-manipulation"
              >
                {copiedPrompt ? (
                  <>
                    <ClipboardCheck className="w-4 h-4 text-emerald-600" />
                    <span>✅ कॉपी हो गया!</span>
                  </>
                ) : (
                  <>
                    <ClipboardCopy className="w-4 h-4 text-gray-600" />
                    <span>📋 तकनीकी रिपेयर आदेश कॉपी करें</span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Recently Auto-Added Products Preview */}
      {recentlyAdded.length > 0 && (
        <div className="rounded-2xl bg-white border border-gray-200 p-4 space-y-3">
          <p className="font-display font-extrabold text-sm text-gray-900">
            ✨ अभी जोड़े गए नए सामान ({recentlyAdded.length})
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {recentlyAdded.map((p) => (
              <div
                key={p.id}
                className="rounded-xl border border-gray-100 p-2 flex items-center gap-2 bg-gray-50/50"
              >
                <img
                  src={p.image}
                  alt={p.title}
                  className="w-12 h-12 rounded-lg object-cover shrink-0 border border-gray-200"
                  loading="lazy"
                  decoding="async"
                />
                <div className="min-w-0">
                  <p className="text-xs font-bold text-gray-900 truncate">
                    {p.title}
                  </p>
                  <p className="text-xs font-extrabold text-[#F43397] tabular-nums">
                    {formatINR(p.price)}{' '}
                    <span className="text-[10px] text-emerald-600">
                      {p.discountPercent}% OFF
                    </span>
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
