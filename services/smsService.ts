import { registerPlugin } from '@capacitor/core';
import {
  extractPickupCode,
  extractPickupCodesFromAnyText,
  isLikelyPickupMessage,
} from './pickupTextRules';

export interface SmsMessage {
  id: string;
  address: string;
  body: string;
  date: number;
  isRead: boolean;
}

export interface AutoImportedPackage {
  id: string;
  address?: string;
  body?: string;
  originalText: string;
  timestamp: string;
  sourceTimestamp?: number;
  /** 兼容旧版原生队列残留字段 */
  pickupCode?: string;
  location?: string;
}

export interface SmsReaderPlugin {
  checkPermission(): Promise<{ granted: boolean }>;
  requestPermission(): Promise<{ granted: boolean }>;
  getDeliverySms(options?: {
    limit?: number;
    sinceDays?: number;
    sinceTimestamp?: number;
  }): Promise<{ messages: SmsMessage[] }>;
  getAllSms(options?: { limit?: number }): Promise<{ messages: SmsMessage[] }>;
  getAutoImportedPackages(): Promise<{ packages: AutoImportedPackage[] }>;
  clearAutoImportedPackages(options?: { ids?: string[] }): Promise<{ cleared: number }>;
  setSystemBarStyle(options: { dark: boolean }): Promise<void>;
  copyText(options: { text: string }): Promise<{ copied: boolean }>;
}

const SmsReader = registerPlugin<SmsReaderPlugin>('SmsReader');

export { SmsReader };

export const isNativePlatform = (): boolean => {
  return (
    typeof (window as any).Capacitor !== 'undefined' &&
    (window as any).Capacitor.isNativePlatform()
  );
};

export const formatSmsDate = (timestamp: number): string => {
  const date = new Date(timestamp);
  const now = new Date();
  const diffDays = Math.floor((now.getTime() - date.getTime()) / (1000 * 60 * 60 * 24));
  const timeStr = `${date.getHours().toString().padStart(2, '0')}:${date
    .getMinutes()
    .toString()
    .padStart(2, '0')}`;

  if (diffDays === 0) {
    return `今天 ${timeStr}`;
  }
  if (diffDays === 1) {
    return `昨天 ${timeStr}`;
  }
  if (diffDays < 7) {
    const weekDays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    return `${weekDays[date.getDay()]} ${timeStr}`;
  }
  return `${date.getMonth() + 1}月${date.getDate()}日 ${timeStr}`;
};

export const extractPickupCodePreview = (body: string): string | null => {
  return extractPickupCode(body);
};

export const extractPickupCodesPreview = (body: string): string[] => {
  if (!isLikelyPickupMessage(body)) {
    return [];
  }
  return extractPickupCodesFromAnyText(body);
};

/** 跨平台可靠复制：Android 原生优先走系统 ClipboardManager，失败时依次降级 Web API 与 execCommand */
export const copyTextReliably = async (text: string): Promise<boolean> => {
  if (!text) return false;

  if (isNativePlatform()) {
    try {
      const res = await SmsReader.copyText({ text });
      if (res?.copied) {
        return true;
      }
    } catch (error) {
      console.warn('原生剪贴板复制失败，尝试 Web 降级', error);
    }
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Android WebView 常见 NotAllowedError，继续降级到 execCommand
    }
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch (error) {
    console.error('文本复制失败', error);
    return false;
  }
};
