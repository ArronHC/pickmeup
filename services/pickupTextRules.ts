import { ExtractedInfo } from '../types';

/** 明确的可取件正向信号 */
const PICKUP_POSITIVE_KEYWORDS = [
  '取件码',
  '取货码',
  '提货码',
  '待取件',
  '已到站',
  '已入柜',
  '已存入',
  '可凭',
  '到店',
  '提取',
  '自提',
  '凭码',
];

const IN_TRANSIT_KEYWORDS = [
  '即将送达',
  '正在派送',
  '快到了',
  '派件中',
  '运输中',
  '已发货',
  '已揽收',
  '揽收成功',
  '运单号',
  '快递单号',
  '物流更新',
  '派送中',
  '预计送达',
];

const NON_DELIVERY_KEYWORDS = [
  '话费',
  '账单',
  '消费',
  '应付',
  '返费',
  '流量',
  '套餐',
  '通信',
  '中国移动',
  '中国联通',
  '中国电信',
  '短信发送',
  '发送10086',
  '发送10010',
  '发送10001',
  '本机账单',
];

const BLOCKED_SERVICE_CODES = new Set([
  '10086',
  '10010',
  '10000',
  '10001',
  '12306',
  '95533',
  '95588',
  '95555',
]);

/** 柜格/门店段式取件码，如 1-5-0366、5-1-1-6154、1 - 5 - 0366 */
export const SEGMENTED_CODE_SOURCE = String.raw`[A-Za-z0-9]{1,4}(?:\s*[-－–—−﹣]\s*[A-Za-z0-9]{1,4}){1,4}`;
export const SIMPLE_CODE_SOURCE = String.raw`[A-Za-z0-9\-－–—−﹣]{4,16}`;

const CODE_TOKEN_SOURCE = String.raw`(?:${SEGMENTED_CODE_SOURCE}|${SIMPLE_CODE_SOURCE})`;
const MULTI_CODE_LIST_SOURCE = String.raw`${CODE_TOKEN_SOURCE}(?:\s*[,，、/或和]\s*${CODE_TOKEN_SOURCE})*`;

const EXPLICIT_PICKUP_HINT =
  /(?:取件码|取货码|提货码|可凭|凭)[：:\s]*[A-Za-z0-9\-－–—−﹣\s]{3,24}/i;

const STORE_PICKUP_HINT = /可凭[\s\S]{0,24}(?:到店|到柜|提取|取件|取货)/i;

/** 优先（强标签）：可凭 / 取件码 / 取货码 / 提货码 / 凭 */
const PRIORITY_LIST_PATTERNS: RegExp[] = [
  new RegExp(String.raw`可凭\s*(${MULTI_CODE_LIST_SOURCE})`, 'gi'),
  new RegExp(String.raw`(?:取件码|取货码|提货码)[：:\s]*(${MULTI_CODE_LIST_SOURCE})`, 'gi'),
  new RegExp(
    String.raw`凭[：:\s]*(${MULTI_CODE_LIST_SOURCE})(?:[：:\s]*(?:取件|取货|提货|到店|到柜|提取))?`,
    'gi'
  ),
];

/** 次级（弱标签）：不允许无连字符纯 4-6 位数字，防止把「快递0366」尾号误认为取件码 */
const SECONDARY_LIST_PATTERNS: RegExp[] = [
  new RegExp(String.raw`(?:取件|取货|提货)[：:\s]*(${MULTI_CODE_LIST_SOURCE})`, 'gi'),
  new RegExp(String.raw`码[：:\s]*(${MULTI_CODE_LIST_SOURCE})`, 'gi'),
];

const normalizeText = (text: string): string =>
  text.replace(/[\s\u3000]+/g, '').toLowerCase();

const containsAny = (text: string, keywords: string[]): boolean =>
  keywords.some((keyword) => text.includes(keyword.toLowerCase()));

export const normalizePickupCode = (code: string): string =>
  code.replace(/\s*[-－–—−﹣]\s*/g, '-').replace(/\s+/g, '').trim().toUpperCase();

export const isValidPickupCode = (
  code: string,
  options?: { allowShortDigits?: boolean }
): boolean => {
  const normalized = normalizePickupCode(code);
  if (!/^[A-Z0-9-]{4,16}$/.test(normalized)) {
    return false;
  }

  // 不能以连字符开头或结尾，也不能出现连续连字符
  if (/^-|-$|--/.test(normalized)) {
    return false;
  }

  if (BLOCKED_SERVICE_CODES.has(normalized)) {
    return false;
  }

  // 无连字符的超长纯数字串更像运单号或手机号
  if (/^\d{10,}$/.test(normalized)) {
    return false;
  }

  // 无连字符的 4-6 位纯数字：仅在明确强标签（如「取件码：839201」）时放行
  if (/^\d{4,6}$/.test(normalized) && !normalized.includes('-')) {
    return Boolean(options?.allowShortDigits);
  }

  return true;
};

const hasExplicitPickupSignal = (text: string): boolean => {
  if (EXPLICIT_PICKUP_HINT.test(text) || STORE_PICKUP_HINT.test(text)) {
    return true;
  }
  const normalized = normalizeText(text);
  return containsAny(normalized, PICKUP_POSITIVE_KEYWORDS);
};

export const isLikelyPickupMessage = (text: string): boolean => {
  if (!text || !text.trim()) {
    return false;
  }

  const normalized = normalizeText(text);
  const hasPickupSignal = hasExplicitPickupSignal(text);

  if (!hasPickupSignal) {
    return false;
  }

  if (containsAny(normalized, NON_DELIVERY_KEYWORDS) && !EXPLICIT_PICKUP_HINT.test(text)) {
    return false;
  }

  const hasStrongPickupLabel =
    /取件码|取货码|提货码|可凭/.test(text) || STORE_PICKUP_HINT.test(text);
  if (containsAny(normalized, IN_TRANSIT_KEYWORDS) && !hasStrongPickupLabel) {
    return false;
  }

  return true;
};

interface CodeCandidate {
  code: string;
  explicit: boolean;
}

const splitCodeList = (rawList: string): string[] => {
  const tokenRegex = new RegExp(CODE_TOKEN_SOURCE, 'g');
  const tokens: string[] = [];
  let match: RegExpExecArray | null = tokenRegex.exec(rawList);
  while (match) {
    if (match[0]) {
      tokens.push(match[0]);
    }
    match = tokenRegex.exec(rawList);
  }
  return tokens;
};

const collectCandidatesFromPatterns = (
  text: string,
  patterns: RegExp[],
  explicit: boolean
): CodeCandidate[] => {
  const results: CodeCandidate[] = [];
  for (const pattern of patterns) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null = pattern.exec(text);
    while (match) {
      const rawList = match[1];
      if (rawList) {
        for (const token of splitCodeList(rawList)) {
          const normalized = normalizePickupCode(token);
          if (isValidPickupCode(normalized, { allowShortDigits: explicit })) {
            results.push({ code: normalized, explicit });
          }
        }
      }
      match = pattern.exec(text);
    }
  }
  return results;
};

const dedupeCodeStrings = (codes: string[]): string[] => {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const code of codes) {
    if (!seen.has(code)) {
      seen.add(code);
      unique.push(code);
    }
  }
  // 若已存在段式码（如 1-5-0366），过滤掉同时被误抓出来的其纯后缀段（如 0366）
  const segmentedCodes = unique.filter((code) => code.includes('-'));
  if (segmentedCodes.length === 0) {
    return unique;
  }
  return unique.filter((code) => {
    if (code.includes('-')) return true;
    return !segmentedCodes.some((segmented) => segmented.endsWith(`-${code}`));
  });
};

export const extractPickupCodesFromAnyText = (text: string): string[] => {
  const priorityCandidates = collectCandidatesFromPatterns(text, PRIORITY_LIST_PATTERNS, true);
  if (priorityCandidates.length > 0) {
    return dedupeCodeStrings(priorityCandidates.map((item) => item.code));
  }

  const secondaryCandidates = collectCandidatesFromPatterns(text, SECONDARY_LIST_PATTERNS, false);
  return dedupeCodeStrings(secondaryCandidates.map((item) => item.code));
};

export const extractPickupCode = (text: string): string | null => {
  if (!isLikelyPickupMessage(text)) {
    return null;
  }

  const codes = extractPickupCodesFromAnyText(text);
  if (codes.length === 0) {
    return null;
  }

  const segmented = codes.find((code) => code.includes('-'));
  return segmented ?? codes[0];
};

export const extractLocationFromText = (text: string): string | undefined => {
  const storePattern =
    /到店\s*([^，。；,;\n]{2,48}?)(?:提取|取件|取货|自提)/;
  const storeMatch = storePattern.exec(text);
  if (storeMatch?.[1]) {
    return storeMatch[1].trim();
  }

  const arrivedPattern =
    /(?:已到|已存入|已放入|已投入|已投递至|已送达|已到达|已存放在|已放置于)\s*([^，。；,;\n]{2,48}?)(?:[，,。；;]|$|，可凭|可凭)/;
  const arrivedMatch = arrivedPattern.exec(text);
  if (arrivedMatch?.[1]) {
    const locationText = arrivedMatch[1].trim();
    if (locationText.length >= 2) {
      return locationText;
    }
  }

  const storedPattern =
    /(?:已存入|已放入|已投入|已投递至|已送达|已到达|已到|已存放在|已放置于)\s*([^，。；,;\n]{2,40}(?:驿站|快递柜|代收点|服务站|自提柜|门店|站点|取件点|店))/;
  const storedMatch = storedPattern.exec(text);
  if (storedMatch?.[1]) {
    return storedMatch[1].trim();
  }

  const directionalPattern =
    /(?:到|至|在|前往)\s*([^，。；,;\n到至在]{2,40}(?:驿站|快递柜|代收点|服务站|自提柜|门店|站点|取件点|店))/;
  const directionalMatch = directionalPattern.exec(text);
  if (directionalMatch?.[1]) {
    return directionalMatch[1].trim();
  }

  const locationPattern =
    /([^，。；,;\n]{2,40}(?:驿站|快递柜|代收点|服务站|自提柜|门店|站点|取件点))/;
  const locationMatch = locationPattern.exec(text);
  if (locationMatch?.[1]) {
    return locationMatch[1].trim();
  }

  return undefined;
};

export const extractAddressFromText = (text: string): string | undefined => {
  const patterns = [
    /(?:地址|取件地址|地点)[：:\s]*([^，。；;\n]{4,80})/i,
    /位于([^，。；;\n]{4,80})/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) return match[1].trim();
  }
  return undefined;
};

export const dedupeInfos = (infos: ExtractedInfo[]): ExtractedInfo[] => {
  const seen = new Set<string>();
  const result: ExtractedInfo[] = [];

  for (const info of infos) {
    const key = normalizePickupCode(info.pickupCode || '');
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push({ ...info, pickupCode: key });
  }

  return result;
};

export const extractInfosHeuristically = (
  text: string,
  opts?: {
    strictMessageCheck?: boolean;
    sourceText?: string;
    fallbackPickupCode?: string | null;
  }
): ExtractedInfo[] => {
  const strictMessageCheck = opts?.strictMessageCheck ?? false;
  const sourceText = opts?.sourceText || text;

  if (strictMessageCheck && !isLikelyPickupMessage(sourceText)) {
    throw new Error('该短信不是快递取件通知');
  }

  const fallbackCode = opts?.fallbackPickupCode
    ? normalizePickupCode(opts.fallbackPickupCode)
    : null;

  const rawCodes = [
    ...(fallbackCode && isValidPickupCode(fallbackCode, { allowShortDigits: true })
      ? [fallbackCode]
      : []),
    ...extractPickupCodesFromAnyText(text),
    ...extractPickupCodesFromAnyText(sourceText),
  ];

  const uniqueCodes = dedupeCodeStrings(rawCodes);

  if (uniqueCodes.length === 0) {
    throw new Error('识别失败：未提取到取件码');
  }

  const location =
    extractLocationFromText(text) || extractLocationFromText(sourceText) || '未知';
  const address = extractAddressFromText(text) || extractAddressFromText(sourceText);

  return uniqueCodes.map((pickupCode) => ({
    pickupCode,
    location,
    ...(address ? { address } : {}),
  }));
};
