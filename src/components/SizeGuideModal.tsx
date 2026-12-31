import React, { useEffect, useState } from 'react';
import { ArrowLeft, Ruler } from 'lucide-react';
import { Product, SizeChartRow } from '../types';
import {
  COMPLETE_SIZE_CHARTS,
  CompleteSizeChartKey,
  inferSizeChartKey,
} from '../utils/colorAndSizeCharts';

interface SizeGuideModalProps {
  isOpen: boolean;
  rows: SizeChartRow[];
  note: string;
  product?: Product;
  onClose: () => void;
}

const CHART_TAB_KEYS: CompleteSizeChartKey[] = [
  'kids_clothing',
  'adults_topwear',
  'adults_bottomwear',
  'kids_footwear',
  'adults_footwear',
];

function convertInchesTextToCm(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '—') return trimmed || '—';
  // Convert any numeric value (including ranges like "36–38" or "36-38") from inches to cm
  return trimmed.replace(/\d+(\.\d+)?/g, (match) => {
    const val = Number(match);
    if (!Number.isFinite(val)) return match;
    return String(Math.round(val * 2.54));
  });
}

export const SizeGuideModal: React.FC<SizeGuideModalProps> = ({
  isOpen,
  rows,
  note,
  product,
  onClose,
}) => {
  const [unit, setUnit] = useState<'in' | 'cm'>('in');
  const [activeChartKey, setActiveChartKey] =
    useState<CompleteSizeChartKey>('adults_topwear');

  useEffect(() => {
    if (!isOpen) return;
    if (product) {
      const detected = inferSizeChartKey(
        product.sizes || [],
        product.primaryCategory,
        product.title
      );
      setActiveChartKey(detected === 'free' ? 'adults_topwear' : detected);
    } else {
      setActiveChartKey('adults_topwear');
    }
  }, [isOpen, product]);

  if (!isOpen) return null;

  const activeChart = COMPLETE_SIZE_CHARTS[activeChartKey];
  const displayRows =
    activeChart?.rows && activeChart.rows.length > 0 ? activeChart.rows : rows;
  const isFootwear = Boolean(activeChart?.isFootwear);
  const effectiveNote = activeChart?.noteHi || note;

  return (
    <div
      role="region"
      aria-label="Size Guide Chart"
      className="fixed inset-0 z-[70] w-full max-w-full min-h-screen bg-white flex flex-col overflow-x-hidden box-border"
    >
      <div className="sticky top-0 z-30 w-full bg-[#2874F0] text-white px-2.5 sm:px-6 py-2 flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={onClose}
          className="pointer-events-auto relative z-30 min-h-[44px] px-3 rounded-xl bg-white/15 active:bg-white/25 text-white font-extrabold text-sm inline-flex items-center gap-1.5 shrink-0 cursor-pointer touch-manipulation"
        >
          <ArrowLeft className="w-4 h-4 shrink-0" />
          <span>वापस जाएं</span>
        </button>
        <div className="flex items-center gap-1.5 min-w-0">
          <Ruler className="w-4 h-4 text-[#FFE500] shrink-0" />
          <h3 className="font-display font-bold text-sm sm:text-base truncate">
            Size Guide ({activeChart.labelEn})
          </h3>
        </div>
      </div>

      <div className="flex-1 w-full max-w-2xl mx-auto overflow-y-auto overflow-x-hidden px-2.5 sm:px-6 py-4 space-y-4 box-border">
        {/* Complete Kids & Adults Clothing + Footwear Chart Switcher */}
        <div className="flex flex-wrap gap-1.5">
          {CHART_TAB_KEYS.map((key) => {
            const chart = COMPLETE_SIZE_CHARTS[key];
            const active = activeChartKey === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setActiveChartKey(key)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer touch-manipulation ${
                  active
                    ? 'bg-[#2874F0] text-white border-[#2874F0]'
                    : 'bg-[#FFFDF9] text-[#4E342E] border-[#E7DFD6] hover:border-[#2874F0]'
                }`}
              >
                {chart.labelHi}
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold text-[#5D4037]">
            {activeChart.labelHi}
          </p>
          {!isFootwear && (
            <div className="inline-flex rounded-lg border border-[#D6C9BC] overflow-hidden text-xs font-bold shrink-0">
              <button
                type="button"
                onClick={() => setUnit('in')}
                className={`px-3 py-1 ${
                  unit === 'in'
                    ? 'bg-[#3E2723] text-[#FACC15]'
                    : 'bg-[#FFFDF9] text-[#5D4037]'
                }`}
              >
                Inches
              </button>
              <button
                type="button"
                onClick={() => setUnit('cm')}
                className={`px-3 py-1 ${
                  unit === 'cm'
                    ? 'bg-[#3E2723] text-[#FACC15]'
                    : 'bg-[#FFFDF9] text-[#5D4037]'
                }`}
              >
                CM
              </button>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-[#E7DFD6] overflow-x-auto">
          <table className="w-full text-xs sm:text-sm text-left tabular-nums">
            <thead className="bg-[#F7F3EE] text-[#3E2723] font-bold">
              {isFootwear ? (
                <tr>
                  <th className="px-3 py-2.5">Footwear Size</th>
                  <th className="px-3 py-2.5">Foot Length (cm)</th>
                  <th className="px-3 py-2.5">Foot Length (inches)</th>
                </tr>
              ) : (
                <tr>
                  <th className="px-3 py-2.5">Size</th>
                  <th className="px-3 py-2.5">
                    Chest ({unit === 'in' ? 'in' : 'cm'})
                  </th>
                  <th className="px-3 py-2.5">
                    Length ({unit === 'in' ? 'in' : 'cm'})
                  </th>
                  <th className="px-3 py-2.5">
                    Waist ({unit === 'in' ? 'in' : 'cm'})
                  </th>
                </tr>
              )}
            </thead>
            <tbody className="divide-y divide-[#E7DFD6] bg-[#FFFDF9]">
              {displayRows.map((row, idx) => {
                const footRow = row as SizeChartRow & {
                  footLengthCm?: string;
                  footLengthIn?: string;
                };
                const isProductSize = Boolean(
                  product?.sizes?.some(
                    (s) => s.toLowerCase() === row.size.toLowerCase()
                  )
                );
                return (
                  <tr
                    key={`${row.size}-${idx}`}
                    className={isProductSize ? 'bg-blue-50/50' : ''}
                  >
                    <td className="px-3 py-2.5 font-bold text-[#231713]">
                      {row.size}
                    </td>
                    {isFootwear ? (
                      <>
                        <td className="px-3 py-2.5 text-[#4E342E]">
                          {footRow.footLengthCm || '—'}
                        </td>
                        <td className="px-3 py-2.5 text-[#4E342E]">
                          {footRow.footLengthIn || '—'}
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="px-3 py-2.5 text-[#4E342E]">
                          {unit === 'in'
                            ? row.chestIn || '—'
                            : convertInchesTextToCm(row.chestIn)}
                        </td>
                        <td className="px-3 py-2.5 text-[#4E342E]">
                          {unit === 'in'
                            ? row.lengthIn || '—'
                            : convertInchesTextToCm(row.lengthIn)}
                        </td>
                        <td className="px-3 py-2.5 text-[#4E342E]">
                          {unit === 'in'
                            ? row.waistIn || '—'
                            : convertInchesTextToCm(row.waistIn)}
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {effectiveNote && (
          <p className="text-xs text-[#795548] bg-[#F7F3EE] rounded-lg px-3 py-2 border border-[#E7DFD6]">
            {effectiveNote}
          </p>
        )}
      </div>
    </div>
  );
};
