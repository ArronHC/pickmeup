const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'assets', 'icons');
const LOGOS_DIR = path.join(ROOT, 'logos');
const BROWSE_JS = 'C:\\nvm4w\\nodejs\\node_modules\\browse\\bin\\run.js';
const NODE = process.execPath;

const COURIERS = [
  { name: '顺丰', file: 'shunfeng.svg', queries: ['顺丰logo', '顺丰速运'] },
  { name: '中通', file: 'zhongtong.svg', queries: ['中通logo', '中通快递'] },
  { name: '圆通', file: 'yuantong.svg', queries: ['圆通logo', '圆通速递'] },
  { name: '韵达', file: 'yunda.svg', queries: ['韵达logo', '韵达快递'] },
  { name: '申通', file: 'shentong.svg', queries: ['申通logo', '申通快递'] },
  { name: '极兔', file: 'jitu.svg', queries: ['极兔logo', '极兔速递'] },
  { name: '京东', file: 'jingdong.svg', queries: ['京东快递logo', '京东logo'] },
  { name: '邮政', file: 'youzheng.svg', queries: ['中国邮政logo', 'EMS logo'] },
  { name: '菜鸟', file: 'cainiao.svg', queries: ['菜鸟驿站logo', '菜鸟logo'] },
  { name: '丰巢', file: 'fengchao.svg', queries: ['丰巢logo', '丰巢快递柜'] },
  { name: '德邦', file: 'debang.svg', queries: ['德邦logo', '德邦快递'] },
];

const APP_LOGO = {
  name: 'app',
  file: 'app-logo.svg',
  queries: ['快递包裹', '包裹icon', '快递柜'],
};

function browse(args, timeoutMs = 60000) {
  try {
    return execFileSync(NODE, [BROWSE_JS, ...args], {
      encoding: 'utf8',
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 20 * 1024 * 1024,
    });
  } catch (error) {
    const stdout = error.stdout ? String(error.stdout) : '';
    const stderr = error.stderr ? String(error.stderr) : '';
    throw new Error(`browse ${args.join(' ')} failed: ${stderr || stdout || error.message}`);
  }
}

function sleep(ms) {
  const endTime = Date.now() + ms;
  while (Date.now() < endTime) {}
}

function parseEvalResult(raw) {
  const lines = String(raw)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => !line.startsWith('Update available') && !line.startsWith('Run:'));
  const parsed = JSON.parse(lines.join('\n'));
  if (parsed && typeof parsed.result === 'string') {
    try { return JSON.parse(parsed.result); } catch { return parsed.result; }
  }
  return parsed.result ?? parsed;
}

function cleanSvg(svgHtml) {
  if (!svgHtml || !svgHtml.includes('<svg')) return null;
  let svg = svgHtml
    .replace(/\sclass="[^"]*"/g, '')
    .replace(/\sstyle="[^"]*"/g, '')
    .replace(/\sp-id="[^"]*"/g, '')
    .replace(/\st="[^"]*"/g, '');
  if (!/xmlns=/.test(svg)) svg = svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  if (!/viewBox=/.test(svg)) svg = svg.replace('<svg', '<svg viewBox="0 0 1024 1024"');
  return svg;
}

function buildExtractJs(keywords) {
  return `
(() => {
  const keywords = ${JSON.stringify(keywords)};
  const items = Array.from(document.querySelectorAll('li[class*="J_icon_id_"]')).filter((el) => el.querySelector('svg'));
  if (!items.length) return JSON.stringify({ ok: false, reason: 'no-items', total: 0 });
  const scored = items.map((el, index) => {
    const text = (el.innerText || '').trim().replace(/\\s+/g, ' ');
    const lower = text.toLowerCase();
    const svg = el.querySelector('svg');
    const fills = Array.from(svg.querySelectorAll('[fill]')).map((n) => (n.getAttribute('fill') || '').toLowerCase()).filter(Boolean);
    const uniqueFills = Array.from(new Set(fills.filter((f) => f !== 'none' && f !== 'currentcolor')));
    const colorless = new Set(['#000','#000000','#111','#111111','#222','#222222','#333','#333333','#666','#666666','#999','#999999','#ccc','#cccccc','#ffffff','#fff','black','white']);
    const colorful = uniqueFills.some((f) => !colorless.has(f));
    let score = 0;
    if (colorful) score += 50;
    if (uniqueFills.length >= 2) score += 20;
    if (uniqueFills.length >= 3) score += 10;
    if (svg.querySelectorAll('path').length >= 2) score += 5;
    if (index < 3) score += 3 - index;
    for (const keyword of keywords) {
      if (text.includes(keyword)) score += 40;
      if (lower.includes(String(keyword).toLowerCase())) score += 10;
    }
    if (/工商|银行|icbc|yibao|支付宝|微信|淘宝|天猫/.test(text)) score -= 80;
    return { index, text, score, colorful, fillCount: uniqueFills.length, svg: svg.outerHTML };
  });
  scored.sort((a, b) => b.score - a.score);
  const best = scored[0];
  return JSON.stringify({
    ok: true,
    title: best.text.slice(0, 80),
    score: best.score,
    colorful: best.colorful,
    fillCount: best.fillCount,
    candidates: scored.slice(0, 5).map(({ index, text, score, colorful, fillCount }) => ({ index, text: text.slice(0, 40), score, colorful, fillCount })),
    svg: best.svg,
  });
})()
`;
}

function downloadOne(entry) {
  let bestResult = null;
  for (const query of entry.queries) {
    const url = `https://www.iconfont.cn/search/index?searchType=icon&q=${encodeURIComponent(query)}`;
    console.log('  search: ' + query);
    browse(['open', url, '--local', '--headed', '--timeout', '60000']);
    sleep(2500);
    try { browse(['wait', 'timeout', '1500']); } catch {}
    const raw = browse(['eval', buildExtractJs([entry.name, ...entry.queries, 'logo', '快递'])], 30000);
    const result = parseEvalResult(raw);
    if (!result || !result.ok) { console.log('    no items'); continue; }
    console.log(`    best="${result.title}" score=${result.score} colorful=${result.colorful}`);
    if (!bestResult || result.score > bestResult.score) bestResult = { ...result, query };
    if (result.score >= 90 && result.colorful) break;
  }
  if (!bestResult) return { ok: false, reason: 'no-result' };
  const svg = cleanSvg(bestResult.svg);
  if (!svg) return { ok: false, reason: 'bad-svg' };
  const content = `<!-- ${entry.name} from iconfont query="${bestResult.query}" title="${bestResult.title}" score=${bestResult.score} -->\n` + svg;
  fs.writeFileSync(path.join(OUT_DIR, entry.file), content, 'utf8');
  fs.writeFileSync(path.join(LOGOS_DIR, entry.file), content, 'utf8');
  return { ok: true, file: entry.file, title: bestResult.title, score: bestResult.score, query: bestResult.query, bytes: Buffer.byteLength(content, 'utf8') };
}

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.mkdirSync(LOGOS_DIR, { recursive: true });
  try { browse(['status']); } catch { browse(['open', 'about:blank', '--local', '--headed', '--timeout', '60000']); }
  const results = [];
  for (const courier of COURIERS) {
    console.log('=== ' + courier.name + ' ===');
    try {
      const result = downloadOne(courier);
      results.push({ name: courier.name, ...result });
      console.log(result.ok ? `OK ${courier.file} (${result.bytes}B)` : `FAIL ${courier.name}: ${result.reason}`);
    } catch (error) {
      results.push({ name: courier.name, ok: false, reason: error.message });
      console.log('ERROR ' + courier.name + ': ' + error.message);
    }
  }
  console.log('=== app logo ===');
  try {
    const result = downloadOne(APP_LOGO);
    results.push({ name: 'app', ...result });
    if (result.ok) fs.copyFileSync(path.join(OUT_DIR, APP_LOGO.file), path.join(ROOT, 'public', 'logo.svg'));
    console.log(result.ok ? 'OK app logo' : 'FAIL app: ' + result.reason);
  } catch (error) {
    results.push({ name: 'app', ok: false, reason: error.message });
    console.log('ERROR app: ' + error.message);
  }
  const summaryPath = path.join(LOGOS_DIR, 'download-summary.json');
  fs.writeFileSync(summaryPath, JSON.stringify(results, null, 2), 'utf8');
  console.log('----');
  console.log('Saved ' + results.filter((i) => i.ok).length + '/' + results.length);
  console.log(summaryPath);
}
main();