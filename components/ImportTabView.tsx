import React, { useState, useEffect, useCallback } from 'react';
import { formatSmsDate, isNativePlatform } from '../services/smsService';
import {
  OcrReader,
  OcrImageItem,
  extractPackagesFromOcrText,
  getOcrAutoDeletePreference,
} from '../services/ocrService';
import { extractInfosFromTextSync } from '../services/extractionService';
import { COURIER_ICON_DEFINITIONS, detectCourierName } from '../services/courierIcons';
import { normalizePickupCode } from '../services/pickupTextRules';
import { IncomingPackageInput, MergePackagesResult } from '../services/packageLifecycle';

export type ImportSubTab = 'ocr' | 'sms' | 'manual';

interface ImportTabViewProps {
  subTab: ImportSubTab;
  onSubTabChange: (tab: ImportSubTab) => void;
  prefillText?: string;
  onClearPrefillText?: () => void;
  onImportBatch: (items: IncomingPackageInput[]) => MergePackagesResult;
  onOpenSmsImport: () => void;
  onJumpToPackages: () => void;
  onShowNotice: (message: string) => void;
}

interface PendingReviewItem {
  image: OcrImageItem;
  ocrText: string;
  reason: 'failed' | 'duplicate';
  errorMessage: string;
  matchedCodes?: string[];
}

const COURIER_PRESETS = COURIER_ICON_DEFINITIONS.map((item) => item.label);

const ImportTabView: React.FC<ImportTabViewProps> = ({
  subTab,
  onSubTabChange,
  prefillText = '',
  onClearPrefillText,
  onImportBatch,
  onOpenSmsImport,
  onJumpToPackages,
  onShowNotice,
}) => {
  const isNative = isNativePlatform();

  // OCR 状态
  const [hasPermission, setHasPermission] = useState<boolean | null>(null);
  const [partialPermission, setPartialPermission] = useState(false);
  const [screenshotsOnly, setScreenshotsOnly] = useState(true);
  const [images, setImages] = useState<OcrImageItem[]>([]);
  const [loadingImages, setLoadingImages] = useState(false);
  const [processingUri, setProcessingUri] = useState<string | null>(null);
  const [batchProgress, setBatchProgress] = useState<{ current: number; total: number } | null>(
    null
  );
  const [selectedUris, setSelectedUris] = useState<Set<string>>(new Set());
  const [pendingReview, setPendingReview] = useState<PendingReviewItem | null>(null);
  const [reviewText, setReviewText] = useState('');

  // 短信粘贴 & 手动填写状态
  const [textInput, setTextInput] = useState(prefillText);
  const [manualCode, setManualCode] = useState('');
  const [manualLocation, setManualLocation] = useState('');
  const [manualAddress, setManualAddress] = useState('');
  const [manualCourier, setManualCourier] = useState('未知');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (prefillText) {
      setTextInput(prefillText);
    }
  }, [prefillText]);

  const loadImages = useCallback(async (onlyScreenshots: boolean) => {
    try {
      setLoadingImages(true);
      setError(null);
      setSelectedUris(new Set());
      const result = await OcrReader.listRecentImages({
        limit: 48,
        screenshotsOnly: onlyScreenshots,
      });
      setImages(result.images || []);
      setPartialPermission(Boolean(result.partial));
    } catch (err) {
      setError(err instanceof Error ? err.message : '读取相册图片失败');
    } finally {
      setLoadingImages(false);
    }
  }, []);

  const checkPermissionAndLoad = useCallback(
    async (onlyScreenshots: boolean) => {
      try {
        const status = await OcrReader.checkImagePermission();
        setHasPermission(status.granted);
        setPartialPermission(Boolean(status.partial));
        if (status.granted) {
          void loadImages(onlyScreenshots);
        }
      } catch {
        setError('检查图片权限失败');
      }
    },
    [loadImages]
  );

  useEffect(() => {
    if (subTab === 'ocr' && isNative) {
      void checkPermissionAndLoad(screenshotsOnly);
    }
  }, [subTab, isNative, screenshotsOnly, checkPermissionAndLoad]);

  const handleRequestPermission = async () => {
    try {
      setLoadingImages(true);
      setError(null);
      const status = await OcrReader.requestImagePermission();
      setHasPermission(status.granted);
      setPartialPermission(Boolean(status.partial));
      if (status.granted) {
        void loadImages(screenshotsOnly);
      } else {
        setError('需要图片权限才能读取截图并在导入后自动删除');
      }
    } catch {
      setError('请求权限失败');
    } finally {
      setLoadingImages(false);
    }
  };

  const tryAutoDeleteImages = useCallback(
    async (items: OcrImageItem[]): Promise<{ deletedCount: number; cancelled: boolean }> => {
      if (!getOcrAutoDeletePreference() || items.length === 0) {
        return { deletedCount: 0, cancelled: false };
      }
      const targetUris = items
        .map((item) => item.deleteUri || item.uri)
        .filter((uri): uri is string => Boolean(uri));
      if (targetUris.length === 0) {
        return { deletedCount: 0, cancelled: false };
      }

      try {
        const deleteRes = await OcrReader.deleteImages({ uris: targetUris });
        if (deleteRes.deletedUris.length > 0) {
          const deletedSet = new Set(deleteRes.deletedUris);
          setImages((prev) =>
            prev.filter((item) => !deletedSet.has(item.deleteUri || item.uri) && !deletedSet.has(item.uri))
          );
          setSelectedUris((prev) => {
            const next = new Set(prev);
            for (const item of items) {
              if (deletedSet.has(item.deleteUri || item.uri) || deletedSet.has(item.uri)) {
                next.delete(item.uri);
              }
            }
            return next;
          });
        }
        return {
          deletedCount: deleteRes.deletedCount,
          cancelled: Boolean(deleteRes.cancelled),
        };
      } catch {
        return { deletedCount: 0, cancelled: false };
      }
    },
    []
  );

  const processSingleImageItem = async (image: OcrImageItem) => {
    try {
      setProcessingUri(image.uri);
      setError(null);
      setPendingReview(null);

      const ocrResult = await OcrReader.recognizeImage({ uri: image.uri });
      const rawText = ocrResult.text || '';

      try {
        const { normalizedText, infos } = extractPackagesFromOcrText(rawText);
        const mergeResult = onImportBatch(
          infos.map((info) => ({
            info,
            originalText: normalizedText,
            sourceTimestamp: image.dateAdded || Date.now(),
            preferSourceTimestamp: Boolean(image.dateAdded),
            sender: 'OCR图片识别',
          }))
        );

        if (mergeResult.addedCount > 0 || mergeResult.updatedCount > 0) {
          const autoDelete = getOcrAutoDeletePreference();
          const deleteOutcome = await tryAutoDeleteImages([image]);
          const countSummary =
            mergeResult.addedCount > 0
              ? `已导入 ${mergeResult.addedCount} 个包裹`
              : `已更新 ${mergeResult.updatedCount} 个包裹`;

          if (!autoDelete) {
            onShowNotice(countSummary);
          } else if (deleteOutcome.deletedCount > 0) {
            onShowNotice(`${countSummary}，已自动删除原图`);
          } else if (deleteOutcome.cancelled) {
            onShowNotice(`${countSummary}（已取消删图，原图保留）`);
          } else {
            onShowNotice(`${countSummary}（该图片受系统限制未能删除）`);
          }
          return;
        }

        setPendingReview({
          image,
          ocrText: normalizedText,
          reason: 'duplicate',
          errorMessage: '识别到的取件码已在列表中（或 3 天内刚删除）。',
          matchedCodes: infos.map((item) => item.pickupCode),
        });
        setReviewText(normalizedText);
      } catch (extractErr) {
        setPendingReview({
          image,
          ocrText: rawText,
          reason: 'failed',
          errorMessage:
            extractErr instanceof Error ? extractErr.message : '未能从识别文本中提取取件码',
        });
        setReviewText(rawText);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '本地 AI OCR 识别失败');
    } finally {
      setProcessingUri(null);
    }
  };

  const handlePickSystemImage = async () => {
    if (processingUri || batchProgress) return;
    try {
      setError(null);
      const picked = await OcrReader.pickSystemImage();
      if (picked.cancelled || !picked.uri) return;
      const pickedItem: OcrImageItem = {
        id: `picked-${Date.now()}`,
        uri: picked.uri,
        deleteUri: picked.deleteUri,
        name: picked.name || '已选图片',
        dateAdded: Date.now(),
        thumbnail: picked.thumbnail || '',
        isTempFile: Boolean(picked.isTempFile),
      };
      await processSingleImageItem(pickedItem);
    } catch (err) {
      setError(err instanceof Error ? err.message : '选择图片失败');
    }
  };

  const handleToggleSelect = (uri: string) => {
    setSelectedUris((prev) => {
      const next = new Set(prev);
      if (next.has(uri)) {
        next.delete(uri);
      } else {
        next.add(uri);
      }
      return next;
    });
  };

  const handleCardClick = (image: OcrImageItem) => {
    if (processingUri || batchProgress) return;
    if (selectedUris.size > 0) {
      handleToggleSelect(image.uri);
      return;
    }
    void processSingleImageItem(image);
  };

  const handleSelectAll = () => {
    setSelectedUris((prev) => {
      if (prev.size === images.length) {
        return new Set();
      }
      return new Set(images.map((item) => item.uri));
    });
  };

  const handleBatchOcr = async () => {
    if (selectedUris.size === 0 || processingUri || batchProgress) return;
    const targetImages = images.filter((img) => selectedUris.has(img.uri));
    if (targetImages.length === 0) return;

    setError(null);
    setPendingReview(null);
    setBatchProgress({ current: 0, total: targetImages.length });

    const inputsWithSource: Array<{ image: OcrImageItem; input: IncomingPackageInput }> = [];
    let failedCount = 0;

    for (let i = 0; i < targetImages.length; i += 1) {
      const img = targetImages[i];
      setBatchProgress({ current: i + 1, total: targetImages.length });
      try {
        const ocrResult = await OcrReader.recognizeImage({ uri: img.uri });
        const { normalizedText, infos } = extractPackagesFromOcrText(ocrResult.text || '');
        for (const info of infos) {
          inputsWithSource.push({
            image: img,
            input: {
              info,
              originalText: normalizedText,
              sourceTimestamp: img.dateAdded || Date.now(),
              preferSourceTimestamp: Boolean(img.dateAdded),
              sender: 'OCR图片识别',
            },
          });
        }
      } catch {
        failedCount += 1;
      }
    }

    setBatchProgress(null);

    if (inputsWithSource.length === 0) {
      setError(`已扫描 ${targetImages.length} 张图片，未提取到有效取件码，原图已保留。`);
      return;
    }

    const mergeResult = onImportBatch(inputsWithSource.map((entry) => entry.input));
    const addedIdSet = new Set(mergeResult.addedIds ?? []);
    const updatedIdSet = new Set(mergeResult.updatedIds ?? []);
    const affectedCodes = new Set<string>();
    for (const pkg of mergeResult.next) {
      if (addedIdSet.has(pkg.id) || updatedIdSet.has(pkg.id)) {
        affectedCodes.add(normalizePickupCode(pkg.pickupCode));
      }
    }

    const matchedImagesMap = new Map<string, OcrImageItem>();
    for (const entry of inputsWithSource) {
      if (affectedCodes.has(normalizePickupCode(entry.input.info.pickupCode))) {
        matchedImagesMap.set(entry.image.uri, entry.image);
      }
    }
    const itemsToDelete = Array.from(matchedImagesMap.values());
    const deleteOutcome = await tryAutoDeleteImages(itemsToDelete);
    setSelectedUris(new Set());

    const summaryParts: string[] = [];
    if (mergeResult.addedCount > 0) summaryParts.push(`已导入 ${mergeResult.addedCount} 个包裹`);
    if (mergeResult.updatedCount > 0) summaryParts.push(`更新 ${mergeResult.updatedCount} 个包裹`);
    if (deleteOutcome.deletedCount > 0) summaryParts.push(`已删除 ${deleteOutcome.deletedCount} 张原图`);
    if (summaryParts.length > 0) {
      onShowNotice(summaryParts.join('，'));
    }

    const warnings: string[] = [];
    if (failedCount > 0) warnings.push(`${failedCount} 张未识别出取件码（已保留）`);
    if (mergeResult.skippedCount > 0) warnings.push(`${mergeResult.skippedCount} 个取件码已存在`);
    if (warnings.length > 0) {
      setError(warnings.join('；'));
    }
  };

  const handleReviewImport = async () => {
    if (!pendingReview) return;
    setError(null);
    try {
      const { normalizedText, infos } = extractPackagesFromOcrText(reviewText);
      const mergeResult = onImportBatch(
        infos.map((info) => ({
          info,
          originalText: normalizedText,
          sourceTimestamp: pendingReview.image.dateAdded || Date.now(),
          preferSourceTimestamp: Boolean(pendingReview.image.dateAdded),
          sender: 'OCR图片识别',
        }))
      );
      if (mergeResult.addedCount > 0 || mergeResult.updatedCount > 0) {
        const targetImage = pendingReview.image;
        setPendingReview(null);
        setReviewText('');
        const deleteOutcome = await tryAutoDeleteImages([targetImage]);
        onShowNotice(
          deleteOutcome.deletedCount > 0 ? '已导入包裹并删除原图' : '已成功导入包裹'
        );
      } else {
        setError('该取件码已存在或 3 天内刚删除。');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '仍未提取到取件码，可尝试修正文字或手动填写。');
    }
  };

  const handleManualDeletePending = async () => {
    if (!pendingReview) return;
    const targetUri = pendingReview.image.deleteUri || pendingReview.image.uri;
    try {
      const outcome = await OcrReader.deleteImages({ uris: [targetUri] });
      if (outcome.deletedCount > 0) {
        setImages((prev) => prev.filter((item) => item.uri !== pendingReview.image.uri));
        setPendingReview(null);
        setReviewText('');
        onShowNotice('已删除对应图片');
      } else if (outcome.cancelled) {
        setError('已取消删除，图片保留。');
      } else {
        setError('未能删除该图片，可能受系统权限限制。');
      }
    } catch {
      setError('删除图片失败');
    }
  };

  const handleSmsSubmit = () => {
    const raw = textInput.trim();
    if (!raw) return;
    setError(null);
    try {
      const infos = extractInfosFromTextSync(raw);
      const result = onImportBatch(
        infos.map((info) => ({
          info,
          originalText: raw,
        }))
      );
      if (result.addedCount > 0 || result.updatedCount > 0) {
        setTextInput('');
        onClearPrefillText?.();
        onShowNotice(`已导入 ${result.addedCount || result.updatedCount} 个包裹`);
        onJumpToPackages();
      } else {
        setError('取件码已存在或 3 天内刚删除，未重复导入。');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '识别失败，可切换「手动填写」录入。');
    }
  };

  const handleManualSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const code = normalizePickupCode(manualCode);
    if (!code) {
      setError('请输入取件码');
      return;
    }
    setError(null);
    const location = manualLocation.trim() || '未知';
    const courier =
      manualCourier !== '未知'
        ? manualCourier
        : detectCourierName(textInput || location, undefined, location);

    const result = onImportBatch([
      {
        info: {
          pickupCode: code,
          location,
          address: manualAddress.trim() || undefined,
          courier,
        },
        originalText: textInput.trim() || '手动录入',
      },
    ]);

    if (result.addedCount > 0 || result.updatedCount > 0) {
      setManualCode('');
      setManualLocation('');
      setManualAddress('');
      setManualCourier('未知');
      setTextInput('');
      onClearPrefillText?.();
      onShowNotice(`已保存取件码 ${code}`);
      onJumpToPackages();
    } else {
      setError('该取件码已存在或 3 天内刚删除。');
    }
  };

  const isBusy = Boolean(processingUri || batchProgress);
  const subTabIndex = subTab === 'ocr' ? 0 : subTab === 'sms' ? 1 : 2;

  return (
    <div className="flex flex-col flex-1">
      {/* 顶部简洁导航区 */}
      <header className="sticky top-0 z-10 px-4 pt-safe-top pb-3 glass-panel">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-[19px] font-bold text-slate-900 dark:text-white tracking-tight">
            手动导入
          </h1>
          {isNative && (
            <button
              type="button"
              onClick={onOpenSmsImport}
              className="px-3 py-1.5 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/70 text-xs font-semibold flex items-center gap-1.5 active-scale"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 20 20"
                fill="currentColor"
                className="w-3.5 h-3.5"
              >
                <path d="M3 4a2 2 0 00-2 2v1.161l8.441 4.221a1.25 1.25 0 001.118 0L19 7.162V6a2 2 0 00-2-2H3z" />
                <path d="M19 8.839l-7.77 3.885a2.75 2.75 0 01-2.46 0L1 8.839V14a2 2 0 002 2h14a2 2 0 002-2V8.839z" />
              </svg>
              <span>读取短信</span>
            </button>
          )}
        </div>

        <div className="mt-3 relative bg-slate-200/75 dark:bg-slate-800/80 p-1 rounded-xl grid grid-cols-3">
          <div
            className="absolute top-1 bottom-1 left-1 w-[calc(33.333%-3px)] rounded-lg bg-white dark:bg-slate-700 shadow-sm transition-transform duration-200 ease-out"
            style={{ transform: `translateX(${subTabIndex * 100}%)` }}
            aria-hidden="true"
          />
          {[
            { id: 'ocr' as const, label: '识图 OCR' },
            { id: 'sms' as const, label: '粘贴短信' },
            { id: 'manual' as const, label: '手动填写' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setError(null);
                onSubTabChange(tab.id);
              }}
              className={`relative z-10 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                subTab === tab.id
                  ? 'text-slate-900 dark:text-white'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </header>

      <main className="px-4 pt-3 pb-28 flex-1 space-y-3">
        {error && (
          <div className="p-3 bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-300 text-xs font-medium rounded-xl flex items-center justify-between gap-2 animate-fade-in">
            <span>{error}</span>
            {subTab === 'sms' && (
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  onSubTabChange('manual');
                }}
                className="text-blue-600 dark:text-blue-400 font-semibold flex-shrink-0 underline"
              >
                改为手动填
              </button>
            )}
          </div>
        )}

        {subTab === 'ocr' && (
          <div className="space-y-3">
            {!isNative ? (
              <div className="rounded-2xl bg-white dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-800 p-8 text-center">
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  仅 Android 客户端支持
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                  本地 AI 离线识图与系统分享 OCR 需要在 Android 客户端中使用，桌面端请切换「粘贴短信」或「手动填写」。
                </p>
              </div>
            ) : (
              <>
                {/* 极简一行控制条：截图/全部 + 系统相册 */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center bg-slate-200/70 dark:bg-slate-800 p-0.5 rounded-lg">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setScreenshotsOnly(true)}
                      className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors ${
                        screenshotsOnly
                          ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      截图
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setScreenshotsOnly(false)}
                      className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors ${
                        !screenshotsOnly
                          ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      全部
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handlePickSystemImage()}
                    className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200/80 dark:border-slate-700 text-xs font-semibold active-scale disabled:opacity-40"
                  >
                    系统相册
                  </button>
                </div>

                {/* 仅在勾选图片或批处理中动态出现的批量操作栏 */}
                {(selectedUris.size > 0 || batchProgress) && (
                  <div className="flex items-center justify-between rounded-xl bg-blue-50 dark:bg-blue-950/50 border border-blue-200/80 dark:border-blue-800/60 px-3 py-2 animate-fade-in">
                    <span className="text-xs font-semibold text-blue-700 dark:text-blue-300">
                      {batchProgress
                        ? `正在识别 ${batchProgress.current} / ${batchProgress.total}…`
                        : `已选 ${selectedUris.size} 张`}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleSelectAll}
                        disabled={isBusy}
                        className="px-2 py-1 text-xs font-semibold text-slate-600 dark:text-slate-300"
                      >
                        {selectedUris.size === images.length ? '取消' : '全选'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleBatchOcr()}
                        disabled={isBusy}
                        className="px-3 py-1 rounded-lg bg-blue-600 text-white text-xs font-semibold active-scale disabled:opacity-50"
                      >
                        {batchProgress ? '识别中…' : '识别并导入'}
                      </button>
                    </div>
                  </div>
                )}

                {hasPermission === false && (
                  <div className="rounded-2xl bg-white dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-800 p-8 text-center">
                    <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                      需要相册图片权限
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
                      授权后可直接在这里点选截图，也可随时从其他应用分享图片到取件助手。
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleRequestPermission()}
                      disabled={loadingImages}
                      className="mt-4 px-5 py-2.5 bg-blue-600 text-white text-xs font-semibold rounded-xl active-scale disabled:opacity-50"
                    >
                      {loadingImages ? '请求中…' : '授权读取截图'}
                    </button>
                  </div>
                )}

                {hasPermission === true && partialPermission && (
                  <div className="px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 text-xs flex items-center justify-between gap-2">
                    <span>仅授权了部分图片，可使用「系统相册」或重新授权。</span>
                    <button
                      type="button"
                      onClick={() => void handleRequestPermission()}
                      className="font-semibold underline flex-shrink-0"
                    >
                      重新授权
                    </button>
                  </div>
                )}

                {pendingReview && (
                  <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 space-y-2.5">
                    <div className="flex items-start gap-3">
                      {pendingReview.image.thumbnail && (
                        <img
                          src={pendingReview.image.thumbnail}
                          alt={pendingReview.image.name}
                          className="w-12 h-12 rounded-xl object-cover flex-shrink-0 border border-slate-200 dark:border-slate-700"
                        />
                      )}
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                          {pendingReview.reason === 'duplicate'
                            ? `已识别取件码：${pendingReview.matchedCodes?.join('、')}`
                            : '未自动提取到取件码'}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {pendingReview.errorMessage}
                        </p>
                      </div>
                    </div>

                    {pendingReview.reason === 'failed' ? (
                      <>
                        <textarea
                          value={reviewText}
                          onChange={(e) => setReviewText(e.target.value)}
                          rows={3}
                          className="w-full p-2.5 text-xs leading-relaxed rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white outline-none focus:border-blue-500"
                        />
                        <div className="flex items-center gap-2 flex-wrap">
                          <button
                            type="button"
                            onClick={() => void handleReviewImport()}
                            disabled={!reviewText.trim()}
                            className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold disabled:opacity-40"
                          >
                            重新提取
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setTextInput(reviewText);
                              setPendingReview(null);
                              onSubTabChange('manual');
                            }}
                            className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold"
                          >
                            手动填写
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleManualDeletePending()}
                            className="px-3 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-300 text-xs font-semibold"
                          >
                            删图
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setPendingReview(null)}
                          className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold"
                        >
                          保留
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleManualDeletePending()}
                          className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold"
                        >
                          删除原图
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {hasPermission === true && loadingImages && (
                  <div className="flex flex-col items-center justify-center py-12">
                    <div className="w-7 h-7 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-3">加载图片中…</p>
                  </div>
                )}

                {hasPermission === true && !loadingImages && images.length === 0 && (
                  <div className="rounded-2xl bg-white dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-800 p-8 text-center">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      {screenshotsOnly ? '暂无截图文件' : '暂无图片'}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      可在其他应用直接分享图片到「取件助手」，或切换「全部」。
                    </p>
                    {screenshotsOnly && (
                      <button
                        type="button"
                        onClick={() => setScreenshotsOnly(false)}
                        className="mt-3 text-xs font-semibold text-blue-600 dark:text-blue-400"
                      >
                        查看全部图片
                      </button>
                    )}
                  </div>
                )}

                {hasPermission === true && !loadingImages && images.length > 0 && (
                  <div className="grid grid-cols-3 gap-2">
                    {images.map((image) => {
                      const isSelected = selectedUris.has(image.uri);
                      const isProcessing = processingUri === image.uri;

                      return (
                        <div
                          key={image.uri}
                          role="button"
                          tabIndex={0}
                          onClick={() => handleCardClick(image)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              handleCardClick(image);
                            }
                          }}
                          className={`relative aspect-square rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800 border-2 transition-colors cursor-pointer active-scale ${
                            isSelected
                              ? 'border-blue-600 dark:border-blue-400'
                              : 'border-transparent'
                          }`}
                        >
                          <img
                            src={image.thumbnail}
                            alt={image.name || '相册图片'}
                            className="w-full h-full object-cover"
                            loading="lazy"
                          />

                          <button
                            type="button"
                            aria-label={`选择 ${image.name || '图片'}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (!isBusy) {
                                handleToggleSelect(image.uri);
                              }
                            }}
                            className={`absolute top-1.5 right-1.5 w-5 h-5 rounded-full flex items-center justify-center border shadow-sm ${
                              isSelected
                                ? 'bg-blue-600 border-blue-600 text-white'
                                : 'bg-black/40 border-white/80 text-transparent'
                            }`}
                          >
                            <svg
                              xmlns="http://www.w3.org/2000/svg"
                              viewBox="0 0 20 20"
                              fill="currentColor"
                              className="w-3 h-3"
                            >
                              <path
                                fillRule="evenodd"
                                d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z"
                                clipRule="evenodd"
                              />
                            </svg>
                          </button>

                          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/65 to-transparent px-1.5 py-1 pointer-events-none">
                            <span className="block text-[10px] text-white/95 truncate">
                              {image.dateAdded ? formatSmsDate(image.dateAdded) : image.name}
                            </span>
                          </div>

                          {isProcessing && (
                            <div className="absolute inset-0 bg-black/55 flex flex-col items-center justify-center gap-1">
                              <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                              <span className="text-[10px] font-semibold text-white">识别中</span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {subTab === 'sms' && (
          <div className="rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-800 p-4 space-y-3">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              粘贴取件短信，支持一次识别单条短信中的多个取件码。
            </p>
            <textarea
              className="w-full h-40 p-3.5 text-[15px] leading-relaxed rounded-xl outline-none resize-none bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 placeholder-slate-400 text-slate-900 dark:text-white focus:border-blue-500 transition-colors"
              placeholder="在此粘贴短信内容…&#10;例如：【驿小哥】您的顺丰快递已到…可凭1-5-0366到店提取。"
              value={textInput}
              onChange={(event) => setTextInput(event.target.value)}
            />
            <button
              type="button"
              onClick={handleSmsSubmit}
              disabled={!textInput.trim()}
              className="w-full py-3 rounded-xl text-[15px] font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:bg-slate-300 dark:disabled:bg-slate-700 disabled:cursor-not-allowed active-scale shadow-md shadow-blue-500/20"
            >
              识别并添加
            </button>
          </div>
        )}

        {subTab === 'manual' && (
          <form
            onSubmit={handleManualSubmit}
            className="rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-800 p-4 space-y-3"
          >
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                取件码 *
              </label>
              <input
                type="text"
                value={manualCode}
                onChange={(event) => setManualCode(event.target.value)}
                placeholder="例如：1-5-0366 或 839201"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 text-sm font-mono text-slate-900 dark:text-white outline-none focus:border-blue-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  快递/驿站
                </label>
                <select
                  value={manualCourier}
                  onChange={(event) => setManualCourier(event.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                >
                  <option value="未知">自动/未知</option>
                  {COURIER_PRESETS.map((label) => (
                    <option key={label} value={label}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  取件地点
                </label>
                <input
                  type="text"
                  value={manualLocation}
                  onChange={(event) => setManualLocation(event.target.value)}
                  placeholder="如：菜鸟驿站"
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                详细地址（可选）
              </label>
              <input
                type="text"
                value={manualAddress}
                onChange={(event) => setManualAddress(event.target.value)}
                placeholder="如：东门快递柜 2 号门旁"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
              />
            </div>

            <button
              type="submit"
              disabled={!manualCode.trim()}
              className="w-full py-3 rounded-xl text-[15px] font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:bg-slate-300 dark:disabled:bg-slate-700 active-scale shadow-md shadow-blue-500/20"
            >
              保存包裹
            </button>
          </form>
        )}
      </main>
    </div>
  );
};

export default ImportTabView;
