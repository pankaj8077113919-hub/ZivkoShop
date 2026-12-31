import {
  CategoryConfig,
  CouponCodeDef,
  FeatureFlags,
  HeroBanner,
  Product,
  StoreSettings,
  VideoAd,
} from '../types';

export const HERO_LUXURY_IMAGE =
  '/src/assets/images/hero_luxury_mart_1797067182216.jpg';
export const HERO_SALE_IMAGE =
  '/src/assets/images/hero_mega_sale_1796967189967.jpg';

export const DEFAULT_CATEGORIES: CategoryConfig[] = [
  { id: 'All', label: 'All Deals', visible: true, subCategories: [] },
  {
    id: 'Fashion',
    label: 'Fashion',
    visible: true,
    subCategories: ['Ethnic Wear', 'Casuals', 'Combos'],
  },
  {
    id: 'Winter Wear',
    label: 'Winter Wear',
    visible: true,
    subCategories: ['Jackets', 'Cardigans', 'Blankets'],
  },
  {
    id: 'Men',
    label: 'Men',
    visible: true,
    subCategories: ['Shirts & Denim', 'Jackets', 'Footwear'],
  },
  {
    id: 'Women',
    label: 'Women',
    visible: true,
    subCategories: ['Kurtis & Sets', 'Cardigans'],
  },
  {
    id: 'Kids',
    label: 'Kids',
    visible: true,
    subCategories: ['Hoodies', 'Festive Wear'],
  },
  {
    id: 'Footwear',
    label: 'Footwear',
    visible: true,
    subCategories: ['Loafers', 'Running Shoes'],
  },
  {
    id: 'Groceries',
    label: 'Groceries',
    visible: true,
    subCategories: ['Rice & Spices', 'Tea & Honey'],
  },
];

export const RETURN_POLICY_PRESETS: string[] = [
  '7-Day Easy Replacement',
  'No Return / Exchange Only',
  '3-Day Replacement Only',
  '7-Day Return & Refund',
];

export const FESTIVAL_BANNER_PRESETS: string[] = [
  'Diwali Mega Sale — Extra 10% OFF with Code MEGA10',
  'Winter Clearance Festival — Up to 60% OFF on Jackets & Blankets',
  'Holi Festive Offer — Free Delivery Above ₹499',
  'Grand Weekend Sale — Best Quality • Lowest Price',
];

export const DEFAULT_FEATURE_FLAGS: FeatureFlags = {
  heroSlider: true,
  productVideoPlayer: true,
  specificationsTable: true,
  colorWiseGallery: true,
  couponsEnabled: true,
  lowStockWarning: true,
  searchAnalytics: true,
  festivalBanner: false,
  smartSearchSuggestions: true,
  voiceSearch: true,
  multiFilterSystem: true,
  recentlyViewed: true,
  similarProducts: true,
  frequentlyBoughtTogether: true,
  wishlistEnabled: true,
  dealOfTheDay: true,
  productBadges: true,
  sizeGuidePopup: true,
  whatsappShareCard: true,
  pincodeChecker: true,
  directUpiApps: true,
  paymentProofUpload: true,
  orderCancellation: true,
  replacementRequests: true,
  photoReviews: true,
  customerQA: true,
  customerHelpButtons: true,
  pwaInstallPrompt: true,
  invoiceDownload: true,
};

export const DEFAULT_CANCELLATION_REASONS: string[] = [
  'गलती से ऑर्डर हो गया (Ordered by mistake)',
  'गलत साइज़ या रंग चुन लिया (Selected wrong size or color)',
  'पता या मोबाइल नंबर बदलना है (Need to change address or mobile number)',
  'दूसरा सामान या डिज़ाइन मंगवाना है (Want to order a different item/design)',
  'अभी घर पर कोई लेने वाला नहीं है (Nobody is available at home to receive)',
  'डिलीवरी में ज़्यादा समय लग रहा है (Delivery is taking too long)',
  'अन्य कारण (Other reason)',
];

export const DEFAULT_SERVICEABLE_PINCODES = [
  {
    pincode: '207123',
    city: 'Kasganj, Uttar Pradesh',
    deliveryDays: 'Same-day / Within 24 hrs',
    codAvailable: true,
  },
];

export const DEFAULT_FILTER_CONFIG = {
  showColorFilter: true,
  showSizeFilter: true,
  showPriceFilter: true,
  showDiscountFilter: true,
  maxPriceCap: 5000,
  discountSteps: [10, 25, 40, 50],
};

export const DEFAULT_SIZE_GUIDE_ROWS = [
  { size: 'S', chestIn: '36–38', lengthIn: '27', waistIn: '28–30' },
  { size: 'M', chestIn: '38–40', lengthIn: '28', waistIn: '30–32' },
  { size: 'L', chestIn: '40–42', lengthIn: '29', waistIn: '32–34' },
  { size: 'XL', chestIn: '42–44', lengthIn: '30', waistIn: '34–36' },
  { size: 'XXL', chestIn: '44–46', lengthIn: '31', waistIn: '36–38' },
];

export const DEFAULT_WHATSAPP_SHARE_TEMPLATE =
  'Check out *{title}* at *{shopName}*!\nPrice: {price} (MRP {mrp} • {discount}% OFF)\nPhoto: {photoUrl}\nShop now: {storeUrl}';

export function createDefaultDealEndIso(): string {
  return new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
}

export const DEFAULT_DEAL_OF_THE_DAY = {
  enabled: true,
  title: 'Deal of the Day',
  endTimeIso: createDefaultDealEndIso(),
  productIds: [
    'pmm-winter-puffer-01',
    'pmm-women-kurti-02',
    'pmm-men-loafers-03',
    'pmm-grocery-basmati-04',
  ],
};

export const COUPONS: CouponCodeDef[] = [
  {
    id: 'cpn-mega10',
    code: 'MEGA10',
    label: '10% OFF (up to ₹300)',
    type: 'percent',
    value: 10,
    minOrder: 299,
    maxDiscount: 300,
    enabled: true,
  },
  {
    id: 'cpn-zivko50',
    code: 'ZIVKO50',
    label: 'Flat ₹50 OFF above ₹499',
    type: 'flat',
    value: 50,
    minOrder: 499,
    enabled: true,
  },
  {
    id: 'cpn-save100',
    code: 'SAVE100',
    label: 'Flat ₹100 OFF above ₹999',
    type: 'flat',
    value: 100,
    minOrder: 999,
    enabled: true,
  },
];

export const DEFAULT_STORE_SETTINGS: StoreSettings = {
  shopName: 'Pankaj Mega Mart',
  shopLogoUrl: '',
  themeMode: 'wood',
  festivalBannerText: 'Diwali Mega Sale — Extra 10% OFF with Code MEGA10',
  offerTicker:
    'Mega Season Sale: Flat 40% OFF • Free Delivery Above ₹499 • Cash on Delivery & UPI Accepted • 100% Quality Checked',
  showOfferTicker: true,
  codEnabled: true,
  codMinOrder: 0,
  codFee: 0,
  upiEnabled: true,
  freeDeliveryThreshold: 499,
  deliveryFee: 40,
  allDeliveryFree: false,
  requireDeliveryOtp: true,
  ownerCallNumber: '8077113919',
  whatsappNumber: '918077113919',
  supportPhone: '+91 80771 13919',
  deliverySupportNumber: '',
  ownerEmail: 'pankaj8077113919@gmail.com',
  telegramBotToken: '',
  telegramChatId: '8608376127',
  emailjsServiceId: 'service_28ygowq',
  emailjsTemplateId: 'template_1e416gd',
  emailjsPublicKey: 'F6RJ2A16mOLZ5KcD1',
  autoTriggerAdminWhatsapp: false,
  shopAddress: 'Kasganj, Uttar Pradesh - 207123',
  gstin: '',
  supportHours: '10:00 AM - 9:00 PM',
  invoiceGstNote:
    'All prices are inclusive of applicable taxes. Thank you for shopping at Pankaj Mega Mart, Kasganj!',
  orderIdPrefix: 'PMM',
  upiId: '8077113919@upi',
  returnPolicy: '3-Day Easy Exchange & 0–3 Days Refund (Kasganj)',
  replacementEnabled: true,
  replacementDays: 3,
  noReplacementLabel: 'No Replacement',
  replacementLabelTemplate: '{days}-Day Easy Exchange & Return (0–3 Days Refund)',
  returnPolicyDetails:
    'Within Kasganj (207123), size exchange or defective item return is available within 3 days of delivery provided original tags, bill, and packaging are intact. रिटर्न मंज़ूर होने पर 0 से 3 दिन के अंदर पैसा वापस (Refund) कर दिया जाएगा (सीधे बैंक/UPI या इंस्टेंट ऐप वॉलेट में)।',
  shippingPolicyDetails:
    'Same-day or next-day (within 24 hours) doorstep delivery across Kasganj (207123). Standard courier timelines (3–6 business days) apply when All India delivery is enabled.',
  cancellationReasons: DEFAULT_CANCELLATION_REASONS,
  lowStockThreshold: 2,
  defaultSort: 'popular',
  categories: DEFAULT_CATEGORIES,
  coupons: COUPONS,
  featureFlags: DEFAULT_FEATURE_FLAGS,
  filterConfig: DEFAULT_FILTER_CONFIG,
  dealOfTheDay: DEFAULT_DEAL_OF_THE_DAY,
  sizeGuideRows: DEFAULT_SIZE_GUIDE_ROWS,
  sizeGuideNote:
    'Garment measurements may vary by ±0.5 inch. If between two sizes, pick the larger size for a relaxed fit.',
  whatsappShareTemplate: DEFAULT_WHATSAPP_SHARE_TEMPLATE,
  serviceablePincodes: DEFAULT_SERVICEABLE_PINCODES,
  restrictToServiceablePincodes: true,
  deliveryMode: 'local',
  allowedPincodesText: '207123',
  autoArchiveDays: 7,
};

export const DEFAULT_HERO_BANNERS: HeroBanner[] = [
  {
    id: 'banner-winter-mega-sale',
    tag: 'UP TO 60% OFF • MEGA WINTER SALE',
    title: 'Mega Winter Sale – Jackets & Knitwear',
    subtitle: 'Insulated puffer jackets, warm woolens & blankets at store-direct prices.',
    ctaLabel: 'Shop Winter',
    targetCategory: 'Winter Wear',
    linkedProductId: 'pmm-winter-puffer-01',
    image: '/src/assets/images/banner_winter_mega_sale_1797243898269.jpg',
    theme: 'espresso',
    active: true,
    createdAt: 1,
  },
  {
    id: 'banner-festive-ethnic',
    tag: 'FESTIVE ETHNIC COLLECTION',
    title: 'Embroidered Kurtis & Silk Dupatta Sets',
    subtitle: 'Handcrafted festive suits, wedding styles & daily ethnic wear.',
    ctaLabel: 'Shop Ethnic',
    targetCategory: 'Women',
    linkedProductId: 'pmm-women-kurti-02',
    image: '/src/assets/images/banner_festive_ethnic_1797243898245.jpg',
    theme: 'walnut',
    active: true,
    createdAt: 2,
  },
  {
    id: 'banner-free-express',
    tag: 'FREE EXPRESS DELIVERY ON FIRST ORDER',
    title: 'Zero Shipping Above ₹499 + Instant COD',
    subtitle: 'Fast doorstep dispatch with live 4-step tracking across India.',
    ctaLabel: 'Shop Now',
    targetCategory: 'All',
    image: HERO_LUXURY_IMAGE,
    theme: 'gold-dark',
    active: true,
    createdAt: 3,
  },
  {
    id: 'banner-footwear-deals',
    tag: 'TRENDING FOOTWEAR • FLAT 45% OFF',
    title: 'Handcrafted Leather Loafers & Runners',
    subtitle: 'All-day comfort footwear for office, festive & daily wear.',
    ctaLabel: 'Shop Footwear',
    targetCategory: 'Footwear',
    linkedProductId: 'pmm-footwear-loafers-03',
    image: '/src/assets/images/banner_footwear_deals_1797243897631.jpg',
    theme: 'espresso',
    active: true,
    createdAt: 4,
  },
];

export const DEFAULT_VIDEO_ADS: VideoAd[] = [
  {
    id: 'video-ad-winter-jacket',
    title: 'ArcticShield Winter Lookbook',
    caption: 'Featherlight warmth • Windproof quilted finish • Flat 57% OFF',
    badge: '57% OFF',
    videoUrl: 'reel://winter-jackets',
    posterImage: '/src/assets/images/prod_winter_jacket_1796967191518.jpg',
    linkedProductId: 'pmm-winter-puffer-01',
    linkedProductIds: ['pmm-winter-puffer-01', 'pmm-home-bedding-08'],
    targetCategory: 'Winter Wear',
    active: true,
    createdAt: 1,
  },
  {
    id: 'video-ad-festive-ethnic',
    title: 'Festive Ethnic Runway Reel',
    caption: 'Zari embroidered kurta & silk dupatta set — festive bestseller',
    badge: 'TRENDING',
    videoUrl: 'reel://festive-ethnic',
    posterImage: '/src/assets/images/prod_women_fashion_1796967193655.jpg',
    linkedProductId: 'pmm-women-kurti-02',
    linkedProductIds: ['pmm-women-kurti-02'],
    targetCategory: 'Women',
    active: true,
    createdAt: 2,
  },
  {
    id: 'video-ad-footwear-showcase',
    title: 'Handstitched Loafers & Runners',
    caption: 'Cushioned soles, breathable grip & classic tan leather craft',
    badge: 'BESTSELLER',
    videoUrl: 'reel://footwear-deals',
    posterImage: '/src/assets/images/prod_leather_loafers_1797067183789.jpg',
    linkedProductId: 'pmm-footwear-loafers-03',
    linkedProductIds: ['pmm-footwear-loafers-03', 'pmm-footwear-runner-05'],
    targetCategory: 'Footwear',
    active: true,
    createdAt: 3,
  },
  {
    id: 'video-ad-home-bedding',
    title: 'Cozy Home Bedding Collection',
    caption: '300TC breathable quilted cotton sets for every season',
    badge: 'NEW DROP',
    videoUrl: 'reel://home-bedding',
    posterImage: '/src/assets/images/prod_home_bedding_1796967194654.jpg',
    linkedProductId: 'pmm-home-bedding-08',
    linkedProductIds: ['pmm-home-bedding-08', 'pmm-men-oxford-06'],
    targetCategory: 'Fashion',
    active: true,
    createdAt: 4,
  },
];

export const PRODUCTS: Product[] = [
  {
    id: 'pmm-winter-puffer-01',
    title: 'ArcticShield Quilted Insulated Puffer Jacket',
    brand: 'ArcticShield',
    primaryCategory: 'Winter Wear',
    subCategory: 'Jackets',
    categories: ['Winter Wear', 'Men', 'Fashion'],
    price: 1499,
    mrp: 3499,
    discountPercent: 57,
    rating: 4.6,
    reviewCount: 48,
    image: '/src/assets/images/prod_winter_jacket_1796967191518.jpg',
    images: [
      '/src/assets/images/prod_winter_jacket_1796967191518.jpg',
      '/src/assets/images/hero_luxury_mart_1797067182216.jpg',
    ],
    artwork: 'puffer',
    accentColor: '#3E2723',
    sizes: ['S', 'M', 'L', 'XL', 'XXL'],
    colors: [
      {
        id: 'clr-navy',
        name: 'Midnight Navy',
        hex: '#1E3A5F',
        inStock: true,
        image: '/src/assets/images/prod_winter_jacket_1796967191518.jpg',
        photos: [
          {
            id: 'ph-1',
            label: 'Front',
            url: '/src/assets/images/prod_winter_jacket_1796967191518.jpg',
          },
          {
            id: 'ph-2',
            label: 'Side',
            url: '/src/assets/images/hero_luxury_mart_1797067182216.jpg',
          },
        ],
        sizeStock: { S: 6, M: 2, L: 8, XL: 4, XXL: 1 },
      },
      {
        id: 'clr-charcoal',
        name: 'Charcoal Black',
        hex: '#27272A',
        inStock: true,
        image: '/src/assets/images/prod_winter_jacket_1796967191518.jpg',
        photos: [
          {
            id: 'ph-3',
            label: 'Front',
            url: '/src/assets/images/prod_winter_jacket_1796967191518.jpg',
          },
        ],
        sizeStock: { S: 4, M: 5, L: 2, XL: 0, XXL: 3 },
      },
      {
        id: 'clr-olive',
        name: 'Forest Olive',
        hex: '#3F4F3A',
        inStock: true,
        sizeStock: { S: 3, M: 4, L: 4, XL: 2, XXL: 2 },
      },
    ],
    specifications: {
      fabric: '100% Water-Repellent Matte Nylon with Thermal Polyfill',
      fit: 'Regular Comfort Fit',
      washCare: 'Gentle Machine Wash Cold, Do Not Bleach',
      brandName: 'ArcticShield',
    },
    description:
      'Engineered for crisp Indian winters, this lightweight quilted puffer jacket traps warmth without bulk. Features a wind-resistant matte shell, stand-up collar, and dual zippered pockets.',
    highlights: [
      'Water-repellent matte nylon outer shell',
      'High-loft thermal polyfill insulation',
      'Smooth heavy-duty front zip with chin guard',
      'Elasticated cuffs to seal out cold drafts',
    ],
    deliveryDays: '3–4 days',
    inStock: true,
    featuredLabel: 'Bestseller',
  },
  {
    id: 'pmm-women-kurti-02',
    title: 'Aarohi Embroidered Cotton-Silk Kurta & Dupatta Set',
    brand: 'Aarohi Ethnic',
    primaryCategory: 'Women',
    subCategory: 'Kurtis & Sets',
    categories: ['Women', 'Fashion'],
    price: 1249,
    mrp: 2999,
    discountPercent: 58,
    rating: 4.7,
    reviewCount: 64,
    image: '/src/assets/images/prod_women_fashion_1796967193655.jpg',
    images: [
      '/src/assets/images/prod_women_fashion_1796967193655.jpg',
      '/src/assets/images/hero_luxury_mart_1797067182216.jpg',
    ],
    artwork: 'kurti',
    accentColor: '#0F6B75',
    sizes: ['S', 'M', 'L', 'XL', 'XXL'],
    colors: [
      {
        id: 'clr-teal',
        name: 'Peacock Teal',
        hex: '#0F6B75',
        inStock: true,
        image: '/src/assets/images/prod_women_fashion_1796967193655.jpg',
        photos: [
          {
            id: 'ph-k1',
            label: 'Front',
            url: '/src/assets/images/prod_women_fashion_1796967193655.jpg',
          },
          {
            id: 'ph-k2',
            label: 'Zoom Stitching',
            url: '/src/assets/images/hero_luxury_mart_1797067182216.jpg',
          },
        ],
        sizeStock: { S: 5, M: 8, L: 2, XL: 6, XXL: 1 },
      },
      {
        id: 'clr-wine',
        name: 'Royal Wine',
        hex: '#6B2148',
        inStock: true,
        sizeStock: { S: 4, M: 3, L: 4, XL: 2, XXL: 0 },
      },
      {
        id: 'clr-emerald',
        name: 'Emerald Green',
        hex: '#166534',
        inStock: true,
        sizeStock: { S: 6, M: 6, L: 5, XL: 4, XXL: 2 },
      },
    ],
    specifications: {
      fabric: 'Pure Cotton-Silk Blend with Soft Cotton Lining',
      fit: 'Straight Ethnic Tailored Fit',
      washCare: 'Dry Clean or Gentle Hand Wash Separately',
      brandName: 'Aarohi Ethnic',
    },
    description:
      'Complete 3-piece festive kurta set crafted in breathable cotton-silk blend with delicate gold zari floral embroidery along the yoke, cuffs, and tasseled sheer dupatta.',
    highlights: [
      'Includes straight kurta, tailored pant & embroidered dupatta',
      'Breathable cotton-silk weave with soft inner lining',
      'Intricate floral thread & matte gold zari detailing',
      'Ideal for festive gatherings and family celebrations',
    ],
    deliveryDays: '3–5 days',
    inStock: true,
    featuredLabel: 'Top Rated',
  },
  {
    id: 'pmm-footwear-loafers-03',
    title: 'CraftSole Handstitched Tan Leather Penny Loafers',
    brand: 'CraftSole',
    primaryCategory: 'Footwear',
    subCategory: 'Loafers',
    categories: ['Footwear', 'Men', 'Fashion'],
    price: 1599,
    mrp: 3499,
    discountPercent: 54,
    rating: 4.5,
    reviewCount: 39,
    image: '/src/assets/images/prod_leather_loafers_1797067183789.jpg',
    images: [
      '/src/assets/images/prod_leather_loafers_1797067183789.jpg',
      '/src/assets/images/hero_luxury_mart_1797067182216.jpg',
    ],
    artwork: 'loafers',
    accentColor: '#9A5B2C',
    sizes: ['6', '7', '8', '9', '10'],
    colors: [
      {
        id: 'clr-tan',
        name: 'Cognac Tan',
        hex: '#9A5B2C',
        inStock: true,
        image: '/src/assets/images/prod_leather_loafers_1797067183789.jpg',
        photos: [
          {
            id: 'ph-l1',
            label: 'Front',
            url: '/src/assets/images/prod_leather_loafers_1797067183789.jpg',
          },
          {
            id: 'ph-l2',
            label: 'Side',
            url: '/src/assets/images/hero_luxury_mart_1797067182216.jpg',
          },
        ],
        sizeStock: { '6': 3, '7': 5, '8': 2, '9': 6, '10': 1 },
      },
      {
        id: 'clr-espresso',
        name: 'Espresso Brown',
        hex: '#4A2E1B',
        inStock: true,
        sizeStock: { '6': 2, '7': 4, '8': 4, '9': 3, '10': 2 },
      },
      {
        id: 'clr-black',
        name: 'Classic Black',
        hex: '#1F2937',
        inStock: true,
        sizeStock: { '6': 4, '7': 5, '8': 5, '9': 2, '10': 0 },
      },
    ],
    specifications: {
      fabric: 'Full-Grain Genuine Leather Upper · TPR Sole',
      fit: 'Standard Indian Footwear Fit',
      washCare: 'Wipe with Soft Dry Cloth & Neutral Leather Cream',
      brandName: 'CraftSole',
    },
    description:
      'Refined slip-on penny loafers finished with handstitched apron detailing and a cushioned footbed that transitions seamlessly from office hours to evening dinners.',
    highlights: [
      'Supple full-grain leather upper with natural polish',
      'Cushioned sweat-absorbent footbed for all-day comfort',
      'Flexible TPR outsole with anti-skid heel grip',
      'Classic slip-on profile pairs with chinos or trousers',
    ],
    deliveryDays: '3–5 days',
    inStock: true,
    featuredLabel: 'Popular',
  },
  {
    id: 'pmm-grocery-basmati-04',
    title: 'Royal Harvest Aged Long-Grain Basmati Rice (5 kg) + Whole Spice Pack',
    brand: 'Royal Harvest',
    primaryCategory: 'Groceries',
    subCategory: 'Rice & Spices',
    categories: ['Groceries'],
    price: 699,
    mrp: 1150,
    discountPercent: 39,
    rating: 4.8,
    reviewCount: 92,
    image: '/src/assets/images/prod_basmati_grocery_1797067181233.jpg',
    images: [
      '/src/assets/images/prod_basmati_grocery_1797067181233.jpg',
      '/src/assets/images/prod_masala_tea_combo_1797067183000.jpg',
    ],
    artwork: 'lamp',
    accentColor: '#8B5E34',
    sizes: ['Free Size'],
    colors: [
      {
        id: 'clr-5kg',
        name: '5 kg Family Pack',
        hex: '#B48A5A',
        inStock: true,
        image: '/src/assets/images/prod_basmati_grocery_1797067181233.jpg',
        photos: [
          {
            id: 'ph-g1',
            label: 'Front',
            url: '/src/assets/images/prod_basmati_grocery_1797067181233.jpg',
          },
        ],
        sizeStock: { 'Free Size': 18 },
      },
    ],
    specifications: {
      fabric: '24-Month Aged Extra-Long Himalayan Basmati Rice',
      fit: '5 kg Reusable Canvas Pouch + Spice Sachet',
      washCare: 'Store in Cool, Dry Airtight Container',
      brandName: 'Royal Harvest',
    },
    description:
      'Naturally aged 24-month extra-long grain Himalayan Basmati rice paired with aromatic green cardamom and whole cloves for rich everyday pulao and biryani.',
    highlights: [
      '24-month aged slender extra-long non-sticky grains',
      'Includes complimentary whole cardamom & clove sachet',
      'Hygienically packed in breathable reusable canvas pouch',
      'Farm-sourced quality checked for purity and aroma',
    ],
    deliveryDays: '2–3 days',
    inStock: true,
    featuredLabel: 'Daily Essential',
  },
  {
    id: 'pmm-footwear-runner-05',
    title: 'AeroFlow Pro Breathable Mesh Running Shoes',
    brand: 'AeroFlow',
    primaryCategory: 'Footwear',
    subCategory: 'Running Shoes',
    categories: ['Footwear', 'Men', 'Fashion'],
    price: 1199,
    mrp: 2799,
    discountPercent: 57,
    rating: 4.6,
    reviewCount: 53,
    image: '/src/assets/images/prod_running_shoes_1796967194006.jpg',
    images: ['/src/assets/images/prod_running_shoes_1796967194006.jpg'],
    artwork: 'sneakers',
    accentColor: '#1D4ED8',
    sizes: ['6', '7', '8', '9', '10'],
    colors: [
      {
        id: 'clr-rblue',
        name: 'Royal Blue',
        hex: '#1D4ED8',
        inStock: true,
        image: '/src/assets/images/prod_running_shoes_1796967194006.jpg',
        sizeStock: { '6': 4, '7': 6, '8': 5, '9': 2, '10': 3 },
      },
      {
        id: 'clr-grey',
        name: 'Graphite Grey',
        hex: '#4B5563',
        inStock: true,
        sizeStock: { '6': 3, '7': 4, '8': 4, '9': 3, '10': 1 },
      },
      {
        id: 'clr-jblack',
        name: 'Jet Black',
        hex: '#18181B',
        inStock: true,
        sizeStock: { '6': 5, '7': 5, '8': 6, '9': 4, '10': 2 },
      },
    ],
    specifications: {
      fabric: 'Engineered Breathable Mesh · Dual-Density EVA Sole',
      fit: 'Athletic Snug Fit',
      washCare: 'Brush Off Dry Dust · Mild Soap Wipe Only',
      brandName: 'AeroFlow',
    },
    description:
      'Built for daily runs, gym sessions, and all-day walking comfort. Features an engineered knit upper for continuous airflow and a responsive dual-density cushioned sole.',
    highlights: [
      'Breathable open-weave engineered mesh upper',
      'Shock-absorbing EVA foam midsole with high-grip outsole',
      'Padded ankle collar with quick-pull heel tab',
      'Ultra-lightweight 245g build per shoe',
    ],
    deliveryDays: '2–4 days',
    inStock: true,
  },
  {
    id: 'pmm-men-oxford-06',
    title: 'UrbanWeave Oxford Cotton Shirt & Selvedge Denim Combo',
    brand: 'UrbanWeave',
    primaryCategory: 'Men',
    subCategory: 'Shirts & Denim',
    categories: ['Men', 'Fashion'],
    price: 1399,
    mrp: 2899,
    discountPercent: 52,
    rating: 4.5,
    reviewCount: 31,
    image: '/src/assets/images/prod_men_shirt_1796967194193.jpg',
    images: ['/src/assets/images/prod_men_shirt_1796967194193.jpg'],
    artwork: 'shirt',
    accentColor: '#5D4037',
    sizes: ['28', '30', '32', '34', '36'],
    colors: [
      {
        id: 'clr-sky',
        name: 'Sky Blue + Indigo',
        hex: '#60A5FA',
        inStock: true,
        image: '/src/assets/images/prod_men_shirt_1796967194193.jpg',
        sizeStock: { '28': 3, '30': 6, '32': 5, '34': 2, '36': 4 },
      },
      {
        id: 'clr-white',
        name: 'Crisp White + Indigo',
        hex: '#CBD5E1',
        inStock: true,
        sizeStock: { '28': 2, '30': 5, '32': 6, '34': 4, '36': 2 },
      },
    ],
    specifications: {
      fabric: '100% Combed Oxford Cotton Shirt · Stretch Cotton Denim',
      fit: 'Slim Tapered Smart Fit',
      washCare: 'Machine Wash Cold Inside Out',
      brandName: 'UrbanWeave',
    },
    description:
      'Sharp everyday wardrobe pairing combining a 100% pure combed Oxford button-down shirt with dark indigo slim-tapered denim jeans.',
    highlights: [
      '100% breathable brushed Oxford cotton shirt',
      'Button-down collar with stitched chest pocket',
      'Stretch-comfort dark indigo denim with clean cuff finish',
      'Pre-washed for soft feel and minimal shrinkage',
    ],
    deliveryDays: '3–4 days',
    inStock: true,
  },
  {
    id: 'pmm-grocery-tea-honey-07',
    title: 'Assam Gold Masala Tea, Raw Forest Honey & California Almonds Combo',
    brand: 'Pankaj Mega Mart Pantry',
    primaryCategory: 'Groceries',
    subCategory: 'Tea & Honey',
    categories: ['Groceries'],
    price: 549,
    mrp: 899,
    discountPercent: 39,
    rating: 4.8,
    reviewCount: 74,
    image: '/src/assets/images/prod_masala_tea_combo_1797067183000.jpg',
    images: [
      '/src/assets/images/prod_masala_tea_combo_1797067183000.jpg',
      '/src/assets/images/prod_basmati_grocery_1797067181233.jpg',
    ],
    artwork: 'lamp',
    accentColor: '#5D4037',
    sizes: ['Free Size'],
    colors: [
      {
        id: 'clr-combo',
        name: '3-Item Breakfast Pack',
        hex: '#5D4037',
        inStock: true,
        image: '/src/assets/images/prod_masala_tea_combo_1797067183000.jpg',
        sizeStock: { 'Free Size': 12 },
      },
    ],
    specifications: {
      fabric: 'Assam CTC Tea (500g) + Raw Honey (500g) + Almonds (250g)',
      fit: '3-Piece Sealed Value Box',
      washCare: 'Keep Tightly Sealed Away from Direct Sunlight',
      brandName: 'Pankaj Mega Mart Pantry',
    },
    description:
      'Wholesome morning pantry combo featuring strong CTC Assam gold leaf tea (500g tin), unprocessed multiflora raw honey (500g glass jar), and crunchy roasted almonds (250g).',
    highlights: [
      'Strong Assam CTC tea leaves packed in airtight metal tin',
      '100% pure raw forest honey — zero added sugar',
      'Premium whole crunchy almonds sealed for freshness',
      'Value family combo saves ₹350 over individual packs',
    ],
    deliveryDays: '2–3 days',
    inStock: true,
    featuredLabel: 'Value Combo',
  },
  {
    id: 'pmm-home-bedding-08',
    title: 'LoomCraft 300TC Quilted Cotton Bedsheet & Pillow Set',
    brand: 'LoomCraft Home',
    primaryCategory: 'Fashion',
    subCategory: 'Combos',
    categories: ['Fashion', 'Winter Wear'],
    price: 899,
    mrp: 2199,
    discountPercent: 59,
    rating: 4.6,
    reviewCount: 41,
    image: '/src/assets/images/prod_home_bedding_1796967194654.jpg',
    images: ['/src/assets/images/prod_home_bedding_1796967194654.jpg'],
    artwork: 'bedding',
    accentColor: '#5B708B',
    sizes: ['Free Size'],
    colors: [
      {
        id: 'clr-slate',
        name: 'Slate & Ivory',
        hex: '#5B708B',
        inStock: true,
        image: '/src/assets/images/prod_home_bedding_1796967194654.jpg',
        sizeStock: { 'Free Size': 9 },
      },
      {
        id: 'clr-sand',
        name: 'Warm Sand',
        hex: '#A89984',
        inStock: true,
        sizeStock: { 'Free Size': 2 },
      },
    ],
    specifications: {
      fabric: '100% Long-Staple 300 Thread Count Cotton',
      fit: 'King Double Bed + 2 Pillow Covers',
      washCare: 'Machine Wash Warm · Tumble Dry Low',
      brandName: 'LoomCraft Home',
    },
    description:
      'Elevate your bedroom with this 100% pure cotton quilted geometric bedsheet set, complete with two matching envelope-closure pillow covers.',
    highlights: [
      'Pure 300 thread-count breathable long-staple cotton',
      'Includes 1 double bedsheet + 2 matching pillow covers',
      'Colorfast yarn-dyed geometric weave that stays crisp',
      'Machine washable and gentle on skin all year round',
    ],
    deliveryDays: '3–5 days',
    inStock: true,
  },
  {
    id: 'pmm-kids-hoodie-09',
    title: 'LittleStar Brushed Fleece Kids Winter Hoodie & Jogger Set',
    brand: 'LittleStar Kids',
    primaryCategory: 'Kids',
    subCategory: 'Hoodies',
    categories: ['Kids', 'Winter Wear', 'Fashion'],
    price: 699,
    mrp: 1599,
    discountPercent: 56,
    rating: 4.7,
    reviewCount: 34,
    image: '/src/assets/images/cat_kids_wear_1797159130538.jpg',
    images: ['/src/assets/images/cat_kids_wear_1797159130538.jpg'],
    artwork: 'kids-hoodie',
    accentColor: '#2563EB',
    sizes: ['S', 'M', 'L', 'XL', 'XXL'],
    colors: [
      {
        id: 'clr-cobalt',
        name: 'Mustard & Sky Blue',
        hex: '#EAB308',
        image: '/src/assets/images/cat_kids_wear_1797159130538.jpg',
        inStock: true,
        sizeStock: { S: 5, M: 2, L: 6, XL: 4, XXL: 2 },
      },
      {
        id: 'clr-mustard',
        name: 'Cobalt Blue',
        hex: '#2563EB',
        image: '/src/assets/images/cat_kids_wear_1797159130538.jpg',
        inStock: true,
        sizeStock: { S: 4, M: 3, L: 2, XL: 1, XXL: 2 },
      },
    ],
    specifications: {
      fabric: '320 GSM Cotton-Rich Brushed Winter Fleece',
      fit: 'Relaxed Play-Friendly Fit',
      washCare: 'Gentle Machine Wash · Dry in Shade',
      brandName: 'LittleStar Kids',
    },
    description:
      'Cozy two-piece winter tracksuit tailored from super-soft cotton-rich brushed fleece. Keeps active kids warm during chilly mornings and outdoor play.',
    highlights: [
      'Skin-friendly 320 GSM cotton-rich brushed fleece',
      'Ribbed cuffs & waistband for snug warmth',
      'Roomy kangaroo pocket and easy-pull elastic jogger waist',
      'Durable double-stitched seams for everyday play',
    ],
    deliveryDays: '2–4 days',
    inStock: true,
  },
  {
    id: 'pmm-women-cardigan-10',
    title: 'KnitHaven Cable-Knit Wool Blend Winter Cardigan',
    brand: 'KnitHaven',
    primaryCategory: 'Winter Wear',
    subCategory: 'Cardigans',
    categories: ['Winter Wear', 'Women', 'Fashion'],
    price: 1099,
    mrp: 2499,
    discountPercent: 56,
    rating: 4.5,
    reviewCount: 27,
    image: '/src/assets/images/cat_winter_sweater_1797159132398.jpg',
    images: ['/src/assets/images/cat_winter_sweater_1797159132398.jpg'],
    artwork: 'cardigan',
    accentColor: '#8B4557',
    sizes: ['S', 'M', 'L', 'XL', 'XXL'],
    colors: [
      {
        id: 'clr-mulberry',
        name: 'Mulberry Wine',
        hex: '#8B4557',
        image: '/src/assets/images/cat_winter_sweater_1797159132398.jpg',
        inStock: true,
        sizeStock: { S: 3, M: 2, L: 5, XL: 4, XXL: 2 },
      },
      {
        id: 'clr-oat',
        name: 'Oatmeal Cream',
        hex: '#D6C7B2',
        image: '/src/assets/images/cat_winter_sweater_1797159132398.jpg',
        inStock: true,
        sizeStock: { S: 4, M: 4, L: 2, XL: 1, XXL: 2 },
      },
    ],
    specifications: {
      fabric: 'Soft Merino-Acrylic Cable Knit Wool Blend',
      fit: 'Regular Layering Fit',
      washCare: 'Hand Wash Cold · Dry Flat',
      brandName: 'KnitHaven',
    },
    description:
      'Timeless front-button cable-knit cardigan crafted with a soft merino-acrylic blend for itch-free warmth and effortless layering over kurtis or tops.',
    highlights: [
      'Fine cable-knit texture with tortoiseshell buttons',
      'Soft wool-acrylic blend that resists pilling',
      'Two deep front patch pockets for hand warmth',
      'Flattering regular fit suitable for office or casual wear',
    ],
    deliveryDays: '3–4 days',
    inStock: true,
    isHotDeal: true,
    pairedProductIds: ['pmm-women-kurti-02', 'pmm-winter-blanket-08'],
  },
];

// Enrich default catalog with initial Bestseller / Hot Deal tags, pairings & recency order
const DEFAULT_PAIRINGS: Record<string, string[]> = {
  'pmm-winter-puffer-01': ['pmm-men-shirt-06', 'pmm-men-loafers-03'],
  'pmm-women-kurti-02': ['pmm-women-cardigan-10', 'pmm-winter-blanket-08'],
  'pmm-men-loafers-03': ['pmm-men-shirt-06', 'pmm-winter-puffer-01'],
  'pmm-grocery-basmati-04': ['pmm-grocery-tea-05'],
  'pmm-grocery-tea-05': ['pmm-grocery-basmati-04'],
  'pmm-men-shirt-06': ['pmm-men-loafers-03', 'pmm-winter-puffer-01'],
  'pmm-running-shoes-07': ['pmm-men-shirt-06', 'pmm-winter-puffer-01'],
  'pmm-winter-blanket-08': ['pmm-women-cardigan-10', 'pmm-winter-puffer-01'],
  'pmm-kids-hoodie-09': ['pmm-winter-blanket-08', 'pmm-winter-puffer-01'],
  'pmm-women-cardigan-10': ['pmm-women-kurti-02', 'pmm-winter-blanket-08'],
};

const BASE_CREATED_AT = 1704067200000;
PRODUCTS.forEach((p, idx) => {
  if (p.createdAt === undefined) {
    p.createdAt = BASE_CREATED_AT + (PRODUCTS.length - idx) * 86400000;
  }
  if (p.isBestseller === undefined && p.featuredLabel === 'Bestseller') {
    p.isBestseller = true;
  }
  if (
    p.isHotDeal === undefined &&
    (p.discountPercent >= 50 || p.featuredLabel === 'Hot Deal')
  ) {
    p.isHotDeal = true;
  }
  if (!p.pairedProductIds && DEFAULT_PAIRINGS[p.id]) {
    p.pairedProductIds = DEFAULT_PAIRINGS[p.id];
  }
});

export function formatINR(amount: number): string {
  return `₹${Math.max(0, Math.round(amount)).toLocaleString('en-IN')}`;
}

export function getProductLowestStock(product: Product): number | null {
  if (!product.inStock) return 0;
  let minFound: number | null = null;
  for (const color of product.colors) {
    if (color.inStock === false) continue;
    if (color.sizeStock) {
      for (const qty of Object.values(color.sizeStock)) {
        if (typeof qty === 'number' && qty > 0) {
          minFound = minFound === null ? qty : Math.min(minFound, qty);
        }
      }
    }
  }
  return minFound;
}

export interface EffectiveReplacementPolicy {
  enabled: boolean;
  days: number;
  label: string;
}

export function getEffectiveProductReplacement(
  product: Pick<
    Product,
    'replacementOverride' | 'replacementDaysOverride' | 'replacementBadgeLabel'
  >,
  settings: Pick<
    StoreSettings,
    | 'replacementEnabled'
    | 'replacementDays'
    | 'noReplacementLabel'
    | 'replacementLabelTemplate'
    | 'returnPolicy'
  >
): EffectiveReplacementPolicy {
  const template = settings.replacementLabelTemplate?.trim() || '{days}-Day Easy Replacement';
  const noRepLabel = settings.noReplacementLabel?.trim() || 'No Replacement';
  const globalDays = Math.max(1, Number(settings.replacementDays) || 7);

  if (product.replacementOverride === 'disabled') {
    return {
      enabled: false,
      days: 0,
      label: product.replacementBadgeLabel?.trim() || noRepLabel,
    };
  }

  if (product.replacementOverride === 'enabled') {
    const customDays = Math.max(
      1,
      Number(product.replacementDaysOverride) || globalDays
    );
    return {
      enabled: true,
      days: customDays,
      label:
        product.replacementBadgeLabel?.trim() ||
        template.replace(/\{days\}/gi, String(customDays)),
    };
  }

  // Follow store default
  if (settings.replacementEnabled === false) {
    return {
      enabled: false,
      days: 0,
      label: product.replacementBadgeLabel?.trim() || noRepLabel,
    };
  }

  return {
    enabled: true,
    days: globalDays,
    label:
      product.replacementBadgeLabel?.trim() ||
      template.replace(/\{days\}/gi, String(globalDays)),
  };
}
