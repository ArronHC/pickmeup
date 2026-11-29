import { describe, it, expect } from 'vitest';
import {
  RETENTION_MS,
  REUSE_CODE_WINDOW_MS,
  normalizePackageRecord,
  purgeExpiredPackages,
  markPackagePicked,
  markPackageDeleted,
  mergeIncomingPackages,
} from '../services/packageLifecycle';

describe('packageLifecycle & mergeIncomingPackages', () => {
  it('规范化旧记录时自动回填缺失的 courier', () => {
    const legacy = normalizePackageRecord({
      id: 'pkg-1',
      pickupCode: ' 1－2－0345 ',
      location: '东门菜鸟驿站',
      originalText: '【菜鸟驿站】您的韵达包裹已到东门菜鸟驿站，取件码1-2-0345',
      isPickedUp: false,
      createdAt: 1000,
    });

    expect(legacy.pickupCode).toBe('1-2-0345');
    expect(legacy.status).toBe('active');
    expect(legacy.courier).toBe('韵达');
  });

  it('批量合并事务去重并补全既有记录缺失字段', () => {
    const baseNow = 1_700_000_000_000;
    const initial = [
      normalizePackageRecord(
        {
          id: 'existing-1',
          pickupCode: '1-5-0366',
          location: '未知',
          courier: '未知',
          originalText: '',
          status: 'active',
          createdAt: baseNow - 1000,
        },
        baseNow
      ),
    ];

    const result = mergeIncomingPackages(
      initial,
      [
        {
          info: { pickupCode: '1-5-0366', location: 'SF自营店', courier: '顺丰' },
          originalText: '【顺丰】可凭1-5-0366到店SF自营店提取',
          sourceTimestamp: baseNow,
        },
        {
          info: { pickupCode: '2-1-0099', location: '丰巢快递柜', courier: '丰巢' },
          originalText: '【丰巢】取件码2-1-0099',
          sourceTimestamp: baseNow + 100,
        },
      ],
      baseNow
    );

    expect(result.addedCount).toBe(1);
    expect(result.updatedCount).toBe(1);
    expect(result.next).toHaveLength(2);
    const upgraded = result.next.find((item) => item.id === 'existing-1');
    expect(upgraded?.location).toBe('SF自营店');
    expect(upgraded?.courier).toBe('顺丰');
  });

  it('已删除墓碑拦截旧短信复活，但放行删除后到达的同码新短信', () => {
    const t0 = 1_700_000_000_000;
    const deletedPkg = markPackageDeleted(
      normalizePackageRecord(
        {
          id: 'del-1',
          pickupCode: '839201',
          location: '丰巢快递柜',
          originalText: '【丰巢】旧短信 取件码839201',
          sourceTimestamp: t0 - 5000,
          createdAt: t0 - 5000,
        },
        t0
      ),
      t0
    );

    const oldRescan = mergeIncomingPackages(
      [deletedPkg],
      [
        {
          info: { pickupCode: '839201', location: '丰巢快递柜', courier: '丰巢' },
          originalText: '【丰巢】旧短信 取件码839201',
          sourceTimestamp: t0 - 5000,
        },
      ],
      t0 + 10_000
    );
    expect(oldRescan.addedCount).toBe(0);
    expect(oldRescan.skippedCount).toBe(1);

    const reusedLater = mergeIncomingPackages(
      [deletedPkg],
      [
        {
          info: { pickupCode: '839201', location: '丰巢快递柜', courier: '丰巢' },
          originalText: '【丰巢】全新包裹 取件码839201',
          sourceTimestamp: t0 + 60_000,
        },
      ],
      t0 + 60_000
    );
    expect(reusedLater.addedCount).toBe(1);
    expect(reusedLater.next.filter((p) => p.status === 'active')).toHaveLength(1);
  });

  it('已取件记录在超过复用窗口后收到不同短信时允许新建，过期记录自动清除', () => {
    const t0 = 1_700_000_000_000;
    const picked = markPackagePicked(
      normalizePackageRecord(
        {
          id: 'pick-1',
          pickupCode: '3-2-1001',
          location: '菜鸟驿站',
          originalText: '【菜鸟】昨天包裹 3-2-1001',
          createdAt: t0,
        },
        t0
      ),
      t0
    );

    const afterWindow = t0 + REUSE_CODE_WINDOW_MS + 10_000;
    const merged = mergeIncomingPackages(
      [picked],
      [
        {
          info: { pickupCode: '3-2-1001', location: '菜鸟驿站', courier: '菜鸟' },
          originalText: '【菜鸟】今天新包裹 3-2-1001',
          sourceTimestamp: afterWindow,
        },
      ],
      afterWindow
    );
    expect(merged.addedCount).toBe(1);

    const expired = purgeExpiredPackages([picked], t0 + RETENTION_MS + 1);
    expect(expired).toHaveLength(0);
  });
});
