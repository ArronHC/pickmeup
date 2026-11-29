import { describe, it, expect } from 'vitest';
import {
  StatPackageItem,
  buildCalendarMonthGrid,
  buildWeeksHeatmapGrid,
  computePickupSummary,
  formatDateKey,
  getHeatLevel,
  groupItemsByDateKey,
} from '../services/pickupStats';
import { combinePackagesWithArchive } from '../services/statsArchiveService';
import { normalizePackageRecord } from '../services/packageLifecycle';

const makeStatItem = (overrides: Partial<StatPackageItem> & { id: string }): StatPackageItem => ({
  pickupCode: '1-1-1001',
  location: '菜鸟驿站',
  courier: '菜鸟',
  timestamp: new Date(2026, 10, 29, 10, 0).toISOString(),
  sourceTimestamp: new Date(2026, 10, 29, 10, 0).getTime(),
  status: 'active',
  createdAt: new Date(2026, 10, 29, 10, 0).getTime(),
  ...overrides,
});

describe('pickupStats', () => {
  it('正确计算热力等级与按日期分组（到达 vs 已取口径）', () => {
    expect(getHeatLevel(0)).toBe(0);
    expect(getHeatLevel(1)).toBe(1);
    expect(getHeatLevel(2)).toBe(2);
    expect(getHeatLevel(3)).toBe(3);
    expect(getHeatLevel(5)).toBe(4);

    const arrivalTs = new Date(2026, 10, 27, 9, 0).getTime();
    const pickedTs = new Date(2026, 10, 29, 18, 0).getTime();
    const items: StatPackageItem[] = [
      makeStatItem({
        id: '1',
        sourceTimestamp: arrivalTs,
        timestamp: new Date(arrivalTs).toISOString(),
        status: 'picked',
        pickedUpAt: pickedTs,
      }),
      makeStatItem({
        id: '2',
        sourceTimestamp: arrivalTs + 3600_000,
        timestamp: new Date(arrivalTs + 3600_000).toISOString(),
        status: 'active',
      }),
    ];

    const byArrival = groupItemsByDateKey(items, 'arrival');
    expect(byArrival.get('2026-11-27')).toHaveLength(2);

    const byPicked = groupItemsByDateKey(items, 'picked');
    expect(byPicked.get('2026-11-29')).toHaveLength(1);
    expect(byPicked.has('2026-11-27')).toBe(false);
  });

  it('构建完整月历热力网格并正确标记当月、今天与数量', () => {
    const now = new Date(2026, 10, 29, 12, 0); // 2026-11-29 周日
    const items: StatPackageItem[] = [
      makeStatItem({ id: 'a1', sourceTimestamp: new Date(2026, 10, 29, 8, 0).getTime() }),
      makeStatItem({ id: 'a2', sourceTimestamp: new Date(2026, 10, 29, 9, 0).getTime() }),
      makeStatItem({ id: 'a3', sourceTimestamp: new Date(2026, 10, 1, 14, 0).getTime() }),
    ];

    const grouped = groupItemsByDateKey(items, 'arrival');
    const grid = buildCalendarMonthGrid(grouped, 2026, 10, now);

    expect(grid.length).toBeGreaterThanOrEqual(5);
    expect(grid[0]).toHaveLength(7);

    // 2026-11-01 是周日，应在第一行最后一列
    const nov1 = grid[0][6];
    expect(nov1.dateKey).toBe('2026-11-01');
    expect(nov1.isCurrentMonth).toBe(true);
    expect(nov1.count).toBe(1);

    const nov29 = grid.flat().find((cell) => cell.dateKey === formatDateKey(now));
    expect(nov29?.isToday).toBe(true);
    expect(nov29?.count).toBe(2);
    expect(nov29?.level).toBe(2);
  });

  it('构建 12 周总览网格保证 12 列与月份标记列对齐', () => {
    const now = new Date(2026, 10, 29, 12, 0);
    const items: StatPackageItem[] = [
      makeStatItem({ id: 'w1', sourceTimestamp: new Date(2026, 10, 29, 10, 0).getTime() }),
    ];
    const grouped = groupItemsByDateKey(items, 'arrival');
    const result = buildWeeksHeatmapGrid(grouped, 12, now);

    expect(result.columns).toHaveLength(12);
    expect(result.columns[0]).toHaveLength(7);
    expect(result.monthMarkers.length).toBeGreaterThanOrEqual(3);
    expect(result.columns[11][6].dateKey).toBe('2026-11-29');
    expect(result.columns[11][6].count).toBe(1);
  });

  it('汇总今日、近7天、累计与快递品牌分布并去重合并归档', () => {
    const now = new Date(2026, 10, 29, 20, 0);
    const activePkg = normalizePackageRecord(
      {
        id: 'p-live',
        pickupCode: '1-5-0366',
        location: 'SF自营',
        courier: '顺丰',
        status: 'active',
        sourceTimestamp: new Date(2026, 10, 29, 10, 0).getTime(),
        createdAt: now.getTime(),
      },
      now.getTime()
    );

    const combined = combinePackagesWithArchive(
      [activePkg],
      [
        {
          id: 'p-live', // 重复 ID 应被去重
          pickupCode: '1-5-0366',
          location: 'SF自营',
          courier: '顺丰',
          timestamp: activePkg.timestamp,
          sourceTimestamp: activePkg.sourceTimestamp,
          status: 'picked',
          createdAt: activePkg.createdAt,
        },
        {
          id: 'p-arch-1',
          pickupCode: '839201',
          location: '丰巢',
          courier: '中通',
          timestamp: new Date(2026, 10, 24, 15, 0).toISOString(),
          sourceTimestamp: new Date(2026, 10, 24, 15, 0).getTime(),
          pickedUpAt: new Date(2026, 10, 24, 18, 0).getTime(),
          status: 'picked',
          createdAt: new Date(2026, 10, 24, 15, 0).getTime(),
        },
      ]
    );

    expect(combined).toHaveLength(2);
    const summary = computePickupSummary(combined, 'arrival', now);
    expect(summary.totalCount).toBe(2);
    expect(summary.activeCount).toBe(1);
    expect(summary.pickedCount).toBe(1);
    expect(summary.todayCount).toBe(1);
    expect(summary.last7DaysCount).toBe(2);
    expect(summary.topCouriers.map((c) => c.courier)).toEqual(['顺丰', '中通']);
  });
});
