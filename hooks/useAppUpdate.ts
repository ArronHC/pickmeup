import { useState, useEffect, useCallback, useRef } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { PluginListenerHandle } from '@capacitor/core';
import { isNativePlatform } from '../services/smsService';
import {
  AUTO_CHECK_COOLDOWN_MS,
  AppUpdatePlugin,
  DownloadProgressEvent,
  GITHUB_RELEASES_PAGE_URL,
  ReleaseInfo,
  fetchLatestRelease,
  getBundledAppVersion,
  getCurrentAppVersion,
  getIgnoredUpdateVersion,
  getLastUpdateCheckTime,
  sanitizeApkFileName,
  setIgnoredUpdateVersion,
} from '../services/updateService';

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'needs-permission'
  | 'installing'
  | 'error';

export function useAppUpdate() {
  const [isNative] = useState(() => isNativePlatform());
  const [currentVersion, setCurrentVersion] = useState<string>(() => getBundledAppVersion());
  const [status, setStatus] = useState<UpdateStatus>('idle');
  const [releaseInfo, setReleaseInfo] = useState<ReleaseInfo | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<DownloadProgressEvent | null>(null);
  const [hasCachedApk, setHasCachedApk] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState<number>(() => getLastUpdateCheckTime());
  const [bannerDismissed, setBannerDismissed] = useState(false);

  const checkLockRef = useRef(false);
  const statusRef = useRef<UpdateStatus>(status);
  statusRef.current = status;

  useEffect(() => {
    let active = true;
    void getCurrentAppVersion().then((version) => {
      if (active) {
        setCurrentVersion(version);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const refreshCachedApkFlag = useCallback(
    async (release: ReleaseInfo | null): Promise<boolean> => {
      if (!isNative || !release?.apkAsset) {
        setHasCachedApk(false);
        return false;
      }

      try {
        const res = await AppUpdatePlugin.hasDownloadedApk({
          fileName: sanitizeApkFileName(release.apkAsset.name),
          expectedSize: release.apkAsset.size,
        });
        const cached = Boolean(res?.exists);
        setHasCachedApk(cached);
        return cached;
      } catch {
        setHasCachedApk(false);
        return false;
      }
    },
    [isNative]
  );

  const checkForUpdates = useCallback(
    async (options?: { manual?: boolean }) => {
      const manual = Boolean(options?.manual);
      if (checkLockRef.current) return;
      if (statusRef.current === 'downloading' || statusRef.current === 'installing') {
        return;
      }

      if (!manual) {
        const lastCheck = getLastUpdateCheckTime();
        if (lastCheck > 0 && Date.now() - lastCheck < AUTO_CHECK_COOLDOWN_MS) {
          return;
        }
      }

      checkLockRef.current = true;
      if (manual) {
        setStatus('checking');
        setErrorMessage(null);
      }

      try {
        const resolvedVersion = await getCurrentAppVersion();
        setCurrentVersion(resolvedVersion);

        const release = await fetchLatestRelease(resolvedVersion);
        setLastCheckedAt(Date.now());
        setReleaseInfo(release);

        if (release.hasUpdate) {
          await refreshCachedApkFlag(release);
          const ignoredVersion = getIgnoredUpdateVersion();
          if (manual || ignoredVersion !== release.version) {
            setBannerDismissed(false);
          } else {
            setBannerDismissed(true);
          }
          setStatus('available');
        } else {
          setHasCachedApk(false);
          setStatus('up-to-date');
        }
      } catch (error) {
        if (manual) {
          setErrorMessage(error instanceof Error ? error.message : '检查更新失败');
          setStatus('error');
        }
      } finally {
        checkLockRef.current = false;
      }
    },
    [refreshCachedApkFlag]
  );

  // 启动后延迟静默检查更新，避免阻塞首屏渲染与短信同步
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void checkForUpdates({ manual: false });
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [checkForUpdates]);

  const installDownloadedApk = useCallback(async () => {
    if (!isNative || !releaseInfo?.apkAsset) return;

    setErrorMessage(null);
    try {
      const result = await AppUpdatePlugin.installDownloadedApk({
        fileName: sanitizeApkFileName(releaseInfo.apkAsset.name),
        expectedSize: releaseInfo.apkAsset.size,
      });

      if (result.status === 'needs_permission') {
        setHasCachedApk(true);
        setStatus('needs-permission');
      } else {
        setHasCachedApk(true);
        setStatus('installing');
      }
    } catch (error) {
      setHasCachedApk(false);
      setErrorMessage(error instanceof Error ? error.message : '无法调起系统安装器');
      setStatus('error');
    }
  }, [isNative, releaseInfo]);

  // 用户跳转系统设置授权「安装未知应用」后返回应用时，自动检测并继续安装
  useEffect(() => {
    if (!isNative || status !== 'needs-permission') {
      return;
    }

    let removed = false;
    let handle: PluginListenerHandle | null = null;

    void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      if (!isActive || statusRef.current !== 'needs-permission') {
        return;
      }
      void AppUpdatePlugin.getInstallPermissionStatus()
        .then((perm) => {
          if (perm?.granted) {
            void installDownloadedApk();
          }
        })
        .catch(() => {
          // 忽略权限查询异常
        });
    }).then((listener) => {
      if (removed) {
        void listener.remove();
      } else {
        handle = listener;
      }
    });

    return () => {
      removed = true;
      if (handle) {
        void handle.remove();
      }
    };
  }, [isNative, status, installDownloadedApk]);

  const startInAppUpdate = useCallback(async () => {
    if (!releaseInfo) return;

    if (!isNative || !releaseInfo.apkAsset) {
      const targetUrl = releaseInfo.apkAsset?.downloadUrl || releaseInfo.htmlUrl || GITHUB_RELEASES_PAGE_URL;
      window.open(targetUrl, '_blank', 'noopener,noreferrer');
      return;
    }

    const apkAsset = releaseInfo.apkAsset;
    const fileName = sanitizeApkFileName(apkAsset.name);
    setErrorMessage(null);

    if (hasCachedApk) {
      await installDownloadedApk();
      return;
    }

    setStatus('downloading');
    setDownloadProgress({
      downloadedBytes: 0,
      totalBytes: apkAsset.size,
      progress: 0,
    });

    let progressListener: PluginListenerHandle | null = null;
    try {
      progressListener = await AppUpdatePlugin.addListener('downloadProgress', (event) => {
        setDownloadProgress(event);
      });

      const result = await AppUpdatePlugin.downloadAndInstallApk({
        url: apkAsset.downloadUrl,
        fileName,
        expectedSize: apkAsset.size,
        autoInstall: true,
      });

      if (result.status === 'cancelled') {
        setDownloadProgress(null);
        setStatus('available');
        return;
      }

      setHasCachedApk(true);
      setDownloadProgress(null);

      if (result.status === 'needs_permission') {
        setStatus('needs-permission');
      } else if (result.status === 'downloaded') {
        setStatus('downloaded');
      } else {
        setStatus('installing');
      }
    } catch (error) {
      setDownloadProgress(null);
      setErrorMessage(error instanceof Error ? error.message : '下载更新失败');
      setStatus('error');
    } finally {
      if (progressListener) {
        void progressListener.remove();
      }
    }
  }, [hasCachedApk, installDownloadedApk, isNative, releaseInfo]);

  const cancelDownload = useCallback(async () => {
    if (!isNative) return;
    try {
      await AppUpdatePlugin.cancelDownload();
    } catch {
      // 忽略取消异常
    }
  }, [isNative]);

  const openInstallPermissionSettings = useCallback(async () => {
    if (!isNative) return;
    try {
      await AppUpdatePlugin.openInstallPermissionSettings();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '无法打开权限设置');
      setStatus('error');
    }
  }, [isNative]);

  const openReleasePage = useCallback(() => {
    const targetUrl = releaseInfo?.htmlUrl || GITHUB_RELEASES_PAGE_URL;
    window.open(targetUrl, '_blank', 'noopener,noreferrer');
  }, [releaseInfo]);

  const ignoreCurrentVersion = useCallback(() => {
    if (releaseInfo?.version) {
      setIgnoredUpdateVersion(releaseInfo.version);
    }
    setBannerDismissed(true);
  }, [releaseInfo]);

  const dismissBanner = useCallback(() => {
    setBannerDismissed(true);
  }, []);

  const hasAvailableUpdate = Boolean(releaseInfo?.hasUpdate);
  const showUpdateBanner =
    hasAvailableUpdate &&
    !bannerDismissed &&
    status !== 'up-to-date' &&
    Boolean(releaseInfo && getIgnoredUpdateVersion() !== releaseInfo.version);

  return {
    isNative,
    currentVersion,
    status,
    releaseInfo,
    errorMessage,
    downloadProgress,
    hasCachedApk,
    lastCheckedAt,
    hasAvailableUpdate,
    showUpdateBanner,
    checkForUpdates,
    startInAppUpdate,
    installDownloadedApk,
    cancelDownload,
    openInstallPermissionSettings,
    openReleasePage,
    ignoreCurrentVersion,
    dismissBanner,
  };
}
