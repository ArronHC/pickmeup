import { describe, it, expect } from 'vitest';
import {
  normalizeOcrText,
  fixOcrCodeArtifacts,
  isNonPickupCodeCandidate,
  extractPackagesFromOcrText,
  extractPackagesFromOcrResult,
} from '../services/ocrService';

describe('ocrService', () => {
  it('规范化全角字符、Unicode 破折号、错别字与断行取件码', () => {
    const raw = '\u200B取 件 玛\n１一５—\n０３O６\n菜 鸟 驿 站（东门店）';
    const normalized = normalizeOcrText(raw);
    expect(normalized).toContain('取件码：1-5-0306');
    expect(normalized).toContain('菜鸟驿站(东门店)');
  });

  it('修复 OCR 常见字符混淆同时保留合法货架字母前缀', () => {
    expect(fixOcrCodeArtifacts('1-5-03O6')).toBe('1-5-0306');
    expect(fixOcrCodeArtifacts('A-12-088')).toBe('A-12-088');
    expect(fixOcrCodeArtifacts('B1-20l5')).toBe('B1-2015');
    expect(fixOcrCodeArtifacts('8392O1')).toBe('839201');
  });

  it('拦截日期、营业时间、400 客服与运单号等伪取件码', () => {
    expect(isNonPickupCodeCandidate('2026-11-30')).toBe(true);
    expect(isNonPickupCodeCandidate('11-30')).toBe(true);
    expect(isNonPickupCodeCandidate('400-811-1111')).toBe(true);
    expect(isNonPickupCodeCandidate('SF1234567890')).toBe(true);
    expect(isNonPickupCodeCandidate('08-22', '营业时间 08:00-22:00')).toBe(true);
    expect(isNonPickupCodeCandidate('1-5-0366')).toBe(false);
    expect(isNonPickupCodeCandidate('A-12-088')).toBe(false);
  });

  it('支持「取件码在上、标签在下」的菜鸟/丰巢卡片排版', () => {
    const cardText = [
      '12:30 5G 88%',
      '东门丰巢快递柜',
      '8392O1',
      '取件码',
      '中通快递',
      '复制取件码',
    ].join('\n');

    const { infos } = extractPackagesFromOcrText(cardText);
    expect(infos).toHaveLength(1);
    expect(infos[0].pickupCode).toBe('839201');
    expect(infos[0].courier).toBe('中通');
    expect(infos[0].location).toContain('丰巢快递柜');
  });

  it('支持无「取件码」标签的菜鸟/驿站卡片与空格/点号分隔段式码', () => {
    const cainiaoCard = [
      '阳光小区东门菜鸟驿站',
      '3·2·1045',
      '圆通速递 运单号 758291038291',
      '营业时间 09:00-21:00',
      '导航去取件',
    ].join('\n');

    const { infos } = extractPackagesFromOcrText(cainiaoCard);
    expect(infos).toHaveLength(1);
    expect(infos[0].pickupCode).toBe('3-2-1045');
    expect(infos[0].courier).toBe('圆通');
    expect(infos[0].location).toBe('阳光小区东门菜鸟驿站');

    const spacedCard = [
      '菜鸟驿站(南门店)',
      '1 5 0366',
      '韵达快递 待取件',
    ].join('\n');
    const spacedRes = extractPackagesFromOcrText(spacedCard);
    expect(spacedRes.infos).toHaveLength(1);
    expect(spacedRes.infos[0].pickupCode).toBe('1-5-0366');
    expect(spacedRes.infos[0].courier).toBe('韵达');
  });

  it('支持单张多包裹列表截屏按卡片独立匹配各自快递与地点（结合大字号行高）', () => {
    const lines = [
      { text: '阳光小区东门菜鸟驿站', left: 20, top: 100, right: 400, bottom: 132, height: 32 },
      { text: '3-2-1045', left: 20, top: 150, right: 260, bottom: 214, height: 64 },
      { text: '圆通速递 758291038291', left: 20, top: 224, right: 360, bottom: 254, height: 30 },
      { text: '北门丰巢快递柜', left: 20, top: 340, right: 320, bottom: 372, height: 32 },
      { text: '839201', left: 20, top: 390, right: 240, bottom: 458, height: 68 },
      { text: '顺丰速运 SF1234567890', left: 20, top: 470, right: 380, bottom: 500, height: 30 },
    ];

    const output = extractPackagesFromOcrResult({
      text: lines.map((l) => l.text).join('\n'),
      blockCount: lines.length,
      imageWidth: 1080,
      imageHeight: 1920,
      lines,
    });

    expect(output.infos).toHaveLength(2);
    expect(output.infos[0]).toMatchObject({
      pickupCode: '3-2-1045',
      courier: '圆通',
      location: '阳光小区东门菜鸟驿站',
    });
    expect(output.infos[1]).toMatchObject({
      pickupCode: '839201',
      courier: '顺丰',
      location: '北门丰巢快递柜',
    });
  });

  it('支持单张截图提取同行多个破折号取件码', () => {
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
    expect(() => extractPackagesFromOcrText('今天天气真好\n2026-11-30\n12:30')).toThrow();
  });

  it('真实案例 1：拼多多待取件（含商品备注、极免错字、JT单号、旗舰店干扰、拼多多驿站与楼栋地址）', () => {
    const pddRealOcr = [
      '帕伊蔓PAREONMOR宠物用… 旗舰店 > 待收货',
      '白卡猫抓板猫窝一体加厚大空间 16.5',
      '耐抓磨椭圆不掉毛猫玩具简约… ×1',
      '浅屿渐层-升级款【加厚白牛卡】,…',
      '7天无理由退货',
      '实付: ¥16.5 (免运费)',
      '更多 申请退款 查看物流 确认收货',
      '新 待取件 取件码11-1-3007 极免速递：快件已由…',
      '探花猫精选店 回头客好店 > 待收货',
      '猫毛梳去底绒去浮毛宠物除毛神 28.9',
      '器狗狗梳毛专用梳子长毛猫咪… ×1',
      '祛浮毛 不伤肤 【旗舰款一键自洁…',
      '7天无理由退货',
      '实付: ¥28.9 (免运费)',
      '更多 申请退款 查看物流 确认收货',
      '新 待取件 取件码5-3-3016 韵达快递：【代收点…',
      '拼多多驿站',
      '导航',
      'B2栋109号',
      '取件码 11-1-3007 >',
      '极免速递: JT5521132247665',
      '今天10:36已按预计时间送达',
      '查看订单详情>',
      '取件码 5-3-3016 >',
      '韵达快递: 465637228363027',
      '今天11:26已按预计时间送达',
      '查看订单详情>',
      '取件码 20-1-3015 >',
      '极免速递: JT9002211441993',
      '今天10:36送达',
      '查看订单详情>',
    ].join('\n');

    const { infos } = extractPackagesFromOcrText(pddRealOcr);
    expect(infos).toHaveLength(3);
    expect(infos[0]).toMatchObject({
      pickupCode: '11-1-3007',
      courier: '极兔',
      location: '拼多多驿站',
      address: 'B2栋109号',
    });
    expect(infos[0].note).toContain('白卡猫抓板');
    expect(infos[0].note).not.toContain('16.5');
    expect(infos[1]).toMatchObject({
      pickupCode: '5-3-3016',
      courier: '韵达',
      location: '拼多多驿站',
      address: 'B2栋109号',
    });
    expect(infos[1].note).toContain('猫毛梳');
    expect(infos[1].note).not.toContain('28.9');
    expect(infos[2]).toMatchObject({
      pickupCode: '20-1-3015',
      courier: '极兔',
      location: '拼多多驿站',
      address: 'B2栋109号',
    });
    expect(infos[2].note).toBeUndefined();
  });

  it('真实案例 2：手机翻拍圆通短信（跨行圆通服务站、无商品信息不误填备注）', () => {
    const yuantongRealOcr = [
      '+86 150 4671 4653 >',
      '短信',
      '昨天下午4:04',
      '【圆通快递】请凭6-2-5888到圆通',
      '服务站领取运单尾号3882包裹,有',
      '问题联系:193859或',
      '1656377',
    ].join('\n');

    const { infos } = extractPackagesFromOcrText(yuantongRealOcr);
    expect(infos).toHaveLength(1);
    expect(infos[0]).toMatchObject({
      pickupCode: '6-2-5888',
      courier: '圆通',
      location: '圆通服务站',
    });
    expect(infos[0].note).toBeUndefined();
  });

  it('支持显式「物品/托寄物/商品名称」标签自动生成备注', () => {
    const sfDetail = [
      '顺丰速运',
      '已存入东门丰巢快递柜',
      '取件码：952710',
      '托寄物：无线蓝牙降噪耳机',
    ].join('\n');
    const { infos } = extractPackagesFromOcrText(sfDetail);
    expect(infos).toHaveLength(1);
    expect(infos[0].pickupCode).toBe('952710');
    expect(infos[0].note).toBe('无线蓝牙降噪耳机');
  });
});
