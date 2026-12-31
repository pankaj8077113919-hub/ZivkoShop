import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Bot,
  Camera,
  Check,
  CheckCircle2,
  ImagePlus,
  Loader2,
  Palette,
  Plus,
  Sparkles,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import {
  CategoryConfig,
  PhotoAngleLabel,
  Product,
  ProductAnglePhoto,
  ProductColorOption,
  ReplacementOverride,
} from '../types';
import {
  AiVisionDetectedColor,
  AiVisionProductAnalysis,
  analyzeUploadedProductPhotosWithAi,
} from '../utils/aiPhotoVisionClient';
import {
  autoFillProductWithAi,
  CURATED_STUDIO_PHOTOS,
} from '../utils/categoryThumbnails';
import { compressMultipleGalleryFiles, formatKB } from '../utils/imageCompressor';
import {
  COMPLETE_SIZE_CHARTS,
  CompleteSizeChartKey,
  FULL_COLOR_CHART,
  getColorSwatchStyle,
  mapAiPresetToSizeChartKey,
} from '../utils/colorAndSizeCharts';
import { generateHindiProductDescription } from '../utils/storeAiEngine';
import { isSafeAffiliateUrl } from '../utils/storeIsolation';
import { ImageCropperModal } from './ImageCropperModal';

// Unlimited color variants (4-6+) and bulk photos supported per product

const PHOTO_ANGLES: PhotoAngleLabel[] = [
  'Front',
  'Back',
  'Side',
  'Close-up',
  'Zoom',
  'Photo 5',
  'Photo 6',
  'Photo 7',
  'Photo 8',
  'Photo 9',
  'Photo 10',
  'Size Chart',
];

function getDefaultAngleLabel(index: number): PhotoAngleLabel {
  if (index === 0) return 'Front';
  if (index === 1) return 'Back';
  if (index === 2) return 'Side';
  if (index === 3) return 'Close-up';
  return `Photo ${index + 1}`;
}

interface SizePresetGroup {
  id: CompleteSizeChartKey;
  label: string;
  shortHint: string;
  sizes: string[];
}

const SIZE_GROUPS: SizePresetGroup[] = [
  {
    id: 'kids_clothing',
    label: COMPLETE_SIZE_CHARTS.kids_clothing.labelHi,
    shortHint: COMPLETE_SIZE_CHARTS.kids_clothing.shortHint,
    sizes: COMPLETE_SIZE_CHARTS.kids_clothing.sizes,
  },
  {
    id: 'adults_topwear',
    label: COMPLETE_SIZE_CHARTS.adults_topwear.labelHi,
    shortHint: COMPLETE_SIZE_CHARTS.adults_topwear.shortHint,
    sizes: COMPLETE_SIZE_CHARTS.adults_topwear.sizes,
  },
  {
    id: 'adults_bottomwear',
    label: COMPLETE_SIZE_CHARTS.adults_bottomwear.labelHi,
    shortHint: COMPLETE_SIZE_CHARTS.adults_bottomwear.shortHint,
    sizes: COMPLETE_SIZE_CHARTS.adults_bottomwear.sizes,
  },
  {
    id: 'kids_footwear',
    label: COMPLETE_SIZE_CHARTS.kids_footwear.labelHi,
    shortHint: COMPLETE_SIZE_CHARTS.kids_footwear.shortHint,
    sizes: COMPLETE_SIZE_CHARTS.kids_footwear.sizes,
  },
  {
    id: 'adults_footwear',
    label: COMPLETE_SIZE_CHARTS.adults_footwear.labelHi,
    shortHint: COMPLETE_SIZE_CHARTS.adults_footwear.shortHint,
    sizes: COMPLETE_SIZE_CHARTS.adults_footwear.sizes,
  },
  {
    id: 'free',
    label: COMPLETE_SIZE_CHARTS.free.labelHi,
    shortHint: 'Free Size, Single, Double, 500g, 1kg',
    sizes: ['Free Size', 'Single', 'Double', '500g', '1kg'],
  },
];

const QUICK_SWATCH_PRESETS: { name: string; hex: string }[] =
  FULL_COLOR_CHART.map((c) => ({
    name: c.displayName,
    hex: c.hex,
  }));

interface AdminProductEditorProps {
  initialProduct: Product | null;
  allProducts: Product[];
  categories: CategoryConfig[];
  lowStockThreshold: number;
  onCancel: () => void;
  onSave: (product: Product, isNew: boolean) => void;
}

export const AdminProductEditor: React.FC<AdminProductEditorProps> = ({
  initialProduct,
  allProducts,
  categories,
  lowStockThreshold,
  onCancel,
  onSave,
}) => {
  const isNew = !initialProduct;
  const selectableCategories = categories.filter((c) => c.id !== 'All');
  const defaultCat = selectableCategories[0]?.id || 'Fashion';

  const [title, setTitle] = useState(initialProduct?.title || '');
  const [brand, setBrand] = useState(
    initialProduct?.specifications?.brandName ||
      initialProduct?.brand ||
      'ZivkoShop'
  );
  const [primaryCategory, setPrimaryCategory] = useState(
    initialProduct?.primaryCategory || defaultCat
  );
  const [subCategory, setSubCategory] = useState(
    initialProduct?.subCategory || ''
  );
  const [price, setPrice] = useState(
    initialProduct ? String(initialProduct.price) : ''
  );
  const [mrp, setMrp] = useState(
    initialProduct ? String(initialProduct.mrp) : ''
  );
  const [offerTag, setOfferTag] = useState(initialProduct?.featuredLabel || '');
  const [inStock, setInStock] = useState(initialProduct?.inStock ?? true);
  const [isBestseller, setIsBestseller] = useState(
    Boolean(initialProduct?.isBestseller)
  );
  const [isHotDeal, setIsHotDeal] = useState(
    Boolean(initialProduct?.isHotDeal)
  );
  const [pairedProductIds, setPairedProductIds] = useState<string[]>(
    initialProduct?.pairedProductIds || []
  );
  const [replacementOverride, setReplacementOverride] =
    useState<ReplacementOverride>(
      initialProduct?.replacementOverride || 'default'
    );
  const [replacementDaysOverride, setReplacementDaysOverride] = useState(
    initialProduct?.replacementDaysOverride
      ? String(initialProduct.replacementDaysOverride)
      : '7'
  );
  const [replacementBadgeLabel, setReplacementBadgeLabel] = useState(
    initialProduct?.replacementBadgeLabel || ''
  );
  const [videoUrl, setVideoUrl] = useState(initialProduct?.videoUrl || '');
  const [description, setDescription] = useState(
    initialProduct?.description || ''
  );
  const [highlights, setHighlights] = useState<string[]>(
    initialProduct?.highlights?.length
      ? initialProduct.highlights
      : ['Direct store quality checked', 'Safe doorstep delivery']
  );

  // AI & Upload states
  const [aiWriteSuccess, setAiWriteSuccess] = useState(false);
  const [aiAutoFillNote, setAiAutoFillNote] = useState('');
  const [aiVisionLoading, setAiVisionLoading] = useState(false);
  const [aiVisionError, setAiVisionError] = useState('');
  const [detectedAiColors, setDetectedAiColors] = useState<
    AiVisionDetectedColor[]
  >([]);
  const [aiSuggestedPhotos, setAiSuggestedPhotos] = useState<string[]>([]);
  const [uploadingPhotosMsg, setUploadingPhotosMsg] = useState('');
  const [savingWithAi, setSavingWithAi] = useState(false);
  const [formError, setFormError] = useState('');

  // Specifications Table
  const [specFabric, setSpecFabric] = useState(
    initialProduct?.specifications?.fabric || ''
  );
  const [specFit, setSpecFit] = useState(
    initialProduct?.specifications?.fit || ''
  );
  const [specWashCare, setSpecWashCare] = useState(
    initialProduct?.specifications?.washCare || ''
  );
  const [affiliateUrl, setAffiliateUrl] = useState(
    initialProduct?.affiliateUrl || ''
  );
  const [affiliateLabel, setAffiliateLabel] = useState(
    initialProduct?.affiliateLabel || ''
  );

  // Sizes
  const [sizes, setSizes] = useState<string[]>(
    initialProduct?.sizes?.length ? initialProduct.sizes : ['S', 'M', 'L', 'XL']
  );
  const [customSizeInput, setCustomSizeInput] = useState('');

  // Multi-Color Chart (up to 10 Colors) + 3-10 Photos per Color + Per-Size Price/MRP/Stock
  const [colors, setColors] = useState<ProductColorOption[]>(() => {
    if (initialProduct?.colors?.length) {
      return initialProduct.colors.map((c, idx) => ({
        ...c,
        id: c.id || `clr-${idx}-${Date.now()}`,
        inStock: c.inStock ?? true,
        photos:
          c.photos && c.photos.length > 0
            ? c.photos
            : c.image
              ? [{ id: `ph-${idx}`, label: 'Front', url: c.image }]
              : [],
        sizeStock: c.sizeStock || {},
        sizePrice: c.sizePrice || {},
        sizeMrp: c.sizeMrp || {},
      }));
    }
    return [
      {
        id: `clr-init-${Date.now()}`,
        name: 'Default Color',
        hex: '#1E3A5F',
        inStock: true,
        photos: [],
        sizeStock: { S: 5, M: 5, L: 5, XL: 5 },
        sizePrice: {},
        sizeMrp: {},
      },
    ];
  });

  const [activeColorIdx, setActiveColorIdx] = useState(0);
  const [newColorName, setNewColorName] = useState('');
  const [newColorHex, setNewColorHex] = useState('#18181B');
  const [selectedAngleLabel, setSelectedAngleLabel] =
    useState<PhotoAngleLabel>('Front');
  const [photoUrlInput, setPhotoUrlInput] = useState('');
  const [bulkPhotoUrlsInput, setBulkPhotoUrlsInput] = useState('');
  const [cropFile, setCropFile] = useState<File | null>(null);

  const safeColorIdx = Math.min(activeColorIdx, Math.max(0, colors.length - 1));
  const currentColor = colors[safeColorIdx];

  const activeCategoryObj = selectableCategories.find(
    (c) => c.id === primaryCategory
  );

  const numPrice = Math.max(0, Math.round(Number(price) || 0));
  const numMrp = Math.max(numPrice, Math.round(Number(mrp) || numPrice));
  const autoDiscount =
    numMrp > numPrice && numPrice > 0
      ? Math.round(((numMrp - numPrice) / numMrp) * 100)
      : 0;

  const totalUploadedPhotos = colors.reduce(
    (sum, c) => sum + (c.photos?.length || (c.image ? 1 : 0)),
    0
  );
  const currentColorPhotos = currentColor?.photos || [];

  const updateCurrentColor = (
    updater: (prev: ProductColorOption) => ProductColorOption
  ) => {
    setColors((prev) =>
      prev.map((c, idx) => (idx === safeColorIdx ? updater(c) : c))
    );
  };

  const handleAddColor = (nameArg?: string, hexArg?: string) => {
    const cleanName = (nameArg ?? newColorName).trim();
    if (!cleanName) return;
    if (
      colors.some((c) => c.name.toLowerCase() === cleanName.toLowerCase())
    ) {
      const existingIdx = colors.findIndex(
        (c) => c.name.toLowerCase() === cleanName.toLowerCase()
      );
      if (existingIdx >= 0) setActiveColorIdx(existingIdx);
      return;
    }
    const hex = hexArg ?? newColorHex;
    const initialStock: Record<string, number> = {};
    sizes.forEach((sz) => {
      initialStock[sz] = 5;
    });
    const added: ProductColorOption = {
      id: `clr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      hex,
      inStock: true,
      photos: [],
      sizeStock: initialStock,
      sizePrice: {},
      sizeMrp: {},
    };
    setColors((prev) => [...prev, added]);
    setActiveColorIdx(colors.length);
    setNewColorName('');
  };

  const handleRemoveColor = (idx: number) => {
    if (colors.length <= 1) return;
    setColors((prev) => prev.filter((_, i) => i !== idx));
    setActiveColorIdx(0);
  };

  const handleAddPhotoToCurrentColor = (
    url: string,
    customLabel?: PhotoAngleLabel
  ) => {
    const clean = url.trim();
    if (!clean || !currentColor) return;
    const existingPhotos = currentColor.photos || [];

    const newPhoto: ProductAnglePhoto = {
      id: `ph-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      label: customLabel || getDefaultAngleLabel(existingPhotos.length),
      url: clean,
    };
    updateCurrentColor((prev) => {
      const nextPhotos = [...(prev.photos || []), newPhoto];
      return {
        ...prev,
        image: nextPhotos[0]?.url || prev.image,
        photos: nextPhotos,
      };
    });
    setPhotoUrlInput('');
  };

  const handleAddBulkPhotoUrls = () => {
    if (!currentColor) return;
    const urls = bulkPhotoUrlsInput
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) =>
        /^https?:\/\//i.test(line) ||
        line.startsWith('/') ||
        /^data:image\//i.test(line)
      );
    if (urls.length === 0) {
      setUploadingPhotosMsg(
        'कृपया हर लाइन में 1 सही फ़ोटो लिंक (https://..., /..., या image URL) पेस्ट करें।'
      );
      window.setTimeout(() => setUploadingPhotosMsg(''), 3500);
      return;
    }
    updateCurrentColor((prev) => {
      const base = prev.photos || [];
      const appended: ProductAnglePhoto[] = urls.map((url, i) => ({
        id: `ph-url-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`,
        label: getDefaultAngleLabel(base.length + i),
        url,
      }));
      const nextPhotos = [...base, ...appended];
      return {
        ...prev,
        image: nextPhotos[0]?.url || prev.image,
        photos: nextPhotos,
      };
    });
    setBulkPhotoUrlsInput('');
    setFormError('');
    setUploadingPhotosMsg(`✅ ${urls.length} फ़ोटो लिंक एक साथ जुड़ गए!`);
    window.setTimeout(() => setUploadingPhotosMsg(''), 4000);
  };

  // Multi-Photo Gallery Uploader (appends ALL selected files in one pass)
  const handleMultiPhotoUpload = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !currentColor) return;

    const selectedFiles = Array.from(fileList).filter((f) =>
      !f.type || f.type.startsWith('image/')
    );

    if (selectedFiles.length === 0) return;

    // Adapt per-photo compression cap smoothly based on total colors/photos so saves stay fast
    const totalProjectedPhotos = totalUploadedPhotos + selectedFiles.length;
    const maxBytesPerPhoto =
      totalProjectedPhotos > 14
        ? 44 * 1024
        : totalProjectedPhotos > 8
          ? 56 * 1024
          : 72 * 1024;

    setUploadingPhotosMsg(
      `📸 ${selectedFiles.length} फ़ोटो कंप्रेस हो रही हैं (0/${selectedFiles.length})...`
    );

    try {
      const compressedList = await compressMultipleGalleryFiles(selectedFiles, {
        maxBytesPerPhoto,
        maxDimension: totalProjectedPhotos > 14 ? 960 : 1200,
        quality: 0.78,
        onProgress: (done, total) => {
          setUploadingPhotosMsg(
            `📸 फ़ोटो तैयार हो रही हैं (${done}/${total})...`
          );
        },
      });
      if (compressedList.length === 0) {
        setUploadingPhotosMsg(
          '⚠️ कुछ फ़ोटो पढ़ी नहीं जा सकीं। कृपया JPG/PNG/WebP फ़ोटो चुनें।'
        );
        window.setTimeout(() => setUploadingPhotosMsg(''), 4000);
        return;
      }

      const totalBytes = compressedList.reduce((acc, item) => acc + item.bytes, 0);

      updateCurrentColor((prev) => {
        const base = prev.photos || [];
        const appended: ProductAnglePhoto[] = compressedList.map((item, i) => ({
          id: `ph-gal-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`,
          label: getDefaultAngleLabel(base.length + i),
          url: item.dataUrl,
        }));
        const nextPhotos = [...base, ...appended];
        return {
          ...prev,
          image: nextPhotos[0]?.url || prev.image,
          photos: nextPhotos,
        };
      });

      setFormError('');
      setAiVisionError('');
      setUploadingPhotosMsg(
        `✅ ${compressedList.length} फ़ोटो जुड़ गईं (${formatKB(totalBytes)} कुल) — अब "फ़ोटो देखकर सब भरें" दबाएँ!`
      );
      window.setTimeout(() => setUploadingPhotosMsg(''), 5500);
    } catch {
      setUploadingPhotosMsg(
        '⚠️ कुछ फ़ोटो पढ़ी नहीं जा सकीं। कृपया JPG/PNG/WebP फ़ोटो चुनें।'
      );
      window.setTimeout(() => setUploadingPhotosMsg(''), 4000);
    }
  };

  const handleRemovePhotoFromCurrentColor = (photoId: string) => {
    updateCurrentColor((prev) => {
      const nextPhotos = (prev.photos || []).filter((p) => p.id !== photoId);
      return {
        ...prev,
        image: nextPhotos[0]?.url,
        photos: nextPhotos,
      };
    });
  };

  const handleMovePhoto = (photoIdx: number, direction: -1 | 1) => {
    updateCurrentColor((prev) => {
      const list = [...(prev.photos || [])];
      const targetIdx = photoIdx + direction;
      if (targetIdx < 0 || targetIdx >= list.length) return prev;
      const [moved] = list.splice(photoIdx, 1);
      list.splice(targetIdx, 0, moved);
      return {
        ...prev,
        image: list[0]?.url,
        photos: list,
      };
    });
  };

  const handleSetCoverPhoto = (photoIdx: number) => {
    if (photoIdx <= 0) return;
    updateCurrentColor((prev) => {
      const list = [...(prev.photos || [])];
      if (photoIdx >= list.length) return prev;
      const [moved] = list.splice(photoIdx, 1);
      list.unshift(moved);
      return {
        ...prev,
        image: list[0]?.url,
        photos: list,
      };
    });
  };

  const handleChangePhotoLabel = (
    photoId: string,
    nextLabel: PhotoAngleLabel
  ) => {
    updateCurrentColor((prev) => ({
      ...prev,
      photos: (prev.photos || []).map((p) =>
        p.id === photoId ? { ...p, label: nextLabel } : p
      ),
    }));
  };

  const toggleSize = (sz: string) => {
    setSizes((prev) =>
      prev.includes(sz) ? prev.filter((s) => s !== sz) : [...prev, sz]
    );
  };

  const handleApplySizeGroup = (groupSizes: string[]) => {
    setSizes(groupSizes);
    setColors((prev) =>
      prev.map((c) => {
        const nextStock = { ...(c.sizeStock || {}) };
        groupSizes.forEach((sz) => {
          if (typeof nextStock[sz] !== 'number') nextStock[sz] = 5;
        });
        return { ...c, sizeStock: nextStock };
      })
    );
  };

  const handleAddCustomSize = () => {
    const clean = customSizeInput.trim();
    if (!clean || sizes.includes(clean)) return;
    setSizes((prev) => [...prev, clean]);
    setCustomSizeInput('');
  };

  const handleSetSizeStock = (sz: string, val: number) => {
    const clean = Math.max(0, Math.round(val));
    updateCurrentColor((prev) => ({
      ...prev,
      sizeStock: {
        ...(prev.sizeStock || {}),
        [sz]: clean,
      },
    }));
  };

  const handleSetSizePrice = (sz: string, rawVal: string) => {
    const num = Math.round(Number(rawVal));
    updateCurrentColor((prev) => {
      const next = { ...(prev.sizePrice || {}) };
      if (!rawVal.trim() || !Number.isFinite(num) || num <= 0) {
        delete next[sz];
      } else {
        next[sz] = num;
      }
      return { ...prev, sizePrice: next };
    });
  };

  const handleSetSizeMrp = (sz: string, rawVal: string) => {
    const num = Math.round(Number(rawVal));
    updateCurrentColor((prev) => {
      const next = { ...(prev.sizeMrp || {}) };
      if (!rawVal.trim() || !Number.isFinite(num) || num <= 0) {
        delete next[sz];
      } else {
        next[sz] = num;
      }
      return { ...prev, sizeMrp: next };
    });
  };

  const handleApplyBasePriceToAllSizes = () => {
    if (numPrice <= 0) return;
    updateCurrentColor((prev) => {
      const nextPrices: Record<string, number> = {};
      const nextMrps: Record<string, number> = {};
      sizes.forEach((sz) => {
        nextPrices[sz] = numPrice;
        if (numMrp > numPrice) nextMrps[sz] = numMrp;
      });
      return {
        ...prev,
        price: numPrice,
        mrp: numMrp > numPrice ? numMrp : prev.mrp,
        sizePrice: nextPrices,
        sizeMrp: nextMrps,
      };
    });
  };

  const applyAiPhotoToCurrentColor = (
    imageUrl: string,
    colorName?: string,
    colorHex?: string,
    nextSizes?: string[]
  ) => {
    const autoPhoto: ProductAnglePhoto = {
      id: `ph-ai-${Date.now()}`,
      label: 'Front',
      url: imageUrl,
    };
    setColors((prev) => {
      const targetSizes = nextSizes && nextSizes.length > 0 ? nextSizes : sizes;
      const nextStock = Object.fromEntries(targetSizes.map((sz) => [sz, 10]));
      if (prev.length === 0) {
        return [
          {
            id: `clr-ai-${Date.now()}`,
            name: colorName || 'Classic Shade',
            hex: colorHex || '#3E2723',
            inStock: true,
            image: imageUrl,
            photos: [autoPhoto],
            sizeStock: nextStock,
            sizePrice: {},
            sizeMrp: {},
          },
        ];
      }
      return prev.map((c, idx) => {
        if (idx !== safeColorIdx) return c;
        const customPhotos = (c.photos || []).filter(
          (p) => !p.id.startsWith('ph-ai-')
        );
        const nextPhotos =
          customPhotos.length > 0 ? [autoPhoto, ...customPhotos] : [autoPhoto];
        return {
          ...c,
          name:
            colorName &&
            (c.name === 'Default Color' || c.name === 'Walnut Brown')
              ? colorName
              : c.name,
          hex:
            colorHex && (c.hex === '#1E3A5F' || c.hex === '#5D4037')
              ? colorHex
              : c.hex,
          image: imageUrl,
          photos: nextPhotos,
          sizeStock: nextSizes ? nextStock : c.sizeStock,
        };
      });
    });
  };

  // Apply Gemini Vision AI Analysis result cleanly into form fields
  const applyVisionAnalysisToForm = (
    vision: AiVisionProductAnalysis
  ): {
    title: string;
    brand: string;
    category: string;
    subCategory: string;
    price: number;
    mrp: number;
    description: string;
    highlights: string[];
    sizes: string[];
    fabric: string;
    fit: string;
    washCare: string;
    offerTag: string;
  } => {
    const matchedCat =
      selectableCategories.find(
        (c) =>
          c.id.toLowerCase() === vision.primaryCategory.toLowerCase() ||
          c.label.toLowerCase() === vision.primaryCategory.toLowerCase()
      )?.id ||
      selectableCategories[0]?.id ||
      'Fashion';

    const mappedChartKey = mapAiPresetToSizeChartKey(
      vision.sizePreset,
      Array.isArray(vision.sizes) ? vision.sizes : [],
      matchedCat,
      vision.title
    );
    const presetObj = SIZE_GROUPS.find((g) => g.id === mappedChartKey);
    const resolvedSizes =
      Array.isArray(vision.sizes) && vision.sizes.length > 0
        ? vision.sizes
        : presetObj?.sizes || COMPLETE_SIZE_CHARTS.adults_topwear.sizes;

    const resolvedPrice =
      numPrice > 0
        ? numPrice
        : Math.max(99, Math.round(vision.sellingPrice || 499));
    const resolvedMrp = Math.max(
      resolvedPrice + 50,
      Math.round(vision.mrp || resolvedPrice * 1.65)
    );
    const combinedDescription = [
      vision.descriptionHindi?.trim(),
      vision.descriptionEnglish?.trim(),
    ]
      .filter(Boolean)
      .join('\n\n');

    const resolvedBrand =
      vision.brand?.trim() || brand.trim() || 'ZivkoShop';
    const resolvedOfferTag = vision.offerTag?.trim() || 'Festive Offer';

    setTitle(vision.title.trim());
    setBrand(resolvedBrand);
    setPrimaryCategory(matchedCat);
    if (vision.subCategory?.trim()) setSubCategory(vision.subCategory.trim());
    setPrice(String(resolvedPrice));
    setMrp(String(resolvedMrp));
    setOfferTag(resolvedOfferTag);
    if (/hot|festive|deal/i.test(resolvedOfferTag)) setIsHotDeal(true);
    if (/best/i.test(resolvedOfferTag)) setIsBestseller(true);
    setDescription(combinedDescription);
    if (Array.isArray(vision.highlights) && vision.highlights.length > 0) {
      setHighlights(vision.highlights.slice(0, 5));
    }
    setSpecFabric(vision.fabric || '');
    setSpecFit(vision.fit || '');
    setSpecWashCare(vision.washCare || '');
    setSizes(resolvedSizes);

    // Update current color name/hex if still generic, and surface extra detected colors as 1-tap chips
    const detected = Array.isArray(vision.detectedColors)
      ? vision.detectedColors.filter((c) => c?.name && c?.hex)
      : [];
    setDetectedAiColors(detected);

    if (detected.length > 0) {
      const primaryColor = detected[0];
      setColors((prev) =>
        prev.map((c, idx) => {
          const nextStock = { ...(c.sizeStock || {}) };
          resolvedSizes.forEach((sz) => {
            if (typeof nextStock[sz] !== 'number') nextStock[sz] = 8;
          });
          if (
            idx === safeColorIdx &&
            (c.name === 'Default Color' || c.name === 'Walnut Brown')
          ) {
            return {
              ...c,
              name: primaryColor.name,
              hex: /^#[0-9A-Fa-f]{6}$/.test(primaryColor.hex)
                ? primaryColor.hex
                : c.hex,
              sizeStock: nextStock,
            };
          }
          return { ...c, sizeStock: nextStock };
        })
      );
    }

    const discPct = Math.round(
      ((resolvedMrp - resolvedPrice) / resolvedMrp) * 100
    );
    setAiAutoFillNote(
      `🤖 ऑटो-सिस्टम ने फ़ोटो देखकर पूरा प्रोडक्ट सेट कर दिया: "${vision.title}" · ${matchedCat} · ₹${resolvedPrice} (MRP ₹${resolvedMrp}, ${discPct}% OFF) · ${resolvedSizes.length} साइज़!`
    );

    return {
      title: vision.title.trim(),
      brand: resolvedBrand,
      category: matchedCat,
      subCategory: vision.subCategory?.trim() || '',
      price: resolvedPrice,
      mrp: resolvedMrp,
      description: combinedDescription,
      highlights: vision.highlights || highlights,
      sizes: resolvedSizes,
      fabric: vision.fabric || '',
      fit: vision.fit || '',
      washCare: vision.washCare || '',
      offerTag: resolvedOfferTag,
    };
  };

  // Collect all uploaded photo URLs (active color first, then other colors)
  const collectGalleryPhotoUrls = (): string[] => {
    const urls: string[] = [];
    const seen = new Set<string>();
    const add = (u?: string) => {
      if (!u || seen.has(u)) return;
      seen.add(u);
      urls.push(u);
    };
    (currentColor?.photos || []).forEach((p) => add(p.url));
    if (currentColor?.image) add(currentColor.image);
    colors.forEach((c) => {
      (c.photos || []).forEach((p) => add(p.url));
      if (c.image) add(c.image);
    });
    return urls;
  };

  // 1-Tap Gemini Multimodal Vision Auto-Fill from Uploaded Photos
  const handleAiVisionAutoFill = async () => {
    const galleryUrls = collectGalleryPhotoUrls();
    if (galleryUrls.length === 0) {
      setAiVisionError(
        'पहले ऊपर गैलरी से कम से कम 1 फ़ोटो अपलोड करें (या नीचे नाम लिखकर "स्टूडियो फ़ोटो से भरें" दबाएँ)।'
      );
      return;
    }

    setAiVisionLoading(true);
    setAiVisionError('');
    setFormError('');
    try {
      const vision = await analyzeUploadedProductPhotosWithAi({
        photoUrls: galleryUrls,
        availableCategories: selectableCategories.map((c) => c.id),
        hintTitle: title.trim() || undefined,
        hintPrice: numPrice > 0 ? numPrice : undefined,
      });
      applyVisionAnalysisToForm(vision);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'फ़ोटो विश्लेषण में समस्या आई। कृपया दोबारा प्रयास करें।';
      setAiVisionError(msg);
    } finally {
      setAiVisionLoading(false);
    }
  };

  // Secondary Helper: Name-based quick studio photo & details auto-fill (when no phone photo is uploaded)
  const handleAiNameStudioFill = () => {
    const draftTitle = title.trim() || 'ZivkoShop Trending Product';
    if (!title.trim()) {
      setTitle(draftTitle);
    }
    const aiData = autoFillProductWithAi({
      title: draftTitle,
      price: numPrice > 0 ? numPrice : undefined,
      currentCategory: primaryCategory,
      availableCategories: selectableCategories,
      brand,
    });

    setPrimaryCategory(aiData.primaryCategory);
    if (aiData.subCategory) setSubCategory(aiData.subCategory);
    if (numPrice <= 0) {
      setPrice(String(aiData.price));
    }
    setMrp(String(aiData.mrp));
    setDescription(aiData.description);
    setHighlights(aiData.highlights);
    setSpecFabric(aiData.fabric);
    setSpecFit(aiData.fit);
    setSpecWashCare(aiData.washCare);
    setSizes(aiData.sizes);
    setAiSuggestedPhotos(aiData.alternativeImages);

    applyAiPhotoToCurrentColor(
      aiData.image,
      aiData.colorName,
      aiData.colorHex,
      aiData.sizes
    );

    setAiVisionError('');
    setAiAutoFillNote(aiData.summaryHindi);
    window.setTimeout(() => setAiAutoFillNote(''), 6000);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    const galleryUrls = collectGalleryPhotoUrls();
    let finalTitle = title.trim();
    let finalBrand = brand.trim() || 'ZivkoShop';
    let finalCategory = primaryCategory;
    let finalSubCategory = subCategory.trim();
    let finalPrice = numPrice;
    let finalMrp = numMrp;
    let finalDesc = description.trim();
    let finalHighlights = highlights;
    let finalSizes = sizes;
    let finalFabric = specFabric.trim();
    let finalFit = specFit.trim();
    let finalWashCare = specWashCare.trim();
    let finalOfferTag = offerTag.trim();
    let workingColors = colors;

    // Auto-run Gemini Vision if the owner uploaded photos and tapped Save without filling title or price!
    if (galleryUrls.length > 0 && (!finalTitle || finalPrice <= 0)) {
      setSavingWithAi(true);
      setAiVisionError('');
      try {
        const vision = await analyzeUploadedProductPhotosWithAi({
          photoUrls: galleryUrls,
          availableCategories: selectableCategories.map((c) => c.id),
          hintTitle: finalTitle || undefined,
          hintPrice: finalPrice > 0 ? finalPrice : undefined,
        });
        const applied = applyVisionAnalysisToForm(vision);
        finalTitle = finalTitle || applied.title;
        finalBrand = applied.brand;
        finalCategory = applied.category;
        finalSubCategory = finalSubCategory || applied.subCategory;
        finalPrice = finalPrice > 0 ? finalPrice : applied.price;
        finalMrp = finalMrp > finalPrice ? finalMrp : applied.mrp;
        finalDesc = finalDesc || applied.description;
        finalHighlights = applied.highlights;
        finalSizes = applied.sizes;
        finalFabric = finalFabric || applied.fabric;
        finalFit = finalFit || applied.fit;
        finalWashCare = finalWashCare || applied.washCare;
        finalOfferTag = finalOfferTag || applied.offerTag;
        if (vision.detectedColors?.[0]) {
          workingColors = workingColors.map((c, idx) =>
            idx === 0 && (c.name === 'Default Color' || c.name === 'Walnut Brown')
              ? {
                  ...c,
                  name: vision.detectedColors[0].name,
                  hex: /^#[0-9A-Fa-f]{6}$/.test(vision.detectedColors[0].hex)
                    ? vision.detectedColors[0].hex
                    : c.hex,
                }
              : c
          );
        }
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'सेव करते समय ऑटो-फ़िल पूरा नहीं हो सका।';
        setAiVisionError(msg);
        setFormError(
          'ऑटो-फ़िल नहीं हो पाया — कृपया प्रोडक्ट का नाम और कीमत (₹) लिखकर सेव करें।'
        );
        setSavingWithAi(false);
        return;
      } finally {
        setSavingWithAi(false);
      }
    }

    if (!finalTitle || finalPrice <= 0) {
      setFormError(
        'कृपया कम से कम प्रोडक्ट का नाम और कीमत (₹) भरें — या ऊपर फ़ोटो अपलोड करके Save दबाएँ।'
      );
      return;
    }

    // Fallback metadata for blank photo / blank description when saving manually
    const hasAnyUserPhoto =
      workingColors.some((c) => Boolean(c.photos?.[0]?.url || c.image)) ||
      Boolean(initialProduct?.image);
    const aiFallback = autoFillProductWithAi({
      title: finalTitle,
      price: finalPrice,
      currentCategory: finalCategory,
      availableCategories: selectableCategories,
      brand: finalBrand,
    });

    const effectiveCategory = finalCategory || aiFallback.primaryCategory;
    const effectiveMrp = finalMrp > finalPrice ? finalMrp : aiFallback.mrp;
    const effectiveDiscount =
      effectiveMrp > finalPrice
        ? Math.round(((effectiveMrp - finalPrice) / effectiveMrp) * 100)
        : 0;
    const effectiveSizes = finalSizes.length > 0 ? finalSizes : aiFallback.sizes;

    const normalizedColors = workingColors.map((c, idx) => {
      const existingCover = c.photos?.[0]?.url || c.image;
      const cover =
        existingCover ||
        (!hasAnyUserPhoto && idx === 0 ? aiFallback.image : undefined);
      const nextPhotos: ProductAnglePhoto[] =
        c.photos && c.photos.length > 0
          ? c.photos
          : cover
            ? [{ id: `ph-auto-${Date.now()}-${idx}`, label: 'Front', url: cover }]
            : [];
      const cleanedSizeStock: Record<string, number> = {};
      const cleanedSizePrice: Record<string, number> = {};
      const cleanedSizeMrp: Record<string, number> = {};

      effectiveSizes.forEach((sz) => {
        const v = c.sizeStock?.[sz];
        cleanedSizeStock[sz] = typeof v === 'number' ? Math.max(0, v) : 5;

        const sp = c.sizePrice?.[sz];
        if (typeof sp === 'number' && sp > 0) {
          cleanedSizePrice[sz] = Math.round(sp);
        }

        const sm = c.sizeMrp?.[sz];
        if (typeof sm === 'number' && sm > 0) {
          cleanedSizeMrp[sz] = Math.round(sm);
        }
      });

      return {
        ...c,
        name: c.name.trim() || `Color ${idx + 1}`,
        image: cover,
        photos: nextPhotos,
        inStock: c.inStock ?? true,
        sizeStock: cleanedSizeStock,
        sizePrice:
          Object.keys(cleanedSizePrice).length > 0
            ? cleanedSizePrice
            : undefined,
        sizeMrp:
          Object.keys(cleanedSizeMrp).length > 0 ? cleanedSizeMrp : undefined,
        price:
          typeof c.price === 'number' && c.price > 0
            ? Math.round(c.price)
            : undefined,
        mrp:
          typeof c.mrp === 'number' && c.mrp > 0
            ? Math.round(c.mrp)
            : undefined,
      };
    });

    const primaryImage =
      normalizedColors[0]?.image ||
      initialProduct?.image ||
      normalizedColors.find((c) => c.image)?.image ||
      aiFallback.image;

    const allGalleryUrls = Array.from(
      new Set([
        primaryImage,
        ...normalizedColors.flatMap((c) => (c.photos || []).map((p) => p.url)),
      ])
    ).filter(Boolean) as string[];

    const savedProduct: Product = {
      id: initialProduct?.id || `pmm-prod-${Date.now()}`,
      title: finalTitle,
      brand: finalBrand,
      primaryCategory: effectiveCategory,
      subCategory: finalSubCategory || aiFallback.subCategory || undefined,
      categories: Array.from(
        new Set([effectiveCategory, ...(initialProduct?.categories || [])])
      ),
      price: finalPrice,
      mrp: effectiveMrp,
      discountPercent: effectiveDiscount,
      rating: initialProduct?.rating ?? 0,
      reviewCount: initialProduct?.reviewCount ?? 0,
      image: primaryImage,
      images: allGalleryUrls,
      videoUrl: videoUrl.trim() || undefined,
      artwork: initialProduct?.artwork || aiFallback.artwork,
      accentColor: normalizedColors[0]?.hex || aiFallback.colorHex,
      sizes: effectiveSizes,
      colors: normalizedColors,
      specifications: {
        brandName: finalBrand,
        fabric: finalFabric || aiFallback.fabric,
        fit: finalFit || aiFallback.fit,
        washCare: finalWashCare || aiFallback.washCare,
      },
      description: finalDesc || aiFallback.description,
      highlights:
        finalHighlights.length > 0 ? finalHighlights : aiFallback.highlights,
      deliveryDays: initialProduct?.deliveryDays || '3–4 days',
      inStock,
      featuredLabel:
        finalOfferTag ||
        (isBestseller ? 'Bestseller' : isHotDeal ? 'Hot Deal' : undefined),
      isBestseller,
      isHotDeal,
      pairedProductIds,
      replacementOverride,
      replacementDaysOverride:
        replacementOverride === 'enabled'
          ? Math.max(1, Math.round(Number(replacementDaysOverride) || 7))
          : undefined,
      replacementBadgeLabel: replacementBadgeLabel.trim() || undefined,
      affiliateUrl: isSafeAffiliateUrl(affiliateUrl)
        ? affiliateUrl.trim()
        : undefined,
      affiliateLabel: affiliateLabel.trim() || undefined,
      createdAt: initialProduct?.createdAt ?? Date.now(),
    };

    onSave(savedProduct, isNew);
  };

  return (
    <div className="fixed inset-0 z-[60] bg-[#FFFDF9] flex flex-col overflow-hidden w-full max-w-full">
      <form
        onSubmit={handleSubmit}
        className="bg-[#FFFDF9] w-full max-w-4xl mx-auto h-full flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 sm:px-6 h-14 bg-gradient-to-r from-[#F43397] to-[#FB641B] text-white flex items-center justify-between shrink-0">
          <div className="min-w-0">
            <h3 className="font-display font-bold text-sm sm:text-base truncate">
              {isNew ? 'नया प्रोडक्ट जोड़ें (Add Product)' : `Edit — ${initialProduct.title}`}
            </h3>
            <p className="text-[10px] text-white/90 truncate">
              3–10 फ़ोटो · 10 रंग तक · साइज़-वाइज़ कीमत · ऑटो-फ़िल
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close editor"
            className="min-w-[44px] min-h-[44px] w-11 h-11 rounded-lg hover:bg-white/15 active:bg-white/25 flex items-center justify-center cursor-pointer touch-manipulation shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Form */}
        <div className="flex-1 overflow-y-auto p-3.5 sm:p-6 space-y-5">
          {formError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-bold flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span>{formError}</span>
            </div>
          )}

          {/* SECTION 1: MULTI-COLOR CHART (UP TO 10 COLORS) + 3-10 PHOTOS PER COLOR + AI VISION AUTO-FILL */}
          <div className="p-4 rounded-2xl bg-gradient-to-br from-[#FFF5F9] via-[#FFFDF9] to-[#FFF7ED] border-2 border-pink-200 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="font-display font-extrabold text-sm sm:text-base text-[#231713] inline-flex items-center gap-1.5">
                  <Palette className="w-4 h-4 text-[#F43397]" />
                  <span>
                    1. 🎨 कलर चार्ट ({colors.length} रंग) व 📸 बल्क फ़ोटो गैलरी
                  </span>
                </h4>
                <p className="text-[11px] text-gray-600 mt-0.5">
                  जितने चाहें उतने रंग जोड़ें (4–6+) और हर रंग में एक साथ फ़ोटो गैलरी से चुनें या URL पेस्ट करें!
                </p>
              </div>
              <span
                className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold inline-flex items-center gap-1 ${
                  currentColorPhotos.length >= 3
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {currentColorPhotos.length >= 3 ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>
                      3+ फ़ोटो लगी हैं ✅ ({currentColorPhotos.length} photos)
                    </span>
                  </>
                ) : (
                  <span>
                    कम से कम 3 फ़ोटो लगाएँ ({currentColorPhotos.length} photos)
                  </span>
                )}
              </span>
            </div>

            {/* Color Chart Tabs (Up to 10 Colors) */}
            <div className="space-y-2">
              <p className="text-xs font-bold text-[#5D4037]">
                रंग चुनें (हर रंग की अपनी 3–10 फ़ोटो व कीमत सेट करें):
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {colors.map((c, idx) => {
                  const pCount = (c.photos || []).length;
                  const active = idx === safeColorIdx;
                  return (
                    <div
                      key={c.id || c.name}
                      className={`inline-flex items-center rounded-xl border-2 overflow-hidden transition-all ${
                        active
                          ? 'border-[#F43397] bg-[#F43397] text-white shadow-xs'
                          : 'border-[#E7DFD6] bg-white text-[#231713]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setActiveColorIdx(idx)}
                        className="min-h-[38px] px-3 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer touch-manipulation"
                      >
                        <span
                          className="w-3.5 h-3.5 rounded-full border border-black/25 shrink-0"
                          style={getColorSwatchStyle(c)}
                        />
                        <span>{c.name}</span>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded-full font-extrabold ${
                            active
                              ? 'bg-white/25 text-white'
                              : pCount >= 3
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-gray-100 text-gray-600'
                          }`}
                        >
                          {pCount}📸
                        </span>
                      </button>
                      {colors.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveColor(idx)}
                          aria-label={`Remove color ${c.name}`}
                          className={`px-2 min-h-[38px] cursor-pointer ${
                            active
                              ? 'hover:bg-black/20 text-white'
                              : 'hover:bg-red-50 hover:text-red-600 text-gray-400'
                          }`}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Add Unlimited Color Variants + Quick Swatch Chart */}
              <div className="p-3 rounded-xl bg-white border border-pink-100 space-y-2">
                  <div className="flex flex-wrap gap-2 items-center">
                    <input
                      type="color"
                      value={newColorHex}
                      onChange={(e) => setNewColorHex(e.target.value)}
                      aria-label="Color swatch"
                      className="w-9 h-9 rounded-lg border border-gray-200 cursor-pointer shrink-0"
                    />
                    <input
                      type="text"
                      value={newColorName}
                      onChange={(e) => setNewColorName(e.target.value)}
                      placeholder="नया रंग जोड़ें (जैसे: Navy Blue, मैरून, काला)"
                      className="flex-1 min-w-[160px] h-9 px-3 rounded-lg bg-gray-50 border border-gray-200 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => handleAddColor()}
                      className="h-9 px-3.5 rounded-lg bg-[#231713] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer touch-manipulation"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>+ Add Color Variant</span>
                    </button>
                  </div>

                  {/* Full 24-Color Chart 1-Tap Swatches */}
                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_SWATCH_PRESETS.filter(
                      (p) =>
                        !colors.some(
                          (c) => c.name.toLowerCase() === p.name.toLowerCase()
                        )
                    ).map((preset) => (
                      <button
                        key={preset.name}
                        type="button"
                        onClick={() => handleAddColor(preset.name, preset.hex)}
                        className="h-7 px-2 rounded-full bg-gray-50 hover:bg-pink-50 border border-gray-200 hover:border-pink-300 text-[11px] font-semibold text-gray-700 inline-flex items-center gap-1 cursor-pointer touch-manipulation"
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full border border-black/15"
                          style={getColorSwatchStyle(preset)}
                        />
                        <span>+ {preset.name}</span>
                      </button>
                    ))}
                  </div>
                </div>

              {/* Extra Colors Detected */}
              {detectedAiColors.length > 1 && (
                <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200">
                  <span className="text-[11px] font-extrabold text-emerald-800">
                    🤖 ऑटो-सिस्टम ने फ़ोटो में ये रंग पहचाने (1 टैप में जोड़ें):
                  </span>
                  {detectedAiColors.map((dc) => (
                    <button
                      key={dc.name}
                      type="button"
                      onClick={() => handleAddColor(dc.name, dc.hex)}
                      className="h-7 px-2.5 rounded-full bg-white border border-emerald-300 text-[11px] font-bold text-emerald-900 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full border border-black/20"
                        style={{ backgroundColor: dc.hex }}
                      />
                      <span>+ {dc.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Active Color Multi-Photo Gallery Uploader (3-10 Photos at Once) */}
            {currentColor && (
              <div className="p-3.5 rounded-xl bg-white border border-pink-100 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-gray-100">
                  <div className="flex items-center gap-2 min-w-0">
                    <input
                      type="color"
                      value={currentColor.hex}
                      onChange={(e) =>
                        updateCurrentColor((prev) => ({
                          ...prev,
                          hex: e.target.value,
                        }))
                      }
                      aria-label="Edit active color swatch"
                      className="w-6 h-6 rounded-md border border-gray-200 cursor-pointer shrink-0"
                    />
                    <input
                      type="text"
                      value={currentColor.name}
                      onChange={(e) =>
                        updateCurrentColor((prev) => ({
                          ...prev,
                          name: e.target.value,
                        }))
                      }
                      aria-label="Active color name"
                      className="h-8 px-2 rounded-lg bg-gray-50 border border-gray-200 text-xs font-extrabold text-[#231713] w-40 sm:w-48"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      updateCurrentColor((prev) => ({
                        ...prev,
                        inStock: prev.inStock === false ? true : false,
                      }))
                    }
                    className={`h-8 px-3 rounded-lg text-xs font-bold cursor-pointer ${
                      currentColor.inStock !== false
                        ? 'bg-emerald-50 text-[#15803D] border border-emerald-200'
                        : 'bg-red-50 text-red-700 border border-red-200'
                    }`}
                  >
                    {currentColor.inStock !== false
                      ? 'Color: In Stock ✓'
                      : 'Color: Out of Stock ✕'}
                  </button>
                </div>

                {/* PRIMARY MULTI-FILE GALLERY BUTTON (3–10 PHOTOS AT ONCE) */}
                <div className="flex flex-wrap gap-2 items-center">
                  <label className="flex-1 min-w-[220px] min-h-[46px] px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#231713] to-[#4E342E] hover:opacity-95 text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-xs cursor-pointer touch-manipulation">
                    <Camera className="w-4 h-4 text-[#FFE500] shrink-0" />
                    <span>
                      📸 &ldquo;{currentColor.name}&rdquo; की 3–10 फ़ोटो गैलरी से चुनें
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        void handleMultiPhotoUpload(e.target.files);
                        e.target.value = '';
                      }}
                    />
                  </label>

                  {/* Single Photo Crop / Bulk Multi-Select Upload */}
                  <label className="min-h-[46px] px-3 py-2 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer touch-manipulation">
                    <ImagePlus className="w-4 h-4 text-[#F43397]" />
                    <span>फ़ोटो क्रॉप / जोड़ें</span>
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        const selected = Array.from(e.target.files || []);
                        if (selected.length > 1) {
                          void handleMultiPhotoUpload(e.target.files);
                        } else if (selected.length === 1) {
                          setCropFile(selected[0]);
                        }
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>

                {/* Fallback: Bulk Paste Photo URLs (1 per line) */}
                <div className="p-2.5 rounded-xl bg-gray-50 border border-gray-200 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="admin-bulk-photo-urls"
                      className="text-[11px] font-bold text-gray-800"
                    >
                      Paste Photo URLs (1 per line)
                    </label>
                    <button
                      type="button"
                      onClick={handleAddBulkPhotoUrls}
                      className="h-8 px-3 rounded-lg bg-[#231713] hover:bg-[#3E2723] text-white text-[11px] font-bold cursor-pointer"
                    >
                      Add All URLs
                    </button>
                  </div>
                  <textarea
                    id="admin-bulk-photo-urls"
                    rows={3}
                    value={bulkPhotoUrlsInput}
                    onChange={(e) => setBulkPhotoUrlsInput(e.target.value)}
                    placeholder={`https://example.com/photo-1.jpg\nhttps://example.com/photo-2.jpg\nhttps://example.com/photo-3.jpg`}
                    className="w-full px-2.5 py-2 rounded-lg bg-white border border-gray-300 text-xs font-mono leading-relaxed resize-y"
                  />
                </div>

                {/* Optional Single Image URL Paste */}
                <div className="flex flex-wrap gap-1.5 items-center">
                  <select
                    value={selectedAngleLabel}
                    onChange={(e) =>
                      setSelectedAngleLabel(e.target.value as PhotoAngleLabel)
                    }
                    className="h-9 px-2 rounded-lg bg-gray-50 border border-gray-200 text-xs font-semibold"
                  >
                    {PHOTO_ANGLES.map((angle) => (
                      <option key={angle} value={angle}>
                        {angle}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={photoUrlInput}
                    onChange={(e) => setPhotoUrlInput(e.target.value)}
                    placeholder="या फ़ोटो लिंक (Image URL) पेस्ट करें"
                    className="flex-1 min-w-[160px] h-9 px-2.5 rounded-lg bg-gray-50 border border-gray-200 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      handleAddPhotoToCurrentColor(
                        photoUrlInput,
                        selectedAngleLabel
                      )
                    }
                    className="h-9 px-3 rounded-lg border border-gray-300 text-gray-800 text-xs font-bold cursor-pointer"
                  >
                    + URL
                  </button>
                </div>

                {uploadingPhotosMsg && (
                  <p className="text-xs font-bold text-pink-700 bg-pink-50 border border-pink-200 rounded-lg px-3 py-2">
                    {uploadingPhotosMsg}
                  </p>
                )}

                {/* Thumbnail Previews with Label Selector, Reorder (Left/Right) & Delete */}
                {currentColorPhotos.length > 0 ? (
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-1">
                    {currentColorPhotos.map((ph, idx) => (
                      <div
                        key={ph.id}
                        className="relative rounded-xl overflow-hidden border border-gray-200 bg-gray-50 flex flex-col"
                      >
                        <div className="relative">
                          <img
                            src={ph.url}
                            alt={ph.label}
                            className="w-full aspect-square object-cover bg-white"
                            loading="lazy"
                            decoding="async"
                          />
                          {idx === 0 && (
                            <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-[#F43397] text-white text-[9px] font-extrabold">
                              MAIN
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              handleRemovePhotoFromCurrentColor(ph.id)
                            }
                            aria-label="Remove photo"
                            className="absolute top-1 right-1 w-6 h-6 rounded-full bg-red-600 text-white flex items-center justify-center shadow cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>

                        <div className="p-1.5 bg-white border-t border-gray-100 space-y-1">
                          <select
                            value={ph.label}
                            onChange={(e) =>
                              handleChangePhotoLabel(
                                ph.id,
                                e.target.value as PhotoAngleLabel
                              )
                            }
                            aria-label="Photo label"
                            className="w-full h-6 px-1 rounded bg-gray-50 border border-gray-200 text-[10px] font-bold text-gray-800"
                          >
                            {!PHOTO_ANGLES.includes(ph.label) && (
                              <option value={ph.label}>{ph.label}</option>
                            )}
                            {PHOTO_ANGLES.map((angle) => (
                              <option key={angle} value={angle}>
                                {angle}
                              </option>
                            ))}
                          </select>
                          <div className="flex items-center justify-between gap-1">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => handleMovePhoto(idx, -1)}
                              aria-label="Move photo left"
                              className="flex-1 h-6 rounded bg-gray-100 disabled:opacity-35 text-gray-700 flex items-center justify-center cursor-pointer"
                            >
                              <ArrowLeft className="w-3 h-3" />
                            </button>
                            {idx === 0 ? (
                              <span className="px-1.5 h-6 rounded bg-emerald-100 text-emerald-800 text-[9px] font-extrabold inline-flex items-center">
                                Cover
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleSetCoverPhoto(idx)}
                                className="px-1.5 h-6 rounded bg-pink-50 hover:bg-pink-100 text-[#D81B60] text-[9px] font-extrabold inline-flex items-center cursor-pointer"
                              >
                                Cover
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={idx === currentColorPhotos.length - 1}
                              onClick={() => handleMovePhoto(idx, 1)}
                              aria-label="Move photo right"
                              className="flex-1 h-6 rounded bg-gray-100 disabled:opacity-35 text-gray-700 flex items-center justify-center cursor-pointer"
                            >
                              <ArrowRight className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-gray-500 bg-gray-50 rounded-lg p-3 border border-dashed border-gray-300 text-center">
                    अभी &ldquo;{currentColor.name}&rdquo; की कोई फ़ोटो नहीं लगी है। ऊपर बटन दबाकर एक साथ 3 से 10 फ़ोटो चुनें (Front, Back, Side, Zoom)।
                  </p>
                )}

                {/* PROMINENT GEMINI VISION AI AUTO-FILL BUTTON RIGHT BELOW PHOTO UPLOADER */}
                <div className="pt-2 border-t border-pink-100 space-y-2">
                  <button
                    type="button"
                    disabled={aiVisionLoading}
                    onClick={() => void handleAiVisionAutoFill()}
                    className="w-full min-h-[50px] px-4 py-3 rounded-xl bg-gradient-to-r from-[#F43397] via-[#E11D48] to-[#FB641B] text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-md active:scale-[0.99] disabled:opacity-70 cursor-pointer touch-manipulation"
                  >
                    {aiVisionLoading ? (
                      <>
                        <Loader2 className="w-5 h-5 animate-spin text-[#FFE500] shrink-0" />
                        <span>
                          स्मार्ट जांच आपकी फ़ोटो देखकर टाइटल, रंग, साइज़, कीमत व विवरण तैयार कर रहा है...
                        </span>
                      </>
                    ) : (
                      <>
                        <Bot className="w-5 h-5 text-[#FFE500] shrink-0" />
                        <span>
                          🤖 फ़ोटो देखकर सब कुछ अपने आप भरें (सब कुछ ऑटो-फ़िल करें)
                        </span>
                      </>
                    )}
                  </button>

                  {aiVisionError && (
                    <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs font-bold text-red-700 flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{aiVisionError}</span>
                    </div>
                  )}

                  {aiAutoFillNote && (
                    <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800">
                      {aiAutoFillNote}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* SECTION 2: BASIC DETAILS, CATEGORY, BASE PRICING & DESCRIPTION */}
          <div className="p-4 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-display font-bold text-sm text-[#231713]">
                2. प्रोडक्ट नाम, कैटेगरी, बेस कीमत व विवरण
              </h4>
              <label className="inline-flex items-center gap-2 text-xs font-bold text-[#3E2723] bg-[#FFFDF9] px-3 py-1.5 rounded-lg border border-[#D6C9BC] cursor-pointer">
                <input
                  type="checkbox"
                  checked={inStock}
                  onChange={(e) => setInStock(e.target.checked)}
                  className="w-4 h-4 accent-[#3E2723]"
                />
                <span>{inStock ? 'Product In Stock' : 'Product Out of Stock'}</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Product Name (फ़ोटो डाली है तो खाली छोड़ें — ऑटो भर देगा)"
                className="sm:col-span-2 h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm"
              />
              <input
                type="text"
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                placeholder="Brand Name"
                className="h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <select
                value={primaryCategory}
                onChange={(e) => {
                  setPrimaryCategory(e.target.value);
                  setSubCategory('');
                }}
                className="h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm font-medium"
              >
                {selectableCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>

              <select
                value={subCategory}
                onChange={(e) => setSubCategory(e.target.value)}
                className="h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm"
              >
                <option value="">Sub-Category (Optional)</option>
                {(activeCategoryObj?.subCategories || []).map((sub) => (
                  <option key={sub} value={sub}>
                    {sub}
                  </option>
                ))}
              </select>

              <input
                type="number"
                min={1}
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="Base Selling Price ₹"
                className="h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm tabular-nums"
              />

              <div className="relative">
                <input
                  type="number"
                  min={1}
                  value={mrp}
                  onChange={(e) => setMrp(e.target.value)}
                  placeholder="Base MRP ₹"
                  className="w-full h-10 px-3 pr-16 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm tabular-nums"
                />
                {autoDiscount > 0 && (
                  <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[11px] font-bold text-[#15803D]">
                    {autoDiscount}% OFF
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                value={offerTag}
                onChange={(e) => setOfferTag(e.target.value)}
                placeholder="Offer Tag (e.g. Festive Offer, Hot Deal, Bestseller)"
                className="h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm"
              />
              <div className="relative">
                <Video className="w-4 h-4 text-[#795548] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="url"
                  value={videoUrl}
                  onChange={(e) => setVideoUrl(e.target.value)}
                  placeholder="Product Video URL (YouTube / MP4 — optional)"
                  className="w-full h-10 pl-9 pr-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm"
                />
              </div>
            </div>

            {/* Secondary Quick Studio Photo & Name Auto-Fill (when owner has no phone photos yet) */}
            <div className="p-2.5 rounded-xl bg-white border border-[#E7DFD6] space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[#5D4037]">
                  फ़ोटो नहीं है? सिर्फ़ नाम लिखकर स्टूडियो फ़ोटो व विवरण भरें:
                </span>
                <button
                  type="button"
                  onClick={handleAiNameStudioFill}
                  className="h-8 px-3 rounded-lg bg-pink-50 border border-pink-200 text-[#F43397] text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer touch-manipulation"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>✨ नाम से स्टूडियो फ़ोटो व विवरण भरें</span>
                </button>
              </div>
              {aiSuggestedPhotos.length > 0 && (
                <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
                  {aiSuggestedPhotos.map((url) => {
                    const label =
                      CURATED_STUDIO_PHOTOS.find((p) => p.url === url)?.label ||
                      'Studio';
                    return (
                      <button
                        key={url}
                        type="button"
                        onClick={() => applyAiPhotoToCurrentColor(url)}
                        className="shrink-0 flex items-center gap-1.5 pr-2 pl-1 py-1 rounded-lg border border-gray-200 bg-gray-50 text-[11px] font-bold cursor-pointer"
                      >
                        <img
                          src={url}
                          alt={label}
                          className="w-7 h-7 rounded object-cover"
                          loading="lazy"
                          decoding="async"
                        />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-bold text-[#5D4037]">
                  Product Description (हिंदी + English)
                </label>
                <button
                  type="button"
                  onClick={() => {
                    const generated = generateHindiProductDescription({
                      title,
                      category: primaryCategory,
                      price: numPrice,
                      mrp: numMrp,
                      fabric: specFabric,
                      brand,
                      sizes,
                    });
                    setDescription(generated.description);
                    setHighlights(generated.highlights);
                    setAiWriteSuccess(true);
                    window.setTimeout(() => setAiWriteSuccess(false), 2600);
                  }}
                  className="min-h-[34px] px-3 py-1 rounded-lg bg-gradient-to-r from-[#F43397] to-[#FB641B] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer touch-manipulation"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#FFE500]" />
                  <span>✨ स्मार्ट हिंदी विवरण लिखें</span>
                </button>
              </div>
              {aiWriteSuccess && (
                <p className="text-[11px] font-bold text-emerald-700">
                  ✓ ऑटो-सिस्टम ने हिंदी उत्पाद विवरण और मुख्य विशेषताएं लिख दी हैं!
                </p>
              )}
              <textarea
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="हिंदी + English विवरण (ऑटो बटन दबाने पर अपने आप भर जाएगा)"
                className="w-full p-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm"
              />
            </div>
          </div>

          {/* SECTION 3: SMART CATEGORY-BASED SIZE CHARTS + PER-SIZE / PER-COLOR PRICING & STOCK */}
          <div className="p-4 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="font-display font-bold text-sm text-[#231713]">
                  3. 📏 स्मार्ट साइज़ चार्ट व हर साइज़/रंग की अलग कीमत (₹), MRP और स्टॉक
                </h4>
                <p className="text-[11px] text-[#795548]">
                  बड़ों के कपड़े, बच्चों के कपड़े, जूते/चप्पल या फ्री साइज़ 1 टैप में चुनें और हर साइज़ का अलग रेट सेट करें (जैसे S: ₹499, XL: ₹549)।
                </p>
              </div>
            </div>

            {/* 1-Tap Category Size Chart Presets */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {SIZE_GROUPS.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => handleApplySizeGroup(g.sizes)}
                  className="p-2.5 rounded-xl bg-[#FFFDF9] border border-[#D6C9BC] hover:border-[#F43397] text-left cursor-pointer touch-manipulation"
                >
                  <p className="text-xs font-extrabold text-[#231713]">
                    {g.label}
                  </p>
                  <p className="text-[10px] text-[#795548] mt-0.5">
                    {g.shortHint}
                  </p>
                </button>
              ))}
            </div>

            {/* Active Sizes Chips + Custom Size Adder */}
            <div className="flex flex-wrap items-center gap-1.5">
              {sizes.map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => toggleSize(sz)}
                  className="h-8 px-2.5 rounded-lg bg-[#3E2723] text-[#FFFDF9] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>{sz}</span>
                  <X className="w-3 h-3 text-[#FACC15]" />
                </button>
              ))}
              <div className="inline-flex items-center gap-1">
                <input
                  type="text"
                  value={customSizeInput}
                  onChange={(e) => setCustomSizeInput(e.target.value)}
                  placeholder="कस्टम साइज़ (जैसे 38 / 2kg)"
                  className="w-36 h-8 px-2 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs"
                />
                <button
                  type="button"
                  onClick={handleAddCustomSize}
                  className="h-8 px-2.5 rounded-lg bg-[#5D4037] text-white text-xs font-bold cursor-pointer"
                >
                  + Add
                </button>
              </div>
            </div>

            {/* Per-Color & Per-Size Price (₹), MRP (₹) & Stock Matrix */}
            {currentColor && (
              <div className="p-3.5 rounded-xl bg-white border border-[#E7DFD6] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-gray-100">
                  <div className="flex items-center gap-2">
                    <span
                      className="w-4 h-4 rounded-full border border-black/20 shrink-0"
                      style={getColorSwatchStyle(currentColor)}
                    />
                    <span className="text-xs sm:text-sm font-extrabold text-[#231713]">
                      {currentColor.name} — साइज़ के अनुसार कीमत (₹), MRP और स्टॉक
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleApplyBasePriceToAllSizes}
                    disabled={numPrice <= 0}
                    className="h-8 px-2.5 rounded-lg bg-pink-50 border border-pink-200 text-[#F43397] disabled:opacity-45 text-[11px] font-extrabold cursor-pointer"
                  >
                    सभी साइज़ पर बेस कीमत (₹{numPrice || 0}) लगाएँ
                  </button>
                </div>

                {/* Color switcher pills right here too so owner can jump between colors quickly while pricing */}
                {colors.length > 1 && (
                  <div className="flex flex-wrap gap-1.5">
                    {colors.map((c, idx) => (
                      <button
                        key={c.id || c.name}
                        type="button"
                        onClick={() => setActiveColorIdx(idx)}
                        className={`h-7 px-2.5 rounded-full text-[11px] font-bold inline-flex items-center gap-1 border cursor-pointer ${
                          idx === safeColorIdx
                            ? 'bg-[#231713] text-white border-[#231713]'
                            : 'bg-gray-50 text-gray-700 border-gray-200'
                        }`}
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full"
                          style={getColorSwatchStyle(c)}
                        />
                        <span>{c.name}</span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {sizes.map((sz) => {
                    const count = currentColor.sizeStock?.[sz] ?? 5;
                    const customPrice = currentColor.sizePrice?.[sz];
                    const customMrp = currentColor.sizeMrp?.[sz];
                    const effPrice = customPrice ?? numPrice;
                    const effMrp = Math.max(effPrice, customMrp ?? numMrp);
                    const effOff =
                      effMrp > effPrice && effMrp > 0
                        ? Math.round(((effMrp - effPrice) / effMrp) * 100)
                        : 0;
                    const isLow = count > 0 && count <= lowStockThreshold;

                    return (
                      <div
                        key={sz}
                        className={`p-2.5 rounded-xl border text-xs space-y-2 ${
                          count === 0
                            ? 'bg-red-50 border-red-200'
                            : isLow
                              ? 'bg-amber-50 border-amber-300'
                              : 'bg-[#FAF7F3] border-[#E7DFD6]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-extrabold text-sm text-[#231713]">
                            {sz}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {effOff > 0 && (
                              <span className="text-[10px] font-extrabold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                                {effOff}% OFF
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                handleSetSizeStock(sz, count === 0 ? 5 : 0)
                              }
                              className="text-[10px] font-bold underline text-[#5D4037] cursor-pointer"
                            >
                              {count === 0 ? 'Restock' : 'Out'}
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-1.5">
                          <label className="space-y-0.5">
                            <span className="block text-[10px] font-bold text-[#795548]">
                              Price ₹
                            </span>
                            <input
                              type="number"
                              min={1}
                              value={customPrice ?? ''}
                              placeholder={String(numPrice || 499)}
                              onChange={(e) =>
                                handleSetSizePrice(sz, e.target.value)
                              }
                              className="w-full h-8 px-1.5 rounded bg-white border border-[#D6C9BC] text-xs font-bold tabular-nums"
                            />
                          </label>
                          <label className="space-y-0.5">
                            <span className="block text-[10px] font-bold text-[#795548]">
                              MRP ₹
                            </span>
                            <input
                              type="number"
                              min={1}
                              value={customMrp ?? ''}
                              placeholder={String(numMrp || 899)}
                              onChange={(e) =>
                                handleSetSizeMrp(sz, e.target.value)
                              }
                              className="w-full h-8 px-1.5 rounded bg-white border border-[#D6C9BC] text-xs font-semibold tabular-nums"
                            />
                          </label>
                          <label className="space-y-0.5">
                            <span className="block text-[10px] font-bold text-[#795548]">
                              Stock
                            </span>
                            <input
                              type="number"
                              min={0}
                              value={count}
                              onChange={(e) =>
                                handleSetSizeStock(sz, Number(e.target.value))
                              }
                              className="w-full h-8 px-1.5 rounded bg-white border border-[#D6C9BC] text-xs font-bold tabular-nums"
                            />
                          </label>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* SECTION 4: SPECIFICATIONS TABLE */}
          <div className="p-4 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] space-y-3">
            <h4 className="font-display font-bold text-sm text-[#231713]">
              4. Specifications Table (Fabric, Fit, Wash Care)
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                value={specFabric}
                onChange={(e) => setSpecFabric(e.target.value)}
                placeholder="Fabric / Material (e.g. 100% Pure Cotton)"
                className="h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm"
              />
              <input
                type="text"
                value={specFit}
                onChange={(e) => setSpecFit(e.target.value)}
                placeholder="Fit (e.g. Regular Fit / Slim Tapered)"
                className="h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm"
              />
              <input
                type="text"
                value={specWashCare}
                onChange={(e) => setSpecWashCare(e.target.value)}
                placeholder="Wash Care (e.g. Machine Wash Cold)"
                className="h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm"
              />
            </div>
          </div>

          {/* SECTION 5: BADGES & FREQUENTLY BOUGHT TOGETHER */}
          <div className="p-4 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] space-y-4">
            <h4 className="font-display font-bold text-sm text-[#231713]">
              5. Badges &amp; Frequently Bought Together Pairings
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="p-3 rounded-lg bg-[#FFFDF9] border border-[#E7DFD6] flex items-center justify-between cursor-pointer text-xs sm:text-sm font-semibold text-[#231713]">
                <span>Show &ldquo;Bestseller&rdquo; Badge</span>
                <input
                  type="checkbox"
                  checked={isBestseller}
                  onChange={(e) => setIsBestseller(e.target.checked)}
                  className="w-4 h-4 accent-[#3E2723]"
                />
              </label>
              <label className="p-3 rounded-lg bg-[#FFFDF9] border border-[#E7DFD6] flex items-center justify-between cursor-pointer text-xs sm:text-sm font-semibold text-[#231713]">
                <span>Show &ldquo;Hot Deal&rdquo; Badge</span>
                <input
                  type="checkbox"
                  checked={isHotDeal}
                  onChange={(e) => setIsHotDeal(e.target.checked)}
                  className="w-4 h-4 accent-[#3E2723]"
                />
              </label>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-bold text-[#5D4037]">
                Frequently Bought Together Add-ons ({pairedProductIds.length} selected):
              </p>
              <div className="max-h-40 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-2 p-2 rounded-lg bg-[#FFFDF9] border border-[#E7DFD6]">
                {allProducts
                  .filter((p) => p.id !== initialProduct?.id)
                  .map((p) => {
                    const checked = pairedProductIds.includes(p.id);
                    return (
                      <label
                        key={p.id}
                        className={`p-2 rounded-lg border flex items-center gap-2 cursor-pointer text-xs ${
                          checked
                            ? 'bg-[#F7F3EE] border-[#3E2723] font-bold text-[#231713]'
                            : 'border-[#EFE7DF] text-[#5D4037]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setPairedProductIds((prev) =>
                              prev.includes(p.id)
                                ? prev.filter((id) => id !== p.id)
                                : [...prev, p.id]
                            )
                          }
                          className="w-3.5 h-3.5 accent-[#3E2723] shrink-0"
                        />
                        <span className="truncate flex-1">{p.title}</span>
                        <span className="text-[11px] font-bold shrink-0">
                          ₹{p.price}
                        </span>
                      </label>
                    );
                  })}
              </div>
            </div>
          </div>

          {/* SECTION 6: PER-PRODUCT REPLACEMENT POLICY OVERRIDE */}
          <div className="p-4 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] space-y-3">
            <h4 className="font-display font-bold text-sm text-[#231713]">
              6. Replacement / No-Replacement Policy (This Product)
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(
                [
                  { id: 'default', label: 'Use Store Default Policy' },
                  { id: 'enabled', label: 'Custom Replacement Days' },
                  { id: 'disabled', label: 'No Replacement (Final Sale)' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setReplacementOverride(opt.id)}
                  className={`h-10 px-3 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                    replacementOverride === opt.id
                      ? 'bg-[#3E2723] text-[#FACC15] border-[#3E2723]'
                      : 'bg-[#FFFDF9] text-[#5D4037] border-[#D6C9BC]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {replacementOverride === 'enabled' && (
                <div>
                  <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                    Custom Replacement Window (Days)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={replacementDaysOverride}
                    onChange={(e) => setReplacementDaysOverride(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm tabular-nums"
                  />
                </div>
              )}
              <div
                className={
                  replacementOverride === 'enabled' ? '' : 'sm:col-span-2'
                }
              >
                <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                  Custom Policy Badge Text (Optional)
                </label>
                <input
                  type="text"
                  value={replacementBadgeLabel}
                  onChange={(e) => setReplacementBadgeLabel(e.target.value)}
                  placeholder={
                    replacementOverride === 'disabled'
                      ? 'e.g. No Replacement — Clearance Deal'
                      : 'e.g. 5-Day Free Size Exchange'
                  }
                  className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm"
                />
              </div>
            </div>
          </div>

          {/* SECTION 7: OPTIONAL EXTERNAL AFFILIATE / PARTNER LINK */}
          <div className="p-4 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] space-y-3">
            <div>
              <h4 className="font-display font-bold text-sm text-[#231713]">
                7. External Affiliate / Partner Product Link (Optional)
              </h4>
              <p className="text-[11px] text-[#795548] mt-0.5">
                Leave blank for normal Kasganj local checkout. Add a valid https:// link to show a partner store button alongside this product.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                  Partner / Affiliate URL
                </label>
                <input
                  type="url"
                  value={affiliateUrl}
                  onChange={(e) => setAffiliateUrl(e.target.value)}
                  placeholder="https://example.com/product"
                  className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm"
                />
                {affiliateUrl.trim() && !isSafeAffiliateUrl(affiliateUrl) && (
                  <p className="text-[11px] font-semibold text-red-700 mt-1">
                    Please enter a valid http:// or https:// URL.
                  </p>
                )}
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                  Button Label (Optional)
                </label>
                <input
                  type="text"
                  value={affiliateLabel}
                  onChange={(e) => setAffiliateLabel(e.target.value)}
                  placeholder="e.g. Buy on Partner Store"
                  maxLength={48}
                  className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Sticky Footer */}
        <div className="p-3.5 sm:p-4 border-t border-[#E7DFD6] bg-[#FFFDF9] flex items-center justify-between gap-2.5 shrink-0">
          <div className="hidden sm:block text-[11px] font-semibold text-[#795548]">
            {colors.length} रंग · {totalUploadedPhotos} फ़ोटो · {sizes.length} साइज़
          </div>
          <div className="flex items-center gap-2.5 ml-auto">
            <button
              type="button"
              onClick={onCancel}
              className="min-h-[42px] h-10 px-4 rounded-xl border border-[#D6C9BC] text-[#5D4037] text-sm font-bold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingWithAi || aiVisionLoading}
              className="min-h-[42px] h-10 px-5 rounded-xl bg-gradient-to-r from-[#F43397] to-[#FB641B] disabled:opacity-65 text-white text-sm font-extrabold inline-flex items-center gap-1.5 shadow-sm cursor-pointer touch-manipulation"
            >
              {savingWithAi ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-[#FFE500]" />
                  <span>ऑटो-फ़िल व सेव हो रहा है...</span>
                </>
              ) : (
                <>
                  <Check className="w-4 h-4 text-[#FFE500]" />
                  <span>
                    {isNew
                      ? 'Firestore में सेव करें'
                      : 'बदलाव सेव करें (Firebase)'}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </form>

      {/* Built-in Single Image Cropper Modal (<150KB) */}
      <ImageCropperModal
        file={cropFile}
        defaultAspect="4:3"
        title={`Crop ${selectedAngleLabel} Photo (<150KB)`}
        onCancel={() => setCropFile(null)}
        onConfirm={({ dataUrl }) => {
          handleAddPhotoToCurrentColor(dataUrl, selectedAngleLabel);
          setCropFile(null);
        }}
      />
    </div>
  );
};
