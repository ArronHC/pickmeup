import { App as CapacitorApp } from '@capacitor/app';
import { PluginListenerHandle, registerPlugin } from '@capacitor/core';
import { isNativePlatform } from './smsService';

export const GITHUB_REPO_OWNER = 'ArronHC';
export const GITHUB_REPO_NAME = 'pickmeup';
export const GITHUB_RELEASES_LATEST_API = `https://api.github.com/repos/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases/latest`;
export const GITHUB_RELEASES_PAGE_URL = `https://github.com/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases`;

export const AUTO_CHECK_COOLDOWN_MS = 12 * 60 * 60 * 1000;
const LAST_CHECK_TS_KEY = 'pickmeup_update_last_check_ts';
const IGNORED_VERSION_KEY = 'pickmeup_update_ignored_version';
const CHECK_TIMEOUT_MS = 10000;
const FALLBACK_APP_VERSION = '1.6.0';

export interface ParsedVersion {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

export interface GitHubReleaseAssetInput {
  name?: string;
  browser_download_url?: string;
  size?: number;
  content_type?: string;
}

export interface GitHubReleasePayload {
  tag_name?: string;
  name?: string;
  body?: string;
  html_url?: string;
  published_at?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: GitHubReleaseAssetInput[];
}

export interface ApkAssetInfo {
  name: string;
  downloadUrl: string;
  size: number;
}

export interface ReleaseInfo {
  version: string;
  tagName: string;
  title: string;
  notes: string;
  publishedAt: string;
  htmlUrl: string;
  apkAsset: ApkAssetInfo | null;
  hasUpdate: boolean;
}

export interface DownloadProgressEvent {
  downloadedBytes: number;
  totalBytes: number;
  progress: number;
}

export interface AppUpdateInstallResult {
  status: 'installing' | 'needs_permission' | 'downloaded' | 'cancelled';
  fileName?: string;
  size?: number;
}

export interface AppUpdatePluginInterface {
  getInstallPermissionStatus(): Promise<{ granted: boolean }>;
  openInstallPermissionSettings(): Promise<{ opened: boolean; granted?: boolean }>;
  hasDownloadedApk(options: {
    fileName: string;
    expectedSize?: number;
  }): Promise<{ exists: boolean; fileName: string; size: number }>;
  downloadAndInstallApk(options: {
    url: string;
    fileName: string;
    expectedSize?: number;
    autoInstall?: boolean;
  }): Promise<AppUpdateInstallResult>;
  installDownloadedApk(options: {
    fileName: string;
    expectedSize?: number;
  }): Promise<AppUpdateInstallResult>;
  cancelDownload(): Promise<{ cancelling: boolean }>;
  addListener(
    eventName: 'downloadProgress',
    listenerFunc: (event: DownloadProgressEvent) => void
  ): Promise<PluginListenerHandle>;
}

export const AppUpdatePlugin = registerPlugin<AppUpdatePluginInterface>('AppUpdate');

export function getBundledAppVersion(): string {
  if (typeof __APP_VERSION__ === 'string' && __APP_VERSION__.trim()) {
    return normalizeVersionText(__APP_VERSION__);
  }
  return FALLBACK_APP_VERSION;
}

export async function getCurrentAppVersion(): Promise<string> {
  const bundled = getBundledAppVersion();
  if (!isNativePlatform()) {
    return bundled;
  }

  try {
    const info = await CapacitorApp.getInfo();
    if (info?.version && parseVersion(info.version)) {
      return normalizeVersionText(info.version);
    }
  } catch {
    // 非原生或插件不可用时回退到打包版本号
  }

  return bundled;
}

export function normalizeVersionText(raw: string): string {
  return raw.trim().replace(/^[vV]/, '');
}

export function parseVersion(raw: string): ParsedVersion | null {
  if (!raw || typeof raw !== 'string') {
    return null;
  }

  const cleaned = normalizeVersionText(raw).split('+')[0];
  const match = cleaned.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?$/);
  if (!match) {
    return null;
  }

  const major = Number.parseInt(match[1], 10);
  const minor = match[2] ? Number.parseInt(match[2], 10) : 0;
  const patch = match[3] ? Number.parseInt(match[3], 10) : 0;
  if (!Number.isFinite(major) || !Number.isFinite(minor) || !Number.isFinite(patch)) {
    return null;
  }

  const prerelease = match[4] ? match[4].split('.').filter(Boolean) : [];
  return { major, minor, patch, prerelease };
}

function comparePrereleaseIdentifiers(left: string, right: string): number {
  const leftNumeric = /^\d+$/.test(left);
  const rightNumeric = /^\d+$/.test(right);

  if (leftNumeric && rightNumeric) {
    const leftVal = Number.parseInt(left, 10);
    const rightVal = Number.parseInt(right, 10);
    if (leftVal === rightVal) return 0;
    return leftVal > rightVal ? 1 : -1;
  }

  // SemVer 规范：数字标识符优先级低于非数字标识符
  if (leftNumeric) return -1;
  if (rightNumeric) return 1;

  if (left === right) return 0;
  return left > right ? 1 : -1;
}

/** 比较版本号：返回 1 表示 left > right，-1 表示 left < right，0 表示相等 */
export function compareVersions(leftRaw: string, rightRaw: string): number {
  const left = parseVersion(leftRaw);
  const right = parseVersion(rightRaw);
  if (!left || !right) {
    return normalizeVersionText(leftRaw).localeCompare(normalizeVersionText(rightRaw));
  }

  if (left.major !== right.major) return left.major > right.major ? 1 : -1;
  if (left.minor !== right.minor) return left.minor > right.minor ? 1 : -1;
  if (left.patch !== right.patch) return left.patch > right.patch ? 1 : -1;

  const leftHasPre = left.prerelease.length > 0;
  const rightHasPre = right.prerelease.length > 0;
  if (!leftHasPre && !rightHasPre) return 0;
  if (!leftHasPre) return 1;
  if (!rightHasPre) return -1;

  const maxLen = Math.max(left.prerelease.length, right.prerelease.length);
  for (let index = 0; index < maxLen; index += 1) {
    const lId = left.prerelease[index];
    const rId = right.prerelease[index];
    if (lId === undefined) return -1;
    if (rId === undefined) return 1;
    const cmp = comparePrereleaseIdentifiers(lId, rId);
    if (cmp !== 0) return cmp;
  }

  return 0;
}

export function selectApkAsset(assets?: GitHubReleaseAssetInput[]): ApkAssetInfo | null {
  if (!Array.isArray(assets) || assets.length === 0) {
    return null;
  }

  const apkCandidates = assets.filter(
    (asset): asset is Required<Pick<GitHubReleaseAssetInput, 'name' | 'browser_download_url'>> &
      GitHubReleaseAssetInput =>
      Boolean(
        asset?.name &&
          asset.name.toLowerCase().endsWith('.apk') &&
          asset.browser_download_url &&
          asset.browser_download_url.startsWith('https://')
      )
  );

  if (apkCandidates.length === 0) {
    return null;
  }

  const preferred =
    apkCandidates.find((asset) => /release\.apk$/i.test(asset.name)) ||
    apkCandidates.find((asset) => !/debug\.apk$/i.test(asset.name)) ||
    apkCandidates[0];

  return {
    name: preferred.name,
    downloadUrl: preferred.browser_download_url,
    size: typeof preferred.size === 'number' && preferred.size > 0 ? preferred.size : 0,
  };
}

export function sanitizeApkFileName(rawName: string): string {
  const trimmed = (rawName || '').trim().replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!trimmed || trimmed === '.' || trimmed === '..') {
    return 'pickmeup-update.apk';
  }
  return trimmed.toLowerCase().endsWith('.apk') ? trimmed : `${trimmed}.apk`;
}

export function parseGitHubRelease(
  payload: GitHubReleasePayload,
  currentVersion: string
): ReleaseInfo {
  const tagName = (payload.tag_name || '').trim();
  const normalizedRemote = normalizeVersionText(tagName || payload.name || '');
  if (!normalizedRemote || !parseVersion(normalizedRemote)) {
    throw new Error('无法解析远程版本信息');
  }

  const hasUpdate = compareVersions(normalizedRemote, currentVersion) > 0;
  const apkAsset = selectApkAsset(payload.assets);

  return {
    version: normalizedRemote,
    tagName: tagName || `v${normalizedRemote}`,
    title: (payload.name || tagName || `v${normalizedRemote}`).trim(),
    notes: (payload.body || '').trim(),
    publishedAt: payload.published_at || '',
    htmlUrl: payload.html_url || GITHUB_RELEASES_PAGE_URL,
    apkAsset,
    hasUpdate,
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(1)} KB`;
  }
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
}

export function formatReleaseDate(isoString: string): string {
  if (!isoString) return '';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getLastUpdateCheckTime(): number {
  try {
    const raw = localStorage.getItem(LAST_CHECK_TS_KEY);
    const parsed = raw ? Number.parseInt(raw, 10) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

export function recordUpdateCheckTime(timestamp = Date.now()): void {
  try {
    localStorage.setItem(LAST_CHECK_TS_KEY, String(timestamp));
  } catch {
    // 忽略存储写入异常
  }
}

export function getIgnoredUpdateVersion(): string | null {
  try {
    return localStorage.getItem(IGNORED_VERSION_KEY);
  } catch {
    return null;
  }
}

export function setIgnoredUpdateVersion(version: string | null): void {
  try {
    if (!version) {
      localStorage.removeItem(IGNORED_VERSION_KEY);
    } else {
      localStorage.setItem(IGNORED_VERSION_KEY, normalizeVersionText(version));
    }
  } catch {
    // 忽略存储写入异常
  }
}

export async function fetchLatestRelease(currentVersion: string): Promise<ReleaseInfo> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);

  try {
    const response = await fetch(GITHUB_RELEASES_LATEST_API, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
      },
      cache: 'no-store',
      signal: controller.signal,
    });

    if (!response.ok) {
      if (response.status === 404) {
        throw new Error('暂未发布可用的远程版本');
      }
      if (response.status === 403 || response.status === 429) {
        throw new Error('GitHub 接口请求过于频繁，请稍后再试');
      }
      throw new Error(`检查更新失败 (${response.status})`);
    }

    const payload = (await response.json()) as GitHubReleasePayload;
    const release = parseGitHubRelease(payload, currentVersion);
    recordUpdateCheckTime();
    return release;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error('检查更新超时，请检查网络连接');
    }
    if (error instanceof Error && error.message) {
      if (error.message === 'Failed to fetch' || error.name === 'TypeError') {
        throw new Error('网络连接失败，无法访问 GitHub 更新源');
      }
      throw error;
    }
    throw new Error('检查更新失败，请稍后重试');
  } finally {
    window.clearTimeout(timeoutId);
  }
}
