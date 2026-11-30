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
| `data/titik_api.geojson` | **Asli** | FIRMS VIIRS NOAA-20 (Orang 2), 21.966 titik, confidence nominal & tinggi. Atribut `lahan` dari tumpang susun dengan peta gambut: 3.867 gambut (165 di Kaltim), 18.099 mineral |
| `data/gambut.geojson` | **Asli** | Sebaran gambut dari `data/gambut/gambut.shp` (tim), 175 poligon; ±164 ribu ha di Kaltim |
| `data/angin_harian.csv` | **Asli** | ERA5 (Orang 3), rata-rata harian 168 titik grid di daratan Kaltim. PBL 900 m & hujan 0 mm = nilai bawaan (belum ada di data) |
| `data/ISPU/` | **Asli, 32/32 hari** | Sebaran ISPU dari model dispersi sederhana tim (`sebaran_YYYYMMDD.geojson`, kelas 1–4) + `indeks.json`. Sumber peta bawaan |
| `data/hysplit/` | **Asli, 17/32 hari** | Kontur PM2.5 HYSPLIT (Orang 3) per tanggal + `indeks.json` berisi catatan pemeriksaan |
| `data/contoh/` | Sintetis (tidak dipakai) | Hanya untuk `MODE_DATA: 'contoh'` |
| `data/stasiun_pm25.csv` | **Asli (dikonversi)** | Stasiun Samarinda, aqicn.org (dari Orang 4), 32 hari. Indeks AQI → µg/m³ dengan `tools/konversi_stasiun.py`. Koordinat stasiun masih perkiraan |
| `data/pm25/pm25_YYYYMMDD.tif` | Belum ada | Hasil model terkalibrasi dari Orang 3 & 4 |

Selama memakai data sintetis, header WebGIS menampilkan lencana **MODE DATA CONTOH**.

## Memperbarui data dari folder Data_GitHub

Data mentah tim disimpan di `Data_GitHub/` (tidak diunggah ke GitHub). Setiap kali ada data baru, jalankan:

```
python WebGIS/tools/siapkan_data.py
```

Skrip ini membuat ulang `data/gambut.geojson`, `data/titik_api.geojson` (dengan atribut gambut/mineral),
`data/angin_harian.csv`, `data/ISPU/indeks.json`, dan `data/hysplit/` lalu mencetak catatan pemeriksaan.
Di panel **Layers → Sumber peta ISPU**, pengguna memilih sumber: ISPU dispersi sederhana tim (bawaan),
kontur HYSPLIT, atau model Gaussian di browser. Analisis dampak mengikuti sumber terpilih; tanggal tanpa data
dari sumber terpilih dihitung dengan model Gaussian dari FIRMS + ERA5, dan sumbernya ditampilkan di panel tanggal. Kontur hanya memberi kategori ISPU, sehingga nilai µg/m³ yang dipakai
adalah nilai wakil kategori (Sedang 35,5; Tidak Sehat 103; Sangat Tidak Sehat 200; Berbahaya 300; di luar kontur = Xo).

Setelah mengubah file CSS/JS, naikkan penanda versi `?v=...` di `index.html` agar browser pengunjung tidak memakai cache lama.

## Format data (untuk mengganti secara manual)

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
Ekspor aqicn.org berisi **indeks AQI**, bukan µg/m³. Konversi dengan breakpoint US EPA 2024:

```
python WebGIS/tools/konversi_stasiun.py "WebGIS/Data_GitHub/samarinda-air-quality.csv"
```

Skrip juga mencetak rata-rata 1–14 Agt (11,44 µg/m³) sebagai cek terhadap latar Xo 11,4.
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
