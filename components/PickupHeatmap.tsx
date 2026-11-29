import React, { useState, useMemo, useRef, useEffect, memo } from 'react';
import { PackageData } from '../types';

interface PickupHeatmapModalProps {
  isOpen: boolean;
  onClose: () => void;
  packages: PackageData[];
}

interface HeatmapCell {
  date: Date;
  count: number;
}

const WEEKS = 16;
const DAY_LABELS = ['一', '', '三', '', '五', '', '日'] as const;
const LEVEL_THRESHOLDS = [0, 1, 2, 3, 4] as const;

const LEVEL_COLORS_LIGHT = [
  'bg-slate-100',
  'bg-blue-100',
  'bg-blue-300',
  'bg-blue-500',
  'bg-blue-700',
];
const LEVEL_COLORS_DARK = [
  'dark:bg-slate-800',
  'dark:bg-blue-950',
  'dark:bg-blue-800',
  'dark:bg-blue-600',
  'dark:bg-blue-400',
];

const MONTH_NAMES = [
  '1月',
  '2月',
  '3月',
  '4月',
  '5月',
  '6月',
  '7月',
  '8月',
  '9月',
  '10月',
  '11月',
  '12月',
];

const getLevel = (count: number): number => {
  if (count >= 4) return 4;
  if (count >= 3) return 3;
  if (count >= 2) return 2;
  if (count >= 1) return 1;
  return 0;
};

const formatDateKey = (date: Date): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const getPackageArrivalTimestamp = (pkg: PackageData): number => {
  if (typeof pkg.sourceTimestamp === 'number' && Number.isFinite(pkg.sourceTimestamp)) {
    return pkg.sourceTimestamp;
  }
  const parsed = Date.parse(pkg.timestamp);
  if (Number.isFinite(parsed)) {
    return parsed;
  }
  return pkg.createdAt;
};

const PickupHeatmapModal: React.FC<PickupHeatmapModalProps> = ({
  isOpen,
  onClose,
  packages,
}) => {
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) {
      setSelectedDate(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!selectedDate) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(event.target as Node)) {
        setSelectedDate(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [selectedDate]);

  const packagesMap = useMemo(() => {
    const map = new Map<string, PackageData[]>();
    for (const pkg of packages) {
      const timestamp = getPackageArrivalTimestamp(pkg);
      if (!Number.isFinite(timestamp)) continue;
      const key = formatDateKey(new Date(timestamp));
      const existing = map.get(key);
      if (existing) {
        existing.push(pkg);
      } else {
        map.set(key, [pkg]);
      }
    }
    return map;
  }, [packages]);

  const { grid, monthLabels, totalCount } = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const dayOfWeek = today.getDay();
    const endDate = new Date(today);
    endDate.setDate(today.getDate() + (7 - (dayOfWeek === 0 ? 7 : dayOfWeek)));

    const startDate = new Date(endDate);
    startDate.setDate(endDate.getDate() - WEEKS * 7 + 1);

    const columns: (HeatmapCell | null)[][] = [];
    const months: { label: string; colIndex: number }[] = [];
    let lastMonth = -1;

    const cursor = new Date(startDate);
    let weekCol: (HeatmapCell | null)[] = Array.from({ length: 7 }, () => null);

    while (cursor <= endDate) {
      const jsDay = cursor.getDay();
      const dayIndex = jsDay === 0 ? 6 : jsDay - 1;

      if (dayIndex === 0 && weekCol.some((cell) => cell !== null)) {
        columns.push(weekCol);
        weekCol = Array.from({ length: 7 }, () => null);
      }

      const currentMonth = cursor.getMonth();
      if (currentMonth !== lastMonth) {
        months.push({ label: MONTH_NAMES[currentMonth], colIndex: columns.length });
        lastMonth = currentMonth;
      }

      const key = formatDateKey(cursor);
      weekCol[dayIndex] = {
        date: new Date(cursor),
        count: packagesMap.get(key)?.length ?? 0,
      };
      cursor.setDate(cursor.getDate() + 1);
    }

    if (weekCol.some((cell) => cell !== null)) {
      columns.push(weekCol);
    }

    return {
      grid: columns,
      monthLabels: months,
      totalCount: packages.length,
    };
  }, [packages.length, packagesMap]);

  if (!isOpen) return null;

  const selectedPackages = selectedDate ? packagesMap.get(selectedDate) || [] : [];
  const selectedDateDisplay = selectedDate
    ? (() => {
        const [, month, day] = selectedDate.split('-').map((n) => Number.parseInt(n, 10));
        return `${month}月${day}日`;
      })()
    : '';

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <div
        className="absolute inset-0 bg-black/45 dark:bg-black/65 animate-fade-in"
        onClick={onClose}
      />

      <div className="relative w-full max-w-lg sheet-surface rounded-t-[24px] shadow-2xl pb-safe animate-sheet-up">
        <div className="flex justify-center pt-3 pb-2" onClick={onClose}>
          <div className="w-10 h-1 bg-slate-300 dark:bg-slate-700 rounded-full" />
        </div>

        <div className="px-5 pb-4 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">取件频次统计</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              近 16 周按到达日期分布 · 共 {totalCount} 个包裹
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭统计弹窗"
            className="w-8 h-8 flex items-center justify-center rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-300 active-scale"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 20 20"
              fill="currentColor"
              className="w-5 h-5"
            >
              <path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" />
            </svg>
          </button>
        </div>

        <div className="px-5 pb-6">
          <div className="flex ml-6 mb-1.5 overflow-x-auto no-scrollbar">
            {(() => {
              const totalCols = grid.length;
              const colWidth = 15;
              const items: React.ReactNode[] = [];
              for (let index = 0; index < monthLabels.length; index += 1) {
                const left = monthLabels[index].colIndex * colWidth;
                const nextLeft =
                  index + 1 < monthLabels.length
                    ? monthLabels[index + 1].colIndex * colWidth
                    : totalCols * colWidth;
                const width = nextLeft - left;
                items.push(
                  <div
                    key={monthLabels[index].label + monthLabels[index].colIndex}
                    className="text-[10px] text-slate-400 dark:text-slate-500 leading-none"
                    style={{ width: `${width}px`, flexShrink: 0 }}
                  >
                    {width >= 26 ? monthLabels[index].label : ''}
                  </div>
                );
              }
              return items;
            })()}
          </div>

          <div className="flex">
            <div className="flex flex-col mr-1.5 flex-shrink-0" style={{ gap: '3px' }}>
              {DAY_LABELS.map((label, index) => (
                <div
                  key={index}
                  className="text-[9px] text-slate-400 dark:text-slate-500 leading-none flex items-center justify-end"
                  style={{ width: '14px', height: '12px' }}
                >
                  {label}
                </div>
              ))}
            </div>

            <div className="flex overflow-x-auto no-scrollbar" style={{ gap: '3px' }}>
              {grid.map((col, colIdx) => (
                <div key={colIdx} className="flex flex-col" style={{ gap: '3px' }}>
                  {col.map((cell, rowIdx) => {
                    if (!cell) {
                      return <div key={rowIdx} style={{ width: '12px', height: '12px' }} />;
                    }

                    const level = getLevel(cell.count);
                    const dateKey = formatDateKey(cell.date);
                    const isSelected = selectedDate === dateKey;
                    const hasPackages = cell.count > 0;

                    return (
                      <button
                        type="button"
                        key={rowIdx}
                        disabled={!hasPackages}
                        onClick={
                          hasPackages
                            ? () => setSelectedDate(isSelected ? null : dateKey)
                            : undefined
                        }
                        aria-label={`${dateKey} ${cell.count} 个包裹`}
                        className={`rounded-[3px] ${LEVEL_COLORS_LIGHT[level]} ${LEVEL_COLORS_DARK[level]} ${
                          hasPackages ? 'cursor-pointer' : 'cursor-default'
                        } ${isSelected ? 'ring-2 ring-slate-900 dark:ring-white' : ''}`}
                        style={{ width: '12px', height: '12px' }}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end mt-3 gap-1">
            <span className="text-[10px] text-slate-400 dark:text-slate-500 mr-1">少</span>
            {LEVEL_THRESHOLDS.map((_, index) => (
              <div
                key={index}
                className={`rounded-[3px] ${LEVEL_COLORS_LIGHT[index]} ${LEVEL_COLORS_DARK[index]}`}
                style={{ width: '10px', height: '10px' }}
              />
            ))}
            <span className="text-[10px] text-slate-400 dark:text-slate-500 ml-1">多</span>
          </div>

          {selectedDate && selectedPackages.length > 0 && (
            <div
              ref={popoverRef}
              className="mt-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200/70 dark:border-slate-700"
            >
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  {selectedDateDisplay} · {selectedPackages.length} 个包裹
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedDate(null)}
                  aria-label="关闭当日详情"
                  className="w-5 h-5 flex items-center justify-center rounded-full text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  ×
                </button>
              </div>
              <div className="space-y-1.5 max-h-36 overflow-y-auto no-scrollbar">
                {selectedPackages.map((pkg) => (
                  <div key={pkg.id} className="flex items-center gap-2 text-xs">
                    <span className="font-mono font-semibold text-slate-900 dark:text-white">
                      {pkg.pickupCode}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400 truncate flex-1">
                      {pkg.location}
                    </span>
                    {(pkg.status === 'picked' || pkg.isPickedUp) && (
                      <span className="flex-shrink-0 text-[10px] text-emerald-600 dark:text-emerald-400 font-medium">
                        已取
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default memo(PickupHeatmapModal);
