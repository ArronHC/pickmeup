import { useState, useEffect, useCallback, useRef } from 'react';
import { SmsReader, isNativePlatform } from '../services/smsService';
import { extractInfosFromTextSync } from '../services/extractionService';
import { IncomingPackageInput, MergePackagesResult } from '../services/packageLifecycle';
import { flushPendingPackageSave } from '../services/storageService';

const SMS_AUTO_IMPORT_LAST_SYNC_KEY = 'pickmeup_sms_last_sync_ts';
const IMPORT_YIELD_EVERY = 12;

const yieldToMainThread = (): Promise<void> =>
  new Promise((resolve) => {
    window.setTimeout(resolve, 0);
  });

export function useSmsAutoSync(
  addPackagesBatch: (incomingList: IncomingPackageInput[]) => MergePackagesResult
) {
  const [isNative, setIsNative] = useState(false);
  const [isAutoImporting, setIsAutoImporting] = useState(false);
  const [autoImportNotice, setAutoImportNotice] = useState<string | null>(null);
  const autoImportLockRef = useRef(false);
  const noticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setIsNative(isNativePlatform());
    return () => {
      if (noticeTimerRef.current) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const showAutoImportNotice = useCallback((message: string) => {
    setAutoImportNotice(message);
    if (noticeTimerRef.current) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setAutoImportNotice(null);
    }, 2800);
  }, []);

  const syncNativeAutoImportedQueue = useCallback(async (): Promise<number> => {
    const result = await SmsReader.getAutoImportedPackages();
    const nativeItems = [...(result.packages || [])];
    if (nativeItems.length === 0) {
      return 0;
    }

    nativeItems.sort((left, right) => {
      const leftTime = left.sourceTimestamp ?? new Date(left.timestamp).getTime();
      const rightTime = right.sourceTimestamp ?? new Date(right.timestamp).getTime();
      return leftTime - rightTime;
    });

    const processedIds: string[] = [];
    const batchInputs: IncomingPackageInput[] = [];

    for (let index = 0; index < nativeItems.length; index += 1) {
      const nativePkg = nativeItems[index];
      if (!nativePkg?.id) continue;

      const rawBody = (nativePkg.body || nativePkg.originalText || '').trim();
      processedIds.push(nativePkg.id);

      if (rawBody) {
        try {
          const infos = extractInfosFromTextSync(rawBody, { senderHint: nativePkg.address });
          for (const info of infos) {
            batchInputs.push({
              info,
              originalText: rawBody,
              sourceTimestamp: nativePkg.sourceTimestamp,
              preferSourceTimestamp: true,
              sender: nativePkg.address,
            });
          }
        } catch {
          // 拦截非取件或在途短信：不入库但从暂存队列清除，避免反复处理
        }
      } else if (nativePkg.pickupCode) {
        // 兼容旧版队列残留结构化数据
        batchInputs.push({
          info: {
            pickupCode: nativePkg.pickupCode,
            location: nativePkg.location || '未知',
            timestamp: nativePkg.timestamp,
          },
          originalText: nativePkg.originalText || '',
          sourceTimestamp: nativePkg.sourceTimestamp,
          preferSourceTimestamp: true,
          sender: nativePkg.address,
        });
      }

      if ((index + 1) % IMPORT_YIELD_EVERY === 0) {
        await yieldToMainThread();
      }
    }

    let addedCount = 0;
    if (batchInputs.length > 0) {
      const mergeResult = addPackagesBatch(batchInputs);
      addedCount = mergeResult.addedCount;
      flushPendingPackageSave();
    }

    if (processedIds.length > 0) {
      await SmsReader.clearAutoImportedPackages({ ids: processedIds });
    }

    return addedCount;
  }, [addPackagesBatch]);

  const runAutoSmsImport = useCallback(async () => {
    if (!isNativePlatform() || autoImportLockRef.current) {
      return;
    }

    autoImportLockRef.current = true;
    setIsAutoImporting(true);

    try {
      let permissionResult = await SmsReader.checkPermission();
      if (!permissionResult.granted) {
        permissionResult = await SmsReader.requestPermission();
      }
      if (!permissionResult.granted) {
        return;
      }

      let totalAddedCount = 0;
      try {
        totalAddedCount += await syncNativeAutoImportedQueue();
      } catch (error) {
        console.error('同步原生自动入库队列失败', error);
      }

      const savedSyncRaw = localStorage.getItem(SMS_AUTO_IMPORT_LAST_SYNC_KEY) || '0';
      const savedSyncTimestamp = Number.parseInt(savedSyncRaw, 10);
      const hasValidSync = Number.isFinite(savedSyncTimestamp) && savedSyncTimestamp > 0;
      const smsResult = await SmsReader.getDeliverySms(
        hasValidSync
          ? { limit: 200, sinceTimestamp: Math.max(0, savedSyncTimestamp - 60 * 1000) }
          : { limit: 200, sinceDays: 7 }
      );
      const orderedMessages = [...smsResult.messages].sort((left, right) => left.date - right.date);

      let maxSafeTimestamp = hasValidSync ? savedSyncTimestamp : 0;
      let hasUnhandledError = false;
      let failedCount = 0;
      const batchInputs: IncomingPackageInput[] = [];

      for (let index = 0; index < orderedMessages.length; index += 1) {
        const message = orderedMessages[index];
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
          if (!hasUnhandledError) {
            maxSafeTimestamp = Math.max(maxSafeTimestamp, message.date);
          }
        } catch (error) {
          const errorMsg = error instanceof Error ? error.message : '';
          // 属于明确识别排除（在途/非快递/无码）的跳过不阻断游标；未知异常则停留在失败前游标
          if (
            errorMsg.includes('不是快递取件通知') ||
            errorMsg.includes('未提取到取件码')
          ) {
            if (!hasUnhandledError) {
              maxSafeTimestamp = Math.max(maxSafeTimestamp, message.date);
            }
          } else {
            hasUnhandledError = true;
            failedCount += 1;
            console.error('自动识别短信异常', error);
          }
        }

        if ((index + 1) % IMPORT_YIELD_EVERY === 0) {
          await yieldToMainThread();
        }
      }

      if (batchInputs.length > 0) {
        const mergeResult = addPackagesBatch(batchInputs);
        totalAddedCount += mergeResult.addedCount;
        flushPendingPackageSave();
      }

      if (maxSafeTimestamp > 0 && maxSafeTimestamp > (hasValidSync ? savedSyncTimestamp : 0)) {
        localStorage.setItem(SMS_AUTO_IMPORT_LAST_SYNC_KEY, String(maxSafeTimestamp + 1));
      }

      if (totalAddedCount > 0 && failedCount > 0) {
        showAutoImportNotice(`自动导入 ${totalAddedCount} 个包裹，异常 ${failedCount} 条`);
      } else if (totalAddedCount > 0) {
        showAutoImportNotice(`已自动导入 ${totalAddedCount} 个包裹`);
      } else if (failedCount > 0) {
        showAutoImportNotice(`自动识别异常 ${failedCount} 条`);
      }
    } catch (error) {
      console.error('自动导入短信失败', error);
      showAutoImportNotice('自动导入短信失败，请稍后重试');
    } finally {
      autoImportLockRef.current = false;
      setIsAutoImporting(false);
    }
  }, [addPackagesBatch, showAutoImportNotice, syncNativeAutoImportedQueue]);

  useEffect(() => {
    if (!isNative) {
      return;
    }
    void runAutoSmsImport();
  }, [isNative, runAutoSmsImport]);

  return {
    isNative,
    isAutoImporting,
    autoImportNotice,
    runAutoSmsImport,
  };
}
