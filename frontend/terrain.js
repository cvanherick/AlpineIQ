import { createTerrain3D } from './terrain-3d.js';
import { createSnowOverlay } from './snow-overlay.js';
import { fetchResortRegistry } from './api.js';

const $ = id => document.getElementById(id);
const mountain = $('mountain');
const params = new URLSearchParams(location.search);

const resortMeta = {
  tahoe: {
    subtitle: 'California & Nevada',
    forecast: 'palisades-tahoe',
    overview: true,
    terrainDetail: true,
    resorts: [
      'palisades-tahoe', 'sierra-at-tahoe', 'heavenly', 'northstar', 'kirkwood',
      'mt-rose', 'diamond-peak', 'homewood', 'sugar-bowl', 'donner-ski-ranch', 'boreal',
    ],
  },
  palisades: {
    subtitle: 'Olympic Valley & Alpine Meadows · 6,200–9,050 ft',
    site: 'https://www.palisadestahoe.com/mountain-report',
    forecast: 'palisades-tahoe',
    terrainDetail: true,
  },
  sierra: {
    subtitle: 'Tahoe South · 6,640–8,852 ft',
    site: 'https://sierraattahoe.com/hours-of-operation/',
    forecast: 'sierra-at-tahoe',
  },
  mammoth: {
    subtitle: 'Eastern Sierra · 7,953–11,053 ft',
    site: 'https://www.mammothmountain.com/',
    forecast: 'mammoth-mountain',
  },
  bachelor: {
    subtitle: 'Central Oregon · Cascade Range',
    site: 'https://www.mtbachelor.com/the-mountain/mountain-report/',
    forecast: 'mt-bachelor',
  },
  'salt-lake-city': {
    subtitle: 'Utah · Wasatch Range',
    site: 'https://www.skiutah.com/snowreport/',
    linkLabel: 'Utah snow report ↗',
    timeZone: 'America/Denver',
    forecast: 'brighton',
    resorts: ['brighton', 'solitude', 'deer-valley', 'alta', 'snowbird'],
  },
};

const requestedResort = params.get('resort');
const resortMountain = Object.keys(resortMeta).find(key =>
  !resortMeta[key].resorts && resortMeta[key].forecast === requestedResort,
) || Object.keys(resortMeta).find(key => resortMeta[key].resorts?.includes(requestedResort));
const requestedMountain = params.get('mountain') || resortMountain;
const slug = requestedMountain === 'alpine-meadows' ? 'palisades' : requestedMountain;
if (Object.hasOwn(resortMeta, slug)) mountain.value = slug;
const root = mountain.value + '/';
document.title = mountain.selectedOptions[0].text + ' · AlpineIQ Snow Map';

const mountainMeta = resortMeta[mountain.value];
$('mountain-meta').textContent = mountainMeta.subtitle;
function setResortSite(url, label = 'Mountain report ↗') {
  const link = $('resort-site');
  link.hidden = !url;
  if (!url) return;
  link.href = url;
  link.textContent = label;
}
setResortSite(mountainMeta.site, mountainMeta.linkLabel);
if (mountainMeta.overview) $('resort-detail').textContent = 'Regional forecast';

const dataInformation = $('data-information');
const attribution = $('map-attribution');
const mapCredit = $('map-credit');
setTimeout(() => {
  if (document.activeElement === mapCredit) {
    mapCredit.addEventListener('blur', () => { mapCredit.hidden = true; }, { once: true });
  } else mapCredit.hidden = true;
}, 5000);

document.addEventListener('click', event => {
  if (dataInformation.open && !attribution.contains(event.target)) dataInformation.open = false;
});
attribution.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !dataInformation.open) return;
  dataInformation.open = false;
  dataInformation.querySelector('summary').focus();
});

mountain.onchange = () => location.assign('?' + new URLSearchParams({ mountain: mountain.value }));

const canvas = $('map');
const ctx = canvas.getContext('2d');
const colors = {
  novice: '#16885e', easy: '#16885e', intermediate: '#176bc9', advanced: '#192539',
  expert: '#713298', extreme: '#713298', lift: '#b0441b', peak: '#123b40', unknown: '#726d67',
};
const slope = ['#abcabe', '#f0db91', '#efa153', '#d5684a', '#8b3555', '#532763'];
const aspect = ['#4474bd', '#55b6cc', '#67c694', '#c0ce7a', '#f1ba60', '#e6805d', '#bc699b', '#81519d'];
const directions = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rgb = hex => hex.slice(1).match(/../g).map(c => parseInt(c, 16));

let metric = false;
try { metric = localStorage.getItem('alpineiq:units') === 'metric'; } catch {}
const unitLabel = () => metric ? '°C · cm · m' : '°F · in · ft';
$('units').textContent = unitLabel();
let layer = 0;

const elev = m => Math.round(metric ? m : m * 3.28084).toLocaleString('en-US') + (metric ? ' m' : ' ft');

async function get(file) {
  const res = await fetch(root + file);
  if (!res.ok) throw Error(file);
  return file.endsWith('json')
    ? res.json()
    : new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

const resortSlugs = mountainMeta.resorts ?? [mountainMeta.forecast];
const atlasResorts = fetchResortRegistry({ staticMode: true }).then(registry =>
  resortSlugs.map(slug => registry.find(resort => resort.slug === slug))
    .filter(resort => resort?.forecast_available && resort.coordinates),
).catch(error => { console.warn('Could not load resort locations', error); return []; });

Promise.all([...['relief.json', 'ski.json', 'height.bin'].map(get), atlasResorts])
  .then(init)
  .catch(error => {
    console.error(error);
    $('cursor').textContent = 'Terrain failed to load. Refresh to retry.';
  });

function init([meta, mapFeatures, buffer, resorts]) {
  const { width: w, height: h, west, north, dx, dy } = meta;
  const mx = 111320 * dx * Math.cos((north - h * dy / 2) * Math.PI / 180);
  const my = 111000 * dy;
  if (buffer.byteLength !== w * h * 2) throw new Error('Incomplete elevation grid');

  const encoded = new DataView(buffer);
  const z = new Uint16Array(w * h);
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < z.length; i++) {
    z[i] = encoded.getInt16(2 * i, true) + (i % w ? z[i - 1] : 0);
    lo = Math.min(lo, z[i]);
    hi = Math.max(hi, z[i]);
  }

  const index = (x, y) => clamp(Math.floor(y / my), 0, h - 1) * w + clamp(Math.floor(x / mx), 0, w - 1);
  const altitude = p => z[index(...p)] / 10;
  const toMap = (lon, lat) => [(lon - west) * mx / dx, (north - lat) * my / dy];
  const toCoords = ([x, y]) => [west + x / mx * dx, north - y / my * dy];
  const bounds = [west, north - h * dy, west + w * dx, north];

  const features = mapFeatures.filter(f => f.kind !== 'water' && f.kind !== 'place');
  let resortBounds = bounds;
  if (!mountainMeta.overview) {
    const runPoints = features.filter(feature => feature.kind === 'run').flatMap(feature => feature.points);
    const longitudes = runPoints.map(([lon]) => lon);
    const latitudes = runPoints.map(([, lat]) => lat);
    if (runPoints.length) resortBounds = [
      Math.min(...longitudes), Math.min(...latitudes), Math.max(...longitudes), Math.max(...latitudes),
    ];
  }

  const angle = new Float32Array(z.length);
  const facing = new Uint8Array(z.length);
  const shade = new Float32Array(z.length);
  for (let i = 0; i < z.length; i++) {
    const east = (z[i % w === w - 1 ? i : i + 1] - z[i % w ? i - 1 : i]) / (20 * mx);
    const south = (z[i + w >= z.length ? i : i + w] - z[i < w ? i : i - w]) / (20 * my);
    const rise = Math.hypot(east, south);
    angle[i] = Math.atan(rise) * 180 / Math.PI;
    facing[i] = Math.round(Math.atan2(-east, south) * 4 / Math.PI + 8) % 8;
    shade[i] = clamp(.52 + .62 * (.65 + .55 * east + .52 * south) / Math.sqrt(1 + rise * rise), .36, 1.1);
  }

  let textureDirty = true;
  let sampledPoint = null;

  const snow = createSnowOverlay({
    bounds,
    resortBounds,
    overview: mountainMeta.overview,
    rockUrl: root + 'rock.json',
    timeZone: mountainMeta.timeZone,
    toMap,
    elevationAt: (lon, lat) => altitude(toMap(lon, lat)),
    slopeAt: (lon, lat) => angle[index(...toMap(lon, lat))],
    aspectAt: (lon, lat) => directions[facing[index(...toMap(lon, lat))]],
    terrainDetail: mountainMeta.terrainDetail,
    aspectVisible: () => layer === 2,
    useMetric: () => metric,
    initial: params.get('snow'),
    initialModel: params.get('model'),
    initialHorizon: params.get('horizon') || (params.get('range') === '14d' ? '14d' : null),
    initialDepthDay: params.get('depth-day'),
    initialResort: resorts.find(resort => resort.slug === requestedResort)?.slug || mountainMeta.forecast,
    resorts,
    redraw: () => { textureDirty = true; draw(); },
    resetPoint: () => { sampledPoint = null; },
    setSampledPoint: ([lon, lat]) => { sampledPoint = toMap(lon, lat); },
  });

  mountain.onchange = () => {
    const next = new URLSearchParams({ mountain: mountain.value });
    if (snow.active()) next.set('snow', snow.active());
    if (snow.model()) next.set('model', snow.model());
    if (snow.horizon()) next.set('horizon', snow.horizon());
    if (snow.depthDay()) next.set('depth-day', snow.depthDay());
    if (show3D) next.set('view', '3d');
    location.assign('?' + next);
  };

  const raster = document.createElement('canvas');
  raster.width = w;
  raster.height = h;
  const rc = raster.getContext('2d');
  const pixels = rc.createImageData(w, h);
  const terrain = ['#81aa9b', '#aec4a5', '#cad1aa', '#d9cbb1', '#e9e3d7', '#f5f4eb'].map(rgb);
  const palettes = [terrain, slope.map(rgb), aspect.map(rgb)];
  const contourInterval = mountainMeta.overview ? 100 : 20;

  function paint() {
    const data = pixels.data;
    const pal = palettes[layer];
    const contours = $('lines').checked;
    const contourStep = contourInterval * 10;
    for (let i = 0; i < z.length; i++) {
      const t = (z[i] - lo) / (hi - lo) * 4.999;
      const k = Math.floor(t);
      let light = shade[i];
      if (contours && i >= w && i % w) {
        const band = Math.floor(z[i] / contourStep);
        if (Math.floor(z[i - 1] / contourStep) !== band || Math.floor(z[i - w] / contourStep) !== band) {
          light *= band % 5 ? .88 : .68;
        }
      }
      let col = pal;
      if (layer === 1) col = pal[Math.min(5, Math.floor(angle[i] / 10))];
      if (layer === 2) col = angle[i] < 1 ? [191, 199, 193] : pal[facing[i]];
      for (let j = 0; j < 3; j++) {
        data[4 * i + j] = light * (layer ? col[j] : pal[k][j] + (t - k) * (pal[k + 1][j] - pal[k][j]));
      }
      data[4 * i + 3] = 255;
    }
    rc.putImageData(pixels, 0, 0);
    textureDirty = true;
    terrainLegend();
  }

  function terrainLegend() {
    const labels = [
      [],
      ['0–10°', '10–20°', '20–30°', '30–40°', '40–50°', '50°+'],
      [...directions, 'Flat <1°'],
    ][layer];
    const swatches = [[], slope, [...aspect, '#bfc7c1']][layer];
    const legend = labels.map((s, i) =>
      `<span><i style="background:${swatches[i]}"></i>${s}</span>`,
    ).join('');
    const contours = $('lines').checked;
    $('terrain-legend').innerHTML = legend + (contours ? `<span>Contours ${elev(contourInterval)}</span>` : '');
    $('terrain-contours').setAttribute('aria-pressed', String(contours));
    const aspectKey = $('terrain-aspect-key');
    aspectKey.hidden = layer !== 2;
    aspectKey.innerHTML = layer === 2 ? legend : '';
  }

  for (const f of features) {
    f.xy = f.points.map(([lon, lat]) => [(lon - west) * mx / dx, (north - lat) * my / dy]);
    f.color = colors[f.kind] || colors[f.rating] || colors.unknown;
    f.path = new Path2D();
    f.xy.forEach(p => f.path.lineTo(...p));
  }

  const connector = features.find(f => f.kind === 'lift' && f.name === 'Base to Base Gondola');
  const mountainAreas = connector && mountain.value === 'palisades'
    ? [
      { name: 'Olympic Valley', point: connector.xy.reduce((n, p) => p[1] < n[1] ? p : n) },
      { name: 'Alpine Meadows', point: connector.xy.reduce((s, p) => p[1] > s[1] ? p : s) },
    ]
    : !mountainMeta.resorts ? [] : resorts.map(resort => ({
      name: resort.name,
      point: toMap(resort.coordinates.longitude, resort.coordinates.latitude),
    }));
  const places = mapFeatures.filter(f => f.kind === 'place').map(f => ({
    name: f.name, point: toMap(...f.points[0]),
  }));
  const lake = mapFeatures.find(f => f.kind === 'water');
  const shoreline = lake && new Path2D();
  if (shoreline) {
    for (const ring of lake.rings) {
      shoreline.moveTo(...toMap(...ring[0]));
      for (const point of ring.slice(1)) shoreline.lineTo(...toMap(...point));
      shoreline.closePath();
    }
    places.unshift({ name: lake.name, point: toMap(-120.025, 39.09), water: true });
  }

  const visible = f => $(f.kind)?.checked;

  let W, H, cx, cy, scale, base;
  const scene = $('scene');
  const texture = document.createElement('canvas');
  texture.width = w > 1500 ? 2048 : 1024;
  texture.height = mountainMeta.overview ? 2048 : 1024;
  let renderer;
  let show3D = false;
  let rotation = -.24;
  let tilt = .88;

  const view = () => ({ width: W, height: H, cx, cy, scale, rotation, tilt });
  const project = ([x, y]) => show3D
    ? renderer.project(x, y, view())
    : [W / 2 + (x - cx) * scale, H / 2 + (y - cy) * scale];
  const inverse = (x, y) => show3D
    ? renderer.pick(x, y, view())
    : [cx + (x - W / 2) / scale, cy + (y - H / 2) / scale];

  function fit(points, coverage = .72) {
    const xs = points.map(p => p[0]);
    const ys = points.map(p => p[1]);
    const a = Math.min(...xs), b = Math.max(...xs), c = Math.min(...ys), d = Math.max(...ys);
    cx = (a + b) / 2;
    cy = (c + d) / 2;
    scale = Math.min(W * .9 / Math.max(1, b - a), H * coverage / Math.max(1, d - c), base * 12);
  }

  function resize(reset = false) {
    const width = $('viewer').clientWidth;
    const height = $('viewer').clientHeight;
    if (!width || !height) return;
    if (!reset && width === W && height === H) return;
    const previousBase = base;
    W = width;
    H = height;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = W * ratio;
    canvas.height = H * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    if (renderer && (scene.width !== canvas.width || scene.height !== canvas.height)) {
      scene.width = canvas.width;
      scene.height = canvas.height;
    }
    base = Math.min(W / (w * mx), H / (h * my));
    if (reset || !previousBase) {
      const terrainFrame = [[0, 0], [w * mx, h * my]];
      if (mountainMeta.terrainDetail || mountainMeta.overview) fit(terrainFrame, .94);
      else {
        const framePoints = features.filter(f => f.kind !== 'peak').flatMap(f => f.xy);
        fit(framePoints.length ? framePoints : terrainFrame);
      }
    } else {
      scale = clamp(scale * base / previousBase, base, base * 16);
    }
    draw();
  }

  function home() { resize(true); }

  function drawTexture(target, active, strokeScale) {
    target.save();
    target.beginPath();
    target.rect(0, 0, w * mx, h * my);
    target.clip();
    target.drawImage(raster, 0, 0, w * mx, h * my);
    if (shoreline) {
      target.fillStyle = '#77a9bc';
      target.fill(shoreline, 'evenodd');
    }
    snow.paint(target);
    if (shoreline) {
      target.strokeStyle = '#245a6b';
      target.lineWidth = 1.2 / strokeScale;
      target.stroke(shoreline);
    }

    if ($('run').checked || $('lift').checked) {
      target.lineCap = target.lineJoin = 'round';
      for (const f of active) {
        if (f.kind === 'peak') continue;
        const lift = f.kind === 'lift';
        target.globalAlpha = .58;
        target.strokeStyle = '#ffffffb0';
        target.lineWidth = (lift ? 3.2 : 2.4) / strokeScale;
        target.stroke(f.path);
        target.strokeStyle = f.color;
        target.lineWidth = (lift ? 1.8 : 1.35) / strokeScale;
        if (lift) target.setLineDash([5 / strokeScale, 3 / strokeScale]);
        target.stroke(f.path);
        target.setLineDash([]);
      }
    }
    target.restore();
  }

  function refreshTexture(active) {
    const target = texture.getContext('2d');
    const textureScaleX = texture.width / (w * mx);
    const textureScaleY = texture.height / (h * my);
    target.setTransform(textureScaleX, 0, 0, textureScaleY, 0, 0);
    drawTexture(target, active, Math.min(textureScaleX, textureScaleY) * 1.35);
    renderer.setTexture(texture);
    textureDirty = false;
  }

  function draw() {
    cx = clamp(cx, 0, w * mx);
    cy = clamp(cy, 0, h * my);
    ctx.clearRect(0, 0, W, H);
    const active = features.filter(visible);
    if (show3D) {
      if (textureDirty) refreshTexture(active);
      renderer.draw(view());
    } else {
      ctx.save();
      ctx.translate(...project([0, 0]));
      ctx.scale(scale, scale);
      drawTexture(ctx, active, scale);
      ctx.restore();
    }

    const used = [
      [0, 0, 420, 74],
      [W - 65, 0, W, 240],
      [0, H - 72, 260, H],
      [W - 265, H - 105, W, H],
    ];
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.font = 'bold 12px system-ui';

    for (const area of mountainAreas) {
      const [x, y] = project(area.point);
      const width = ctx.measureText(area.name).width + 16;
      if (x < width / 2 || x > W - width / 2 || y < 36 || y > H - 15 ||
          used.some(([l, t, a, b]) => x + width / 2 > l && x - width / 2 < a && y > t && y - 25 < b)) continue;
      used.push([x - width / 2, y - 25, x + width / 2, y + 4]);
      ctx.fillStyle = 'rgba(16, 27, 32, .88)';
      ctx.beginPath();
      ctx.roundRect(x - width / 2, y - 24, width, 21, 6);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillText(area.name, x, y - 9);
    }

    for (const place of places) {
      const [x, y] = project(place.point);
      ctx.font = place.water ? 'italic 600 15px system-ui' : '600 11px system-ui';
      const r = ctx.measureText(place.name).width / 2 + 5;
      if (x < r || x > W - r || y < 16 || y > H - 5 ||
          used.some(([l, t, a, b]) => x + r > l && x - r < a && y + 4 > t && y - 16 < b)) continue;
      used.push([x - r, y - 16, x + r, y + 4]);
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.strokeText(place.name, x, y);
      ctx.fillStyle = '#102d37';
      ctx.fillText(place.name, x, y);
    }

    for (const f of active) {
      if (f.kind !== 'peak' || (mountainMeta.overview && scale < .028)) continue;
      const p = f.xy[0];
      const [x, y] = project(p);
      const label = '▲ ' + f.name + ' · ' + elev(altitude(p));
      ctx.font = '600 11px system-ui';
      const r = ctx.measureText(label).width / 2 + 5;
      if (x < r || x > W - r || y < 16 || y > H - 5 ||
          used.some(([l, t, a, b]) => x + r > l && x - r < a && y > t && y - 16 < b)) continue;
      used.push([x - r, y - 16, x + r, y + 4]);
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(255,255,255,0.92)';
      ctx.strokeText(label, x, y - 6);
      ctx.fillStyle = '#102d37';
      ctx.fillText(label, x, y - 6);
      ctx.beginPath();
      ctx.arc(x, y, 3.2, 0, 2 * Math.PI);
      ctx.fillStyle = colors.peak;
      ctx.fill();
      ctx.strokeStyle = 'white';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    const cellThreshold = snow.active() === 'depth'
      ? .00833 / dx * mx * scale > 43
      : 2000 * scale > 52;
    if (cellThreshold) {
      ctx.font = '700 11px system-ui';
      const shownSources = new Set();
      for (const label of snow.cellLabels()) {
        if (label.source && shownSources.has(label.source)) continue;
        const [x, y] = project(label.position);
        const r = ctx.measureText(label.text).width / 2 + 6;
        if (x < r || x > W - r || y < 16 || y > H - 10 ||
            used.some(([l, t, a, b]) => x + r > l && x - r < a && y + 9 > t && y - 9 < b)) continue;
        used.push([x - r, y - 9, x + r, y + 9]);
        if (label.source) shownSources.add(label.source);
        ctx.fillStyle = 'rgba(251, 253, 250, 0.92)';
        ctx.beginPath();
        ctx.roundRect(x - r, y - 10, 2 * r, 18, 6);
        ctx.fill();
        ctx.strokeStyle = 'rgba(20, 54, 81, 0.16)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = '#102b44';
        ctx.fillText(label.text, x, y + 3);
      }
    }

    if (sampledPoint) {
      const [x, y] = project(sampledPoint);
      ctx.beginPath();
      ctx.arc(x, y, 6, 0, 2 * Math.PI);
      ctx.fillStyle = '#1d4b8c';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.2;
      ctx.stroke();
    }

    const steps = metric ? [50000, 20000, 10000, 5000, 2000, 1000, 500, 250, 100, 50, 10, 1]
      : [528000, 264000, 105600, 52800, 26400, 10560, 5280, 2000, 1000, 500, 250, 100, 50, 10, 1];
    const unitScale = metric ? 1 : .3048;
    const dist = steps.find(step => step * scale * unitScale <= 100);
    const largeUnit = metric ? 1000 : 5280;
    $('scale').style.width = dist * scale * unitScale + 'px';
    $('scale').textContent = dist >= largeUnit ? dist / largeUnit + (metric ? ' km' : ' mi')
      : dist + (metric ? ' m' : ' ft');
    $('scale').hidden = show3D;
    $('north').querySelector('span').style.transform = show3D ? `rotate(${-rotation}rad)` : '';
    inspect(W / 2, H / 2);
  }

  function inspect(x, y) {
    const pt = inverse(x, y);
    if (!pt || pt[0] < 0 || pt[1] < 0 || pt[0] >= w * mx || pt[1] >= h * my) {
      $('cursor').textContent = 'Outside terrain coverage';
      return;
    }
    const i = index(...pt);
    $('cursor').textContent = elev(z[i] / 10) + ' · ' + angle[i].toFixed(0) + '° ' +
      (angle[i] < 1 ? 'flat' : directions[facing[i]]) + snow.snowText(...toCoords(pt));
  }

  function zoom(factor, x = W / 2, y = H / 2) {
    const pt = show3D ? null : inverse(x, y);
    scale = clamp(scale * factor, base, base * 16);
    if (pt) {
      cx = pt[0] - (x - W / 2) / scale;
      cy = pt[1] - (y - H / 2) / scale;
    }
    draw();
  }

  function pan(dx, dy) {
    const theta = show3D ? rotation : 0;
    const east = dx / scale;
    const south = dy / (show3D ? scale * Math.cos(tilt) : scale);
    cx -= Math.cos(theta) * east - Math.sin(theta) * south;
    cy -= Math.sin(theta) * east + Math.cos(theta) * south;
  }

  const pointers = new Map();
  let start, drag;
  canvas.onpointerdown = e => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, [e.offsetX, e.offsetY]);
    start = [e.offsetX, e.offsetY];
    drag = pointers.size > 1;
  };
  canvas.onpointermove = e => {
    const x = e.offsetX, y = e.offsetY, old = pointers.get(e.pointerId);
    if (old) {
      const other = [...pointers.entries()].find(([id]) => id !== e.pointerId)?.[1];
      if (other) {
        const dist = p => Math.hypot(p[0] - other[0], p[1] - other[1]);
        pan((x - old[0]) / 2, (y - old[1]) / 2);
        zoom(dist([x, y]) / Math.max(1, dist(old)), (x + other[0]) / 2, (y + other[1]) / 2);
      } else {
        if (Math.hypot(x - start[0], y - start[1]) > 4) drag = true;
        if (show3D && !e.shiftKey) {
          rotation -= (x - old[0]) * .009;
          tilt = clamp(tilt + (y - old[1]) * .008, .3, 1.22);
        } else {
          pan(x - old[0], y - old[1]);
        }
        draw();
      }
      pointers.set(e.pointerId, [x, y]);
    }
    inspect(x, y);
  };
  canvas.onpointercancel = e => pointers.delete(e.pointerId);
  function selectMapPoint(x, y) {
    const pt = inverse(x, y);
    if (!pt || pt[0] < 0 || pt[1] < 0 || pt[0] >= w * mx || pt[1] >= h * my) return;
    sampledPoint = pt;
    snow.inspect(...toCoords(pt));
    inspect(x, y);
  }
  canvas.onpointerup = e => {
    pointers.delete(e.pointerId);
    if (!drag) selectMapPoint(e.offsetX, e.offsetY);
  };
  canvas.onwheel = e => { e.preventDefault(); zoom(Math.exp(-e.deltaY * .002), e.offsetX, e.offsetY); };
  canvas.onkeydown = e => {
    if (['+', '=', '-'].includes(e.key)) {
      e.preventDefault();
      zoom(e.key === '-' ? .75 : 1.33);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      selectMapPoint(W / 2, H / 2);
      return;
    }
    if (!e.key.startsWith('Arrow')) return;
    e.preventDefault();
    const horizontal = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft');
    const vertical = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp');
    if (show3D) {
      rotation += horizontal * .12;
      tilt = clamp(tilt + vertical * .075, .3, 1.22);
    } else {
      cx += horizontal * 60 / scale;
      cy += vertical * 60 / scale;
    }
    draw();
  };

  $('in').onclick = () => zoom(1.5);
  $('out').onclick = () => zoom(1 / 1.5);

  function toggle3D() {
    if (!renderer) {
      try {
        renderer = createTerrain3D(scene, w * mx, h * my, lo / 10, hi / 10, (x, y) => altitude([x, y]));
      } catch (error) {
        $('view-note').textContent = 'This browser could not start 3D terrain.';
        $('view-note').hidden = false;
        console.warn(error);
        return;
      }
    }
    show3D = !show3D;
    scene.hidden = !show3D;
    $('viewer').classList.toggle('is-3d', show3D);
    $('view-3d').setAttribute('aria-pressed', String(show3D));
    $('view-note').textContent = window.matchMedia('(pointer: coarse)').matches
      ? 'Drag to rotate · Two fingers to move and zoom'
      : 'Drag to rotate · Shift-drag to move';
    $('view-note').hidden = !show3D;
    canvas.setAttribute('aria-label', show3D
      ? '3D terrain. Drag or use the arrow keys to turn and tilt. Press plus or minus to zoom.'
      : 'Snowfall and terrain map. Drag or use the arrow keys to move, click any spot to inspect.');
    if (scene.width !== canvas.width || scene.height !== canvas.height) {
      scene.width = canvas.width;
      scene.height = canvas.height;
    }
    draw();
  }

  $('view-3d').onclick = toggle3D;
  $('home').onclick = () => {
    $('resort-jump').value = '';
    snow.focusResort(mountainMeta.forecast);
    setResortSite(mountainMeta.site, mountainMeta.linkLabel);
    sampledPoint = null;
    snow.clearPoint();
    textureDirty = true;
    rotation = -.24;
    tilt = .88;
    home();
  };
  if (mountainMeta.resorts && resorts.length) {
    const jump = $('resort-jump');
    jump.append(...resorts.map(resort => new Option(resort.name, resort.slug)));
    $('resort-jump-control').hidden = false;
    jump.onchange = () => {
      const resort = resorts.find(item => item.slug === jump.value);
      if (!resort) {
        $('home').click();
        return;
      }
      const { longitude, latitude } = resort.coordinates;
      snow.focusResort(resort.slug, true);
      setResortSite(resort.daily_conditions_url);
      [cx, cy] = toMap(longitude, latitude);
      scale = clamp(Math.min(W, H) / 3600, base, base * 16);
      snow.inspectResort(longitude, latitude, resort.name);
    };
    if (resorts.some(resort => resort.slug === requestedResort)) jump.value = requestedResort;
  }
  $('units').onclick = () => {
    metric = !metric;
    $('units').textContent = unitLabel();
    try { localStorage.setItem('alpineiq:units', metric ? 'metric' : 'imperial'); } catch {}
    terrainLegend();
    snow.refreshUnits();
    draw();
  };
  $('checks').onchange = () => { paint(); draw(); };
  $('terrain-contours').onclick = () => $('lines').click();
  const layerButtons = [...$('layers').children];
  $('terrain-aspect').onclick = () => layerButtons[layer === 2 ? 0 : 2].click();
  layerButtons.forEach((button, i) => button.onclick = () => {
    layer = i;
    layerButtons.forEach(b => b.setAttribute('aria-pressed', String(b === button)));
    $('terrain-aspect').setAttribute('aria-pressed', String(layer === 2));
    paint();
    draw();
  });

  paint();
  home();
  if ($('resort-jump').value) $('resort-jump').onchange();
  new ResizeObserver(() => resize()).observe($('viewer'));
  if (params.get('view') === '3d') toggle3D();
  snow.load();
}
