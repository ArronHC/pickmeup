const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const ICONS_DIR = path.join(ROOT, "assets", "icons");
const LOGOS_DIR = path.join(ROOT, "logos");
const NODE = process.execPath;
const BROWSE_JS = "C:\\nvm4w\\nodejs\\node_modules\\browse\\bin\\run.js";

const COURIERS = [
  { name: "\u987A\u4E30", file: "shunfeng.svg", query: "\u987A\u4E30\u5FEB\u9012", keywords: ["\u987A\u4E30", "sf"] },
  { name: "\u4E2D\u901A", file: "zhongtong.svg", query: "\u4E2D\u901A\u5FEB\u9012", keywords: ["\u4E2D\u901A", "zto"] },
  { name: "\u5706\u901A", file: "yuantong.svg", query: "\u5706\u901A\u5FEB\u9012", keywords: ["\u5706\u901A", "yto"] },
  { name: "\u97F5\u8FBE", file: "yunda.svg", query: "\u97F5\u8FBE\u5FEB\u9012", keywords: ["\u97F5\u8FBE", "yunda"] },
  { name: "\u7533\u901A", file: "shentong.svg", query: "\u7533\u901A\u5FEB\u9012", keywords: ["\u7533\u901A", "sto"] },
  { name: "\u6781\u5154", file: "jitu.svg", query: "\u6781\u5154\u5FEB\u9012", keywords: ["\u6781\u5154", "j&t", "jt"] },
  { name: "\u4EAC\u4E1C", file: "jingdong.svg", query: "\u4EAC\u4E1C\u5FEB\u9012", keywords: ["\u4EAC\u4E1C", "jd"] },
  { name: "\u90AE\u653F", file: "youzheng.svg", query: "\u4E2D\u56FD\u90AE\u653F", keywords: ["\u90AE\u653F", "ems"] },
  { name: "\u83DC\u9E1F", file: "cainiao.svg", query: "\u83DC\u9E1F\u9A7F\u7AD9", keywords: ["\u83DC\u9E1F", "cainiao"] },
  { name: "\u4E30\u5DE2", file: "fengchao.svg", query: "\u4E30\u5DE2\u5FEB\u9012\u67DC", keywords: ["\u4E30\u5DE2", "fcbox"] },
  { name: "\u5FB7\u90A6", file: "debang.svg", query: "\u5FB7\u90A6\u5FEB\u9012", keywords: ["\u5FB7\u90A6", "deppon"] }
];

function browse(args, timeoutMs) {
  timeoutMs = timeoutMs || 90000;
  try {
    return execFileSync(NODE, [BROWSE_JS].concat(args), {
      encoding: "utf8",
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 30 * 1024 * 1024
    });
  } catch (error) {
    var stdout = error.stdout ? String(error.stdout) : "";
    var stderr = error.stderr ? String(error.stderr) : "";
    throw new Error(stderr || stdout || error.message);
  }
}

function sleep(ms) {
  var end = Date.now() + ms;
  while (Date.now() < end) {}
}

function parseEval(raw) {
  var lines = String(raw).split(/\r?\n/).map(function (line) {
    return line.trim();
  }).filter(function (line) {
    return line && !line.startsWith("Update available") && !line.startsWith("Run:");
  });
  var jsonText = lines.join("\n");
  var start = jsonText.indexOf("{");
  if (start < 0) throw new Error("no json in eval output");
  var parsed = JSON.parse(jsonText.slice(start));
  return parsed.result != null ? parsed.result : parsed;
}

function cleanSvg(svgHtml) {
  if (!svgHtml || svgHtml.indexOf("<svg") < 0) return null;
  var svg = svgHtml
    .replace(/\sclass="[^"]*"/g, "")
    .replace(/\sstyle="[^"]*"/g, "")
    .replace(/\sp-id="[^"]*"/g, "")
    .replace(/\st="[^"]*"/g, "");
  if (!/xmlns=/.test(svg)) svg = svg.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
  return svg;
}

function buildPickerJs(name, keywords) {
  return [
    "(() => {",
    "  const brandName = " + JSON.stringify(name) + ";",
    "  const keywords = " + JSON.stringify(keywords) + ";",
    "  const items = Array.from(document.querySelectorAll('li[class*=\"J_icon_id_\"]')).filter((el) => el.querySelector('svg'));",
    "  if (!items.length) return { ok: false, reason: 'no-items' };",
    "  const colorless = new Set(['#000','#000000','#111','#111111','#222','#222222','#333','#333333','#444','#444444','#555','#555555','#666','#666666','#999','#999999','#ccc','#cccccc','#ddd','#dddddd','#eee','#eeeeee','#fff','#ffffff','black','white','currentcolor','none']);",
    "  const wrong = /\u5DE5\u5546|\u94F6\u884C|icbc|yibao|\u652F\u4ED8\u5B9D|\u5FAE\u4FE1|\u6DD8\u5B9D|\u5929\u732B|\u7F8E\u56E2|\u997F\u4E86\u4E48|\u6EF4\u6EF4|\u7F51\u6613|\u767E\u5EA6|\u534E\u4E3A|\u5C0F\u7C73|\u62FC\u591A\u591A|\u4EAC\u4E1C\u91D1\u878D|\u4E2D\u56FD\u94F6\u884C|\u5EFA\u8BBE\u94F6\u884C|\u519C\u4E1A\u94F6\u884C|\u62DB\u5546\u94F6\u884C|\u6296\u97F3|\u5FEB\u624B/;",
    "  const scored = items.slice(0, 48).map((el, index) => {",
    "    const text = (el.innerText || '').trim().replace(/\\s+/g, ' ');",
    "    const lower = text.toLowerCase();",
    "    const svg = el.querySelector('svg');",
    "    const viewBox = svg.getAttribute('viewBox') || '';",
    "    const parts = viewBox.split(/\\s+/).map(Number);",
    "    const width = parts.length === 4 ? Math.abs(parts[2]) : 0;",
    "    const height = parts.length === 4 ? Math.abs(parts[3]) : 0;",
    "    const ratio = width > 0 && height > 0 ? width / height : 0;",
    "    const perfectSquare = ratio >= 0.95 && ratio <= 1.05;",
    "    const squareish = ratio >= 0.85 && ratio <= 1.18;",
    "    const fills = Array.from(svg.querySelectorAll('[fill]')).map((node) => (node.getAttribute('fill') || '').toLowerCase()).filter(Boolean);",
    "    const uniqueFills = Array.from(new Set(fills.filter((fill) => fill !== 'none' && fill !== 'currentcolor')));",
    "    const colorful = uniqueFills.some((fill) => !colorless.has(fill));",
    "    const svgLen = (svg.outerHTML || '').length;",
    "    const shapeCount = svg.querySelectorAll('path, circle, rect, polygon').length;",
    "    let score = 0;",
    "    if (perfectSquare) score += 140;",
    "    else if (squareish) score += 90;",
    "    else if (ratio > 0 && ratio < 0.75) score -= 70;",
    "    else if (ratio > 1.35) score -= 90;",
    "    if (colorful) score += 50;",
    "    if (uniqueFills.length >= 2) score += 15;",
    "    if (shapeCount >= 2) score += 8;",
    "    if (index < 6) score += (6 - index);",
    "    if (text.includes(brandName)) score += 100;",
    "    for (const keyword of keywords) {",
    "      if (!keyword) continue;",
    "      if (text.includes(keyword)) score += 45;",
    "      if (lower.includes(String(keyword).toLowerCase())) score += 20;",
    "    }",
    "    if (/logo|\u6807\u5FD7|\u56FE\u6807/i.test(text)) score += 12;",
    "    if (/\u5FEB\u9012|\u901F\u9012|\u901F\u8FD0|\u9A7F\u7AD9|\u67DC/.test(text)) score += 25;",
    "    if (svgLen > 0 && svgLen < 2200) score += 25;",
    "    else if (svgLen < 7000) score += 12;",
    "    if (svgLen > 18000) score -= 45;",
    "    if (width > 1800 || (height > 0 && height < 350)) score -= 55;",
    "    if (wrong.test(text)) score -= 150;",
    "    if (!colorful && squareish) score -= 8;",
    "    return { index, text: text.slice(0, 60), score, colorful, ratio: Number(ratio.toFixed(3)), viewBox, svgLen, svg: svg.outerHTML };",
    "  });",
    "  scored.sort((a, b) => b.score - a.score);",
    "  const squareCandidates = scored.filter((item) => item.ratio >= 0.85 && item.ratio <= 1.18);",
    "  let best = scored[0];",
    "  if (squareCandidates.length) {",
    "    const bestSquare = squareCandidates[0];",
    "    if (!best || best.ratio < 0.85 || best.ratio > 1.18 || bestSquare.score >= best.score - 25) best = bestSquare;",
    "  }",
    "  return {",
    "    ok: true,",
    "    title: best.text,",
    "    score: best.score,",
    "    colorful: best.colorful,",
    "    ratio: best.ratio,",
    "    viewBox: best.viewBox,",
    "    svgLen: best.svgLen,",
    "    svg: best.svg,",
    "    top: scored.slice(0, 6).map((item) => ({ t: item.text, score: item.score, ratio: item.ratio, vb: item.viewBox })),",
    "  };",
    "})()"
  ].join("\n");
}

function downloadOne(entry) {
  var url = "https://www.iconfont.cn/search/index?searchType=icon&q=" + encodeURIComponent(entry.query);
  console.log("=== " + entry.name + " | query=" + entry.query + " ===");
  browse(["open", url, "--local", "--headed", "--timeout", "60000"]);
  sleep(2800);
  try { browse(["wait", "timeout", "1500"]); } catch (e) {}
  var raw = browse(["eval", buildPickerJs(entry.name, entry.keywords)], 45000);
  var result = parseEval(raw);
  if (!result || !result.ok) return { ok: false, reason: (result && result.reason) || "no-result" };
  console.log('  picked: "' + result.title + '" score=' + result.score + " ratio=" + result.ratio + " vb=" + result.viewBox);
  console.log("  top: " + JSON.stringify(result.top));
  var svg = cleanSvg(result.svg);
  if (!svg) return { ok: false, reason: "bad-svg" };
  var content = "<!-- " + entry.name + ' query="' + entry.query + '" title="' + result.title + '" score=' + result.score + " ratio=" + result.ratio + " square-prefer -->\n" + svg;
  fs.writeFileSync(path.join(ICONS_DIR, entry.file), content, "utf8");
  fs.writeFileSync(path.join(LOGOS_DIR, entry.file), content, "utf8");
  return { ok: true, file: entry.file, title: result.title, score: result.score, ratio: result.ratio, bytes: Buffer.byteLength(content, "utf8") };
}

function main() {
  fs.mkdirSync(ICONS_DIR, { recursive: true });
  fs.mkdirSync(LOGOS_DIR, { recursive: true });
  try { browse(["status"]); } catch (e) {
    browse(["open", "about:blank", "--local", "--headed", "--timeout", "60000"]);
  }
  var summary = [];
  for (var i = 0; i < COURIERS.length; i++) {
    var courier = COURIERS[i];
    try {
      var result = downloadOne(courier);
      summary.push(Object.assign({ name: courier.name, query: courier.query }, result));
      console.log(result.ok ? ("  OK " + result.file + " (" + result.bytes + "B)") : ("  FAIL " + result.reason));
    } catch (error) {
      summary.push({ name: courier.name, query: courier.query, ok: false, reason: error.message });
      console.log("  ERROR " + error.message);
    }
  }
  var summaryPath = path.join(LOGOS_DIR, "redownload-square-summary.json");
  fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2), "utf8");
  console.log("----");
  console.log("Saved " + summary.filter(function (item) { return item.ok; }).length + "/" + summary.length);
  console.log(summaryPath);
}

main();
