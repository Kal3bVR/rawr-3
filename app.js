const $ = (selector) => document.querySelector(selector);
const NS = 'http://www.w3.org/2000/svg';
const state = {
  units: 'metric',
  zoom: 1,
  pan: { x: 0, y: 0 },
  storm: { dir: 240, speed: 28 },
  levels: []
};

const baseHeights = [0, 250, 500, 750, 1000, 1500, 2000, 3000, 4500, 6000, 8000, 10000, 12000, 14000];
const fields = ['height', 'pressure', 'temp', 'dew', 'windSpeed', 'windDir', 'verticalVelocity', 'rh', 'mixingRatio', 'capeOverride', 'cinOverride'];

function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
function cToF(c) { return c * 9 / 5 + 32; }
function fToC(f) { return (f - 32) * 5 / 9; }
function mToFt(m) { return m * 3.28084; }
function ftToM(ft) { return ft / 3.28084; }
function ktToMph(kt) { return kt * 1.15078; }
function mphToKt(mph) { return mph / 1.15078; }
function pressureFromHeight(height) { return 1013.25 * Math.pow(1 - 2.25577e-5 * height, 5.25588); }
function heightFromPressure(pressure) { return (1 - Math.pow(pressure / 1013.25, 1 / 5.25588)) / 2.25577e-5; }
function saturationVaporPressure(tempC) { return 6.112 * Math.exp((17.67 * tempC) / (tempC + 243.5)); }
function rhFromTempDew(temp, dew) { return clamp(100 * saturationVaporPressure(dew) / saturationVaporPressure(temp), 1, 100); }
function mixingRatioFromDew(dew, pressure) { const e = saturationVaporPressure(dew); return 621.97 * e / Math.max(pressure - e, 1); }
function windComponents(speed, dir) { const rad = dir * Math.PI / 180; return { u: -speed * Math.sin(rad), v: -speed * Math.cos(rad) }; }
function windFromComponents(u, v) { return { speed: Math.hypot(u, v), dir: (Math.atan2(-u, -v) * 180 / Math.PI + 360) % 360 }; }
function lerp(a, b, t) { return a + (b - a) * t; }

function makeLevel(height, sig = 8, mode = 'general') {
  const s = sig / 20;
  const surfaceTemp = mode === 'general' ? 23 + 7 * s : 24 + 10 * s;
  const lclBoost = mode === 'tornado' ? 1 : mode === 'severe' ? 0.65 : 0.25;
  const surfaceDew = surfaceTemp - (11 - 8 * s * lclBoost);
  const lapse = 6.1 + 2.0 * s;
  const inversion = height < 900 ? -1.5 * (s - 0.5) * (1 - height / 900) : 0;
  const temp = surfaceTemp - lapse * height / 1000 + inversion + Math.sin(height / 1400) * 0.9;
  const dewDepression = 3 + height / (mode === 'tornado' ? 2300 + 2200 * s : 1600 + 1100 * s) + Math.max(0, height - 2500) / 820;
  const dew = Math.min(temp - 0.2, surfaceDew - 4.7 * height / 1000 - Math.max(0, height - 3000) / 720 - dewDepression * 0.25);
  const veer = (mode === 'tornado' ? 125 : mode === 'severe' ? 100 : 70) * s;
  const dir = clamp(150 + veer * (1 - Math.exp(-height / 2300)) + height / 180, 80, 275);
  const speed = clamp(7 + 50 * s * (1 - Math.exp(-height / 1800)) + height / 310 + (mode === 'general' ? 0 : 8 * s), 2, 118);
  const pressure = pressureFromHeight(height);
  return enrich({
    height, pressure, temp, dew, windSpeed: speed, windDir: dir,
    verticalVelocity: height > 800 && height < 6500 ? +(0.02 + s * 0.16).toFixed(2) : 0,
    capeOverride: '', cinOverride: ''
  });
}

function enrich(level) {
  const rh = rhFromTempDew(level.temp, level.dew);
  const mixingRatio = mixingRatioFromDew(level.dew, level.pressure);
  return { ...level, rh, mixingRatio };
}

function generateSounding(mode = 'tornado', sig = 12) {
  state.levels = baseHeights.map((h) => makeLevel(h, sig, mode));
  if (mode === 'general') state.storm = { dir: 255, speed: 22 };
  if (mode === 'severe') state.storm = { dir: 245, speed: 28 + sig * 0.4 };
  if (mode === 'tornado') state.storm = { dir: 235, speed: 22 + sig * 0.75 };
  $('#stormDir').value = state.storm.dir;
  $('#stormSpeed').value = Math.round(state.storm.speed);
  renderAll();
}

function displayValue(field, value) {
  if (state.units === 'metric') return value;
  if (field === 'height') return mToFt(value);
  if (field === 'temp' || field === 'dew') return cToF(value);
  if (field === 'windSpeed') return ktToMph(value);
  return value;
}
function storageValue(field, value) {
  if (state.units === 'metric') return value;
  if (field === 'height') return ftToM(value);
  if (field === 'temp' || field === 'dew') return fToC(value);
  if (field === 'windSpeed') return mphToKt(value);
  return value;
}
function decimals(field) { return ['pressure', 'temp', 'dew', 'windSpeed', 'rh', 'mixingRatio', 'verticalVelocity'].includes(field) ? 1 : 0; }

function renderTable() {
  const tbody = $('#levelTable tbody');
  tbody.innerHTML = '';
  [...state.levels].sort((a, b) => a.height - b.height).forEach((level, index) => {
    const tr = document.createElement('tr');
    fields.forEach((field) => {
      const td = document.createElement('td');
      const input = document.createElement('input');
      input.type = 'number';
      input.step = field === 'windDir' ? '1' : '0.1';
      input.value = level[field] === '' ? '' : Number(displayValue(field, level[field])).toFixed(decimals(field));
      input.dataset.index = index;
      input.dataset.field = field;
      input.title = field.includes('Override') ? 'Optional override; leave blank for automatic calculation' : `Custom ${field}`;
      td.append(input);
      tr.append(td);
    });
    const td = document.createElement('td');
    const remove = document.createElement('button');
    remove.className = 'remove-row';
    remove.textContent = '×';
    remove.ariaLabel = 'Remove level';
    remove.addEventListener('click', () => { state.levels.splice(index, 1); renderAll(); });
    td.append(remove);
    tr.append(td);
    tbody.append(tr);
  });
}

function svgEl(tag, attrs = {}, text = '') {
  const node = document.createElementNS(NS, tag);
  Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
  if (text) node.textContent = text;
  return node;
}
function pathFrom(points) { return points.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '); }
function smoothLevels(step = 100) {
  const levels = [...state.levels].sort((a, b) => a.height - b.height);
  if (levels.length < 2) return levels;
  const out = [];
  for (let i = 0; i < levels.length - 1; i++) {
    const a = levels[i], b = levels[i + 1];
    const n = Math.max(2, Math.ceil((b.height - a.height) / step));
    for (let j = 0; j < n; j++) {
      const t = j / n;
      out.push({
        height: lerp(a.height, b.height, t), pressure: lerp(a.pressure, b.pressure, t),
        temp: lerp(a.temp, b.temp, t), dew: lerp(a.dew, b.dew, t),
        windSpeed: lerp(a.windSpeed, b.windSpeed, t), windDir: lerp(a.windDir, b.windDir, t)
      });
    }
  }
  out.push(levels.at(-1));
  return out;
}

function renderSkewT() {
  const svg = $('#skewT');
  svg.innerHTML = '';
  const w = svg.clientWidth || 620, h = svg.clientHeight || 620, pad = 42;
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  const pMin = 100, pMax = 1050, tMin = -45, tMax = 52, skew = 34 * state.zoom;
  const y = (p) => pad + (Math.log(pMax) - Math.log(p)) / (Math.log(pMax) - Math.log(pMin)) * (h - pad * 1.7) + state.pan.y;
  const x = (t, p) => pad + ((t - tMin) / (tMax - tMin)) * (w - pad * 2) + (Math.log(pMax) - Math.log(p)) * skew + state.pan.x;
  [1000, 850, 700, 500, 300, 200, 100].forEach((p) => {
    svg.append(svgEl('line', { x1: pad, x2: w - pad, y1: y(p), y2: y(p), stroke: 'rgba(137,177,206,.22)' }));
    svg.append(svgEl('text', { x: 8, y: y(p) + 4, class: 'axis-label' }, `${p}`));
  });
  const levels = smoothLevels(80);
  const env = levels.map((l) => ({ x: x(l.temp, l.pressure), y: y(l.pressure), level: l }));
  const dew = levels.map((l) => ({ x: x(l.dew, l.pressure), y: y(l.pressure), level: l }));
  const sfc = state.levels[0] || makeLevel(0);
  const parcel = levels.map((l) => {
    const dry = sfc.temp - 9.8 * l.height / 1000;
    const moist = sfc.temp - 5.7 * l.height / 1000 + Math.max(0, sfc.dew - 16) * 0.04;
    const lcl = estimateLcl(sfc);
    const pt = l.height < lcl ? dry : moist - (lcl / 1000) * 4.1;
    return { x: x(pt, l.pressure), y: y(l.pressure), level: { ...l, temp: pt } };
  });
  svg.append(svgEl('path', { d: pathFrom(env), fill: 'none', stroke: 'var(--red)', 'stroke-width': 3, 'stroke-linecap': 'round' }));
  svg.append(svgEl('path', { d: pathFrom(dew), fill: 'none', stroke: 'var(--green)', 'stroke-width': 3, 'stroke-linecap': 'round' }));
  svg.append(svgEl('path', { d: pathFrom(parcel), fill: 'none', stroke: 'var(--cyan)', 'stroke-width': 2, 'stroke-dasharray': '7 5' }));
  state.levels.forEach((l) => {
    const yy = y(l.pressure);
    svg.append(svgEl('line', { x1: pad, x2: w - pad, y1: yy, y2: yy, stroke: 'rgba(255,209,102,.18)' }));
    svg.append(svgEl('text', { x: pad + 5, y: yy - 5, class: 'height-label' }, `${Math.round(l.height / 1000 * 10) / 10} km`));
  });
  addHoverMarkers(svg, [...env.map((p) => ({ ...p, type: 'Temp' })), ...dew.map((p) => ({ ...p, type: 'Dew point' })), ...parcel.map((p) => ({ ...p, type: 'Parcel' }))]);
}

function renderHodograph() {
  const svg = $('#hodograph');
  svg.innerHTML = '';
  const w = svg.clientWidth || 520, h = svg.clientHeight || 390, cx = w / 2, cy = h / 2, scale = Math.min(w, h) / 190;
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  const defs = svgEl('defs');
  const marker = svgEl('marker', { id: 'arrow', markerWidth: 8, markerHeight: 8, refX: 6, refY: 3, orient: 'auto' });
  marker.append(svgEl('path', { d: 'M0,0 L0,6 L7,3 z', fill: 'currentColor' }));
  defs.append(marker);
  svg.append(defs);
  for (let r = 20; r <= 90; r += 10) svg.append(svgEl('circle', { cx, cy, r: r * scale, fill: 'none', stroke: 'rgba(137,177,206,.18)', 'stroke-dasharray': r % 20 ? '4 5' : '' }));
  svg.append(svgEl('line', { x1: 10, x2: w - 10, y1: cy, y2: cy, stroke: 'rgba(137,177,206,.25)' }));
  svg.append(svgEl('line', { x1: cx, x2: cx, y1: 10, y2: h - 10, stroke: 'rgba(137,177,206,.25)' }));
  const levels = smoothLevels(75);
  const points = levels.map((l) => { const c = windComponents(l.windSpeed, l.windDir); return { x: cx + c.u * scale, y: cy - c.v * scale, level: l, u: c.u, v: c.v }; });
  for (let i = 0; i < points.length - 1; i++) {
    const hue = lerp(135, 285, clamp(points[i].level.height / 12000, 0, 1));
    svg.append(svgEl('line', { x1: points[i].x, y1: points[i].y, x2: points[i + 1].x, y2: points[i + 1].y, stroke: `hsl(${hue} 95% 62%)`, 'stroke-width': 3.2, 'stroke-linecap': 'round' }));
  }
  const storm = windComponents(state.storm.speed, state.storm.dir);
  drawVector(svg, cx, cy, cx + storm.u * scale, cy - storm.v * scale, 'var(--yellow)', 'Storm');
  const mean06 = layerMeanWind(0, 6000); const shear06 = bulkShear(0, 6000);
  drawVector(svg, cx, cy, cx + mean06.u * scale, cy - mean06.v * scale, 'var(--cyan)', 'Mean 0–6 km');
  drawVector(svg, points[0]?.x || cx, points[0]?.y || cy, (points[0]?.x || cx) + shear06.u * scale, (points[0]?.y || cy) - shear06.v * scale, 'var(--red)', 'Bulk shear');
  addHoverMarkers(svg, points.map((p) => ({ x: p.x, y: p.y, type: 'Wind', level: p.level })));
}
function drawVector(svg, x1, y1, x2, y2, color, label) {
  svg.append(svgEl('line', { x1, y1, x2, y2, stroke: color, 'stroke-width': 2.5, 'marker-end': 'url(#arrow)' }));
  svg.append(svgEl('text', { x: x2 + 5, y: y2 - 5, fill: color, 'font-size': 11, 'font-weight': 800 }, label));
}

function levelAtHeight(height) {
  const levels = [...state.levels].sort((a, b) => a.height - b.height);
  if (height <= levels[0].height) return levels[0];
  for (let i = 0; i < levels.length - 1; i++) {
    if (height <= levels[i + 1].height) {
      const a = levels[i], b = levels[i + 1], t = (height - a.height) / (b.height - a.height || 1);
      return { height, temp: lerp(a.temp, b.temp, t), dew: lerp(a.dew, b.dew, t), pressure: lerp(a.pressure, b.pressure, t), windSpeed: lerp(a.windSpeed, b.windSpeed, t), windDir: lerp(a.windDir, b.windDir, t) };
    }
  }
  return levels.at(-1);
}
function layerMeanWind(bottom, top) {
  let u = 0, v = 0, n = 0;
  for (let z = bottom; z <= top; z += 250) { const l = levelAtHeight(z); const c = windComponents(l.windSpeed, l.windDir); u += c.u; v += c.v; n++; }
  return { u: u / n, v: v / n, ...windFromComponents(u / n, v / n) };
}
function bulkShear(bottom, top) { const a = windComponents(levelAtHeight(bottom).windSpeed, levelAtHeight(bottom).windDir); const b = windComponents(levelAtHeight(top).windSpeed, levelAtHeight(top).windDir); return { u: b.u - a.u, v: b.v - a.v, speed: Math.hypot(b.u - a.u, b.v - a.v) }; }
function estimateLcl(sfc = state.levels[0]) { return clamp(125 * (sfc.temp - sfc.dew), 80, 3200); }
function calcSrh(top) {
  const storm = windComponents(state.storm.speed, state.storm.dir);
  let srh = 0;
  for (let z = 0; z < top; z += 250) {
    const a = windComponents(levelAtHeight(z).windSpeed, levelAtHeight(z).windDir);
    const b = windComponents(levelAtHeight(z + 250).windSpeed, levelAtHeight(z + 250).windDir);
    srh += ((a.u - storm.u) * (b.v - a.v) - (a.v - storm.v) * (b.u - a.u));
  }
  return Math.max(0, srh * 0.5144 * 0.5144);
}
function derivedParams() {
  const sfc = state.levels[0];
  const lapse03 = (sfc.temp - levelAtHeight(3000).temp) / 3;
  const dewFactor = clamp((sfc.dew - 10) / 13, 0, 1.4);
  const capeAuto = clamp((lapse03 - 5.5) * 850 * dewFactor + (sfc.temp - 18) * 95, 0, 6500);
  const cap = state.levels.find((l) => l.capeOverride !== '')?.capeOverride;
  const cin = state.levels.find((l) => l.cinOverride !== '')?.cinOverride;
  const cape = cap !== undefined ? Number(cap) : capeAuto;
  const cinAuto = -clamp(120 - cape / 45 + Math.max(0, 14 - sfc.dew) * 9, 0, 250);
  const lcl = estimateLcl(sfc), lfc = cape > 200 ? clamp(lcl + 550 - cape / 10, lcl + 80, 2600) : 0;
  const el = cape > 200 ? clamp(8500 + cape * 0.95, 9000, 15500) : 0;
  const srh01 = calcSrh(1000), srh03 = calcSrh(3000), shear06 = bulkShear(0, 6000).speed;
  const stp = clamp((cape / 1500) * (srh01 / 150) * (shear06 / 35) * ((2000 - lcl) / 1000) * ((150 + (cin !== undefined ? Number(cin) : cinAuto)) / 125), 0, 20);
  const ehi = (cape * srh03) / 160000;
  return { cape, cin: cin !== undefined ? Number(cin) : cinAuto, lcl, lfc, el, srh01, srh03, shear06, stp, ehi };
}
function renderParams() {
  const p = derivedParams();
  const cards = [
    ['CAPE', `${Math.round(p.cape)} J/kg`], ['CIN', `${Math.round(p.cin)} J/kg`], ['LCL', `${Math.round(p.lcl)} m`], ['LFC', `${Math.round(p.lfc)} m`],
    ['EL', `${Math.round(p.el)} m`], ['SRH 0–1 km', `${Math.round(p.srh01)} m²/s²`], ['SRH 0–3 km', `${Math.round(p.srh03)} m²/s²`],
    ['Bulk shear 0–6 km', `${Math.round(p.shear06)} kt`], ['STP', p.stp.toFixed(2)], ['EHI', p.ehi.toFixed(2)]
  ];
  $('#paramsGrid').innerHTML = cards.map(([k, v]) => `<div class="param-card"><span>${k}</span><strong>${v}</strong></div>`).join('');
}
function addHoverMarkers(svg, points) {
  const tooltip = $('#tooltip');
  points.forEach((p) => {
    const c = svgEl('circle', { cx: p.x, cy: p.y, r: 4, fill: 'transparent', class: 'marker' });
    c.addEventListener('pointermove', (event) => {
      const l = p.level;
      tooltip.hidden = false;
      tooltip.style.left = `${event.clientX + 12}px`; tooltip.style.top = `${event.clientY + 12}px`;
      tooltip.innerHTML = `<strong>${p.type}</strong><br>${Math.round(l.height)} m · ${Math.round(l.pressure || pressureFromHeight(l.height))} mb<br>T ${l.temp?.toFixed(1)}°C · Td ${l.dew?.toFixed?.(1) ?? '—'}°C<br>Wind ${Math.round(l.windDir || 0)}°/${Math.round(l.windSpeed || 0)} kt`;
    });
    c.addEventListener('pointerleave', () => { tooltip.hidden = true; });
    svg.append(c);
  });
}
function renderVisuals() { state.levels = state.levels.map(enrich).sort((a, b) => a.height - b.height); renderSkewT(); renderHodograph(); renderParams(); updateUnits(); }
function renderAll() { renderVisuals(); renderTable(); }
function updateUnits() {
  $('[data-unit="height"]').textContent = state.units === 'metric' ? 'm' : 'ft';
  document.querySelectorAll('[data-unit="temp"]').forEach((e) => e.textContent = state.units === 'metric' ? '°C' : '°F');
  $('[data-unit="wind"]').textContent = state.units === 'metric' ? 'kt' : 'mph';
  $('#unitBtn').textContent = `Units: ${state.units === 'metric' ? 'Metric' : 'Imperial'}`;
}

$('#levelTable').addEventListener('input', (event) => {
  if (!event.target.matches('input')) return;
  const index = Number(event.target.dataset.index), field = event.target.dataset.field;
  const raw = event.target.value;
  state.levels[index][field] = raw === '' && field.includes('Override') ? '' : storageValue(field, Number(raw));
  if (field === 'height') state.levels[index].pressure = pressureFromHeight(state.levels[index].height);
  if (field === 'pressure') state.levels[index].height = heightFromPressure(state.levels[index].pressure);
  renderVisuals();
});
$('#levelTable').addEventListener('change', () => renderAll());
$('#addLevelBtn').addEventListener('click', () => { const last = state.levels.at(-1) || makeLevel(0); state.levels.push(enrich({ ...last, height: last.height + 500, pressure: pressureFromHeight(last.height + 500), temp: last.temp - 3, dew: last.dew - 4 })); renderAll(); });
$('#unitBtn').addEventListener('click', () => { state.units = state.units === 'metric' ? 'imperial' : 'metric'; renderTable(); updateUnits(); });
$('#randomizeBtn').addEventListener('click', () => $('#randomDialog').showModal());
$('#sigScale').addEventListener('input', (e) => $('#sigValue').textContent = e.target.value);
$('#generateBtn').addEventListener('click', () => generateSounding($('#randomMode').value, Number($('#sigScale').value)));
$('#presetBtn').addEventListener('click', () => generateSounding('tornado', 15));
$('#stormDir').addEventListener('input', (e) => { state.storm.dir = Number(e.target.value); renderHodograph(); renderParams(); });
$('#stormSpeed').addEventListener('input', (e) => { state.storm.speed = Number(e.target.value); renderHodograph(); renderParams(); });
document.querySelectorAll('[data-zoom]').forEach((b) => b.addEventListener('click', () => { state.zoom *= b.dataset.zoom === 'in' ? 1.15 : 0.87; renderSkewT(); }));
$('#resetViewBtn').addEventListener('click', () => { state.zoom = 1; state.pan = { x: 0, y: 0 }; renderSkewT(); });
$('#saveBtn').addEventListener('click', () => localStorage.setItem('rawrSounding', JSON.stringify(state)));
$('#loadInput').addEventListener('change', async (event) => { const file = event.target.files[0]; if (!file) return; Object.assign(state, JSON.parse(await file.text())); renderAll(); });
$('#exportDataBtn').addEventListener('click', () => download('sounding.json', JSON.stringify({ levels: state.levels, storm: state.storm, params: derivedParams() }, null, 2), 'application/json'));
$('#exportImageBtn').addEventListener('click', () => download('sounding-workstation.svg', `<svg xmlns="${NS}" width="1200" height="620"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml">${$('.dashboard').outerHTML}</div></foreignObject></svg>`, 'image/svg+xml'));
function download(filename, content, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([content], { type })); a.download = filename; a.click(); URL.revokeObjectURL(a.href); }

let drag;
$('#skewT').addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, pan: { ...state.pan } }; $('#skewT').setPointerCapture(e.pointerId); });
$('#skewT').addEventListener('pointermove', (e) => { if (!drag) return; state.pan = { x: drag.pan.x + e.clientX - drag.x, y: drag.pan.y + e.clientY - drag.y }; renderSkewT(); });
$('#skewT').addEventListener('pointerup', () => { drag = null; });
window.addEventListener('resize', () => renderAll());

generateSounding('tornado', 12);
