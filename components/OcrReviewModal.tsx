import React, { useState, useEffect, useMemo } from 'react';
import {
  OcrExtractedCandidate,
  OcrImageItem,
  OcrReader,
  extractPackagesFromOcrText,
} from '../services/ocrService';
import { COURIER_ICON_DEFINITIONS, detectCourierName } from '../services/courierIcons';
import { normalizePickupCode } from '../services/pickupTextRules';
import { IncomingPackageInput } from '../services/packageLifecycle';
import BottomSheet from './BottomSheet';

export interface OcrImageRecognitionEntry {
  image: OcrImageItem;
  rawText: string;
  normalizedText: string;
  candidates: OcrExtractedCandidate[];
  errorMessage?: string;
}

export interface OcrReviewSession {
  title: string;
  senderLabel: string;
  entries: OcrImageRecognitionEntry[];
}

interface DraftItem {
  id: string;
  imageId: string;
  imageUri: string;
  imageName: string;
  thumbnail: string;
  sourceTimestamp: number;
  pickupCode: string;
  courier: string;
  location: string;
  address: string;
  note: string;
  originalText: string;
  confidence: 'high' | 'medium' | 'low' | 'manual';
  selected: boolean;
}

interface OcrReviewModalProps {
  session: OcrReviewSession | null;
  existingPickupCodes: Set<string>;
  onClose: () => void;
  onConfirmImport: (items: IncomingPackageInput[]) => void;
}

const COURIER_PRESETS = COURIER_ICON_DEFINITIONS.map((item) => item.label);

const buildInitialDrafts = (
  entries: OcrImageRecognitionEntry[],
  existingPickupCodes: Set<string>
): DraftItem[] => {
  const drafts: DraftItem[] = [];
  const seenCodesInSession = new Set<string>();

  entries.forEach((entry, entryIdx) => {
    entry.candidates.forEach((candidate, candIdx) => {
      const normalizedCode = normalizePickupCode(candidate.info.pickupCode || '');
      const alreadyExists = Boolean(normalizedCode) && existingPickupCodes.has(normalizedCode);
      const duplicateInBatch = Boolean(normalizedCode) && seenCodesInSession.has(normalizedCode);
      if (normalizedCode) {
        seenCodesInSession.add(normalizedCode);
      }

      drafts.push({
        id: `draft-${entry.image.id}-${entryIdx}-${candIdx}`,
        imageId: entry.image.id,
        imageUri: entry.image.uri,
        imageName: entry.image.name,
        thumbnail: entry.image.thumbnail,
        sourceTimestamp: entry.image.dateAdded || Date.now(),
        pickupCode: normalizedCode || candidate.info.pickupCode,
        courier: candidate.info.courier || '未知',
        location: candidate.info.location || '未知',
        address: candidate.info.address || '',
        note: candidate.info.note || '',
        originalText: candidate.snippet || entry.normalizedText || entry.rawText,
        confidence: candidate.confidence,
        selected: !alreadyExists && !duplicateInBatch,
      });
    });
  });

  return drafts;
};

const OcrReviewModal: React.FC<OcrReviewModalProps> = ({
  session,
  existingPickupCodes,
  onClose,
  onConfirmImport,
}) => {
  const [drafts, setDrafts] = useState<DraftItem[]>([]);
  const [editableRawByImageId, setEditableRawByImageId] = useState<Record<string, string>>({});
  const [parseFeedbackByImageId, setParseFeedbackByImageId] = useState<Record<string, string>>({});
  const [showRawTextPanel, setShowRawTextPanel] = useState(false);
  const [previewState, setPreviewState] = useState<{
    title: string;
    src: string;
    loading: boolean;
  } | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (!session) {
      setDrafts([]);
      setEditableRawByImageId({});
      setParseFeedbackByImageId({});
      setShowRawTextPanel(false);
      setPreviewState(null);
      setValidationError(null);
      return;
    }

    setDrafts(buildInitialDrafts(session.entries, existingPickupCodes));
    const initialRaw: Record<string, string> = {};
    for (const entry of session.entries) {
      initialRaw[entry.image.id] = entry.normalizedText || entry.rawText || '';
    }
    setEditableRawByImageId(initialRaw);
    setParseFeedbackByImageId({});
    setShowRawTextPanel(false);
    setValidationError(null);
  }, [session, existingPickupCodes]);

  const failedEntries = useMemo(() => {
    if (!session) return [];
    const coveredImageIds = new Set(drafts.map((item) => item.imageId));
    return session.entries.filter((entry) => !coveredImageIds.has(entry.image.id));
  }, [session, drafts]);

  const selectedDrafts = useMemo(() => drafts.filter((item) => item.selected), [drafts]);

  const handleOpenImagePreview = async (image: OcrImageItem) => {
    setPreviewState({
      title: image.name || '原图预览',
      src: image.thumbnail,
      loading: true,
    });
    try {
      const res = await OcrReader.getImagePreview({ uri: image.uri });
      if (res?.dataUrl) {
        setPreviewState((prev) =>
          prev ? { ...prev, src: res.dataUrl, loading: false } : null
        );
        return;
      }
    } catch {
      // 回退到已有缩略图
    }
    setPreviewState((prev) => (prev ? { ...prev, loading: false } : null));
  };

  const handleUpdateDraft = (id: string, patch: Partial<DraftItem>) => {
    setValidationError(null);
    setDrafts((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  };

  const handleRemoveDraft = (id: string) => {
    setDrafts((prev) => prev.filter((item) => item.id !== id));
  };

  const handleToggleSelectAll = () => {
    setDrafts((prev) => {
      const allSelected = prev.length > 0 && prev.every((item) => item.selected);
      return prev.map((item) => ({ ...item, selected: !allSelected }));
    });
  };

  const handleAddManualDraft = (entry?: OcrImageRecognitionEntry) => {
    const fallbackEntry = entry || session?.entries[0];
    const sourceText = fallbackEntry
      ? editableRawByImageId[fallbackEntry.image.id] || fallbackEntry.normalizedText || ''
      : '';
    const guessedCourier = sourceText ? detectCourierName(sourceText) : '未知';

    const newItem: DraftItem = {
      id: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      imageId: fallbackEntry?.image.id || 'manual',
      imageUri: fallbackEntry?.image.uri || '',
      imageName: fallbackEntry?.image.name || '手动补充',
      thumbnail: fallbackEntry?.image.thumbnail || '',
      sourceTimestamp: fallbackEntry?.image.dateAdded || Date.now(),
      pickupCode: '',
      courier: guessedCourier,
      location: '',
      address: '',
      note: '',
      originalText: sourceText || 'OCR识图手动补充',
      confidence: 'manual',
      selected: true,
    };
    setDrafts((prev) => [...prev, newItem]);
    setValidationError(null);
  };

  const handleReparseImageText = (entry: OcrImageRecognitionEntry) => {
    const editedText = (editableRawByImageId[entry.image.id] || '').trim();
    if (!editedText) {
      setParseFeedbackByImageId((prev) => ({
        ...prev,
        [entry.image.id]: '文本为空，请先输入或粘贴文字',
      }));
      return;
    }

    try {
      const { normalizedText, candidates } = extractPackagesFromOcrText(editedText);
      const nextForImage: DraftItem[] = candidates.map((candidate, idx) => {
        const normalizedCode = normalizePickupCode(candidate.info.pickupCode || '');
        const alreadyExists = Boolean(normalizedCode) && existingPickupCodes.has(normalizedCode);
        return {
          id: `reparse-${entry.image.id}-${Date.now()}-${idx}`,
          imageId: entry.image.id,
          imageUri: entry.image.uri,
          imageName: entry.image.name,
          thumbnail: entry.image.thumbnail,
          sourceTimestamp: entry.image.dateAdded || Date.now(),
          pickupCode: normalizedCode || candidate.info.pickupCode,
          courier: candidate.info.courier || '未知',
          location: candidate.info.location || '未知',
          address: candidate.info.address || '',
          note: candidate.info.note || '',
          originalText: candidate.snippet || normalizedText,
          confidence: candidate.confidence,
          selected: !alreadyExists,
        };
      });

      setDrafts((prev) => [
        ...prev.filter((item) => item.imageId !== entry.image.id),
        ...nextForImage,
      ]);
      setParseFeedbackByImageId((prev) => ({
        ...prev,
        [entry.image.id]: `已重新解析出 ${nextForImage.length} 个候选包裹`,
      }));
    } catch (err) {
      setParseFeedbackByImageId((prev) => ({
        ...prev,
        [entry.image.id]:
          err instanceof Error ? err.message : '仍未提取到取件码，请直接手动补充',
      }));
    }
  };

  const handleConfirm = () => {
    if (!session || selectedDrafts.length === 0) {
      setValidationError('请至少勾选 1 个包裹后再导入');
      return;
    }

    const inputs: IncomingPackageInput[] = [];
    for (const draft of selectedDrafts) {
      const code = normalizePickupCode(draft.pickupCode);
      if (!code) {
        setValidationError('已勾选的条目中存在空的取件码，请填写完整或取消勾选');
        return;
      }
      const location = draft.location.trim() || '未知';
      const courier =
        draft.courier && draft.courier !== '未知'
          ? draft.courier
          : detectCourierName(draft.originalText || location, undefined, location);

      inputs.push({
        info: {
          pickupCode: code,
          location,
          address: draft.address.trim() || undefined,
          note: draft.note.trim() || undefined,
          courier,
        },
        originalText: draft.originalText || 'OCR识图确认导入',
        sourceTimestamp: draft.sourceTimestamp,
        preferSourceTimestamp: Boolean(draft.sourceTimestamp),
        sender: session.senderLabel,
      });
    }

    onConfirmImport(inputs);
  };

  return (
    <>
      <BottomSheet isOpen={Boolean(session)} onClose={onClose} maxHeightClass="max-h-[92vh]">
        {session && (
          <>
            {/* 头部 */}
            <div className="px-5 pb-3 border-b border-slate-200/70 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-lg font-bold text-slate-900 dark:text-white tracking-tight truncate">
                  {session.title}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  已扫描 {session.entries.length} 张图片 · 请核对修改并勾选需要导入的包裹
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭识别确认弹窗"
                className="w-8 h-8 flex items-center justify-center rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-300 active-scale flex-shrink-0"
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

            {/* 顶部批量控制条 */}
            <div className="px-4 py-2.5 bg-slate-50/90 dark:bg-slate-900/60 border-b border-slate-200/60 dark:border-slate-800 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                已勾选 {selectedDrafts.length} / {drafts.length} 条
              </span>
              <div className="flex items-center gap-2">
                {drafts.length > 0 && (
                  <button
                    type="button"
                    onClick={handleToggleSelectAll}
                    className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 active-scale"
                  >
                    {selectedDrafts.length === drafts.length ? '取消全选' : '全选'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleAddManualDraft()}
                  className="px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border border-blue-200/70 dark:border-blue-800/70 text-xs font-semibold active-scale"
                >
                  + 手动补充
                </button>
              </div>
            </div>

            {/* 主内容滚区 */}
            <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3 no-scrollbar">
              {validationError && (
                <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-300 text-xs font-medium">
                  {validationError}
                </div>
              )}

              {/* 候选包裹编辑列表 */}
              {drafts.map((draft, index) => {
                const normalizedCode = normalizePickupCode(draft.pickupCode);
                const existsInList = Boolean(normalizedCode) && existingPickupCodes.has(normalizedCode);
                const sourceEntry = session.entries.find((e) => e.image.id === draft.imageId);

                return (
                  <div
                    key={draft.id}
                    className={`rounded-2xl border p-3.5 space-y-2.5 transition-colors ${
                      draft.selected
                        ? 'bg-white dark:bg-slate-800/90 border-blue-300 dark:border-blue-700/80 shadow-sm'
                        : 'bg-slate-50/80 dark:bg-slate-900/50 border-slate-200/70 dark:border-slate-800 opacity-75'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label className="flex items-center gap-2 cursor-pointer min-w-0">
                        <input
                          type="checkbox"
                          checked={draft.selected}
                          onChange={(e) =>
                            handleUpdateDraft(draft.id, { selected: e.target.checked })
                          }
                          className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 flex-shrink-0"
                        />
                        <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                          候选 #{index + 1}
                        </span>
                        {existsInList && (
                          <span className="px-1.5 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 text-[10px] font-semibold">
                            已在列表
                          </span>
                        )}
                        {(draft.confidence === 'medium' || draft.confidence === 'low') && (
                          <span className="px-1.5 py-0.5 rounded-md bg-orange-100 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300 text-[10px] font-semibold">
                            建议核对
                          </span>
                        )}
                        {draft.confidence === 'manual' && (
                          <span className="px-1.5 py-0.5 rounded-md bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 text-[10px] font-semibold">
                            手动补充
                          </span>
                        )}
                      </label>

                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        {draft.thumbnail && sourceEntry && (
                          <button
                            type="button"
                            onClick={() => void handleOpenImagePreview(sourceEntry.image)}
                            className="flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-700/80 text-[11px] font-semibold text-slate-600 dark:text-slate-200 active-scale"
                          >
                            <img
                              src={draft.thumbnail}
                              alt="核对原图"
                              className="w-4 h-4 rounded object-cover"
                            />
                            <span>看原图</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleRemoveDraft(draft.id)}
                          aria-label="移除此候选包裹"
                          className="px-2 py-1 rounded-lg text-[11px] font-semibold text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        >
                          移除
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                        取件码 *
                      </label>
                      <input
                        type="text"
                        value={draft.pickupCode}
                        onChange={(e) =>
                          handleUpdateDraft(draft.id, { pickupCode: e.target.value })
                        }
                        placeholder="请输入或修正取件码，如 1-5-0366"
                        className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 text-base font-mono font-bold text-slate-900 dark:text-white outline-none focus:border-blue-500"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                          快递 / 驿站品牌
                        </label>
                        <select
                          value={draft.courier}
                          onChange={(e) =>
                            handleUpdateDraft(draft.id, { courier: e.target.value })
                          }
                          className="w-full px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-900 dark:text-white outline-none focus:border-blue-500"
                        >
                          <option value="未知">自动 / 未知</option>
                          {COURIER_PRESETS.map((label) => (
                            <option key={label} value={label}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                          取件地点
                        </label>
                        <input
                          type="text"
                          value={draft.location}
                          onChange={(e) =>
                            handleUpdateDraft(draft.id, { location: e.target.value })
                          }
                          placeholder="如：东门菜鸟驿站"
                          className="w-full px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white outline-none focus:border-blue-500"
                        />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <input
                        type="text"
                        value={draft.address}
                        onChange={(e) =>
                          handleUpdateDraft(draft.id, { address: e.target.value })
                        }
                        placeholder="详细地址（可选）"
                        className="w-full px-2.5 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-700/80 text-xs text-slate-700 dark:text-slate-200 outline-none focus:border-blue-500"
                      />
                      <input
                        type="text"
                        value={draft.note}
                        onChange={(e) =>
                          handleUpdateDraft(draft.id, { note: e.target.value })
                        }
                        placeholder="物品备注（可选，如：猫抓板、日用品）"
                        className="w-full px-2.5 py-1.5 rounded-xl bg-indigo-50/50 dark:bg-indigo-950/30 border border-indigo-200/70 dark:border-indigo-800/60 text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 outline-none focus:border-indigo-500"
                      />
                    </div>
                  </div>
                );
              })}

              {/* 未自动提取出取件码的图片区 */}
              {failedEntries.map((entry) => (
                <div
                  key={entry.image.id}
                  className="rounded-2xl border border-amber-200/80 dark:border-amber-800/60 bg-amber-50/50 dark:bg-amber-950/25 p-3.5 space-y-2.5"
                >
                  <div className="flex items-start gap-3">
                    {entry.image.thumbnail && (
                      <button
                        type="button"
                        onClick={() => void handleOpenImagePreview(entry.image)}
                        className="flex-shrink-0 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 active-scale"
                        title="点击放大查看原图"
                      >
                        <img
                          src={entry.image.thumbnail}
                          alt={entry.image.name}
                          className="w-12 h-12 object-cover"
                        />
                      </button>
                    )}
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-bold text-amber-800 dark:text-amber-300 truncate">
                        未自动提取出取件码 · {entry.image.name}
                      </p>
                      <p className="text-[11px] text-amber-700/90 dark:text-amber-400/90 mt-0.5">
                        {parseFeedbackByImageId[entry.image.id] ||
                          entry.errorMessage ||
                          '可修正下方识别文字后重新解析，或点击手动补充。'}
                      </p>
                    </div>
                  </div>

                  <textarea
                    value={editableRawByImageId[entry.image.id] || ''}
                    onChange={(e) =>
                      setEditableRawByImageId((prev) => ({
                        ...prev,
                        [entry.image.id]: e.target.value,
                      }))
                    }
                    rows={3}
                    placeholder="OCR 识别到的原始文字（可直接修改后重新解析）…"
                    className="w-full p-2.5 text-xs leading-relaxed rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white outline-none focus:border-blue-500"
                  />

                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => handleReparseImageText(entry)}
                      className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold active-scale"
                    >
                      重新解析
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAddManualDraft(entry)}
                      className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold active-scale"
                    >
                      + 从此图手动填一条
                    </button>
                  </div>
                </div>
              ))}

              {/* 可展开的原始 OCR 文本核对区（供已成功识别的图片纠错/二次解析） */}
              {session.entries.length > 0 && failedEntries.length < session.entries.length && (
                <div className="rounded-2xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowRawTextPanel((prev) => !prev)}
                    className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-300"
                  >
                    <span>查看 / 编辑原始识别文字（{session.entries.length} 张图）</span>
                    <span>{showRawTextPanel ? '收起' : '展开'}</span>
                  </button>
                  {showRawTextPanel && (
                    <div className="px-3.5 pb-3.5 space-y-3 border-t border-slate-200/60 dark:border-slate-800 pt-3">
                      {session.entries.map((entry) => (
                        <div key={entry.image.id} className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 truncate">
                              {entry.image.name}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleReparseImageText(entry)}
                              className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 flex-shrink-0"
                            >
                              按修改后文字重新解析
                            </button>
                          </div>
                          <textarea
                            value={editableRawByImageId[entry.image.id] || ''}
                            onChange={(e) =>
                              setEditableRawByImageId((prev) => ({
                                ...prev,
                                [entry.image.id]: e.target.value,
                              }))
                            }
                            rows={3}
                            className="w-full p-2 text-[11px] leading-relaxed rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 outline-none focus:border-blue-500"
                          />
                          {parseFeedbackByImageId[entry.image.id] && (
                            <p className="text-[11px] text-blue-600 dark:text-blue-400">
                              {parseFeedbackByImageId[entry.image.id]}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 底部固定操作栏 */}
            <div className="px-4 py-3 border-t border-slate-200/70 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-3 rounded-xl text-sm font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 active-scale"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                disabled={selectedDrafts.length === 0}
                className="flex-1 py-3 rounded-xl text-sm font-semibold bg-blue-600 hover:bg-blue-500 text-white disabled:bg-slate-300 dark:disabled:bg-slate-700 disabled:cursor-not-allowed active-scale shadow-md shadow-blue-500/20"
              >
                确认导入（{selectedDrafts.length}）
              </button>
            </div>
          </>
        )}
      </BottomSheet>

      {/* 原图放大核对浮层 */}
      {previewState && (
        <div
          className="fixed inset-0 z-[60] bg-black/85 flex flex-col items-center justify-center p-4 animate-fade-in"
          onClick={() => setPreviewState(null)}
        >
          <div className="w-full max-w-lg flex items-center justify-between text-white mb-3">
            <span className="text-xs font-semibold truncate pr-3">{previewState.title}</span>
            <button
              type="button"
              onClick={() => setPreviewState(null)}
              className="px-3 py-1 rounded-full bg-white/15 text-xs font-semibold"
            >
              关闭
            </button>
          </div>
          <div
            className="relative max-w-full max-h-[80vh] flex items-center justify-center"
            onClick={(e) => e.stopPropagation()}
          >
            {previewState.src && (
              <img
                src={previewState.src}
                alt={previewState.title}
                className="max-w-full max-h-[78vh] rounded-xl object-contain shadow-2xl"
              />
            )}
            {previewState.loading && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/30 rounded-xl">
                <div className="w-6 h-6 border-2 border-white border-t-transparent rounded-full animate-spin" />
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
};

export default OcrReviewModal;
