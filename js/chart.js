// Line chart for price and portfolio history: hand-rolled SVG with a crosshair tooltip,
// keyboard support, direct end labels, a legend for 2+ series and a data table.
import { esc, fmtDate } from './util.js';

const SVG = 'http://www.w3.org/2000/svg';
const HEIGHT = 260;

function el(name, attrs = {}, parent) {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (parent) parent.appendChild(node);
  return node;
}

function niceStep(span, count) {
  const raw = span / Math.max(count, 1);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const nice = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  return nice * mag;
}

function yTicks(min, max) {
  if (min === max) {
    const pad = Math.abs(min) * 0.1 || 1;
    min -= pad;
    max += pad;
  }
  const step = niceStep(max - min, 4);
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return { lo, hi, ticks };
}

const toMs = d => Date.parse(`${d}T00:00:00Z`);

/**
 * series: [{ label, color: 'var(--series-1)', points: [{ x: 'YYYY-MM-DD', y: number|null }],
 *            legend?, format?, toLeft? }]
 *   legend: legend text (defaults to label); format: formats this series' values in the tooltip
 *   and table (defaults to yFormat); toLeft: converts this series' values into the left axis unit
 *   for plotting (e.g. EUR -> USD), while the tooltip and table keep the series' own unit.
 * yFormat formats values in the tooltip and table; tickFormat(value, step) formats axis ticks
 * (defaults to yFormat), so ticks can drop precision the step does not need.
 * rightAxis: { fromLeft(v), tickFormat(v, step), description } labels the same ticks again on the
 *   right, converted from the left unit. It is one scale in two units, never a second scale.
 * dataTable: false leaves out the table of every value (when the values are hidden).
 */
export function lineChart(container, { series, yFormat, tickFormat = yFormat, rightAxis = null, title = '', emptyText = 'No price history yet.', dataTable = true }) {
  const usable = series.filter(s => s.points.some(p => p.y != null));
  const plotted = (s, v) => (s.toLeft ? s.toLeft(v) : v);
  const fmt = (s, v) => (s.format || yFormat)(v);
  let observer;

  function render() {
    container.textContent = '';
    container.classList.add('chart');
    if (!usable.length) {
      container.innerHTML = `<p class="chart-empty">${esc(emptyText)}</p>`;
      return;
    }
    const multi = usable.length > 1;
    if (multi) {
      const legend = document.createElement('div');
      legend.className = 'chart-legend';
      for (const s of usable) {
        const item = document.createElement('span');
        item.className = 'legend-item';
        const key = document.createElement('span');
        key.className = 'line-key';
        key.style.background = s.color;
        item.append(key, document.createTextNode(s.legend || s.label));
        legend.appendChild(item);
      }
      container.appendChild(legend);
    }

    const frame = document.createElement('div');
    frame.className = 'chart-frame';
    container.appendChild(frame);
    const width = Math.max(frame.clientWidth || container.clientWidth || 600, 280);

    const allX = [...new Set(usable.flatMap(s => s.points.filter(p => p.y != null).map(p => p.x)))].sort();
    const allY = usable.flatMap(s => s.points.filter(p => p.y != null).map(p => plotted(s, p.y)));
    const { lo, hi, ticks } = yTicks(Math.min(...allY), Math.max(...allY));
    const step = ticks.length > 1 ? ticks[1] - ticks[0] : 1;
    const tickLabels = ticks.map(v => tickFormat(v, step));
    const left = Math.max(...tickLabels.map(t => t.length)) * 7 + 14;
    // Right-axis labels are the left ticks converted, so both units read off the same gridlines.
    const rightLabels = rightAxis ? ticks.map(v => rightAxis.tickFormat(rightAxis.fromLeft(v), Math.abs(rightAxis.fromLeft(step) - rightAxis.fromLeft(0)))) : [];
    const rightTickWidth = rightAxis ? Math.max(...rightLabels.map(t => t.length)) * 7 + 14 : 0;
    // With a right axis, end labels move inside the plot so they never read as axis values.
    const endLabelsOutside = multi && usable.length <= 4 && !rightAxis;
    const endLabelWidth = endLabelsOutside ? Math.min(110, Math.max(...usable.map(s => s.label.length)) * 7 + 22) : 12;
    const m = { top: 14, right: rightAxis ? rightTickWidth : endLabelWidth, bottom: 28, left };
    const w = width - m.left - m.right;
    const h = HEIGHT - m.top - m.bottom;

    const x0 = toMs(allX[0]);
    const x1 = toMs(allX[allX.length - 1]);
    const sx = d => (x1 === x0 ? m.left + w / 2 : m.left + ((toMs(d) - x0) / (x1 - x0)) * w);
    const sy = v => m.top + h - ((v - lo) / (hi - lo || 1)) * h;

    const svg = el('svg', {
      width,
      height: HEIGHT,
      viewBox: `0 0 ${width} ${HEIGHT}`,
      role: 'img',
      tabindex: '0',
      'aria-label': `${title} chart, ${fmtDate(allX[0])} to ${fmtDate(allX[allX.length - 1])}.${rightAxis?.description ? ` ${rightAxis.description}.` : ''} Use left and right arrow keys to read values.`,
    });
    frame.appendChild(svg);

    // Grid and axes (recessive).
    ticks.forEach((t, i) => {
      const y = sy(t);
      el('line', { x1: m.left, x2: m.left + w, y1: y, y2: y, class: i === 0 ? 'axis' : 'grid' }, svg);
      const label = el('text', { x: m.left - 8, y: y + 4, class: 'tick', 'text-anchor': 'end' }, svg);
      label.textContent = tickLabels[i];
      if (rightAxis) {
        const right = el('text', { x: m.left + w + 8, y: y + 4, class: 'tick', 'text-anchor': 'start' }, svg);
        right.textContent = rightLabels[i];
      }
    });
    // Date labels evenly spaced in time, each on the nearest stored date. Snapshots are uneven
    // (weekly, then daily), so a label too close to the previous one is dropped; the last date stays.
    const xTickCount = Math.min(allX.length, Math.max(2, Math.floor(w / 110)));
    const nearestIdx = t => {
      let best = 0;
      allX.forEach((d, i) => {
        if (Math.abs(toMs(d) - t) < Math.abs(toMs(allX[best]) - t)) best = i;
      });
      return best;
    };
    const xTickIdx = [];
    for (let k = 0; k < xTickCount; k++) {
      const i = nearestIdx(x0 + ((x1 - x0) * k) / Math.max(xTickCount - 1, 1));
      const prev = xTickIdx[xTickIdx.length - 1];
      if (prev === undefined) xTickIdx.push(i);
      else if (i !== prev && sx(allX[i]) - sx(allX[prev]) >= 60) xTickIdx.push(i);
      else if (i === allX.length - 1 && xTickIdx.length > 1) xTickIdx[xTickIdx.length - 1] = i;
    }
    for (const i of xTickIdx) {
      const label = el('text', { x: sx(allX[i]), y: HEIGHT - 8, class: 'tick', 'text-anchor': i === 0 && xTickIdx.length > 1 ? 'start' : i === allX.length - 1 && xTickIdx.length > 1 ? 'end' : 'middle' }, svg);
      label.textContent = fmtDate(allX[i], { short: true });
    }

    // Lines (gaps where a snapshot is missing a value).
    for (const s of usable) {
      let d = '';
      let pen = false;
      for (const p of s.points) {
        if (p.y == null) {
          pen = false;
          continue;
        }
        d += `${pen ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(plotted(s, p.y)).toFixed(1)}`;
        pen = true;
      }
      el('path', { d, class: 'series-line', stroke: s.color }, svg);
      const last = [...s.points].reverse().find(p => p.y != null);
      el('circle', { cx: sx(last.x), cy: sy(plotted(s, last.y)), r: 4, fill: s.color, class: 'end-dot' }, svg);
      s.last = last;
    }

    // Direct end labels for 2-4 series, nudged apart so they never overlap: in the right margin,
    // or, when the right margin holds an axis, inside the plot just left of each end dot.
    if (multi && usable.length <= 4) {
      const labels = usable
        .map(s => {
          const y = sy(plotted(s, s.last.y));
          // Inside the plot a label sits above its end dot, or below it when the dot is at the top.
          return { s, y: endLabelsOutside ? y : y - 10 < m.top + 8 ? y + 16 : y - 10 };
        })
        .sort((a, b) => a.y - b.y);
      for (let i = 1; i < labels.length; i++) labels[i].y = Math.max(labels[i].y, labels[i - 1].y + 14);
      for (const { s, y } of labels) {
        let t;
        if (endLabelsOutside) t = el('text', { x: m.left + w + 8, y: y + 4, class: 'end-label' }, svg);
        else {
          const dotX = sx(s.last.x);
          const roomLeft = dotX - 8 - s.label.length * 7 >= m.left;
          t = el('text', { x: roomLeft ? dotX - 8 : dotX + 8, y: y + 4, class: 'end-label inside', 'text-anchor': roomLeft ? 'end' : 'start' }, svg);
        }
        t.textContent = s.label;
      }
    }

    // Hover / focus layer.
    const cross = el('line', { y1: m.top, y2: m.top + h, class: 'crosshair', visibility: 'hidden' }, svg);
    const markers = usable.map(s => el('circle', { r: 4, fill: s.color, class: 'hover-dot', visibility: 'hidden' }, svg));
    const hit = el('rect', { x: m.left, y: m.top, width: w, height: h, fill: 'transparent' }, svg);
    const tip = document.createElement('div');
    tip.className = 'chart-tip';
    tip.hidden = true;
    frame.appendChild(tip);

    const valueAt = (s, date) => s.points.find(p => p.x === date)?.y ?? null;
    let index = allX.length - 1;

    function show(i) {
      index = Math.max(0, Math.min(allX.length - 1, i));
      const date = allX[index];
      const x = sx(date);
      cross.setAttribute('x1', x);
      cross.setAttribute('x2', x);
      cross.setAttribute('visibility', 'visible');
      tip.textContent = '';
      const head = document.createElement('div');
      head.className = 'tip-date';
      head.textContent = fmtDate(date);
      tip.appendChild(head);
      usable.forEach((s, k) => {
        const v = valueAt(s, date);
        if (v == null) {
          markers[k].setAttribute('visibility', 'hidden');
        } else {
          markers[k].setAttribute('cx', x);
          markers[k].setAttribute('cy', sy(plotted(s, v)));
          markers[k].setAttribute('visibility', 'visible');
        }
        const row = document.createElement('div');
        row.className = 'tip-row';
        const key = document.createElement('span');
        key.className = 'line-key';
        key.style.background = s.color;
        const strong = document.createElement('strong');
        strong.textContent = v == null ? '—' : fmt(s, v);
        const name = document.createElement('span');
        name.className = 'tip-label';
        name.textContent = s.label;
        row.append(key, strong, name);
        tip.appendChild(row);
      });
      tip.hidden = false;
      const tipWidth = tip.offsetWidth;
      tip.style.left = `${Math.min(Math.max(x - tipWidth / 2, 0), width - tipWidth)}px`;
      tip.style.top = '0px';
    }
    function hide() {
      cross.setAttribute('visibility', 'hidden');
      markers.forEach(mk => mk.setAttribute('visibility', 'hidden'));
      tip.hidden = true;
    }
    function nearest(clientX) {
      const rect = svg.getBoundingClientRect();
      const px = ((clientX - rect.left) / rect.width) * width;
      let best = 0;
      let dist = Infinity;
      allX.forEach((d, i) => {
        const dd = Math.abs(sx(d) - px);
        if (dd < dist) {
          dist = dd;
          best = i;
        }
      });
      return best;
    }
    hit.addEventListener('pointermove', e => show(nearest(e.clientX)));
    hit.addEventListener('pointerleave', hide);
    svg.addEventListener('focus', () => show(index));
    svg.addEventListener('blur', hide);
    svg.addEventListener('keydown', e => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        show(index + (e.key === 'ArrowLeft' ? -1 : 1));
      }
    });

    // Table view: every value reachable without hovering.
    if (!dataTable) return;
    const details = document.createElement('details');
    details.className = 'chart-table';
    const summary = document.createElement('summary');
    summary.textContent = 'Show data table';
    details.appendChild(summary);
    const table = document.createElement('table');
    const thead = table.createTHead().insertRow();
    for (const name of ['Date', ...usable.map(s => s.label)]) {
      const th = document.createElement('th');
      th.textContent = name;
      thead.appendChild(th);
    }
    const tbody = table.createTBody();
    for (const date of [...allX].reverse()) {
      const row = tbody.insertRow();
      row.insertCell().textContent = fmtDate(date);
      for (const s of usable) {
        const v = valueAt(s, date);
        row.insertCell().textContent = v == null ? '—' : fmt(s, v);
      }
    }
    details.appendChild(table);
    container.appendChild(details);
  }

  render();
  let lastWidth = container.clientWidth;
  observer = new ResizeObserver(() => {
    if (Math.abs(container.clientWidth - lastWidth) > 8) {
      lastWidth = container.clientWidth;
      render();
    }
  });
  observer.observe(container);
  return { destroy: () => observer.disconnect() };
}
