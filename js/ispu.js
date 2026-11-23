/*
 * Kategori ISPU untuk PM2.5 rata-rata 24 jam (µg/m³), Permen LHK P.14/2020.
 * Warna mengikuti warna resmi ISPU. Batas atas tiap kelas dipakai untuk klasifikasi.
 */
const ISPU = [
  { kode: 0, nama: 'Baik',               maks: 15.5,     warna: '#2e9e4f' },
  { kode: 1, nama: 'Sedang',             maks: 55.4,     warna: '#2f6fd6' },
  { kode: 2, nama: 'Tidak Sehat',        maks: 150.4,    warna: '#f2c200' },
  { kode: 3, nama: 'Sangat Tidak Sehat', maks: 250.4,    warna: '#d7301f' },
  { kode: 4, nama: 'Berbahaya',          maks: Infinity, warna: '#1a1a1a' }
];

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
