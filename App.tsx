import React, { useState, useEffect, useCallback, useRef, useMemo, useTransition } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { PackageData } from './types';
import { isNativePlatform } from './services/smsService';
import { normalizePickupCode } from './services/pickupTextRules';
import { isVisibleInList } from './services/packageLifecycle';
import { useTheme } from './hooks/useTheme';
import { usePackages } from './hooks/usePackages';
import { useSmsAutoSync } from './hooks/useSmsAutoSync';
import PackageCard from './components/PackageCard';
import AddPackageModal from './components/AddPackageModal';
import EditPackageModal from './components/EditPackageModal';
import SmsImportModal from './components/SmsImportModal';
import ConfirmDialog from './components/ConfirmDialog';
import Onboarding from './components/Onboarding';
import PickupHeatmapModal from './components/PickupHeatmap';
import PackageListToolbar from './components/PackageListToolbar';

const SEARCH_DEBOUNCE_MS = 180;

const App: React.FC = () => {
  const { isDarkMode, toggleTheme } = useTheme();
  const {
    packages,
    undoState,
    dismissUndo,
    undoLastAction,
    addPackagesBatch,
    updatePackage,
    togglePackageStatus,
    deletePackage,
    batchPickUp,
    batchDelete,
  } = usePackages();
  const { isNative, isAutoImporting, autoImportNotice } = useSmsAutoSync(addPackagesBatch);

  const [filter, setFilter] = useState<'active' | 'history'>('active');
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isSmsModalOpen, setIsSmsModalOpen] = useState(false);
  const [isHeatmapOpen, setIsHeatmapOpen] = useState(false);
  const [editingPackage, setEditingPackage] = useState<PackageData | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(() => {
    return !localStorage.getItem('has_seen_onboarding');
  });

  const [showFilterPanel, setShowFilterPanel] = useState(false);
  const [sortBy, setSortBy] = useState<'time' | 'location'>(() => {
    const saved = localStorage.getItem('packages_sort_by');
    return saved === 'location' ? 'location' : 'time';
  });
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>(() => {
    const saved = localStorage.getItem('packages_sort_direction');
    return saved === 'asc' ? 'asc' : 'desc';
  });

  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [batchDeleteConfirmOpen, setBatchDeleteConfirmOpen] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [courierFilter, setCourierFilter] = useState('all');
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [, startTransition] = useTransition();
  const searchDebounceTimerRef = useRef<number | null>(null);

  useEffect(() => {
    localStorage.setItem('packages_sort_by', sortBy);
    localStorage.setItem('packages_sort_direction', sortDirection);
  }, [sortBy, sortDirection]);

  useEffect(() => {
    return () => {
      if (searchDebounceTimerRef.current) {
        window.clearTimeout(searchDebounceTimerRef.current);
      }
    };
  }, []);

  // Android 物理返回键拦截：优先关闭弹窗/面板/多选，最后才退出应用
  useEffect(() => {
    if (!isNativePlatform()) return;

    let removed = false;
    let listenerHandle: { remove: () => Promise<void> } | null = null;

    CapacitorApp.addListener('backButton', () => {
      if (batchDeleteConfirmOpen) {
        setBatchDeleteConfirmOpen(false);
        return;
      }
      if (deleteConfirmId) {
        setDeleteConfirmId(null);
        return;
      }
      if (editingPackage) {
        setEditingPackage(null);
        return;
      }
      if (isAddModalOpen) {
        setIsAddModalOpen(false);
        return;
      }
      if (isSmsModalOpen) {
        setIsSmsModalOpen(false);
        return;
      }
      if (isHeatmapOpen) {
        setIsHeatmapOpen(false);
        return;
      }
      if (selectionMode) {
        setSelectionMode(false);
        setSelectedIds(new Set());
        return;
      }
      if (showFilterPanel || searchInput || courierFilter !== 'all') {
        setShowFilterPanel(false);
        setSearchInput('');
        setSearchQuery('');
        setCourierFilter('all');
        return;
      }
      void CapacitorApp.exitApp();
    }).then((handle) => {
      if (removed) {
        void handle.remove();
      } else {
        listenerHandle = handle;
      }
    });

    return () => {
      removed = true;
      if (listenerHandle) {
        void listenerHandle.remove();
      }
    };
  }, [
    batchDeleteConfirmOpen,
    deleteConfirmId,
    editingPackage,
    isAddModalOpen,
    isSmsModalOpen,
    isHeatmapOpen,
    selectionMode,
    showFilterPanel,
    searchInput,
    courierFilter,
  ]);

  const handleSearchQueryChange = useCallback(
    (value: string) => {
      setSearchInput(value);
      if (searchDebounceTimerRef.current) {
        window.clearTimeout(searchDebounceTimerRef.current);
      }
      searchDebounceTimerRef.current = window.setTimeout(() => {
        startTransition(() => {
          setSearchQuery(value);
        });
      }, SEARCH_DEBOUNCE_MS);
    },
    [startTransition]
  );

  const handleCompleteOnboarding = useCallback(() => {
    localStorage.setItem('has_seen_onboarding', 'true');
    setShowOnboarding(false);
  }, []);

  const handleDeleteRequest = useCallback((id: string) => {
    setDeleteConfirmId(id);
  }, []);

  const confirmDelete = useCallback(() => {
    if (!deleteConfirmId) return;
    deletePackage(deleteConfirmId);
    setSelectedIds((previous) => {
      const updated = new Set(previous);
      updated.delete(deleteConfirmId);
      return updated;
    });
    setDeleteConfirmId(null);
  }, [deleteConfirmId, deletePackage]);

  const togglePackageSelection = useCallback((id: string) => {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const activeCount = useMemo(
    () => packages.filter((pkg) => pkg.status === 'active').length,
    [packages]
  );

  const historyCount = useMemo(
    () => packages.filter((pkg) => pkg.status === 'picked').length,
    [packages]
  );

  const existingPickupCodes = useMemo(() => {
    const codes = new Set<string>();
    for (const pkg of packages) {
      if (pkg.status !== 'deleted' && pkg.pickupCode) {
        codes.add(normalizePickupCode(pkg.pickupCode));
      }
    }
    return codes;
  }, [packages]);

  const heatmapPackages = useMemo(
    () => packages.filter((pkg) => pkg.status !== 'deleted'),
    [packages]
  );

  const filteredPackages = useMemo(
    () => packages.filter((pkg) => isVisibleInList(pkg, filter)),
    [packages, filter]
  );

  const courierOptions = useMemo(() => {
    const names = new Set<string>();
    for (const pkg of packages) {
      if (pkg.status === 'deleted') continue;
      if (pkg.courier && pkg.courier !== '未知') {
        names.add(pkg.courier);
      }
    }
    return Array.from(names).sort((left, right) => left.localeCompare(right, 'zh-Hans-CN'));
  }, [packages]);

  const searchedPackages = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return filteredPackages.filter((pkg) => {
      if (courierFilter !== 'all' && (pkg.courier || '未知') !== courierFilter) {
        return false;
      }
      if (!query) {
        return true;
      }
      const haystack = [
        pkg.pickupCode,
        normalizePickupCode(pkg.pickupCode),
        pkg.location,
        pkg.address || '',
        pkg.courier || '',
        pkg.originalText || '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [filteredPackages, searchQuery, courierFilter]);

  const sortedPackages = useMemo(() => {
    return [...searchedPackages].sort((left, right) => {
      if (sortBy === 'time') {
        const leftTime = new Date(left.timestamp).getTime();
        const rightTime = new Date(right.timestamp).getTime();
        return sortDirection === 'asc' ? leftTime - rightTime : rightTime - leftTime;
      }
      const leftLocation = (left.location || '').toLowerCase();
      const rightLocation = (right.location || '').toLowerCase();
      const comparison = leftLocation.localeCompare(rightLocation, 'zh-Hans-CN');
      return sortDirection === 'asc' ? comparison : -comparison;
    });
  }, [searchedPackages, sortBy, sortDirection]);

  const handleSelectAllVisible = useCallback(() => {
    setSelectedIds(new Set(sortedPackages.map((pkg) => pkg.id)));
  }, [sortedPackages]);

  const handleClearSelection = useCallback(() => {
    setSelectedIds(new Set());
  }, []);

  const handleToggleSelectionMode = useCallback(() => {
    setSelectionMode((previous) => {
      if (previous) {
        setSelectedIds(new Set());
      }
      return !previous;
    });
  }, []);

  const handleBatchPickUp = useCallback(() => {
    if (selectedIds.size === 0) return;
    batchPickUp(selectedIds);
    setSelectedIds(new Set());
    setSelectionMode(false);
  }, [batchPickUp, selectedIds]);

  const confirmBatchDelete = useCallback(() => {
    if (selectedIds.size === 0) {
      setBatchDeleteConfirmOpen(false);
      return;
    }
    batchDelete(selectedIds);
    setSelectedIds(new Set());
    setSelectionMode(false);
    setBatchDeleteConfirmOpen(false);
  }, [batchDelete, selectedIds]);

  const hasActiveSearchOrFilter =
    Boolean(searchInput.trim()) || courierFilter !== 'all' || sortBy !== 'time' || sortDirection !== 'desc';

  const emptyTitle =
    searchQuery.trim() || courierFilter !== 'all'
      ? '没有匹配的包裹'
      : filter === 'active'
        ? '暂无待取包裹'
        : '暂无历史记录';

  const emptyDescription =
    searchQuery.trim() || courierFilter !== 'all'
      ? '试试调整搜索词或快递筛选条件。'
      : filter === 'active'
        ? '点击右上角「+」粘贴短信或手动录入。'
        : '标记已取件后，记录会在这里保留 3 天。';

  if (showOnboarding) {
    return <Onboarding onComplete={handleCompleteOnboarding} isDarkMode={isDarkMode} />;
  }

  return (
    <div className="min-h-screen pb-safe transition-colors duration-200 bg-[#F4F5F7] dark:bg-[#090D16]">
      <div className="max-w-2xl mx-auto min-h-screen flex flex-col">
        {/* 极简两层顶栏 */}
        <header className="sticky top-0 z-10 px-4 pt-safe-top pb-3 glass-panel">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <img
                src="/logo.svg"
                alt="取件助手"
                className="w-8 h-8 rounded-xl shadow-sm flex-shrink-0"
                decoding="async"
              />
              <div className="min-w-0">
                <h1 className="text-[19px] font-bold text-slate-900 dark:text-white tracking-tight leading-tight whitespace-nowrap">
                  取件助手
                </h1>
                {isNative && (isAutoImporting || autoImportNotice) && (
                  <p className="text-[11px] text-blue-600 dark:text-blue-400 font-medium truncate">
                    {isAutoImporting ? '正在自动识别短信…' : autoImportNotice}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 flex-shrink-0">
              <button
                type="button"
                onClick={() => setShowFilterPanel((prev) => !prev)}
                aria-label="搜索与筛选"
                title="搜索与筛选"
                className={`relative w-8 h-8 rounded-full flex items-center justify-center active-scale ${
                  showFilterPanel || hasActiveSearchOrFilter
                    ? 'bg-blue-100 text-blue-600 dark:bg-blue-950/70 dark:text-blue-400'
                    : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-slate-700'
                }`}
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  className="w-4 h-4"
                >
                  <path
                    fillRule="evenodd"
                    d="M9 3.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM2 9a7 7 0 1112.452 4.391l3.328 3.329a.75.75 0 11-1.06 1.06l-3.329-3.328A7 7 0 012 9z"
                    clipRule="evenodd"
                  />
                </svg>
                {hasActiveSearchOrFilter && !showFilterPanel && (
                  <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-blue-600" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setIsHeatmapOpen(true)}
                aria-label="取件频次统计"
                title="取件频次统计"
                className="w-8 h-8 rounded-full flex items-center justify-center bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-slate-700 active-scale"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  className="w-4 h-4"
                >
                  <path d="M15.5 2A1.5 1.5 0 0014 3.5v13a1.5 1.5 0 001.5 1.5h1a1.5 1.5 0 001.5-1.5v-13A1.5 1.5 0 0016.5 2h-1zM9.5 6A1.5 1.5 0 008 7.5v9A1.5 1.5 0 009.5 18h1a1.5 1.5 0 001.5-1.5v-9A1.5 1.5 0 0010.5 6h-1zM3.5 10A1.5 1.5 0 002 11.5v5A1.5 1.5 0 003.5 18h1A1.5 1.5 0 006 16.5v-5A1.5 1.5 0 004.5 10h-1z" />
                </svg>
              </button>

              <button
                type="button"
                onClick={toggleTheme}
                aria-label={isDarkMode ? '切换亮色模式' : '切换暗色模式'}
                title={isDarkMode ? '切换亮色模式' : '切换暗色模式'}
                className="w-8 h-8 rounded-full flex items-center justify-center bg-white dark:bg-slate-800 text-slate-600 dark:text-amber-400 border border-slate-200/70 dark:border-slate-700 active-scale"
              >
                {isDarkMode ? (
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    className="w-4 h-4"
                  >
                    <path d="M10 2a.75.75 0 01.75.75v1.5a.75.75 0 01-1.5 0v-1.5A.75.75 0 0110 2zM10 15a.75.75 0 01.75.75v1.5a.75.75 0 01-1.5 0v-1.5A.75.75 0 0110 15zM10 7a3 3 0 100 6 3 3 0 000-6zM15.657 5.404a.75.75 0 10-1.06-1.06l-1.061 1.06a.75.75 0 001.06 1.06l1.06-1.06zM6.464 14.596a.75.75 0 10-1.06-1.06l-1.06 1.06a.75.75 0 001.06 1.06l1.06-1.06zM18 10a.75.75 0 01-.75.75h-1.5a.75.75 0 010-1.5h1.5A.75.75 0 0118 10zM5 10a.75.75 0 01-.75.75h-1.5a.75.75 0 010-1.5h1.5A.75.75 0 015 10zM14.596 15.657a.75.75 0 001.06-1.06l-1.06-1.061a.75.75 0 10-1.06 1.06l1.06 1.06zM5.404 6.464a.75.75 0 001.06-1.06l-1.06-1.06a.75.75 0 10-1.061 1.06l1.06 1.06z" />
                  </svg>
                ) : (
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    className="w-4 h-4"
                  >
                    <path
                      fillRule="evenodd"
                      d="M7.455 2.004a.75.75 0 01.26.77 7 7 0 009.958 7.967.75.75 0 011.067.853A8.5 8.5 0 116.647 1.921a.75.75 0 01.808.083z"
                      clipRule="evenodd"
                    />
                  </svg>
                )}
              </button>

              {isNative && (
                <button
                  type="button"
                  onClick={() => setIsSmsModalOpen(true)}
                  aria-label="从短信导入"
                  title="从短信导入"
                  className="w-8 h-8 rounded-full flex items-center justify-center bg-emerald-500 text-white shadow-sm shadow-emerald-500/25 active-scale"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    className="w-4 h-4"
                  >
                    <path d="M3 4a2 2 0 00-2 2v1.161l8.441 4.221a1.25 1.25 0 001.118 0L19 7.162V6a2 2 0 00-2-2H3z" />
                    <path d="M19 8.839l-7.77 3.885a2.75 2.75 0 01-2.46 0L1 8.839V14a2 2 0 002 2h14a2 2 0 002-2V8.839z" />
                  </svg>
                </button>
              )}

              <button
                type="button"
                onClick={() => setIsAddModalOpen(true)}
                aria-label="新增取件"
                title="新增取件"
                className="w-8 h-8 bg-blue-600 rounded-full flex items-center justify-center text-white shadow-sm shadow-blue-500/25 active-scale"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  className="w-4 h-4"
                >
                  <path d="M10.75 4.75a.75.75 0 00-1.5 0v4.5h-4.5a.75.75 0 000 1.5h4.5v4.5a.75.75 0 001.5 0v-4.5h4.5a.75.75 0 000-1.5h-4.5v-4.5z" />
                </svg>
              </button>
            </div>
          </div>

          <div className="mt-3 flex items-center gap-2">
            <div className="flex-1 bg-slate-200/70 dark:bg-slate-800/80 p-1 rounded-xl flex">
              <button
                type="button"
                onClick={() => setFilter('active')}
                className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                  filter === 'active'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                待取件 ({activeCount})
              </button>
              <button
                type="button"
                onClick={() => setFilter('history')}
                className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                  filter === 'history'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                已取件 ({historyCount})
              </button>
            </div>

            <button
              type="button"
              onClick={handleToggleSelectionMode}
              className={`px-3 py-2 rounded-xl text-xs font-semibold transition-colors active-scale ${
                selectionMode
                  ? 'bg-blue-600 text-white'
                  : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-slate-700'
              }`}
            >
              {selectionMode ? '完成' : '多选'}
            </button>
          </div>

          <PackageListToolbar
            searchQuery={searchInput}
            onSearchQueryChange={handleSearchQueryChange}
            courierFilter={courierFilter}
            onCourierFilterChange={setCourierFilter}
            courierOptions={courierOptions}
            sortBy={sortBy}
            onSortByChange={setSortBy}
            sortDirection={sortDirection}
            onToggleSortDirection={() =>
              setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'))
            }
            selectionMode={selectionMode}
            selectedCount={selectedIds.size}
            onBatchPickUp={handleBatchPickUp}
            onBatchDelete={() => setBatchDeleteConfirmOpen(true)}
            onSelectAll={handleSelectAllVisible}
            onClearSelection={handleClearSelection}
            showFilterPanel={showFilterPanel}
          />
        </header>

        <main className="px-4 pt-3 pb-28 flex-1">
          {sortedPackages.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center">
              <div className="w-20 h-20 bg-white dark:bg-slate-800/80 rounded-full flex items-center justify-center mb-4 text-slate-400 dark:text-slate-500 shadow-sm border border-slate-200/60 dark:border-slate-800">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  fill="none"
                  viewBox="0 0 24 24"
                  strokeWidth={1.5}
                  stroke="currentColor"
                  className="w-9 h-9"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5m8.25 3.251l4.286 4.286m-4.286-4.286L7.964 15.25m4.286-4.286V2.25"
                  />
                </svg>
              </div>
              <h3 className="text-lg font-semibold text-slate-900 dark:text-white">{emptyTitle}</h3>
              <p className="text-slate-500 dark:text-slate-400 mt-1.5 text-sm max-w-[240px]">
                {emptyDescription}
              </p>
            </div>
          ) : (
            sortedPackages.map((pkg) => (
              <PackageCard
                key={pkg.id}
                pkg={pkg}
                onToggleStatus={togglePackageStatus}
                onDelete={handleDeleteRequest}
                onEdit={setEditingPackage}
                selectionMode={selectionMode}
                selected={selectedIds.has(pkg.id)}
                onToggleSelect={togglePackageSelection}
              />
            ))
          )}
        </main>

        {/* Snackbar 撤销浮层 */}
        {undoState && (
          <div className="fixed bottom-6 inset-x-4 z-40 flex justify-center pointer-events-none">
            <div className="w-full max-w-md pointer-events-auto px-4 py-3 rounded-2xl bg-slate-900 dark:bg-slate-800 text-white shadow-xl flex items-center justify-between gap-3 animate-sheet-up">
              <span className="text-xs font-medium truncate">{undoState.message}</span>
              <div className="flex items-center gap-2 flex-shrink-0">
                <button
                  type="button"
                  onClick={undoLastAction}
                  className="px-2.5 py-1 rounded-lg bg-blue-500 hover:bg-blue-400 text-xs font-semibold text-white active-scale"
                >
                  撤销
                </button>
                <button
                  type="button"
                  onClick={dismissUndo}
                  aria-label="关闭撤销提示"
                  className="text-slate-400 hover:text-white text-sm px-1"
                >
                  ×
                </button>
              </div>
            </div>
          </div>
        )}

        <AddPackageModal
          isOpen={isAddModalOpen}
          onClose={() => setIsAddModalOpen(false)}
          onAddBatch={addPackagesBatch}
        />

        <EditPackageModal
          pkg={editingPackage}
          onClose={() => setEditingPackage(null)}
          onSave={updatePackage}
        />

        <SmsImportModal
          isOpen={isSmsModalOpen}
          onClose={() => setIsSmsModalOpen(false)}
          onImportBatch={addPackagesBatch}
          existingPickupCodes={existingPickupCodes}
        />

        <PickupHeatmapModal
          isOpen={isHeatmapOpen}
          onClose={() => setIsHeatmapOpen(false)}
          packages={heatmapPackages}
        />

        <ConfirmDialog
          isOpen={Boolean(deleteConfirmId)}
          title="删除包裹"
          message="删除后可在 3 天内通过历史/撤销保护避免旧短信重复导入。"
          confirmLabel="删除"
          confirmVariant="danger"
          onConfirm={confirmDelete}
          onCancel={() => setDeleteConfirmId(null)}
        />

        <ConfirmDialog
          isOpen={batchDeleteConfirmOpen}
          title="批量删除"
          message={`将删除已选的 ${selectedIds.size} 个包裹。`}
          confirmLabel="删除"
          confirmVariant="danger"
          onConfirm={confirmBatchDelete}
          onCancel={() => setBatchDeleteConfirmOpen(false)}
        />
      </div>
    </div>
  );
};

export default App;
