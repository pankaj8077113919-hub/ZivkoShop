import { X, RotateCcw, Sun, Moon, Monitor, Sparkles, Check } from 'lucide-react';
import type {
  BrightnessMode,
  FestivalThemeDoc,
  Locale,
  ThemePaletteId,
  ThemePreferences,
  ThemeSelectionMode,
} from '../../shared/contracts.ts';
import { DEFAULT_THEME_ID, ZIVKO_THEME_PALETTES } from '../../shared/zivkoThemeEngine.ts';
import { t } from '../lib/i18n.ts';

interface ThemeSwitcherDrawerProps {
  open: boolean;
  onClose: () => void;
  locale: Locale;
  prefs: ThemePreferences;
  onUpdatePrefs: (next: ThemePreferences) => void;
  serverActiveFestival: FestivalThemeDoc | null;
  festivals: FestivalThemeDoc[];
  previewFestivalId: string | null;
  onSelectPreviewFestival: (id: string | null) => void;
}

export function ThemeSwitcherDrawer({
  open,
  onClose,
  locale,
  prefs,
  onUpdatePrefs,
  serverActiveFestival,
  festivals,
  previewFestivalId,
  onSelectPreviewFestival,
}: ThemeSwitcherDrawerProps) {
  if (!open) return null;

  const setField = <K extends keyof ThemePreferences>(key: K, value: ThemePreferences[K]) => {
    onUpdatePrefs({ ...prefs, [key]: value });
  };

  const resetToDefault = () => {
    onSelectPreviewFestival(null);
    onUpdatePrefs({
      paletteId: DEFAULT_THEME_ID,
      selectionMode: 'manual',
      brightnessMode: 'light',
      reduceMotion: false,
      useStandardOverride: false,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:justify-end bg-black/50 backdrop-blur-[2px] no-print">
      <div className="zk-surface zk-text w-full sm:w-[440px] max-h-[90vh] sm:h-full sm:max-h-screen rounded-t-2xl sm:rounded-none flex flex-col border zk-border shadow-2xl zk-sheet-enter overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b zk-border shrink-0">
          <div>
            <h2 className="font-display font-bold text-base">
              {locale === 'hi' ? 'ज़िवकोशॉप थीम और उत्सव इंजन' : 'ZivkoShop Theme & Festival Engine'}
            </h2>
            <p className="text-xs zk-muted mt-0.5">
              {locale === 'hi'
                ? '15 कलर पैलेट · लाइट/डार्क · स्वचालित उत्सव मोड'
                : '15 color palettes · Light/Dark · Auto festival switching'}
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close theme switcher"
            className="min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* Mode selector */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider zk-muted">
              {locale === 'hi' ? 'थीम चयन मोड' : 'Selection Mode'}
            </h3>
            <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl zk-surface-alt border zk-border">
              {(
                [
                  ['manual', locale === 'hi' ? 'मैनुअल' : 'Manual'],
                  ['system', locale === 'hi' ? 'सिस्टम' : 'System'],
                  ['festival_auto', locale === 'hi' ? 'उत्सव ऑटो' : 'Festival Auto'],
                ] as Array<[ThemeSelectionMode, string]>
              ).map(([mode, label]) => {
                const active = prefs.selectionMode === mode;
                return (
                  <button
                    key={mode}
                    onClick={() => setField('selectionMode', mode)}
                    className={`min-h-[40px] px-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                      active ? 'zk-primary-bg shadow-sm' : 'zk-muted hover:zk-text'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Brightness switch */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider zk-muted">
              {locale === 'hi' ? 'सतह चमक (Light / Dark)' : 'Surface Appearance'}
            </h3>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  ['light', locale === 'hi' ? 'लाइट' : 'Light', Sun],
                  ['dark', locale === 'hi' ? 'डार्क' : 'Dark', Moon],
                  ['system', locale === 'hi' ? 'डिवाइस' : 'Device', Monitor],
                ] as Array<[BrightnessMode, string, typeof Sun]>
              ).map(([mode, label, Icon]) => {
                const active = prefs.brightnessMode === mode;
                return (
                  <button
                    key={mode}
                    onClick={() => setField('brightnessMode', mode)}
                    className={`min-h-[42px] px-3 rounded-lg border text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
                      active ? 'border-current zk-primary-text bg-black/[0.03] dark:bg-white/[0.06]' : 'zk-border zk-muted'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Accessibility & override toggles */}
          <section className="space-y-3 p-3.5 rounded-xl zk-surface-alt border zk-border">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div>
                <div className="text-sm font-medium">{t(locale, 'festivalOverride')}</div>
                <div className="text-xs zk-muted">
                  {locale === 'hi'
                    ? 'उत्सव सजावट बंद कर डिफ़ॉल्ट ब्लू पठनीयता रखें'
                    : 'Overrides festival palette and decorations for classic readability'}
                </div>
              </div>
              <input
                type="checkbox"
                checked={prefs.useStandardOverride}
                onChange={(e) => setField('useStandardOverride', e.target.checked)}
                className="w-4 h-4 accent-[#0F4C81]"
              />
            </label>
            <div className="h-px zk-border border-t" />
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div>
                <div className="text-sm font-medium">{t(locale, 'reduceMotion')}</div>
                <div className="text-xs zk-muted">
                  {locale === 'hi' ? 'एनीमेशन और ऑटो स्लाइडर धीमा/स्थिर करें' : 'Pauses subtle festival motion and banner auto-sliding'}
                </div>
              </div>
              <input
                type="checkbox"
                checked={prefs.reduceMotion}
                onChange={(e) => setField('reduceMotion', e.target.checked)}
                className="w-4 h-4 accent-[#0F4C81]"
              />
            </label>
          </section>

          {/* 15 Selectable Color Palettes */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider zk-muted">
                {locale === 'hi' ? '15 ज़िवकोशॉप कलर पैलेट' : '15 Curated Color Palettes'}
              </h3>
              <span className="text-[11px] font-mono-num zk-muted">
                {ZIVKO_THEME_PALETTES.length} palettes
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2">
              {ZIVKO_THEME_PALETTES.map((palette) => {
                const selected = prefs.paletteId === palette.id && prefs.selectionMode === 'manual' && !prefs.useStandardOverride;
                return (
                  <button
                    key={palette.id}
                    onClick={() => {
                      onSelectPreviewFestival(null);
                      onUpdatePrefs({
                        ...prefs,
                        paletteId: palette.id as ThemePaletteId,
                        selectionMode: 'manual',
                        useStandardOverride: false,
                      });
                    }}
                    className={`w-full p-2.5 rounded-xl border flex items-center gap-3 text-left transition-colors ${
                      selected
                        ? 'border-current zk-primary-text bg-black/[0.03] dark:bg-white/[0.06]'
                        : 'zk-border hover:bg-black/[0.02] dark:hover:bg-white/[0.03]'
                    }`}
                  >
                    <div className="flex shrink-0 overflow-hidden rounded-lg border border-black/10">
                      <span className="w-6 h-8" style={{ backgroundColor: palette.swatchPrimary }} />
                      <span className="w-4 h-8" style={{ backgroundColor: palette.swatchAccent }} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold zk-text truncate">
                        {locale === 'hi' ? palette.nameHi : palette.name}
                      </div>
                      <div className="text-[11px] zk-muted truncate">{palette.description}</div>
                    </div>
                    {selected && <Check className="w-4 h-4 shrink-0 zk-primary-text" />}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Festival Auto Preview (15 Indian festivals + custom owner event) */}
          <section className="space-y-2.5">
            <div className="flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 zk-accent-text" />
              <h3 className="text-xs font-semibold uppercase tracking-wider zk-muted">
                {locale === 'hi' ? 'उत्सव स्क्रीन पूर्वावलोकन (15 + कस्टम)' : 'Festival Screen Engine (15 + Custom)'}
              </h3>
            </div>
            {serverActiveFestival && (
              <div className="text-xs zk-muted">
                {locale === 'hi' ? 'सर्वर सक्रिय उत्सव: ' : 'Server active window: '}
                <span className="font-semibold zk-text">
                  {locale === 'hi' ? serverActiveFestival.titleHi : serverActiveFestival.title}
                </span>
              </div>
            )}
            <div className="flex flex-wrap gap-1.5">
              <button
                onClick={() => onSelectPreviewFestival(null)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                  previewFestivalId === null ? 'zk-primary-bg border-transparent' : 'zk-border zk-muted'
                }`}
              >
                {locale === 'hi' ? 'सर्वर लाइव विंडो' : 'Live Server Window'}
              </button>
              {festivals.map((fest) => {
                const isPreview = previewFestivalId === fest.id;
                return (
                  <button
                    key={fest.id}
                    onClick={() => {
                      onSelectPreviewFestival(fest.id);
                      onUpdatePrefs({ ...prefs, selectionMode: 'festival_auto', useStandardOverride: false });
                    }}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                      isPreview ? 'text-white border-transparent' : 'zk-border zk-muted hover:zk-text'
                    }`}
                    style={isPreview ? { backgroundColor: fest.borderAccentHex } : undefined}
                  >
                    {locale === 'hi' ? fest.badgeTextHi : fest.badgeText}
                  </button>
                );
              })}
            </div>
          </section>
        </div>

        {/* Footer Reset */}
        <div className="p-4 border-t zk-border shrink-0">
          <button
            onClick={resetToDefault}
            className="w-full min-h-[44px] rounded-xl border zk-border text-sm font-semibold flex items-center justify-center gap-2 hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
          >
            <RotateCcw className="w-4 h-4" />
            <span>{t(locale, 'resetTheme')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
