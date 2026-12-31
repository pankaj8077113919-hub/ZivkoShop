import { useState } from 'react';
import { Package, Shirt, Headphones, Blocks, Sparkles, Smartphone, Home as HomeIcon, Box } from 'lucide-react';
import type { CategoryKey, GallerySlide } from '../../shared/contracts.ts';

interface ProductVisualProps {
  imageUrl?: string;
  alt: string;
  category: CategoryKey;
  colorHex: string;
  patternStyle?: GallerySlide['patternStyle'];
  slideKind?: GallerySlide['kind'];
  caption?: string;
  className?: string;
}

function getPatternCss(patternStyle: GallerySlide['patternStyle'], hex: string): string {
  switch (patternStyle) {
    case 'stripe':
      return `repeating-linear-gradient(90deg, ${hex}18 0px, ${hex}18 10px, transparent 10px, transparent 22px)`;
    case 'check':
      return `linear-gradient(90deg, ${hex}22 1px, transparent 1px), linear-gradient(${hex}22 1px, transparent 1px)`;
    case 'motif':
      return `radial-gradient(${hex}28 2px, transparent 2px)`;
    case 'grain':
      return `repeating-linear-gradient(135deg, ${hex}14 0px, ${hex}14 2px, transparent 2px, transparent 12px)`;
    default:
      return `radial-gradient(circle at 28% 24%, ${hex}26, transparent 62%)`;
  }
}

function CategoryGlyph({ category, color }: { category: CategoryKey; color: string }) {
  const cls = 'w-14 h-14 transition-transform duration-200';
  switch (category) {
    case 'fashion':
    case 'kids':
      return <Shirt className={cls} style={{ color }} strokeWidth={1.35} />;
    case 'electronics':
      return <Headphones className={cls} style={{ color }} strokeWidth={1.35} />;
    case 'toys':
      return <Blocks className={cls} style={{ color }} strokeWidth={1.35} />;
    case 'beauty':
      return <Sparkles className={cls} style={{ color }} strokeWidth={1.35} />;
    case 'mobiles':
      return <Smartphone className={cls} style={{ color }} strokeWidth={1.35} />;
    case 'home':
      return <HomeIcon className={cls} style={{ color }} strokeWidth={1.35} />;
    default:
      return <Package className={cls} style={{ color }} strokeWidth={1.35} />;
  }
}

/**
 * Renders generated product photos when available and gracefully presents
 * studio-tinted angle/detail/packaging frames for alternate color swatches & slides.
 */
export function ProductVisual({
  imageUrl,
  alt,
  category,
  colorHex,
  patternStyle = 'solid',
  slideKind = 'photo',
  caption,
  className = '',
}: ProductVisualProps) {
  const [imgFailed, setImgFailed] = useState(false);

  if (imageUrl && !imgFailed) {
    return (
      <div className={`relative w-full h-full overflow-hidden bg-slate-100 dark:bg-slate-800 ${className}`}>
        <img
          src={imageUrl}
          alt={alt}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
        />
      </div>
    );
  }

  const patternBg = getPatternCss(patternStyle, colorHex);
  const bgSize = patternStyle === 'check' || patternStyle === 'motif' ? '24px 24px' : undefined;

  return (
    <div
      className={`relative w-full h-full flex flex-col items-center justify-center overflow-hidden ${className}`}
      style={{
        backgroundColor: `${colorHex}14`,
        backgroundImage: patternBg,
        backgroundSize: bgSize,
      }}
    >
      {/* Subtle studio silhouette pedestal */}
      <div
        className="w-24 h-24 rounded-2xl flex items-center justify-center shadow-sm border bg-white/85 dark:bg-slate-900/80"
        style={{ borderColor: `${colorHex}45` }}
      >
        {slideKind === 'packaging' ? (
          <Box className="w-12 h-12" style={{ color: colorHex }} strokeWidth={1.4} />
        ) : (
          <CategoryGlyph category={category} color={colorHex} />
        )}
      </div>

      {slideKind !== 'photo' && caption && (
        <div
          className="mt-3 px-2.5 py-1 rounded text-[11px] font-medium tracking-tight bg-white/90 dark:bg-slate-900/90 border"
          style={{ color: colorHex, borderColor: `${colorHex}33` }}
        >
          {caption}
        </div>
      )}

      {/* Corner swatch accent stripe showing exact selected color hex */}
      <div
        className="absolute bottom-0 left-0 right-0 h-1"
        style={{ backgroundColor: colorHex }}
      />
    </div>
  );
}
