(() => {
  const items = Array.from(document.querySelectorAll('li[class*="J_icon_id_"]')).filter(el => el.querySelector('svg'));
  return {
    count: items.length,
    samples: items.slice(0, 8).map((el, i) => {
      const text = (el.innerText||'').trim().replace(/\s+/g,' ').slice(0,40);
      const svg = el.querySelector('svg');
      const vb = svg?.getAttribute('viewBox') || '';
      const parts = vb.split(/\s+/).map(Number);
      const ratio = parts.length===4 && parts[3] ? +(parts[2]/parts[3]).toFixed(3) : null;
      const fills = Array.from(svg.querySelectorAll('[fill]')).map(n=>n.getAttribute('fill')).filter(Boolean).slice(0,4);
      return {i, text, vb, ratio, fills, len: (svg.outerHTML||'').length};
    })
  };
})()