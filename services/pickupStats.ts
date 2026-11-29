import { PackageData } from '../types';
import { getCourierDisplayLabel } from './courierIcons';

export type HeatmapMetric = 'arrival' | 'picked';

export interface ArchivedStatRecord {
  id: string;
  pickupCode: string;
  location: string;
  courier?: string;
  timestamp: string;
  sourceTimestamp?: number;
  pickedUpAt?: number;
  status: 'active' | 'picked';
  createdAt: number;
}

export type StatPackageItem = Pick<
  PackageData,
  | 'id'
  | 'pickupCode'
  | 'location'
  | 'courier'
  | 'timestamp'
  | 'sourceTimestamp'
  | 'pickedUpAt'
  | 'status'
  | 'createdAt'
>;

export interface CalendarCell {
  date: Date;
  dateKey: string;
  dayOfMonth: number;
  isCurrentMonth: boolean;
  isToday: boolean;
  count: number;
  level: number;
  items: StatPackageItem[];
}

export interface WeekHeatmapCell {
  date: Date;
  dateKey: string;
  isToday: boolean;
  isFuture: boolean;
  count: number;
  level: number;
}

export interface WeeksGridResult {
  columns: WeekHeatmapCell[][];
  monthMarkers: { colIndex: number; label: string }[];
}

export interface CourierStatItem {
  courier: string;
  count: number;
  ratio: number;
}

export interface PickupSummaryStats {
  totalCount: number;
  activeCount: number;
  pickedCount: number;
  todayCount: number;
  last7DaysCount: number;
  peakDay: { dateKey: string; count: number } | null;
  topCouriers: CourierStatItem[];
}

export const WEEKDAY_HEADERS = ['一', '二', '三', '四', '五', '六', '日'] as const;

const MONTH_NAMES = [
  '1月',
  '2月',
  '3月',
  '4月',
  '5月',
  '6月',
  '7月',
  '8月',
  '9月',
  '10月',
  '11月',
  '12月',
];

export const formatDateKey = (date: Date): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

export const getHeatLevel = (count: number): number => {
  if (count >= 5) return 4;
  if (count >= 3) return 3;
  if (count >= 2) return 2;
  if (count >= 1) return 1;
  return 0;
};

export const getItemMetricTimestamp = (
  item: StatPackageItem,
  metric: HeatmapMetric
): number | null => {
  if (metric === 'picked') {
    if (item.status !== 'picked') return null;
    if (typeof item.pickedUpAt === 'number' && Number.isFinite(item.pickedUpAt)) {
      return item.pickedUpAt;
    }
    return null;
  }

  if (typeof item.sourceTimestamp === 'number' && Number.isFinite(item.sourceTimestamp)) {
    return item.sourceTimestamp;
  }
  const parsed = Date.parse(item.timestamp);
  if (Number.isFinite(parsed)) {
    return parsed;
  }
  return item.createdAt;
};

export const groupItemsByDateKey = (
  items: StatPackageItem[],
  metric: HeatmapMetric
): Map<string, StatPackageItem[]> => {
  const map = new Map<string, StatPackageItem[]>();
  for (const item of items) {
    const ts = getItemMetricTimestamp(item, metric);
    if (ts === null || !Number.isFinite(ts)) continue;
    const key = formatDateKey(new Date(ts));
    const list = map.get(key);
    if (list) {
      list.push(item);
    } else {
      map.set(key, [item]);
    }
  }
  return map;
};

/**
 * 构建以周一为首列的完整月历热力网格（固定 5 或 6 行 × 7 列）
 */
export const buildCalendarMonthGrid = (
  itemsByDate: Map<string, StatPackageItem[]>,
  year: number,
  month: number, // 0-11
  now = new Date()
): CalendarCell[][] => {
  const todayKey = formatDateKey(now);
  const firstDayOfMonth = new Date(year, month, 1);
  const lastDayOfMonth = new Date(year, month + 1, 0);

  // 周一为 0，周日为 6
  const startOffset = firstDayOfMonth.getDay() === 0 ? 6 : firstDayOfMonth.getDay() - 1;
  const gridStart = new Date(year, month, 1 - startOffset);

  const endOffset = lastDayOfMonth.getDay() === 0 ? 0 : 7 - lastDayOfMonth.getDay();
  const gridEnd = new Date(year, month + 1, endOffset);

  const weeks: CalendarCell[][] = [];
  let currentWeek: CalendarCell[] = [];
  const cursor = new Date(gridStart);

  while (cursor <= gridEnd) {
    const dateKey = formatDateKey(cursor);
    const dayItems = itemsByDate.get(dateKey) ?? [];
    const count = dayItems.length;

    currentWeek.push({
      date: new Date(cursor),
      dateKey,
      dayOfMonth: cursor.getDate(),
      isCurrentMonth: cursor.getMonth() === month && cursor.getFullYear() === year,
      isToday: dateKey === todayKey,
      count,
      level: getHeatLevel(count),
      items: dayItems,
    });

    if (currentWeek.length === 7) {
      weeks.push(currentWeek);
      currentWeek = [];
    }
    cursor.setDate(cursor.getDate() + 1);
  }

  if (currentWeek.length > 0) {
    weeks.push(currentWeek);
  }

  return weeks;
};

/**
 * 构建近 N 周热力图矩阵（12 周默认，适配手机端单屏铺满，月份标记按列索引精确对应）
 */
export const buildWeeksHeatmapGrid = (
  itemsByDate: Map<string, StatPackageItem[]>,
  weeks = 12,
  now = new Date()
): WeeksGridResult => {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const todayKey = formatDateKey(today);

  const jsDay = today.getDay();
  const daysUntilSunday = jsDay === 0 ? 0 : 7 - jsDay;
  const endDate = new Date(today);
  endDate.setDate(today.getDate() + daysUntilSunday);

  const startDate = new Date(endDate);
  startDate.setDate(endDate.getDate() - weeks * 7 + 1);

  const columns: WeekHeatmapCell[][] = [];
  const monthMarkers: { colIndex: number; label: string }[] = [];
  let lastMarkedMonth = -1;

  const cursor = new Date(startDate);
  for (let col = 0; col < weeks; col += 1) {
    const columnCells: WeekHeatmapCell[] = [];
    for (let row = 0; row < 7; row += 1) {
      const dateKey = formatDateKey(cursor);
      const isFuture = cursor > today;
      const count = isFuture ? 0 : (itemsByDate.get(dateKey)?.length ?? 0);

      // 每当周一出现新月份（或第一周起始列）标注月份
      if (row === 0) {
        const m = cursor.getMonth();
        if (m !== lastMarkedMonth) {
          monthMarkers.push({ colIndex: col, label: MONTH_NAMES[m] });
          lastMarkedMonth = m;
        }
      }

      columnCells.push({
        date: new Date(cursor),
        dateKey,
        isToday: dateKey === todayKey,
        isFuture,
        count,
        level: getHeatLevel(count),
      });
      cursor.setDate(cursor.getDate() + 1);
    }
    columns.push(columnCells);
  }

  return { columns, monthMarkers };
};

export const computePickupSummary = (
  items: StatPackageItem[],
  metric: HeatmapMetric,
  now = new Date()
): PickupSummaryStats => {
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);
  const todayKey = formatDateKey(todayStart);

  const sevenDaysAgo = new Date(todayStart);
  sevenDaysAgo.setDate(todayStart.getDate() - 6);
  const sevenDaysAgoMs = sevenDaysAgo.getTime();

  let activeCount = 0;
  let pickedCount = 0;
  let todayCount = 0;
  let last7DaysCount = 0;

  const dayCounts = new Map<string, number>();
  const courierCounts = new Map<string, number>();

  for (const item of items) {
    if (item.status === 'active') activeCount += 1;
    if (item.status === 'picked') pickedCount += 1;

    const courierLabel = getCourierDisplayLabel(item.courier);
    courierCounts.set(courierLabel, (courierCounts.get(courierLabel) ?? 0) + 1);

    const ts = getItemMetricTimestamp(item, metric);
    if (ts === null || !Number.isFinite(ts)) continue;

    const dateKey = formatDateKey(new Date(ts));
    dayCounts.set(dateKey, (dayCounts.get(dateKey) ?? 0) + 1);

    if (dateKey === todayKey) {
      todayCount += 1;
    }
    if (ts >= sevenDaysAgoMs && ts <= now.getTime() + 86_400_000) {
      last7DaysCount += 1;
    }
  }

  let peakDay: { dateKey: string; count: number } | null = null;
  for (const [dateKey, count] of dayCounts.entries()) {
    if (!peakDay || count > peakDay.count || (count === peakDay.count && dateKey > peakDay.dateKey)) {
      peakDay = { dateKey, count };
    }
  }

  const totalForRatio = items.length || 1;
  const topCouriers: CourierStatItem[] = Array.from(courierCounts.entries())
    .map(([courier, count]) => ({
      courier,
      count,
      ratio: count / totalForRatio,
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 4);

  return {
    totalCount: items.length,
    activeCount,
    pickedCount,
    todayCount,
    last7DaysCount,
    peakDay,
    topCouriers,
  };
};
