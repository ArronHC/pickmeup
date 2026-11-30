import React, { useState, useEffect } from 'react';
import { isNativePlatform } from '../services/smsService';
import {
  OcrImageItem,
  OcrReader,
  extractPackagesFromOcrResult,
} from '../services/ocrService';
import { extractInfosFromTextSync } from '../services/extractionService';
import { COURIER_ICON_DEFINITIONS, detectCourierName } from '../services/courierIcons';
import { normalizePickupCode } from '../services/pickupTextRules';
import { IncomingPackageInput, MergePackagesResult } from '../services/packageLifecycle';
import { OcrImageRecognitionEntry, OcrReviewSession } from './OcrReviewModal';

export type ImportSubTab = 'ocr' | 'sms' | 'manual';

interface ImportTabViewProps {
  subTab: ImportSubTab;
  onSubTabChange: (tab: ImportSubTab) => void;
  prefillText?: string;
  onClearPrefillText?: () => void;
  onImportBatch: (items: IncomingPackageInput[]) => MergePackagesResult;
  onOpenSmsImport: () => void;
  onOpenOcrReview: (session: OcrReviewSession) => void;
  onJumpToPackages: () => void;
  onShowNotice: (message: string) => void;
}

const COURIER_PRESETS = COURIER_ICON_DEFINITIONS.map((item) => item.label);
const MAX_OCR_PICK_COUNT = 12;

export const recognizeImagesIntoEntries = async (
  images: OcrImageItem[],
  onProgress?: (current: number, total: number) => void
): Promise<OcrImageRecognitionEntry[]> => {
  const entries: OcrImageRecognitionEntry[] = [];

  for (let i = 0; i < images.length; i += 1) {
    const image = images[i];
    onProgress?.(i + 1, images.length);

    let rawText = '';
    try {
      const ocrResult = await OcrReader.recognizeImage({ uri: image.uri });
      rawText = ocrResult.text || '';
      try {
        const { normalizedText, candidates } = extractPackagesFromOcrResult(ocrResult);
        entries.push({
          image,
          rawText,
          normalizedText,
          candidates,
        });
      } catch (extractErr) {
        entries.push({
          image,
          rawText,
          normalizedText: rawText,
          candidates: [],
          errorMessage:
            extractErr instanceof Error ? extractErr.message : '未能从图片中自动提取取件码',
        });
      }
    } catch (ocrErr) {
      entries.push({
        image,
        rawText,
        normalizedText: '',
        candidates: [],
        errorMessage: ocrErr instanceof Error ? ocrErr.message : '本地 OCR 识别失败',
      });
    }
  }

  return entries;
};

const ImportTabView: React.FC<ImportTabViewProps> = ({
  subTab,
  onSubTabChange,
  prefillText = '',
  onClearPrefillText,
  onImportBatch,
  onOpenSmsImport,
  onOpenOcrReview,
  onJumpToPackages,
  onShowNotice,
}) => {
  const isNative = isNativePlatform();

  // OCR 导入与识别进度
  const [ocrProgress, setOcrProgress] = useState<{ current: number; total: number } | null>(null);
  const [pickingImages, setPickingImages] = useState(false);

  // 短信粘贴 & 手动填写状态
  const [textInput, setTextInput] = useState(prefillText);
  const [manualCode, setManualCode] = useState('');
  const [manualLocation, setManualLocation] = useState('');
  const [manualAddress, setManualAddress] = useState('');
  const [manualNote, setManualNote] = useState('');
  const [manualCourier, setManualCourier] = useState('未知');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (prefillText) {
      setTextInput(prefillText);
    }
  }, [prefillText]);

  const handleImportImages = async (useDocumentPicker: boolean) => {
    if (pickingImages || ocrProgress) return;
    try {
      setError(null);
      setPickingImages(true);
      const picked = await OcrReader.pickImages({
        maxItems: MAX_OCR_PICK_COUNT,
        useDocumentPicker,
      });
      setPickingImages(false);

      if (picked.cancelled || !picked.images || picked.images.length === 0) {
        return;
      }

      setOcrProgress({ current: 1, total: picked.images.length });
      const entries = await recognizeImagesIntoEntries(picked.images, (current, total) => {
        setOcrProgress({ current, total });
      });
      setOcrProgress(null);

      onOpenOcrReview({
        title: '核对并确认导入',
        senderLabel: 'OCR识图导入',
        entries,
      });
    } catch (err) {
      setPickingImages(false);
      setOcrProgress(null);
      setError(err instanceof Error ? err.message : '导入图片失败，请重试');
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
          note: manualNote.trim() || undefined,
          courier,
        },
        originalText: textInput.trim() || '手动录入',
      },
    ]);

    if (result.addedCount > 0 || result.updatedCount > 0) {
      setManualCode('');
      setManualLocation('');
      setManualAddress('');
      setManualNote('');
      setManualCourier('未知');
      setTextInput('');
      onClearPrefillText?.();
      onShowNotice(`已保存取件码 ${code}`);
      onJumpToPackages();
    } else {
      setError('该取件码已存在或 3 天内刚删除。');
    }
  };

  const isOcrBusy = pickingImages || Boolean(ocrProgress);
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
                  本地离线识图与系统分享 OCR 需要在 Android 客户端中使用，桌面端请切换「粘贴短信」或「手动填写」。
                </p>
              </div>
            ) : (
              <>
                <div className="rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-800 p-6 text-center space-y-4">
                  <div className="w-14 h-14 mx-auto rounded-2xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                    {ocrProgress ? (
                      <div className="w-6 h-6 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        fill="none"
                        viewBox="0 0 24 24"
                        strokeWidth={1.7}
                        stroke="currentColor"
                        className="w-7 h-7"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          d="M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909m-18 3.75h16.5a1.5 1.5 0 001.5-1.5V6a1.5 1.5 0 00-1.5-1.5H3.75A1.5 1.5 0 002.25 6v12a1.5 1.5 0 001.5 1.5zm10.5-11.25h.008v.008h-.008V8.25zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z"
                        />
                      </svg>
                    )}
                  </div>

                  <div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      {ocrProgress
                        ? `正在本地识别 (${ocrProgress.current} / ${ocrProgress.total})…`
                        : '导入截图离线识别'}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed max-w-[280px] mx-auto">
                      无需授予相册全局权限，仅读取你主动挑选的图片；识别完成后会先交由你核对修改、勾选再导入。
                    </p>
                  </div>

                  <div className="space-y-2.5 pt-1">
                    <button
                      type="button"
                      disabled={isOcrBusy}
                      onClick={() => void handleImportImages(false)}
                      className="w-full py-3.5 rounded-xl text-sm font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:bg-slate-300 dark:disabled:bg-slate-700 active-scale shadow-md shadow-blue-500/20"
                    >
                      {ocrProgress
                        ? `识别中 ${ocrProgress.current}/${ocrProgress.total}…`
                        : pickingImages
                          ? '正在打开图片选择器…'
                          : '选择图片导入（支持多选）'}
                    </button>

                    <button
                      type="button"
                      disabled={isOcrBusy}
                      onClick={() => void handleImportImages(true)}
                      className="w-full py-2.5 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-700/70 hover:bg-slate-200/70 dark:hover:bg-slate-700 disabled:opacity-40 active-scale"
                    >
                      从系统文件管理器选择图片
                    </button>
                  </div>
                </div>

                {/* 流程与隐私说明卡 */}
                <div className="rounded-2xl bg-slate-100/80 dark:bg-slate-800/40 border border-slate-200/60 dark:border-slate-800 p-4 space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
                    <span className="w-2 h-2 rounded-full bg-emerald-500" />
                    <span>识图流程说明</span>
                  </div>
                  <ol className="text-xs text-slate-600 dark:text-slate-400 space-y-1.5 leading-relaxed list-decimal list-inside">
                    <li>仅通过系统选择器或系统分享接收你指定的图片，应用无法扫描你的图库。</li>
                    <li>支持菜鸟、丰巢、兔喜、微信通知及短信等长/暗色截图，离线自动切片增强识别。</li>
                    <li>识别后先进入「核对确认」页，可对照原图修改取件码、快递与地点，确认后才会入库。</li>
                  </ol>
                </div>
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

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                物品备注（可选）
              </label>
              <input
                type="text"
                value={manualNote}
                onChange={(event) => setManualNote(event.target.value)}
                placeholder="如：猫抓板、日用品"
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
