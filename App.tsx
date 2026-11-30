import React, { useState, useEffect, useCallback, useRef, useMemo, useTransition } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { PackageData } from './types';
import { isNativePlatform } from './services/smsService';
import { normalizePickupCode } from './services/pickupTextRules';
import { isVisibleInList } from './services/packageLifecycle';
import { extractInfosFromTextSync } from './services/extractionService';
import {
  OcrReader,
  OcrImageItem,
  SharedBatchPayload,
  extractPackagesFromOcrText,
  getOcrAutoDeletePreference,
} from './services/ocrService';
import { IncomingPackageInput } from './services/packageLifecycle';
import { useTheme } from './hooks/useTheme';
import { usePackages } from './hooks/usePackages';
import { useSmsAutoSync } from './hooks/useSmsAutoSync';
import { useAppUpdate } from './hooks/useAppUpdate';
import PackageCard from './components/PackageCard';
import EditPackageModal from './components/EditPackageModal';
import SmsImportModal from './components/SmsImportModal';
import ConfirmDialog from './components/ConfirmDialog';
import Onboarding from './components/Onboarding';
import PackageListToolbar from './components/PackageListToolbar';
import UpdateModal from './components/UpdateModal';
import ImportTabView, { ImportSubTab } from './components/ImportTabView';
import SettingsStatsView from './components/SettingsStatsView';
import BottomSheet from './components/BottomSheet';

type MainTab = 'packages' | 'import' | 'settings';

interface ShareReviewState {
  image: OcrImageItem;
  text: string;
  errorMessage: string;
}

const SEARCH_DEBOUNCE_MS = 180;

const App: React.FC = () => {
  const { isDarkMode, toggleTheme } = useTheme();
  const {
    packages,
    statPackages,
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
  const {
    currentVersion,
    status: updateStatus,
    releaseInfo,
    errorMessage: updateErrorMessage,
    downloadProgress,
    hasCachedApk,
    lastCheckedAt,
    hasAvailableUpdate,
    showUpdateBanner,
    checkForUpdates,
    startInAppUpdate,
    installDownloadedApk,
    cancelDownload,
    openInstallPermissionSettings,
    openReleasePage,
    ignoreCurrentVersion,
    dismissBanner,
  } = useAppUpdate();

  const [activeTab, setActiveTab] = useState<MainTab>('packages');
  const [importSubTab, setImportSubTab] = useState<ImportSubTab>('ocr');
  const [importPrefillText, setImportPrefillText] = useState('');

  const [filter, setFilter] = useState<'active' | 'history'>('active');
  const [isSmsModalOpen, setIsSmsModalOpen] = useState(false);
  const [isUpdateModalOpen, setIsUpdateModalOpen] = useState(false);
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

  const [copyToastCode, setCopyToastCode] = useState<string | null>(null);
  const [actionToast, setActionToast] = useState<string | null>(null);
  const [shareProcessingText, setShareProcessingText] = useState<string | null>(null);
  const [shareReview, setShareReview] = useState<ShareReviewState | null>(null);

  const [, startTransition] = useTransition();
  const searchDebounceTimerRef = useRef<number | null>(null);
  const copyToastTimerRef = useRef<number | null>(null);
  const actionToastTimerRef = useRef<number | null>(null);
  const processedShareIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    localStorage.setItem('packages_sort_by', sortBy);
    localStorage.setItem('packages_sort_direction', sortDirection);
  }, [sortBy, sortDirection]);

  useEffect(() => {
    return () => {
      if (searchDebounceTimerRef.current) {
        window.clearTimeout(searchDebounceTimerRef.current);
      }
      if (copyToastTimerRef.current) {
        window.clearTimeout(copyToastTimerRef.current);
      }
      if (actionToastTimerRef.current) {
        window.clearTimeout(actionToastTimerRef.current);
      }
    };
  }, []);

  const showNoticeToast = useCallback((message: string) => {
    setActionToast(message);
    if (actionToastTimerRef.current) {
      window.clearTimeout(actionToastTimerRef.current);
    }
    actionToastTimerRef.current = window.setTimeout(() => {
      setActionToast(null);
      actionToastTimerRef.current = null;
    }, 3200);
  }, []);

  const handleCompleteOnboarding = useCallback(() => {
    localStorage.setItem('has_seen_onboarding', 'true');
    setShowOnboarding(false);
  }, []);

  // 系统分享自动 OCR 入库与删图处理
  const processSharedBatch = useCallback(
    async (batch: SharedBatchPayload) => {
      if (!batch?.batchId || processedShareIdsRef.current.has(batch.batchId)) {
        return;
      }
      processedShareIdsRef.current.add(batch.batchId);

      if (showOnboarding) {
        handleCompleteOnboarding();
      }

      if (batch.kind === 'text' && batch.text) {
        try {
          const infos = extractInfosFromTextSync(batch.text);
          const result = addPackagesBatch(
            infos.map((info) => ({
              info,
              originalText: batch.text!,
              sender: '系统分享',
            }))
          );
          setActiveTab('packages');
          setFilter('active');
          if (result.addedCount > 0 || result.updatedCount > 0) {
            showNoticeToast(`已从分享导入 ${result.addedCount || result.updatedCount} 个包裹`);
          } else {
            showNoticeToast('分享的取件码已在列表中');
          }
        } catch {
          setImportPrefillText(batch.text);
          setImportSubTab('sms');
          setActiveTab('import');
          showNoticeToast('未能自动提取分享文本，可在此核对或手动填写');
        }
        return;
      }

      const sharedImages = batch.images || [];
      if (sharedImages.length === 0) {
        return;
      }

      const tempUrisToClean: string[] = [];
      let failedReviewCandidate: ShareReviewState | null = null;

      try {
        setShareProcessingText(`正在本地 AI 识别分享的 ${sharedImages.length} 张图片…`);

        const inputsWithSource: Array<{ image: OcrImageItem; input: IncomingPackageInput }> = [];
        let failedCount = 0;

        for (let i = 0; i < sharedImages.length; i += 1) {
          const img = sharedImages[i];
          if (img.tempUri) {
            tempUrisToClean.push(img.tempUri);
          }
          if (sharedImages.length > 1) {
            setShareProcessingText(`正在识别分享图片 (${i + 1}/${sharedImages.length})…`);
          }

          let recognizedText = '';
          try {
            const res = await OcrReader.recognizeImage({ uri: img.uri });
            recognizedText = res.text || '';
            const { normalizedText, infos } = extractPackagesFromOcrText(recognizedText);
            for (const info of infos) {
              inputsWithSource.push({
                image: img,
                input: {
                  info,
                  originalText: normalizedText,
                  sourceTimestamp: img.dateAdded || Date.now(),
                  preferSourceTimestamp: Boolean(img.dateAdded),
                  sender: '分享识图',
                },
              });
            }
          } catch (err) {
            failedCount += 1;
            if (!failedReviewCandidate) {
              failedReviewCandidate = {
                image: img,
                text: recognizedText,
                errorMessage:
                  err instanceof Error ? err.message : '未能从分享图片中提取取件码',
              };
            }
          }
        }

        if (inputsWithSource.length === 0) {
          if (failedReviewCandidate) {
            setShareReview(failedReviewCandidate);
          } else {
            showNoticeToast('分享图片未识别出取件码');
          }
          return;
        }

        const mergeResult = addPackagesBatch(inputsWithSource.map((entry) => entry.input));
        const addedIdSet = new Set(mergeResult.addedIds ?? []);
        const updatedIdSet = new Set(mergeResult.updatedIds ?? []);
        const affectedCodes = new Set<string>();
        for (const pkg of mergeResult.next) {
          if (addedIdSet.has(pkg.id) || updatedIdSet.has(pkg.id)) {
            affectedCodes.add(normalizePickupCode(pkg.pickupCode));
          }
        }

        const matchedMap = new Map<string, OcrImageItem>();
        for (const entry of inputsWithSource) {
          if (affectedCodes.has(normalizePickupCode(entry.input.info.pickupCode))) {
            matchedMap.set(entry.image.uri, entry.image);
          }
        }
        const matchedImages = Array.from(matchedMap.values());
        const autoDelete = getOcrAutoDeletePreference();
        const deletableUris = matchedImages
          .map((img) => img.deleteUri)
          .filter((uri): uri is string => Boolean(uri));
        const hasNonMediaShare = matchedImages.some((img) => !img.deleteUri);

        let deletedCount = 0;
        let deleteCancelled = false;
        if (autoDelete && deletableUris.length > 0) {
          try {
            const delOutcome = await OcrReader.deleteImages({ uris: deletableUris });
            deletedCount = delOutcome.deletedCount;
            deleteCancelled = Boolean(delOutcome.cancelled);
          } catch {
            // 忽略删图异常，不阻断入库结果提示
          }
        }

        setActiveTab('packages');
        setFilter('active');

        const parts: string[] = [];
        if (mergeResult.addedCount > 0) {
          parts.push(`已通过分享导入 ${mergeResult.addedCount} 个包裹`);
        } else if (mergeResult.updatedCount > 0) {
          parts.push(`已更新 ${mergeResult.updatedCount} 个包裹`);
        } else if (mergeResult.skippedCount > 0) {
          parts.push('分享的取件码已在列表中');
        }

        if (autoDelete) {
          if (deletedCount > 0) {
            parts.push(`已自动删除 ${deletedCount} 张原图`);
          } else if (deleteCancelled) {
            parts.push('已取消删图，原图保留');
          } else if (hasNonMediaShare && (mergeResult.addedCount > 0 || mergeResult.updatedCount > 0)) {
            parts.push('私有分享图无法自动删原图');
          }
        }

        if (failedCount > 0) {
          parts.push(`${failedCount} 张未识别出取件码`);
        }

        if (parts.length > 0) {
          showNoticeToast(parts.join('，'));
        }

        if (failedReviewCandidate && mergeResult.addedCount === 0 && mergeResult.updatedCount === 0) {
          setShareReview(failedReviewCandidate);
        }
      } finally {
        setShareProcessingText(null);
        if (tempUrisToClean.length > 0) {
          void OcrReader.cleanupTempFiles({ uris: tempUrisToClean }).catch(() => undefined);
        }
      }
    },
    [addPackagesBatch, handleCompleteOnboarding, showNoticeToast, showOnboarding]
  );

  useEffect(() => {
    if (!isNative) return;
    let active = true;

    void OcrReader.consumePendingShares()
      .then((res) => {
        if (!active || !res?.batches?.length) return;
        void (async () => {
          for (const batch of res.batches) {
            await processSharedBatch(batch);
          }
        })();
      })
      .catch(() => undefined);

    const listenerPromise = OcrReader.addListener('shareReceived', (payload) => {
      if (!active) return;
      void processSharedBatch(payload);
    });

    return () => {
      active = false;
      void listenerPromise.then((handle) => handle.remove()).catch(() => undefined);
    };
  }, [isNative, processSharedBatch]);

  // Android 物理返回键拦截：优先关闭弹窗/复核/多选/搜索，再返回待取列表，最后退出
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
      if (shareReview) {
        setShareReview(null);
        return;
      }
      if (editingPackage) {
        setEditingPackage(null);
        return;
      }
      if (isSmsModalOpen) {
        setIsSmsModalOpen(false);
        return;
      }
      if (isUpdateModalOpen) {
        setIsUpdateModalOpen(false);
        return;
      }
      if (activeTab === 'packages' && selectionMode) {
        setSelectionMode(false);
        setSelectedIds(new Set());
        return;
      }
      if (activeTab === 'packages' && (showFilterPanel || searchInput || courierFilter !== 'all')) {
        setShowFilterPanel(false);
        setSearchInput('');
        setSearchQuery('');
        setCourierFilter('all');
        return;
      }
      if (activeTab !== 'packages') {
        setActiveTab('packages');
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
    activeTab,
    batchDeleteConfirmOpen,
    deleteConfirmId,
    shareReview,
    editingPackage,
    isSmsModalOpen,
    isUpdateModalOpen,
    selectionMode,
    showFilterPanel,
    searchInput,
    courierFilter,
  ]);

  const handleCopySuccess = useCallback((code: string) => {
    setCopyToastCode(code);
    if (copyToastTimerRef.current) {
      window.clearTimeout(copyToastTimerRef.current);
    }
    copyToastTimerRef.current = window.setTimeout(() => {
      setCopyToastCode(null);
      copyToastTimerRef.current = null;
    }, 1800);
  }, []);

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

  const handleOpenUpdateModal = useCallback(() => {
    setIsUpdateModalOpen(true);
    if (updateStatus === 'idle' || updateStatus === 'error') {
      void checkForUpdates({ manual: true });
    }
  }, [checkForUpdates, updateStatus]);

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

  const handleShareReviewImport = async () => {
    if (!shareReview) return;
    try {
      const { normalizedText, infos } = extractPackagesFromOcrText(shareReview.text);
      const result = addPackagesBatch(
        infos.map((info) => ({
          info,
          originalText: normalizedText,
          sourceTimestamp: shareReview.image.dateAdded || Date.now(),
          preferSourceTimestamp: Boolean(shareReview.image.dateAdded),
          sender: '分享识图',
        }))
      );
      if (result.addedCount > 0 || result.updatedCount > 0) {
        const deleteUri = shareReview.image.deleteUri;
        setShareReview(null);
        if (getOcrAutoDeletePreference() && deleteUri) {
          const outcome = await OcrReader.deleteImages({ uris: [deleteUri] }).catch(() => null);
          showNoticeToast(
            outcome?.deletedCount ? '已导入包裹，并自动删除原图' : '已成功导入包裹'
          );
        } else {
          showNoticeToast('已成功导入包裹');
        }
        setActiveTab('packages');
      } else {
        showNoticeToast('该取件码已在列表中');
      }
    } catch (err) {
      showNoticeToast(err instanceof Error ? err.message : '仍未提取到取件码，可尝试手动填写');
    }
  };

  const hasActiveSearchOrFilter =
    Boolean(searchInput.trim()) ||
    courierFilter !== 'all' ||
    sortBy !== 'time' ||
    sortDirection !== 'desc';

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
        ? '切换到下方「手动导入」，或直接分享截图到取件助手。'
        : '标记已取件后，记录会在这里保留 3 天。';

  if (showOnboarding) {
    return <Onboarding onComplete={handleCompleteOnboarding} isDarkMode={isDarkMode} />;
  }

  return (
    <div className="min-h-screen pb-safe transition-colors duration-200 bg-[#F3F5F9] dark:bg-[#090D16]">
      <div className="max-w-2xl mx-auto min-h-screen flex flex-col">
        {activeTab === 'packages' && (
          <>
            {/* 极简待取包裹顶栏：只保留标题、搜索与多选 */}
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
                    className={`relative w-8 h-8 rounded-full flex items-center justify-center active-scale transition-colors ${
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
                </div>
              </div>

              <div className="mt-3 flex items-center gap-2">
                <div className="relative flex-1 bg-slate-200/75 dark:bg-slate-800/80 p-1 rounded-xl flex">
                  <div
                    className="absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-lg bg-white dark:bg-slate-700 shadow-sm transition-transform duration-200 ease-out"
                    style={{
                      transform: filter === 'history' ? 'translateX(100%)' : 'translateX(0%)',
                    }}
                    aria-hidden="true"
                  />
                  <button
                    type="button"
                    onClick={() => setFilter('active')}
                    className={`relative z-10 flex-1 py-1.5 text-xs font-semibold rounded-lg transition-colors duration-150 ${
                      filter === 'active'
                        ? 'text-slate-900 dark:text-white'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    待取件 ({activeCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilter('history')}
                    className={`relative z-10 flex-1 py-1.5 text-xs font-semibold rounded-lg transition-colors duration-150 ${
                      filter === 'history'
                        ? 'text-slate-900 dark:text-white'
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
                      ? 'bg-blue-600 text-white shadow-sm shadow-blue-500/20'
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

            <main className="px-4 pt-3.5 pb-28 flex-1">
              {showUpdateBanner && releaseInfo && (
                <div className="mb-3 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 text-white px-3.5 py-2.5 shadow-sm shadow-blue-500/20 flex items-center justify-between gap-2 animate-fade-in">
                  <button
                    type="button"
                    onClick={handleOpenUpdateModal}
                    className="flex items-center gap-2 min-w-0 flex-1 text-left"
                  >
                    <span className="px-1.5 py-0.5 rounded-md bg-white/20 text-[10px] font-bold flex-shrink-0">
                      新版本
                    </span>
                    <span className="text-xs font-semibold truncate">
                      v{releaseInfo.version} 已发布，点击立即更新
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={dismissBanner}
                    aria-label="关闭更新提示"
                    className="w-6 h-6 rounded-full hover:bg-white/15 flex items-center justify-center text-white/85 flex-shrink-0"
                  >
                    ×
                  </button>
                </div>
              )}

              {sortedPackages.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 text-center animate-fade-in">
                  <div className="w-20 h-20 bg-white dark:bg-slate-800/80 rounded-3xl flex items-center justify-center mb-4 text-blue-500/80 dark:text-blue-400 shadow-sm border border-slate-200/60 dark:border-slate-800">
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
                  <h3 className="text-lg font-semibold text-slate-900 dark:text-white">
                    {emptyTitle}
                  </h3>
                  <p className="text-slate-500 dark:text-slate-400 mt-1.5 text-sm max-w-[260px]">
                    {emptyDescription}
                  </p>

                  {filter === 'active' && !searchQuery.trim() && courierFilter === 'all' && (
                    <div className="mt-5 flex items-center justify-center flex-wrap gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setImportSubTab(isNative ? 'ocr' : 'sms');
                          setActiveTab('import');
                        }}
                        className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold shadow-sm shadow-blue-500/20 active-scale"
                      >
                        去导入取件码
                      </button>
                      {isNative && (
                        <button
                          type="button"
                          onClick={() => setIsSmsModalOpen(true)}
                          className="px-4 py-2 rounded-xl bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-xs font-semibold active-scale"
                        >
                          读取手机短信
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div key={filter}>
                  {sortedPackages.map((pkg, index) => (
                    <PackageCard
                      key={pkg.id}
                      pkg={pkg}
                      index={index}
                      onToggleStatus={togglePackageStatus}
                      onDelete={handleDeleteRequest}
                      onEdit={setEditingPackage}
                      onCopySuccess={handleCopySuccess}
                      selectionMode={selectionMode}
                      selected={selectedIds.has(pkg.id)}
                      onToggleSelect={togglePackageSelection}
                    />
                  ))}
                </div>
              )}
            </main>
          </>
        )}

        {activeTab === 'import' && (
          <ImportTabView
            subTab={importSubTab}
            onSubTabChange={setImportSubTab}
            prefillText={importPrefillText}
            onClearPrefillText={() => setImportPrefillText('')}
            onImportBatch={addPackagesBatch}
            onOpenSmsImport={() => setIsSmsModalOpen(true)}
            onJumpToPackages={() => {
              setFilter('active');
              setActiveTab('packages');
            }}
            onShowNotice={showNoticeToast}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsStatsView
            packages={statPackages}
            onCopySuccess={handleCopySuccess}
            isDarkMode={isDarkMode}
            onToggleTheme={toggleTheme}
            currentVersion={currentVersion}
            hasAvailableUpdate={hasAvailableUpdate}
            newVersionTag={releaseInfo?.version}
            onOpenUpdateModal={handleOpenUpdateModal}
          />
        )}

        {/* 分享 OCR 识别中浮层 */}
        {shareProcessingText && (
          <div className="fixed top-safe-top inset-x-4 mt-3 z-40 flex justify-center pointer-events-none">
            <div className="px-4 py-2.5 rounded-full bg-slate-900/95 dark:bg-slate-800 text-white text-xs font-semibold shadow-lg flex items-center gap-2">
              <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
              <span>{shareProcessingText}</span>
            </div>
          </div>
        )}

        {/* 复制成功轻提示 */}
        {copyToastCode && !undoState && (
          <div className="fixed bottom-20 inset-x-4 z-40 flex justify-center pointer-events-none">
            <div className="px-4 py-2.5 rounded-full bg-emerald-600 text-white text-xs font-semibold shadow-lg shadow-emerald-600/25 flex items-center gap-1.5 animate-toast-up">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 20 20"
                fill="currentColor"
                className="w-4 h-4"
              >
                <path
                  fillRule="evenodd"
                  d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z"
                  clipRule="evenodd"
                />
              </svg>
              <span>已复制取件码 {copyToastCode}</span>
            </div>
          </div>
        )}

        {/* 操作结果提示 */}
        {actionToast && !copyToastCode && !undoState && (
          <div className="fixed bottom-20 inset-x-4 z-40 flex justify-center pointer-events-none">
            <div className="px-4 py-2.5 rounded-full bg-slate-900 dark:bg-slate-800 text-white text-xs font-semibold shadow-lg animate-toast-up max-w-md truncate">
              {actionToast}
            </div>
          </div>
        )}

        {/* Snackbar 撤销浮层 */}
        {undoState && (
          <div className="fixed bottom-20 inset-x-4 z-40 flex justify-center pointer-events-none">
            <div className="w-full max-w-md pointer-events-auto px-4 py-3 rounded-2xl bg-slate-900 dark:bg-slate-800 text-white shadow-xl flex items-center justify-between gap-3 animate-toast-up">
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

        {/* 底部三 Tab 平行导航栏 */}
        <nav
          aria-label="主导航"
          className="fixed bottom-0 inset-x-0 z-20 glass-panel border-t border-slate-200/70 dark:border-slate-800/80 pb-safe"
        >
          <div className="max-w-2xl mx-auto grid grid-cols-3 h-14">
            <button
              type="button"
              onClick={() => setActiveTab('packages')}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors ${
                activeTab === 'packages'
                  ? 'text-blue-600 dark:text-blue-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 20 20"
                fill="currentColor"
                className="w-5 h-5"
              >
                <path d="M10.75 16.82A7.462 7.462 0 0115 15.5c.71 0 1.396.098 2.046.282A.75.75 0 0018 15.06v-11a.75.75 0 00-.546-.721A9.006 9.006 0 0015 3a8.963 8.963 0 00-4.25 1.065V16.82zM9.25 4.065A8.963 8.963 0 005 3c-.85 0-1.673.118-2.454.339A.75.75 0 002 4.06v11a.75.75 0 00.954.721A7.506 7.506 0 015 15.5c1.579 0 3.042.487 4.25 1.32V4.065z" />
              </svg>
              <span>待取包裹</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('import')}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors ${
                activeTab === 'import'
                  ? 'text-blue-600 dark:text-blue-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 20 20"
                fill="currentColor"
                className="w-5 h-5"
              >
                <path
                  fillRule="evenodd"
                  d="M10 18a8 8 0 100-16 8 8 0 000 16zm.75-11.25a.75.75 0 00-1.5 0v2.5h-2.5a.75.75 0 000 1.5h2.5v2.5a.75.75 0 001.5 0v-2.5h2.5a.75.75 0 000-1.5h-2.5v-2.5z"
                  clipRule="evenodd"
                />
              </svg>
              <span>手动导入</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className={`relative flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors ${
                activeTab === 'settings'
                  ? 'text-blue-600 dark:text-blue-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <div className="relative">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  className="w-5 h-5"
                >
                  <path
                    fillRule="evenodd"
                    d="M7.84 1.804A1 1 0 018.82 1h2.36a1 1 0 01.98.804l.331 1.652a6.993 6.993 0 011.929 1.115l1.598-.54a1 1 0 011.186.447l1.18 2.044a1 1 0 01-.205 1.251l-1.267 1.113a7.047 7.047 0 010 2.228l1.267 1.113a1 1 0 01.206 1.25l-1.18 2.045a1 1 0 01-1.187.447l-1.598-.54a6.993 6.993 0 01-1.929 1.115l-.33 1.652a1 1 0 01-.98.804H8.82a1 1 0 01-.98-.804l-.331-1.652a6.993 6.993 0 01-1.929-1.115l-1.598.54a1 1 0 01-1.186-.447l-1.18-2.044a1 1 0 01.205-1.251l1.267-1.114a7.05 7.05 0 010-2.227L1.821 7.773a1 1 0 01-.206-1.25l1.18-2.045a1 1 0 011.187-.447l1.598.54A6.993 6.993 0 017.51 3.456l.33-1.652zM10 13a3 3 0 100-6 3 3 0 000 6z"
                    clipRule="evenodd"
                  />
                </svg>
                {hasAvailableUpdate && (
                  <span className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-white dark:ring-slate-900" />
                )}
              </div>
              <span>设置与统计</span>
            </button>
          </div>
        </nav>

        {/* 分享图片未提取出取件码时的轻量复核弹层 */}
        <BottomSheet
          isOpen={Boolean(shareReview)}
          onClose={() => setShareReview(null)}
          maxHeightClass="max-h-[75vh]"
        >
          {shareReview && (
            <div className="px-5 pb-6 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  分享图片识别结果核对
                </h2>
                <button
                  type="button"
                  onClick={() => setShareReview(null)}
                  aria-label="关闭复核弹窗"
                  className="w-7 h-7 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 flex items-center justify-center"
                >
                  ×
                </button>
              </div>
              <p className="text-xs text-rose-600 dark:text-rose-300">{shareReview.errorMessage}</p>
              <textarea
                value={shareReview.text}
                onChange={(e) =>
                  setShareReview((prev) => (prev ? { ...prev, text: e.target.value } : null))
                }
                rows={4}
                placeholder="OCR 识别到的文本…"
                className="w-full p-3 text-xs leading-relaxed rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white outline-none focus:border-blue-500"
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleShareReviewImport()}
                  disabled={!shareReview.text.trim()}
                  className="flex-1 py-2.5 rounded-xl bg-blue-600 text-white text-xs font-semibold disabled:opacity-40"
                >
                  重新提取并导入
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const text = shareReview.text;
                    setShareReview(null);
                    setImportPrefillText(text);
                    setImportSubTab('manual');
                    setActiveTab('import');
                  }}
                  className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold"
                >
                  手动填写
                </button>
              </div>
            </div>
          )}
        </BottomSheet>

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

        <UpdateModal
          isOpen={isUpdateModalOpen}
          onClose={() => setIsUpdateModalOpen(false)}
          isNative={isNative}
          currentVersion={currentVersion}
          status={updateStatus}
          releaseInfo={releaseInfo}
          errorMessage={updateErrorMessage}
          downloadProgress={downloadProgress}
          hasCachedApk={hasCachedApk}
          lastCheckedAt={lastCheckedAt}
          onCheckNow={() => void checkForUpdates({ manual: true })}
          onStartUpdate={() => void startInAppUpdate()}
          onInstallDownloaded={() => void installDownloadedApk()}
          onCancelDownload={() => void cancelDownload()}
          onOpenPermissionSettings={() => void openInstallPermissionSettings()}
          onOpenReleasePage={openReleasePage}
          onIgnoreVersion={ignoreCurrentVersion}
        />

        <ConfirmDialog
          isOpen={Boolean(deleteConfirmId)}
          title="删除包裹"
          message="删除后可在 3 天内通过防重保护避免旧短信重复导入。"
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
