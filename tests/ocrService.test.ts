import { describe, it, expect } from 'vitest';
import {
  normalizeOcrText,
  convertTraditionalToSimplified,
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

  it('将 ML Kit 误输出的常见繁体字统一转换为简体中文', () => {
    const trad = '【驛小哥】您的快遞韻達，已到大連理工大學(開發區校區)，可憑K-3-2479到店SF自營提取。';
    const simp = convertTraditionalToSimplified(trad);
    expect(simp).toBe('【驿小哥】您的快递韵达，已到大连理工大学(开发区校区)，可凭K-3-2479到店SF自营提取。');
  });

  it('真实案例 3：多条驿小哥短信截屏（含 K 字母前缀码、繁体字、跨行地点与 SF自营不覆盖中通/申通）', () => {
    const yixiaogeMultiSms = [
      '短信/彩信',
      '10月21日星期三',
      '【驛小哥】您好，您的中通快遞4306',
      '已到大連理工大學(開發區校區)，可憑',
      '11-4306到店SF自營大連理工大學開',
      '發區店提取。',
      '下午2:49 2',
      '11月4日星期三',
      '【驿小哥】您的快递的达，已到大连理',
      '工大学(开发区校区)，凭10-1-2334免',
      '费取，如有疑问可到店咨询，谢谢',
      '下午1:12 2',
      '11月26日星期四',
      '【驿小哥】您好，您的申通快递2479',
      '已到大连理工大学(开发区校区)，可凭',
      'K-3-2479到店SF自营大连理工大学开',
      '发区店提取。',
      '中午11:30 2',
    ].join('\n');

    const { infos, normalizedText } = extractPackagesFromOcrText(yixiaogeMultiSms);
    expect(normalizedText).not.toMatch(/[驛遞連學開發區營憑]/);
    expect(infos).toHaveLength(3);
    expect(infos[0]).toMatchObject({
      pickupCode: '11-4306',
      courier: '中通',
      location: 'SF自营大连理工大学开发区店',
    });
    expect(infos[1]).toMatchObject({
      pickupCode: '10-1-2334',
      courier: '韵达',
      location: '大连理工大学(开发区校区)',
    });
    expect(infos[2]).toMatchObject({
      pickupCode: 'K-3-2479',
      courier: '申通',
      location: 'SF自营大连理工大学开发区店',
    });
  });

  it('繁简对照表不误伤常见简体汉字（防止奇偶错位乱码）', () => {
    const sample = '玩具一键自洁保障一体同护猫抓板快递柜取件码';
    expect(convertTraditionalToSimplified(sample)).toBe(sample);
  });

  it('真实案例 4：兔喜生活中通短信（免喜/靖到错字、无驿站后缀地点「化大美食广场中通」）', () => {
    const dl1Ocr = [
      '11:05',
      '1065571007553480',
      '短信',
      '今天 10:48',
      '【免喜生活】中通快递',
      '75700101488363靖到化大美食广场',
      '中通凭 10-1-1061领取营业时间早9',
      '点半到晚6点17696666416',
    ].join('\n');

    const { infos } = extractPackagesFromOcrText(dl1Ocr);
    expect(infos).toHaveLength(1);
    expect(infos[0]).toMatchObject({
      pickupCode: '10-1-1061',
      courier: '中通',
      location: '化大美食广场中通',
    });
  });

  it('真实案例 5：丰巢双条短信（『』引号包裹纯数字码、取件牛码错字、丰巢/智能柜后缀与 EMS 识别）', () => {
    const dl2Ocr = [
      '短信/彩信',
      '4月22日星期三',
      '【丰巢】请凭取件码『39315913』',
      '至奥林匹克小区大门口丰智美能柜取',
      'EMS的包裏。非常时期建议使用扫',
      '码取件,减少接触更安全~',
      '下午4:18 0',
      '|今天星期日',
      '【丰巢】您的包裹即将超过12',
      '小时免费保管期,超时后0.5元/',
      '12小时,3元封顶,靖凭取件牛码',
      '『99361386』 至奥林匹克小区大门',
      '口丰智巢能柜及时取出哦~',
      '半夜12:25 0',
    ].join('\n');

    const { infos } = extractPackagesFromOcrText(dl2Ocr);
    expect(infos).toHaveLength(2);
    expect(infos[0]).toMatchObject({
      pickupCode: '39315913',
      courier: '邮政',
      location: '奥林匹克小区大门口丰智美能柜',
    });
    expect(infos[1]).toMatchObject({
      pickupCode: '99361386',
      courier: '丰巢',
      location: '奥林匹克小区大门口丰智巢能柜',
    });
  });

  it('真实案例 6：丰巢韵达短信（跨行取件码与「至…丰巢柜取韵达快递包裹」）', () => {
    const dl3Ocr = [
      '短信/彩信',
      '9月24日星期四',
      '【丰巢】凭取件码',
      '23727788至旭辉御府6',
      '号楼旁丰巢柜取韵达快',
      '递包裏。有疑问联系快',
      '递员15605735959',
      '下午1:23 B',
    ].join('\n');

    const { infos } = extractPackagesFromOcrText(dl3Ocr);
    expect(infos).toHaveLength(1);
    expect(infos[0]).toMatchObject({
      pickupCode: '23727788',
      courier: '韵达',
      location: '旭辉御府6号楼旁丰巢柜',
    });
  });

  it('真实案例 7：退货上门取件截图（4位纯数字码、跨行寄件地址与左竖线清洗、拒收邮政不覆盖京东）', () => {
    const dl4Ocr = [
      '退货详惰',
      '等待快递员上门取件',
      '已分配京东快递快递为你提供服务,请等待快',
      '递员上门取件,快递员揽件成功后预计可板速',
      '退軟',
      '4月8日(明天)10:00-11:00 京东快递上门',
      '取件,靖在快递员上门后出示',
      '取件码7924',
      '我的寄件地址:王伟 15936255818 河南省郑',
      '|州市中原区沟赵乡绿梅街南侧枣陈阳光城',
      '商家退货说明:亲亲已经同意了您的退换货申',
      '哦)拒收邮政以及一切到付件拒收邮政',
    ].join('\n');

    const { infos } = extractPackagesFromOcrText(dl4Ocr);
    expect(infos).toHaveLength(1);
    expect(infos[0]).toMatchObject({
      pickupCode: '7924',
      courier: '京东',
      location: '上门取件',
      address: '河南省郑州市中原区沟赵乡绿梅街南侧枣陈阳光城',
    });
  });

  it('二维空间卡片聚类 + 槽位打分：不同间隙的卡片与双栏截图互不串行', () => {
    const lines = [
      // 卡片 1（左侧栏上方）
      { text: '东门菜鸟驿站', left: 30, top: 80, right: 260, bottom: 112, height: 32 },
      { text: '取件码 8-2-1044', left: 30, top: 122, right: 300, bottom: 164, height: 42 },
      { text: '顺丰速运 SF1002003004', left: 30, top: 174, right: 340, bottom: 204, height: 30 },
      // 明显垂直间隙 -> 卡片 2（无显式“取件码”字样，靠段式码 + 独立地点打分）
      { text: '南门丰巢柜', left: 30, top: 360, right: 220, bottom: 392, height: 32 },
      { text: '918273', left: 30, top: 404, right: 210, bottom: 468, height: 64 },
      { text: '中通快递', left: 30, top: 478, right: 180, bottom: 508, height: 30 },
      // 双栏换栏（top 回跳）-> 右栏卡片 3
      { text: '北门兔喜生活驿站', left: 560, top: 90, right: 860, bottom: 122, height: 32 },
      { text: 'A-12-088', left: 560, top: 136, right: 780, bottom: 184, height: 48 },
      { text: '韵达快递', left: 560, top: 194, right: 720, bottom: 224, height: 30 },
    ];

    const { infos } = extractPackagesFromOcrResult({
      text: lines.map((l) => l.text).join('\n'),
      blockCount: lines.length,
      imageWidth: 1080,
      imageHeight: 1920,
      lines,
    });

    expect(infos).toHaveLength(3);
    expect(infos[0]).toMatchObject({
      pickupCode: '8-2-1044',
      courier: '顺丰',
      location: '东门菜鸟驿站',
    });
    expect(infos[1]).toMatchObject({
      pickupCode: '918273',
      courier: '中通',
      location: '南门丰巢柜',
    });
    expect(infos[2]).toMatchObject({
      pickupCode: 'A-12-088',
      courier: '韵达',
      location: '北门兔喜生活驿站',
    });
  });

  it('真实案例 8：淘宝/天猫物流详情页（拦截粘连时间10-2610:14与打码手机86-186****9280、圆通不被菜鸟覆盖、提取无标签地址与下方商品备注）', () => {
    const lines = [
      { text: '已放入菜鸟驿站', left: 538, top: 438, right: 788, bottom: 483, height: 45 },
      { text: '距收货地1.1公里', left: 535, top: 493, right: 765, bottom: 534, height: 41 },
      { text: '圆通速递YT7651877599773 复制 打电话', left: 95, top: 676, right: 877, bottom: 718, height: 42 },
      { text: '待取件10-2610:14', left: 92, top: 757, right: 415, bottom: 802, height: 45 },
      { text: '天津中医药大学新校区菜鸟驿站', left: 119, top: 842, right: 610, bottom: 887, height: 45 },
      { text: '天津市静海县杨城庄天津中医药大学新校区', left: 120, top: 897, right: 682, bottom: 934, height: 37 },
      { text: '取件码3 347-3-1315 复制', left: 118, top: 954, right: 663, bottom: 1018, height: 64 },
      { text: '查看更多物流明细', left: 96, top: 1093, right: 368, bottom: 1134, height: 41 },
      { text: '送至鄱阳湖路10号天津中医药大学新校区菜鸟', left: 95, top: 1192, right: 851, bottom: 1238, height: 46 },
      { text: '驿站', left: 94, top: 1235, right: 187, bottom: 1285, height: 50 },
      { text: '于瑞86-186****9280 0号码保护中取件出示虚拟号>', left: 94, top: 1297, right: 772, bottom: 1338, height: 41 },
      { text: '天猫Oristaco旗舰店>', left: 29, top: 1460, right: 400, bottom: 1505, height: 45 },
      { text: '一二和布布小熊帽儿耳机包硅.. ￥46.1', left: 252, top: 1540, right: 878, bottom: 1585, height: 45 },
      { text: '憨憨小骑士【拆盒确认】', left: 251, top: 1594, right: 592, bottom: 1636, height: 42 },
      { text: '退货宝大促价保不支持7天无理由 x1', left: 250, top: 1651, right: 872, bottom: 1690, height: 39 },
      { text: '查看全部订单信息', left: 303, top: 1744, right: 605, bottom: 1785, height: 41 },
    ];

    const { infos } = extractPackagesFromOcrResult({
      text: lines.map((l) => l.text).join('\n'),
      blockCount: lines.length,
      imageWidth: 906,
      imageHeight: 2048,
      lines,
    });

    expect(infos).toHaveLength(1);
    expect(infos[0]).toMatchObject({
      pickupCode: '347-3-1315',
      courier: '圆通',
      location: '天津中医药大学新校区菜鸟驿站',
      address: '天津市静海县杨城庄天津中医药大学新校区',
      note: '一二和布布小熊帽儿耳机包硅…',
    });
  });
});
