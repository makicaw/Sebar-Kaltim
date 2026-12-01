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
  // Sumber peta ISPU yang tampil saat WebGIS dibuka: 'ispu' (dispersi sederhana tim), 'hysplit', atau 'gaussian'
  sumberAwal: 'ispu',

  // Periode kajian (32 hari)
  tanggalMulai: '2026-08-15',
  tanggalSelesai: '2026-09-15',

  // Tampilan awal peta
  pusat: [0.2, 116.6],
  zoom: 7,

  // Ukuran simbol titik api & bangunan mengikuti skala peta (ukuran tetap di permukaan bumi).
  // Ukuran dasar berlaku pada zoomAcuan; zoom +1 → 2×, zoom −1 → ½×, dibatasi minPx–maksPx.
  simbol: { zoomAcuan: 8, minPx: 3, maksPx: 64 },

  // Domain grid PM2.5: Kaltim + buffer sumber emisi lintas provinsi
  // (diperluas agar seluruh kontur HYSPLIT tim, ±112–120° BT, tampil utuh)
  grid: { barat: 111.9, selatan: -3.95, timur: 120.05, utara: 4.1, sel: 0.05 },

  data: {
    // Struktur folder data tim (01–08). File "olahan" dibuat oleh tools/siapkan_data.py.
    batas: 'data/08. BATAS KABUPATEN/batas_kabkota.geojson',   // geoBoundaries (BPS/OCHA 2020)
    fasilitas: 'data/06. FASILITAS/fasilitas_osm.geojson',      // OpenStreetMap
    penduduk: 'data/07. PENDUDUK/penduduk_kabkota.csv',
    titikApi: 'data/03. HOTSPOT/titik_api_webgis.json',         // olahan: FIRMS VIIRS 3 satelit, digabung per hari per sel 0,01°
    angin: 'data/05. ARAH ANGIN/angin_harian.csv',              // ERA5, rata-rata harian daratan Kaltim
    stasiunObs: 'data/stasiun_pm25.csv',                        // aqicn Samarinda, dikonversi ke µg/m³
    gambut: 'data/04. GAMBUT/gambut.geojson',                   // olahan dari 04. GAMBUT/gambut.shp
    // Bangunan penting dari tim (atribut ispu/terpapar/hari_tidaksehat = analisis tim)
    bangunan: {
      bandara: 'data/09. BANGUNAN/bandara_kaltim.geojson',
      faskes: 'data/09. BANGUNAN/faskes_kaltim.geojson',
      sekolah: 'data/09. BANGUNAN/sekolah_kaltim.geojson'
    },
    // ISPU dari model dispersi sederhana tim: indeks tanggal + satu GeoJSON per tanggal
    ispuIndeks: 'data/02. DISPERSI SEDERHANA/indeks.json',
    ispuFolder: 'data/02. DISPERSI SEDERHANA/',
    // Kontur HYSPLIT tim (olahan dari shapefile 01. HYSPLIT): indeks tanggal + satu GeoJSON per tanggal
    hysplitIndeks: 'data/01. HYSPLIT/webgis/indeks.json',
    hysplitFolder: 'data/01. HYSPLIT/webgis/',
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
