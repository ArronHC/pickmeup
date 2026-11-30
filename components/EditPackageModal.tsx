import React, { useState, useEffect } from 'react';
import { PackageData } from '../types';
import { COURIER_ICON_DEFINITIONS } from '../services/courierIcons';
import { PackageEditPatch } from '../hooks/usePackages';
import BottomSheet from './BottomSheet';

interface EditPackageModalProps {
  pkg: PackageData | null;
  onClose: () => void;
  onSave: (id: string, patch: PackageEditPatch) => void;
}

const COURIER_OPTIONS = COURIER_ICON_DEFINITIONS.map((item) => item.label);

const EditPackageModal: React.FC<EditPackageModalProps> = ({ pkg, onClose, onSave }) => {
  const [pickupCode, setPickupCode] = useState('');
  const [location, setLocation] = useState('');
  const [address, setAddress] = useState('');
  const [note, setNote] = useState('');
  const [courier, setCourier] = useState('未知');
  const [error, setError] = useState<string | null>(null);
  const [displayPkg, setDisplayPkg] = useState<PackageData | null>(null);

  useEffect(() => {
    if (pkg) {
      setDisplayPkg(pkg);
      setPickupCode(pkg.pickupCode || '');
      setLocation(pkg.location || '');
      setAddress(pkg.address || '');
      setNote(pkg.note || '');
      setCourier(pkg.courier || '未知');
      setError(null);
    }
  }, [pkg]);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!displayPkg) return;
    if (!pickupCode.trim()) {
      setError('取件码不能为空');
      return;
    }
    onSave(displayPkg.id, {
      pickupCode: pickupCode.trim(),
      location: location.trim() || '未知',
      address: address.trim() || undefined,
      note: note.trim() || undefined,
      courier,
    });
    onClose();
  };

  return (
    <BottomSheet isOpen={Boolean(pkg)} onClose={onClose}>
      <div className="flex justify-between items-center px-5 pb-3">
        <h2 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
          编辑包裹
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭编辑弹窗"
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

      <form onSubmit={handleSubmit} className="px-5 pb-6 space-y-3 overflow-y-auto no-scrollbar">
        {error && (
          <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-300 text-xs font-medium">
            {error}
          </div>
        )}

        <div>
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
            取件码
          </label>
          <input
            type="text"
            value={pickupCode}
            onChange={(event) => setPickupCode(event.target.value)}
            className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-base font-mono font-semibold text-slate-900 dark:text-white outline-none focus:border-blue-500"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              快递品牌
            </label>
            <select
              value={courier}
              onChange={(event) => setCourier(event.target.value)}
              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
            >
              <option value="未知">未知</option>
              {COURIER_OPTIONS.map((label) => (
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
              value={location}
              onChange={(event) => setLocation(event.target.value)}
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
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            placeholder="补充驿站/快递柜具体位置"
            className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
            物品备注（可选）
          </label>
          <input
            type="text"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="例如：猫抓板、猫毛梳、日用品"
            className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
          />
        </div>

        {displayPkg?.originalText && (
          <div className="p-3 rounded-xl bg-slate-100/80 dark:bg-slate-800/70 text-xs text-slate-500 dark:text-slate-400 leading-relaxed break-all">
            <div className="font-semibold text-slate-600 dark:text-slate-300 mb-1">原始短信</div>
            {displayPkg.originalText}
          </div>
        )}

        <div className="pt-1 flex gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-3 rounded-xl text-sm font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 active-scale"
          >
            取消
          </button>
          <button
            type="submit"
            className="flex-1 py-3 rounded-xl text-sm font-semibold bg-blue-600 text-white active-scale shadow-md shadow-blue-500/20"
          >
            保存修改
          </button>
        </div>
      </form>
    </BottomSheet>
  );
};

export default EditPackageModal;
