# WebGIS SEBAR-Kaltim

WebGIS sebaran asap karhutla dan dampaknya di Kalimantan Timur, 15 Agustus – 15 September 2026.
Kelompok 4, Kelas 02, PjBL GD4103 Sistem Informasi Geografis ITB.

Dibangun dengan **Leaflet** (peta) dan **Chart.js** (grafik), tanpa server khusus: cukup di-hosting di GitHub Pages.

## Menjalankan di komputer sendiri

Browser tidak mau memuat file data jika `index.html` dibuka langsung (klik dua kali). Jalankan server lokal:

```
python WebGIS/tools/serve.py
```

lalu buka http://localhost:8000.

## Publikasi online (GitHub Pages)

1. Buat repositori GitHub baru, misalnya `sebar-kaltim`, lalu unggah **isi** folder `WebGIS/`.
2. Di repositori: *Settings → Pages → Source: Deploy from a branch → main / (root) → Save*.
3. Setelah 1–2 menit, WebGIS bisa diakses di `https://<username>.github.io/sebar-kaltim/`.
4. Setiap kali data diperbarui, cukup unggah ulang file di folder `data/`.

## Struktur

| File | Isi |
|---|---|
| `index.html` | Kerangka halaman: peta + panel samping |
| `css/style.css` | Tampilan |
| `js/config.js` | **Semua pengaturan**: mode data, path file, periode, parameter model |
| `js/ispu.js` | Kategori dan warna ISPU PM2.5 (Permen LHK P.14/2020) |
| `js/dispersi.js` | Model dispersi Gaussian (dipakai untuk data contoh dan simulasi on-the-fly) |
| `js/data.js` | Pembaca GeoJSON, CSV, GeoTIFF dan fungsi titik-dalam-poligon |
| `js/app.js` | Peta, layer, time slider, analisis dampak, grafik, unduh |
| `tools/serve.py` | Server lokal untuk uji |

## Data

| File | Status | Sumber |
|---|---|---|
| `data/batas_kabkota.geojson` | **Asli** | geoBoundaries gbOpen IDN ADM2 (BPS/OCHA 2020), 10 kab/kota |
| `data/fasilitas_osm.geojson` | **Asli** | OpenStreetMap via Overpass, diakses 16 Nov 2026: RS, klinik/puskesmas, sekolah, bandara, terminal ferry |
| `data/penduduk_kabkota.csv` | **Perkiraan** | Ganti dengan angka BPS (Kaltim Dalam Angka) |
| `data/contoh/titik_api_contoh.geojson` | **Sintetis** | Ganti dengan FIRMS VIIRS dari Orang 2 |
| `data/contoh/angin_harian_contoh.csv` | **Sintetis** | Ganti dengan ERA5 dari Orang 3 |
| `data/stasiun_pm25.csv` | Belum ada | Dari Orang 4, kolom `tanggal,pm25` |
| `data/pm25/pm25_YYYYMMDD.tif` | Belum ada | Hasil model terkalibrasi dari Orang 3 & 4 |

Selama memakai data sintetis, header WebGIS menampilkan lencana **MODE DATA CONTOH**.

## Mengganti data contoh dengan data tim

**Titik api (Orang 2)**: GeoJSON titik, EPSG:4326, satu file untuk 32 hari, dengan atribut:
`tanggal` (YYYY-MM-DD), `frp_mw` (angka), `lahan` (`gambut` atau `mineral`).
Simpan sebagai `data/titik_api.geojson` lalu ubah `CONFIG.data.titikApi`.

**Angin harian (Orang 3)**: CSV `tanggal,arah_deg,kecepatan_ms,pbl_m,hujan_mm`.
`arah_deg` = arah **dari mana** angin bertiup (konvensi meteorologi), rata-rata harian domain.
Dari ERA5: kecepatan = √(u²+v²), arah = (270 − atan2(v,u)·180/π) mod 360.

**PM2.5 hasil model (Orang 3 & 4)**: satu GeoTIFF per hari, satu band, nilai µg/m³ (sudah termasuk latar Xo
dan faktor kalibrasi), EPSG:4326, nodata diisi. Nama `pm25_20260815.tif`, dst., di folder `data/pm25/`.
Lalu ubah `MODE_DATA: 'geotiff'` di `js/config.js`. Ekspor dari QGIS: *Raster → Conversion → Translate*,
pilih CRS EPSG:4326, format GeoTIFF. Usahakan ukuran < 2 MB per file (potong sebatas domain di `CONFIG.grid`).

**Stasiun (Orang 4)**: `data/stasiun_pm25.csv` dengan kolom `tanggal,pm25` (µg/m³, rata-rata harian).
Ganti juga koordinat di `CONFIG.stasiun` dengan koordinat resmi stasiun.

## Metode di dalam WebGIS

**Kategori ISPU** PM2.5 24 jam: Baik ≤ 15,5; Sedang 15,6–55,4; Tidak Sehat 55,5–150,4;
Sangat Tidak Sehat 150,5–250,4; Berbahaya > 250,4 µg/m³.

**Model dispersi sederhana** (`js/dispersi.js`), per titik api:

- Laju emisi: Q [g/s] = FRP [MW] × 0,368 kg/MJ (Wooster et al., 2005) × EF [g/kg].
  EF gambut 16 dan mineral 9 g/kg adalah **asumsi awal** yang perlu dirujuk tim.
- Konsentrasi permukaan Gaussian plume dengan pantulan tanah; σy, σz Briggs (1973) pedesaan,
  kelas stabilitas Pasquill A–F; σy ditambah ayunan arah angin harian 15°.
- Jika plume melebihi lapisan batas (σz > 0,8 PBL), dianggap tercampur merata setinggi PBL.
- Rata-rata 24 jam: × jam aktif/24; pencucian hujan × e^(−0,05·hujan); × faktor kalibrasi; + latar Xo 11,4 µg/m³.

Keterbatasan: angin seragam di seluruh domain dan konstan sehari, tanpa kimia atmosfer dan topografi.
Model ini untuk simulasi cepat dan skenario; hasil utama tetap dari HYSPLIT terkalibrasi.

**Analisis dampak** (dihitung di browser untuk tanggal terpilih):

- Penduduk per kategori = penduduk kab/kota × porsi sel grid kab/kota pada kategori itu
  (asumsi sebaran merata; analisis akhir memakai zonal statistics WorldPop).
- Fasilitas terpapar = fasilitas OSM yang nilai PM2.5 di lokasinya ≥ Tidak Sehat.
- Durasi = jumlah hari rerata PM2.5 kab/kota ≥ Tidak Sehat selama 32 hari; person-days = Σ jiwa ≥ Tidak Sehat per hari.
- Porsi lintas batas = bagian PM2.5 asap yang berasal dari titik api di luar Kaltim (hanya di mode contoh / skenario).

## Memenuhi persyaratan KAK

| Persyaratan wajib | Di WebGIS |
|---|---|
| Diakses lewat URL, stabil | GitHub Pages |
| Layer parameter | Batas kab/kota, titik api (FRP), angin harian |
| Layer hasil model | PM2.5 harian per kategori ISPU, stasiun pembanding |
| Layer dampak | % penduduk ≥ Tidak Sehat per kab/kota, fasilitas terpapar |
| Peta dasar, legenda, skala | 3 peta dasar, legenda bisa dilipat, skala metrik |
| Kontrol layer + transparansi | Kontrol layer kanan atas, slider transparansi di panel |
| Pop-up atribut | Titik api, kab/kota, fasilitas, stasiun |
| Zoom, pencarian/penyaringan | Pilih kab/kota (zoom otomatis), filter kategori ISPU, slider tanggal |
| Ringkasan statistik dampak | Angka ringkasan, grafik per kategori, tabel per kab/kota, grafik stasiun |

| Nilai tambah | Di WebGIS |
|---|---|
| Pemodelan on-the-fly | Tambah/geser titik api, ubah angin, PBL, stabilitas, jam aktif, kalibrasi → dihitung ulang di browser |
| Time slider | Slider + tombol putar 32 hari |
| Unduh hasil | Tabel dampak (CSV) dan grid PM2.5 (CSV) |

## Atribusi

Batas administrasi: geoBoundaries (Runfola et al., 2020), sumber BPS/OCHA.
Fasilitas: © OpenStreetMap contributors, lisensi ODbL.
Peta dasar: OpenStreetMap, Esri World Imagery, CARTO.
