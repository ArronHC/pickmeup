import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  SmsReader,
  SmsMessage,
  isNativePlatform,
  formatSmsDate,
  extractPickupCodesPreview,
} from '../services/smsService';
import { extractInfosFromTextSync } from '../services/extractionService';
import { detectCourierName } from '../services/courierIcons';
import { normalizePickupCode } from '../services/pickupTextRules';
import { IncomingPackageInput, MergePackagesResult } from '../services/packageLifecycle';
import CourierBadge from './CourierBadge';

interface SmsImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportBatch: (items: IncomingPackageInput[]) => MergePackagesResult;
  existingPickupCodes: Set<string>;
}

interface MessagePreviewRow {
  message: SmsMessage;
  previewCodes: string[];
  courier: string;
  alreadyImported: boolean;
}

const SmsImportModal: React.FC<SmsImportModalProps> = ({
  isOpen,
  onClose,
  onImportBatch,
  existingPickupCodes,
}) => {
  const [hasPermission, setHasPermission] = useState<boolean | null>(null);
  const [messages, setMessages] = useState<SmsMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [batchProcessing, setBatchProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [startDate, setStartDate] = useState<string>('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const loadMessages = useCallback(async (sinceTimestamp?: number) => {
    try {
      setLoading(true);
      setError(null);
      setSelectedIds(new Set());
      const result = await SmsReader.getDeliverySms({
        limit: 200,
        sinceDays: 7,
        ...(sinceTimestamp ? { sinceTimestamp } : {}),
      });
      setMessages(result.messages);
    } catch {
      setError('读取短信失败');
    } finally {
      setLoading(false);
    }
  }, []);

  const checkPermission = useCallback(async () => {
    try {
      const result = await SmsReader.checkPermission();
      setHasPermission(result.granted);
      if (result.granted) {
        void loadMessages();
      }
    } catch {
      setError('检查权限失败');
    }
  }, [loadMessages]);

  useEffect(() => {
    if (isOpen && isNativePlatform()) {
      void checkPermission();
    }
    if (isOpen) {
      setSelectedIds(new Set());
      setBatchProcessing(false);
      setError(null);
      setSuccessMessage(null);
    }
  }, [isOpen, checkPermission]);

  const previewRows = useMemo<MessagePreviewRow[]>(() => {
    return messages.map((message) => {
      const previewCodes = extractPickupCodesPreview(message.body);
      const courier = detectCourierName(message.body, undefined, undefined, message.address);
      const alreadyImported =
        previewCodes.length > 0 &&
        previewCodes.every((code) => existingPickupCodes.has(normalizePickupCode(code)));
      return {
        message,
        previewCodes,
        courier,
        alreadyImported,
      };
    });
  }, [messages, existingPickupCodes]);

  if (!isOpen) return null;

  const requestPermission = async () => {
    try {
      setLoading(true);
      const result = await SmsReader.requestPermission();
      setHasPermission(result.granted);
      if (result.granted) {
        void loadMessages();
      } else {
        setError('需要短信权限才能读取取件通知');
      }
    } catch {
      setError('请求权限失败');
    } finally {
      setLoading(false);
    }
  };

  const handleSelectMessage = (message: SmsMessage) => {
    try {
      setProcessingId(message.id);
      setError(null);
      const infos = extractInfosFromTextSync(message.body, { senderHint: message.address });
      const result = onImportBatch(
        infos.map((info) => ({
          info,
          originalText: message.body,
          sourceTimestamp: message.date,
          preferSourceTimestamp: true,
          sender: message.address,
        }))
      );
      if (result.addedCount > 0 || result.updatedCount > 0) {
        onClose();
      } else {
        setError('该取件码已存在或 3 天内刚删除，未重复导入。');
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : '';
      if (errMsg.includes('未提取到取件码')) {
        setError(`无法从该短信提取取件码，来源：${message.address}`);
      } else if (errMsg.includes('不是快递')) {
        setError('该短信属于在途提醒或非取件通知。');
      } else {
        setError(errMsg || '解析短信失败，请重试');
      }
    } finally {
      setProcessingId(null);
    }
  };

  const handleToggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleRowClick = (message: SmsMessage) => {
    if (batchProcessing) return;
    if (selectedIds.size > 0) {
      handleToggleSelect(message.id);
      return;
    }
    handleSelectMessage(message);
  };

  const handleSelectAll = () => {
    setSelectedIds((prev) => {
      if (prev.size === messages.length) {
        return new Set();
      }
      return new Set(messages.map((message) => message.id));
    });
  };

  const handleBatchImport = () => {
    if (selectedIds.size === 0) return;
    setBatchProcessing(true);
    setError(null);
    setSuccessMessage(null);

    const selectedMessages = messages.filter((message) => selectedIds.has(message.id));
    const batchInputs: IncomingPackageInput[] = [];
    let failedCount = 0;
    const failedSources: string[] = [];

    for (const message of selectedMessages) {
      try {
        const infos = extractInfosFromTextSync(message.body, { senderHint: message.address });
        for (const info of infos) {
          batchInputs.push({
            info,
            originalText: message.body,
            sourceTimestamp: message.date,
            preferSourceTimestamp: true,
            sender: message.address,
          });
        }
      } catch {
        failedCount += 1;
        failedSources.push(message.address);
      }
    }

    const mergeResult = batchInputs.length > 0 ? onImportBatch(batchInputs) : null;
    const addedCount = mergeResult?.addedCount ?? 0;
    const duplicateCount = mergeResult?.skippedCount ?? 0;

    setBatchProcessing(false);
    setSelectedIds(new Set());

    const errorParts: string[] = [];
    if (failedCount > 0) {
      const sourcesPreview = failedSources.slice(0, 3).join('、');
      const extra = failedSources.length > 3 ? `等 ${failedSources.length} 条` : '';
      errorParts.push(`${failedCount} 条未识别出取件码（${sourcesPreview}${extra}）`);
    }
    if (duplicateCount > 0) {
      errorParts.push(`${duplicateCount} 条已存在相同取件码`);
    }
    if (errorParts.length > 0) {
      setError(errorParts.join('；'));
    }
    if (addedCount > 0) {
      setSuccessMessage(`成功导入 ${addedCount} 个包裹`);
    }
    if (failedCount === 0 && duplicateCount === 0 && addedCount > 0) {
      onClose();
    }
  };

  const handleStartDateChange = (value: string) => {
    setStartDate(value);
    if (!value) {
      void loadMessages();
      return;
    }
    const sinceTimestamp = new Date(`${value}T00:00:00`).getTime();
    if (!Number.isNaN(sinceTimestamp)) {
      void loadMessages(sinceTimestamp);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <div
        className="absolute inset-0 bg-black/45 dark:bg-black/65 animate-fade-in"
        onClick={onClose}
      />

      <div className="relative w-full max-w-lg sheet-surface rounded-t-[24px] shadow-2xl max-h-[88vh] flex flex-col pb-safe animate-sheet-up">
        <div className="flex justify-center pt-3 pb-2" onClick={onClose}>
          <div className="w-10 h-1 bg-slate-300 dark:bg-slate-700 rounded-full" />
        </div>

        <div className="px-5 pb-3 border-b border-slate-200/70 dark:border-slate-800">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">从短信导入</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                点按单条直接导入，或勾选批量识别
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭短信导入弹窗"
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

          {isNativePlatform() && hasPermission === true && (
            <div className="mt-3 flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 flex-shrink-0">
                  开始日期
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => handleStartDateChange(e.target.value)}
                  className="flex-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => handleStartDateChange('')}
                  className="px-2.5 py-1.5 text-xs font-semibold text-blue-600 dark:text-blue-400"
                >
                  最近7天
                </button>
              </div>
              <div className="flex items-center justify-between bg-slate-50 dark:bg-slate-800/80 rounded-xl px-3 py-2">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  已选 {selectedIds.size} / {messages.length}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSelectAll}
                    disabled={messages.length === 0 || batchProcessing}
                    className="px-2.5 py-1 text-xs font-semibold text-slate-600 dark:text-slate-300 disabled:opacity-40"
                  >
                    {selectedIds.size === messages.length && messages.length > 0 ? '取消全选' : '全选'}
                  </button>
                  <button
                    type="button"
                    onClick={handleBatchImport}
                    disabled={selectedIds.size === 0 || batchProcessing}
                    className="px-3 py-1 text-xs font-semibold rounded-lg text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-40 active-scale"
                  >
                    {batchProcessing ? '处理中…' : '批量导入'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3 no-scrollbar">
          {!isNativePlatform() && (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                仅 Android 原生应用支持
              </h3>
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-1.5 max-w-[250px]">
                短信读取功能仅在 Android 应用中可用，请安装 APK 后使用。
              </p>
            </div>
          )}

          {isNativePlatform() && hasPermission === false && (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                需要短信读取权限
              </h3>
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-1.5 max-w-[250px]">
                仅用于本地提取取件码，所有数据不会离开您的设备。
              </p>
              <button
                type="button"
                onClick={requestPermission}
                disabled={loading}
                className="mt-5 px-6 py-2.5 bg-blue-600 text-white text-sm font-semibold rounded-xl active-scale disabled:opacity-50"
              >
                {loading ? '请求中…' : '授权读取短信'}
              </button>
            </div>
          )}

          {isNativePlatform() && hasPermission === true && loading && (
            <div className="flex flex-col items-center justify-center py-12">
              <div className="w-8 h-8 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-3">正在读取短信…</p>
            </div>
          )}

          {isNativePlatform() && hasPermission === true && !loading && messages.length === 0 && (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                暂无快递短信
              </h3>
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-1.5">
                最近 7 天内未发现相关短信
              </p>
              <button
                type="button"
                onClick={() => void loadMessages()}
                className="mt-4 text-sm text-blue-600 dark:text-blue-400 font-semibold"
              >
                刷新重试
              </button>
            </div>
          )}

          {isNativePlatform() && hasPermission === true && !loading && previewRows.length > 0 && (
            <div className="space-y-2.5">
              {previewRows.map(({ message, previewCodes, courier, alreadyImported }) => {
                const isProcessing = processingId === message.id;
                const isSelected = selectedIds.has(message.id);

                return (
                  <div
                    key={message.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => handleRowClick(message)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        handleRowClick(message);
                      }
                    }}
                    className={`w-full text-left p-3.5 rounded-2xl border transition-colors cursor-pointer active-scale ${
                      isSelected
                        ? 'bg-blue-50/90 dark:bg-blue-950/50 border-blue-300 dark:border-blue-700'
                        : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200/70 dark:border-slate-700/60'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => handleToggleSelect(message.id)}
                        onClick={(e) => e.stopPropagation()}
                        aria-label={`选择来自 ${message.address} 的短信`}
                        className="mt-1 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 flex-shrink-0"
                      />

                      <CourierBadge courier={courier} size="sm" />

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                            {courier !== '未知' ? courier : message.address}
                          </span>
                          <span className="text-[11px] text-slate-400 dark:text-slate-500 flex-shrink-0">
                            {formatSmsDate(message.date)}
                          </span>
                        </div>

                        <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed">
                          {message.body}
                        </p>

                        <div className="mt-2 flex items-center gap-2 flex-wrap">
                          {previewCodes.length > 0 && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-blue-100/80 dark:bg-blue-900/40 text-[11px] font-mono font-semibold text-blue-700 dark:text-blue-300">
                              取件码 {previewCodes.join(' · ')}
                            </span>
                          )}
                          {alreadyImported && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-emerald-100/80 dark:bg-emerald-900/40 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                              已在列表
                            </span>
                          )}
                          {isProcessing && (
                            <span className="text-[11px] text-blue-600 font-medium">导入中…</span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {successMessage && (
            <div className="mt-3 p-3 bg-emerald-50 dark:bg-emerald-950/40 rounded-xl text-xs font-medium text-emerald-700 dark:text-emerald-300">
              {successMessage}
            </div>
          )}

          {error && (
            <div className="mt-3 p-3 bg-rose-50 dark:bg-rose-950/40 rounded-xl text-xs font-medium text-rose-600 dark:text-rose-300">
              {error}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default SmsImportModal;
