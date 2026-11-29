import React, { useState, useEffect } from 'react';
import { extractInfosFromTextSync } from '../services/extractionService';
import { COURIER_ICON_DEFINITIONS, detectCourierName } from '../services/courierIcons';
import { IncomingPackageInput, MergePackagesResult } from '../services/packageLifecycle';
import { normalizePickupCode } from '../services/pickupTextRules';
import BottomSheet from './BottomSheet';

interface AddPackageModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAddBatch: (items: IncomingPackageInput[]) => MergePackagesResult;
}

const COURIER_PRESETS = COURIER_ICON_DEFINITIONS.map((item) => item.label);

const AddPackageModal: React.FC<AddPackageModalProps> = ({ isOpen, onClose, onAddBatch }) => {
  const [mode, setMode] = useState<'sms' | 'manual'>('sms');
  const [textInput, setTextInput] = useState('');
  const [manualCode, setManualCode] = useState('');
  const [manualLocation, setManualLocation] = useState('');
  const [manualAddress, setManualAddress] = useState('');
  const [manualCourier, setManualCourier] = useState('未知');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setMode('sms');
      setTextInput('');
      setManualCode('');
      setManualLocation('');
      setManualAddress('');
      setManualCourier('未知');
      setError(null);
    }
  }, [isOpen]);

  const handleSmsSubmit = () => {
    const raw = textInput.trim();
    if (!raw) return;
    setError(null);

    try {
      const infos = extractInfosFromTextSync(raw);
      const result = onAddBatch(
        infos.map((info) => ({
          info,
          originalText: raw,
        }))
      );

      if (result.addedCount > 0 || result.updatedCount > 0) {
        onClose();
      } else {
        setError('取件码已存在或 3 天内刚删除，未重复导入。');
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : '识别失败，可切换「手动填写」录入。';
      setError(message);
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

    const result = onAddBatch([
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
      onClose();
    } else {
      setError('该取件码已存在或 3 天内刚删除。');
    }
  };

  return (
    <BottomSheet isOpen={isOpen} onClose={onClose}>
      <div className="flex justify-between items-center px-5 pb-3">
        <h2 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
          新增取件
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭新增弹窗"
          className="w-8 h-8 flex items-center justify-center bg-slate-100 dark:bg-slate-800 rounded-full text-slate-500 dark:text-slate-300 active-scale"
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

      <div className="px-5 pb-3">
        <div className="relative bg-slate-100 dark:bg-slate-800 p-1 rounded-xl flex">
          <div
            className="absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-lg bg-white dark:bg-slate-700 shadow-sm transition-transform duration-200 ease-out"
            style={{ transform: mode === 'manual' ? 'translateX(100%)' : 'translateX(0%)' }}
            aria-hidden="true"
          />
          <button
            type="button"
            onClick={() => {
              setMode('sms');
              setError(null);
            }}
            className={`relative z-10 flex-1 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
              mode === 'sms'
                ? 'text-slate-900 dark:text-white'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            粘贴短信识别
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('manual');
              setError(null);
            }}
            className={`relative z-10 flex-1 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
              mode === 'manual'
                ? 'text-slate-900 dark:text-white'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            手动填写
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-5 pb-6 no-scrollbar">
        {error && (
          <div className="mb-3 p-3 bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-300 text-xs font-medium rounded-xl flex items-center justify-between gap-2 animate-fade-in">
            <span>{error}</span>
            {mode === 'sms' && (
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setMode('manual');
                }}
                className="text-blue-600 dark:text-blue-400 font-semibold flex-shrink-0 underline"
              >
                改为手动填
              </button>
            )}
          </div>
        )}

        {mode === 'sms' ? (
          <div className="space-y-3">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              粘贴取件短信，支持一次识别单条短信中的多个取件码。
            </p>
            <textarea
              className="w-full h-36 p-3.5 text-[15px] leading-relaxed rounded-xl outline-none resize-none bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 placeholder-slate-400 text-slate-900 dark:text-white focus:border-blue-500 transition-colors"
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
        ) : (
          <form onSubmit={handleManualSubmit} className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                取件码 *
              </label>
              <input
                type="text"
                value={manualCode}
                onChange={(event) => setManualCode(event.target.value)}
                placeholder="例如：1-5-0366 或 839201"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-sm font-mono text-slate-900 dark:text-white outline-none focus:border-blue-500"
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
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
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
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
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
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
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
      </div>
    </BottomSheet>
  );
};

export default AddPackageModal;
