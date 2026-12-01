/*
 * APLIKASI UTAMA WEBGIS SEBAR-Kaltim
 * Urutan: muat data → siapkan peta & layer → pilih tanggal → hitung PM2.5 → analisis dampak → tampilkan.
 */
const S = {
  tanggal: [], idx: 0,
  batas: null, fasilitas: null, penduduk: {}, titikApi: [], angin: {}, obsStasiun: null,
  gridCache: {},        // PM2.5 dasar per tanggal (tanpa skenario)
  selKab: null,         // indeks sel grid di dalam tiap kab/kota
  gridKunci: null,
  durasi: null,         // hari ≥ Tidak Sehat per kab/kota (seluruh periode)
  seriStasiun: [],      // PM2.5 model di stasiun per tanggal
  gridAktif: null, dampakAktif: null,
  kategoriAktif: new Set([0, 1, 2, 3, 4]),
  filterKab: '',
  skenario: { sumber: [], modeTambah: false },
  putar: null
};
const L_ = {};   // layer Leaflet
const G = {};    // grafik Chart.js

/* =================== 1. MUAT DATA =================== */
async function muatData() {
  S.tanggal = daftarTanggal(CONFIG.tanggalMulai, CONFIG.tanggalSelesai);

  S.batas = await ambilJSON(CONFIG.data.batas);
  S.batas.features.forEach(f => { f._bbox = bboxGeometri(f.geometry); });

  const pend = await ambilCSV(CONFIG.data.penduduk);
  pend.forEach(r => { S.penduduk[r.nama] = r.penduduk; });

  // Fasilitas: tandai kab/kota; yang di luar Kaltim dibuang dari analisis
  const fas = await ambilJSON(CONFIG.data.fasilitas);
  fas.features.forEach(f => {
    const [lon, lat] = f.geometry.coordinates;
    f.properties.kabkota = cariKabKota(lon, lat, S.batas);
  });
  fas.features = fas.features.filter(f => f.properties.kabkota);
  S.fasilitas = fas;

  // Titik api: tandai apakah di dalam atau di luar Kaltim (untuk atribusi lintas batas).
  // File hasil tools/siapkan_data.py sudah membawa atribut kabkota, sehingga tidak perlu dihitung ulang.
  const contoh = CONFIG.MODE_DATA === 'contoh';
  const api = await ambilJSON(contoh ? CONFIG.data.titikApiContoh : CONFIG.data.titikApi);
  if (api.kolom) {
    // Format ringkas (03. HOTSPOT/titik_api_webgis.json): satu baris = satu titik api harian
    const NAMA_SAT = { J: 'NOAA-20', K: 'NOAA-21', S: 'S-NPP' };
    S.titikApi = api.data.map(([t, lon, lat, frp, n, sat, conf, lahan, kab]) => {
      const kabkota = kab >= 0 ? api.kabkota[kab] : null;
      return { lon, lat, tanggal: api.tanggal[t], frp_mw: frp, lahan: lahan ? 'gambut' : 'mineral',
        jam: '', conf: conf === 'h' ? 'high' : 'nominal', n, satelit: [...sat].map(c => NAMA_SAT[c] || c).join(', '),
        kabkota, luar: !kabkota };
    });
  } else {
    S.titikApi = api.features.map(f => {
      const [lon, lat] = f.geometry.coordinates;
      const p = f.properties;
      const kab = 'kabkota' in p ? p.kabkota : cariKabKota(lon, lat, S.batas);
      return { lon, lat, tanggal: p.tanggal, frp_mw: p.frp_mw, lahan: p.lahan || 'mineral',
        jam: p.jam_utc || '', conf: p.confidence || '', kabkota: kab, luar: !kab };
    });
  }
  S.apiPerHari = {};
  for (const s of S.titikApi) (S.apiPerHari[s.tanggal] = S.apiPerHari[s.tanggal] || []).push(s);

  const angin = await ambilCSV(contoh ? CONFIG.data.anginContoh : CONFIG.data.angin);
  angin.forEach(r => { S.angin[r.tanggal] = r; });

  // Indeks tanggal yang tersedia: ISPU dispersi tim dan kontur HYSPLIT
  S.hysplit = {}; S.ispu = {};
  if (CONFIG.MODE_DATA === 'hysplit') {
    const idxH = await cobaAmbil(ambilJSON, CONFIG.data.hysplitIndeks);
    (idxH ? idxH.tanggal : []).forEach(t => { S.hysplit[t.tanggal] = t; });
    const idxI = await cobaAmbil(ambilJSON, CONFIG.data.ispuIndeks);
    (idxI ? idxI.tanggal : []).forEach(t => { S.ispu[t.tanggal] = t; });
  }
  // Sumber peta yang dipakai: 'ispu' | 'hysplit' | 'gaussian' (bisa diganti di panel Layers)
  S.sumberAktif = CONFIG.sumberAwal || 'ispu';
  if (S.sumberAktif === 'ispu' && !Object.keys(S.ispu).length) S.sumberAktif = 'hysplit';

  S.obsStasiun = await cobaAmbil(ambilCSV, CONFIG.data.stasiunObs);
  S.gambut = CONFIG.data.gambut ? await cobaAmbil(ambilJSON, CONFIG.data.gambut) : null;
  S.bangunan = {};
  for (const [jenis, path] of Object.entries(CONFIG.data.bangunan || {}))
    S.bangunan[jenis] = await cobaAmbil(ambilJSON, path);
}

/** Layer simbol bangunan (statis, tidak berubah per tanggal). */
function buatLayerBangunan(jenis) {
  const gj = S.bangunan[jenis];
  const grup = L.layerGroup();
  if (!gj) return grup;
  const uk = jenis === 'bandara' ? 22 : 16;
  for (const f of gj.features) {
    if (!f.geometry || f.geometry.type !== 'Point') continue;
    const [lon, lat] = f.geometry.coordinates, p = f.properties || {};
    const terpapar = p.terpapar === true || p.terpapar === 'true';
    L.marker([lat, lon], { pane: 'paneBangunan', title: p.nama || BANGUNAN[jenis].nama,
      icon: L.divIcon({ className: 'ikon-bangunan', iconSize: [uk, uk], iconAnchor: [uk / 2, uk / 2],
        popupAnchor: [0, -uk / 2], html: svgBangunan(jenis, uk, terpapar) }) })
      .bindPopup(`<div class="pop"><h3>${p.nama || BANGUNAN[jenis].nama}</h3><table>
        <tr><td>Jenis</td><td>${BANGUNAN[jenis].nama}</td></tr>
        ${p.kota ? `<tr><td>Kab/kota</td><td>${p.kota}</td></tr>` : ''}
        ${p.ispu ? `<tr><td>Kategori ISPU</td><td>${p.ispu}</td></tr>` : ''}
        ${'hari_tidaksehat' in p ? `<tr><td>Hari ≥ Tidak Sehat</td><td>${p.hari_tidaksehat} hari</td></tr>` : ''}
        ${'terpapar' in p ? `<tr><td>Terpapar</td><td>${terpapar ? '<b style="color:#d50000">Ya</b>' : 'Tidak'}</td></tr>` : ''}
        </table><small>Status paparan: analisis tim (15 Agt–15 Sep 2026)</small></div>`)
      .addTo(grup);
  }
  return grup;
}

/* =================== 2. PETA DAN LAYER =================== */
function siapkanPeta() {
  const peta = L.map('peta', { zoomControl: false, preferCanvas: true, minZoom: 3 }).setView(CONFIG.pusat, CONFIG.zoom);
  L_.peta = peta;

  // Peta dasar: citra satelit sebagai bawaan (seperti Google Earth)
  L_.basemap = {
    citra: { nama: 'Citra satelit (Esri World Imagery)', status: 'Imagery: Esri World Imagery',
      layer: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        { maxZoom: 18, attribution: 'Citra © Esri, Maxar, Earthstar Geographics' }) },
    label: { nama: 'Citra + nama tempat', status: 'Imagery: Esri World Imagery + labels',
      layer: L.layerGroup([
        L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
          { maxZoom: 18, attribution: 'Citra © Esri, Maxar, Earthstar Geographics' }),
        L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
          { maxZoom: 18 })]) },
    osm: { nama: 'Peta jalan (OpenStreetMap)', status: 'Map data: © OpenStreetMap contributors',
      layer: L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
        { maxZoom: 18, attribution: '© OpenStreetMap contributors' }) },
    terang: { nama: 'Peta terang (CARTO)', status: 'Map data: © OpenStreetMap © CARTO',
      layer: L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png',
        { maxZoom: 18, attribution: '© OpenStreetMap © CARTO' }) }
  };
  L_.basemapAktif = 'label';
  L_.basemap.label.layer.addTo(peta);

  // Pane agar urutan tumpukan jelas: dampak < PM2.5 < garis batas < titik
  peta.createPane('paneDampak').style.zIndex = 410;
  peta.createPane('panePM25').style.zIndex = 420;
  peta.createPane('paneBatas').style.zIndex = 430;
  peta.createPane('paneTitik').style.zIndex = 450;

  // --- Kelompok PARAMETER ---
  L_.batas = L.geoJSON(S.batas, { pane: 'paneBatas', interactive: false,
    style: { color: '#ffe94d', weight: 1.4, fill: false } }).addTo(peta);
  // Sebaran gambut: di bawah layer dampak & PM2.5 (awal: mati, dinyalakan lewat pohon layer)
  peta.createPane('paneGambut').style.zIndex = 405;
  L_.gambut = L.geoJSON(S.gambut || { type: 'FeatureCollection', features: [] }, {
    pane: 'paneGambut', interactive: false,
    style: { color: '#c48a3a', weight: 1, fillColor: '#8a5a1e', fillOpacity: 0.45 } });
  peta.createPane('paneLabel').style.zIndex = 460;
  peta.getPane('paneLabel').style.pointerEvents = 'none';
  L_.labelKab = buatLabelKab();          // ditambahkan/dihapus lewat pohon layer (awal: mati)
  L_.titikApi = L.layerGroup().addTo(peta);
  L_.angin = L.layerGroup().addTo(peta);

  // --- Kelompok HASIL MODEL ---
  L_.pm25 = L.imageOverlay(kanvasKosong(), [[0, 0], [0, 0]],
    { pane: 'panePM25', opacity: 0.65, interactive: false }).addTo(peta);
  // Titik stasiun tidak ditampilkan di peta (data observasinya tetap dipakai di grafik sidebar)

  // --- Kelompok DAMPAK ---
  L_.dampak = L.geoJSON(S.batas, { pane: 'paneDampak', style: () => ({ weight: 0, fillOpacity: 0.55 }),
    onEachFeature: (f, lyr) => lyr.on('click', () => bukaPopupKab(f, lyr)) }).addTo(peta);
  L_.fasilitas = L.layerGroup().addTo(peta);

  // --- Bangunan penting (09. BANGUNAN): di bawah titik api ---
  peta.createPane('paneBangunan').style.zIndex = 445;
  L_.bangunan = {};
  for (const jenis of Object.keys(BANGUNAN)) L_.bangunan[jenis] = buatLayerBangunan(jenis).addTo(peta);

  // --- Skenario on-the-fly ---
  L_.skenario = L.layerGroup().addTo(peta);

  L.control.scale({ metric: true, imperial: false, position: 'bottomleft' }).addTo(peta);
  tambahLegenda(peta);
  siapkanStatusBar(peta);

  peta.on('click', e => { if (S.skenario.modeTambah) tambahSumberSkenario(e.latlng); });
}

/* ---------- Kontrol bergaya Google Earth ---------- */

function kembaliKeKaltim() {
  L_.peta.flyTo(CONFIG.pusat, CONFIG.zoom, { duration: 0.8 });
}

/** Koordinat kursor (DMS) dan ketinggian pandang, seperti bilah status Google Earth. */
function siapkanStatusBar(peta) {
  const elKoord = document.getElementById('status-koordinat');
  const elAlt = document.getElementById('status-ketinggian');
  const dms = (v, pos, neg) => {
    const a = Math.abs(v), d = Math.floor(a), mFull = (a - d) * 60, m = Math.floor(mFull);
    const s = ((mFull - m) * 60).toFixed(2).padStart(5, '0');
    return `${d}°${String(m).padStart(2, '0')}'${s}" ${v >= 0 ? pos : neg}`;
  };
  peta.on('mousemove', e => {
    elKoord.textContent = `${dms(e.latlng.lat, 'N', 'S')}   ${dms(e.latlng.lng, 'E', 'W')}`;
  });
  const perbaruiAlt = () => {
    // Ketinggian pandang ≈ lebar tanah yang terlihat secara vertikal (perkiraan, seperti "eye alt")
    const lat = peta.getCenter().lat;
    const mpp = 40075016.686 * Math.cos(lat * Math.PI / 180) / Math.pow(2, peta.getZoom() + 8);
    const alt = mpp * peta.getSize().y;
    elAlt.textContent = 'eye alt ' + (alt >= 10000 ? Math.round(alt / 1000).toLocaleString('id-ID') + ' km'
      : Math.round(alt).toLocaleString('id-ID') + ' m');
  };
  peta.on('zoomend moveend resize', perbaruiAlt);
  perbaruiAlt();
}

function gantiBasemap(kunci) {
  if (!L_.basemap[kunci] || kunci === L_.basemapAktif) return;
  L_.peta.removeLayer(L_.basemap[L_.basemapAktif].layer);
  L_.basemap[kunci].layer.addTo(L_.peta);
  L_.basemapAktif = kunci;
  document.getElementById('status-citra').textContent = L_.basemap[kunci].status;
  const r = document.querySelector(`#pilih-basemap input[value="${kunci}"]`);
  if (r) r.checked = true;
}

/** Panel "Places": pohon layer dengan folder dan kotak centang, seperti Google Earth. */
function siapkanPohonLayer() {
  const pohon = [
      { nama: 'Parameter', anak: [
        { nama: 'Batas kab/kota', layer: L_.batas, tanda: '#ffe94d', ket: 'geoBoundaries (BPS/OCHA 2020)' },
        { nama: 'Nama kab/kota', layer: L_.labelKab, teks: true, awal: false, ket: 'tampilkan nama daerah di peta' },
        { nama: 'Sebaran gambut', layer: L_.gambut, tanda: '#8a5a1e', awal: false,
          ket: 'dasar klasifikasi titik api gambut/mineral' },
        { nama: 'Titik api (FRP)', layer: L_.titikApi, svg: svgApi(WARNA_API.mineral, 14),
          ket: 'NASA FIRMS VIIRS; ukuran = FRP; merah tua = gambut, jingga = mineral' },
        { nama: 'Angin harian', layer: L_.angin, tanda: '#9fd0ff', ket: 'ERA5, rata-rata harian Kaltim; panah = arah bertiup' }] },
      { nama: 'Hasil model', anak: [
        { nama: 'ISPU PM2.5 harian', layer: L_.pm25, tanda: ISPU[2].warna,
          ket: 'sumber dipilih di bagian "Sumber peta ISPU" di bawah' }] },
      { nama: 'Dampak', anak: [
        { nama: 'Persentase Penduduk Tidak Sehat', layer: L_.dampak, tanda: '#d94801', ket: 'klik wilayah untuk rincian' },
        { nama: 'Fasilitas terpapar', layer: L_.fasilitas, tanda: '#c2185b', bulat: true, ket: 'RS, puskesmas, sekolah, bandara, pelabuhan' }] },
      { nama: 'Bangunan', anak: Object.keys(BANGUNAN).map(j => ({
        nama: `${BANGUNAN[j].nama} (${S.bangunan[j] ? S.bangunan[j].features.length : 0})`,
        layer: L_.bangunan[j], svg: svgBangunan(j, 14, false),
        ket: 'data tim (09. BANGUNAN); cincin merah = terpapar menurut analisis tim; klik simbol untuk rincian' })) },
      { nama: 'Skenario on-the-fly', layer: L_.skenario, tanda: '#f08a24', bulat: true, ket: 'titik api tambahan pengguna' }
  ];

  const ul = document.getElementById('pohon-layer');
  const semuaCentang = [];

  function buat(item, induk) {
    const li = document.createElement('li');
    const baris = document.createElement('div');
    baris.className = 'ge-simpul';
    const folder = !!item.anak;
    const cek = document.createElement('input');
    cek.type = 'checkbox'; cek.checked = item.awal !== false;
    if (!folder && item.awal === false) L_.peta.removeLayer(item.layer);

    if (folder) {
      const panah = document.createElement('span');
      panah.className = 'ge-panah'; panah.textContent = '▼';
      panah.onclick = () => { li.classList.toggle('tutup'); panah.textContent = li.classList.contains('tutup') ? '▶' : '▼'; };
      baris.append(panah, cek);
      const ik = document.createElement('span'); ik.className = 'ge-folder'; baris.append(ik);
    } else {
      const spasi = document.createElement('span'); spasi.className = 'ge-panah';
      const t = document.createElement('span');
      if (item.svg) { t.className = 'ge-tanda-svg'; t.innerHTML = item.svg; }
      else if (item.teks) { t.className = 'ge-tanda-teks'; t.textContent = 'Aa'; }
      else { t.className = 'ge-tanda' + (item.bulat ? ' bulat' : ''); t.style.background = item.tanda; }
      baris.append(spasi, cek, t);
    }
    const nm = document.createElement('span');
    nm.className = 'ge-nama' + (folder ? ' folder' : ''); nm.textContent = item.nama;
    baris.append(nm);
    li.append(baris);
    if (item.ket) {
      const k = document.createElement('div'); k.className = 'ge-keterangan'; k.textContent = item.ket; li.append(k);
    }

    if (folder) {
      const sub = document.createElement('ul');
      const anakCek = item.anak.map(a => buat(a, sub));
      li.append(sub);
      cek.addEventListener('change', () => {
        const target = cek.checked;   // simpan dulu: perbaruiInduk() bisa mengubah cek.checked di tengah loop
        anakCek.forEach(c => { if (c.checked !== target || c.indeterminate) { c.checked = target; c.indeterminate = false; c.dispatchEvent(new Event('change')); } });
        perbaruiInduk();
      });
      cek._anak = anakCek;
    } else {
      cek.addEventListener('change', () => {
        cek.checked ? L_.peta.addLayer(item.layer) : L_.peta.removeLayer(item.layer);
        perbaruiInduk();
      });
    }
    semuaCentang.push(cek);
    induk.append(li);
    return cek;
  }

  function perbaruiInduk() {
    // Folder tercentang jika semua anaknya tercentang; setengah jika sebagian
    for (const c of semuaCentang.slice().reverse()) {
      if (!c._anak) continue;
      const n = c._anak.filter(a => a.checked || a.indeterminate).length;
      const penuh = c._anak.every(a => a.checked && !a.indeterminate);
      c.checked = penuh; c.indeterminate = !penuh && n > 0;
    }
  }

  pohon.forEach(p => buat(p, ul));
  perbaruiInduk();   // folder "Parameter" setengah tercentang karena label nama awalnya mati
}

const NAMA_SUMBER = {
  ispu: 'Gaussian Puff (FRP)',
  hysplit: 'HYSPLIT',
  gaussian: 'Gaussian Plume (FIRMS + ERA5)'
};
// Nama singkat untuk lencana di panel tanggal (tengah bawah)
const NAMA_SUMBER_SINGKAT = { ispu: 'Gaussian Puff (FRP)', hysplit: 'HYSPLIT', gaussian: 'Gaussian Plume',
  geotiff: 'GeoTIFF tim', contoh: 'Data contoh' };

/** Lencana di kanan atas judul tidak ditampilkan (kecuali mode data contoh, sebagai peringatan). */
function perbaruiLencana() {
  document.getElementById('lencana-mode').hidden = true;
}

function sumberUntuk(src, tgl) {
  if (src === 'ispu') return S.ispu[tgl] ? 'ispu' : 'gaussian';
  if (src === 'hysplit') return S.hysplit[tgl] ? 'hysplit' : 'gaussian';
  return 'gaussian';
}

/** Panel "Layers": pilihan sumber peta ISPU/PM2.5. Analisis dampak mengikuti sumber yang dipilih. */
function siapkanPilihanSumber() {
  const w = document.getElementById('pilih-sumber');
  if (!w) return;
  w.innerHTML = '';
  for (const src of ['ispu', 'hysplit', 'gaussian']) {
    const l = document.createElement('label');
    l.innerHTML = `<input type="radio" name="sumber-pm25" value="${src}" ${src === S.sumberAktif ? 'checked' : ''}> ` +
      NAMA_SUMBER[src];
    l.querySelector('input').addEventListener('change', () => gantiSumber(src));
    w.append(l);
  }
}

async function gantiSumber(src) {
  if (src === S.sumberAktif) return;
  S.sumberAktif = src;
  const info = document.getElementById('info-sumber');
  if (info) info.textContent = 'Menghitung ulang dampak 32 hari…';
  await hitungDurasi();               // durasi & seri stasiun mengikuti sumber baru
  await setTanggal(S.idx);
  if (info) info.textContent = '';
}

/** Panel "Layers": pilihan peta dasar. */
function siapkanPilihanBasemap() {
  const w = document.getElementById('pilih-basemap');
  for (const [kunci, b] of Object.entries(L_.basemap)) {
    const l = document.createElement('label');
    l.innerHTML = `<input type="radio" name="basemap" value="${kunci}" ${kunci === L_.basemapAktif ? 'checked' : ''}> ${b.nama}`;
    l.querySelector('input').addEventListener('change', () => gantiBasemap(kunci));
    w.append(l);
  }
  document.getElementById('status-citra').textContent = L_.basemap[L_.basemapAktif].status;
}

/** Tombol-tombol bilah alat. */
function siapkanMenuDanToolbar() {
  const app = document.querySelector('.ge-app');
  const aksi = {
    'unduh-dampak': unduhDampak,
    'unduh-grid': unduhGrid,
    'sidebar': () => {
      if (window.innerWidth <= 860) app.classList.toggle('sidebar-hp');
      else app.classList.toggle('tanpa-sidebar');
      setTimeout(() => L_.peta.invalidateSize(), 50);
    },
    'legenda': () => document.querySelector('.legenda').classList.toggle('sembunyi'),
    'status': () => app.classList.toggle('tanpa-status'),
    'reset-view': kembaliKeKaltim,
    'putar': () => document.getElementById('tombol-putar').click(),
    'buka-simulasi': () => bukaBagian('bagian-simulasi'),
    'buka-ringkasan': () => bukaBagian('bagian-ringkasan'),
    'tambah-api': () => { bukaBagian('bagian-simulasi'); setModeTambah(!S.skenario.modeTambah); },
    'hapus-skenario': resetSkenario,
    'basemap-citra': () => gantiBasemap(L_.basemapAktif === 'label' ? 'citra' : 'label'),
    'basemap-osm': () => gantiBasemap('osm')
  };
  document.querySelectorAll('[data-aksi]').forEach(el =>
    el.addEventListener('click', () => (aksi[el.dataset.aksi] || (() => {}))()));
}

function bukaBagian(id) {
  const d = document.getElementById(id);
  const app = document.querySelector('.ge-app');
  app.classList.remove('tanpa-sidebar');
  if (window.innerWidth <= 860) app.classList.add('sidebar-hp');
  d.open = true;
  d.scrollIntoView({ behavior: 'smooth', block: 'start' });
  setTimeout(() => L_.peta.invalidateSize(), 50);
}

/** Label nama kab/kota, diletakkan di titik yang pasti berada di dalam poligon. */
function buatLabelKab() {
  const grup = L.layerGroup();
  for (const f of S.batas.features) {
    const [lon, lat] = titikLabel(f.geometry, f._bbox);
    L.marker([lat, lon], {
      pane: 'paneLabel', interactive: false, keyboard: false,
      icon: L.divIcon({ className: 'label-kab', iconSize: null, html: `<span>${f.properties.nama}</span>` })
    }).addTo(grup);
  }
  return grup;
}

function titikLabel(geom, bbox) {
  // Pusat massa cincin terluar terbesar; jika jatuh di luar poligon (bentuk cekung, mis. Kutai Kartanegara
  // yang mengelilingi Samarinda), pilih titik grid di dalam poligon yang paling dekat ke pusat tersebut.
  const poligon = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  let cincin = poligon[0][0], luasMaks = 0;
  for (const p of poligon) {
    let a = 0; const r = p[0];
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]);
    if (Math.abs(a) > luasMaks) { luasMaks = Math.abs(a); cincin = r; }
  }
  let cx = 0, cy = 0, a2 = 0;
  for (let i = 0, j = cincin.length - 1; i < cincin.length; j = i++) {
    const k = cincin[j][0] * cincin[i][1] - cincin[i][0] * cincin[j][1];
    a2 += k; cx += (cincin[j][0] + cincin[i][0]) * k; cy += (cincin[j][1] + cincin[i][1]) * k;
  }
  if (a2 !== 0) { cx /= 3 * a2; cy /= 3 * a2; }
  if (a2 !== 0 && titikDalamGeometri(cx, cy, geom)) return [cx, cy];
  let terbaik = [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2], dMin = Infinity;
  const n = 40;
  for (let i = 1; i < n; i++) for (let j = 1; j < n; j++) {
    const x = bbox[0] + (bbox[2] - bbox[0]) * i / n, y = bbox[1] + (bbox[3] - bbox[1]) * j / n;
    if (!titikDalamGeometri(x, y, geom)) continue;
    const d = (x - cx) ** 2 + (y - cy) ** 2;
    if (d < dMin) { dMin = d; terbaik = [x, y]; }
  }
  return terbaik;
}

function kanvasKosong() {
  const c = document.createElement('canvas'); c.width = c.height = 1; return c.toDataURL();
}

function tambahLegenda(peta) {
  const leg = L.control({ position: 'topright' });
  leg.onAdd = () => {
    const d = L.DomUtil.create('details', 'legenda');
    d.open = window.innerWidth >= 860;
    d.innerHTML = '<summary><b>Legenda</b></summary>' +
      '<h4>PM2.5 harian (ISPU)</h4>' +
      ISPU.map((k, i) => `<div><i style="background:${k.warna}"></i>${k.nama} ` +
        `<span style="color:#777">${i === 0 ? '≤ 15,5' : i === 4 ? '> 250,4' : `${ISPU[i - 1].maks + 0.1}–${k.maks}`}</span></div>`).join('') +
      '<h4>Titik api</h4>' +
      `<div class="baris-api">${svgApi(WARNA_API.gambut, 16)}Gambut</div>` +
      `<div class="baris-api">${svgApi(WARNA_API.mineral, 16)}Mineral</div><div><span>ukuran = FRP (MW)</span></div>` +
      '<h4>Lahan</h4><div><i style="background:#8a5a1e"></i>Sebaran gambut</div>' +
      '<h4>Bangunan</h4>' +
      Object.keys(BANGUNAN).map(j => `<div class="baris-api">${svgBangunan(j, 16, false)}${BANGUNAN[j].nama}</div>`).join('') +
      `<div class="baris-api">${svgBangunan('sekolah', 16, true)}Terpapar (analisis tim)</div>` +
      '<h4>Persentase Penduduk Tidak Sehat</h4>' +
      [[0, '0%'], [0.1, '1–10%'], [0.3, '10–30%'], [0.6, '30–60%'], [0.9, '> 60%']]
        .map(([v, t]) => `<div><i style="background:${warnaPersen(v)}"></i>${t}</div>`).join('');
    L.DomEvent.disableClickPropagation(d);
    return d;
  };
  leg.addTo(peta);
}

function warnaPersen(p) {
  return p >= 0.6 ? '#7f2704' : p >= 0.3 ? '#d94801' : p >= 0.1 ? '#fd8d3c' : p > 0 ? '#fdd0a2' : '#f7f4ef';
}

/* =================== 3. PM2.5 PER TANGGAL =================== */
function cuacaHari(tgl) {
  const a = S.angin[tgl] || { arah_deg: 135, kecepatan_ms: 3, pbl_m: 900, hujan_mm: 0 };
  if (document.getElementById('in-angin-manual').checked) {
    return { arah_deg: +nilaiInput('in-arah'), kecepatan_ms: +nilaiInput('in-kecepatan'),
      pbl_m: +nilaiInput('in-pbl'), hujan_mm: 0 };
  }
  return a;
}

function parameterModel() {
  return Object.assign({}, CONFIG.model, {
    stabilitas: nilaiInput('in-stabilitas'),
    jamAktif: +nilaiInput('in-jam'),
    faktorKalibrasi: +nilaiInput('in-kalibrasi')
  });
}

function sumberHari(tgl) { return S.apiPerHari[tgl] || []; }

/**
 * Sumber emisi untuk model: titik api yang berdekatan (satu sel 0,02°) digabung dengan menjumlahkan FRP.
 * Hasilnya hampir sama dengan menghitung tiap titik, tetapi jauh lebih cepat untuk ratusan titik per hari.
 */
function sumberModel(tgl) {
  if (!S.sumberCache) S.sumberCache = {};
  if (S.sumberCache[tgl]) return S.sumberCache[tgl];
  const sel = 0.02, kelompok = {};
  for (const s of sumberHari(tgl)) {
    const k = [Math.round(s.lon / sel), Math.round(s.lat / sel), s.lahan, s.luar].join('|');
    const g = kelompok[k] || (kelompok[k] = { lon: 0, lat: 0, frp_mw: 0, lahan: s.lahan, luar: s.luar, tanggal: tgl });
    g.lon += s.lon * s.frp_mw; g.lat += s.lat * s.frp_mw; g.frp_mw += s.frp_mw;
  }
  const hasil = Object.values(kelompok).filter(g => g.frp_mw > 0)
    .map(g => Object.assign(g, { lon: g.lon / g.frp_mw, lat: g.lat / g.frp_mw }));
  return (S.sumberCache[tgl] = hasil);
}

/** Kontur HYSPLIT (GeoJSON) → grid PM2.5 yang sama bentuknya dengan grid model. */
function gridDariKontur(gj) {
  const grid = buatGrid(CONFIG.grid);
  grid.nilai.fill(CONFIG.model.latarXo);
  grid.tanpaAtribusi = true;      // kontur tidak memisahkan asap dari dalam/luar Kaltim
  // Dua format: buatan skrip (nilai_wakil) atau file tim sebaran_* (kelas 1=Sedang .. 4=Berbahaya)
  const wakil = [CONFIG.model.latarXo, 35.5, 103, 200, 300];
  const nilai = p => p.nilai_wakil != null ? p.nilai_wakil : (wakil[+p.kelas] || CONFIG.model.latarXo);
  const fitur = gj.features.filter(f => f.geometry).sort((a, b) => nilai(a.properties) - nilai(b.properties));
  for (const f of fitur) {
    const v = nilai(f.properties), b = bboxGeometri(f.geometry);
    const i0 = Math.max(0, Math.floor((b[0] - grid.barat) / grid.sel)), i1 = Math.min(grid.nx - 1, Math.floor((b[2] - grid.barat) / grid.sel));
    const j0 = Math.max(0, Math.floor((b[1] - grid.selatan) / grid.sel)), j1 = Math.min(grid.ny - 1, Math.floor((b[3] - grid.selatan) / grid.sel));
    let kena = false;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = j * grid.nx + i;
        const [lon, lat] = pusatSel(grid, i, j);
        if (!titikDalamGeometri(lon, lat, f.geometry)) continue;
        kena = true;
        if (grid.nilai[k] < v) grid.nilai[k] = v;
      }
    }
    // Poligon lebih kecil dari satu sel (tidak memuat pusat sel mana pun): isi sel tempat poligon berada
    if (!kena) {
      const i = Math.floor(((b[0] + b[2]) / 2 - grid.barat) / grid.sel), j = Math.floor(((b[1] + b[3]) / 2 - grid.selatan) / grid.sel);
      if (i >= 0 && j >= 0 && i < grid.nx && j < grid.ny && grid.nilai[j * grid.nx + i] < v) grid.nilai[j * grid.nx + i] = v;
    }
  }
  return grid;
}

/** Sumber peta PM2.5 untuk tanggal tertentu (ditampilkan di panel tanggal). */
function sumberPM25(tgl) {
  if (CONFIG.MODE_DATA === 'hysplit') {
    if (S.sumberAktif === 'ispu' && S.ispu[tgl]) return 'ispu';
    if (S.sumberAktif === 'hysplit' && S.hysplit[tgl]) return 'hysplit';
    return 'gaussian';
  }
  return CONFIG.MODE_DATA === 'geotiff' ? 'geotiff' : 'contoh';
}

function adaSkenario() {
  return S.skenario.sumber.length > 0 || document.getElementById('in-angin-manual').checked ||
    nilaiInput('in-stabilitas') !== CONFIG.model.stabilitas || +nilaiInput('in-jam') !== CONFIG.model.jamAktif ||
    +nilaiInput('in-kalibrasi') !== CONFIG.model.faktorKalibrasi;
}

/** Grid PM2.5 dasar (tanpa skenario) untuk satu tanggal, dengan cache. */
async function gridDasar(tgl) {
  const sumber = sumberPM25(tgl);
  const kunci = sumber + '|' + tgl;          // cache terpisah per sumber
  if (S.gridCache[kunci]) return S.gridCache[kunci];
  let grid;
  if (sumber === 'geotiff') {
    grid = await bacaGridGeoTIFF(CONFIG.data.pm25Tif.replace('{tgl}', tgl.replace(/-/g, '')));
  } else if (sumber === 'hysplit') {
    grid = gridDariKontur(await ambilJSON(CONFIG.data.hysplitFolder + S.hysplit[tgl].berkas));
  } else if (sumber === 'ispu') {
    grid = gridDariKontur(await ambilJSON(CONFIG.data.ispuFolder + S.ispu[tgl].berkas));
  } else {
    grid = hitungGridPM25(sumberModel(tgl), S.angin[tgl] || cuacaHari(tgl), CONFIG.model, CONFIG.grid);
  }
  grid.sumber = sumber;
  S.gridCache[kunci] = grid;
  return grid;
}

/** Grid yang ditampilkan: grid dasar, atau dihitung ulang jika ada skenario on-the-fly. */
async function gridTampil(tgl) {
  if (!adaSkenario()) return gridDasar(tgl);
  const p = parameterModel();
  const cuaca = cuacaHari(tgl);
  const tambahan = S.skenario.sumber.map(s => Object.assign({}, s, { luar: !cariKabKota(s.lon, s.lat, S.batas) }));
  const sumber = sumberPM25(tgl);
  if (sumber === 'geotiff' || sumber === 'hysplit' || sumber === 'ispu') {
    // Hasil model tim + kontribusi sumber tambahan dari pengguna
    const dasar = await gridDasar(tgl);
    const g = Object.assign({}, dasar, { nilai: Float32Array.from(dasar.nilai), dariLuar: Float32Array.from(dasar.dariLuar) });
    const plus = hitungGridPM25(tambahan, cuaca, Object.assign({}, p, { latarXo: 0 }),
      { barat: g.barat, selatan: g.selatan, timur: g.timur, utara: g.utara, sel: g.sel });
    for (let k = 0; k < g.nilai.length; k++) { g.nilai[k] += plus.nilai[k]; g.dariLuar[k] += plus.dariLuar[k]; }
    return g;
  }
  const g = hitungGridPM25(sumberModel(tgl).concat(tambahan), cuaca, p, CONFIG.grid);
  g.sumber = sumber;
  return g;
}

/** Gambar grid ke kanvas → imageOverlay. Sel di luar kategori terpilih dibuat transparan. */
function gambarPM25(grid) {
  const c = document.createElement('canvas');
  c.width = grid.nx; c.height = grid.ny;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(grid.nx, grid.ny);
  const rgb = ISPU.map(k => hexKeRGB(k.warna));
  for (let j = 0; j < grid.ny; j++) {
    for (let i = 0; i < grid.nx; i++) {
      const v = grid.nilai[j * grid.nx + i];
      const p = ((grid.ny - 1 - j) * grid.nx + i) * 4;   // baris kanvas dari utara
      if (!Number.isFinite(v)) continue;
      const k = kategoriISPU(v);
      if (!S.kategoriAktif.has(k)) continue;
      img.data[p] = rgb[k][0]; img.data[p + 1] = rgb[k][1]; img.data[p + 2] = rgb[k][2];
      img.data[p + 3] = k === 0 ? 0 : 255;    // kategori Baik tidak diwarnai (udara bersih)
    }
  }
  ctx.putImageData(img, 0, 0);
  L_.pm25.setUrl(c.toDataURL());
  L_.pm25.setBounds([[grid.selatan, grid.barat], [grid.utara, grid.timur]]);
}

/* =================== 4. ANALISIS DAMPAK =================== */
/** Indeks sel grid yang pusatnya jatuh di dalam tiap kab/kota (dihitung sekali per bentuk grid). */
function siapkanSelKab(grid) {
  const kunci = [grid.barat, grid.selatan, grid.sel, grid.nx, grid.ny].join('|');
  if (S.gridKunci === kunci) return;
  S.selKab = {};
  for (const f of S.batas.features) {
    const b = f._bbox, daftar = [];
    for (let j = 0; j < grid.ny; j++) {
      const lat = grid.selatan + (j + 0.5) * grid.sel;
      if (lat < b[1] || lat > b[3]) continue;
      for (let i = 0; i < grid.nx; i++) {
        const lon = grid.barat + (i + 0.5) * grid.sel;
        if (lon < b[0] || lon > b[2]) continue;
        if (titikDalamGeometri(lon, lat, f.geometry)) daftar.push(j * grid.nx + i);
      }
    }
    S.selKab[f.properties.nama] = daftar;
  }
  S.gridKunci = kunci;
}

function analisisDampak(grid) {
  siapkanSelKab(grid);
  const Xo = CONFIG.model.latarXo;
  const perKab = {};
  for (const [nama, sel] of Object.entries(S.selKab)) {
    const n = sel.length || 1;
    const hitung = [0, 0, 0, 0, 0];
    let jumlah = 0, asap = 0, luar = 0, valid = 0;
    for (const k of sel) {
      const v = grid.nilai[k];
      if (!Number.isFinite(v)) continue;
      valid++; jumlah += v; hitung[kategoriISPU(v)]++;
      asap += Math.max(v - Xo, 0); luar += grid.dariLuar[k];
    }
    const pend = S.penduduk[nama] || 0;
    const jiwa = hitung.map(h => Math.round(pend * h / Math.max(valid, 1)));
    perKab[nama] = {
      nama, penduduk: pend, rerata: valid ? jumlah / valid : NaN, jiwa,
      jiwaTS: jiwa.slice(AMBANG_TIDAK_SEHAT).reduce((a, b) => a + b, 0),
      persenTS: valid ? hitung.slice(AMBANG_TIDAK_SEHAT).reduce((a, b) => a + b, 0) / valid : 0,
      porsiLuar: grid.tanpaAtribusi ? null : (asap > 0.5 ? luar / asap : 0),
      faskes: 0, sekolah: 0, bandara: 0, pelabuhan: 0
    };
  }
  // Fasilitas terpapar: nilai PM2.5 di lokasi fasilitas ≥ Tidak Sehat
  const terpapar = [];
  for (const f of S.fasilitas.features) {
    const [lon, lat] = f.geometry.coordinates;
    const v = nilaiGridDi(grid, lon, lat);
    if (v === null || kategoriISPU(v) < AMBANG_TIDAK_SEHAT) continue;
    const d = perKab[f.properties.kabkota]; if (!d) continue;
    const j = f.properties.jenis;
    if (j === 'Sekolah') d.sekolah++;
    else if (j === 'Bandara') d.bandara++;
    else if (j === 'Pelabuhan') d.pelabuhan++;
    else d.faskes++;
    terpapar.push({ f, v });
  }
  return { perKab, terpapar };
}

/** Durasi paparan: jumlah hari rata-rata kab/kota ≥ Tidak Sehat, dan person-days. */
async function hitungDurasi() {
  const hasil = {};
  S.batas.features.forEach(f => { hasil[f.properties.nama] = { hari: 0, personHari: 0 }; });
  S.seriStasiun = [];
  for (const tgl of S.tanggal) {
    const grid = await gridDasar(tgl);
    const d = analisisDampak(grid).perKab;
    for (const nama in d) {
      if (kategoriISPU(d[nama].rerata) >= AMBANG_TIDAK_SEHAT) hasil[nama].hari++;
      hasil[nama].personHari += d[nama].jiwaTS;
    }
    S.seriStasiun.push(nilaiGridDi(grid, CONFIG.stasiun.lon, CONFIG.stasiun.lat));
  }
  S.durasi = hasil;
}

/* =================== 5. TAMPILKAN PER TANGGAL =================== */
async function setTanggal(idx) {
  S.idx = idx;
  const tgl = S.tanggal[idx];
  document.getElementById('slider-tanggal').value = idx;
  document.getElementById('label-tanggal').textContent = formatTanggal(tgl);
  const c = cuacaHari(tgl);
  document.getElementById('info-angin').textContent =
    `angin dari ${Math.round(c.arah_deg)}° · ${c.kecepatan_ms} m/s · ${sumberHari(tgl).length} titik api`;
  const sp = sumberPM25(tgl), elSp = document.getElementById('sumber-pm25');
  elSp.textContent = NAMA_SUMBER_SINGKAT[sp];
  elSp.title = 'Model yang dipakai untuk peta ISPU tanggal ini';
  elSp.className = 'sumber-pm25 ' + sp;

  const t0 = performance.now();
  let grid;
  try { grid = await gridTampil(tgl); }
  catch (e) {
    document.getElementById('info-hitung').textContent = 'Data PM2.5 tanggal ini tidak ditemukan.';
    return;
  }
  S.gridAktif = grid;
  S.dampakAktif = analisisDampak(grid);
  const ms = Math.round(performance.now() - t0);
  document.getElementById('info-hitung').textContent = adaSkenario() ? `dihitung ulang dalam ${ms} ms` : '';

  gambarPM25(grid);
  gambarTitikApi(tgl);
  gambarAngin(c);
  gambarDampak();
  gambarFasilitas();
  perbaruiRingkasan();
  perbaruiGrafikStasiun();
}

function gambarTitikApi(tgl) {
  L_.titikApi.clearLayers();
  for (const s of sumberHari(tgl)) {
    const uk = Math.round(14 + Math.sqrt(s.frp_mw) * 1.1);   // ukuran ikon mengikuti FRP
    L.marker([s.lat, s.lon], {
      pane: 'paneTitik', title: `Titik api ${s.lahan} · ${s.frp_mw} MW`,
      icon: L.divIcon({ className: 'ikon-api', iconSize: [uk, uk], iconAnchor: [uk / 2, uk * 0.9],
        popupAnchor: [0, -uk * 0.8], html: svgApi(WARNA_API[s.lahan] || WARNA_API.mineral, uk) })
    }).bindPopup(`<div class="pop"><h3>Titik api</h3><table>
      <tr><td>Tanggal</td><td>${formatTanggal(s.tanggal)}</td></tr>
      ${s.jam ? `<tr><td>Jam (UTC)</td><td>${s.jam.slice(0, 2)}:${s.jam.slice(2)}</td></tr>` : ''}
      <tr><td>FRP</td><td>${s.frp_mw} MW${s.n > 1 ? ' <small>(rata-rata)</small>' : ''}</td></tr>
      ${s.n ? `<tr><td>Deteksi</td><td>${s.n}× · ${s.satelit}</td></tr>` : ''}
      ${s.conf ? `<tr><td>Confidence</td><td>${s.conf}</td></tr>` : ''}
      <tr><td>Lahan</td><td>${s.lahan}${CONFIG.MODE_DATA === 'contoh' ? '' : ' <small>(peta sebaran gambut)</small>'}</td></tr>
      <tr><td>Lokasi</td><td>${s.kabkota || 'di luar Kaltim'}</td></tr>
      <tr><td>Emisi PM2.5</td><td>${lajuEmisi(s.frp_mw, s.lahan, CONFIG.model).toFixed(0)} g/s</td></tr></table></div>`)
      .addTo(L_.titikApi);
  }
}

function gambarAngin(c) {
  L_.angin.clearLayers();
  const g = CONFIG.grid;
  for (let lat = g.selatan + 0.5; lat < g.utara; lat += 1.0) {
    for (let lon = g.barat + 0.5; lon < g.timur; lon += 1.0) {
      const arahKe = (c.arah_deg + 180) % 360;
      L.marker([lat, lon], { pane: 'paneTitik', interactive: false,
        icon: L.divIcon({ className: '', iconSize: [24, 24], iconAnchor: [12, 12],
          html: `<div class="panah-angin" style="transform:rotate(${arahKe}deg)">↑</div>` }) })
        .addTo(L_.angin);
    }
  }
}

function gambarDampak() {
  const d = S.dampakAktif.perKab;
  L_.dampak.setStyle(f => {
    const x = d[f.properties.nama];
    const disorot = S.filterKab && S.filterKab === f.properties.nama;
    const p = x ? x.persenTS : 0;
    // Wilayah 0% tidak diwarnai agar citra satelit tetap terlihat jelas
    return { pane: 'paneDampak', fillColor: warnaPersen(p),
      fillOpacity: p > 0 ? +nilaiInput('opasitas-dampak') / 100 : 0, weight: disorot ? 3 : 0, color: '#00e5ff' };
  });
}

function bukaPopupKab(f, lyr) {
  const x = S.dampakAktif.perKab[f.properties.nama];
  const dur = S.durasi ? S.durasi[f.properties.nama] : null;
  const fmt = n => n.toLocaleString('id-ID');
  lyr.bindPopup(`<div class="pop"><h3>${x.nama}</h3><table>
    <tr><td>PM2.5 rata-rata</td><td><b>${x.rerata.toFixed(1)} µg/m³</b> (${ISPU[kategoriISPU(x.rerata)].nama})</td></tr>
    <tr><td>Penduduk ≥ Tidak Sehat</td><td><b>${fmt(x.jiwaTS)}</b> jiwa (${(x.persenTS * 100).toFixed(0)}% wilayah)</td></tr>
    <tr><td>Faskes / sekolah terpapar</td><td>${x.faskes} / ${x.sekolah}</td></tr>
    <tr><td>Bandara / pelabuhan terpapar</td><td>${x.bandara} / ${x.pelabuhan}</td></tr>
    <tr><td>Asap dari api luar Kaltim</td><td>${x.porsiLuar === null ? 'tidak tersedia' : (x.porsiLuar * 100).toFixed(0) + '%'}</td></tr>
    ${dur ? `<tr><td>Durasi (32 hari)</td><td>${dur.hari} hari ≥ Tidak Sehat · ${fmt(dur.personHari)} person-days</td></tr>` : ''}
    </table></div>`).openPopup();
}

const IKON_FAS = { 'Rumah sakit': '#c2185b', 'Klinik/puskesmas': '#ec407a', 'Sekolah': '#5e35b1',
  'Bandara': '#00838f', 'Pelabuhan': '#1565c0' };

function gambarFasilitas() {
  L_.fasilitas.clearLayers();
  for (const { f, v } of S.dampakAktif.terpapar) {
    if (S.filterKab && f.properties.kabkota !== S.filterKab) continue;
    if (!S.kategoriAktif.has(kategoriISPU(v))) continue;
    const pr = f.properties;
    const besar = pr.jenis === 'Bandara' || pr.jenis === 'Pelabuhan';
    L.circleMarker(f.geometry.coordinates.slice().reverse(), {
      pane: 'paneTitik', radius: besar ? 7 : 4, color: '#fff', weight: 1.2,
      fillColor: IKON_FAS[pr.jenis] || '#555', fillOpacity: 1
    }).bindPopup(`<div class="pop"><h3>${pr.nama}</h3><table>
      <tr><td>Jenis</td><td>${pr.jenis}</td></tr><tr><td>Kab/kota</td><td>${pr.kabkota}</td></tr>
      <tr><td>PM2.5</td><td><b>${v.toFixed(1)} µg/m³</b> (${ISPU[kategoriISPU(v)].nama})</td></tr>
      <tr><td>Sumber</td><td>OSM ${pr.osm}</td></tr></table></div>`).addTo(L_.fasilitas);
  }
}

/* =================== 6. RINGKASAN, TABEL, GRAFIK =================== */
function perbaruiRingkasan() {
  const d = S.dampakAktif.perKab;
  const daftar = S.filterKab ? [d[S.filterKab]] : Object.values(d);
  const jum = key => daftar.reduce((a, x) => a + x[key], 0);
  const jiwaKat = [0, 1, 2, 3, 4].map(k => daftar.reduce((a, x) => a + x.jiwa[k], 0));
  const fmt = n => n.toLocaleString('id-ID');

  document.getElementById('judul-wilayah').textContent = '· ' + (S.filterKab || 'Kaltim');
  document.getElementById('angka-jiwa').textContent = fmt(jum('jiwaTS'));
  document.getElementById('angka-faskes').textContent = fmt(jum('faskes'));
  document.getElementById('angka-sekolah').textContent = fmt(jum('sekolah'));
  const luar = daftar.filter(x => x.porsiLuar !== null);
  document.getElementById('angka-luar').textContent = luar.length
    ? Math.round(100 * luar.reduce((a, x) => a + x.porsiLuar * x.penduduk, 0) /
        Math.max(luar.reduce((a, x) => a + x.penduduk, 0), 1)) + '%'
    : 'n/a';

  G.kategori.data.datasets[0].data = jiwaKat;
  G.kategori.update();

  const baris = Object.values(d).sort((a, b) => b.jiwaTS - a.jiwaTS).map(x => {
    const dur = S.durasi ? S.durasi[x.nama].hari : '…';
    return `<tr${x.nama === S.filterKab ? ' style="background:#fff3e6"' : ''}><td>${x.nama}</td>
      <td>${x.rerata.toFixed(1)}</td><td>${fmt(x.jiwaTS)}</td><td>${x.faskes}</td><td>${x.sekolah}</td><td>${dur}</td></tr>`;
  }).join('');
  document.getElementById('tabel-dampak').innerHTML =
    '<tr><th>Kab/kota</th><th>PM2.5</th><th>Jiwa ≥TS</th><th>Faskes</th><th>Sekolah</th><th>Hari ≥TS</th></tr>' + baris;
}

function siapkanGrafik() {
  if (typeof Chart === 'undefined') {           // CDN gagal: peta tetap jalan tanpa grafik
    const kosong = { data: { datasets: [{}, {}] }, update() {} };
    G.kategori = kosong; G.stasiun = kosong;
    return;
  }
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  Chart.defaults.font.size = 11;
  G.kategori = new Chart(document.getElementById('grafik-kategori'), {
    type: 'bar',
    data: { labels: ISPU.map(k => k.nama),
      datasets: [{ label: 'Jiwa', data: [0, 0, 0, 0, 0], backgroundColor: MERAH_ISPU,
        borderColor: '#8a1c12', borderWidth: 1, borderRadius: 4 }] },
    options: { plugins: { legend: { display: false }, title: { display: true, text: 'Penduduk per kategori ISPU' } },
      scales: { y: { ticks: { callback: v => v >= 1e6 ? (v / 1e6) + ' jt' : v >= 1e3 ? (v / 1e3) + ' rb' : v } } } }
  });
  // Grafik stasiun hanya dibuat bila panelnya ada di index.html (panel saat ini dihapus)
  if (!document.getElementById('grafik-stasiun')) { G.stasiun = null; return; }
  G.stasiun = new Chart(document.getElementById('grafik-stasiun'), {
    type: 'line',
    data: { labels: S.tanggal.map(t => formatTanggal(t).replace(' 2026', '')),
      datasets: [
        { label: 'Model', data: [], borderColor: '#d4541c', backgroundColor: '#d4541c', tension: .25,
          pointRadius: ctx => ctx.dataIndex === S.idx ? 5 : 0 },
        { label: 'Observasi', data: [], borderColor: '#1f1b17', backgroundColor: '#1f1b17', pointRadius: 2, showLine: true }
      ] },
    options: { plugins: { legend: { position: 'bottom' } },
      scales: { y: { title: { display: true, text: 'µg/m³' }, beginAtZero: true } },
      onClick: (e, el) => { if (el.length) setTanggal(el[0].index); } }
  });
}

function perbaruiGrafikStasiun() {
  if (!G.stasiun || !document.getElementById('catatan-stasiun')) return;
  G.stasiun.data.datasets[0].data = S.seriStasiun;
  if (S.obsStasiun) {
    const peta = Object.fromEntries(S.obsStasiun.map(r => [r.tanggal, r.pm25]));
    G.stasiun.data.datasets[1].data = S.tanggal.map(t => peta[t] ?? null);
  }
  G.stasiun.update('none');
  document.getElementById('catatan-stasiun').textContent = S.obsStasiun
    ? 'Garis hitam = observasi stasiun Samarinda (aqicn.org, indeks AQI dikonversi ke µg/m³ dengan breakpoint US EPA 2024). Klik titik grafik untuk lompat ke tanggal itu.'
    : 'Observasi belum dimuat: letakkan data/stasiun_pm25.csv (kolom tanggal,pm25) dari Orang 4. Klik grafik untuk lompat tanggal.';
}

/* =================== 7. SKENARIO ON-THE-FLY =================== */
function tambahSumberSkenario(latlng) {
  const s = { lon: latlng.lng, lat: latlng.lat, frp_mw: +nilaiInput('in-frp'), lahan: nilaiInput('in-lahan'),
    tanggal: S.tanggal[S.idx] };
  S.skenario.sumber.push(s);
  const m = L.marker(latlng, { draggable: true, pane: 'paneTitik', title: 'Titik api skenario',
    icon: L.divIcon({ className: '', iconSize: [26, 26], iconAnchor: [13, 13],
      html: '<div style="font-size:22px;line-height:26px;text-align:center">🔥</div>' }) }).addTo(L_.skenario);
  m.on('dragend', () => { const p = m.getLatLng(); s.lon = p.lng; s.lat = p.lat; setTanggal(S.idx); });
  m.bindTooltip(`Skenario: ${s.frp_mw} MW, ${s.lahan} (geser untuk memindahkan)`);
  setTanggal(S.idx);
}

function resetSkenario() {
  S.skenario.sumber = [];
  L_.skenario.clearLayers();
  document.getElementById('in-angin-manual').checked = false;
  document.getElementById('in-stabilitas').value = CONFIG.model.stabilitas;
  document.getElementById('in-jam').value = CONFIG.model.jamAktif;
  document.getElementById('in-kalibrasi').value = CONFIG.model.faktorKalibrasi;
  setModeTambah(false);
  setTanggal(S.idx);
}

function setModeTambah(aktif) {
  S.skenario.modeTambah = aktif;
  const b = document.getElementById('tombol-tambah-api');
  b.classList.toggle('aktif', aktif);
  b.textContent = aktif ? 'Klik peta untuk menaruh titik api… (klik lagi untuk selesai)' : '＋ Tambah titik api (klik peta)';
  document.getElementById('tool-tambah-api').classList.toggle('aktif', aktif);
  L_.peta.getContainer().style.cursor = aktif ? 'crosshair' : '';
}

/* =================== 8. UNDUH =================== */
function unduh(namaFile, isi, tipe) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([isi], { type: tipe }));
  a.download = namaFile; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function unduhDampak() {
  const tgl = S.tanggal[S.idx];
  const head = 'tanggal,kabkota,penduduk,pm25_rerata,jiwa_baik,jiwa_sedang,jiwa_tidak_sehat,jiwa_sangat_tidak_sehat,jiwa_berbahaya,faskes,sekolah,bandara,pelabuhan,porsi_luar_kaltim,hari_tidak_sehat_periode';
  const baris = Object.values(S.dampakAktif.perKab).map(x => [tgl, `"${x.nama}"`, x.penduduk, x.rerata.toFixed(2), ...x.jiwa,
    x.faskes, x.sekolah, x.bandara, x.pelabuhan, x.porsiLuar === null ? '' : x.porsiLuar.toFixed(3),
    S.durasi ? S.durasi[x.nama].hari : ''].join(','));
  unduh(`dampak_${tgl}.csv`, [head, ...baris].join('\n'), 'text/csv');
}

function unduhGrid() {
  const g = S.gridAktif, tgl = S.tanggal[S.idx];
  const baris = ['lon,lat,pm25,kategori_ispu'];
  for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) {
    const v = g.nilai[j * g.nx + i]; if (!Number.isFinite(v)) continue;
    const [lon, lat] = pusatSel(g, i, j);
    baris.push(`${lon.toFixed(3)},${lat.toFixed(3)},${v.toFixed(2)},${ISPU[kategoriISPU(v)].nama}`);
  }
  unduh(`pm25_${tgl}.csv`, baris.join('\n'), 'text/csv');
}

/* =================== 9. KONTROL PANEL =================== */
function nilaiInput(id) { return document.getElementById(id).value; }

function siapkanKontrol() {
  document.getElementById('judul').textContent = CONFIG.judul;
  document.getElementById('subjudul').textContent = CONFIG.subjudul;
  const lencana = document.getElementById('lencana-mode');
  if (CONFIG.MODE_DATA === 'contoh') {
    lencana.textContent = 'MODE DATA CONTOH — titik api & angin sintetis';
  } else if (CONFIG.MODE_DATA === 'hysplit') {
    lencana.classList.add('asli');
    perbaruiLencana();
    siapkanPilihanSumber();
  } else {
    lencana.hidden = true;
  }

  const slider = document.getElementById('slider-tanggal');
  slider.max = S.tanggal.length - 1;
  slider.addEventListener('input', () => setTanggal(+slider.value));

  document.getElementById('skala-awal').textContent = formatTanggal(S.tanggal[0]);
  document.getElementById('skala-akhir').textContent = formatTanggal(S.tanggal[S.tanggal.length - 1]);

  const tombolPutar = document.getElementById('tombol-putar');
  tombolPutar.addEventListener('click', () => {
    const toolPutar = document.getElementById('tool-putar');
    if (S.putar) {
      clearInterval(S.putar); S.putar = null; tombolPutar.textContent = '▶'; toolPutar.classList.remove('aktif'); return;
    }
    tombolPutar.textContent = '❚❚'; toolPutar.classList.add('aktif');
    S.putar = setInterval(() => setTanggal((S.idx + 1) % S.tanggal.length), 900);
  });

  const pilih = document.getElementById('pilih-kab');
  S.batas.features.map(f => f.properties.nama).sort().forEach(n => pilih.add(new Option(n, n)));
  pilih.addEventListener('change', () => {
    S.filterKab = pilih.value;
    if (S.filterKab) {
      const lyr = L_.dampak.getLayers().find(l => l.feature.properties.nama === S.filterKab);
      L_.peta.fitBounds(lyr.getBounds(), { padding: [20, 20] });
    } else {
      L_.peta.setView(CONFIG.pusat, CONFIG.zoom);
    }
    gambarDampak(); gambarFasilitas(); perbaruiRingkasan();
  });

  const filter = document.getElementById('filter-ispu');
  ISPU.forEach(k => {
    const l = document.createElement('label');
    l.innerHTML = `<input type="checkbox" checked><i style="background:${k.warna}"></i>${k.nama}`;
    l.querySelector('input').addEventListener('change', ev => {
      ev.target.checked ? S.kategoriAktif.add(k.kode) : S.kategoriAktif.delete(k.kode);
      gambarPM25(S.gridAktif); gambarFasilitas();
    });
    filter.appendChild(l);
  });

  document.getElementById('opasitas-pm25').addEventListener('input', e => L_.pm25.setOpacity(e.target.value / 100));
  document.getElementById('opasitas-dampak').addEventListener('input', gambarDampak);

  document.getElementById('tombol-tambah-api').addEventListener('click', () => setModeTambah(!S.skenario.modeTambah));
  document.getElementById('tombol-reset').addEventListener('click', resetSkenario);
  ['in-angin-manual', 'in-arah', 'in-kecepatan', 'in-pbl', 'in-stabilitas', 'in-jam', 'in-kalibrasi']
    .forEach(id => document.getElementById(id).addEventListener('change', () => setTanggal(S.idx)));

  document.getElementById('unduh-dampak').addEventListener('click', unduhDampak);
  document.getElementById('unduh-grid').addEventListener('click', unduhGrid);

  siapkanPohonLayer();
  siapkanPilihanBasemap();
  siapkanMenuDanToolbar();
}

/* =================== MULAI =================== */
(async function mulai() {
  const layar = document.getElementById('layar-muat');
  try {
    await muatData();
    siapkanPeta();
    siapkanGrafik();
    siapkanKontrol();
    layar.textContent = 'Menghitung PM2.5 dan durasi paparan 32 hari…';
    await hitungDurasi();
    await setTanggal(0);
    layar.classList.add('sembunyi');
    L_.peta.invalidateSize();   // ukuran kontainer baru final setelah panel terisi
  } catch (e) {
    console.error(e);
    layar.classList.add('galat');
    layar.textContent = 'Gagal memuat WebGIS: ' + e.message +
      '. Jalankan lewat server (lihat README), bukan dibuka langsung dari file.';
  }
})();
