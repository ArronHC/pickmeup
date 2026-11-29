import React, { useMemo } from 'react';
import BottomSheet from './BottomSheet';
import { UpdateStatus } from '../hooks/useAppUpdate';
import {
  DownloadProgressEvent,
  ReleaseInfo,
  formatBytes,
  formatReleaseDate,
} from '../services/updateService';

interface UpdateModalProps {
  isOpen: boolean;
  onClose: () => void;
  isNative: boolean;
  currentVersion: string;
  status: UpdateStatus;
  releaseInfo: ReleaseInfo | null;
  errorMessage: string | null;
  downloadProgress: DownloadProgressEvent | null;
  hasCachedApk: boolean;
  lastCheckedAt: number;
  onCheckNow: () => void;
  onStartUpdate: () => void;
  onInstallDownloaded: () => void;
  onCancelDownload: () => void;
  onOpenPermissionSettings: () => void;
  onOpenReleasePage: () => void;
  onIgnoreVersion: () => void;
}

interface ParsedNoteLine {
  type: 'heading' | 'bullet' | 'paragraph';
  text: string;
}

function parseReleaseNotes(rawNotes: string): ParsedNoteLine[] {
  if (!rawNotes.trim()) {
    return [];
  }

  return rawNotes
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !/^---+$/.test(line))
    .map<ParsedNoteLine>((line) => {
      if (/^#{1,4}\s+/.test(line)) {
        return {
          type: 'heading',
          text: line.replace(/^#{1,4}\s+/, '').replace(/\*\*/g, ''),
        };
      }
      if (/^[-*•]\s+/.test(line)) {
        return {
          type: 'bullet',
          text: line.replace(/^[-*•]\s+/, '').replace(/\*\*/g, ''),
        };
      }
      return {
        type: 'paragraph',
        text: line.replace(/\*\*/g, ''),
      };
    });
}

function formatLastChecked(timestamp: number): string {
  if (!timestamp) return '尚未检查';
  const diffMs = Date.now() - timestamp;
  if (diffMs < 60 * 1000) return '刚刚检查';
  const date = new Date(timestamp);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `上次检查 ${date.getMonth() + 1}月${date.getDate()}日 ${hh}:${mm}`;
}

const UpdateModal: React.FC<UpdateModalProps> = ({
  isOpen,
  onClose,
  isNative,
  currentVersion,
  status,
  releaseInfo,
  errorMessage,
  downloadProgress,
  hasCachedApk,
  lastCheckedAt,
  onCheckNow,
  onStartUpdate,
  onInstallDownloaded,
  onCancelDownload,
  onOpenPermissionSettings,
  onOpenReleasePage,
  onIgnoreVersion,
}) => {
  const noteLines = useMemo(
    () => parseReleaseNotes(releaseInfo?.notes || ''),
    [releaseInfo?.notes]
  );

  const isChecking = status === 'checking';
  const isDownloading = status === 'downloading';
  const hasUpdate = Boolean(releaseInfo?.hasUpdate);
  const canInAppInstall = isNative && Boolean(releaseInfo?.apkAsset);

  const progressPercent =
    downloadProgress && downloadProgress.progress >= 0
      ? Math.min(100, Math.max(0, downloadProgress.progress))
      : null;

  return (
    <BottomSheet isOpen={isOpen} onClose={onClose}>
      <div className="px-5 pb-3 flex items-center justify-between border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-2xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center border border-blue-100 dark:border-blue-900/60">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 20 20"
              fill="currentColor"
              className="w-5 h-5"
            >
              <path
                fillRule="evenodd"
                d="M10 18a8 8 0 100-16 8 8 0 000 16zm.75-11.25a.75.75 0 00-1.5 0v4.59L7.3 9.24a.75.75 0 00-1.1 1.02l3.25 3.5a.75.75 0 001.1 0l3.25-3.5a.75.75 0 10-1.1-1.02l-1.95 2.1V6.75z"
                clipRule="evenodd"
              />
            </svg>
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white leading-tight">
              检查更新
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              当前版本 v{currentVersion} · {formatLastChecked(lastCheckedAt)}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="关闭更新弹窗"
          className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 flex items-center justify-center active-scale"
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 20 20"
            fill="currentColor"
            className="w-4 h-4"
          >
            <path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" />
          </svg>
        </button>
      </div>

      <div className="px-5 py-4 overflow-y-auto space-y-4">
        {isChecking && (
          <div className="py-8 flex flex-col items-center justify-center text-center">
            <div className="w-10 h-10 rounded-full border-[3px] border-blue-600/20 border-t-blue-600 animate-spin" />
            <p className="mt-3 text-sm font-semibold text-slate-800 dark:text-slate-100">
              正在检查新版本…
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              正在连接 GitHub Releases 获取最新版本信息
            </p>
          </div>
        )}

        {!isChecking && status === 'error' && (
          <div className="rounded-2xl bg-rose-50/80 dark:bg-rose-950/30 border border-rose-200/80 dark:border-rose-900/60 p-4 space-y-3">
            <div className="flex items-start gap-2.5">
              <div className="w-5 h-5 rounded-full bg-rose-100 dark:bg-rose-900/70 text-rose-600 dark:text-rose-300 flex items-center justify-center flex-shrink-0 mt-0.5 text-xs font-bold">
                !
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-rose-900 dark:text-rose-200">
                  更新操作未完成
                </p>
                <p className="text-xs text-rose-700 dark:text-rose-300/90 mt-1 leading-relaxed">
                  {errorMessage || '检查更新失败，请稍后重试'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={hasUpdate && canInAppInstall ? onStartUpdate : onCheckNow}
                className="flex-1 py-2.5 rounded-xl bg-rose-600 text-white text-xs font-semibold shadow-sm active-scale"
              >
                重试
              </button>
              <button
                type="button"
                onClick={onOpenReleasePage}
                className="px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-xs font-semibold active-scale"
              >
                打开发布页
              </button>
            </div>
          </div>
        )}

        {!isChecking && !hasUpdate && status !== 'error' && (
          <div className="rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200/70 dark:border-emerald-900/50 p-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-emerald-100 dark:bg-emerald-900/60 text-emerald-600 dark:text-emerald-300 flex items-center justify-center flex-shrink-0">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  className="w-5 h-5"
                >
                  <path
                    fillRule="evenodd"
                    d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.857-9.809a.75.75 0 00-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 10-1.06 1.061l2.5 2.5a.75.75 0 001.137-.089l4-5.5z"
                    clipRule="evenodd"
                  />
                </svg>
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  {status === 'up-to-date' ? '当前已是最新版本' : `取件助手 v${currentVersion}`}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {status === 'up-to-date'
                    ? `v${currentVersion} 已是 GitHub 最新正式版本`
                    : '点击右侧按钮检查 GitHub Releases 最新版本'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onCheckNow}
              className="px-3.5 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold shadow-sm shadow-blue-500/20 flex-shrink-0 active-scale"
            >
              检查更新
            </button>
          </div>
        )}

        {!isChecking && hasUpdate && releaseInfo && (
          <>
            <div className="rounded-2xl bg-gradient-to-br from-blue-50 via-indigo-50/60 to-white dark:from-blue-950/40 dark:via-slate-900 dark:to-slate-900 border border-blue-200/80 dark:border-blue-900/60 p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2 py-0.5 rounded-full bg-blue-600 text-white text-[11px] font-bold">
                      发现新版本
                    </span>
                    <span className="text-sm font-bold text-slate-900 dark:text-white">
                      v{currentVersion} → v{releaseInfo.version}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 flex-wrap">
                    {releaseInfo.publishedAt && (
                      <span>发布于 {formatReleaseDate(releaseInfo.publishedAt)}</span>
                    )}
                    {releaseInfo.apkAsset?.size ? (
                      <span>· 安装包 {formatBytes(releaseInfo.apkAsset.size)}</span>
                    ) : null}
                  </div>
                </div>
              </div>

              {noteLines.length > 0 && (
                <div className="rounded-xl bg-white/85 dark:bg-slate-800/75 border border-slate-200/70 dark:border-slate-700/70 p-3 max-h-52 overflow-y-auto space-y-1.5">
                  {noteLines.map((line, index) => {
                    if (line.type === 'heading') {
                      return (
                        <h4
                          key={`${index}-${line.text}`}
                          className="text-xs font-bold text-slate-800 dark:text-slate-100 pt-1 first:pt-0"
                        >
                          {line.text}
                        </h4>
                      );
                    }
                    if (line.type === 'bullet') {
                      return (
                        <div
                          key={`${index}-${line.text}`}
                          className="flex items-start gap-1.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed"
                        >
                          <span className="text-blue-500 mt-0.5 flex-shrink-0">•</span>
                          <span>{line.text}</span>
                        </div>
                      );
                    }
                    return (
                      <p
                        key={`${index}-${line.text}`}
                        className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed"
                      >
                        {line.text}
                      </p>
                    );
                  })}
                </div>
              )}
            </div>

            {isDownloading && (
              <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/80 p-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-800 dark:text-slate-100">
                    正在下载更新包…
                  </span>
                  <span className="font-mono font-semibold text-blue-600 dark:text-blue-400">
                    {progressPercent !== null ? `${progressPercent}%` : '下载中'}
                  </span>
                </div>

                <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-blue-600 transition-[width] duration-150 ease-out"
                    style={{ width: `${progressPercent ?? 30}%` }}
                  />
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>
                    {downloadProgress
                      ? downloadProgress.totalBytes > 0
                        ? `${formatBytes(downloadProgress.downloadedBytes)} / ${formatBytes(
                            downloadProgress.totalBytes
                          )}`
                        : `已下载 ${formatBytes(downloadProgress.downloadedBytes)}`
                      : '正在连接下载服务器…'}
                  </span>
                  <button
                    type="button"
                    onClick={onCancelDownload}
                    className="text-rose-600 dark:text-rose-400 font-semibold active-scale"
                  >
                    取消下载
                  </button>
                </div>
              </div>
            )}

            {status === 'needs-permission' && (
              <div className="rounded-2xl bg-amber-50/90 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/70 p-4 space-y-3">
                <div>
                  <p className="text-xs font-bold text-amber-900 dark:text-amber-200">
                    安装包已下载完成，需要开启「安装未知应用」权限
                  </p>
                  <p className="text-[11px] text-amber-800/90 dark:text-amber-300/90 mt-1 leading-relaxed">
                    请在系统设置中允许「取件助手」安装应用，授权后返回将自动继续安装。
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onOpenPermissionSettings}
                    className="flex-1 py-2.5 rounded-xl bg-amber-600 text-white text-xs font-semibold shadow-sm active-scale"
                  >
                    前往设置授权
                  </button>
                  <button
                    type="button"
                    onClick={onInstallDownloaded}
                    className="px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-xs font-semibold active-scale"
                  >
                    我已授权
                  </button>
                </div>
              </div>
            )}

            {(status === 'downloaded' || status === 'installing') && (
              <div className="rounded-2xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 p-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-emerald-900 dark:text-emerald-200">
                    {status === 'installing' ? '已调起系统安装器' : '安装包已准备就绪'}
                  </p>
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-300/90 mt-0.5">
                    若未自动弹出安装界面，可点击右侧重新安装
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onInstallDownloaded}
                  className="px-3 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold flex-shrink-0 active-scale"
                >
                  重新安装
                </button>
              </div>
            )}

            {!isDownloading && status !== 'needs-permission' && (
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={onStartUpdate}
                  className="flex-1 py-3 rounded-2xl bg-blue-600 text-white text-sm font-semibold shadow-sm shadow-blue-500/25 active-scale"
                >
                  {canInAppInstall
                    ? hasCachedApk
                      ? `立即安装 v${releaseInfo.version}`
                      : `立即应用内更新`
                    : '前往 GitHub 下载安装包'}
                </button>
              </div>
            )}

            <div className="flex items-center justify-between pt-1 text-xs text-slate-500 dark:text-slate-400">
              <button
                type="button"
                onClick={() => {
                  onIgnoreVersion();
                  onClose();
                }}
                disabled={isDownloading}
                className="hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-40"
              >
                忽略此版本
              </button>
              <button
                type="button"
                onClick={onOpenReleasePage}
                className="text-blue-600 dark:text-blue-400 font-medium hover:underline"
              >
                在 GitHub 查看发行说明
              </button>
            </div>
          </>
        )}

        {!hasUpdate && (
          <div className="flex items-center justify-between text-xs text-slate-400 dark:text-slate-500 px-1">
            <span>发布渠道：GitHub Releases</span>
            <button
              type="button"
              onClick={onOpenReleasePage}
              className="text-blue-600 dark:text-blue-400 font-medium hover:underline"
            >
              查看历史版本
            </button>
          </div>
        )}
      </div>
    </BottomSheet>
  );
};

export default UpdateModal;
