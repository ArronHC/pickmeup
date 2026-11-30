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

/** 包裹取件码的常见引号/书名号/方括号（如丰巢『39315913』、菜鸟「1-5-0366」、【839201】） */
export const CODE_QUOTE_OPEN_SOURCE = String.raw`[『「【\["'“‘(（《]`;
export const CODE_QUOTE_CLOSE_SOURCE = String.raw`[』」】\]"'”’)）》]`;
export const CODE_LABEL_SEP_SOURCE = String.raw`[：:\s『「【\["'“‘(（《]*`;

const CODE_TOKEN_SOURCE = String.raw`(?:${SEGMENTED_CODE_SOURCE}|${SIMPLE_CODE_SOURCE})`;
const QUOTED_CODE_TOKEN_SOURCE = String.raw`(?:${CODE_QUOTE_OPEN_SOURCE}\s*)?${CODE_TOKEN_SOURCE}(?:\s*${CODE_QUOTE_CLOSE_SOURCE})?`;
const MULTI_CODE_LIST_SOURCE = String.raw`${QUOTED_CODE_TOKEN_SOURCE}(?:\s*[,，、/或和]\s*${QUOTED_CODE_TOKEN_SOURCE})*`;

const EXPLICIT_PICKUP_HINT = new RegExp(
  String.raw`(?:取件码|取货码|提货码|可凭|凭)${CODE_LABEL_SEP_SOURCE}[A-Za-z0-9\-－–—−﹣\s]{3,24}`,
  'i'
);

const STORE_PICKUP_HINT = /可凭[\s\S]{0,24}(?:到店|到柜|提取|取件|取货)/i;

/** 优先（强标签）：可凭 / 取件码 / 取货码 / 提货码 / 凭 */
const PRIORITY_LIST_PATTERNS: RegExp[] = [
  new RegExp(String.raw`(?:取件码|取货码|提货码)${CODE_LABEL_SEP_SOURCE}(${MULTI_CODE_LIST_SOURCE})`, 'gi'),
  new RegExp(String.raw`可凭${CODE_LABEL_SEP_SOURCE}(${MULTI_CODE_LIST_SOURCE})`, 'gi'),
  new RegExp(
    String.raw`凭${CODE_LABEL_SEP_SOURCE}(${MULTI_CODE_LIST_SOURCE})(?:[：:\s』」】\]"'”’)）》]*(?:取件|取货|提货|到店|到柜|提取|领取))?`,
    'gi'
  ),
];

/** 次级（弱标签）：不允许无连字符纯 4-6 位数字，防止把「快递0366」尾号误认为取件码 */
const SECONDARY_LIST_PATTERNS: RegExp[] = [
  new RegExp(String.raw`(?:取件|取货|提货)${CODE_LABEL_SEP_SOURCE}(${MULTI_CODE_LIST_SOURCE})`, 'gi'),
  new RegExp(String.raw`码${CODE_LABEL_SEP_SOURCE}(${MULTI_CODE_LIST_SOURCE})`, 'gi'),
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

const LOCATION_FACILITY_SUFFIX = String.raw`(?:驿站|快递柜|自提柜|丰巢柜|智能柜|快件柜|格口柜|菜鸟柜|蜜蜂箱|速递易|巢能柜|美能柜|代收点|服务站|服务点|代办点|自提点|取件点|取货点|网点|门店|站点|便利店|超市|物业|门卫室|传达室|收发室|柜|店)`;

const LOCATION_STRICT_FACILITY_SUFFIX = String.raw`(?:驿站|快递柜|自提柜|丰巢柜|智能柜|快件柜|格口柜|菜鸟柜|蜜蜂箱|速递易|巢能柜|代收点|服务站|服务点|自提点|取件点|取货点|门店|站点)`;

const cleanExtractedLocationCandidate = (raw: string): string =>
  raw
    .replace(/^(?:【[^】]{1,12}】|\[[^\]]{1,12}\])\s*/, '')
    .replace(/^(?:请)?(?:到|至|在|前往|去)\s*/, '')
    .trim();

export const extractLocationFromText = (text: string): string | undefined => {
  // 1) 「到店 <地点> 提取/取件/取货/自提」
  const storePattern = /到店\s*([^，。；,;\n]{2,48}?)(?:提取|取件|取货|自提)/;
  const storeMatch = storePattern.exec(text);
  if (storeMatch?.[1]) {
    const loc = cleanExtractedLocationCandidate(storeMatch[1]);
    if (loc.length >= 2) return loc;
  }

  // 2) 「请到/到/至 <地点> 凭/可凭 <取件码>」（覆盖无“驿站/店/柜”后缀的地点，如「请到化大美食广场中通凭10-1-1061领取」）
  const goToBeforeCodePattern =
    /(?:请)?(?:到|至|前往|去)\s*([^，。；,;\n凭]{2,40}?)\s*(?:可凭|凭码|凭)/;
  const goToBeforeCodeMatch = goToBeforeCodePattern.exec(text);
  if (goToBeforeCodeMatch?.[1]) {
    const loc = cleanExtractedLocationCandidate(goToBeforeCodeMatch[1]);
    if (loc.length >= 2 && !/^(?:店|柜|点|站)$/.test(loc) && !/(?:取件码|取货码|提货码)/.test(loc)) {
      return loc;
    }
  }

  // 3) 「至/到 <地点> (及时/尽快/免费)? 取...包裹 / 取出 / 领取 / 提取 / 自提」（覆盖丰巢「至奥林匹克小区大门口丰智巢能柜取EMS的包裹」「至旭辉御府6号楼旁丰巢柜取韵达快递包裹」）
  const goToBeforePickupPattern =
    /(?:请)?(?:至|到|前往|去)\s*([^，。；,;\n取领提]{2,44}?)(?:及时|尽快|免费|自助)?(?:取(?:[^\n，。；,;]{0,12}?(?:包裹|快递|快件|件|货)|件|货|出)|领取|提取|自提)/;
  const goToBeforePickupMatch = goToBeforePickupPattern.exec(text);
  if (goToBeforePickupMatch?.[1]) {
    const loc = cleanExtractedLocationCandidate(goToBeforePickupMatch[1]);
    if (loc.length >= 2 && !/^(?:店|柜|点|站)$/.test(loc) && !/(?:取件码|取货码|提货码)/.test(loc)) {
      return loc;
    }
  }

  // 4) 「已到/已存入/已放入... <地点>」
  const arrivedPattern =
    /(?:已到|已存入|已放入|已投入|已投递至|已送达|已到达|已存放在|已放置于)\s*([^，。；,;\n]{2,48}?)(?:[，,。；;]|$|，可凭|可凭)/;
  const arrivedMatch = arrivedPattern.exec(text);
  if (arrivedMatch?.[1]) {
    const locationText = cleanExtractedLocationCandidate(arrivedMatch[1]);
    if (locationText.length >= 2) {
      return locationText;
    }
  }

  // 5) 动词 + 设施后缀
  const storedPattern = new RegExp(
    String.raw`(?:已存入|已放入|已投入|已投递至|已送达|已到达|已到|已存放在|已放置于)\s*([^，。；,;\n]{2,40}${LOCATION_FACILITY_SUFFIX})`
  );
  const storedMatch = storedPattern.exec(text);
  if (storedMatch?.[1]) {
    const loc = cleanExtractedLocationCandidate(storedMatch[1]);
    if (loc.length >= 2) return loc;
  }

  const directionalPattern = new RegExp(
    String.raw`(?:到|至|在|前往)\s*([^，。；,;\n到至在]{2,40}${LOCATION_FACILITY_SUFFIX})`
  );
  const directionalMatch = directionalPattern.exec(text);
  if (directionalMatch?.[1]) {
    const loc = cleanExtractedLocationCandidate(directionalMatch[1]);
    if (loc.length >= 2) return loc;
  }

  // 6) 纯设施名称后缀兜底
  const locationPattern = new RegExp(
    String.raw`([^，。；,;\n]{2,40}${LOCATION_STRICT_FACILITY_SUFFIX})`
  );
  const locationMatch = locationPattern.exec(text);
  if (locationMatch?.[1]) {
    const loc = cleanExtractedLocationCandidate(locationMatch[1]);
    if (loc.length >= 2) return loc;
  }

  return undefined;
};

const ADDRESS_CONTINUATION_HINT_REGEX =
  /(?:省|市|区|县|乡|镇|街道|街|道|路|巷|弄|号|村|城|苑|园|小区|广场|大厦|中心|公寓|栋|幢|座|单元|室|楼|层|旁|侧|门|口)/;
const ADDRESS_NON_CONTINUATION_REGEX =
  /^(?:[\u4e00-\u9fffA-Za-z]{2,10}[：:]|取消|修改|确认|查看|申请|联系|客服|物流|复制|导航|短信|今天|昨天|前天|上午|下午|中午|晚上|半夜|凌晨|取件码|取货码|提货码|商家|温馨提示)/;

const cleanAddressPrefix = (raw: string): string => {
  const trimmed = raw.trim().replace(/[。；;]+$/, '').trim();
  // 若地址前带有「姓名 11位手机号 详细地址」（兼容有无空格，如「王伟15936255818河南省郑州市...」），提取纯地址
  const contactStripped = trimmed.match(/^[\u4e00-\u9fff·]{2,5}\s*1[3-9]\d{9}\s*(.{6,})$/);
  if (contactStripped?.[1]) {
    return contactStripped[1].trim();
  }
  return trimmed;
};

export const extractAddressFromText = (text: string): string | undefined => {
  const lines = text.split('\n').map((l) => l.trim());
  const labelPatterns = [
    /(?:我的)?(?:取件地址|寄件地址|收件地址|上门地址|驿站地址|详细地址|地址|地点)[：:\s]*([^，。；;\n]{4,90})/i,
    /位于([^，。；;\n]{4,90})/i,
  ];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line) continue;
    for (const pattern of labelPatterns) {
      const match = line.match(pattern);
      if (!match?.[1]) continue;

      let combined = match[1].trim();
      // 合并被软折行截断的地址续行（最多向后拼接 2 行，如「河南省郑\n州市中原区...」）
      if (!/[。！？；;]$/.test(line)) {
        for (let step = 1; step <= 2 && i + step < lines.length; step += 1) {
          const nextLine = lines[i + step].replace(/^[|｜]\s*/, '').trim();
          if (
            !nextLine ||
            nextLine.length < 2 ||
            nextLine.length > 48 ||
            ADDRESS_NON_CONTINUATION_REGEX.test(nextLine)
          ) {
            break;
          }
          if (!ADDRESS_CONTINUATION_HINT_REGEX.test(nextLine)) {
            break;
          }
          combined += nextLine;
          if (/[。！？；;]$/.test(nextLine)) {
            break;
          }
        }
      }

      const cleaned = cleanAddressPrefix(combined);
      if (cleaned.length >= 4) {
        return cleaned;
      }
    }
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
