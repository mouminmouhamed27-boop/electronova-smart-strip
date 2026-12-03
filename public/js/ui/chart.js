/**
 * Quiet Instrument SVG Graticule Chart with Command Timeline Markers & Callout Pill
 */

const NS = 'http://www.w3.org/2000/svg';

function createSvgEl(tag, attrs = {}) {
  const el = document.createElementNS(NS, tag);
  Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, String(v)));
  return el;
}

function filterHistoryByRange(history = [], range = '30') {
  if (!Array.isArray(history) || history.length === 0) return [];
  if (range === 'hour') {
    const cutoff = Date.now() - 3600 * 1000;
    const withinHour = history.filter((p) => !p.ts || p.ts >= cutoff);
    return withinHour.length > 0 ? withinHour : history.slice(-60);
  }
  if (range === 'all') {
    return history;
  }
  return history.slice(-30);
}

export function renderPowerChart(rawHistory = [], range = '30', logs = []) {
  const svg = document.getElementById('powerChartSvg');
  const empty = document.getElementById('powerChartEmpty');
  const tooltip = document.getElementById('chartTooltip');
  const wrap = document.getElementById('powerChartWrap');
  if (!svg || !empty) return;

  const history = filterHistoryByRange(rawHistory, range);
  svg.innerHTML = '';
  if (tooltip) tooltip.classList.add('hidden');

  const W = 600;
  const H = 220;
  const padL = 42;
  const padR = 16;
  const padT = 22;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const maxWatts = history.length ? Math.max(250, ...history.map((p) => p.watts || 0)) : 1000;
  const yCeiling = Math.max(500, Math.ceil(maxWatts / 250) * 250);

  // Subtle instrument dotted graticule lines
  [0, 0.25, 0.5, 0.75, 1].forEach((ratio) => {
    const y = padT + plotH * (1 - ratio);
    svg.appendChild(createSvgEl('line', {
      x1: padL, y1: y, x2: W - padR, y2: y,
      stroke: 'rgba(138, 158, 169, 0.14)',
      'stroke-width': 1,
      ...(ratio > 0 ? { 'stroke-dasharray': '2,4' } : {})
    }));
    const lbl = createSvgEl('text', {
      x: padL - 7, y: y + 3,
      fill: '#556873',
      'font-size': 10,
      'text-anchor': 'end',
      'font-family': 'Space Grotesk, sans-serif'
    });
    lbl.textContent = `${Math.round(yCeiling * ratio)}`;
    svg.appendChild(lbl);
  });

  if (history.length === 0) {
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');

  const defs = createSvgEl('defs');
  const grad = createSvgEl('linearGradient', { id: 'enAreaGrad', x1: '0', y1: '0', x2: '0', y2: '1' });
  grad.appendChild(createSvgEl('stop', { offset: '0%', 'stop-color': '#2dd4bf', 'stop-opacity': '0.20' }));
  grad.appendChild(createSvgEl('stop', { offset: '100%', 'stop-color': '#2dd4bf', 'stop-opacity': '0.01' }));
  defs.appendChild(grad);
  svg.appendChild(defs);

  const count = history.length;
  const minTs = history[0].ts || Date.now();
  const maxTs = history[count - 1].ts || minTs;
  const coords = history.map((pt, idx) => {
    const x = count === 1 ? padL : padL + (idx / (count - 1)) * plotW;
    const y = padT + plotH - ((pt.watts || 0) / yCeiling) * plotH;
    return { x, y, label: pt.label, watts: pt.watts || 0, ts: pt.ts || minTs };
  });

  if (coords.length === 1) {
    coords.push({ x: W - padR, y: coords[0].y, label: coords[0].label, watts: coords[0].watts, ts: maxTs });
  }

  // Command event markers anchored along the timeline (up to 2 recent commands in window)
  if (Array.isArray(logs) && logs.length > 0 && maxTs > minTs) {
    const cmdEvents = logs
      .filter((e) => e.category === 'cmd' && e.ts >= minTs && e.ts <= maxTs)
      .slice(-2);
    cmdEvents.forEach((evt) => {
      const ratioX = Math.min(0.95, Math.max(0.05, (evt.ts - minTs) / (maxTs - minTs)));
      const mx = padL + ratioX * plotW;
      svg.appendChild(createSvgEl('line', {
        x1: mx, y1: padT + 4, x2: mx, y2: padT + plotH,
        stroke: 'rgba(138, 158, 169, 0.35)',
        'stroke-width': 1,
        'stroke-dasharray': '3,3'
      }));
      const mTxt = createSvgEl('text', {
        x: mx - 4,
        y: padT + plotH - 7,
        fill: '#8a9ea9',
        'font-size': 9.5,
        'text-anchor': 'end',
        'font-family': 'Cairo, sans-serif'
      });
      mTxt.textContent = evt.text.slice(0, 18);
      svg.appendChild(mTxt);
    });
  }

  const lineD = coords.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaD = `${lineD} L ${coords[coords.length - 1].x.toFixed(1)} ${padT + plotH} L ${coords[0].x.toFixed(1)} ${padT + plotH} Z`;

  svg.appendChild(createSvgEl('path', { d: areaD, fill: 'url(#enAreaGrad)' }));
  svg.appendChild(createSvgEl('path', {
    d: lineD,
    fill: 'none',
    stroke: '#2dd4bf',
    'stroke-width': 2,
    'stroke-linejoin': 'round',
    'stroke-linecap': 'round'
  }));

  // Latest value callout badge
  const last = coords[coords.length - 1];
  svg.appendChild(createSvgEl('circle', {
    cx: last.x, cy: last.y, r: 4,
    fill: '#2dd4bf', stroke: '#071014', 'stroke-width': 2
  }));

  const pillW = 54;
  const pillX = Math.min(W - padR - pillW, Math.max(padL, last.x - pillW + 4));
  const pillY = Math.max(2, last.y - 24);
  svg.appendChild(createSvgEl('rect', {
    x: pillX, y: pillY, width: pillW, height: 18, rx: 5,
    fill: '#12232a', stroke: 'rgba(255,255,255,0.12)', 'stroke-width': 1
  }));
  const pillTxt = createSvgEl('text', {
    x: pillX + pillW / 2, y: pillY + 12.5,
    fill: '#eaf1f5', 'font-size': 10, 'font-weight': 700,
    'text-anchor': 'middle', 'font-family': 'Space Grotesk, sans-serif'
  });
  pillTxt.textContent = `${Math.round(last.watts)} W`;
  svg.appendChild(pillTxt);

  // Axis time anchors
  const firstTxt = createSvgEl('text', {
    x: padL, y: H - 6, fill: '#556873', 'font-size': 10, 'font-family': 'Space Grotesk, sans-serif'
  });
  firstTxt.textContent = history[0].label || '';
  svg.appendChild(firstTxt);

  const lastTxt = createSvgEl('text', {
    x: W - padR, y: H - 6, fill: '#556873', 'font-size': 10, 'text-anchor': 'end', 'font-family': 'Space Grotesk, sans-serif'
  });
  lastTxt.textContent = history[history.length - 1].label || '';
  svg.appendChild(lastTxt);

  // Interactive hover crosshair
  if (tooltip && wrap) {
    const hoverGuide = createSvgEl('line', {
      x1: 0, y1: padT, x2: 0, y2: padT + plotH,
      stroke: 'rgba(45, 212, 191, 0.45)', 'stroke-width': 1, 'stroke-dasharray': '3,3',
      display: 'none'
    });
    const hoverDot = createSvgEl('circle', {
      cx: 0, cy: 0, r: 4.5, fill: '#2dd4bf', stroke: '#071014', 'stroke-width': 2,
      display: 'none'
    });
    svg.appendChild(hoverGuide);
    svg.appendChild(hoverDot);

    const showAtClientX = (clientX) => {
      const rect = svg.getBoundingClientRect();
      if (!rect.width) return;
      const svgX = ((clientX - rect.left) / rect.width) * W;
      let nearest = coords[0];
      let bestDist = Infinity;
      for (const c of coords) {
        const d = Math.abs(c.x - svgX);
        if (d < bestDist) {
          bestDist = d;
          nearest = c;
        }
      }
      hoverGuide.setAttribute('x1', nearest.x);
      hoverGuide.setAttribute('x2', nearest.x);
      hoverGuide.setAttribute('display', 'block');
      hoverDot.setAttribute('cx', nearest.x);
      hoverDot.setAttribute('cy', nearest.y);
      hoverDot.setAttribute('display', 'block');
      tooltip.textContent = `${nearest.label || '--:--'} • ${Math.round(nearest.watts)} W`;
      tooltip.style.left = `${(nearest.x / W) * rect.width}px`;
      tooltip.style.top = `${Math.max(24, (nearest.y / H) * rect.height)}px`;
      tooltip.classList.remove('hidden');
    };

    svg.onmousemove = (e) => showAtClientX(e.clientX);
    svg.ontouchmove = (e) => {
      if (e.touches?.[0]) showAtClientX(e.touches[0].clientX);
    };
    svg.onmouseleave = () => {
      hoverGuide.setAttribute('display', 'none');
      hoverDot.setAttribute('display', 'none');
      tooltip.classList.add('hidden');
    };
  }
}
