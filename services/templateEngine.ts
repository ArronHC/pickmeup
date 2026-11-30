// 模板匹配引擎：通过快递公司短信模板进行结构化提取

import { COURIER_TEMPLATES, CourierTemplate } from './courierTemplates';
import {
  normalizePickupCode,
  isValidPickupCode,
  extractLocationFromText,
  extractAddressFromText,
  extractPickupCodesFromAnyText,
} from './pickupTextRules';

export interface TemplateMatchResult {
  matched: boolean;
  pickupCode?: string;
  pickupCodes?: string[];
  location?: string;
  address?: string;
  courier?: string;
}

const LOCATION_PREFIX_PATTERN = /^(?:到|至|在|前往|去)\s*/;

function cleanLocation(location: string): string {
  return location.replace(LOCATION_PREFIX_PATTERN, '').trim();
}

export function matchTemplates(text: string, senderHint?: string): TemplateMatchResult {
  const { matchedTemplates, restTemplates } = getCandidateTemplates(text, senderHint);

  for (const template of matchedTemplates) {
    const result = tryMatchTemplate(text, template, true);
    if (result.matched) {
      return result;
    }
  }

  for (const template of restTemplates) {
    const result = tryMatchTemplate(text, template, false);
    if (result.matched) {
      return result;
    }
  }

  return { matched: false };
}

function getCandidateTemplates(
  text: string,
  senderHint?: string
): { matchedTemplates: CourierTemplate[]; restTemplates: CourierTemplate[] } {
  const senderMatched: CourierTemplate[] = [];
  const bodyMatched: CourierTemplate[] = [];
  const restTemplates: CourierTemplate[] = [];

  for (const template of COURIER_TEMPLATES) {
    const matchesSender =
      Boolean(senderHint) &&
      template.senderPatterns.some((pattern) => pattern.test(senderHint!));
    const bodyContainsCourier =
      (template.courier !== '未知' && text.includes(template.courier)) ||
      template.senderPatterns.some((pattern) => pattern.test(text));

    if (matchesSender) {
      senderMatched.push(template);
    } else if (bodyContainsCourier) {
      bodyMatched.push(template);
    } else {
      restTemplates.push(template);
    }
  }

  return {
    matchedTemplates: [...senderMatched, ...bodyMatched],
    restTemplates,
  };
}

function tryMatchTemplate(
  text: string,
  template: CourierTemplate,
  trustCourierBrand: boolean
): TemplateMatchResult {
  for (const bodyPattern of template.bodyPatterns) {
    const match = bodyPattern.pattern.exec(text);
    if (!match) continue;

    const rawCode = match[bodyPattern.groups.pickupCode];
    if (!rawCode) continue;

    const primaryCode = normalizePickupCode(rawCode);
    const allowShortDigits = Boolean(bodyPattern.explicitCode);
    if (!isValidPickupCode(primaryCode, { allowShortDigits })) continue;

    const extraCodes = extractPickupCodesFromAnyText(text);
    const pickupCodes = extraCodes.includes(primaryCode)
      ? [primaryCode, ...extraCodes.filter((code) => code !== primaryCode)]
      : [primaryCode, ...extraCodes];

    const location = bodyPattern.groups.location
      ? match[bodyPattern.groups.location]?.trim()
      : undefined;
    const resolvedLocation = cleanLocation(location || extractLocationFromText(text) || '未知');

    const address = bodyPattern.groups.address
      ? match[bodyPattern.groups.address]?.trim()
      : undefined;
    const resolvedAddress = address || extractAddressFromText(text);

    return {
      matched: true,
      pickupCode: primaryCode,
      pickupCodes,
      location: resolvedLocation,
      address: resolvedAddress,
      courier: trustCourierBrand ? template.courier : '未知',
    };
  }

  return { matched: false };
}
