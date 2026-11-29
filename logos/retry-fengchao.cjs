const {execFileSync}=require('child_process');
const fs=require('fs');
const NODE=process.execPath;
const BROWSE='C:\\nvm4w\\nodejs\\node_modules\\browse\\bin\\run.js';
function browse(args){return execFileSync(NODE,[BROWSE,...args],{encoding:'utf8',timeout:90000,windowsHide:true,maxBuffer:30*1024*1024});}
function sleep(ms){const e=Date.now()+ms;while(Date.now()<e){}}
function parse(raw){const t=String(raw).split(/\r?\n/).filter(l=>l.trim()&&!l.startsWith('Update')&&!l.startsWith('Run:')).join('\n');const i=t.indexOf('{');return JSON.parse(t.slice(i)).result;}
const queries=['\u4E30\u5DE2','\u4E30\u5DE2logo','\u4E30\u5DE2\u5FEB\u9012','fcbox'];
let best=null;
for (const q of queries){
  const url='https://www.iconfont.cn/search/index?searchType=icon&q='+encodeURIComponent(q);
  console.log('try', q);
  browse(['open',url,'--local','--headed','--timeout','60000']);
  sleep(3000);
  const js = "(() => {\n" +
  "  const items=Array.from(document.querySelectorAll('li[class*=\"J_icon_id_\"]')).filter(el=>el.querySelector('svg'));\n" +
  "  if(!items.length) return {ok:false,reason:'no-items'};\n" +
  "  const scored=items.slice(0,30).map((el,index)=>{\n" +
  "    const text=(el.innerText||'').trim().replace(/\\s+/g,' ');\n" +
  "    const svg=el.querySelector('svg');\n" +
  "    const vb=svg.getAttribute('viewBox')||'';\n" +
  "    const parts=vb.split(/\\s+/).map(Number);\n" +
  "    const ratio=parts.length===4&&parts[3]?parts[2]/parts[3]:0;\n" +
  "    const fills=Array.from(svg.querySelectorAll('[fill]')).map(n=>(n.getAttribute('fill')||'').toLowerCase()).filter(Boolean);\n" +
  "    const colorless=new Set(['#000','#000000','#fff','#ffffff','black','white','none','currentcolor','#111','#222','#333','#666','#999','#ccc']);\n" +
  "    const colorful=fills.some(f=>!colorless.has(f));\n" +
  "    let score=0;\n" +
  "    if(ratio>=0.95&&ratio<=1.05) score+=140; else if(ratio>=0.85&&ratio<=1.18) score+=90; else score-=50;\n" +
  "    if(text.includes('\u4E30\u5DE2')) score+=100;\n" +
  "    if(/logo|\u5FEB\u9012|\u67DC/.test(text)) score+=20;\n" +
  "    if(colorful) score+=40;\n" +
  "    if(index<5) score+=5-index;\n" +
  "    return {text:text.slice(0,40),score,ratio:Number(ratio.toFixed(3)),vb,svg:svg.outerHTML};\n" +
  "  });\n" +
  "  scored.sort((a,b)=>b.score-a.score);\n" +
  "  const b=scored[0];\n" +
  "  return {ok:true,title:b.text,score:b.score,ratio:b.ratio,viewBox:b.vb,svg:b.svg,top:scored.slice(0,5).map(s=>({t:s.text,score:s.score,ratio:s.ratio}))};\n" +
  "})()";
  try{
    const r=parse(browse(['eval',js]));
    console.log(JSON.stringify({ok:r.ok,title:r.title,score:r.score,ratio:r.ratio,top:r.top}));
    if(r.ok && (!best || r.score>best.score)) best=Object.assign({}, r, {query:q});
  }catch(e){console.log('err', String(e.message).slice(0,160));}
}
if(!best){console.log('FAIL all'); process.exit(1);}
let svg=best.svg.replace(/\sclass="[^"]*"/g,'').replace(/\sstyle="[^"]*"/g,'').replace(/\sp-id="[^"]*"/g,'');
if(!/xmlns=/.test(svg)) svg=svg.replace('<svg','<svg xmlns="http://www.w3.org/2000/svg"');
const content='<!-- \u4E30\u5DE2 query="'+best.query+'" title="'+best.title+'" score='+best.score+' ratio='+best.ratio+' square-prefer -->\n'+svg;
fs.writeFileSync('D:/grok/pickmeup/assets/icons/fengchao.svg',content,'utf8');
fs.writeFileSync('D:/grok/pickmeup/logos/fengchao.svg',content,'utf8');
console.log('OK fengchao', content.length, best.title, best.query);
