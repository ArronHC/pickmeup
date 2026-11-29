import { describe, expect, it } from 'vitest';
import {
  compareVersions,
  formatBytes,
  parseGitHubRelease,
  parseVersion,
  sanitizeApkFileName,
  selectApkAsset,
} from '../services/updateService';

describe('updateService', () => {
  it('正确解析带 v 前缀与预发布标识的版本号', () => {
    expect(parseVersion('v1.5.1')).toEqual({
      major: 1,
      minor: 5,
      patch: 1,
      prerelease: [],
    });
    expect(parseVersion('2.0.0-beta.1+build7')).toEqual({
      major: 2,
      minor: 0,
      patch: 0,
      prerelease: ['beta', '1'],
    });
    expect(parseVersion('invalid-tag')).toBeNull();
  });

  it('按 SemVer 规则比较版本号高低', () => {
    expect(compareVersions('v1.5.2', '1.5.1')).toBe(1);
    expect(compareVersions('1.5.1', 'v1.5.1')).toBe(0);
    expect(compareVersions('1.5.0', '1.5.1')).toBe(-1);
    expect(compareVersions('1.10.0', '1.9.9')).toBe(1);
    expect(compareVersions('1.6.0', '1.6.0-rc.1')).toBe(1);
    expect(compareVersions('1.6.0-beta.2', '1.6.0-beta.1')).toBe(1);
  });

  it('优先挑选正式 release APK 附件并过滤非 HTTPS 地址', () => {
    const asset = selectApkAsset([
      {
        name: 'checksums.txt',
        browser_download_url: 'https://github.com/ArronHC/pickmeup/releases/download/v1.5.2/checksums.txt',
        size: 120,
      },
      {
        name: 'app-debug.apk',
        browser_download_url: 'https://github.com/ArronHC/pickmeup/releases/download/v1.5.2/app-debug.apk',
        size: 5_000_000,
      },
      {
        name: 'PickMeUp-1.5.2-release.apk',
        browser_download_url: 'https://github.com/ArronHC/pickmeup/releases/download/v1.5.2/PickMeUp-1.5.2-release.apk',
        size: 12_345_678,
      },
    ]);

    expect(asset).toEqual({
      name: 'PickMeUp-1.5.2-release.apk',
      downloadUrl:
        'https://github.com/ArronHC/pickmeup/releases/download/v1.5.2/PickMeUp-1.5.2-release.apk',
      size: 12_345_678,
    });

    expect(
      selectApkAsset([
        {
          name: 'PickMeUp-1.5.2-release.apk',
          browser_download_url: 'http://insecure.example.com/app.apk',
          size: 1000,
        },
      ])
    ).toBeNull();
  });

  it('正确解析 GitHub Release 载荷并判断是否存在更新', () => {
    const release = parseGitHubRelease(
      {
        tag_name: 'v1.6.0',
        name: 'PickMeUp v1.6.0',
        body: '## 新特性\n- 新增应用内检查更新',
        published_at: '2026-12-01T10:00:00Z',
        html_url: 'https://github.com/ArronHC/pickmeup/releases/tag/v1.6.0',
        assets: [
          {
            name: 'PickMeUp-1.6.0-release.apk',
            browser_download_url:
              'https://github.com/ArronHC/pickmeup/releases/download/v1.6.0/PickMeUp-1.6.0-release.apk',
            size: 10_485_760,
          },
        ],
      },
      '1.5.1'
    );

    expect(release.version).toBe('1.6.0');
    expect(release.hasUpdate).toBe(true);
    expect(release.apkAsset?.name).toBe('PickMeUp-1.6.0-release.apk');

    const sameRelease = parseGitHubRelease(
      {
        tag_name: 'v1.5.1',
        assets: [],
      },
      '1.5.1'
    );
    expect(sameRelease.hasUpdate).toBe(false);
    expect(sameRelease.apkAsset).toBeNull();
  });

  it('格式化字节大小与清理安装包文件名', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(12 * 1024 * 1024)).toBe('12.0 MB');
    expect(sanitizeApkFileName('../evil/PickMeUp 1.6.apk')).toBe('.._evil_PickMeUp_1.6.apk');
    expect(sanitizeApkFileName('PickMeUp-1.6')).toBe('PickMeUp-1.6.apk');
  });
});
