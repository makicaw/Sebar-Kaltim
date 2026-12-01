/*
 * Kategori ISPU untuk PM2.5 rata-rata 24 jam (µg/m³), Permen LHK P.14/2020.
 * Warna: satu gradasi abu-abu muda → hampir hitam (menyerupai pekatnya asap).
 * Batas atas tiap kelas dipakai untuk klasifikasi.
 */
const ISPU = [
  { kode: 0, nama: 'Baik',               maks: 15.5,     warna: '#e6e6e6' },
  { kode: 1, nama: 'Sedang',             maks: 55.4,     warna: '#b0b0b0' },
  { kode: 2, nama: 'Tidak Sehat',        maks: 150.4,    warna: '#7a7a7a' },
  { kode: 3, nama: 'Sangat Tidak Sehat', maks: 250.4,    warna: '#474747' },
  { kode: 4, nama: 'Berbahaya',          maks: Infinity, warna: '#141414' }
];

// Gradasi merah untuk grafik penduduk per kategori ISPU
const MERAH_ISPU = ['#fcd3c4', '#f99677', '#ef5a3c', '#c2161b', '#67000d'];

// Warna simbol api titik panas
const WARNA_API = { gambut: '#8B1A1A', mineral: '#F5A623' };

/** Ikon api (SVG) — warna bisa diatur, tidak seperti emoji 🔥. */
function svgApi(warna, ukuran) {
  return `<svg width="${ukuran}" height="${ukuran}" viewBox="0 0 24 24" aria-hidden="true">` +
    `<path d="M12 1.5c1.2 3.6 5.6 5.6 5.6 11.2A5.6 5.6 0 0 1 6.4 12.7c0-2.2 1.1-3.6 2.2-4.7.1 1.9 1.1 3 2.2 3.3C11.1 8.2 11.4 4.8 12 1.5z" ` +
    `fill="${warna}" stroke="#fff" stroke-width="1.3" stroke-linejoin="round"/>` +
    `<path d="M12 21.6c-1.9 0-3.1-1.3-3.1-3 0-1.7 1.4-2.6 2.1-4 .5 1.1 1.4 1.4 1.9 1 .2 1.2 2.2 1.6 2.2 3.1 0 1.6-1.2 2.9-3.1 2.9z" fill="rgba(255,255,255,.55)"/></svg>`;
}

/**
 * Simbol bangunan (09. BANGUNAN): lingkaran berwarna dengan glyph putih, mengikuti konvensi peta umum
 * — pesawat = bandara, tanda + = fasilitas kesehatan, topi wisuda = sekolah.
 * Bila bangunan terpapar (analisis tim), tepinya diberi cincin merah.
 */
const BANGUNAN = {
  bandara: { nama: 'Bandara', warna: '#1565c0',
    glyph: '<path d="M21 16v-2l-8-5V3.5c0-.83-.67-1.5-1.5-1.5S10 2.67 10 3.5V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z" fill="#fff"/>' },
  faskes: { nama: 'Fasilitas kesehatan', warna: '#2e7d32',
    glyph: '<path d="M9.5 3h5v6.5H21v5h-6.5V21h-5v-6.5H3v-5h6.5z" fill="#fff"/>' },
  sekolah: { nama: 'Sekolah', warna: '#6a1b9a',
    glyph: '<path d="M5 13.18v4L12 21l7-3.82v-4L12 17l-7-3.82zM12 3L1 9l11 6 9-4.91V17h2V9L12 3z" fill="#fff"/>' }
};

function svgBangunan(jenis, ukuran, terpapar) {
  const b = BANGUNAN[jenis];
  return `<svg width="${ukuran}" height="${ukuran}" viewBox="0 0 28 28" aria-hidden="true">` +
    `<circle cx="14" cy="14" r="12" fill="${b.warna}" stroke="${terpapar ? '#ff1744' : '#fff'}" stroke-width="${terpapar ? 3 : 1.6}"/>` +
    `<g transform="translate(6.8 6.8) scale(.6)">${b.glyph}</g></svg>`;
}

// Ambang "terdampak" untuk analisis dampak: kategori Tidak Sehat ke atas
const AMBANG_TIDAK_SEHAT = 2;

function kategoriISPU(pm25) {
  for (const k of ISPU) if (pm25 <= k.maks) return k.kode;
  return 4;
}

function warnaISPU(pm25) {
  return ISPU[kategoriISPU(pm25)].warna;
}

function hexKeRGB(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
