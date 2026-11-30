import { PluginListenerHandle, registerPlugin } from '@capacitor/core';
import { ExtractedInfo } from '../types';
import { extractInfosFromTextSync } from './extractionService';
import { detectCourierName, isStationBrandName } from './courierIcons';
import {
  extractAddressFromText,
  extractLocationFromText,
  extractPickupCodesFromAnyText,
  isValidPickupCode,
  normalizePickupCode,
  SEGMENTED_CODE_SOURCE,
} from './pickupTextRules';
import {
  clusterLinesIntoVisualCards,
  pickBestScoredSlot,
  ScoredSlot,
} from './ocrLayoutEngine';

export interface OcrImageItem {
  id: string;
  uri: string;
  tempUri?: string;
  name: string;
  dateAdded: number;
  thumbnail: string;
  isTempFile?: boolean;
  isShared?: boolean;
}

export interface OcrLine {
  text: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  height: number;
  confidence?: number;
}

export interface OcrRecognizeResult {
  text: string;
  blockCount: number;
  imageWidth?: number;
  imageHeight?: number;
  lines?: OcrLine[];
}

export interface OcrPickedImagesResult {
  cancelled: boolean;
  images: OcrImageItem[];
}

export interface OcrPreviewResult {
  dataUrl: string;
}

export interface SharedBatchPayload {
  batchId: string;
  kind: 'images' | 'text';
  text?: string;
  images: OcrImageItem[];
}

export interface OcrReaderPlugin {
  pickImages(options?: {
    maxItems?: number;
    useDocumentPicker?: boolean;
  }): Promise<OcrPickedImagesResult>;
  recognizeImage(options: { uri: string }): Promise<OcrRecognizeResult>;
  getImagePreview(options: { uri: string }): Promise<OcrPreviewResult>;
  consumePendingShares(): Promise<{ batches: SharedBatchPayload[] }>;
  cleanupTempFiles(options: { uris: string[] }): Promise<{ cleaned: number }>;
  addListener(
    eventName: 'shareReceived',
    listenerFunc: (event: SharedBatchPayload) => void
  ): Promise<PluginListenerHandle>;
}

const OcrReader = registerPlugin<OcrReaderPlugin>('OcrReader');

export { OcrReader };

const FULLWIDTH_OFFSET = 0xfee0;

/**
 * 常用繁体中文 → 简体中文对照表（按空白分隔严格两字成对，杜绝奇偶错位导致乱码），
 * 解决 ML Kit 中文模型在系统细体/蓝链下划线字体上输出繁体字导致展示杂乱或规则漏匹配的问题。
 */
const TRADITIONAL_TO_SIMPLIFIED_TOKENS = [
  '憑凭 驛驿 遞递 區区 發发 學学 連连 達达 韻韵 豐丰 鳥鸟 櫃柜 碼码 號号 門门 東东 開开 營营 點点 樓楼',
  '棟栋 層层 實实 詳详 導导 複复 無无 運运 諮咨 詢询 謝谢 聯联 繫系 簽签 訂订 單单 確确 認认 費费 處处',
  '個个 為为 請请 給给 這这 裡里 來来 後后 時时 間间 電电 話话 網网 車车 買买 賣卖 書书 紙纸 機机 衛卫',
  '體体 頭头 麵面 飯饭 藥药 醫医 館馆 廳厅 橋桥 鎮镇 縣县 長长 陽阳 龍龙 鳳凤 紅红 藍蓝 綠绿 黃黄 銀银',
  '鐵铁 銅铜 鋼钢 寶宝 貝贝 愛爱 樂乐 歡欢 進进 關关 閉闭 結结 總总 計计 餘余 額额 賬账 戶户 條条 雙双',
  '對对 錯错 難难 舊旧 遠远 讓让 說说 問问 題题 線线 邊边 側侧 內内 鄰邻 郵邮 順顺 圓圆 極极 貓猫 寵宠',
  '禮礼 樹树 標标 準准 級级 簡简 產产 貨货 裝装 組组 萬万 廣广 場场 園园 國国 華华 業业 務务 優优 團团',
  '購购 價价 錢钱 幣币 減减 滿满 贈赠 換换 退退 僅仅 還还 須须 應应 該该 會会 將将 從从 經经 過过 現现',
  '當当 與与 並并 於于 轉转 傳传 備备 註注 編编 輯辑 刪删 選选 擇择 掃扫 識识 別别 圖图 樣样 檔档 夾夹',
  '設设 統统 歷历 錄录 檢检 測测 誤误 靜静 離离 隱隐 權权 許许 擊击 頁页 視视 鍵键 盤盘 觸触 滑滑 動动',
  '顯显 擴扩 縮缩 細细 規规 則则 範范 圍围 莊庄 鄉乡 際际 灣湾 島岛 嶺岭 崗岗 壩坝 護护 賓宾 廈厦 寫写',
  '創创 軟软 數数 腦脑 攝摄 麥麦 殼壳 貼贴 墊垫 廚厨 潔洁 妝妆 膚肤 飾饰 襪袜 褲裤 壺壶 鍋锅 鉤钩 鎖锁',
  '鑰钥 燈灯 籠笼 魚鱼 龜龟 糧粮 窩窝 牽牵 繩绳 齡龄 嬰婴 騎骑 釣钓 遊游 藝艺 畫画 筆笔 冊册 膠胶 帶带',
  '釘钉 針针 鍊链 溫温 馨馨',
].join(' ');

const TRADITIONAL_TO_SIMPLIFIED_MAP: Map<string, string> = (() => {
  const map = new Map<string, string>();
  for (const token of TRADITIONAL_TO_SIMPLIFIED_TOKENS.split(/\s+/)) {
    const chars = Array.from(token);
    if (chars.length === 2 && chars[0] !== chars[1]) {
      map.set(chars[0], chars[1]);
    }
  }
  return map;
})();

export const convertTraditionalToSimplified = (text: string): string => {
  if (!text) return '';
  let changed = false;
  const out: string[] = [];
  for (const ch of text) {
    const mapped = TRADITIONAL_TO_SIMPLIFIED_MAP.get(ch);
    if (mapped) {
      out.push(mapped);
      changed = true;
    } else {
      out.push(ch);
    }
  }
  return changed ? out.join('') : text;
};

/** 典型截图状态栏与按钮噪声行（整行匹配时直接剔除，防止污染地点或触发误判） */
const UI_NOISE_LINE_PATTERNS: RegExp[] = [
  /^(?:\d{1,2}:\d{2}\s*)?(?:5G|4G|3G|Wi-?Fi|WLAN|VoLTE|HD|\d{1,3}%|\s|[·•|])+$/i,
  /^(?:中国移动|中国联通|中国电信)(?:\s+(?:5G|4G|\d{1,3}%|HD|VoLTE))*$/i,
  /^(?:复制|复制取件码|一键复制|复制单号|查看物流|查看详情|详情|导航|导航去取件|去取件|联系驿站|联系快递员|找人代取|代取|身份码|扫码取件|返回|全部|待取件|已签收|展开|收起|更多|删除|确认收货)[>›»\s]*$/,
];

/** 截图快递/取件场景上下文信号（用于判断独立大字号/段式码是否处于快递截图中） */
const SCREENSHOT_PARCEL_CONTEXT_KEYWORDS = [
  '取件码',
  '取货码',
  '提货码',
  '凭码',
  '待取件',
  '可凭',
  '已到站',
  '已入柜',
  '已存入',
  '已送达',
  '菜鸟',
  '丰巢',
  '驿站',
  '快递柜',
  '自提柜',
  '代收点',
  '兔喜',
  '妈妈驿站',
  '驿小哥',
  '快递',
  '包裹',
  '顺丰',
  '中通',
  '圆通',
  '韵达',
  '申通',
  '极兔',
  '京东',
  '邮政',
  '德邦',
  '百世',
  '跨越',
  '到店',
  '自提',
];

const STATION_HEADER_PATTERN =
  /(?:拼多多驿站|多多驿站|菜鸟驿站|丰巢快递柜|丰巢柜|丰巢|智能柜|快件柜|巢能柜|美能柜|兔喜生活|兔喜|妈妈驿站|驿小哥|京东快递柜|速递易|快递柜|驿站|代收点|服务站|自提柜|自提点|取件点)/;

/** 电商店铺名后缀（不能被误当作取件驿站/门店） */
const ECOMMERCE_SHOP_PATTERN =
  /(?:旗舰店|专卖店|专营店|精选店|官方店|回头客好店|五星好店|好店|宠物用品|温控暖通馆)/;

/** 精准匹配站点名称短语（不吞噬前后整行噪音、冒号前缀或后续正文） */
const STATION_PHRASE_REGEX =
  /([^\s，。；,;、|｜>›»【】\[\]:：]{0,22}(?:拼多多驿站|多多驿站|菜鸟驿站|丰巢快递柜|丰巢柜|智能柜|快件柜|巢能柜|美能柜|兔喜生活(?:驿站)?|妈妈驿站|驿小哥|京东快递柜|速递易|快递柜|驿站|服务站|代收点|自提柜|自提点|取件点)(?:[（(][^）)\n]{1,20}[）)])?)/;

const DOORSTEP_PICKUP_CONTEXT_REGEX = /(?:上门取件|快递员上门|预约上门|寄件地址|退货详情)/;

const BARE_GENERIC_STATION_NAMES = new Set([
  '驿站',
  '代收点',
  '服务站',
  '快递柜',
  '自提柜',
  '自提点',
  '取件点',
  '门店',
  '站点',
]);

/** 建筑/楼栋/门牌地址行（如 B2栋109号、3号楼102室、东门2号门旁） */
const BUILDING_ADDRESS_LINE_REGEX =
  /^(?:[A-Za-z0-9一二三四五六七八九十东南北西]{1,6}(?:栋|幢|号楼|号院|区|座|单元|期|门)[^\n]{1,24}(?:号|室|铺|旁|口|楼|层|柜))$/;

/** 无「地址：」标签的行政区划/街道详细地址行（如 淘宝物流页驿站下方「天津市静海县杨城庄天津中医药大学新校区」） */
const REGION_ADDRESS_LINE_REGEX =
  /^(?:[\u4e00-\u9fff]{2,5}(?:省|市|自治区))?[\u4e00-\u9fff]{2,6}(?:市|区|县|旗|镇|乡|街道)[^\n，。；,;]{2,42}$/;

const NON_ADDRESS_LINE_NOISE_REGEX =
  /(?:取件码|取货码|提货码|复制|打电话|查看|物流|订单|旗舰店|专卖店|退货|实付|待取件|待收货|号码保护|虚拟号|距收货地|告诉我|告诉TA)/;

/** 显式物品/商品标签（顺丰/菜鸟/快递详情等） */
const EXPLICIT_ITEM_NOTE_REGEX =
  /(?:商品名称|商品信息|物品名称|托寄物|内件名称|内件|品名|快件内容|物品)[：:\s]+([^\n]{2,40})/;

/** 电商订单截图上下文信号（仅当卡片具备订单特征时才启发式提取商品标题作为备注，避免短信误提） */
const ECOMMERCE_ORDER_CONTEXT_REGEX =
  /(?:待收货|实付|申请退款|确认收货|查看物流|查看全部订单|旗舰店|专卖店|专营店|精选店|回头客好店|五星好店|天猫|7天无理由|退货包运费|退货宝|大促价保|免运费|[¥￥]\s*\d)/;

/** 订单卡片中的非商品标题行（店铺名、促销标签、按钮、订单统计、物流行等） */
const NON_ITEM_TITLE_LINE_REGEX =
  /(?:我的订单|改版前|改版后|全部\s*\d|待付款|拼团中|打包中|待收货|已签收\s*\d|待取件|派件中\s*\d|运输中|旗舰店|专卖店|专营店|精选店|回头客好店|五星好店|官方店|天猫|7天无理由|不支持7天|退货包运费|退货宝|大促价保|运费险|极速退款|先用后付|百亿补贴|官方立减|免运费|实付|合计|申请退款|查看物流|查看更多物流|确认收货|查看订单|查看全部订单|再来一单|延长收货|取件码|取货码|提货码|拼多多驿站|菜鸟驿站|丰巢|快递柜|服务站|极兔|韵达|中通|圆通|申通|顺丰|京东|邮政|德邦|运单号|单号|已按预计|送达|导航去取件|导航$|距收货地|号码保护|虚拟号|告诉TA|送至|客服|打电话|^[>›»]+$)/;

const ORDER_FOOTER_BOUNDARY_REGEX =
  /(?:实付|合计|7天无理由|不支持7天|退货包运费|退货宝|大促价保|申请退款|查看物流|查看全部订单|确认收货|免运费)/;

const SHOP_HEADER_LINE_REGEX =
  /(?:旗舰店|专卖店|专营店|精选店|回头客好店|五星好店|官方店|待收货|暖通馆|专营|官方旗舰|天猫)/;

const SKU_SPEC_START_REGEX = /^(?:【|\[|规格|颜色|尺码|尺寸|套餐|款式|型号)/;

/**
 * 修正取件码内部常见的 OCR 字符混淆：
 * - 在含数字的多字符段中将 O/o 纠正为 0，将 I/l/| 纠正为 1；
 * - 保留合法货架单字母前缀（如 A-12-088、B1-2045 中的 A/B）。
 */
export const fixOcrCodeArtifacts = (rawCode: string): string => {
  let cleaned = rawCode
    .replace(/[０-９Ａ-Ｚａ-ｚ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - FULLWIDTH_OFFSET))
    .replace(/[－–—−﹣]/g, '-')
    .replace(/\s+/g, '')
    .trim();

  if (!cleaned) return '';

  if (cleaned.includes('-')) {
    const parts = cleaned.split('-');
    const fixedParts = parts.map((part, idx) => {
      if (!part) return part;
      // 保留首段单个货架字母（如 A-12-088），仅把竖线 | 修为 1
      if (idx === 0 && /^[A-Za-z]$/.test(part)) {
        return part.toUpperCase();
      }
      if (idx === 0 && /^[A-Za-z][0-9OolI|]+$/.test(part)) {
        const prefix = part[0].toUpperCase();
        const rest = part.slice(1).replace(/[Oo]/g, '0').replace(/[Il|]/g, '1');
        return `${prefix}${rest}`;
      }
      // 含数字或纯混淆字符段：修正 O->0, I/l/|->1
      if (/\d/.test(part) || /^[OolI|]+$/.test(part)) {
        return part.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1');
      }
      return part.toUpperCase();
    });
    cleaned = fixedParts.join('-');
  } else {
    // 无连字符码：若一半以上字符为数字，修正其中的 O/o/I/l/|
    const digitCount = (cleaned.match(/\d/g) || []).length;
    if (digitCount >= Math.ceil(cleaned.length * 0.5)) {
      cleaned = cleaned.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1');
    }
  }

  return normalizePickupCode(cleaned);
};

/**
 * 拦截截图里容易伪装成段式/纯数字取件码的非取件数字：
 * 日期、营业时间、客服/座机/手机号、快递运单号、纯字母词等。
 */
export const isNonPickupCodeCandidate = (code: string, lineText = ''): boolean => {
  const normalized = normalizePickupCode(code);
  if (!normalized || !/\d/.test(normalized)) {
    return true;
  }

  // 年-月-日 日期，如 2026-11-30、2025-5-1
  if (/^(?:19|20)\d{2}-\d{1,2}-\d{1,2}$/.test(normalized)) {
    return true;
  }

  // 月-日 日期，如 11-30、05-01
  if (/^(?:0?[1-9]|1[0-2])-(?:0?[1-9]|[12]\d|3[01])$/.test(normalized)) {
    return true;
  }

  // 400/800 客服热线、座机、手机号分段、国际区号+手机号前缀（如 86-186****9280）
  if (/^(?:400|800)-\d{3,4}-\d{3,4}$/.test(normalized)) {
    return true;
  }
  if (/^0\d{2,3}-\d{7,8}$/.test(normalized)) {
    return true;
  }
  if (/^1[3-9]\d-\d{4}-\d{4}$/.test(normalized)) {
    return true;
  }
  if (/^(?:86|0086)-1[3-9]\d(?:\d{0,8})?$/.test(normalized)) {
    return true;
  }

  // 快递运单号（9位及以上纯数字或常见快递单号前缀）
  if (/^\d{9,}$/.test(normalized)) {
    return true;
  }
  if (/^(?:SF|YT|ZT|ST|YD|JT|JD|EMS|DPK|KK|KY)\d{7,}$/i.test(normalized)) {
    return true;
  }

  const escapedCode = normalized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // 粘连时间戳（如「待取件10-2610:14」中的 10-2610 紧贴 :14）或日期+时间拼接
  if (lineText && new RegExp(`${escapedCode}\\s*[:：]\\s*\\d{2}`).test(lineText)) {
    return true;
  }

  // 打码脱敏手机号/虚拟号片段（如「86-186****9280」「138-1234****」紧贴星号或隐私保护文案）
  if (
    lineText &&
    (new RegExp(`${escapedCode}\\s*\\*{2,}`).test(lineText) ||
      new RegExp(`\\*{2,}\\s*${escapedCode}`).test(lineText))
  ) {
    return true;
  }

  // 营业时间段附近（如 08:00-22:00）
  if (lineText && /\d{1,2}:\d{2}\s*[-－–—]\s*\d{1,2}:\d{2}/.test(lineText)) {
    const timeStripped = lineText.replace(/\d{1,2}:\d{2}\s*[-－–—]\s*\d{1,2}:\d{2}/g, '');
    if (!timeStripped.includes(code) && !timeStripped.includes(normalized)) {
      return true;
    }
  }

  // 明确标注为运单号/单号/订单号/手机号/电话/客服紧邻的数字
  if (
    lineText &&
    new RegExp(`(?:运单号|快递单号|单号|订单号|电话|客服|热线|手机)[：:\\s]*${escapedCode}`, 'i').test(
      lineText
    )
  ) {
    return true;
  }

  return false;
};

/**
 * 规范化本地 AI OCR 输出文本：
 * 1. 移除零宽字符并统一换行符与全角字符；
 * 2. 修复 OCR 常见错别字（取件玛/取件碼、汉字「一」代连字符、点号分隔段式码、空格拆分段式码）；
 * 3. 修复断行取件码与双向「标签-取件码」跨行排版（标签在上或取件码在上）；
 * 4. 清理状态栏与按钮等纯 UI 噪声行。
 */
export const normalizeOcrText = (rawText: string): string => {
  if (!rawText) {
    return '';
  }

  let normalized = convertTraditionalToSimplified(rawText)
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[０-９Ａ-Ｚａ-ｚ：（）]/g, (ch) =>
      String.fromCharCode(ch.charCodeAt(0) - FULLWIDTH_OFFSET)
    )
    .replace(/[－–—−﹣]/g, '-');

  // 去除同一行内相邻中文汉字之间被 OCR 误插入的多余水平空格（保留换行符）
  normalized = normalized.replace(/([\u4e00-\u9fff])[ \t]+(?=[\u4e00-\u9fff])/g, '$1');

  // 修复常见中文关键字与快递品牌 OCR 错字（如「取件牛码」->「取件码」、「靖凭/靖到」->「请凭/请到」、「免喜/极免」->「兔喜/极兔」、「包裏」->「包裹」、「堤取」->「提取」）
  normalized = normalized
    .replace(/(取件|取货|提货)(?:密|号|牛|亻|石)?[码碼玛吗马]/g, '$1码')
    .replace(/凭[码碼玛吗马]/g, '凭码')
    .replace(/靖(?=凭|到|至|在|及时|尽快|注意|保持|联系|前往|出示|领取|取件|提取|耐心|等待)/g, '请')
    .replace(/包裏/g, '包裹')
    .replace(/免喜/g, '兔喜')
    .replace(/堤取/g, '提取')
    .replace(/堤示/g, '提示')
    .replace(/详惰/g, '详情')
    .replace(/退[軟软]/g, '退款')
    .replace(/极免(?=(?:速递|快递|包裹|[\s:：]*JT\d))/gi, '极兔')
    .replace(/(?:快递|包裹)的达/g, (m) => m.replace('的达', '韵达'))
    .replace(/的达(?=快递|速递)/g, '韵达')
    .replace(/申[逼迪適](?=快递|速递|包裹)/g, '申通')
    .replace(/中[逼迪適](?=快递|速递|包裹)/g, '中通')
    .replace(/圆[逼迪適](?=快递|速递|包裹|服务站)/g, '圆通')
    .replace(/丰巣/g, '丰巢')
    .replace(/开发区[较棱枝]区/g, '开发区校区');

  // 修复短信气泡/长句跨行截断的「到XX\n服务站/驿站/快递柜」（如「到圆通\n服务站领取」）
  normalized = normalized.replace(
    /((?:到|至|在|前往|已到|已存入)[\u4e00-\u9fffA-Za-z0-9()（）]{1,16})\n+((?:[\u4e00-\u9fff]{0,4})(?:服务站|驿站|快递柜|代收点|自提柜|自提点|取件点|门店))/g,
    '$1$2'
  );

  // 修复 OCR 把取件码里的连字符误识成汉字「一」（至少一侧为数字，避免误伤中文正文）
  for (let pass = 0; pass < 3; pass += 1) {
    normalized = normalized
      .replace(/([A-Za-z0-9])\s*一\s*(\d)/g, '$1-$2')
      .replace(/(\d)\s*一\s*([A-Za-z0-9])/g, '$1-$2');
  }

  // 修复 3 段式取件码中被误识为点号/下划线的分隔符，如 1·5·0366 -> 1-5-0366
  normalized = normalized.replace(
    /(?<![A-Za-z0-9])([A-Za-z0-9]{1,3})\s*[·•_]\s*(\d{1,3})\s*[·•_]\s*(\d{3,5})(?![A-Za-z0-9])/g,
    '$1-$2-$3'
  );

  // 修复行尾连字符断行或行首连字符断行
  normalized = normalized
    .replace(/([A-Za-z0-9])\s*-\s*\n+\s*([A-Za-z0-9])/g, '$1-$2')
    .replace(/([A-Za-z0-9])\s*\n+\s*-\s*([A-Za-z0-9])/g, '$1-$2');

  // 修复强标签后或整行独立空格分隔的 3 段式取件码，如「取件码：1 5 0366」或整行「1 5 0366」
  normalized = normalized
    .replace(
      /(取件码|取货码|提货码|可凭)[：:\s]+([A-Za-z]?\d{1,2})\s+(\d{1,3})\s+(\d{3,5})(?![A-Za-z0-9])/g,
      '$1：$2-$3-$4'
    )
    .replace(
      /^([A-Za-z]?\d{1,2})\s+(\d{1,3})\s+(\d{3,5})$/gm,
      (full, p1: string, p2: string, p3: string) => {
        if (/^(?:19|20)\d{2}$/.test(p1)) return full;
        return `${p1}-${p2}-${p3}`;
      }
    );

  // 逐行清理空白、行首边框伪竖线与状态栏/按钮噪声
  const cleanedLines = normalized
    .split('\n')
    .map((line) => line.trim().replace(/^[|｜]\s*(?=[\u4e00-\u9fffA-Za-z0-9【\[『「])/, ''))
    .filter((line) => line.length > 0 && !UI_NOISE_LINE_PATTERNS.some((p) => p.test(line)));

  // 合并以「【签名】」开头的短信气泡内部被软折行的续行（如「【驿小哥】...可凭\nK-3-2479到店SF自营...开\n发区店提取。」）
  const unwrappedLines: string[] = [];
  const smsBoundaryLineRegex =
    /^(?:【|\[|\d{1,2}月\d{1,2}日|(?:今天|昨天|前天|上午|下午|中午|晚上|半夜|凌晨|傍晚|清晨|早上|星期[一二三四五六日天])(?:\s*\d{1,2}:\d{2}|星期[一二三四五六日天])?|\d{1,2}:\d{2}|短信\/彩信|短信$|\+?\d{2,4}\s+\d{3,4})/;
  let inSmsBubble = false;

  for (const line of cleanedLines) {
    if (/^【[^】]{1,12}】/.test(line)) {
      unwrappedLines.push(line);
      inSmsBubble = !/[。！？~～]$/.test(line);
      continue;
    }

    if (inSmsBubble && !smsBoundaryLineRegex.test(line) && unwrappedLines.length > 0) {
      const prev = unwrappedLines[unwrappedLines.length - 1];
      const needSpace = /[A-Za-z0-9]$/.test(prev) && /^[A-Za-z0-9]/.test(line);
      unwrappedLines[unwrappedLines.length - 1] = needSpace ? `${prev} ${line}` : `${prev}${line}`;
      if (/[。！？~～]$/.test(line) || /谢谢$/.test(line)) {
        inSmsBubble = false;
      }
      continue;
    }

    inSmsBubble = false;
    unwrappedLines.push(line);
  }

  normalized = unwrappedLines.join('\n');

  // 合并「取件码\n1-5-0366」或「取件码\n『99361386』」（标签在上，兼容引号/括号包裹）
  normalized = normalized.replace(
    /(取件码|取货码|提货码|可凭|凭)[：:\s]*\n+\s*[『「【\["'“‘(（《]?\s*([A-Za-z0-9OolI|-]{4,16})\s*[』」】\]"'”’)）》]?/g,
    (_, label: string, code: string) => `${label}：${fixOcrCodeArtifacts(code)}`
  );

  // 合并「1-5-0366\n取件码」（取件码在上、标签在下，菜鸟/丰巢/支付宝卡片高频排版）
  normalized = normalized.replace(
    /(^|\n)[『「【\["'“‘(（《]?\s*([A-Za-z0-9OolI|]{1,4}(?:-[A-Za-z0-9OolI|]{1,4}){1,4}|[0-9OolI|]{4,8})\s*[』」】\]"'”’)）》]?\s*\n+\s*(?:取件码|取货码|提货码|凭码取件|凭码)(?=\s*(?:\n|$))/g,
    (full, prefix: string, rawCode: string) => {
      const fixed = fixOcrCodeArtifacts(rawCode);
      if (!fixed || isNonPickupCodeCandidate(fixed)) {
        return full;
      }
      return `${prefix}取件码：${fixed}`;
    }
  );

  // 修复日期与时间粘连（如「待取件10-2610:14」->「待取件 10-26 10:14」），防止 10-2610 被误判为取件码
  normalized = normalized.replace(
    /(?<!\d)((?:0?[1-9]|1[0-2])-(?:0?[1-9]|[12]\d|3[01]))((?:[01]\d|2[0-3]):[0-5]\d)/g,
    '$1 $2'
  );

  // 修复左框轻微蹭入大字取件码首字符导致的重复前缀（如「取件码3 347-3-1315」->「取件码：347-3-1315」）
  normalized = normalized.replace(
    /(取件码|取货码|提货码)[：:\s]*([A-Za-z0-9])\s+(\2[A-Za-z0-9OolI|-]{3,15})/g,
    '$1：$3'
  );

  // 修复强标签后同行取件码（兼容引号/括号包裹，如「取件码『39315913』」->「取件码：39315913」）里的 O/l/| 混淆
  normalized = normalized.replace(
    /(取件码|取货码|提货码|可凭)[：:\s]*[『「【\["'“‘(（《]?\s*([A-Za-z0-9OolI|-]{4,16})\s*[』」】\]"'”’)）》]?/g,
    (_, label: string, code: string) => {
      const fixed = fixOcrCodeArtifacts(code);
      return fixed ? `${label}：${fixed}` : `${label}：${code}`;
    }
  );

  return normalized.trim();
};

export interface OcrExtractedCandidate {
  info: ExtractedInfo;
  confidence: 'high' | 'medium' | 'low';
  snippet: string;
}

export interface OcrExtractionOutput {
  normalizedText: string;
  infos: ExtractedInfo[];
  candidates: OcrExtractedCandidate[];
}

const hasParcelContext = (text: string): boolean => {
  const compact = text.replace(/\s+/g, '');
  return SCREENSHOT_PARCEL_CONTEXT_KEYWORDS.some((kw) => compact.includes(kw));
};

const cleanScreenshotLocation = (raw: string): string => {
  return raw
    .replace(/^(?:【[^】]{1,12}】|\[[^\]]{1,12}\])\s*/, '')
    .replace(/^(?:已放入|已存入|已到达|已到|已送达|送至|到|至|在|前往|去|取件地点[：:\s]*|取件地址[：:\s]*|驿站[：:\s]*)/, '')
    .replace(/^[^A-Za-z0-9\u4e00-\u9fff]+/, '')
    .replace(/\s*(?:导航去取件|导航|联系驿站|查看详情|详情|去取件|[>›»\.…]+)\s*$/g, '')
    .replace(/\s*(?:导航去取件|导航|联系驿站|查看详情|详情|去取件)\s*$/, '')
    .trim();
};

const isCleanStationName = (candidate: string): boolean => {
  if (!candidate || candidate.length < 2 || candidate.length > 36) return false;
  if (BARE_GENERIC_STATION_NAMES.has(candidate)) return false;
  if (ECOMMERCE_SHOP_PATTERN.test(candidate)) return false;
  // 排除被误抓进来的短信正文片段、标签或截断前缀（如「新待取件取件码：5-3-3016 韵达快递:【代收点」）
  if (
    /(?:取件码|取货码|提货码|待取件|领取|提取|尾号|包裹|问题联系|查看订单|已按预计|申请退款|快件已|快递[：:]|速递[：:]|[【】\[\]])/.test(
      candidate
    )
  ) {
    return false;
  }
  return true;
};

const extractStationPhraseFromLine = (line: string): string | undefined => {
  // 先剥离行首【短信签名】（如【驿小哥】、【丰巢】），避免把短信签名本身误当作具体取件地点
  const withoutSig = line.replace(/^(?:【[^】]{1,12}】|\[[^\]]{1,12}\])\s*/, '').trim();
  if (!withoutSig || !STATION_HEADER_PATTERN.test(withoutSig)) return undefined;
  const match = STATION_PHRASE_REGEX.exec(withoutSig);
  if (match?.[1]) {
    const cleaned = cleanScreenshotLocation(match[1]);
    if (isCleanStationName(cleaned)) {
      return cleaned;
    }
  }
  return undefined;
};

const extractScreenshotLocation = (text: string): string | undefined => {
  const fromRules = extractLocationFromText(text);
  if (fromRules && fromRules !== '未知') {
    const cleanedRuleLoc = cleanScreenshotLocation(fromRules);
    if (isCleanStationName(cleanedRuleLoc)) {
      return cleanedRuleLoc;
    }
    const phraseInside = extractStationPhraseFromLine(cleanedRuleLoc);
    if (phraseInside) {
      return phraseInside;
    }
  }

  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines) {
    const phrase = extractStationPhraseFromLine(line);
    if (phrase) {
      return phrase;
    }
  }

  return undefined;
};

const extractScreenshotAddress = (text: string): string | undefined => {
  const fromRules = extractAddressFromText(text);
  if (fromRules) return fromRules;

  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  for (let i = 0; i < lines.length; i += 1) {
    if (BUILDING_ADDRESS_LINE_REGEX.test(lines[i])) {
      return lines[i];
    }
  }

  // 匹配无「地址：」标签的独立行政区划详细地址行（如淘宝物流页驿站名下方的「天津市静海县杨城庄...」）
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (
      line.length >= 8 &&
      line.length <= 48 &&
      !NON_ADDRESS_LINE_NOISE_REGEX.test(line) &&
      !STATION_HEADER_PATTERN.test(line) &&
      REGION_ADDRESS_LINE_REGEX.test(line)
    ) {
      return line;
    }
  }

  return undefined;
};

const cleanItemNoteLine = (line: string): string => {
  return line
    .replace(/[¥￥]\s*\d+(?:\.\d+)?/g, ' ')
    .replace(/(?:^|\s)[×xX]\s*\d+(?:\s|$)/g, ' ')
    .replace(/\b\d+\s*件\b/g, ' ')
    // 清除行尾因浅灰「¥」被漏识而残留的裸价格小数（如「加厚大空间 16.5」或「除毛神28.9」）
    .replace(/\s*\d{1,5}\.\d{1,2}\s*$/, '')
    .replace(/^[^A-Za-z0-9\u4e00-\u9fff]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
};

const formatItemNote = (raw: string): string | undefined => {
  const cleaned = raw
    .replace(/[，,、；;]+$/, '')
    .replace(/\.{2,}$/, '…')
    .trim();
  const cjkCount = (cleaned.match(/[\u4e00-\u9fff]/g) || []).length;
  if (cleaned.length < 3 || cjkCount < 2) {
    return undefined;
  }
  const MAX_NOTE_LEN = 32;
  if (cleaned.length <= MAX_NOTE_LEN) {
    return cleaned;
  }
  return `${cleaned.slice(0, MAX_NOTE_LEN - 1).replace(/[，,、\s…]+$/, '')}…`;
};

const scanOrderItemTitleFromLines = (segmentLines: string[]): string | undefined => {
  if (segmentLines.length === 0) return undefined;
  const segmentText = segmentLines.join('\n');
  if (!ECOMMERCE_ORDER_CONTEXT_REGEX.test(segmentText)) {
    return undefined;
  }

  // 定位最近一个店铺标题行（商品标题通常紧随其后）
  let scanFrom = 0;
  for (let i = segmentLines.length - 1; i >= 0; i -= 1) {
    if (SHOP_HEADER_LINE_REGEX.test(segmentLines[i])) {
      scanFrom = i + 1;
      break;
    }
  }

  const titleParts: string[] = [];
  for (let i = scanFrom; i < segmentLines.length; i += 1) {
    const rawLine = segmentLines[i];
    if (ORDER_FOOTER_BOUNDARY_REGEX.test(rawLine)) {
      if (titleParts.length > 0) break;
      continue;
    }
    if (
      NON_ITEM_TITLE_LINE_REGEX.test(rawLine) ||
      BUILDING_ADDRESS_LINE_REGEX.test(rawLine) ||
      REGION_ADDRESS_LINE_REGEX.test(rawLine)
    ) {
      if (titleParts.length > 0) break;
      continue;
    }

    const cleaned = cleanItemNoteLine(rawLine);
    const cjkCount = (cleaned.match(/[\u4e00-\u9fff]/g) || []).length;
    if (cjkCount < 4) {
      if (titleParts.length > 0) break;
      continue;
    }

    if (titleParts.length === 0) {
      titleParts.push(cleaned);
      // 若第一行已经以省略号结尾，视为完整标题
      if (/[…\.]{1,3}$/.test(cleaned)) {
        break;
      }
      continue;
    }

    // 拼接折行的第 2 行商品标题（避开第 3 行 SKU 规格描述）
    if (
      titleParts.length === 1 &&
      titleParts[0].length >= 10 &&
      !SKU_SPEC_START_REGEX.test(cleaned) &&
      !/(?:升级款|旗舰款|标准款|基础款|均码|颜色分类|【|\[)/.test(cleaned)
    ) {
      titleParts.push(cleaned);
    }
    break;
  }

  if (titleParts.length === 0) {
    return undefined;
  }

  return formatItemNote(titleParts.join(''));
};

/**
 * 从截图局部上下文提取物品/商品备注：
 * 1. 优先匹配显式标签（物品/商品名称/托寄物/内件/品名）；
 * 2. 若上下文具备电商订单特征（如拼多多/淘宝/京东待收货或物流详情页），优先扫描取件码上方订单卡片，
 *    若未命中再扫描下方订单卡片（覆盖淘宝/天猫物流详情页「上物流取件码、下商品信息」排版）；
 * 3. 普通取件短信无商品信息时返回 undefined，绝不胡乱填充备注。
 */
export const extractScreenshotItemNote = (
  lines: string[],
  searchStart: number,
  anchorIndex: number,
  searchEnd: number
): string | undefined => {
  const safeStart = Math.max(0, searchStart);
  const safeEnd = Math.min(lines.length - 1, searchEnd);
  const localWindow = lines.slice(safeStart, safeEnd + 1);
  const windowText = localWindow.join('\n');

  // 1) 显式物品/托寄物标签
  const explicitMatch = EXPLICIT_ITEM_NOTE_REGEX.exec(windowText);
  if (explicitMatch?.[1]) {
    const candidate = cleanItemNoteLine(explicitMatch[1]);
    if (!NON_ITEM_TITLE_LINE_REGEX.test(candidate)) {
      return formatItemNote(candidate);
    }
  }

  // 2) 优先扫描取件码上方订单卡片（拼多多/淘宝待收货列表）
  const preLines = lines.slice(safeStart, Math.max(safeStart, anchorIndex));
  const noteAbove = scanOrderItemTitleFromLines(preLines);
  if (noteAbove) {
    return noteAbove;
  }

  // 3) 回退扫描取件码下方订单卡片（淘宝/天猫物流详情页：上方物流取件码、下方商品卡片）
  const postLines = lines.slice(Math.min(lines.length, anchorIndex + 1), safeEnd + 1);
  return scanOrderItemTitleFromLines(postLines);
};

interface LineAnchor {
  lineIndex: number;
  codes: Array<{
    code: string;
    source: 'explicit' | 'segmented' | 'prominent';
  }>;
}

const STANDALONE_SEGMENTED_REGEX = new RegExp(
  String.raw`(?<![A-Za-z0-9])(${SEGMENTED_CODE_SOURCE})(?![A-Za-z0-9])`,
  'g'
);

const isValidStandaloneSegmented = (code: string, lineText: string): boolean => {
  const fixed = fixOcrCodeArtifacts(code);
  if (!fixed.includes('-')) return false;
  if (!isValidPickupCode(fixed, { allowShortDigits: false })) return false;
  if (isNonPickupCodeCandidate(fixed, lineText)) return false;

  const segments = fixed.split('-');
  // 3段及以上（如 1-5-0366、5-1-1-6154、A-12-088）高置信为货架取件码
  if (segments.length >= 3) {
    return true;
  }
  // 2段式（如 A1-2045、12-3048）：避免 MM-DD 日期，要求第二段至少 3 位数字或首段含字母且总长 >= 5
  if (segments.length === 2) {
    const [first, second] = segments;
    if (/^\d{3,5}$/.test(second) && first.length >= 1 && first.length <= 4) {
      return true;
    }
    if (/^[A-Z]\d{0,2}$/.test(first) && /^\d{2,5}$/.test(second) && fixed.length >= 5) {
      return true;
    }
  }
  return false;
};

const computeMedianLineHeight = (lines?: OcrLine[]): number => {
  if (!lines || lines.length === 0) return 0;
  const heights = lines
    .map((l) => l.height)
    .filter((h) => Number.isFinite(h) && h > 0)
    .sort((a, b) => a - b);
  if (heights.length === 0) return 0;
  return heights[Math.floor(heights.length / 2)];
};

const buildProminentTextSet = (lines?: OcrLine[]): Set<string> => {
  const set = new Set<string>();
  const median = computeMedianLineHeight(lines);
  if (!lines || median <= 0) return set;
  for (const line of lines) {
    if (line.height >= median * 1.42) {
      const normalizedLine = normalizeOcrText(line.text);
      if (normalizedLine) {
        set.add(normalizedLine);
      }
      const rawTrimmed = line.text.trim();
      if (rawTrimmed) {
        set.add(rawTrimmed);
      }
    }
  }
  return set;
};

const findLineAnchors = (
  lines: string[],
  prominentSet: Set<string>,
  allowUnlabelled: boolean
): LineAnchor[] => {
  const anchors: LineAnchor[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const found: LineAnchor['codes'] = [];
    const seenInLine = new Set<string>();

    const addCandidate = (code: string, source: 'explicit' | 'segmented' | 'prominent') => {
      if (!code || seenInLine.has(code)) return;
      seenInLine.add(code);
      found.push({ code, source });
    };

    // 1) 强标签取件码（取件码/取货码/提货码/可凭/凭）
    const explicitCodes = extractPickupCodesFromAnyText(line);
    for (const raw of explicitCodes) {
      const fixed = fixOcrCodeArtifacts(raw);
      if (fixed && !isNonPickupCodeCandidate(fixed, line)) {
        addCandidate(fixed, 'explicit');
      }
    }

    // 2) 独立段式取件码（如 菜鸟/驿站卡片里的 3-2-1045、A-12-088）
    if (allowUnlabelled) {
      STANDALONE_SEGMENTED_REGEX.lastIndex = 0;
      let segMatch = STANDALONE_SEGMENTED_REGEX.exec(line);
      while (segMatch) {
        const candidate = segMatch[1];
        if (candidate && isValidStandaloneSegmented(candidate, line)) {
          addCandidate(fixOcrCodeArtifacts(candidate), 'segmented');
        }
        segMatch = STANDALONE_SEGMENTED_REGEX.exec(line);
      }
    }

    // 3) 大字号突出显示的 4-8 位纯数字/字母数字取件码（如丰巢/菜鸟大号 839201）
    if (allowUnlabelled && found.length === 0 && prominentSet.has(line)) {
      const compact = fixOcrCodeArtifacts(line);
      if (
        /^(?:\d{4,8}|[A-Z]\d{3,7})$/.test(compact) &&
        isValidPickupCode(compact, { allowShortDigits: true }) &&
        !isNonPickupCodeCandidate(compact, line)
      ) {
        addCandidate(compact, 'prominent');
      }
    }

    if (found.length > 0) {
      anchors.push({ lineIndex: i, codes: found });
    }
  }

  return anchors;
};

/**
 * 将包含多个取件码卡片的整屏截图按锚点行切分为局部卡片上下文，
 * 让每个包裹精准匹配自己的快递品牌、取件驿站和详细地址。
 */
const extractCardCandidatesFromLines = (
  lines: string[],
  anchors: LineAnchor[],
  fullText: string
): OcrExtractedCandidate[] => {
  const globalLocation = extractScreenshotLocation(fullText);
  const globalCourier = detectCourierName(fullText, undefined, globalLocation);
  const globalAddress = extractScreenshotAddress(fullText);

  const candidates: OcrExtractedCandidate[] = [];
  const candidateByCode = new Map<string, OcrExtractedCandidate>();
  let lastStationHeader: string | undefined;
  let lastStationAddress: string | undefined;

  // 预扫描每一行是否是驿站/快递柜分组标题及其紧随的楼栋地址行
  const stationByLine = new Map<number, string>();
  const addressByStationLine = new Map<number, string>();
  for (let i = 0; i < lines.length; i += 1) {
    const phrase = extractStationPhraseFromLine(lines[i]);
    if (phrase) {
      stationByLine.set(i, phrase);
      if (i + 1 < lines.length && BUILDING_ADDRESS_LINE_REGEX.test(lines[i + 1])) {
        addressByStationLine.set(i, lines[i + 1]);
      }
    }
  }

  for (let aIdx = 0; aIdx < anchors.length; aIdx += 1) {
    const anchor = anchors[aIdx];
    const prevAnchorLine = aIdx > 0 ? anchors[aIdx - 1].lineIndex : -1;
    const nextAnchorLine = aIdx < anchors.length - 1 ? anchors[aIdx + 1].lineIndex : lines.length;
    const anchorLineText = lines[anchor.lineIndex] || '';

    // 若当前锚点行本身是一条完整短信气泡（以【签名】开头），直接交给统一高精度短信规则引擎解析
    if (/^【[^】]{1,12}】/.test(anchorLineText)) {
      try {
        const smsInfos = extractInfosFromTextSync(anchorLineText);
        for (const smsInfo of smsInfos) {
          const normalizedCode = normalizePickupCode(smsInfo.pickupCode);
          if (!normalizedCode) continue;
          const existing = candidateByCode.get(normalizedCode);
          if (existing) continue;
          const created: OcrExtractedCandidate = {
            info: {
              ...smsInfo,
              pickupCode: normalizedCode,
              location: smsInfo.location ? cleanScreenshotLocation(smsInfo.location) : '未知',
            },
            confidence: smsInfo.location && smsInfo.location !== '未知' ? 'high' : 'medium',
            snippet: anchorLineText,
          };
          candidateByCode.set(normalizedCode, created);
          candidates.push(created);
        }
        continue;
      } catch {
        // 若短信规则未命中，继续走下方通用卡片窗口逻辑
      }
    }

    // 扫描上一锚点到当前锚点之间是否出现新的驿站标题行（不限于 3 行，支持拼多多/菜鸟顶部驿站分组下挂多张卡片）
    for (let j = prevAnchorLine + 1; j < anchor.lineIndex; j += 1) {
      if (stationByLine.has(j)) {
        lastStationHeader = stationByLine.get(j);
        lastStationAddress = addressByStationLine.get(j);
      }
    }

    // 卡片起始行：不超过上一锚点与当前锚点的中点，避免把上一张卡片紧随其后的快递信息吞进下一张卡片
    const midFromPrev =
      prevAnchorLine >= 0 ? Math.floor((prevAnchorLine + anchor.lineIndex) / 2) + 1 : 0;
    let startLine = Math.max(midFromPrev, anchor.lineIndex - 3);
    for (let j = anchor.lineIndex - 1; j > prevAnchorLine; j -= 1) {
      if (stationByLine.has(j)) {
        startLine = j;
        break;
      }
    }
    const midToNext =
      nextAnchorLine < lines.length
        ? Math.floor((anchor.lineIndex + nextAnchorLine) / 2)
        : lines.length - 1;
    let endLine = Math.min(midToNext, anchor.lineIndex + 3);
    if (aIdx < anchors.length - 1) {
      for (let j = anchor.lineIndex + 1; j <= endLine; j += 1) {
        if (stationByLine.has(j)) {
          endLine = j - 1;
          break;
        }
      }
    }
    const localLines = lines.slice(startLine, endLine + 1);
    const snippet = localLines.join('\n');

    const localAddress =
      extractScreenshotAddress(snippet) || lastStationAddress || globalAddress;
    const rawLocalLocation =
      extractScreenshotLocation(snippet) || lastStationHeader || globalLocation;
    const localLocation =
      rawLocalLocation ||
      (DOORSTEP_PICKUP_CONTEXT_REGEX.test(snippet) || DOORSTEP_PICKUP_CONTEXT_REGEX.test(fullText)
        ? '上门取件'
        : localAddress || '未知');

    // 物品备注扫描范围：向上追溯至上一锚点后（最多 10 行），覆盖拼多多/淘宝卡片顶部的商品标题
    let noteScanStart = Math.max(prevAnchorLine + 1, anchor.lineIndex - 10);
    for (let j = anchor.lineIndex - 1; j >= noteScanStart; j -= 1) {
      if (stationByLine.has(j)) {
        noteScanStart = j + 1;
        break;
      }
    }
    const localNote = extractScreenshotItemNote(lines, noteScanStart, anchor.lineIndex, endLine);

    // 快递品牌按邻近优先级检测：先排除 SF自营 兜底抢占，优先识别全卡明确承运商，再按同行 -> 下方行 -> 上方行回退
    const belowText = lines.slice(anchor.lineIndex + 1, endLine + 1).join('\n');
    const aboveText = lines.slice(startLine, anchor.lineIndex).join('\n');
    const stripSfFallback = (s: string) => s.replace(/sf\s*自营/gi, '');
    let courier = detectCourierName(stripSfFallback(anchorLineText));
    if (courier === '未知' && belowText) {
      courier = detectCourierName(stripSfFallback(belowText));
    }
    if (courier === '未知' && aboveText) {
      courier = detectCourierName(stripSfFallback(aboveText));
    }
    if (courier === '未知') {
      courier = detectCourierName(snippet, undefined, localLocation);
    }
    if (courier === '未知' && anchors.length === 1) {
      courier = globalCourier;
    }

    for (const item of anchor.codes) {
      const normalizedCode = normalizePickupCode(item.code);
      if (!normalizedCode) continue;

      const hasRichContext = localLocation !== '未知' || courier !== '未知';
      const confidence: 'high' | 'medium' | 'low' =
        item.source === 'explicit'
          ? hasRichContext
            ? 'high'
            : 'medium'
          : item.source === 'segmented' && hasRichContext
            ? 'high'
            : 'medium';

      const existing = candidateByCode.get(normalizedCode);
      if (existing) {
        // 同一取件码在截图多处出现（如左右对比图），用更完整的地点/地址/快递信息回填
        if (
          (existing.info.location === '未知' || !existing.info.location) &&
          localLocation !== '未知'
        ) {
          existing.info.location = localLocation;
        }
        if (!existing.info.address && localAddress) {
          existing.info.address = localAddress;
        }
        if (!existing.info.note && localNote) {
          existing.info.note = localNote;
        }
        if (
          (!existing.info.courier || existing.info.courier === '未知') &&
          courier !== '未知'
        ) {
          existing.info.courier = courier;
        }
        if (existing.confidence !== 'high' && confidence === 'high') {
          existing.confidence = 'high';
        }
        continue;
      }

      const created: OcrExtractedCandidate = {
        info: {
          pickupCode: normalizedCode,
          location: localLocation,
          courier,
          ...(localAddress ? { address: localAddress } : {}),
          ...(localNote ? { note: localNote } : {}),
        },
        confidence,
        snippet,
      };
      candidateByCode.set(normalizedCode, created);
      candidates.push(created);
    }
  }

  if (candidates.length === 1 && !candidates[0].info.note) {
    const codeStr = candidates[0].info.pickupCode;
    const anchorLineIdx = Math.max(
      0,
      lines.findIndex((l) => l.includes(codeStr))
    );
    const globalNote = extractScreenshotItemNote(lines, 0, anchorLineIdx, lines.length - 1);
    if (globalNote) {
      candidates[0].info.note = globalNote;
    }
  }

  return candidates;
};

/**
 * 使用二维空间卡片聚类 + 槽位打分提取候选包裹（当 OCR 引擎返回带坐标的 OcrLine[] 时优先启用）：
 * - 每个视觉卡片 / 短信气泡独立打分抽取取件码、地点、地址、快递品牌与商品备注；
 * - 同一栏上方的驿站分组头（如「拼多多驿站 + B2栋109号」）自动向下继承给同栏取件卡片；
 * - 不同卡片之间的多包裹按取件码去重并择优回填更完整的地点/地址/备注（兼容左右对比拼图）。
 */
const extractCandidatesFromSpatialLayout = (
  ocrLines: OcrLine[],
  fullNormalizedText: string
): OcrExtractedCandidate[] => {
  const clusters = clusterLinesIntoVisualCards(ocrLines, (raw) =>
    normalizeOcrText(raw).replace(/\n+/g, ' ').trim()
  );
  if (clusters.length === 0) {
    return [];
  }

  const prominentSet = buildProminentTextSet(ocrLines);
  const parcelContext = hasParcelContext(fullNormalizedText);
  const globalLocation = extractScreenshotLocation(fullNormalizedText);
  const globalAddress = extractScreenshotAddress(fullNormalizedText);
  const globalCourier = detectCourierName(fullNormalizedText, undefined, globalLocation);

  const candidates: OcrExtractedCandidate[] = [];
  const candidateByCode = new Map<string, OcrExtractedCandidate>();

  const columnStationHeader = new Map<number, string>();
  const columnStationAddress = new Map<number, string>();

  for (const cluster of clusters) {
    const clusterNormalized = normalizeOcrText(cluster.text);
    if (!clusterNormalized) continue;

    // 1) 记录同栏驿站分组头与紧邻楼栋地址（例如拼多多/菜鸟顶部驿站卡片）
    const clusterLines = clusterNormalized.split('\n').filter(Boolean);
    for (let i = 0; i < clusterLines.length; i += 1) {
      const phrase = extractStationPhraseFromLine(clusterLines[i]);
      if (phrase) {
        columnStationHeader.set(cluster.columnIndex, phrase);
        if (i + 1 < clusterLines.length && BUILDING_ADDRESS_LINE_REGEX.test(clusterLines[i + 1])) {
          columnStationAddress.set(cluster.columnIndex, clusterLines[i + 1]);
        }
      }
    }

    // 2) 完整短信气泡直接走统一短信高精度解析，再结合槽位打分补齐地点/地址
    if (cluster.isSmsBubble) {
      try {
        const smsInfos = extractInfosFromTextSync(clusterNormalized);
        const smsFallbackLoc = extractScreenshotLocation(clusterNormalized);
        const smsFallbackAddr = extractScreenshotAddress(clusterNormalized);
        for (const smsInfo of smsInfos) {
          const normalizedCode = normalizePickupCode(smsInfo.pickupCode);
          if (!normalizedCode) continue;
          const locSlot = pickBestScoredSlot<string>([
            smsInfo.location &&
            smsInfo.location !== '未知' &&
            isCleanStationName(cleanScreenshotLocation(smsInfo.location))
              ? { value: cleanScreenshotLocation(smsInfo.location), score: 95, source: 'sms-rule' }
              : null,
            smsFallbackLoc ? { value: smsFallbackLoc, score: 85, source: 'sms-fallback' } : null,
            smsFallbackAddr ? { value: smsFallbackAddr, score: 50, source: 'sms-address' } : null,
          ]);
          const resolvedLocation = locSlot?.value || '未知';
          const resolvedAddress = smsInfo.address || smsFallbackAddr;
          const existing = candidateByCode.get(normalizedCode);
          if (existing) {
            if (existing.info.location === '未知' && resolvedLocation !== '未知') {
              existing.info.location = resolvedLocation;
            }
            if (!existing.info.address && resolvedAddress) {
              existing.info.address = resolvedAddress;
            }
            continue;
          }
          const created: OcrExtractedCandidate = {
            info: {
              ...smsInfo,
              pickupCode: normalizedCode,
              location: resolvedLocation,
              ...(resolvedAddress ? { address: resolvedAddress } : {}),
            },
            confidence: resolvedLocation !== '未知' ? 'high' : 'medium',
            snippet: clusterNormalized,
          };
          candidateByCode.set(normalizedCode, created);
          candidates.push(created);
        }
        continue;
      } catch {
        // 未命中短信模板时继续走通用卡片槽位打分
      }
    }

    // 3) 卡片内锚点提取（若单张大卡片内含多个取件码锚点，如拼多多改版后整张驿站大卡，则委托局部行窗口拆分）
    const anchors = findLineAnchors(clusterLines, prominentSet, parcelContext);
    if (anchors.length === 0) continue;

    if (anchors.length > 1) {
      const inheritedStation = columnStationHeader.get(cluster.columnIndex);
      const inheritedAddr = columnStationAddress.get(cluster.columnIndex);
      const prefixedLines = [
        ...(inheritedStation ? [inheritedStation] : []),
        ...(inheritedAddr ? [inheritedAddr] : []),
        ...clusterLines,
      ];
      const prefixedText = prefixedLines.join('\n');
      const prefixedAnchors = findLineAnchors(prefixedLines, prominentSet, parcelContext);
      const subCandidates = extractCardCandidatesFromLines(
        prefixedLines,
        prefixedAnchors,
        prefixedText
      );
      for (const sub of subCandidates) {
        const code = normalizePickupCode(sub.info.pickupCode);
        if (!code) continue;
        const existing = candidateByCode.get(code);
        if (existing) {
          if (existing.info.location === '未知' && sub.info.location !== '未知') {
            existing.info.location = sub.info.location;
          }
          if (!existing.info.address && sub.info.address) existing.info.address = sub.info.address;
          if (!existing.info.note && sub.info.note) existing.info.note = sub.info.note;
          if ((!existing.info.courier || existing.info.courier === '未知') && sub.info.courier && sub.info.courier !== '未知') {
            existing.info.courier = sub.info.courier;
          }
          continue;
        }
        candidateByCode.set(code, sub);
        candidates.push(sub);
      }
      continue;
    }

    // 4) 单锚点视觉卡片：对地点、地址、快递、备注执行特征打分选优
    const anchor = anchors[0];
    const anchorLineText = clusterLines[anchor.lineIndex] || '';
    const cardLoc = extractScreenshotLocation(clusterNormalized);
    const inheritedLoc = columnStationHeader.get(cluster.columnIndex);
    const cardAddr = extractScreenshotAddress(clusterNormalized);
    const inheritedAddr = columnStationAddress.get(cluster.columnIndex);

    const addressSlot = pickBestScoredSlot<string>([
      cardAddr ? { value: cardAddr, score: 90, source: 'card-address' } : null,
      inheritedAddr ? { value: inheritedAddr, score: 75, source: 'column-address' } : null,
      globalAddress ? { value: globalAddress, score: 50, source: 'global-address' } : null,
    ]);
    const resolvedAddress = addressSlot?.value;

    const locationSlot = pickBestScoredSlot<string>([
      cardLoc ? { value: cardLoc, score: 95, source: 'card-location' } : null,
      inheritedLoc ? { value: inheritedLoc, score: 80, source: 'column-station' } : null,
      DOORSTEP_PICKUP_CONTEXT_REGEX.test(clusterNormalized) ||
      DOORSTEP_PICKUP_CONTEXT_REGEX.test(fullNormalizedText)
        ? { value: '上门取件', score: 65, source: 'doorstep-context' }
        : null,
      globalLocation ? { value: globalLocation, score: 60, source: 'global-location' } : null,
      resolvedAddress ? { value: resolvedAddress, score: 45, source: 'address-fallback' } : null,
    ]);
    const resolvedLocation = locationSlot?.value || '未知';

    const stripSfFallback = (s: string) => s.replace(/sf\s*自营/gi, '');
    const anchorCourier = detectCourierName(stripSfFallback(anchorLineText));
    const cardCourier = detectCourierName(stripSfFallback(clusterNormalized), undefined, resolvedLocation);
    // 具体承运商（圆通/中通/顺丰等）严格优先于代收平台（菜鸟/丰巢/兔喜等），
    // 防止物流详情页里「圆通速递」在上方栏、「菜鸟驿站」在取件码卡片内导致圆通被菜鸟覆盖
    const scoreCourier = (name: string, baseCarrierScore: number, baseStationScore: number): ScoredSlot<string> | null => {
      if (!name || name === '未知') return null;
      return {
        value: name,
        score: isStationBrandName(name) ? baseStationScore : baseCarrierScore,
        source: name,
      };
    };
    const courierSlot: ScoredSlot<string> | undefined = pickBestScoredSlot<string>([
      scoreCourier(anchorCourier, 100, 45),
      scoreCourier(cardCourier, 90, 40),
      scoreCourier(globalCourier, 78, 30),
    ]);
    const resolvedCourier = courierSlot?.value || '未知';

    const resolvedNote = extractScreenshotItemNote(
      clusterLines,
      0,
      anchor.lineIndex,
      clusterLines.length - 1
    );

    for (const item of anchor.codes) {
      const normalizedCode = normalizePickupCode(item.code);
      if (!normalizedCode) continue;
      const hasRichContext = resolvedLocation !== '未知' || resolvedCourier !== '未知';
      const confidence: 'high' | 'medium' | 'low' =
        item.source === 'explicit'
          ? hasRichContext
            ? 'high'
            : 'medium'
          : item.source === 'segmented' && hasRichContext
            ? 'high'
            : 'medium';

      const existing = candidateByCode.get(normalizedCode);
      if (existing) {
        if (existing.info.location === '未知' && resolvedLocation !== '未知') {
          existing.info.location = resolvedLocation;
        }
        if (!existing.info.address && resolvedAddress) existing.info.address = resolvedAddress;
        if (!existing.info.note && resolvedNote) existing.info.note = resolvedNote;
        if ((!existing.info.courier || existing.info.courier === '未知') && resolvedCourier !== '未知') {
          existing.info.courier = resolvedCourier;
        }
        if (existing.confidence !== 'high' && confidence === 'high') {
          existing.confidence = 'high';
        }
        continue;
      }

      const created: OcrExtractedCandidate = {
        info: {
          pickupCode: normalizedCode,
          location: resolvedLocation,
          courier: resolvedCourier,
          ...(resolvedAddress ? { address: resolvedAddress } : {}),
          ...(resolvedNote ? { note: resolvedNote } : {}),
        },
        confidence,
        snippet: clusterNormalized,
      };
      candidateByCode.set(normalizedCode, created);
      candidates.push(created);
    }
  }

  // 单包裹物流详情页（如淘宝/天猫物流页）：商品卡片通常作为独立视觉块位于取件码卡片下方，
  // 若唯一候选包裹尚未提取到物品备注，则在整图文本中补充提取商品标题
  if (candidates.length === 1 && !candidates[0].info.note) {
    const allLines = fullNormalizedText.split('\n').filter(Boolean);
    const codeStr = candidates[0].info.pickupCode;
    const anchorLineIdx = Math.max(
      0,
      allLines.findIndex((l) => l.includes(codeStr))
    );
    const globalNote = extractScreenshotItemNote(allLines, 0, anchorLineIdx, allLines.length - 1);
    if (globalNote) {
      candidates[0].info.note = globalNote;
    }
  }

  return candidates;
};

/**
 * 从结构化 OCR 识别结果或原始文本提取候选包裹列表：
 * 1. 先执行截图专用纠错与规范化；
 * 2. 若包含 OCR 二维行坐标（OcrLine[]），优先使用「二维空间卡片聚类 + 槽位打分引擎」按视觉卡片独立提取；
 * 3. 纯文本输入或多行回退时，结合高精度模板引擎与局部卡片窗口兜底。
 */
export const extractPackagesFromOcrResult = (
  input: OcrRecognizeResult | string
): OcrExtractionOutput => {
  const rawText = typeof input === 'string' ? input : input.text || '';
  const ocrLines = typeof input === 'string' ? undefined : input.lines;
  const normalizedText = normalizeOcrText(rawText);

  if (!normalizedText) {
    throw new Error('图片中未识别到文字');
  }

  // 有结构化坐标时，优先走二维空间卡片聚类 + 槽位打分引擎
  if (ocrLines && ocrLines.length >= 2) {
    const spatialCandidates = extractCandidatesFromSpatialLayout(ocrLines, normalizedText);
    if (spatialCandidates.length > 0) {
      return {
        normalizedText,
        infos: spatialCandidates.map((c) => c.info),
        candidates: spatialCandidates,
      };
    }
  }

  const lines = normalizedText.split('\n').filter(Boolean);
  const prominentSet = buildProminentTextSet(ocrLines);
  const parcelContext = hasParcelContext(normalizedText);
  const anchors = findLineAnchors(lines, prominentSet, parcelContext);

  // 多卡片场景（不同行出现多个取件码，如菜鸟裹裹待取件列表截图）：按卡片独立提取
  if (anchors.length > 1) {
    const cardCandidates = extractCardCandidatesFromLines(lines, anchors, normalizedText);
    if (cardCandidates.length > 0) {
      return {
        normalizedText,
        infos: cardCandidates.map((c) => c.info),
        candidates: cardCandidates,
      };
    }
  }

  // 优先走统一高精度模板 + 规则引擎（适配所有短信截图与标准文案）
  try {
    const infos = extractInfosFromTextSync(normalizedText);
    const fallbackLoc = extractScreenshotLocation(normalizedText);
    const fallbackAddr = extractScreenshotAddress(normalizedText);
    const anchorIdx = anchors[0]?.lineIndex ?? lines.length;
    const fallbackNote = extractScreenshotItemNote(lines, 0, anchorIdx, lines.length - 1);
    const enrichedInfos = infos.map((info) => {
      const hasValidLoc =
        info.location && info.location !== '未知' && isCleanStationName(cleanScreenshotLocation(info.location));
      const resolvedAddress = info.address || fallbackAddr;
      const resolvedLocation = hasValidLoc
        ? cleanScreenshotLocation(info.location)
        : fallbackLoc ||
          (DOORSTEP_PICKUP_CONTEXT_REGEX.test(normalizedText)
            ? '上门取件'
            : resolvedAddress || '未知');
      const resolvedNote = info.note || fallbackNote;
      return {
        ...info,
        location: resolvedLocation,
        ...(resolvedAddress ? { address: resolvedAddress } : {}),
        ...(resolvedNote ? { note: resolvedNote } : {}),
      };
    });

    return {
      normalizedText,
      infos: enrichedInfos,
      candidates: enrichedInfos.map((info) => ({
        info,
        confidence:
          info.location !== '未知' || (info.courier && info.courier !== '未知') ? 'high' : 'medium',
        snippet: normalizedText,
      })),
    };
  } catch {
    // 短信规则未命中（例如菜鸟/丰巢/微信卡片无完整句子，或包含「物流更新/运单号」字段），走截图卡片兜底
  }

  if (anchors.length > 0) {
    const cardCandidates = extractCardCandidatesFromLines(lines, anchors, normalizedText);
    if (cardCandidates.length > 0) {
      return {
        normalizedText,
        infos: cardCandidates.map((c) => c.info),
        candidates: cardCandidates,
      };
    }
  }

  throw new Error('未能从图片中自动提取取件码，请核对原文或手动补充');
};

export const extractPackagesFromOcrText = (rawText: string): OcrExtractionOutput =>
  extractPackagesFromOcrResult(rawText);
