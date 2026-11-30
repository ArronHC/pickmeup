import React, { useState, useMemo, useEffect, memo } from 'react';
import { getCourierDefinition } from '../services/courierIcons';
import { copyTextReliably } from '../services/smsService';
import {
  HeatmapMetric,
  StatPackageItem,
  WEEKDAY_HEADERS,
  buildCalendarMonthGrid,
  buildWeeksHeatmapGrid,
  computePickupSummary,
  formatDateKey,
  groupItemsByDateKey,
} from '../services/pickupStats';
import BottomSheet from './BottomSheet';
import CourierBadge from './CourierBadge';

interface PickupStatsContentProps {
  packages: StatPackageItem[];
  onCopySuccess?: (code: string) => void;
  isActive?: boolean;
}

interface PickupHeatmapModalProps {
  isOpen: boolean;
  onClose: () => void;
  packages: StatPackageItem[];
  onCopySuccess?: (code: string) => void;
}

type ViewMode = 'calendar' | 'weeks';

const LEVEL_STYLES = [
  'bg-slate-100/90 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400',
  'bg-blue-100 dark:bg-blue-950/80 text-blue-800 dark:text-blue-200',
  'bg-blue-300/90 dark:bg-blue-800/90 text-blue-950 dark:text-blue-100',
  'bg-blue-500 text-white shadow-sm shadow-blue-500/20',
  'bg-indigo-600 text-white shadow-sm shadow-indigo-600/25',
];

const WEEK_BLOCK_STYLES = [
  'bg-slate-100 dark:bg-slate-800/80',
  'bg-blue-200 dark:bg-blue-900/70',
  'bg-blue-400 dark:bg-blue-700',
  'bg-blue-600 dark:bg-blue-500',
  'bg-indigo-700 dark:bg-indigo-400',
];

export const PickupStatsContent: React.FC<PickupStatsContentProps> = memo(({
  packages,
  onCopySuccess,
  isActive = true,
}) => {
  const [viewMode, setViewMode] = useState<ViewMode>('calendar');
  const [metric, setMetric] = useState<HeatmapMetric>('arrival');
  const [monthCursor, setMonthCursor] = useState<{ year: number; month: number }>(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const itemsByDate = useMemo(
    () => groupItemsByDateKey(packages, metric),
    [packages, metric]
  );

  const summary = useMemo(
    () => computePickupSummary(packages, metric),
    [packages, metric]
  );

  // 打开或切换口径时，默认选中今天（若今天有数据）或最近一天有包裹的日期
  useEffect(() => {
    if (!isActive) return;
    const now = new Date();
    setMonthCursor({ year: now.getFullYear(), month: now.getMonth() });
    const todayKey = formatDateKey(now);
    if (itemsByDate.has(todayKey)) {
      setSelectedDate(todayKey);
      return;
    }
    const sortedKeys = Array.from<string>(itemsByDate.keys()).sort((a, b) => b.localeCompare(a));
    setSelectedDate(sortedKeys[0] ?? null);
  }, [isActive, itemsByDate]);

  const calendarGrid = useMemo(
    () => buildCalendarMonthGrid(itemsByDate, monthCursor.year, monthCursor.month),
    [itemsByDate, monthCursor.year, monthCursor.month]
  );

  const weeksGrid = useMemo(
    () => buildWeeksHeatmapGrid(itemsByDate, 12),
    [itemsByDate]
  );

  const now = new Date();
  const isCurrentMonth =
    monthCursor.year === now.getFullYear() && monthCursor.month === now.getMonth();

  const shiftMonth = (delta: number) => {
    setMonthCursor((prev) => {
      const next = new Date(prev.year, prev.month + delta, 1);
      return { year: next.getFullYear(), month: next.getMonth() };
    });
  };

  const resetToCurrentMonth = () => {
    const today = new Date();
    setMonthCursor({ year: today.getFullYear(), month: today.getMonth() });
    const todayKey = formatDateKey(today);
    if (itemsByDate.has(todayKey)) {
      setSelectedDate(todayKey);
    }
  };

  const handleCopyCode = async (id: string, code: string) => {
    const ok = await copyTextReliably(code);
    if (!ok) return;
    setCopiedId(id);
    onCopySuccess?.(code);
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === id ? null : prev));
    }, 1400);
  };

  const selectedPackages = selectedDate ? itemsByDate.get(selectedDate) ?? [] : [];
  const selectedDateDisplay = selectedDate
    ? (() => {
        const [y, m, d] = selectedDate.split('-').map((n) => Number.parseInt(n, 10));
        const currentYear = new Date().getFullYear();
        return y === currentYear ? `${m}月${d}日` : `${y}年${m}月${d}日`;
      })()
    : '';

  return (
    <div className="space-y-4">
        {/* 顶部 KPI 摘要卡片 */}
        <div className="grid grid-cols-3 gap-2.5">
          <div className="p-3 rounded-2xl bg-blue-50/80 dark:bg-blue-950/35 border border-blue-100 dark:border-blue-900/40">
            <div className="text-[11px] font-medium text-blue-600 dark:text-blue-400">
              {metric === 'arrival' ? '今日到达' : '今日已取'}
            </div>
            <div className="mt-1 text-2xl font-bold text-slate-900 dark:text-white leading-none">
              {summary.todayCount}
              <span className="text-xs font-normal text-slate-500 dark:text-slate-400 ml-1">件</span>
            </div>
          </div>

          <div className="p-3 rounded-2xl bg-indigo-50/80 dark:bg-indigo-950/35 border border-indigo-100 dark:border-indigo-900/40">
            <div className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400">
              近 7 天
            </div>
            <div className="mt-1 text-2xl font-bold text-slate-900 dark:text-white leading-none">
              {summary.last7DaysCount}
              <span className="text-xs font-normal text-slate-500 dark:text-slate-400 ml-1">件</span>
            </div>
          </div>

          <div className="p-3 rounded-2xl bg-emerald-50/80 dark:bg-emerald-950/35 border border-emerald-100 dark:border-emerald-900/40">
            <div className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
              累计已取
            </div>
            <div className="mt-1 text-2xl font-bold text-slate-900 dark:text-white leading-none">
              {summary.pickedCount}
              <span className="text-xs font-normal text-slate-500 dark:text-slate-400 ml-0.5">
                /{summary.totalCount}
              </span>
            </div>
          </div>
        </div>

        {/* 视图模式 + 统计口径控制栏 */}
        <div className="flex items-center justify-between gap-2">
          <div className="relative flex-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl flex">
            <div
              className="absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-lg bg-white dark:bg-slate-700 shadow-sm transition-transform duration-200 ease-out"
              style={{
                transform: viewMode === 'weeks' ? 'translateX(100%)' : 'translateX(0%)',
              }}
              aria-hidden="true"
            />
            <button
              type="button"
              onClick={() => setViewMode('calendar')}
              className={`relative z-10 flex-1 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                viewMode === 'calendar'
                  ? 'text-slate-900 dark:text-white'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              月历热力
            </button>
            <button
              type="button"
              onClick={() => setViewMode('weeks')}
              className={`relative z-10 flex-1 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                viewMode === 'weeks'
                  ? 'text-slate-900 dark:text-white'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              12周总览
            </button>
          </div>

          <button
            type="button"
            onClick={() =>
              setMetric((prev) => (prev === 'arrival' ? 'picked' : 'arrival'))
            }
            className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1 active-scale flex-shrink-0"
          >
            <span>{metric === 'arrival' ? '到达' : '已取'}</span>
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 20 20"
              fill="currentColor"
              className="w-3.5 h-3.5 text-blue-500"
            >
              <path
                fillRule="evenodd"
                d="M13.2 2.24a.75.75 0 00.04 1.06l2.1 1.95H6.75a.75.75 0 000 1.5h8.59l-2.1 1.95a.75.75 0 101.02 1.1l3.5-3.25a.75.75 0 000-1.1l-3.5-3.25a.75.75 0 00-1.06.04zm-6.4 8a.75.75 0 00-1.06-.04l-3.5 3.25a.75.75 0 000 1.1l3.5 3.25a.75.75 0 101.02-1.1l-2.1-1.95h8.59a.75.75 0 000-1.5H4.66l2.1-1.95a.75.75 0 00.04-1.06z"
                clipRule="evenodd"
              />
            </svg>
          </button>
        </div>

        {/* 热力图主面板 */}
        <div className="p-3.5 rounded-2xl bg-slate-50/90 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
          {viewMode === 'calendar' ? (
            <div className="animate-fade-in">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-slate-900 dark:text-white">
                    {monthCursor.year}年{monthCursor.month + 1}月
                  </span>
                  {!isCurrentMonth && (
                    <button
                      type="button"
                      onClick={resetToCurrentMonth}
                      className="px-2 py-0.5 rounded-md bg-blue-100 dark:bg-blue-900/50 text-[11px] font-semibold text-blue-600 dark:text-blue-300 active-scale"
                    >
                      本月
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => shiftMonth(-1)}
                    aria-label="上个月"
                    className="w-7 h-7 rounded-lg bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 active-scale"
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    onClick={() => shiftMonth(1)}
                    aria-label="下个月"
                    className="w-7 h-7 rounded-lg bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 active-scale"
                  >
                    ›
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-7 gap-1.5 mb-1.5">
                {WEEKDAY_HEADERS.map((label) => (
                  <div
                    key={label}
                    className="text-center text-[11px] font-medium text-slate-400 dark:text-slate-500"
                  >
                    {label}
                  </div>
                ))}
              </div>

              <div className="space-y-1.5">
                {calendarGrid.map((week, wIdx) => (
                  <div key={wIdx} className="grid grid-cols-7 gap-1.5">
                    {week.map((cell) => {
                      const isSelected = selectedDate === cell.dateKey;
                      const hasItems = cell.count > 0;
                      const baseColor = cell.isCurrentMonth
                        ? LEVEL_STYLES[cell.level]
                        : 'bg-transparent text-slate-300 dark:text-slate-600';

                      return (
                        <button
                          key={cell.dateKey}
                          type="button"
                          disabled={!hasItems}
                          onClick={() =>
                            hasItems &&
                            setSelectedDate(isSelected ? null : cell.dateKey)
                          }
                          aria-label={`${cell.dateKey} ${cell.count} 个包裹`}
                          className={`relative h-10 rounded-xl flex flex-col items-center justify-center transition-all duration-150 ${baseColor} ${
                            hasItems ? 'cursor-pointer active-scale' : 'cursor-default'
                          } ${
                            isSelected
                              ? 'ring-2 ring-slate-900 dark:ring-white scale-[1.03]'
                              : cell.isToday
                                ? 'ring-2 ring-blue-500/80'
                                : ''
                          }`}
                        >
                          <span className="text-xs font-semibold leading-none">
                            {cell.dayOfMonth}
                          </span>
                          {hasItems && (
                            <span
                              className={`mt-1 text-[9px] font-bold leading-none ${
                                cell.level >= 3
                                  ? 'text-white/95'
                                  : 'text-blue-600 dark:text-blue-300'
                              }`}
                            >
                              {cell.count}件
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="animate-fade-in">
              {/* 12 列自适应铺满容器，月份标题与格子同网格 1:1 对齐 */}
              <div className="flex items-start gap-2">
                <div className="flex flex-col pt-5 gap-1 flex-shrink-0">
                  {WEEKDAY_HEADERS.map((label, idx) => (
                    <div
                      key={label}
                      className="h-4 flex items-center justify-end text-[10px] text-slate-400 dark:text-slate-500 w-3"
                    >
                      {idx % 2 === 0 ? label : ''}
                    </div>
                  ))}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="grid grid-cols-12 gap-1 mb-1 h-4">
                    {weeksGrid.columns.map((_, colIdx) => {
                      const marker = weeksGrid.monthMarkers.find(
                        (item) => item.colIndex === colIdx
                      );
                      return (
                        <div
                          key={colIdx}
                          className="text-[10px] font-medium text-slate-400 dark:text-slate-500 leading-none whitespace-nowrap overflow-visible"
                        >
                          {marker ? marker.label : ''}
                        </div>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-12 gap-1">
                    {weeksGrid.columns.map((column, colIdx) => (
                      <div key={colIdx} className="flex flex-col gap-1">
                        {column.map((cell) => {
                          if (cell.isFuture) {
                            return (
                              <div
                                key={cell.dateKey}
                                className="h-4 rounded-[4px] bg-slate-100/40 dark:bg-slate-800/30"
                              />
                            );
                          }

                          const isSelected = selectedDate === cell.dateKey;
                          const hasItems = cell.count > 0;
                          return (
                            <button
                              key={cell.dateKey}
                              type="button"
                              disabled={!hasItems}
                              onClick={() =>
                                hasItems &&
                                setSelectedDate(isSelected ? null : cell.dateKey)
                              }
                              aria-label={`${cell.dateKey} ${cell.count} 个包裹`}
                              className={`h-4 rounded-[4px] transition-transform duration-150 ${
                                WEEK_BLOCK_STYLES[cell.level]
                              } ${hasItems ? 'cursor-pointer active-scale' : 'cursor-default'} ${
                                isSelected
                                  ? 'ring-2 ring-slate-900 dark:ring-white scale-110'
                                  : cell.isToday
                                    ? 'ring-1 ring-blue-500'
                                    : ''
                              }`}
                            />
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 色阶图例 */}
          <div className="flex items-center justify-between mt-3 pt-2.5 border-t border-slate-200/60 dark:border-slate-700/60">
            <span className="text-[11px] text-slate-400 dark:text-slate-500">
              {summary.peakDay
                ? `单日峰值 ${summary.peakDay.count} 件`
                : '点按有数据的日期可查看明细'}
            </span>
            <div className="flex items-center gap-1">
              <span className="text-[10px] text-slate-400 dark:text-slate-500 mr-0.5">少</span>
              {WEEK_BLOCK_STYLES.map((cls, idx) => (
                <div key={idx} className={`w-3 h-3 rounded-[3px] ${cls}`} />
              ))}
              <span className="text-[10px] text-slate-400 dark:text-slate-500 ml-0.5">多</span>
            </div>
          </div>
        </div>

        {/* 当日包裹明细面板 */}
        {selectedDate && selectedPackages.length > 0 && (
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700 shadow-sm animate-fade-in">
            <div className="flex items-center justify-between mb-2.5">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                {selectedDateDisplay} · {selectedPackages.length} 个包裹
              </span>
              <button
                type="button"
                onClick={() => setSelectedDate(null)}
                aria-label="收起当日明细"
                className="text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 px-1.5"
              >
                收起
              </button>
            </div>

            <div className="space-y-2 max-h-44 overflow-y-auto no-scrollbar">
              {selectedPackages.map((pkg) => {
                const isPicked = pkg.status === 'picked';
                const isCopied = copiedId === pkg.id;
                return (
                  <div
                    key={pkg.id}
                    className="flex items-center gap-2.5 p-2 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-100 dark:border-slate-800"
                  >
                    <CourierBadge courier={pkg.courier} size="sm" />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleCopyCode(pkg.id, pkg.pickupCode)}
                          className={`font-mono text-xs font-bold active-scale ${
                            isCopied
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          {isCopied ? `${pkg.pickupCode} · 已复制` : pkg.pickupCode}
                        </button>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                            isPicked
                              ? 'bg-emerald-100/80 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                              : 'bg-blue-100/80 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300'
                          }`}
                        >
                          {isPicked ? '已取' : '待取'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {pkg.location}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 快递品牌分布 */}
        {summary.topCouriers.length > 0 && (
          <div className="p-3.5 rounded-2xl bg-slate-50/90 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
            <div className="text-xs font-bold text-slate-800 dark:text-slate-100 mb-2.5">
              常用快递分布
            </div>
            <div className="space-y-2.5">
              {summary.topCouriers.map((item) => {
                const meta = getCourierDefinition(item.courier);
                const percent = Math.round(item.ratio * 100);
                return (
                  <div key={item.courier} className="flex items-center gap-2.5">
                    <CourierBadge courier={item.courier} size="sm" />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="font-semibold text-slate-700 dark:text-slate-200 truncate">
                          {item.courier}
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {item.count} 件 ({percent}%)
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-200/80 dark:bg-slate-700 overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${Math.max(percent, 6)}%`,
                            backgroundColor: meta.accentColor,
                          }}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
    </div>
  );
});

const PickupHeatmapModal: React.FC<PickupHeatmapModalProps> = ({
  isOpen,
  onClose,
  packages,
  onCopySuccess,
}) => {
  return (
    <BottomSheet isOpen={isOpen} onClose={onClose} maxHeightClass="max-h-[92vh]">
      <div className="px-5 pb-3 flex items-center justify-between border-b border-slate-100 dark:border-slate-800/80">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white tracking-tight">
            取件频次热力图
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            近 12 周与月历取件统计 · 含历史归档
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
      <div className="flex-1 overflow-y-auto px-5 py-4 no-scrollbar">
        <PickupStatsContent
          packages={packages}
          onCopySuccess={onCopySuccess}
          isActive={isOpen}
        />
      </div>
    </BottomSheet>
  );
};

export default memo(PickupHeatmapModal);
