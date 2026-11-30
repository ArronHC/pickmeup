import React, { useRef, useState, useEffect, memo, useCallback } from 'react';
import { PackageData } from '../types';
import { getCourierDefinition, getCourierDisplayLabel } from '../services/courierIcons';
import { copyTextReliably } from '../services/smsService';
import CourierBadge from './CourierBadge';

interface PackageCardProps {
  pkg: PackageData;
  index?: number;
  onToggleStatus: (id: string) => void;
  onDelete: (id: string) => void;
  onEdit: (pkg: PackageData) => void;
  onCopySuccess?: (code: string) => void;
  selectionMode?: boolean;
  selected?: boolean;
  onToggleSelect?: (id: string) => void;
}

const formatPackageDate = (timestamp: string): string => {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const isSameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  const timeStr = `${date.getHours().toString().padStart(2, '0')}:${date
    .getMinutes()
    .toString()
    .padStart(2, '0')}`;

  if (isSameDay) {
    return `今天 ${timeStr}`;
  }
  return `${date.getMonth() + 1}月${date.getDate()}日 ${timeStr}`;
};

const formatExpiresAt = (expiresAt: number): string => {
  const date = new Date(expiresAt);
  return `${date.getMonth() + 1}月${date.getDate()}日 ${date
    .getHours()
    .toString()
    .padStart(2, '0')}:${date.getMinutes().toString().padStart(2, '0')}`;
};

const PackageCard: React.FC<PackageCardProps> = ({
  pkg,
  index = 0,
  onToggleStatus,
  onDelete,
  onEdit,
  onCopySuccess,
  selectionMode = false,
  selected = false,
  onToggleSelect,
}) => {
  const formattedDate = formatPackageDate(pkg.timestamp);
  const formattedExpiresAt = pkg.expiresAt ? formatExpiresAt(pkg.expiresAt) : null;
  const [copied, setCopied] = useState(false);
  const [copyPulseKey, setCopyPulseKey] = useState(0);
  const [showOriginal, setShowOriginal] = useState(false);
  const [isExiting, setIsExiting] = useState(false);
  const copyTimer = useRef<number | null>(null);
  const exitTimer = useRef<number | null>(null);
  const courierMeta = getCourierDefinition(pkg.courier);
  const courierLabel = getCourierDisplayLabel(pkg.courier);
  const isPicked = pkg.status === 'picked' || pkg.isPickedUp;

  useEffect(() => {
    setIsExiting(false);
    return () => {
      if (copyTimer.current) {
        window.clearTimeout(copyTimer.current);
      }
      if (exitTimer.current) {
        window.clearTimeout(exitTimer.current);
      }
    };
  }, [pkg.id, pkg.status]);

  const handleCopy = useCallback(async () => {
    const ok = await copyTextReliably(pkg.pickupCode);
    if (!ok) return;

    setCopied(true);
    setCopyPulseKey((prev) => prev + 1);
    onCopySuccess?.(pkg.pickupCode);

    if (copyTimer.current) {
      window.clearTimeout(copyTimer.current);
    }
    copyTimer.current = window.setTimeout(() => setCopied(false), 1600);
  }, [pkg.pickupCode, onCopySuccess]);

  const handleToggleSelect = useCallback(() => {
    onToggleSelect?.(pkg.id);
  }, [onToggleSelect, pkg.id]);

  const handleToggleStatusClick = useCallback(() => {
    if (isExiting) return;
    setIsExiting(true);
    exitTimer.current = window.setTimeout(() => {
      onToggleStatus(pkg.id);
    }, 190);
  }, [isExiting, onToggleStatus, pkg.id]);

  const handleDeleteClick = useCallback(() => {
    onDelete(pkg.id);
  }, [onDelete, pkg.id]);

  const handleEditClick = useCallback(() => {
    onEdit(pkg);
  }, [onEdit, pkg]);

  const enterDelayMs = Math.min(index, 5) * 28;

  return (
    <article
      style={!isExiting ? { animationDelay: `${enterDelayMs}ms` } : undefined}
      className={`relative overflow-hidden rounded-[22px] glass-card border mb-3.5 transition-all duration-200 ${
        isExiting ? 'animate-card-exit' : 'animate-card-enter'
      } ${
        selected
          ? 'border-blue-500 ring-2 ring-blue-500/20 shadow-md shadow-blue-500/10'
          : 'border-slate-200/80 dark:border-slate-800/90 shadow-[0_2px_12px_rgba(15,23,42,0.05)] dark:shadow-[0_4px_16px_rgba(0,0,0,0.3)]'
      } ${isPicked ? 'opacity-80 bg-slate-50/90 dark:bg-slate-900/60' : ''}`}
    >
      {/* 顶部柔和品牌微光 */}
      {!isPicked && (
        <div
          className="absolute inset-x-0 top-0 h-14 pointer-events-none opacity-60 dark:opacity-25"
          style={{
            background: `linear-gradient(120deg, ${courierMeta.accentColor}1A 0%, transparent 65%)`,
          }}
          aria-hidden="true"
        />
      )}

      {/* 左侧品牌强调条 */}
      <div
        className="absolute left-0 top-3 bottom-3 w-1 rounded-r-full"
        style={{ backgroundColor: isPicked ? '#94A3B8' : courierMeta.accentColor }}
        aria-hidden="true"
      />

      <div className="relative pl-4 pr-3.5 py-3.5">
        <div className="flex items-start gap-3">
          {selectionMode && (
            <button
              type="button"
              onClick={handleToggleSelect}
              className="mt-1.5 flex-shrink-0 active-scale"
              aria-label={selected ? '取消选择' : '选择'}
            >
              <div
                className={`w-5 h-5 rounded-full border-2 flex items-center justify-center transition-colors duration-150 ${
                  selected
                    ? 'bg-blue-600 border-blue-600 text-white'
                    : 'border-slate-300 dark:border-slate-600'
                }`}
              >
                {selected && (
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    className="w-3.5 h-3.5"
                  >
                    <path
                      fillRule="evenodd"
                      d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z"
                      clipRule="evenodd"
                    />
                  </svg>
                )}
              </div>
            </button>
          )}

          <div className="flex-1 min-w-0">
            {/* 头部：快递图标 + 品牌 + 时间 + 已取件按钮 */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <CourierBadge courier={pkg.courier} size="md" />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[13.5px] font-bold text-slate-800 dark:text-slate-100 truncate">
                      {courierLabel}
                    </span>
                    {isPicked && formattedExpiresAt && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-amber-100/90 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 font-medium flex-shrink-0">
                        {formattedExpiresAt} 过期
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-400 dark:text-slate-500">
                    {formattedDate}
                  </div>
                </div>
              </div>

              {!selectionMode && (
                <button
                  type="button"
                  onClick={handleToggleStatusClick}
                  aria-label={isPicked ? '恢复为待取件' : '标记为已取件'}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1 active-scale flex-shrink-0 transition-colors duration-150 ${
                    isPicked
                      ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
                      : 'bg-gradient-to-r from-emerald-500 to-teal-500 text-white shadow-sm shadow-emerald-500/25'
                  }`}
                >
                  {isPicked ? (
                    <>
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        viewBox="0 0 20 20"
                        fill="currentColor"
                        className="w-3.5 h-3.5"
                      >
                        <path
                          fillRule="evenodd"
                          d="M7.793 2.232a.75.75 0 01-.025 1.06L3.622 7.25h10.003a5.375 5.375 0 010 10.75H10.75a.75.75 0 010-1.5h2.875a3.875 3.875 0 000-7.75H3.622l4.146 3.957a.75.75 0 01-1.036 1.085l-5.5-5.25a.75.75 0 010-1.085l5.5-5.25a.75.75 0 011.06.025z"
                          clipRule="evenodd"
                        />
                      </svg>
                      恢复
                    </>
                  ) : (
                    <>
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        viewBox="0 0 20 20"
                        fill="currentColor"
                        className="w-3.5 h-3.5"
                      >
                        <path
                          fillRule="evenodd"
                          d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z"
                          clipRule="evenodd"
                        />
                      </svg>
                      已取件
                    </>
                  )}
                </button>
              )}
            </div>

            {/* 核心取件码票券区（点击整块可靠复制 + 脉冲高亮动画） */}
            <button
              key={copyPulseKey}
              type="button"
              onClick={handleCopy}
              aria-label={`复制取件码 ${pkg.pickupCode}`}
              className={`mt-3 w-full text-left px-3.5 py-2.5 rounded-2xl border transition-all duration-200 flex items-center justify-between gap-2 active-scale ${
                copyPulseKey > 0 ? 'animate-copy-pulse' : ''
              } ${
                copied
                  ? 'bg-emerald-50/90 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700/70'
                  : 'bg-slate-50/90 dark:bg-slate-800/75 border-dashed border-slate-200 dark:border-slate-700/80 hover:border-blue-300 dark:hover:border-blue-700'
              }`}
            >
              <div className="min-w-0">
                <div className="text-[10px] font-medium text-slate-400 dark:text-slate-500 uppercase tracking-wider">
                  {copied ? '已写入剪贴板' : '取件码 · 轻触复制'}
                </div>
                <div
                  className={`text-[27px] leading-tight font-bold font-mono tracking-wider truncate select-none ${
                    isPicked
                      ? 'text-slate-400 dark:text-slate-500 line-through decoration-2'
                      : copied
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : 'text-slate-900 dark:text-white'
                  }`}
                >
                  {pkg.pickupCode}
                </div>
              </div>

              <span
                className={`px-2.5 py-1.5 rounded-xl text-[11px] font-semibold flex items-center gap-1 flex-shrink-0 transition-colors duration-150 ${
                  copied
                    ? 'bg-emerald-500 text-white shadow-sm'
                    : 'bg-white dark:bg-slate-700 text-slate-600 dark:text-slate-200 shadow-sm border border-slate-200/60 dark:border-slate-600/60'
                }`}
              >
                {copied ? (
                  <>
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 20 20"
                      fill="currentColor"
                      className="w-3.5 h-3.5"
                    >
                      <path
                        fillRule="evenodd"
                        d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z"
                        clipRule="evenodd"
                      />
                    </svg>
                    已复制
                  </>
                ) : (
                  <>
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 20 20"
                      fill="currentColor"
                      className="w-3.5 h-3.5 opacity-75"
                    >
                      <path d="M7 3.5A1.5 1.5 0 018.5 2h3.879a1.5 1.5 0 011.06.44l3.122 3.12A1.5 1.5 0 0117 6.622V12.5a1.5 1.5 0 01-1.5 1.5h-1v-3.379a3 3 0 00-.879-2.121L10.5 5.379A3 3 0 008.379 4.5H7v-1z" />
                      <path d="M4.5 6A1.5 1.5 0 003 7.5v9A1.5 1.5 0 004.5 18h7a1.5 1.5 0 001.5-1.5v-5.879a1.5 1.5 0 00-.44-1.06L9.44 6.439A1.5 1.5 0 008.378 6H4.5z" />
                    </svg>
                    复制
                  </>
                )}
              </span>
            </button>

            {/* 地点与地址 */}
            <div className="mt-2.5 flex items-start gap-1.5 text-slate-700 dark:text-slate-200">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 20 20"
                fill="currentColor"
                className="w-4 h-4 flex-shrink-0 text-blue-500 mt-0.5"
              >
                <path
                  fillRule="evenodd"
                  d="M9.69 18.933l.003.001C9.89 19.02 10 19 10 19s.11.02.308-.066l.002-.001.006-.003.018-.008a5.741 5.741 0 00.281-.14c.186-.096.446-.24.757-.433.62-.384 1.445-.966 2.274-1.765C15.302 14.988 17 12.493 17 9A7 7 0 103 9c0 3.492 1.698 5.988 3.355 7.584a13.731 13.731 0 002.273 1.765 11.842 11.842 0 00.976.544l.062.029.006.003.002.001.003.001a.79.79 0 00.01 0zM10 11a2 2 0 100-4 2 2 0 000 4z"
                  clipRule="evenodd"
                />
              </svg>
              <div className="min-w-0 flex-1">
                <p className="text-[13.5px] font-semibold leading-snug break-words">
                  {pkg.location}
                </p>
                {pkg.address && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-snug break-words">
                    {pkg.address}
                  </p>
                )}
              </div>
            </div>

            {/* 物品备注（若有） */}
            {pkg.note && (
              <div className="mt-2 px-2.5 py-1.5 rounded-xl bg-indigo-50/75 dark:bg-indigo-950/40 border border-indigo-100/80 dark:border-indigo-900/60 flex items-start gap-1.5">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400 flex-shrink-0 mt-0.5"
                >
                  <path
                    fillRule="evenodd"
                    d="M5.5 3A2.5 2.5 0 003 5.5v2.879a2.5 2.5 0 00.732 1.767l6.5 6.5a2.5 2.5 0 003.536 0l2.878-2.878a2.5 2.5 0 000-3.536l-6.5-6.5A2.5 2.5 0 008.38 3H5.5zM6 7a1 1 0 100-2 1 1 0 000 2z"
                    clipRule="evenodd"
                  />
                </svg>
                <span className="text-xs font-medium text-indigo-800 dark:text-indigo-200 leading-snug line-clamp-2 break-words">
                  {pkg.note}
                </span>
              </div>
            )}

            {/* 底部胶囊操作栏 */}
            {!selectionMode && (
              <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {pkg.originalText && (
                    <button
                      type="button"
                      onClick={() => setShowOriginal((prev) => !prev)}
                      className="px-2 py-1 rounded-lg bg-slate-100/80 dark:bg-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300 flex items-center gap-1 active-scale"
                    >
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        viewBox="0 0 20 20"
                        fill="currentColor"
                        className="w-3 h-3 opacity-75"
                      >
                        <path
                          fillRule="evenodd"
                          d="M2 5a2 2 0 012-2h12a2 2 0 012 2v7a2 2 0 01-2 2H6.414l-2.707 2.707A1 1 0 012 16V5z"
                          clipRule="evenodd"
                        />
                      </svg>
                      <span>{showOriginal ? '收起短信' : '查看短信'}</span>
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        viewBox="0 0 20 20"
                        fill="currentColor"
                        className={`w-3 h-3 transition-transform duration-200 ${
                          showOriginal ? 'rotate-180' : ''
                        }`}
                      >
                        <path
                          fillRule="evenodd"
                          d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
                          clipRule="evenodd"
                        />
                      </svg>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleEditClick}
                    aria-label="编辑包裹信息"
                    className="px-2 py-1 rounded-lg bg-slate-100/80 dark:bg-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300 flex items-center gap-1 active-scale"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 20 20"
                      fill="currentColor"
                      className="w-3 h-3 opacity-75"
                    >
                      <path d="M5.433 13.917l1.262-3.155A4 4 0 017.58 9.42l6.92-6.918a2.121 2.121 0 013 3l-6.92 6.918c-.383.383-.84.685-1.343.886l-3.154 1.262a.5.5 0 01-.65-.65z" />
                    </svg>
                    编辑
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleDeleteClick}
                  aria-label="删除包裹"
                  className="px-2 py-1 rounded-lg bg-rose-50/80 dark:bg-rose-950/40 text-[11px] font-medium text-rose-600 dark:text-rose-400 flex items-center gap-1 active-scale"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    className="w-3 h-3 opacity-80"
                  >
                    <path
                      fillRule="evenodd"
                      d="M8.75 1A2.75 2.75 0 006 3.75v.443c-.795.077-1.584.176-2.365.298a.75.75 0 10.23 1.482l.149-.022.841 10.518A2.75 2.75 0 007.596 19h4.807a2.75 2.75 0 002.742-2.53l.841-10.52.149.023a.75.75 0 00.23-1.482A41.03 41.03 0 0014 4.193V3.75A2.75 2.75 0 0011.25 1h-2.5z"
                      clipRule="evenodd"
                    />
                  </svg>
                  删除
                </button>
              </div>
            )}

            {/* 平滑手风琴原短信预览 */}
            {pkg.originalText && (
              <div className={`accordion-grid ${showOriginal ? 'is-open mt-2' : ''}`}>
                <div className="accordion-inner">
                  <div className="p-2.5 rounded-xl bg-slate-100/90 dark:bg-slate-800/90 text-xs text-slate-600 dark:text-slate-300 leading-relaxed break-all select-text border border-slate-200/60 dark:border-slate-700/60">
                    {pkg.sender && (
                      <div className="text-[11px] font-semibold text-slate-400 dark:text-slate-500 mb-1">
                        发件人：{pkg.sender}
                      </div>
                    )}
                    {pkg.originalText}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </article>
  );
};

function arePackageCardPropsEqual(previous: PackageCardProps, next: PackageCardProps): boolean {
  return (
    previous.pkg === next.pkg &&
    previous.index === next.index &&
    previous.selectionMode === next.selectionMode &&
    previous.selected === next.selected &&
    previous.onToggleStatus === next.onToggleStatus &&
    previous.onDelete === next.onDelete &&
    previous.onEdit === next.onEdit &&
    previous.onCopySuccess === next.onCopySuccess &&
    previous.onToggleSelect === next.onToggleSelect
  );
}

export default memo(PackageCard, arePackageCardPropsEqual);
