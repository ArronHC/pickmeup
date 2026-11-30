import { describe, it, expect, beforeEach } from 'vitest';
import {
  normalizeOcrText,
  extractPackagesFromOcrText,
  getOcrAutoDeletePreference,
  setOcrAutoDeletePreference,
} from '../services/ocrService';

describe('ocrService', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => {
          store.set(key, value);
        },
        removeItem: (key: string) => {
          store.delete(key);
        },
      },
      configurable: true,
    });
  });

  it('规范化全角字符、Unicode 破折号与断行取件码', () => {
    const raw = '\u200B取件码\n１－５—\n０３６６\n菜鸟驿站（东门店）';
    const normalized = normalizeOcrText(raw);
    expect(normalized).toContain('取件码：1-5-0366');
    expect(normalized).toContain('菜鸟驿站（东门店）');
  });

  it('从多行截图 OCR 文本中提取取件码、驿站与快递品牌', () => {
    const screenshotText = [
      '12:30 5G',
      '【丰巢】您的中通快递已存入',
      '东门丰巢快递柜',
      '取件码',
      '８３９２０１',
      '复制取件码',
    ].join('\n');

    const { infos } = extractPackagesFromOcrText(screenshotText);
    expect(infos).toHaveLength(1);
    expect(infos[0].pickupCode).toBe('839201');
    expect(infos[0].courier).toBe('中通');
    expect(infos[0].location).toContain('丰巢快递柜');
  });

  it('支持单张截图提取多个断行/破折号取件码', () => {
    const multiScreenshot = [
      '菜鸟驿站',
      '您有 2 个包裹已到阳光小区菜鸟驿站',
      '取件码：1–2–0011、1—2—0012',
    ].join('\n');

    const { infos } = extractPackagesFromOcrText(multiScreenshot);
    expect(infos).toHaveLength(2);
    expect(infos.map((item) => item.pickupCode)).toEqual(['1-2-0011', '1-2-0012']);
    expect(infos[0].courier).toBe('菜鸟');
  });

  it('无明确品牌标识的通用取件文本不会误标为丰巢', () => {
    const genericText = '您的包裹已到东门兔喜生活驿站，取件码：8-1-5566';
    const { infos } = extractPackagesFromOcrText(genericText);
    expect(infos).toHaveLength(1);
    expect(infos[0].pickupCode).toBe('8-1-5566');
    expect(infos[0].courier).toBe('兔喜');
  });

  it('空文本或非取件截图会抛出明确错误', () => {
    expect(() => extractPackagesFromOcrText('   \n  ')).toThrow('图片中未识别到文字');
    expect(() => extractPackagesFromOcrText('今天天气真好\n12:30')).toThrow();
  });

  it('自动删除原图开关默认开启并支持持久化切换', () => {
    expect(getOcrAutoDeletePreference()).toBe(true);
    setOcrAutoDeletePreference(false);
    expect(getOcrAutoDeletePreference()).toBe(false);
    setOcrAutoDeletePreference(true);
    expect(getOcrAutoDeletePreference()).toBe(true);
  });
});
