import { OcrLine } from './ocrService';

export interface SpatialLine {
  text: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  height: number;
  confidence?: number;
}

export interface VisualCardCluster {
  id: number;
  columnIndex: number;
  lines: SpatialLine[];
  text: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  isSmsBubble: boolean;
}

export interface ScoredSlot<T = string> {
  value: T;
  score: number;
  source: string;
}

const TIMESTAMP_OR_DIVIDER_REGEX =
  /^(?:\d{1,2}月\d{1,2}日|(?:今天|昨天|前天|上午|下午|中午|晚上|半夜|凌晨|傍晚|清晨|早上|星期[一二三四五六日天])(?:\s*\d{1,2}:\d{2}|星期[一二三四五六日天])?|\d{1,2}:\d{2}|短信\/彩信|短信$)/;

const SMS_SIGNATURE_START_REGEX = /^【[^】]{1,12}】/;

const CARD_HEADER_BOUNDARY_REGEX =
  /(?:旗舰店|专卖店|专营店|精选店|回头客好店|五星好店|官方店|暖通馆|拼多多驿站|多多驿站|菜鸟驿站|丰巢快递柜|兔喜生活|妈妈驿站)/;

/**
 * 统计行高中位数与正常段内行距中位数，用于自适应视觉卡片切分。
 */
export const computeLayoutMetrics = (lines: OcrLine[]): { medianHeight: number; medianGapY: number } => {
  if (!lines || lines.length === 0) {
    return { medianHeight: 0, medianGapY: 0 };
  }

  const heights = lines
    .map((l) => l.height)
    .filter((h) => Number.isFinite(h) && h > 0)
    .sort((a, b) => a - b);
  const medianHeight = heights.length > 0 ? heights[Math.floor(heights.length / 2)] : 0;

  const gaps: number[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const prev = lines[i - 1];
    const curr = lines[i];
    // 跳过换栏回跳
    if (curr.top < prev.top - medianHeight * 1.5) continue;
    const gap = curr.top - prev.bottom;
    if (gap >= 0 && gap <= medianHeight * 3.5) {
      gaps.push(gap);
    }
  }
  gaps.sort((a, b) => a - b);
  const medianGapY = gaps.length > 0 ? gaps[Math.floor(gaps.length / 2)] : medianHeight * 0.35;

  return { medianHeight, medianGapY };
};

/**
 * 基于二维空间坐标 (x, y, height) 将 OCR 识别行聚类为独立的视觉卡片 / 短信气泡：
 * 1. 垂直回跳自动识别双栏切换（左栏 -> 右栏）；
 * 2. 利用自适应垂直空白间隙（gapY）、时间戳分隔行与短信签名起头切分独立卡片；
 * 3. 保持每张卡片内部坐标完整，供后续槽位打分器精准匹配地点、地址与快递商。
 */
export const clusterLinesIntoVisualCards = (
  ocrLines: OcrLine[],
  normalizeLine: (raw: string) => string
): VisualCardCluster[] => {
  if (!ocrLines || ocrLines.length === 0) {
    return [];
  }

  const { medianHeight, medianGapY } = computeLayoutMetrics(ocrLines);
  const effectiveH = Math.max(12, medianHeight);
  const cardGapThreshold = Math.max(effectiveH * 1.35, medianGapY * 2.35);

  const clusters: VisualCardCluster[] = [];
  let currentLines: SpatialLine[] = [];
  let currentColumn = 0;

  const flushCluster = () => {
    if (currentLines.length === 0) return;
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const l of currentLines) {
      if (l.left < left) left = l.left;
      if (l.top < top) top = l.top;
      if (l.right > right) right = l.right;
      if (l.bottom > bottom) bottom = l.bottom;
    }
    const text = currentLines.map((l) => l.text).join('\n');
    const isSmsBubble = SMS_SIGNATURE_START_REGEX.test(currentLines[0].text);
    clusters.push({
      id: clusters.length,
      columnIndex: currentColumn,
      lines: currentLines,
      text,
      left,
      top,
      right,
      bottom,
      isSmsBubble,
    });
    currentLines = [];
  };

  for (const raw of ocrLines) {
    const cleaned = normalizeLine(raw.text);
    if (!cleaned) continue;

    const item: SpatialLine = {
      text: cleaned,
      left: raw.left,
      top: raw.top,
      right: raw.right,
      bottom: raw.bottom,
      height: raw.height,
      confidence: raw.confidence,
    };

    // 时间分隔符本身不并入前一个气泡/卡片
    if (TIMESTAMP_OR_DIVIDER_REGEX.test(cleaned)) {
      flushCluster();
      continue;
    }

    if (currentLines.length === 0) {
      currentLines.push(item);
      continue;
    }

    const prev = currentLines[currentLines.length - 1];
    const verticalBackJump = item.top < prev.top - effectiveH * 2.0;
    if (verticalBackJump) {
      flushCluster();
      currentColumn += 1;
      currentLines.push(item);
      continue;
    }

    const gapY = item.top - prev.bottom;
    const startsNewSms = SMS_SIGNATURE_START_REGEX.test(cleaned);
    const startsNewShopCard =
      CARD_HEADER_BOUNDARY_REGEX.test(cleaned) &&
      gapY > effectiveH * 0.45 &&
      !SMS_SIGNATURE_START_REGEX.test(currentLines[0].text);
    const largeVerticalGap = gapY > cardGapThreshold;

    if (startsNewSms || startsNewShopCard || largeVerticalGap) {
      flushCluster();
    }

    currentLines.push(item);
  }

  flushCluster();
  return clusters;
};

/**
 * 槽位候选统一打分选择：返回最高分有效候选；支持自定义过滤。
 */
export const pickBestScoredSlot = <T>(
  candidates: Array<ScoredSlot<T> | null | undefined>
): ScoredSlot<T> | undefined => {
  let best: ScoredSlot<T> | undefined;
  for (const cand of candidates) {
    if (!cand) continue;
    if (!best || cand.score > best.score) {
      best = cand;
    }
  }
  return best;
};
