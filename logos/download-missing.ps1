function Get-IconfontSvg {
  param([string]$Query, [string]$Keyword)
  $url = 'https://www.iconfont.cn/search/index?searchType=icon&q=' + [uri]::EscapeDataString($Query)
  & browse open $url --local --headed --timeout 60000 2>$null | Out-Null
  Start-Sleep -Seconds 3
  & browse wait timeout 1500 2>$null | Out-Null
  $js = @"
(() => {
  const keyword = '$Keyword';
  const items = Array.from(document.querySelectorAll('li[class*="J_icon_id_"]')).filter(el => el.querySelector('svg'));
  if (!items.length) return {ok:false,reason:'no-items'};
  const colorless = new Set(['#000','#000000','#111','#111111','#222','#222222','#333','#333333','#666','#666666','#999','#999999','#ccc','#cccccc','#ffffff','#fff','black','white']);
  const scored = items.map((el, index) => {
    const text = (el.innerText||'').trim().replace(/\s+/g,' ');
    const svg = el.querySelector('svg');
    const fills = Array.from(svg.querySelectorAll('[fill]')).map(n => (n.getAttribute('fill')||'').toLowerCase()).filter(Boolean);
    const unique = Array.from(new Set(fills.filter(f => f!=='none' && f!=='currentcolor')));
    const colorful = unique.some(f => !colorless.has(f));
    const vb = svg.getAttribute('viewBox') || '';
    const parts = vb.split(/\s+/).map(Number);
    const squareish = parts.length===4 ? Math.abs(parts[2]-parts[3]) / Math.max(parts[2], parts[3], 1) < 0.35 : false;
    let score = 0;
    if (colorful) score += 50;
    if (unique.length >= 2) score += 20;
    if (unique.length >= 3) score += 10;
    if (svg.querySelectorAll('path').length >= 2) score += 5;
    if (squareish) score += 25;
    if (index < 3) score += 3 - index;
    if (keyword && text.includes(keyword)) score += 60;
    if (/工商|银行|icbc|yibao|支付宝|微信|淘宝|天猫/.test(text)) score -= 80;
    if (parts.length===4 && (parts[2] > 2000 || parts[3] < 200)) score -= 40;
    return {text, score, colorful, viewBox: vb, svg: svg.outerHTML};
  });
  scored.sort((a,b)=>b.score-a.score);
  const best = scored[0];
  return {ok:true, title:best.text.slice(0,80), score:best.score, colorful:best.colorful, viewBox:best.viewBox, svg:best.svg, top: scored.slice(0,5).map(s=>({t:s.text.slice(0,30),score:s.score,vb:s.viewBox}))};
})()
"@
  $rawPath = Join-Path $PSScriptRoot ('_raw_' + $Keyword + '.json')
  & browse eval $js 2>&1 | Out-File $rawPath -Encoding utf8
  $raw = Get-Content $rawPath -Raw -Encoding UTF8
  $start = $raw.IndexOf('{')
  if ($start -lt 0) { return $null }
  return ($raw.Substring($start) | ConvertFrom-Json).result
}

function Save-Svg {
  param($Name, $File, $Result, $Query)
  if (-not $Result -or -not $Result.ok) { Write-Host "FAIL $Name"; return $false }
  $svg = [string]$Result.svg
  $svg = $svg -replace '\sclass="[^"]*"','' -replace '\sstyle="[^"]*"','' -replace '\sp-id="[^"]*"','' -replace '\st="[^"]*"',''
  if ($svg -notmatch 'xmlns=') { $svg = $svg -replace '<svg','<svg xmlns="http://www.w3.org/2000/svg"' }
  $content = "<!-- $Name from iconfont query=`"$Query`" title=`"$($Result.title)`" score=$($Result.score) -->`n$svg"
  $iconsDir = Join-Path (Split-Path $PSScriptRoot -Parent) 'assets\icons'
  New-Item -ItemType Directory -Force -Path $iconsDir | Out-Null
  [System.IO.File]::WriteAllText((Join-Path $iconsDir $File), $content, [System.Text.UTF8Encoding]::new($false))
  [System.IO.File]::WriteAllText((Join-Path $PSScriptRoot $File), $content, [System.Text.UTF8Encoding]::new($false))
  Write-Host "OK $File title=$($Result.title) score=$($Result.score) vb=$($Result.viewBox) bytes=$($content.Length)"
  return $true
}

$jobs = @(
  @{n=[char]0x97F5+[char]0x8FBE; f='yunda.svg'; q=([char]0x97F5+[char]0x8FBE+[char]0x5FEB+[char]0x9012+'logo'); k=([char]0x97F5+[char]0x8FBE)},
  @{n=[char]0x7533+[char]0x901A; f='shentong.svg'; q=([char]0x7533+[char]0x901A+[char]0x5FEB+[char]0x9012+'logo'); k=([char]0x7533+[char]0x901A)},
  @{n=[char]0x83DC+[char]0x9E1F; f='cainiao.svg'; q=([char]0x83DC+[char]0x9E1F+[char]0x9A7F+[char]0x7AD9+'logo'); k=([char]0x83DC+[char]0x9E1F)},
  @{n=[char]0x4E30+[char]0x5DE2; f='fengchao.svg'; q=([char]0x4E30+[char]0x5DE2+'logo'); k=([char]0x4E30+[char]0x5DE2)},
  @{n='app'; f='app-logo.svg'; q=([char]0x5FEB+[char]0x9012+[char]0x5305+[char]0x88F9); k=([char]0x5305+[char]0x88F9)}
)

foreach ($job in $jobs) {
  Write-Host "=== $($job.n) ==="
  $result = Get-IconfontSvg -Query $job.q -Keyword $job.k
  if ($result) {
    Write-Host ("top: " + ($result.top | ConvertTo-Json -Compress))
    [void](Save-Svg -Name $job.n -File $job.f -Result $result -Query $job.q)
  } else {
    Write-Host 'FAIL empty'
  }
}

$root = Split-Path $PSScriptRoot -Parent
$appLogo = Join-Path $root 'assets\icons\app-logo.svg'
if (Test-Path $appLogo) {
  Copy-Item $appLogo (Join-Path $root 'public\logo.svg') -Force
}
Get-ChildItem (Join-Path $root 'assets\icons\*.svg') | Format-Table Name, Length -AutoSize