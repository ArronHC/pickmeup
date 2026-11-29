import { SEGMENTED_CODE_SOURCE, SIMPLE_CODE_SOURCE } from './pickupTextRules';

export interface BodyPatternRule {
  pattern: RegExp;
  groups: { pickupCode: number; location?: number; address?: number };
  /** 模板是否要求强标签（如「取件码/可凭」），允许纯 4-6 位数字取件码 */
  explicitCode?: boolean;
}

export interface CourierTemplate {
  courier: string;
  senderPatterns: RegExp[];
  bodyPatterns: BodyPatternRule[];
}

const CODE_GROUP = `(${SEGMENTED_CODE_SOURCE}|${SIMPLE_CODE_SOURCE})`;
const LOCATION_SUFFIX = String.raw`(?:驿站|快递柜|代收点|服务站|自提柜|门店|站点|取件点)`;

const createStandardCourierBodyPatterns = (): BodyPatternRule[] => [
  {
    pattern: new RegExp(
      String.raw`(?:已存入|已放入|已到达|已到)\s*([^，。；,;\n]{2,40}${LOCATION_SUFFIX})[^]*?(?:取件码|取货码|提货码|可凭|凭)[：:\s]*${CODE_GROUP}`,
      'i'
    ),
    groups: { pickupCode: 2, location: 1 },
    explicitCode: true,
  },
  {
    pattern: new RegExp(
      String.raw`(?:取件码|取货码|提货码|可凭|凭)[：:\s]*${CODE_GROUP}[^]*?([^，。；,;\n]{2,40}${LOCATION_SUFFIX})`,
      'i'
    ),
    groups: { pickupCode: 1, location: 2 },
    explicitCode: true,
  },
  {
    pattern: new RegExp(String.raw`(?:取件码|取货码|提货码|可凭|凭)[：:\s]*${CODE_GROUP}`, 'i'),
    groups: { pickupCode: 1 },
    explicitCode: true,
  },
];

const createStandardCourierTemplate = (
  courier: string,
  senderPatterns: RegExp[]
): CourierTemplate => ({
  courier,
  senderPatterns,
  bodyPatterns: createStandardCourierBodyPatterns(),
});

export const COURIER_TEMPLATES: CourierTemplate[] = [
  // 驿小哥 / 到店提取（通用，优先匹配「可凭…到店…提取」）
  {
    courier: '未知',
    senderPatterns: [/驿小哥/i, /驿站/i],
    bodyPatterns: [
      {
        pattern: new RegExp(
          String.raw`可凭\s*(${SEGMENTED_CODE_SOURCE})\s*到店\s*([^，。；,;\n]{2,48}?)(?:提取|取件|取货)`,
          'i'
        ),
        groups: { pickupCode: 1, location: 2 },
        explicitCode: true,
      },
      {
        pattern: new RegExp(
          String.raw`可凭\s*(${SIMPLE_CODE_SOURCE})\s*到店\s*([^，。；,;\n]{2,48}?)(?:提取|取件|取货)`,
          'i'
        ),
        groups: { pickupCode: 1, location: 2 },
        explicitCode: true,
      },
      {
        pattern: new RegExp(
          String.raw`已到\s*([^，。；,;\n]{2,40})[，,]?\s*可凭\s*(${SEGMENTED_CODE_SOURCE})`,
          'i'
        ),
        groups: { pickupCode: 2, location: 1 },
        explicitCode: true,
      },
    ],
  },

  // 丰巢快递柜
  {
    courier: '丰巢',
    senderPatterns: [/丰巢/i, /fcbox/i],
    bodyPatterns: [
      {
        pattern: new RegExp(
          String.raw`(?:取件码|取货码)[：:\s]*${CODE_GROUP}[^]*?([^，。；,;\n]{2,40}(?:快递柜|自提柜))`,
          'i'
        ),
        groups: { pickupCode: 1, location: 2 },
        explicitCode: true,
      },
      {
        pattern: new RegExp(
          String.raw`(?:已存入|已放入)\s*([^，。；,;\n]{2,40}(?:快递柜|自提柜))[^]*?(?:取件码|取货码)[：:\s]*${CODE_GROUP}`,
          'i'
        ),
        groups: { pickupCode: 2, location: 1 },
        explicitCode: true,
      },
      {
        pattern: new RegExp(String.raw`(?:取件码|取货码)[：:\s]*${CODE_GROUP}`, 'i'),
        groups: { pickupCode: 1 },
        explicitCode: true,
      },
    ],
  },

  // 菜鸟驿站
  {
    courier: '菜鸟',
    senderPatterns: [/菜鸟/i, /cainiao/i],
    bodyPatterns: [
      {
        pattern: new RegExp(
          String.raw`(?:已存入|已放在|已到)\s*([^，。；,;\n]{2,40}(?:驿站|代收点|服务站|取件点))[^]*?(?:取件码|取货码|凭)[：:\s]*${CODE_GROUP}`,
          'i'
        ),
        groups: { pickupCode: 2, location: 1 },
        explicitCode: true,
      },
      {
        pattern: new RegExp(
          String.raw`(?:取件码|取货码|凭)[：:\s]*${CODE_GROUP}[^]*?([^，。；,;\n]{2,40}(?:驿站|代收点|服务站|取件点))`,
          'i'
        ),
        groups: { pickupCode: 1, location: 2 },
        explicitCode: true,
      },
      {
        pattern: new RegExp(String.raw`(?:取件码|取货码|凭)[：:\s]*${CODE_GROUP}`, 'i'),
        groups: { pickupCode: 1 },
        explicitCode: true,
      },
    ],
  },

  createStandardCourierTemplate('顺丰', [/顺丰/i, /sf[-_]?express/i]),
  createStandardCourierTemplate('中通', [/中通/i, /\bzto\b/i]),
  createStandardCourierTemplate('圆通', [/圆通/i, /\byto\b/i]),
  createStandardCourierTemplate('韵达', [/韵达/i, /yunda/i]),
  createStandardCourierTemplate('申通', [/申通/i, /\bsto\b/i]),
  createStandardCourierTemplate('极兔', [/极兔/i, /j&t/i, /jtexpress/i]),
  createStandardCourierTemplate('京东', [/京东/i, /\bjd\b/i]),
  createStandardCourierTemplate('邮政', [/邮政/i, /\bems\b/i, /11183/, /11185/]),
  createStandardCourierTemplate('德邦', [/德邦/i, /deppon/i]),
];
