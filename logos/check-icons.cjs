const fs=require('fs');
const path=require('path');
const dir='D:/grok/pickmeup/assets/icons';
for (const f of fs.readdirSync(dir).filter(x=>x.endsWith('.svg')&&x!=='app-logo.svg')){
  const t=fs.readFileSync(path.join(dir,f),'utf8');
  const m=t.match(/viewBox="([^"]+)"/);
  const parts=(m?m[1]:'').split(/\s+/).map(Number);
  const ratio=parts.length===4&&parts[3]? (parts[2]/parts[3]).toFixed(3):'?';
  const title=(t.match(/title="([^"]+)"/)||[])[1]||'';
  const query=(t.match(/query="([^"]+)"/)||[])[1]||'';
  console.log(f.padEnd(14), 'ratio='+ratio, 'query='+query, 'title='+title);
}
