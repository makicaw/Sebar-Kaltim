/*
 * PEMBACA DATA dan fungsi bantu geometri.
 */
async function ambilJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Gagal memuat ${url} (${r.status})`);
  return r.json();
}

/** CSV sederhana (pemisah koma, baris pertama = header). Angka otomatis dikonversi. */
async function ambilCSV(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Gagal memuat ${url} (${r.status})`);
  const baris = (await r.text()).trim().split(/\r?\n/);
  const kolom = baris[0].split(',').map(s => s.trim());
  return baris.slice(1).filter(b => b.trim()).map(b => {
    const isi = b.split(',');
    const o = {};
    kolom.forEach((k, i) => {
      const v = (isi[i] || '').trim();
      o[k] = v !== '' && !isNaN(v) ? Number(v) : v;
    });
    return o;
  });
}

/** Coba memuat; kembalikan null jika file tidak ada (untuk data opsional). */
async function cobaAmbil(fn, url) {
  try { return await fn(url); } catch (e) { return null; }
}

/* ---------- tanggal ---------- */
function daftarTanggal(mulai, selesai) {
  const out = [];
  const d = new Date(mulai + 'T00:00:00Z');
  const akhir = new Date(selesai + 'T00:00:00Z');
  while (d <= akhir) { out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
  return out;
}
function formatTanggal(iso) {
  const bln = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agt', 'Sep', 'Okt', 'Nov', 'Des'];
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${bln[m - 1]} ${y}`;
}

/* ---------- titik dalam poligon (ray casting) ---------- */
function titikDalamCincin(lon, lat, cincin) {
  let dalam = false;
  for (let i = 0, j = cincin.length - 1; i < cincin.length; j = i++) {
    const [xi, yi] = cincin[i], [xj, yj] = cincin[j];
    if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) dalam = !dalam;
  }
  return dalam;
}
function titikDalamGeometri(lon, lat, geom) {
  const poligon = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  for (const pol of poligon) {
    if (!titikDalamCincin(lon, lat, pol[0])) continue;
    let diLubang = false;
    for (let h = 1; h < pol.length; h++) if (titikDalamCincin(lon, lat, pol[h])) { diLubang = true; break; }
    if (!diLubang) return true;
  }
  return false;
}
function bboxGeometri(geom) {
  let b = [Infinity, Infinity, -Infinity, -Infinity];
  const poligon = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  for (const pol of poligon) for (const [x, y] of pol[0]) {
    if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y;
  }
  return b;
}
/** Nama kab/kota tempat titik berada (null = di luar Kaltim). */
function cariKabKota(lon, lat, batas) {
  for (const f of batas.features) {
    const b = f._bbox;
    if (lon < b[0] || lon > b[2] || lat < b[1] || lat > b[3]) continue;
    if (titikDalamGeometri(lon, lat, f.geometry)) return f.properties.nama;
  }
  return null;
}

/* ---------- GeoTIFF hasil model tim → grid ---------- */
let _geotiffSiap = null;
function muatPustakaGeoTIFF() {
  if (!_geotiffSiap) {
    _geotiffSiap = new Promise((ok, gagal) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/geotiff@2.1.3/dist-browser/geotiff.js';
      s.onload = ok; s.onerror = () => gagal(new Error('Pustaka geotiff gagal dimuat'));
      document.head.appendChild(s);
    });
  }
  return _geotiffSiap;
}

/**
 * Membaca GeoTIFF PM2.5 satu hari (EPSG:4326, satu band, µg/m³) menjadi objek grid
 * yang sama dengan keluaran hitungGridPM25(), sehingga analisis dampak memakai kode yang sama.
 */
async function bacaGridGeoTIFF(url) {
  await muatPustakaGeoTIFF();
  const r = await fetch(url);
  if (!r.ok) throw new Error(`GeoTIFF tidak ditemukan: ${url}`);
  const tiff = await GeoTIFF.fromArrayBuffer(await r.arrayBuffer());
  const img = await tiff.getImage();
  const [barat, selatan, timur, utara] = img.getBoundingBox();
  const nx = img.getWidth(), ny = img.getHeight();
  const nodata = img.getGDALNoData();
  const [band] = await img.readRasters();
  const sel = (timur - barat) / nx;
  const grid = { barat, selatan, timur, utara, sel, nx, ny,
    nilai: new Float32Array(nx * ny), dariLuar: new Float32Array(nx * ny), tanpaAtribusi: true };
  for (let baris = 0; baris < ny; baris++) {
    const j = ny - 1 - baris; // baris GeoTIFF dari utara, grid kita dari selatan
    for (let i = 0; i < nx; i++) {
      const v = band[baris * nx + i];
      grid.nilai[j * nx + i] = (nodata !== null && v === nodata) ? NaN : v;
    }
  }
  return grid;
}
