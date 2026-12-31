import type { ThemePalette, ThemePaletteId, ThemeSurfaceTokens } from './contracts.ts';

function buildPalette(
  id: ThemePaletteId,
  name: string,
  nameHi: string,
  description: string,
  primary: string,
  primaryHover: string,
  accent: string,
  accentSoftLight: string,
  darkPrimary: string,
  darkAccent: string
): ThemePalette {
  const light: ThemeSurfaceTokens = {
    bg: '#F8FAFC',
    surface: '#FFFFFF',
    surfaceAlt: '#F1F5F9',
    border: '#E2E8F0',
    text: '#0F172A',
    textMuted: '#475569',
    primary,
    primaryHover,
    primaryContrast: '#FFFFFF',
    accent,
    accentSoft: accentSoftLight,
    headerBg: primary,
    headerText: '#FFFFFF',
    cardRing: `${primary}24`,
    success: '#15803D',
    warning: '#B45309',
    danger: '#B91C1C',
  };

  const dark: ThemeSurfaceTokens = {
    bg: '#0B1120',
    surface: '#111827',
    surfaceAlt: '#1E293B',
    border: '#334155',
    text: '#F8FAFC',
    textMuted: '#94A3B8',
    primary: darkPrimary,
    primaryHover: primary,
    primaryContrast: '#0F172A',
    accent: darkAccent,
    accentSoft: '#0F2922',
    headerBg: '#0F172A',
    headerText: '#F8FAFC',
    cardRing: `${darkPrimary}38`,
    success: '#4ADE80',
    warning: '#FBBF24',
    danger: '#F87171',
  };

  return {
    id,
    name,
    nameHi,
    description,
    swatchPrimary: primary,
    swatchAccent: accent,
    light,
    dark,
  };
}

export const ZIVKO_THEME_PALETTES: ThemePalette[] = [
  buildPalette(
    'zivko-default',
    'ZivkoShop Blue',
    'ज़िवकोशॉप ब्लू',
    'Signature Blue #0F4C81, crisp white surfaces, and Green #16A34A trust accent',
    '#0F4C81',
    '#0B3A63',
    '#16A34A',
    '#DCFCE7',
    '#60A5FA',
    '#4ADE80'
  ),
  buildPalette(
    'royal-indigo',
    'Royal Indigo',
    'रॉयल इंडिगो',
    'Deep indigo retail headers paired with bright sky highlights',
    '#3730A3',
    '#312E81',
    '#0284C7',
    '#E0F2FE',
    '#818CF8',
    '#38BDF8'
  ),
  buildPalette(
    'emerald-mint',
    'Emerald Mint',
    'एमराल्ड मिंट',
    'Fresh emerald primary with balanced sea-teal highlights',
    '#047857',
    '#065F46',
    '#0D9488',
    '#CCFBF1',
    '#34D399',
    '#2DD4BF'
  ),
  buildPalette(
    'crimson-festive',
    'Crimson Festive',
    'क्रिमसन उत्सव',
    'Celebratory crimson canvas paired with warm amber accents',
    '#B91C1C',
    '#991B1B',
    '#D97706',
    '#FEF3C7',
    '#F87171',
    '#FBBF24'
  ),
  buildPalette(
    'sunset-amber',
    'Sunset Amber',
    'सनसेट अंबर',
    'Warm amber storefront tone grounded with deep teal CTAs',
    '#B45309',
    '#92400E',
    '#0F766E',
    '#CCFBF1',
    '#FBBF24',
    '#2DD4BF'
  ),
  buildPalette(
    'teal-ocean',
    'Teal Ocean',
    'टील ओशन',
    'Calm coastal teal paired with crisp cobalt accents',
    '#0F766E',
    '#115E59',
    '#2563EB',
    '#DBEAFE',
    '#2DD4BF',
    '#60A5FA'
  ),
  buildPalette(
    'berry-plum',
    'Berry Plum',
    'बेरी प्लम',
    'Rich plum fashion palette with vibrant berry accents',
    '#7E22CE',
    '#6B21A8',
    '#DB2777',
    '#FCE7F3',
    '#C084FC',
    '#F472B6'
  ),
  buildPalette(
    'slate-pro',
    'Slate Pro',
    'स्लेट प्रो',
    'Architectural charcoal slate paired with crisp azure accents',
    '#334155',
    '#1E293B',
    '#0284C7',
    '#E0F2FE',
    '#CBD5E1',
    '#38BDF8'
  ),
  buildPalette(
    'saffron-gold',
    'Saffron Gold',
    'केसर गोल्ड',
    'Vibrant Indian saffron paired with bright marigold gold',
    '#C2410C',
    '#9A3412',
    '#CA8A04',
    '#FEF9C3',
    '#FB923C',
    '#FACC15'
  ),
  buildPalette(
    'rose-quartz',
    'Rose Quartz',
    'रोज़ क्वार्ट्ज़',
    'Boutique rose pink balanced with structured indigo highlights',
    '#BE185D',
    '#9D174D',
    '#4F46E5',
    '#E0E7FF',
    '#F472B6',
    '#818CF8'
  ),
  buildPalette(
    'forest-jade',
    'Forest Jade',
    'फॉरेस्ट जेड',
    'Botanical jade green paired with lively lime accents',
    '#166534',
    '#14532D',
    '#4D7C0F',
    '#ECFCCB',
    '#4ADE80',
    '#A3E635'
  ),
  buildPalette(
    'cobalt-night',
    'Cobalt Night',
    'कोबाल्ट नाइट',
    'High-energy cobalt blue balanced with clean emerald badges',
    '#1D4ED8',
    '#1E40AF',
    '#059669',
    '#D1FAE5',
    '#60A5FA',
    '#34D399'
  ),
  buildPalette(
    'coral-breeze',
    'Coral Breeze',
    'कोरल ब्रीज़',
    'Playful coral red paired with bright cyan contrast',
    '#BE123C',
    '#9F1239',
    '#0E7490',
    '#CFFAFE',
    '#FB7185',
    '#22D3EE'
  ),
  buildPalette(
    'midnight-cyan',
    'Midnight Cyan',
    'मिडनाइट सियान',
    'Deep ocean cyan tailored for electronics and tech collections',
    '#0E7490',
    '#155E75',
    '#16A34A',
    '#DCFCE7',
    '#22D3EE',
    '#4ADE80'
  ),
  buildPalette(
    'warm-terracotta',
    'Warm Terracotta',
    'वॉर्म टेराकोटा',
    'Earthy clay terracotta balanced with fresh garden green',
    '#9A3412',
    '#7C2D12',
    '#15803D',
    '#DCFCE7',
    '#FDBA74',
    '#4ADE80'
  ),
];

export const DEFAULT_THEME_ID: ThemePaletteId = 'zivko-default';

export function getPaletteById(id: ThemePaletteId | string): ThemePalette {
  return ZIVKO_THEME_PALETTES.find((p) => p.id === id) ?? ZIVKO_THEME_PALETTES[0];
}

export function resolveBrightness(mode: 'light' | 'dark' | 'system'): 'light' | 'dark' {
  if (mode === 'system') {
    if (typeof window !== 'undefined' && window.matchMedia) {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    return 'light';
  }
  return mode;
}

export function getCssVariablesForTheme(palette: ThemePalette, resolvedMode: 'light' | 'dark'): Record<string, string> {
  const t = resolvedMode === 'dark' ? palette.dark : palette.light;
  return {
    '--zk-bg': t.bg,
    '--zk-surface': t.surface,
    '--zk-surface-alt': t.surfaceAlt,
    '--zk-border': t.border,
    '--zk-text': t.text,
    '--zk-text-muted': t.textMuted,
    '--zk-primary': t.primary,
    '--zk-primary-hover': t.primaryHover,
    '--zk-primary-contrast': t.primaryContrast,
    '--zk-accent': t.accent,
    '--zk-accent-soft': t.accentSoft,
    '--zk-header-bg': t.headerBg,
    '--zk-header-text': t.headerText,
    '--zk-card-ring': t.cardRing,
    '--zk-success': t.success,
    '--zk-warning': t.warning,
    '--zk-danger': t.danger,
  };
}
