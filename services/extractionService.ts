// 统一信息提取服务入口（完全本地化）

import { ExtractedInfo } from '../types';
import { matchTemplates } from './templateEngine';
import {
  isLikelyPickupMessage,
  extractPickupCode,
  extractInfosHeuristically,
  dedupeInfos,
} from './pickupTextRules';
import { detectCourierName } from './courierIcons';

export interface ExtractTextOptions {
  senderHint?: string;
}

/**
 * 从短信文本提取全部取件包裹（支持单条短信包含多个取件码）
 * 流程：快递短信判定 → 模板匹配 → 规则兜底
 */
export const extractInfosFromTextSync = (
  text: string,
  options?: ExtractTextOptions
): ExtractedInfo[] => {
  if (!isLikelyPickupMessage(text)) {
    throw new Error('该短信不是快递取件通知');
  }

  const senderHint = options?.senderHint;
  const templateResult = matchTemplates(text, senderHint);
  if (templateResult.matched && templateResult.pickupCode) {
    const location = templateResult.location || '未知';
    const courier = detectCourierName(text, templateResult.courier, location, senderHint);
    const codes = templateResult.pickupCodes?.length
      ? templateResult.pickupCodes
      : [templateResult.pickupCode];

    return dedupeInfos(
      codes.map((pickupCode) => ({
        pickupCode,
        location,
        courier,
        ...(templateResult.address ? { address: templateResult.address } : {}),
      }))
    );
  }

  const fallbackPickupCode = extractPickupCode(text);
  const infos = extractInfosHeuristically(text, {
    strictMessageCheck: true,
    fallbackPickupCode,
  });

  if (infos.length === 0) {
    throw new Error('识别失败：未提取到取件码');
  }

  return dedupeInfos(
    infos.map((item) => ({
      ...item,
      courier: detectCourierName(text, item.courier, item.location, senderHint),
    }))
  );
};

export const extractInfoFromTextSync = (
  text: string,
  options?: ExtractTextOptions
): ExtractedInfo => extractInfosFromTextSync(text, options)[0];

export const extractInfoFromText = async (
  text: string,
  options?: ExtractTextOptions
): Promise<ExtractedInfo> => extractInfoFromTextSync(text, options);
