import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  Link2,
  Loader2,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { ProductVideoPart } from '../types';
import {
  extractVideoMetadataAndPoster,
  formatVideoDuration,
  formatVideoSize,
  isSafeVideoStorageUrl,
  reindexVideoParts,
  uploadVideoPartChunked,
} from '../utils/sellerVideoQueue';

interface PendingVideoQueueItem {
  id: string;
  file: File;
  title: string;
  durationSec: number;
  posterUrl?: string;
  scope: 'product' | 'color';
  colorVariantId?: string;
  colorVariantName?: string;
  replacePartId?: string;
  status: 'queued' | 'uploading' | 'paused' | 'error';
  progressPercent: number;
  uploadedChunks: number;
  totalChunks: number;
  uploadId?: string;
  error?: string;
}

interface SellerVideoPartsSectionProps {
  productVideoParts: ProductVideoPart[];
  onChangeProductVideoParts: (next: ProductVideoPart[]) => void;
  activeColor?: {
    id: string;
    name: string;
    videoParts?: ProductVideoPart[];
  };
  onChangeColorVideoParts: (colorId: string, next: ProductVideoPart[]) => void;
  onNotify?: (msg: string) => void;
}

export const SellerVideoPartsSection: React.FC<SellerVideoPartsSectionProps> = ({
  productVideoParts,
  onChangeProductVideoParts,
  activeColor,
  onChangeColorVideoParts,
  onNotify,
}) => {
  const [scope, setScope] = useState<'product' | 'color'>('product');
  const [queue, setQueue] = useState<PendingVideoQueueItem[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [urlInputOpen, setUrlInputOpen] = useState(false);
  const [urlInputValue, setUrlInputValue] = useState('');
  const [urlInputTitle, setUrlInputTitle] = useState('');
  const [urlInputError, setUrlInputError] = useState('');
  const [editingPartId, setEditingPartId] = useState<string | null>(null);
  const [editingPartTitle, setEditingPartTitle] = useState('');

  const primaryInputRef = useRef<HTMLInputElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const replaceTargetIdRef = useRef<string | null>(null);
  const pauseRef = useRef(false);
  const cancelRef = useRef(false);
  const activeItemIdRef = useRef<string | null>(null);
  const productPartsRef = useRef(productVideoParts);
  const activeColorRef = useRef(activeColor);

  productPartsRef.current = productVideoParts;
  activeColorRef.current = activeColor;

  useEffect(() => {
    return () => {
      cancelRef.current = true;
    };
  }, []);

  const currentScopeParts: ProductVideoPart[] =
    scope === 'color' && activeColor
      ? activeColor.videoParts || []
      : productVideoParts;

  const commitPartsForTarget = (
    targetScope: 'product' | 'color',
    colorId: string | undefined,
    updater: (prev: ProductVideoPart[]) => ProductVideoPart[]
  ) => {
    if (targetScope === 'color' && colorId) {
      const prev =
        activeColorRef.current?.id === colorId
          ? activeColorRef.current.videoParts || []
          : [];
      onChangeColorVideoParts(colorId, reindexVideoParts(updater(prev)));
    } else {
      onChangeProductVideoParts(reindexVideoParts(updater(productPartsRef.current)));
    }
  };

  // Strict sequential processor: uploads EXACTLY 1 video part at a time
  useEffect(() => {
    if (isProcessing) return;
    const nextItem = queue.find((item) => item.status === 'queued');
    if (!nextItem) return;

    let mounted = true;
    setIsProcessing(true);
    pauseRef.current = false;
    cancelRef.current = false;
    activeItemIdRef.current = nextItem.id;

    setQueue((prev) =>
      prev.map((q) =>
        q.id === nextItem.id ? { ...q, status: 'uploading', error: undefined } : q
      )
    );

    void (async () => {
      try {
        const meta =
          nextItem.durationSec > 0 || nextItem.posterUrl
            ? { durationSec: nextItem.durationSec, posterUrl: nextItem.posterUrl }
            : await extractVideoMetadataAndPoster(nextItem.file);

        const targetExistingList =
          nextItem.scope === 'color' && nextItem.colorVariantId
            ? activeColorRef.current?.id === nextItem.colorVariantId
              ? activeColorRef.current.videoParts || []
              : []
            : productPartsRef.current;

        const nextPartIndex = nextItem.replacePartId
          ? Math.max(
              1,
              targetExistingList.findIndex(
                (p) => p.id === nextItem.replacePartId
              ) + 1
            )
          : targetExistingList.length + 1;

        const savedPart = await uploadVideoPartChunked({
          file: nextItem.file,
          partId: nextItem.replacePartId || nextItem.id,
          partIndex: nextPartIndex,
          title: nextItem.title || `Part ${nextPartIndex}`,
          durationSec: meta.durationSec,
          posterUrl: meta.posterUrl,
          colorVariantId:
            nextItem.scope === 'color' ? nextItem.colorVariantId : undefined,
          colorVariantName:
            nextItem.scope === 'color' ? nextItem.colorVariantName : undefined,
          resumeFromChunk: nextItem.uploadedChunks,
          existingUploadId: nextItem.uploadId,
          pauseRef,
          cancelRef,
          onProgress: (info) => {
            if (!mounted) return;
            setQueue((prev) =>
              prev.map((q) =>
                q.id === nextItem.id
                  ? {
                      ...q,
                      progressPercent: info.progressPercent,
                      uploadedChunks: info.uploadedChunks,
                      totalChunks: info.totalChunks,
                      uploadId: info.uploadId,
                      status: info.paused ? 'paused' : 'uploading',
                    }
                  : q
              )
            );
          },
        });

        commitPartsForTarget(nextItem.scope, nextItem.colorVariantId, (prev) => {
          if (nextItem.replacePartId) {
            return prev.map((p) =>
              p.id === nextItem.replacePartId ? savedPart : p
            );
          }
          return [...prev, savedPart];
        });

        if (mounted) {
          setQueue((prev) => prev.filter((q) => q.id !== nextItem.id));
        }
        onNotify?.(`🎬 "${savedPart.title}" अपलोड होकर जुड़ गया!`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'अपलोड विफल हुआ';
        if (msg === 'UPLOAD_CANCELLED') {
          if (mounted) {
            setQueue((prev) => prev.filter((q) => q.id !== nextItem.id));
          }
        } else if (mounted) {
          setQueue((prev) =>
            prev.map((q) =>
              q.id === nextItem.id
                ? { ...q, status: 'error', error: msg }
                : q
            )
          );
        }
      } finally {
        activeItemIdRef.current = null;
        if (mounted) setIsProcessing(false);
      }
    })();

    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queue, isProcessing]);

  const enqueueVideoFiles = async (
    files: File[],
    replacePartId?: string
  ) => {
    const validFiles = files.filter((f) => f.type.startsWith('video/'));
    if (validFiles.length === 0) {
      onNotify?.('⚠️ कृपया केवल वीडियो फ़ाइल (MP4 / WebM / MOV) चुनें।');
      return;
    }

    const baseCount = currentScopeParts.length + queue.filter((q) => q.scope === scope).length;
    const newItems: PendingVideoQueueItem[] = validFiles.map((file, idx) => ({
      id: `vp_${Date.now().toString(36)}_${idx}_${Math.random()
        .toString(36)
        .slice(2, 6)}`,
      file,
      title: replacePartId
        ? currentScopeParts.find((p) => p.id === replacePartId)?.title ||
          `Part ${baseCount + idx + 1}`
        : `Part ${baseCount + idx + 1}`,
      durationSec: 0,
      scope,
      colorVariantId: scope === 'color' ? activeColor?.id : undefined,
      colorVariantName: scope === 'color' ? activeColor?.name : undefined,
      replacePartId,
      status: 'queued',
      progressPercent: 0,
      uploadedChunks: 0,
      totalChunks: Math.max(1, Math.ceil(file.size / (2 * 1024 * 1024))),
    }));

    setQueue((prev) => [...prev, ...newItems]);
    onNotify?.(
      validFiles.length === 1
        ? '🎬 वीडियो कतार में जुड़ गया — सुरक्षित भागों में अपलोड हो रहा है।'
        : `🎬 ${validFiles.length} वीडियो भाग कतार में जुड़े — एक-एक करके अपलोड होंगे।`
    );
  };

  const handleMovePart = (idx: number, direction: -1 | 1) => {
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= currentScopeParts.length) return;
    const next = [...currentScopeParts];
    const [moved] = next.splice(idx, 1);
    next.splice(targetIdx, 0, moved);
    const reindexed = reindexVideoParts(next);
    if (scope === 'color' && activeColor) {
      onChangeColorVideoParts(activeColor.id, reindexed);
    } else {
      onChangeProductVideoParts(reindexed);
    }
  };

  const handleRemovePart = (partId: string) => {
    const next = reindexVideoParts(
      currentScopeParts.filter((p) => p.id !== partId)
    );
    if (scope === 'color' && activeColor) {
      onChangeColorVideoParts(activeColor.id, next);
    } else {
      onChangeProductVideoParts(next);
    }
  };

  const handleSavePartTitle = (partId: string, fallbackIdx: number) => {
    const cleanTitle = editingPartTitle.trim() || `Part ${fallbackIdx + 1}`;
    const next = currentScopeParts.map((p) =>
      p.id === partId ? { ...p, title: cleanTitle } : p
    );
    if (scope === 'color' && activeColor) {
      onChangeColorVideoParts(activeColor.id, next);
    } else {
      onChangeProductVideoParts(next);
    }
    setEditingPartId(null);
    setEditingPartTitle('');
    onNotify?.(`✏️ वीडियो नाम अपडेट हुआ: ${cleanTitle}`);
  };

  const handleAddExternalUrl = () => {
    const cleanUrl = urlInputValue.trim();
    if (!isSafeVideoStorageUrl(cleanUrl)) {
      setUrlInputError(
        'कृपया सही वीडियो लिंक (https:// या /api/media/videos/...) डालें — base64 समर्थित नहीं।'
      );
      return;
    }
    setUrlInputError('');
    const nextIdx = currentScopeParts.length + 1;
    const part: ProductVideoPart = {
      id: `vp_ext_${Date.now().toString(36)}`,
      partIndex: nextIdx,
      title: urlInputTitle.trim() || `Part ${nextIdx}`,
      url: cleanUrl,
      storageProvider: 'external_url',
      colorVariantId: scope === 'color' ? activeColor?.id : undefined,
      colorVariantName: scope === 'color' ? activeColor?.name : undefined,
      status: 'ready',
      uploadedAt: Date.now(),
    };
    const next = reindexVideoParts([...currentScopeParts, part]);
    if (scope === 'color' && activeColor) {
      onChangeColorVideoParts(activeColor.id, next);
    } else {
      onChangeProductVideoParts(next);
    }
    setUrlInputValue('');
    setUrlInputTitle('');
    setUrlInputOpen(false);
    onNotify?.(`🎬 "${part.title}" वीडियो लिंक जुड़ गया!`);
  };

  const totalPartsCount =
    productVideoParts.length + (activeColor?.videoParts?.length || 0);

  return (
    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="space-y-0.5">
          <p className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
            <Video className="w-4 h-4 text-[#D81B60]" />
            <span>प्रोडक्ट वीडियो भाग (15–20 मिनट तक, क्रमिक अपलोड)</span>
            {totalPartsCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-900 text-[10px] font-black">
                {totalPartsCount} भाग
              </span>
            )}
          </p>
          <p className="text-[10px] font-bold text-slate-500">
            एक बार में 1 वीडियो भाग चंक होकर सुरक्षित अपलोड होता है (ड्राफ्ट में केवल URL और छोटा थंबनेल सेव होता है)।
          </p>
        </div>

        {/* Scope switcher: Product-level vs Optional Active Color Clip */}
        <div className="inline-flex rounded-lg bg-white border border-slate-300 p-0.5 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setScope('product')}
            className={`min-h-[30px] px-2.5 rounded-md text-[11px] font-extrabold cursor-pointer ${
              scope === 'product'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            प्रोडक्ट ({productVideoParts.length})
          </button>
          {activeColor && (
            <button
              type="button"
              onClick={() => setScope('color')}
              className={`min-h-[30px] px-2.5 rounded-md text-[11px] font-extrabold cursor-pointer ${
                scope === 'color'
                  ? 'bg-[#D81B60] text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              रंग: {activeColor.name} ({activeColor.videoParts?.length || 0})
            </button>
          )}
        </div>
      </div>

      {/* Hidden inputs for primary/next-part and replace flows */}
      <input
        ref={primaryInputRef}
        type="file"
        accept="video/mp4,video/webm,video/quicktime,video/*"
        className="hidden"
        onChange={(ev) => {
          const files = Array.from(ev.target.files || []);
          ev.target.value = '';
          void enqueueVideoFiles(files);
        }}
      />
      <input
        ref={replaceInputRef}
        type="file"
        accept="video/mp4,video/webm,video/quicktime,video/*"
        className="hidden"
        onChange={(ev) => {
          const files = Array.from(ev.target.files || []);
          ev.target.value = '';
          const targetId = replaceTargetIdRef.current || undefined;
          replaceTargetIdRef.current = null;
          if (files[0]) void enqueueVideoFiles([files[0]], targetId);
        }}
      />

      {/* Primary Action Buttons */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => primaryInputRef.current?.click()}
          className="min-h-[36px] px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
        >
          {currentScopeParts.length === 0 ? (
            <>
              <Video className="w-3.5 h-3.5 text-[#FFE500]" />
              <span>मुख्य वीडियो जोड़ें (15–20 मिनट)</span>
            </>
          ) : (
            <>
              <Plus className="w-3.5 h-3.5 text-[#FFE500]" />
              <span>+ अगला भाग जोड़ें (Part {currentScopeParts.length + 1})</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            setUrlInputOpen((prev) => !prev);
            setUrlInputError('');
          }}
          className="min-h-[36px] px-3 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Link2 className="w-3.5 h-3.5 text-teal-700" />
          <span>वीडियो URL जोड़ें</span>
        </button>
      </div>

      {/* Optional External URL Entry */}
      {urlInputOpen && (
        <div className="p-2.5 rounded-xl bg-white border border-slate-300 space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              type="text"
              value={urlInputTitle}
              onChange={(e) => setUrlInputTitle(e.target.value)}
              placeholder={`शीर्षक (जैसे Part ${currentScopeParts.length + 1})`}
              className="h-9 px-2.5 rounded-lg border border-slate-300 text-xs font-semibold"
            />
            <input
              type="url"
              value={urlInputValue}
              onChange={(e) => setUrlInputValue(e.target.value)}
              placeholder="https://... (MP4 या YouTube लिंक)"
              className="sm:col-span-2 h-9 px-2.5 rounded-lg border border-slate-300 text-xs font-semibold"
            />
          </div>
          {urlInputError && (
            <p className="text-[11px] font-bold text-red-700">{urlInputError}</p>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleAddExternalUrl}
              className="min-h-[32px] px-3 rounded-lg bg-teal-700 text-white text-[11px] font-extrabold cursor-pointer"
            >
              लिंक जोड़ें
            </button>
            <button
              type="button"
              onClick={() => setUrlInputOpen(false)}
              className="min-h-[32px] px-3 rounded-lg bg-slate-200 text-slate-800 text-[11px] font-bold cursor-pointer"
            >
              रद्द करें
            </button>
          </div>
        </div>
      )}

      {/* Active Sequential Upload Queue */}
      {queue.length > 0 && (
        <div className="space-y-1.5">
          {queue.map((item) => (
            <div
              key={item.id}
              className="p-2.5 rounded-xl bg-white border border-amber-300 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] font-extrabold text-slate-900 truncate flex items-center gap-1.5">
                    {item.status === 'uploading' && (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D81B60] shrink-0" />
                    )}
                    <span>
                      {item.title} · {item.file.name}
                    </span>
                  </p>
                  <p className="text-[10px] font-bold text-slate-500">
                    {formatVideoSize(item.file.size)} · चंक {item.uploadedChunks}/{item.totalChunks}{' '}
                    {item.status === 'queued'
                      ? '· प्रतीक्षा में'
                      : item.status === 'paused'
                        ? '· रोका गया'
                        : item.status === 'error'
                          ? '· त्रुटि'
                          : `· ${item.progressPercent}%`}
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {(item.status === 'uploading' || item.status === 'paused') &&
                    activeItemIdRef.current === item.id && (
                      <button
                        type="button"
                        onClick={() => {
                          pauseRef.current = !pauseRef.current;
                          setQueue((prev) =>
                            prev.map((q) =>
                              q.id === item.id
                                ? {
                                    ...q,
                                    status: pauseRef.current
                                      ? 'paused'
                                      : 'uploading',
                                  }
                                : q
                            )
                          );
                        }}
                        aria-label={item.status === 'paused' ? 'जारी रखें' : 'रोकें'}
                        className="w-7 h-7 rounded-lg bg-amber-100 text-amber-900 flex items-center justify-center cursor-pointer"
                      >
                        {item.status === 'paused' ? (
                          <Play className="w-3.5 h-3.5" />
                        ) : (
                          <Pause className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}
                  {item.status === 'error' && (
                    <button
                      type="button"
                      onClick={() =>
                        setQueue((prev) =>
                          prev.map((q) =>
                            q.id === item.id
                              ? { ...q, status: 'queued', error: undefined }
                              : q
                          )
                        )
                      }
                      aria-label="दोबारा प्रयास करें"
                      className="px-2 h-7 rounded-lg bg-teal-700 text-white text-[10px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Retry</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (activeItemIdRef.current === item.id) {
                        cancelRef.current = true;
                      } else {
                        setQueue((prev) => prev.filter((q) => q.id !== item.id));
                      }
                    }}
                    aria-label="हटाएँ"
                    className="w-7 h-7 rounded-lg bg-red-50 text-red-700 flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${
                    item.status === 'error'
                      ? 'bg-red-500'
                      : item.status === 'paused'
                        ? 'bg-amber-500'
                        : 'bg-[#D81B60]'
                  }`}
                  style={{ width: `${Math.max(4, item.progressPercent)}%` }}
                />
              </div>
              {item.error && (
                <p className="text-[10px] font-bold text-red-700">{item.error}</p>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Uploaded Parts List */}
      {currentScopeParts.length > 0 && (
        <div className="space-y-1.5">
          {currentScopeParts.map((part, idx) => (
            <div
              key={part.id}
              className="p-2 rounded-xl bg-white border border-slate-200 flex items-center gap-2.5"
            >
              <div className="w-16 h-11 rounded-lg bg-slate-900 overflow-hidden shrink-0 flex items-center justify-center relative">
                {part.posterUrl ? (
                  <img
                    src={part.posterUrl}
                    alt={part.title}
                    className="w-full h-full object-cover"
                    loading="lazy"
                    decoding="async"
                  />
                ) : (
                  <Video className="w-4 h-4 text-[#FFE500]" />
                )}
                {part.durationSec ? (
                  <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/80 text-white text-[9px] font-bold">
                    {formatVideoDuration(part.durationSec)}
                  </span>
                ) : null}
              </div>
              <div className="min-w-0 flex-1">
                {editingPartId === part.id ? (
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={editingPartTitle}
                      onChange={(e) => setEditingPartTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleSavePartTitle(part.id, idx);
                        } else if (e.key === 'Escape') {
                          setEditingPartId(null);
                          setEditingPartTitle('');
                        }
                      }}
                      placeholder={`Part ${idx + 1} नाम लिखें`}
                      autoFocus
                      className="h-7 px-2 rounded-md border border-[#D81B60] text-[11px] font-bold text-slate-900 min-w-0 flex-1"
                    />
                    <button
                      type="button"
                      onClick={() => handleSavePartTitle(part.id, idx)}
                      aria-label="नाम सेव करें"
                      className="w-7 h-7 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingPartId(null);
                        setEditingPartTitle('');
                      }}
                      aria-label="रद्द करें"
                      className="w-7 h-7 rounded-lg bg-slate-200 text-slate-700 flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <>
                    <p className="text-xs font-extrabold text-slate-900 truncate flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span>
                        Part {idx + 1}: {part.title}
                      </span>
                    </p>
                    <p className="text-[10px] font-bold text-slate-500 truncate">
                      {part.sizeBytes ? `${formatVideoSize(part.sizeBytes)} · ` : ''}
                      {part.storageProvider === 'external_url'
                        ? 'बाहरी लिंक'
                        : 'सुरक्षित स्ट्रीम URL'}
                    </p>
                  </>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setEditingPartId(part.id);
                    setEditingPartTitle(part.title || `Part ${idx + 1}`);
                  }}
                  aria-label="नाम बदलें"
                  className="w-7 h-7 rounded-lg bg-pink-50 hover:bg-pink-100 text-[#D81B60] flex items-center justify-center cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => handleMovePart(idx, -1)}
                  aria-label="ऊपर ले जाएँ"
                  className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-35 flex items-center justify-center cursor-pointer"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={idx === currentScopeParts.length - 1}
                  onClick={() => handleMovePart(idx, 1)}
                  aria-label="नीचे ले जाएँ"
                  className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-35 flex items-center justify-center cursor-pointer"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    replaceTargetIdRef.current = part.id;
                    replaceInputRef.current?.click();
                  }}
                  aria-label="बदलें"
                  className="w-7 h-7 rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-800 flex items-center justify-center cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleRemovePart(part.id)}
                  aria-label="हटाएँ"
                  className="w-7 h-7 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 flex items-center justify-center cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
