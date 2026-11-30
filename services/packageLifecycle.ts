import { ExtractedInfo, PackageData, PackageStatus } from '../types';
import { detectCourierName } from './courierIcons';
import { normalizePickupCode } from './pickupTextRules';

/** 取件 / 删除后的保留时长（与防重一致） */
export const RETENTION_MS = 3 * 24 * 60 * 60 * 1000;
/** 已取件短信防重窗口：超过此时间后收到相同取件码且原文不同，视为复用新包裹 */
export const REUSE_CODE_WINDOW_MS = 60 * 60 * 1000;

type LegacyPackageRecord = Partial<PackageData> & {
  id?: string;
  pickupCode?: string;
  isPickedUp?: boolean;
  status?: PackageStatus;
};

export interface IncomingPackageInput {
  info: ExtractedInfo;
  originalText: string;
  sourceTimestamp?: number;
  preferSourceTimestamp?: boolean;
  sender?: string;
}

export interface MergePackagesResult {
  next: PackageData[];
  addedCount: number;
  updatedCount: number;
  skippedCount: number;
  addedIds: string[];
  updatedIds: string[];
}

const resolveLegacyStatus = (record: LegacyPackageRecord): PackageStatus => {
  if (record.status === 'active' || record.status === 'picked' || record.status === 'deleted') {
    return record.status;
  }
  return record.isPickedUp ? 'picked' : 'active';
};

const resolveBaseTime = (record: LegacyPackageRecord, now: number): number => {
  if (typeof record.pickedUpAt === 'number') {
    return record.pickedUpAt;
  }
  if (typeof record.deletedAt === 'number') {
    return record.deletedAt;
  }
  if (typeof record.createdAt === 'number') {
    return record.createdAt;
  }
  if (record.timestamp) {
    const parsed = new Date(record.timestamp).getTime();
    if (!Number.isNaN(parsed)) {
      return parsed;
    }
  }
  return now;
};

/** 将旧存储记录规范为带 status 的 PackageData，并回填缺失的快递商信息 */
export const normalizePackageRecord = (
  raw: LegacyPackageRecord,
  now = Date.now()
): PackageData => {
  const status = resolveLegacyStatus(raw);
  const isPickedUp = status === 'picked';
  const baseTime = resolveBaseTime(raw, now);

  let pickedUpAt = raw.pickedUpAt;
  let deletedAt = raw.deletedAt;
  let expiresAt = raw.expiresAt;

  if (status === 'picked') {
    pickedUpAt = typeof pickedUpAt === 'number' ? pickedUpAt : baseTime;
    expiresAt = typeof expiresAt === 'number' ? expiresAt : pickedUpAt + RETENTION_MS;
  }

  if (status === 'deleted') {
    deletedAt = typeof deletedAt === 'number' ? deletedAt : baseTime;
    expiresAt = typeof expiresAt === 'number' ? expiresAt : deletedAt + RETENTION_MS;
  }

  if (status === 'active') {
    pickedUpAt = undefined;
    deletedAt = undefined;
    expiresAt = undefined;
  }

  const location = raw.location || '未知';
  const resolvedCourier = detectCourierName(
    raw.originalText || '',
    raw.courier,
    location,
    raw.sender
  );

  return {
    id: raw.id || crypto.randomUUID(),
    pickupCode: normalizePickupCode(raw.pickupCode || ''),
    location,
    address: raw.address,
    note: raw.note?.trim() || undefined,
    courier: resolvedCourier,
    sender: raw.sender,
    timestamp: raw.timestamp || new Date(now).toISOString(),
    sourceTimestamp: raw.sourceTimestamp,
    originalText: raw.originalText || '',
    status,
    isPickedUp,
    pickedUpAt,
    deletedAt,
    expiresAt,
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : now,
  };
};

export const isTerminalStatus = (status: PackageStatus): boolean =>
  status === 'picked' || status === 'deleted';

/** 已取件 / 已删除且超过保留期 */
export const isExpiredTerminalPackage = (pkg: PackageData, now = Date.now()): boolean =>
  isTerminalStatus(pkg.status) &&
  typeof pkg.expiresAt === 'number' &&
  pkg.expiresAt <= now;

export const purgeExpiredPackages = (
  packages: PackageData[],
  now = Date.now()
): PackageData[] => packages.filter((pkg) => !isExpiredTerminalPackage(pkg, now));

export const markPackagePicked = (pkg: PackageData, now = Date.now()): PackageData => ({
  ...pkg,
  status: 'picked',
  isPickedUp: true,
  pickedUpAt: now,
  deletedAt: undefined,
  expiresAt: now + RETENTION_MS,
});

export const markPackageActive = (pkg: PackageData): PackageData => ({
  ...pkg,
  status: 'active',
  isPickedUp: false,
  pickedUpAt: undefined,
  deletedAt: undefined,
  expiresAt: undefined,
});

export const markPackageDeleted = (pkg: PackageData, now = Date.now()): PackageData => ({
  ...pkg,
  status: 'deleted',
  isPickedUp: false,
  pickedUpAt: undefined,
  deletedAt: now,
  expiresAt: now + RETENTION_MS,
});

export const isVisibleInList = (pkg: PackageData, filter: 'active' | 'history'): boolean => {
  if (pkg.status === 'deleted') {
    return false;
  }
  if (filter === 'active') {
    return pkg.status === 'active';
  }
  return pkg.status === 'picked';
};

const resolveIncomingTimestamp = (item: IncomingPackageInput, now: number): string => {
  if (item.preferSourceTimestamp && item.sourceTimestamp) {
    return new Date(item.sourceTimestamp).toISOString();
  }
  if (item.info.timestamp) {
    return item.info.timestamp;
  }
  if (item.sourceTimestamp) {
    return new Date(item.sourceTimestamp).toISOString();
  }
  return new Date(now).toISOString();
};

const isDifferentMessageForReusedCode = (
  existing: PackageData,
  incoming: IncomingPackageInput,
  terminalAt: number,
  minDelayMs: number
): boolean => {
  if (!incoming.sourceTimestamp) {
    return false;
  }
  if (incoming.sourceTimestamp <= terminalAt + minDelayMs) {
    return false;
  }
  const existingText = (existing.originalText || '').trim();
  const incomingText = (incoming.originalText || '').trim();
  return !existingText || !incomingText || existingText !== incomingText;
};

/**
 * 批量事务化合并新包裹：
 * - 同一批输入只构建一次新列表并执行一次过期清理
 * - 对 active 记录按取件码去重并补全缺失字段
 * - 对 deleted/picked 记录：若为旧短信重复扫描则拦截，若为终止状态后到达的新短信则视作复用码入库
 */
export const mergeIncomingPackages = (
  current: PackageData[],
  incomingList: IncomingPackageInput[],
  now = Date.now()
): MergePackagesResult => {
  const working = [...current];
  let addedCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;
  const addedIds: string[] = [];
  const updatedIds: string[] = [];

  for (const item of incomingList) {
    const incomingCode = normalizePickupCode(item.info.pickupCode);
    if (!incomingCode) {
      skippedCount += 1;
      continue;
    }

    const resolvedLocation = item.info.location?.trim() || '未知';
    const resolvedCourier = detectCourierName(
      item.originalText,
      item.info.courier,
      resolvedLocation,
      item.sender
    );

    // 优先查找同码的 active 记录；若无，再看最新的同码记录
    let existingIndex = working.findIndex(
      (pkg) => pkg.status === 'active' && normalizePickupCode(pkg.pickupCode) === incomingCode
    );
    if (existingIndex === -1) {
      existingIndex = working.findIndex(
        (pkg) => normalizePickupCode(pkg.pickupCode) === incomingCode
      );
    }

    if (existingIndex !== -1) {
      const existing = working[existingIndex];

      if (existing.status === 'deleted') {
        const deletedAt = existing.deletedAt ?? existing.createdAt;
        if (isDifferentMessageForReusedCode(existing, item, deletedAt, 1000)) {
          // 删除后收到的新复用码短信：允许重新创建
          existingIndex = -1;
        } else {
          skippedCount += 1;
          continue;
        }
      } else if (existing.status === 'picked') {
        const pickedUpAt = existing.pickedUpAt ?? existing.createdAt;
        if (isDifferentMessageForReusedCode(existing, item, pickedUpAt, REUSE_CODE_WINDOW_MS)) {
          existingIndex = -1;
        }
      }
    }

    if (existingIndex !== -1) {
      const existing = working[existingIndex];
      const shouldUpgradeLocation =
        (existing.location === '未知' || !existing.location) &&
        resolvedLocation !== '未知';
      const shouldUpgradeAddress = !existing.address && Boolean(item.info.address);
      const incomingNote = item.info.note?.trim() || undefined;
      const shouldUpgradeNote = !existing.note && Boolean(incomingNote);
      const shouldUpgradeOriginalText =
        (!existing.originalText || existing.originalText === '图片识别导入') &&
        Boolean(item.originalText) &&
        item.originalText !== '图片识别导入';
      const shouldUpgradeCourier =
        (!existing.courier || existing.courier === '未知') &&
        Boolean(resolvedCourier) &&
        resolvedCourier !== '未知';
      const shouldUpgradeSender = !existing.sender && Boolean(item.sender);

      if (
        shouldUpgradeLocation ||
        shouldUpgradeAddress ||
        shouldUpgradeNote ||
        shouldUpgradeOriginalText ||
        shouldUpgradeCourier ||
        shouldUpgradeSender
      ) {
        working[existingIndex] = {
          ...existing,
          location: shouldUpgradeLocation ? resolvedLocation : existing.location,
          address: shouldUpgradeAddress ? item.info.address : existing.address,
          note: shouldUpgradeNote ? incomingNote : existing.note,
          originalText: shouldUpgradeOriginalText ? item.originalText : existing.originalText,
          courier: shouldUpgradeCourier ? resolvedCourier : existing.courier,
          sender: shouldUpgradeSender ? item.sender : existing.sender,
        };
        updatedCount += 1;
        updatedIds.push(existing.id);
      } else {
        skippedCount += 1;
      }
      continue;
    }

    const newPackage: PackageData = {
      id: crypto.randomUUID(),
      pickupCode: incomingCode,
      location: resolvedLocation,
      address: item.info.address,
      note: item.info.note?.trim() || undefined,
      courier: resolvedCourier,
      sender: item.sender,
      timestamp: resolveIncomingTimestamp(item, now),
      sourceTimestamp: item.sourceTimestamp,
      originalText: item.originalText,
      status: 'active',
      isPickedUp: false,
      createdAt: now,
    };

    working.unshift(newPackage);
    addedCount += 1;
    addedIds.push(newPackage.id);
  }

  return {
    next: purgeExpiredPackages(working, now),
    addedCount,
    updatedCount,
    skippedCount,
    addedIds,
    updatedIds,
  };
};
