import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { PackageData, ExtractedInfo } from '../types';
import {
  loadPackages,
  savePackagesDebounced,
  flushPendingPackageSave,
} from '../services/storageService';
import {
  normalizePackageRecord,
  isExpiredTerminalPackage,
  purgeExpiredPackages,
  markPackagePicked,
  markPackageActive,
  markPackageDeleted,
  mergeIncomingPackages,
  IncomingPackageInput,
  MergePackagesResult,
} from '../services/packageLifecycle';
import {
  archiveExpiredPickedPackages,
  combinePackagesWithArchive,
  loadStatsArchive,
} from '../services/statsArchiveService';
import { ArchivedStatRecord, StatPackageItem } from '../services/pickupStats';
import { normalizePickupCode } from '../services/pickupTextRules';
import { detectCourierName } from '../services/courierIcons';

export interface UndoState {
  message: string;
  snapshot: PackageData[];
}

export interface PackageEditPatch {
  pickupCode: string;
  location: string;
  address?: string;
  note?: string;
  courier?: string;
}

const UNDO_TIMEOUT_MS = 3800;

export function usePackages() {
  const [packages, setPackages] = useState<PackageData[]>([]);
  const [statsArchive, setStatsArchive] = useState<ArchivedStatRecord[]>([]);
  const [undoState, setUndoState] = useState<UndoState | null>(null);
  const packagesRef = useRef<PackageData[]>([]);
  const hasHydratedRef = useRef(false);
  const undoTimerRef = useRef<number | null>(null);

  const purgeAndArchive = useCallback((records: PackageData[], now = Date.now()): PackageData[] => {
    const expired = records.filter((pkg) => isExpiredTerminalPackage(pkg, now));
    if (expired.length > 0) {
      const nextArchive = archiveExpiredPickedPackages(expired, now);
      setStatsArchive(nextArchive);
    }
    return purgeExpiredPackages(records, now);
  }, []);

  useEffect(() => {
    setStatsArchive(loadStatsArchive());
    const data = purgeAndArchive(
      loadPackages().map((record) => normalizePackageRecord(record))
    );
    data.sort(
      (left, right) => new Date(right.timestamp).getTime() - new Date(left.timestamp).getTime()
    );
    packagesRef.current = data;
    setPackages(data);
    hasHydratedRef.current = true;
  }, [purgeAndArchive]);

  useEffect(() => {
    if (!hasHydratedRef.current) {
      return;
    }
    packagesRef.current = packages;
    savePackagesDebounced(packages);
  }, [packages]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingPackageSave();
      }
    };
    const handlePageHide = () => {
      flushPendingPackageSave();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      flushPendingPackageSave();
      if (undoTimerRef.current) {
        window.clearTimeout(undoTimerRef.current);
      }
    };
  }, []);

  const commitPackages = useCallback(
    (next: PackageData[]) => {
      const purged = purgeAndArchive(next);
      packagesRef.current = purged;
      setPackages(purged);
    },
    [purgeAndArchive]
  );

  const pushUndo = useCallback((message: string, snapshot: PackageData[]) => {
    if (undoTimerRef.current) {
      window.clearTimeout(undoTimerRef.current);
    }
    setUndoState({ message, snapshot });
    undoTimerRef.current = window.setTimeout(() => {
      setUndoState(null);
      undoTimerRef.current = null;
    }, UNDO_TIMEOUT_MS);
  }, []);

  const dismissUndo = useCallback(() => {
    if (undoTimerRef.current) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    setUndoState(null);
  }, []);

  const undoLastAction = useCallback(() => {
    setUndoState((current) => {
      if (!current) return null;
      commitPackages(current.snapshot);
      return null;
    });
    if (undoTimerRef.current) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
  }, [commitPackages]);

  const addPackagesBatch = useCallback(
    (incomingList: IncomingPackageInput[]): MergePackagesResult => {
      const result = mergeIncomingPackages(packagesRef.current, incomingList);
      if (result.addedCount > 0 || result.updatedCount > 0) {
        commitPackages(result.next);
      }
      return result;
    },
    [commitPackages]
  );

  const addPackage = useCallback(
    (
      info: ExtractedInfo,
      originalText: string,
      options?: { sourceTimestamp?: number; preferSourceTimestamp?: boolean; sender?: string }
    ): boolean => {
      const result = addPackagesBatch([
        {
          info,
          originalText,
          sourceTimestamp: options?.sourceTimestamp,
          preferSourceTimestamp: options?.preferSourceTimestamp,
          sender: options?.sender,
        },
      ]);
      return result.addedCount > 0;
    },
    [addPackagesBatch]
  );

  const updatePackage = useCallback(
    (id: string, patch: PackageEditPatch) => {
      const normalizedCode = normalizePickupCode(patch.pickupCode);
      if (!normalizedCode) return;

      const resolvedLocation = patch.location.trim() || '未知';
      const resolvedAddress = patch.address?.trim() || undefined;
      const resolvedNote = patch.note?.trim() || undefined;
      const next = packagesRef.current.map((pkg) => {
        if (pkg.id !== id) return pkg;
        const resolvedCourier = detectCourierName(
          pkg.originalText || '',
          patch.courier,
          resolvedLocation,
          pkg.sender
        );
        return {
          ...pkg,
          pickupCode: normalizedCode,
          location: resolvedLocation,
          address: resolvedAddress,
          note: resolvedNote,
          courier: resolvedCourier,
        };
      });
      commitPackages(next);
    },
    [commitPackages]
  );

  const togglePackageStatus = useCallback(
    (id: string) => {
      const previous = packagesRef.current;
      const target = previous.find((pkg) => pkg.id === id);
      if (!target) return;

      const wasPicked = target.status === 'picked' || target.isPickedUp;
      const now = Date.now();
      const next = previous.map((pkg) => {
        if (pkg.id !== id) return pkg;
        return wasPicked ? markPackageActive(pkg) : markPackagePicked(pkg, now);
      });
      commitPackages(next);
      pushUndo(wasPicked ? '已恢复为待取件' : `已标记 ${target.pickupCode} 为已取件`, previous);
    },
    [commitPackages, pushUndo]
  );

  const deletePackage = useCallback(
    (id: string) => {
      const previous = packagesRef.current;
      const target = previous.find((pkg) => pkg.id === id);
      if (!target) return;

      const now = Date.now();
      const next = previous.map((pkg) => (pkg.id === id ? markPackageDeleted(pkg, now) : pkg));
      commitPackages(next);
      pushUndo(`已删除 ${target.pickupCode}`, previous);
    },
    [commitPackages, pushUndo]
  );

  const batchPickUp = useCallback(
    (ids: Set<string>) => {
      if (ids.size === 0) return;
      const previous = packagesRef.current;
      const now = Date.now();
      let changedCount = 0;
      const next = previous.map((pkg) => {
        if (!ids.has(pkg.id) || pkg.status !== 'active') {
          return pkg;
        }
        changedCount += 1;
        return markPackagePicked(pkg, now);
      });
      if (changedCount === 0) return;
      commitPackages(next);
      pushUndo(`已标记 ${changedCount} 个包裹为已取件`, previous);
    },
    [commitPackages, pushUndo]
  );

  const batchDelete = useCallback(
    (ids: Set<string>) => {
      if (ids.size === 0) return;
      const previous = packagesRef.current;
      const now = Date.now();
      const next = previous.map((pkg) => (ids.has(pkg.id) ? markPackageDeleted(pkg, now) : pkg));
      commitPackages(next);
      pushUndo(`已删除 ${ids.size} 个包裹`, previous);
    },
    [commitPackages, pushUndo]
  );

  const statPackages: StatPackageItem[] = useMemo(
    () => combinePackagesWithArchive(packages, statsArchive),
    [packages, statsArchive]
  );

  return {
    packages,
    statPackages,
    undoState,
    dismissUndo,
    undoLastAction,
    addPackage,
    addPackagesBatch,
    updatePackage,
    togglePackageStatus,
    deletePackage,
    batchPickUp,
    batchDelete,
  };
}
