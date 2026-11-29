 $ErrorActionPreference = 'Stop'
 $logosDir = 'd:\grok\pickmeup\logos'
 New-Item -ItemType Directory -Force -Path $logosDir | Out-Null

 $couriers = @(
   @{ name = '顺丰'; file = 'shunfeng.svg' },
   @{ name = '中通'; file = 'zhongtong.svg' },
   @{ name = '圆通'; file = 'yuantong.svg' },
   @{ name = '韵达'; file = 'yunda.svg' },
   @{ name = '申通'; file = 'shentong.svg' },
   @{ name = '极兔'; file = 'jitu.svg' },
   @{ name = '京东'; file = 'jingdong.svg' },
   @{ name = '邮政'; file = 'youzheng.svg' },
   @{ name = '菜鸟'; file = 'cainiao.svg' },
   @{ name = '丰巢'; file = 'fengchao.svg' }
)

 $extractJs = @'
 (() => {
   const items = Array.from(document.querySelectorAll('.block-icon-list li')).filter(el => el.querySelector('svg'));
   if (!items.length) return { ok: false, reason: 'no-svg-items' };
   let best = items[0];
   for (const el of items) {
     const t = (el.innerText || '').trim();
     if (t && t.length <= 24) { best = el; break; }
   }
   const svg = best.querySelector('svg');
   if (!svg) return { ok: false, reason: 'no-svg' };
   const clone = svg.cloneNode(true);
   clone.removeAttribute('class');
   clone.removeAttribute('style');
   clone.removeAttribute('p-id');
   clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
   return {
     ok: true,
     title: (best.innerText || '').trim().slice(0, 80),
     svg: clone.outerHTML
   };
 })()
 '@

 $okCount = 0
 foreach ($courier in $couriers) {
   $name = $courier.name
   $fileName = $courier.file
   $searchUrl = 'https://www.iconfont.cn/search/index?searchType=icon&q=' + [uri]::EscapeDataString($name)
   Write-Host "=== Searching: $name ==="

   try {
     & browse open $searchUrl 2>$null | Out-Null
     Start-Sleep -Seconds 2
     & browse wait timeout 1500 2>$null | Out-Null

     $raw = & browse eval $extractJs 2>$null
     if (-not $raw) {
       Write-Host "FAIL $name : empty eval"
       continue
     }

     $parsed = $raw | ConvertFrom-Json
     $result = $parsed.result
     if (-not $result.ok) {
       Write-Host "FAIL $name : $($result.reason)"
       continue
     }

     $svgContent = [string]$result.svg
     if ($svgContent -notmatch '<svg') {
       Write-Host "FAIL $name : invalid svg"
       continue
     }

     $path = Join-Path $logosDir $fileName
     $header = "<!-- $name logo from iconfont.cn: $($result.title) -->`n"
     Set-Content -Path $path -Value ($header + $svgContent) -Encoding utf8
     $size = (Get-Item $path).Length
     Write-Host "OK $name -> $fileName ($size bytes) title=$($result.title)"
     $okCount++
   } catch {
     Write-Host "ERROR $name : $_"
   }
 }

 Write-Host '----'
 Write-Host "Saved $okCount / $($couriers.Count)"
 Get-ChildItem $logosDir -Filter '*.svg' | Select-Object Name, Length | Format-Table -AutoSize
