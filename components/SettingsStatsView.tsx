import React, { useState } from 'react';
import { StatPackageItem } from '../services/pickupStats';
import {
  getOcrAutoDeletePreference,
  setOcrAutoDeletePreference,
} from '../services/ocrService';
import { PickupStatsContent } from './PickupHeatmap';

interface SettingsStatsViewProps {
  packages: StatPackageItem[];
  onCopySuccess: (code: string) => void;
  isDarkMode: boolean;
  onToggleTheme: () => void;
  currentVersion: string;
  hasAvailableUpdate: boolean;
  newVersionTag?: string;
  onOpenUpdateModal: () => void;
}

const SettingsStatsView: React.FC<SettingsStatsViewProps> = ({
  packages,
  onCopySuccess,
  isDarkMode,
  onToggleTheme,
  currentVersion,
  hasAvailableUpdate,
  newVersionTag,
  onOpenUpdateModal,
}) => {
  const [autoDeleteOcr, setAutoDeleteOcr] = useState<boolean>(() => getOcrAutoDeletePreference());

  const handleToggleAutoDelete = () => {
    setAutoDeleteOcr((prev) => {
      const next = !prev;
      setOcrAutoDeletePreference(next);
      return next;
    });
  };

  return (
    <div className="flex flex-col flex-1">
      <header className="sticky top-0 z-10 px-4 pt-safe-top pb-3 glass-panel">
        <h1 className="text-[19px] font-bold text-slate-900 dark:text-white tracking-tight">
          设置与统计
        </h1>
      </header>

      <main className="px-4 pt-3.5 pb-28 flex-1 space-y-4">
        {/* 偏好设置卡片 */}
        <section className="rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
          <div className="px-4 py-3.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                OCR 识别后自动删除原图
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                适用于识图导入及系统分享识别，未提取到取件码时保留原图
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={autoDeleteOcr}
              aria-label="OCR 识别后自动删除原图"
              onClick={handleToggleAutoDelete}
              className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ${
                autoDeleteOcr ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-600'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-200 ${
                  autoDeleteOcr ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <button
            type="button"
            onClick={onToggleTheme}
            className="w-full px-4 py-3.5 flex items-center justify-between text-left active-scale"
          >
            <div>
              <div className="text-sm font-semibold text-slate-900 dark:text-white">外观主题</div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {isDarkMode ? '当前：暗色模式' : '当前：浅色模式'}
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200">
              切换
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenUpdateModal}
            className="w-full px-4 py-3.5 flex items-center justify-between text-left active-scale"
          >
            <div>
              <div className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <span>检查应用更新</span>
                {hasAvailableUpdate && (
                  <span className="px-1.5 py-0.5 rounded-md bg-rose-500 text-white text-[10px] font-bold">
                    {newVersionTag ? `v${newVersionTag}` : '新版本'}
                  </span>
                )}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                当前版本 v{currentVersion} · 本地离线识别与存储
              </div>
            </div>
            <span className="text-xs font-semibold text-blue-600 dark:text-blue-400">查看</span>
          </button>
        </section>

        {/* 取件统计热力图 */}
        <section className="rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-800 p-4">
          <div className="mb-3">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">取件频次统计</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              近 12 周与月历取件分布（含历史归档）
            </p>
          </div>
          <PickupStatsContent packages={packages} onCopySuccess={onCopySuccess} />
        </section>
      </main>
    </div>
  );
};

export default SettingsStatsView;
