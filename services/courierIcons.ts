import shunfengIcon from '../assets/icons/shunfeng.svg';
import zhongtongIcon from '../assets/icons/zhongtong.svg';
import yuantongIcon from '../assets/icons/yuantong.svg';
import yundaIcon from '../assets/icons/yunda.svg';
import shentongIcon from '../assets/icons/shentong.svg';
import jituIcon from '../assets/icons/jitu.svg';
import jingdongIcon from '../assets/icons/jingdong.svg';
import youzhengIcon from '../assets/icons/youzheng.svg';
import cainiaoIcon from '../assets/icons/cainiao.svg';
import fengchaoIcon from '../assets/icons/fengchao.svg';
import debangIcon from '../assets/icons/debang.svg';

export interface CourierIconDefinition {
  id: string;
  label: string;
  shortLabel: string;
  icon: string | null;
  /** 品牌徽章背景色（浅色/深色模式兼容的 Tailwind 类） */
  badgeClass: string;
  /** 卡片左侧强调条颜色 */
  accentColor: string;
  /** 是否属于代收平台/柜机（优先级低于具体承运快递） */
  isStation?: boolean;
  matchers: RegExp[];
}

export const COURIER_ICON_DEFINITIONS: CourierIconDefinition[] = [
  {
    id: 'shunfeng',
    label: '顺丰',
    shortLabel: '顺',
    icon: shunfengIcon,
    badgeClass: 'bg-zinc-900 text-white dark:bg-zinc-800',
    accentColor: '#282A2C',
    matchers: [/顺丰/i, /sf[-_\s]?express/i, /\bSF\d{10,}\b/i],
  },
  {
    id: 'zhongtong',
    label: '中通',
    shortLabel: '中',
    icon: zhongtongIcon,
    badgeClass: 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300',
    accentColor: '#1A88C6',
    matchers: [/中通/i, /\bzto\b/i],
  },
  {
    id: 'yuantong',
    label: '圆通',
    shortLabel: '圆',
    icon: yuantongIcon,
    badgeClass: 'bg-purple-50 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300',
    accentColor: '#5B2D90',
    matchers: [/圆通/i, /\byto\b/i, /\bYT\d{10,}\b/i],
  },
  {
    id: 'yunda',
    label: '韵达',
    shortLabel: '韵',
    icon: yundaIcon,
    badgeClass: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
    accentColor: '#F59E0B',
    matchers: [/韵达/i, /yunda/i],
  },
  {
    id: 'shentong',
    label: '申通',
    shortLabel: '申',
    icon: shentongIcon,
    badgeClass: 'bg-orange-50 text-orange-700 dark:bg-orange-950/60 dark:text-orange-300',
    accentColor: '#EA580C',
    matchers: [/申通/i, /\bsto\b/i, /\bSTO\d{10,}\b/i],
  },
  {
    id: 'jitu',
    label: '极兔',
    shortLabel: '兔',
    icon: jituIcon,
    badgeClass: 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300',
    accentColor: '#D71718',
    matchers: [/极兔/i, /j&t/i, /jtexpress/i, /\bJT\d{8,}\b/i],
  },
  {
    id: 'jingdong',
    label: '京东',
    shortLabel: '京',
    icon: jingdongIcon,
    badgeClass: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
    accentColor: '#E1251B',
    matchers: [/京东/i, /\bjd\b/i, /\bJD[A-Z0-9]{10,}\b/i],
  },
  {
    id: 'youzheng',
    label: '邮政',
    shortLabel: '邮',
    icon: youzhengIcon,
    badgeClass: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
    accentColor: '#007E33',
    matchers: [/邮政/i, /\bems\b/i, /11183/, /11185/],
  },
  {
    id: 'debang',
    label: '德邦',
    shortLabel: '德',
    icon: debangIcon,
    badgeClass: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300',
    accentColor: '#2B3990',
    matchers: [/德邦/i, /deppon/i],
  },
  {
    id: 'baishi',
    label: '百世',
    shortLabel: '百',
    icon: null,
    badgeClass: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-950/70 dark:text-cyan-300',
    accentColor: '#0891B2',
    matchers: [/百世/i, /\bbest\b/i],
  },
  {
    id: 'kuayue',
    label: '跨越',
    shortLabel: '跨',
    icon: null,
    badgeClass: 'bg-violet-100 text-violet-700 dark:bg-violet-950/70 dark:text-violet-300',
    accentColor: '#7C3AED',
    matchers: [/跨越/i, /ky[-_\s]?express/i],
  },
  {
    id: 'cainiao',
    label: '菜鸟',
    shortLabel: '菜',
    icon: cainiaoIcon,
    badgeClass: 'bg-orange-50 text-orange-700 dark:bg-orange-950/60 dark:text-orange-300',
    accentColor: '#DA4D31',
    isStation: true,
    matchers: [/菜鸟/i, /cainiao/i],
  },
  {
    id: 'fengchao',
    label: '丰巢',
    shortLabel: '巢',
    icon: fengchaoIcon,
    badgeClass: 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
    accentColor: '#C17653',
    isStation: true,
    matchers: [/丰巢/i, /fcbox/i],
  },
  {
    id: 'tuxi',
    label: '兔喜',
    shortLabel: '喜',
    icon: null,
    badgeClass: 'bg-sky-100 text-sky-700 dark:bg-sky-950/70 dark:text-sky-300',
    accentColor: '#0284C7',
    isStation: true,
    matchers: [/兔喜/i],
  },
  {
    id: 'mamastation',
    label: '妈妈驿站',
    shortLabel: '妈',
    icon: null,
    badgeClass: 'bg-pink-100 text-pink-700 dark:bg-pink-950/70 dark:text-pink-300',
    accentColor: '#DB2777',
    isStation: true,
    matchers: [/妈妈驿站/i],
  },
  {
    id: 'yixiaoge',
    label: '驿小哥',
    shortLabel: '驿',
    icon: null,
    badgeClass: 'bg-teal-100 text-teal-700 dark:bg-teal-950/70 dark:text-teal-300',
    accentColor: '#0D9488',
    isStation: true,
    matchers: [/驿小哥/i],
  },
  {
    id: 'pddstation',
    label: '拼多多驿站',
    shortLabel: '拼',
    icon: null,
    badgeClass: 'bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-300',
    accentColor: '#E02E24',
    isStation: true,
    matchers: [/拼多多驿站/i, /多多驿站/i],
  },
];

const FALLBACK_COURIER_META: CourierIconDefinition = {
  id: 'unknown',
  label: '快递',
  shortLabel: '件',
  icon: null,
  badgeClass: 'bg-blue-100 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300',
  accentColor: '#3B82F6',
  matchers: [],
};

const CARRIER_DEFINITIONS = COURIER_ICON_DEFINITIONS.filter((item) => !item.isStation);
const STATION_DEFINITIONS = COURIER_ICON_DEFINITIONS.filter((item) => item.isStation);

function findMatchingDefinition(source: string): CourierIconDefinition | undefined {
  for (const definition of CARRIER_DEFINITIONS) {
    if (definition.matchers.some((matcher) => matcher.test(source))) {
      return definition;
    }
  }
  for (const definition of STATION_DEFINITIONS) {
    if (definition.matchers.some((matcher) => matcher.test(source))) {
      return definition;
    }
  }
  return undefined;
}

const NEGATED_COURIER_PHRASE_REGEX =
  /(?:拒收|不收|不支持|发不了|勿发|别发|不要发)[\u4e00-\u9fffA-Za-z]{0,4}(?:邮政|顺丰|中通|圆通|韵达|申通|极兔|京东|德邦|百世|跨越|ems)/gi;

export function isStationBrandName(courier?: string): boolean {
  if (!courier || courier === '未知') return false;
  return STATION_DEFINITIONS.some(
    (def) => def.label === courier || def.matchers.some((m) => m.test(courier))
  );
}

export function detectCourierName(
  text: string,
  preferredCourier?: string,
  location?: string,
  senderHint?: string
): string {
  const preferred = preferredCourier?.trim();
  const preferredMatch =
    preferred && preferred !== '未知'
      ? findMatchingDefinition(preferred) ||
        COURIER_ICON_DEFINITIONS.find((definition) => definition.label === preferred)
      : undefined;

  // 若传入的 preferredCourier 本身就是明确承运商（非代收驿站/快递柜），直接采用
  if (preferred && preferred !== '未知' && !preferredMatch?.isStation) {
    return preferredMatch ? preferredMatch.label : preferred;
  }

  const sanitizedText = text ? text.replace(NEGATED_COURIER_PHRASE_REGEX, '') : '';
  const primarySources = [sanitizedText, senderHint, location].filter(
    (item): item is string => Boolean(item && item.trim())
  );

  // 先匹配具体承运商，再回退到代收平台/快递柜，避免「【丰巢】您的中通包裹」被标成丰巢
  for (const source of primarySources) {
    for (const definition of CARRIER_DEFINITIONS) {
      if (definition.matchers.some((matcher) => matcher.test(source))) {
        return definition.label;
      }
    }
  }

  if (preferredMatch) {
    return preferredMatch.label;
  }

  for (const source of primarySources) {
    for (const definition of STATION_DEFINITIONS) {
      if (definition.matchers.some((matcher) => matcher.test(source))) {
        return definition.label;
      }
    }
  }

  // 兜底识别「SF自营」等英文缩写（仅在没有匹配到其他品牌时启用）
  const combined = primarySources.join(' ');
  if (/\bsf\s*自营|\bsf\b/i.test(combined)) {
    return '顺丰';
  }

  return '未知';
}

export function getCourierDefinition(courier?: string): CourierIconDefinition {
  if (!courier || courier === '未知') {
    return FALLBACK_COURIER_META;
  }

  const matched =
    COURIER_ICON_DEFINITIONS.find((definition) => definition.label === courier) ||
    findMatchingDefinition(courier);

  if (matched) {
    return matched;
  }

  const firstChar = courier.trim().slice(0, 1) || '件';
  return {
    ...FALLBACK_COURIER_META,
    label: courier.trim(),
    shortLabel: firstChar,
  };
}

export function getCourierIconSource(courier?: string): string | null {
  return getCourierDefinition(courier).icon;
}

export function getCourierDisplayLabel(courier?: string): string {
  if (!courier || courier === '未知') {
    return '快递';
  }
  return courier;
}
