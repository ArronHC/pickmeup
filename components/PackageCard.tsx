import React, { useRef, useState, useEffect, memo, useCallback } from 'react';
import { PackageData } from '../types';
import { getCourierDefinition, getCourierDisplayLabel } from '../services/courierIcons';
import CourierBadge from './CourierBadge';

interface PackageCardProps {
  pkg: PackageData;
  onToggleStatus: (id: string) => void;
  onDelete: (id: string) => void;
  onEdit: (pkg: PackageData) => void;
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
  onToggleStatus,
  onDelete,
  onEdit,
  selectionMode = false,
  selected = false,
  onToggleSelect,
}) => {
  const formattedDate = formatPackageDate(pkg.timestamp);
  const formattedExpiresAt = pkg.expiresAt ? formatExpiresAt(pkg.expiresAt) : null;
  const [copied, setCopied] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const copyTimer = useRef<number | null>(null);
  const courierMeta = getCourierDefinition(pkg.courier);
  const courierLabel = getCourierDisplayLabel(pkg.courier);
  const isPicked = pkg.status === 'picked' || pkg.isPickedUp;

  useEffect(() => {
    return () => {
      if (copyTimer.current) {
        window.clearTimeout(copyTimer.current);
      }
    };
  }, []);

  const handleCopy = useCallback(async () => {
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(pkg.pickupCode);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = pkg.pickupCode;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopied(true);
      if (copyTimer.current) {
        window.clearTimeout(copyTimer.current);
      }
      copyTimer.current = window.setTimeout(() => setCopied(false), 1500);
    } catch (error) {
      console.error('复制失败', error);
    }
  }, [pkg.pickupCode]);

  const handleToggleSelect = useCallback(() => {
    onToggleSelect?.(pkg.id);
  }, [onToggleSelect, pkg.id]);

  const handleToggleStatusClick = useCallback(() => {
    onToggleStatus(pkg.id);
  }, [onToggleStatus, pkg.id]);

  const handleDeleteClick = useCallback(() => {
    onDelete(pkg.id);
  }, [onDelete, pkg.id]);

  const handleEditClick = useCallback(() => {
    onEdit(pkg);
  }, [onEdit, pkg]);

  return (
    <article
      className={`relative overflow-hidden rounded-2xl glass-card border mb-3 transition-shadow duration-150 ${
        selected
          ? 'border-blue-500 ring-2 ring-blue-500/20'
          : 'border-slate-200/80 dark:border-slate-800'
      } ${isPicked ? 'opacity-75 bg-slate-50 dark:bg-slate-900/60' : 'shadow-sm'}`}
    >
      {/* 品牌左侧强调条 */}
      <div
        className="absolute left-0 top-0 bottom-0 w-1"
        style={{ backgroundColor: isPicked ? '#94A3B8' : courierMeta.accentColor }}
        aria-hidden="true"
      />

      <div className="pl-4 pr-3.5 py-3.5">
        <div className="flex items-start gap-3">
          {selectionMode && (
            <button
              type="button"
              onClick={handleToggleSelect}
              className="mt-1 flex-shrink-0 active-scale"
              aria-label={selected ? '取消选择' : '选择'}
            >
              <div
                className={`w-5 h-5 rounded-full border-2 flex items-center justify-center transition-colors ${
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
            {/* 头部：快递商图标 + 名称 + 到达时间 */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <CourierBadge courier={pkg.courier} size="md" />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[13px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                      {courierLabel}
                    </span>
                    {isPicked && formattedExpiresAt && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-amber-100/80 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 font-medium flex-shrink-0">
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
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1 active-scale flex-shrink-0 ${
                    isPicked
                      ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
                      : 'bg-emerald-500 text-white shadow-sm shadow-emerald-500/25'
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

            {/* 核心取件码区域 */}
            <button
              type="button"
              onClick={handleCopy}
              aria-label={`复制取件码 ${pkg.pickupCode}`}
              className="mt-2.5 w-full text-left px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/60 dark:border-slate-700/60 flex items-center justify-between gap-2 active-scale"
            >
              <span
                className={`text-[26px] leading-tight font-bold font-mono tracking-wider truncate ${
                  isPicked
                    ? 'text-slate-400 dark:text-slate-500 line-through decoration-2'
                    : 'text-slate-900 dark:text-white'
                }`}
              >
                {pkg.pickupCode}
              </span>
              <span
                className={`text-[11px] font-semibold px-2 py-1 rounded-lg flex-shrink-0 ${
                  copied
                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                    : 'bg-white dark:bg-slate-700 text-slate-500 dark:text-slate-300 shadow-sm'
                }`}
              >
                {copied ? '已复制 ✓' : '复制'}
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
                <p className="text-[13.5px] font-medium leading-snug break-words">
                  {pkg.location}
                </p>
                {pkg.address && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-snug break-words">
                    {pkg.address}
                  </p>
                )}
              </div>
            </div>

            {/* 底部轻量工具行：查看原文 / 编辑 / 删除 */}
            {!selectionMode && (
              <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <div className="flex items-center gap-3">
                  {pkg.originalText && (
                    <button
                      type="button"
                      onClick={() => setShowOriginal((prev) => !prev)}
                      className="flex items-center gap-1 hover:text-slate-800 dark:hover:text-slate-200 active-scale"
                    >
                      <span>{showOriginal ? '收起短信' : '查看短信'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleEditClick}
                    aria-label="编辑包裹信息"
                    className="hover:text-blue-600 dark:hover:text-blue-400 active-scale"
                  >
                    编辑
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleDeleteClick}
                  aria-label="删除包裹"
                  className="text-rose-500/80 dark:text-rose-400/80 hover:text-rose-600 active-scale"
                >
                  删除
                </button>
              </div>
            )}

            {showOriginal && pkg.originalText && (
              <div className="mt-2 p-2.5 rounded-xl bg-slate-100/80 dark:bg-slate-800/90 text-xs text-slate-600 dark:text-slate-300 leading-relaxed break-all select-text">
                {pkg.sender && (
                  <div className="text-[11px] font-semibold text-slate-400 dark:text-slate-500 mb-1">
                    发件人：{pkg.sender}
                  </div>
                )}
                {pkg.originalText}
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
    previous.selectionMode === next.selectionMode &&
    previous.selected === next.selected &&
    previous.onToggleStatus === next.onToggleStatus &&
    previous.onDelete === next.onDelete &&
    previous.onEdit === next.onEdit &&
    previous.onToggleSelect === next.onToggleSelect
  );
}

export default memo(PackageCard, arePackageCardPropsEqual);
