import { PackageData } from '../types';
import { ArchivedStatRecord, StatPackageItem } from './pickupStats';

const STATS_ARCHIVE_KEY = 'pickmeup_stats_archive_v1';
const ARCHIVE_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;
const MAX_ARCHIVE_RECORDS = 500;

export const loadStatsArchive = (): ArchivedStatRecord[] => {
  try {
    const raw = localStorage.getItem(STATS_ARCHIVE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    console.error('Failed to load stats archive', error);
    return [];
  }
};

export const saveStatsArchive = (records: ArchivedStatRecord[]): void => {
  try {
    localStorage.setItem(STATS_ARCHIVE_KEY, JSON.stringify(records));
  } catch (error) {
    console.error('Failed to save stats archive', error);
  }
};

/**
 * 将已过 3 天列表保留期的「已取件」记录轻量化归档（不存原短信文本），
 * 让热力图与快递占比统计可以长期积累历史记录。
 */
export const archiveExpiredPickedPackages = (
  expiredPackages: PackageData[],
  now = Date.now()
): ArchivedStatRecord[] => {
  const pickedToArchive = expiredPackages.filter((pkg) => pkg.status === 'picked');
  const existing = loadStatsArchive();
  const minKeepTs = now - ARCHIVE_RETENTION_MS;

  const byId = new Map<string, ArchivedStatRecord>();
  for (const item of existing) {
    const refTs = item.sourceTimestamp ?? Date.parse(item.timestamp) ?? item.createdAt;
    if (Number.isFinite(refTs) && refTs >= minKeepTs) {
      byId.set(item.id, item);
    }
  }

  for (const pkg of pickedToArchive) {
    byId.set(pkg.id, {
      id: pkg.id,
      pickupCode: pkg.pickupCode,
      location: pkg.location,
      courier: pkg.courier,
      timestamp: pkg.timestamp,
      sourceTimestamp: pkg.sourceTimestamp,
      pickedUpAt: pkg.pickedUpAt,
      status: 'picked',
      createdAt: pkg.createdAt,
    });
  }

  const merged = Array.from(byId.values())
    .sort((a, b) => (b.sourceTimestamp ?? b.createdAt) - (a.sourceTimestamp ?? a.createdAt))
    .slice(0, MAX_ARCHIVE_RECORDS);

  if (pickedToArchive.length > 0 || merged.length !== existing.length) {
    saveStatsArchive(merged);
  }
  return merged;
};

/** 合并当前有效包裹与历史归档记录（去重）供热力图消费 */
export const combinePackagesWithArchive = (
  activeAndHistory: PackageData[],
  archive: ArchivedStatRecord[]
): StatPackageItem[] => {
  const seenIds = new Set<string>();
  const result: StatPackageItem[] = [];

  for (const pkg of activeAndHistory) {
    if (pkg.status === 'deleted') continue;
    seenIds.add(pkg.id);
    result.push(pkg);
  }

  for (const archived of archive) {
    if (seenIds.has(archived.id)) continue;
    seenIds.add(archived.id);
    result.push(archived);
  }

  return result;
};
