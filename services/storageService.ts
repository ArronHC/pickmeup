import { PackageData } from '../types';

const STORAGE_KEY = 'pickmeup_packages_v1';
const SAVE_DEBOUNCE_MS = 280;

let pendingSaveTimer: number | null = null;
let pendingPackages: PackageData[] | null = null;

const writePackagesNow = (packages: PackageData[]): boolean => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(packages));
    return true;
  } catch (error) {
    console.error('Failed to save packages to local storage', error);
    return false;
  }
};

/** 立即写入（应用退出或批量入库后可手动 flush） */
export const savePackages = (packages: PackageData[]): boolean => {
  pendingPackages = packages;
  if (pendingSaveTimer !== null) {
    window.clearTimeout(pendingSaveTimer);
    pendingSaveTimer = null;
  }
  const ok = writePackagesNow(packages);
  pendingPackages = null;
  return ok;
};

/** 防抖写入，避免列表高频更新时同步阻塞主线程 */
export const savePackagesDebounced = (packages: PackageData[]): void => {
  pendingPackages = packages;
  if (pendingSaveTimer !== null) {
    window.clearTimeout(pendingSaveTimer);
  }
  pendingSaveTimer = window.setTimeout(() => {
    pendingSaveTimer = null;
    if (pendingPackages) {
      writePackagesNow(pendingPackages);
      pendingPackages = null;
    }
  }, SAVE_DEBOUNCE_MS);
};

export const flushPendingPackageSave = (): void => {
  if (pendingSaveTimer !== null) {
    window.clearTimeout(pendingSaveTimer);
    pendingSaveTimer = null;
  }
  if (pendingPackages) {
    writePackagesNow(pendingPackages);
    pendingPackages = null;
  }
};

export const loadPackages = (): PackageData[] => {
  try {
    const data = localStorage.getItem(STORAGE_KEY);
    if (!data) return [];
    const parsed = JSON.parse(data);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    console.error('Failed to load packages from local storage', error);
    return [];
  }
};
