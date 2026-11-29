$ErrorActionPreference = 'Stop'
$iconsDir = 'D:\grok\pickmeup\assets\icons'
$logosDir = 'D:\grok\pickmeup\logos'
New-Item -ItemType Directory -Force -Path $iconsDir, $logosDir | Out-Null

# Use char codes for Chinese to avoid encoding issues in some hosts
function C([int[]]$codes) {
  -join ($codes | ForEach-Object { [char]$_ })
}

$jobs = @(
  @{
    file = 'shunfeng.svg'
    name = (C 0x987A,0x4E30)
    query = (C 0x987A,0x4E30,0x5FEB,0x9012)  # 顺丰快递
    keywords = @((C 0x987A,0x4E30), 'sf')
  },
  @{
    file = 'zhongtong.svg'
    name = (C 0x4E2D,0x901A)
    query = (C 0x4E2D,0x901A,0x5FEB,0x9012)
    keywords = @((C 0x4E2D,0x901A), 'zto')
  },
  @{
    file = 'yuantong.svg'
    name = (C 0x5706,0x901A)
    query = (C 0x5706,0x901A,0x5FEB,0x9012)
    keywords = @((C 0x5706,0x901A), 'yto')
  },
  @{
    file = 'yunda.svg'
    name = (C 0x97F5,0x8FBE)
    query = (C 0x97F5,0x8FBE,0x5FEB,0x9012)
    keywords = @((C 0x97F5,0x8FBE), 'yunda')
  },
  @{
    file = 'shentong.svg'
    name = (C 0x7533,0x901A)
    query = (C 0x7533,0x901A,0x5FEB,0x9012)
    keywords = @((C 0x7533,0x901A), 'sto')
  },
  @{
    file = 'jitu.svg'
    name = (C 0x6781,0x5154)
    query = (C 0x6781,0x5154,0x5FEB,0x9012)
    keywords = @((C 0x6781,0x5154), 'j&t', 'jt')
  },
  @{
    file = 'jingdong.svg'
    name = (C 0x4EAC,0x4E1C)
    query = (C 0x4EAC,0x4E1C,0x5FEB,0x9012)
    keywords = @((C 0x4EAC,0x4E1C), 'jd')
  },
  @{
    file = 'youzheng.svg'
    name = (C 0x90AE,0x653F)
    query = (C 0x4E2D,0x56FD,0x90AE,0x653F)  # 中国邮政 better than 邮政快递
    keywords = @((C 0x90AE,0x653F), 'ems')
  },
  @{
    file = 'cainiao.svg'
    name = (C 0x83DC,0x9E1F)
    query = (C 0x83DC,0x9E1F,0x9A7F,0x7AD9)  # 菜鸟驿站
    keywords = @((C 0x83DC,0x9E1F), 'cainiao')
  },
  @{
    file = 'fengchao.svg'
    name = (C 0x4E30,0x5DE2)
    query = (C 0x4E30,0x5DE2,0x5FEB,0x9012,0x67DC)  # 丰巢快递柜
    keywords = @((C 0x4E30,0x5DE2), 'fcbox')
  },
  @{
    file = 'debang.svg'
    name = (C 0x5FB7,0x90A6)
    query = (C 0x5FB7,0x90A6,0x5FEB,0x9012)
    keywords = @((C 0x5FB7,0x90A6), 'deppon')
  }
)

function Get-SquareScore([string]$viewBox) {
  if (-not $viewBox) { return 0 }
  $parts = $viewBox -split '\s+' | ForEach-Object { [double]$_ }
  if ($parts.Count -lt 4) { return 0 }
  $width = [Math]::Abs($parts[2])
  $height = [Math]::Abs($parts[3])
  if ($width -le 0 -or $height -le 0) { return 0 }
  $ratio = $width / $height
  # Perfect square = 100, degrades as aspect drifts
  $diff = [Math]::Abs([Math]::Log($ratio))
  $score = [Math]::Max(0, 100 - [int]($diff * 180))
  # Prefer roughly 512-2048 style square icons, penalize ultra-wide banners
  if ($width -gt 1800 -or $height -lt 400) { $score -= 40 }
  if ($ratio -ge 0.85 -and $ratio -le 1.18) { $score += 40 }
  if ($ratio -ge 0.95 -and $ratio -le 1.05) { $score += 30 }
  return $score
}

function Clean-Svg([string]$svg) {
  $svg = $svg -replace '\sclass="[^"]*"','' -replace '\sstyle="[^"]*"','' -replace '\sp-id="[^"]*"','' -replace '\st="[^"]*"',''
  if ($svg -notmatch 'xmlns=') {
    $svg = $svg -replace '<svg','<svg xmlns="http://www.w3.org/2000/svg"'
  }
  return $svg
}

function Get-BestIcon([string]$query, [string[]]$keywords, [string]$name) {
  $url = 'https://www.iconfont.cn/search/index?searchType=icon&q=' + [uri]::EscapeDataString($query)
  & browse open $url --local --headed --timeout 60000 2>$null | Out-Null
  Start-Sleep -Seconds 3
  & browse wait timeout 2000 2>$null | Out-Null

  $kwJson = ($keywords | ConvertTo-Json -Compress)
  if ($kwJson -notmatch '^\[') { $kwJson = "[$kwJson]" }

  $js = @"
(() => {
  const keywords = $kwJson;
  const brandName = $(ConvertTo-Json $name);
  const items = Array.from(document.querySelectorAll('li[class*="J_icon_id_"]')).filter(el => el.querySelector('svg'));
  if (!items.length) return { ok: false, reason: 'no-items' };

  const colorless = new Set(['#000','#000000','#111','#111111','#222','#222222','#333','#333333','#444','#444444','#555','#555555','#666','#666666','#999','#999999','#ccc','#cccccc','#ddd','#dddddd','#eee','#eeeeee','#fff','#ffffff','black','white','currentcolor','none']);
  const wrong = /工商|银行|icbc|yibao|支付宝|微信|淘宝|天猫|美团|饿了么|滴滴|网易|百度|华为|小米|oppo|vivo|apple|google|facebook|twitter|youtube|抖音|快手|bilibili|哔哩|拼多多|京东金融|中国银行|建设银行|农业银行|招商银行/;

  const scored = items.slice(0, 40).map((el, index) => {
    const text = (el.innerText || '').trim().replace(/\s+/g, ' ');
    const lower = text.toLowerCase();
    const svg = el.querySelector('svg');
    const vb = svg.getAttribute('viewBox') || '';
    const parts = vb.split(/\s+/).map(Number);
    const width = parts.length === 4 ? Math.abs(parts[2]) : 0;
    const height = parts.length === 4 ? Math.abs(parts[3]) : 0;
    const ratio = width > 0 && height > 0 ? width / height : 0;
    const squareish = ratio >= 0.85 && ratio <= 1.18;
    const perfectSquare = ratio >= 0.95 && ratio <= 1.05;
    const fills = Array.from(svg.querySelectorAll('[fill]')).map(n => (n.getAttribute('fill') || '').toLowerCase()).filter(Boolean);
    const uniqueFills = Array.from(new Set(fills.filter(f => f && f !== 'none' && f !== 'currentcolor')));
    const colorful = uniqueFills.some(f => !colorless.has(f));
    const svgLen = (svg.outerHTML || '').length;
    const pathCount = svg.querySelectorAll('path, circle, rect, polygon').length;

    let score = 0;
    // Prefer square logos strongly (user request)
    if (perfectSquare) score += 120;
    else if (squareish) score += 80;
    else if (ratio > 0 && ratio < 0.7) score -= 50;
    else if (ratio > 1.4) score -= 60; // banner / wide wordmarks

    if (colorful) score += 45;
    if (uniqueFills.length >= 2) score += 15;
    if (pathCount >= 2) score += 8;
    if (index < 5) score += (5 - index);

    // Name / keyword match
    if (text.includes(brandName)) score += 90;
    for (const keyword of keywords) {
      if (!keyword) continue;
      if (text.includes(keyword)) score += 40;
      if (lower.includes(String(keyword).toLowerCase())) score += 20;
    }
    if (/logo|标志|图标/i.test(text)) score += 15;
    if (/快递|速递|速运|驿站|柜/.test(text)) score += 20;

    // Prefer compact icon-sized SVGs, not huge illustrations
    if (svgLen > 0 && svgLen < 2500) score += 20;
    if (svgLen >= 2500 && svgLen < 8000) score += 10;
    if (svgLen > 20000) score -= 40;
    if (width > 2000 || height < 300) score -= 50;

    if (wrong.test(text)) score -= 120;
    // Avoid pure mono line icons when colorful square exists
    if (!colorful && squareish) score -= 10;

    return {
      index,
      text: text.slice(0, 60),
      score,
      colorful,
      ratio: Number(ratio.toFixed(3)),
      viewBox: vb,
      svgLen,
      svg: svg.outerHTML
    };
  });

  scored.sort((a, b) => b.score - a.score);
  const best = scored[0];
  return {
    ok: true,
    title: best.text,
    score: best.score,
    colorful: best.colorful,
    ratio: best.ratio,
    viewBox: best.viewBox,
    svgLen: best.svgLen,
    svg: best.svg,
    top: scored.slice(0, 6).map(s => ({ t: s.text, score: s.score, ratio: s.ratio, vb: s.viewBox }))
  };
})()
"@

  $rawPath = Join-Path $logosDir ('_pick_' + $name + '.json')
  & browse eval $js 2>&1 | Out-File $rawPath -Encoding utf8
  $raw = Get-Content $rawPath -Raw -Encoding UTF8
  $start = $raw.IndexOf('{')
  if ($start -lt 0) { return $null }
  $obj = $raw.Substring($start) | ConvertFrom-Json
  return $obj.result
}

$summary = @()
foreach ($job in $jobs) {
  Write-Host ("=== {0} query={1} ===" -f $job.name, $job.query)
  try {
    $result = Get-BestIcon -query $job.query -keywords $job.keywords -name $job.name
    if (-not $result -or -not $result.ok) {
      Write-Host "FAIL $($job.name): no result"
      $summary += [pscustomobject]@{ name=$job.name; file=$job.file; ok=$false; reason='no-result' }
      continue
    }
    Write-Host ("picked title={0} score={1} ratio={2} vb={3}" -f $result.title, $result.score, $result.ratio, $result.viewBox)
    Write-Host ("top: " + ($result.top | ConvertTo-Json -Compress))
    $svg = Clean-Svg ([string]$result.svg)
    if ($svg -notmatch '<svg') {
      Write-Host "FAIL bad svg"
      $summary += [pscustomobject]@{ name=$job.name; file=$job.file; ok=$false; reason='bad-svg' }
      continue
    }
    $content = "<!-- $($job.name) query=`"$($job.query)`" title=`"$($result.title)`" score=$($result.score) ratio=$($result.ratio) square-prefer -->`n$svg"
    [System.IO.File]::WriteAllText((Join-Path $iconsDir $job.file), $content, [System.Text.UTF8Encoding]::new($false))
    [System.IO.File]::WriteAllText((Join-Path $logosDir $job.file), $content, [System.Text.UTF8Encoding]::new($false))
    Write-Host ("OK {0} bytes={1}" -f $job.file, $content.Length)
    $summary += [pscustomobject]@{
      name=$job.name; file=$job.file; ok=$true; title=$result.title; score=$result.score; ratio=$result.ratio; bytes=$content.Length
    }
  } catch {
    Write-Host "ERROR $($job.name): $_"
    $summary += [pscustomobject]@{ name=$job.name; file=$job.file; ok=$false; reason="$_" }
  }
}

$summaryPath = Join-Path $logosDir 'redownload-square-summary.json'
$summary | ConvertTo-Json -Depth 5 | Set-Content $summaryPath -Encoding utf8
Write-Host '----'
$summary | Format-Table -AutoSize
Write-Host "saved summary: $summaryPath"
Get-ChildItem $iconsDir\*.svg | Format-Table Name, Length -AutoSize