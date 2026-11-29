/*
 * KONFIGURASI WEBGIS SEBAR-Kaltim
 * Semua pengaturan yang biasanya perlu diubah ada di file ini.
 * Saat data asli tim sudah siap, cukup ganti path di bawah dan ubah MODE_DATA.
 */
const CONFIG = {
  judul: 'SEBAR-Kaltim',
  subjudul: 'Sistem Estimasi Sebaran Asap dan Risiko — Kelompok 4, Kelas 02',

  // 'hysplit' : PM2.5 harian dari kontur HYSPLIT tim (data/hysplit); tanggal tanpa kontur dihitung
  //             dengan model Gaussian dari titik api FIRMS + angin ERA5 asli.
  // 'contoh'  : PM2.5 dihitung di browser dari titik api + angin contoh (data sintetis).
  // 'geotiff' : PM2.5 harian dibaca dari GeoTIFF hasil model tim.
  MODE_DATA: 'hysplit',

  // Periode kajian (32 hari)
  tanggalMulai: '2026-08-15',
  tanggalSelesai: '2026-09-15',

  // Tampilan awal peta
  pusat: [0.2, 116.6],
  zoom: 7,

  // Domain grid PM2.5: Kaltim + buffer sumber emisi lintas provinsi
  grid: { barat: 113.8, selatan: -2.9, timur: 119.4, utara: 2.8, sel: 0.05 },

  data: {
    batas: 'data/batas_kabkota.geojson',          // geoBoundaries (BPS/OCHA 2020)
    fasilitas: 'data/fasilitas_osm.geojson',       // OpenStreetMap
    penduduk: 'data/penduduk_kabkota.csv',         // GANTI dengan angka BPS
    titikApi: 'data/titik_api.geojson',            // FIRMS VIIRS NOAA-20 (tools/siapkan_data.py)
    angin: 'data/angin_harian.csv',                // ERA5, rata-rata harian daratan Kaltim (tools/siapkan_data.py)
    stasiunObs: 'data/stasiun_pm25.csv',           // aqicn Samarinda, dikonversi ke µg/m³
    // Mode 'hysplit': indeks tanggal + satu GeoJSON kontur per tanggal
    hysplitIndeks: 'data/hysplit/indeks.json',
    hysplitFolder: 'data/hysplit/',
    // Data contoh lama (mode 'contoh'):
    titikApiContoh: 'data/contoh/titik_api_contoh.geojson',
    anginContoh: 'data/contoh/angin_harian_contoh.csv',
    // Mode 'geotiff': satu file per hari, {tgl} diganti YYYYMMDD
    pm25Tif: 'data/pm25/pm25_{tgl}.tif'
  },

  // Stasiun pembanding (koordinat PERKIRAAN, ganti dengan koordinat resmi stasiun)
  stasiun: { nama: 'Stasiun PM2.5 Samarinda', lat: -0.50, lon: 117.15 },

  // Parameter model dispersi (dipakai di mode 'contoh' dan panel on-the-fly)
  model: {
    latarXo: 11.4,          // µg/m³, PM2.5 latar dari validasi Orang 4 (1–14 Agt)
    koefFRE: 0.368,         // kg bahan terbakar per MJ energi radiatif (Wooster et al., 2005)
    efGambut: 16,           // g PM2.5 per kg bahan bakar — ASUMSI, sesuaikan referensi tim
    efMineral: 9,           // g PM2.5 per kg bahan bakar — ASUMSI, sesuaikan referensi tim
    jamAktif: 8,            // jam pembakaran efektif per hari (untuk rata-rata 24 jam)
    tinggiSumber: 50,       // m, tinggi efektif kepulan asap
    stabilitas: 'D',        // kelas Pasquill A–F
    sebaranArah: 15,        // derajat, ayunan arah angin dalam sehari (melebarkan plume harian)
    jarakMaks: 250000,      // m, plume tidak dihitung di luar jarak ini
    faktorKalibrasi: 1.0    // pengali hasil model (dari kalibrasi Orang 4)
  }
};
