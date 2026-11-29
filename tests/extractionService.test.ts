import { describe, it, expect } from 'vitest';
import { extractInfosFromTextSync, extractInfoFromTextSync } from '../services/extractionService';
import { isLikelyPickupMessage, normalizePickupCode } from '../services/pickupTextRules';
import { detectCourierName } from '../services/courierIcons';

describe('extractionService & pickupTextRules', () => {
  it('正确识别黄金样例 T1 顺丰与 T2 极兔（不被 SF自营 覆盖）', () => {
    const t1 =
      '【驿小哥】您好，您的顺丰快递0366已到大连理工大学(开发区校区)，可凭1-5-0366到店SF自营大连理工大学开发区店提取。';
    const t2 =
      '【驿小哥】您好，您的极兔快递6154已到大连理工大学(开发区校区)，可凭5-1-1-6154到店SF自营大连理工大学开发区店提取。';

    const info1 = extractInfoFromTextSync(t1);
    expect(info1.pickupCode).toBe('1-5-0366');
    expect(info1.courier).toBe('顺丰');
    expect(info1.location).toContain('SF自营');

    const info2 = extractInfoFromTextSync(t2);
    expect(info2.pickupCode).toBe('5-1-1-6154');
    expect(info2.courier).toBe('极兔');
  });

  it('支持明确标签的 4-8 位纯数字取件码，但拒绝运营商号与无标签尾号', () => {
    const fcSms = '【丰巢】您的包裹已存入东门丰巢快递柜，请凭取件码839201取件。';
    const info = extractInfoFromTextSync(fcSms);
    expect(info.pickupCode).toBe('839201');
    expect(info.courier).toBe('丰巢');

    const trailingOnly = '【顺丰】您的快递0366已到驿站，请尽快领取。';
    expect(() => extractInfoFromTextSync(trailingOnly)).toThrow();
  });

  it('支持全角连字符与空格规范化', () => {
    expect(normalizePickupCode(' 1 － 5 － 0366 ')).toBe('1-5-0366');
    const sms = '【菜鸟驿站】已到阳光小区菜鸟驿站，取件码：2 － 14 － 0981';
    const info = extractInfoFromTextSync(sms);
    expect(info.pickupCode).toBe('2-14-0981');
    expect(info.courier).toBe('菜鸟');
  });

  it('支持单条短信提取多个取件码', () => {
    const multiSms =
      '【菜鸟驿站】您有2个包裹已存入阳光花园菜鸟驿站，取件码：1-2-0011、1-2-0012，请及时领取。';
    const infos = extractInfosFromTextSync(multiSms);
    expect(infos).toHaveLength(2);
    expect(infos.map((item) => item.pickupCode)).toEqual(['1-2-0011', '1-2-0012']);
    expect(infos[0].courier).toBe('菜鸟');
    expect(infos[0].location).toContain('菜鸟驿站');
  });

  it('拦截在途提醒与话费账单短信', () => {
    const inTransit = '【顺丰】您的快递单号 SF1234567890123 即将送达，快到了，请保持电话畅通。';
    const telecomBill = '【中国移动】您的话费账单已出，本月消费100.86元，发送10086查询。';
    expect(isLikelyPickupMessage(inTransit)).toBe(false);
    expect(isLikelyPickupMessage(telecomBill)).toBe(false);
  });

  it('支持结合 senderHint 识别快递商，且代收平台不覆盖明确承运商', () => {
    const sms = '您的包裹已到小区驿站，取件码：A-12-088';
    const info = extractInfoFromTextSync(sms, { senderHint: 'ZTO中通' });
    expect(info.courier).toBe('中通');
    expect(detectCourierName('', undefined, '兔喜生活驿站')).toBe('兔喜');

    const fcZhongtong =
      '【丰巢】您的中通包裹已存入东门丰巢快递柜，取件码839201，请尽快凭码取件。';
    const infoZt = extractInfoFromTextSync(fcZhongtong);
    expect(infoZt.pickupCode).toBe('839201');
    expect(infoZt.courier).toBe('中通');
  });
});
