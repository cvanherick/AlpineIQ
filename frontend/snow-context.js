const DAY_MS = 86_400_000;
const NASA_WMS = 'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi';
const LAYER = 'VIIRS_NOAA20_CorrectedReflectance_TrueColor';

async function satelliteImage(bounds, date) {
  const parameters = new URLSearchParams({
    SERVICE: 'WMS', REQUEST: 'GetMap', VERSION: '1.1.1', LAYERS: LAYER,
    SRS: 'EPSG:4326', STYLES: '', BBOX: bounds.join(','), WIDTH: '640',
    HEIGHT: '480', FORMAT: 'image/png', TRANSPARENT: 'TRUE', TIME: date,
  });
  const response = await fetch(NASA_WMS + '?' + parameters, { signal: AbortSignal.timeout(9000) });
  if (!response.ok || !response.headers.get('Content-Type')?.includes('image/png')) return null;
  const image = await createImageBitmap(await response.blob());
  // GIBS can return a solid black/transparent successful tile before processing.
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0, 32, 32);
  const pixels = context.getImageData(0, 0, 32, 32).data;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] && Math.max(...pixels.subarray(i, i + 3)) > 12) return image;
  }
  image.close();
  return null;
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
