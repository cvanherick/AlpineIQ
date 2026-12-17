const DAY_MS = 86_400_000;
const NASA_WMS = 'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi';
const NASA_LAYER = 'VIIRS_NOAA20_CorrectedReflectance_TrueColor';
const NOAA_RADAR_EXPORT = 'https://mapservices.weather.noaa.gov/eventdriven/rest/services/radar/radar_base_reflectivity/MapServer/export';

async function fetchVisiblePng(url, timeoutMs = 9000, minBrightness = 12) {
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok || !response.headers.get('Content-Type')?.includes('image/png')) {
    throw new Error('Imagery service unavailable');
  }
  const image = await createImageBitmap(await response.blob());
  // WMS/ArcGIS layers can return an empty transparent or blank dark frame.
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0, 32, 32);
  const pixels = context.getImageData(0, 0, 32, 32).data;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] && Math.max(...pixels.subarray(i, i + 3)) > minBrightness) return image;
  }
  image.close();
  return null;
}

async function satelliteImage(bounds, date) {
  const parameters = new URLSearchParams({
    SERVICE: 'WMS', REQUEST: 'GetMap', VERSION: '1.1.1', LAYERS: NASA_LAYER,
    SRS: 'EPSG:4326', STYLES: '', BBOX: bounds.join(','), WIDTH: '640',
    HEIGHT: '480', FORMAT: 'image/png', TRANSPARENT: 'TRUE', TIME: date,
  });
  return fetchVisiblePng(NASA_WMS + '?' + parameters, 9000, 12);
}

export async function fetchSatelliteContext(bounds) {
  const now = Date.now();
  for (let offset = 0; offset < 3; offset++) {
    const date = new Date(now - offset * DAY_MS).toISOString().slice(0, 10);
    const image = await satelliteImage(bounds, date).catch(() => null);
    if (image) return { image, date };
  }
  return null;
}

export async function fetchRadarContext(bounds) {
  const [west, south, east, north] = bounds;
  const width = 640;
  // ArcGIS adjusts the bounds if the requested aspect ratio does not match.
  const height = Math.max(1, Math.round(width * (north - south) / (east - west)));
  const parameters = new URLSearchParams({
    bbox: bounds.join(','),
    bboxSR: '4326',
    imageSR: '4326',
    layers: 'show:3',
    size: `${width},${height}`,
    format: 'png32',
    transparent: 'true',
    f: 'image',
  });
  try {
    const image = await fetchVisiblePng(NOAA_RADAR_EXPORT + '?' + parameters, 9000, 1);
    return { available: true, hasEchoes: Boolean(image), image, retrievedAt: Date.now() };
  } catch {
    return { available: false, image: null, retrievedAt: Date.now() };
  }
}
