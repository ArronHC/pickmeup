import { PluginListenerHandle, registerPlugin } from '@capacitor/core';
import { ExtractedInfo } from '../types';
import { extractInfosFromTextSync } from './extractionService';

export interface OcrImageItem {
  id: string;
  uri: string;
  deleteUri?: string;
  tempUri?: string;
  canDelete?: boolean;
  name: string;
  bucket?: string;
  isScreenshot?: boolean;
  dateAdded: number;
  width?: number;
  height?: number;
  thumbnail: string;
  isTempFile?: boolean;
  isShared?: boolean;
}

export interface OcrPermissionStatus {
  granted: boolean;
  partial?: boolean;
}

export interface OcrRecognizeResult {
  text: string;
  blockCount: number;
}

export interface OcrPickedImageResult {
  cancelled: boolean;
  uri?: string;
  deleteUri?: string;
  name?: string;
  thumbnail?: string;
  isTempFile?: boolean;
}

export interface OcrDeleteImagesResult {
  deletedCount: number;
  deletedUris: string[];
  failedUris: string[];
  cancelled: boolean;
}

export interface SharedBatchPayload {
  batchId: string;
  kind: 'images' | 'text';
  text?: string;
  images: OcrImageItem[];
}

export interface OcrReaderPlugin {
  checkImagePermission(): Promise<OcrPermissionStatus>;
  requestImagePermission(): Promise<OcrPermissionStatus>;
  listRecentImages(options?: {
    limit?: number;
    screenshotsOnly?: boolean;
  }): Promise<{ images: OcrImageItem[]; partial?: boolean }>;
  recognizeImage(options: { uri: string }): Promise<OcrRecognizeResult>;
  pickSystemImage(): Promise<OcrPickedImageResult>;
  deleteImages(options: { uris: string[] }): Promise<OcrDeleteImagesResult>;
  consumePendingShares(): Promise<{ batches: SharedBatchPayload[] }>;
  cleanupTempFiles(options: { uris: string[] }): Promise<{ cleaned: number }>;
  addListener(
    eventName: 'shareReceived',
    listenerFunc: (event: SharedBatchPayload) => void
  ): Promise<PluginListenerHandle>;
}

const OcrReader = registerPlugin<OcrReaderPlugin>('OcrReader');

export { OcrReader };

const AUTO_DELETE_PREF_KEY = 'pickmeup_ocr_auto_delete_image';

export const getOcrAutoDeletePreference = (): boolean => {
  try {
    const saved = localStorage.getItem(AUTO_DELETE_PREF_KEY);
    return saved === null ? true : saved === 'true';
  } catch {
    return true;
  }
};

export const setOcrAutoDeletePreference = (enabled: boolean): void => {
  try {
    localStorage.setItem(AUTO_DELETE_PREF_KEY, enabled ? 'true' : 'false');
  } catch {
    // 忽略持久化受限环境下的存储异常
  }
};

const FULLWIDTH_OFFSET = 0xfee0;

/**
 * 规范化本地 AI OCR 输出文本：
 * 1. 移除零宽字符并统一换行符；
 * 2. 将全角 ASCII 字母、数字、冒号及各类破折号统一转为半角；
 * 3. 修复因截图换行被拆断的段式取件码（如 `1-5-\n0366` 或 `1-\n5-0366`）；
 * 4. 合并仅由取件关键字与取件码构成的跨行分隔，提升模板匹配与正则命中率。
 */
export const normalizeOcrText = (rawText: string): string => {
  if (!rawText) {
    return '';
  }

  let normalized = rawText
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[０-９Ａ-Ｚａ-ｚ：]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - FULLWIDTH_OFFSET))
    .replace(/[－–—−﹣]/g, '-');

  // 修复行尾连字符断行或行首连字符断行
  normalized = normalized
    .replace(/([A-Za-z0-9])\s*-\s*\n+\s*([A-Za-z0-9])/g, '$1-$2')
    .replace(/([A-Za-z0-9])\s*\n+\s*-\s*([A-Za-z0-9])/g, '$1-$2');

  // 合并「取件码\n1-5-0366」为「取件码：1-5-0366」以兼容弱空格/强换行截图排版
  normalized = normalized.replace(
    /(取件码|取货码|提货码|可凭|凭)[：:\s]*\n+\s*([A-Za-z0-9-]{4,16})/g,
    '$1：$2'
  );

  // 去除每行首尾多余空白，压缩连续空行
  return normalized
    .split('\n')
    .map((line) => line.trim())
    .filter((line, index, arr) => line.length > 0 || (index > 0 && arr[index - 1].length > 0))
    .join('\n')
    .trim();
};

export interface OcrExtractionOutput {
  normalizedText: string;
  infos: ExtractedInfo[];
}

export const extractPackagesFromOcrText = (rawText: string): OcrExtractionOutput => {
  const normalizedText = normalizeOcrText(rawText);
  if (!normalizedText) {
    throw new Error('图片中未识别到文字');
  }
  const infos = extractInfosFromTextSync(normalizedText);
  return {
    normalizedText,
    infos,
  };
};
