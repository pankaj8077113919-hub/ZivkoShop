import React, { useEffect, useRef, useState } from 'react';
import { Check, Crop, RotateCw, X, ZoomIn } from 'lucide-react';
import {
  formatKB,
  loadImageElement,
  renderCroppedUnder150KB,
} from '../utils/imageCompressor';

export type AspectPresetId = '4:3' | '1:1' | '16:9' | 'free';

const ASPECT_PRESETS: {
  id: AspectPresetId;
  label: string;
  ratio: number | null;
}[] = [
  { id: '4:3', label: '4:3 Product', ratio: 4 / 3 },
  { id: '1:1', label: '1:1 Square', ratio: 1 },
  { id: '16:9', label: '16:9 Banner', ratio: 16 / 9 },
  { id: 'free', label: 'Original', ratio: null },
];

interface ImageCropperModalProps {
  file: File | null;
  defaultAspect?: AspectPresetId;
  title?: string;
  onCancel: () => void;
  onConfirm: (result: { dataUrl: string; bytes: number }) => void;
}

export const ImageCropperModal: React.FC<ImageCropperModalProps> = ({
  file,
  defaultAspect = '4:3',
  title = 'Crop, Straighten & Auto-Compress (<150KB)',
  onCancel,
  onConfirm,
}) => {
  const [aspectId, setAspectId] = useState<AspectPresetId>(defaultAspect);
  const [zoom, setZoom] = useState(1);
  const [straighten, setStraighten] = useState(0);
  const [quarterTurns, setQuarterTurns] = useState(0);
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);
  const [previewUrl, setPreviewUrl] = useState('');
  const [previewBytes, setPreviewBytes] = useState(0);
  const [isProcessing, setIsProcessing] = useState(false);

  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    setAspectId(defaultAspect);
    setZoom(1);
    setStraighten(0);
    setQuarterTurns(0);
    setOffsetX(0);
    setOffsetY(0);
  }, [file, defaultAspect]);

  useEffect(() => {
    if (!file) {
      imgRef.current = null;
      setPreviewUrl('');
      setPreviewBytes(0);
      return;
    }

    let cancelled = false;
    const objectUrl = URL.createObjectURL(file);
    setIsProcessing(true);

    loadImageElement(objectUrl)
      .then((img) => {
        if (cancelled) return;
        imgRef.current = img;
        const ratio =
          ASPECT_PRESETS.find((p) => p.id === defaultAspect)?.ratio ?? 4 / 3;
        const rendered = renderCroppedUnder150KB(img, {
          aspectRatio: ratio,
          zoom: 1,
          rotationDeg: 0,
          offsetX: 0,
          offsetY: 0,
        });
        setPreviewUrl(rendered.dataUrl);
        setPreviewBytes(rendered.bytes);
      })
      .catch(() => {
        // Ignore broken image
      })
      .finally(() => {
        URL.revokeObjectURL(objectUrl);
        if (!cancelled) setIsProcessing(false);
      });

    return () => {
      cancelled = true;
    };
  }, [file, defaultAspect]);

  useEffect(() => {
    const img = imgRef.current;
    if (!img) return;
    const timer = window.setTimeout(() => {
      const ratio =
        ASPECT_PRESETS.find((p) => p.id === aspectId)?.ratio ?? null;
      const rendered = renderCroppedUnder150KB(img, {
        aspectRatio: ratio,
        zoom,
        rotationDeg: quarterTurns * 90 + straighten,
        offsetX,
        offsetY,
      });
      setPreviewUrl(rendered.dataUrl);
      setPreviewBytes(rendered.bytes);
    }, 80);
    return () => window.clearTimeout(timer);
  }, [aspectId, zoom, straighten, quarterTurns, offsetX, offsetY]);

  if (!file) return null;

  const handleApply = () => {
    if (!previewUrl) return;
    onConfirm({ dataUrl: previewUrl, bytes: previewBytes });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-3 sm:p-4"
    >
      <div className="bg-[#FFFDF9] w-full max-w-lg rounded-2xl border border-[#E7DFD6] overflow-hidden shadow-2xl flex flex-col max-h-[92vh]">
        <div className="px-4 h-13 bg-[#3E2723] text-[#FFFDF9] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Crop className="w-4 h-4 text-[#FACC15] shrink-0" />
            <h3 className="font-display font-bold text-sm truncate">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel crop"
            className="p-1.5 rounded-lg hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-4">
          {/* Live Cropped Preview */}
          <div className="rounded-xl bg-[#231713] p-3 flex flex-col items-center justify-center min-h-[200px]">
            {previewUrl ? (
              <img
                src={previewUrl}
                alt="Cropped preview"
                className="max-h-56 w-auto object-contain rounded-lg border border-white/15"
                loading="lazy"
                decoding="async"
              />
            ) : (
              <p className="text-xs text-[#E7DDD5]">
                {isProcessing ? 'Preparing image...' : 'Preview unavailable'}
              </p>
            )}
            {previewBytes > 0 && (
              <p className="mt-2 text-xs font-bold text-[#FACC15] tabular-nums">
                Auto-Compressed Output: {formatKB(previewBytes)} (Under 150 KB ✓)
              </p>
            )}
          </div>

          {/* Aspect Presets */}
          <div className="flex flex-wrap items-center gap-1.5">
            {ASPECT_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => setAspectId(preset.id)}
                className={`h-8 px-3 rounded-lg text-xs font-semibold border ${
                  aspectId === preset.id
                    ? 'bg-[#3E2723] text-[#FACC15] border-[#3E2723]'
                    : 'bg-[#F7F3EE] text-[#5D4037] border-[#D6C9BC]'
                }`}
              >
                {preset.label}
              </button>
            ))}

            <button
              type="button"
              onClick={() => setQuarterTurns((t) => (t + 1) % 4)}
              className="h-8 px-3 rounded-lg text-xs font-semibold border border-[#3E2723] text-[#3E2723] hover:bg-[#F7F3EE] inline-flex items-center gap-1 ml-auto"
            >
              <RotateCw className="w-3.5 h-3.5" />
              <span>Rotate 90°</span>
            </button>
          </div>

          {/* Sliders: Zoom, Straighten, Position X/Y */}
          <div className="space-y-3 text-xs font-semibold text-[#5D4037]">
            <label className="block">
              <div className="flex justify-between mb-1">
                <span className="inline-flex items-center gap-1">
                  <ZoomIn className="w-3.5 h-3.5" /> Zoom
                </span>
                <span className="tabular-nums">{zoom.toFixed(2)}×</span>
              </div>
              <input
                type="range"
                min={1}
                max={2.5}
                step={0.05}
                value={zoom}
                onChange={(e) => setZoom(Number(e.target.value))}
                className="w-full accent-[#3E2723]"
              />
            </label>

            <label className="block">
              <div className="flex justify-between mb-1">
                <span>Straighten Angle</span>
                <span className="tabular-nums">{straighten}°</span>
              </div>
              <input
                type="range"
                min={-15}
                max={15}
                step={1}
                value={straighten}
                onChange={(e) => setStraighten(Number(e.target.value))}
                className="w-full accent-[#3E2723]"
              />
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <div className="flex justify-between mb-1">
                  <span>Shift Left / Right</span>
                  <span className="tabular-nums">{offsetX}%</span>
                </div>
                <input
                  type="range"
                  min={-35}
                  max={35}
                  step={1}
                  value={offsetX}
                  onChange={(e) => setOffsetX(Number(e.target.value))}
                  className="w-full accent-[#3E2723]"
                />
              </label>

              <label className="block">
                <div className="flex justify-between mb-1">
                  <span>Shift Up / Down</span>
                  <span className="tabular-nums">{offsetY}%</span>
                </div>
                <input
                  type="range"
                  min={-35}
                  max={35}
                  step={1}
                  value={offsetY}
                  onChange={(e) => setOffsetY(Number(e.target.value))}
                  className="w-full accent-[#3E2723]"
                />
              </label>
            </div>
          </div>
        </div>

        <div className="p-3.5 border-t border-[#E7DFD6] bg-[#FFFDF9] flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onCancel}
            className="h-10 px-4 rounded-lg border border-[#D6C9BC] text-[#5D4037] text-xs font-bold"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!previewUrl || isProcessing}
            onClick={handleApply}
            className="h-10 px-5 rounded-lg bg-[#3E2723] hover:bg-[#5D4037] disabled:opacity-50 text-[#FFFDF9] text-xs font-bold inline-flex items-center gap-1.5"
          >
            <Check className="w-4 h-4 text-[#FACC15]" />
            <span>Use Cropped Photo</span>
          </button>
        </div>
      </div>
    </div>
  );
};
