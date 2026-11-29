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
