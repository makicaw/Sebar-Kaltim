/*
 * Gambar di canvas agar peta tetap lancar.
 *
 * 1) IkonKanvas: simbol SVG (api, bangunan) digambar ke canvas renderer Leaflet, bukan sebagai ribuan
 *    elemen HTML. Ribuan <div><svg> dengan efek bayangan membuat geser/zoom patah-patah; di canvas,
 *    semua simbol satu pane digambar dalam satu lapisan.
 * 2) AnginAnimasi: partikel bergerak searah angin harian (ERA5, rata-rata Kaltim). Satu canvas,
 *    ±30 fps, dan berhenti saat peta digeser/di-zoom atau layer dimatikan, sehingga bebannya kecil.
 */

/* ---------- 1. Ikon di canvas ---------- */
const _cacheIkon = {};

/** Gambar SVG → Image (di-cache). Simbol digambar sekali dalam resolusi besar lalu diskalakan. */
function gambarIkon(svg) {
  let img = _cacheIkon[svg];
  if (!img) {
    img = new Image();
    img._tunggu = new Set();
    img.onload = () => {
      img._siap = true;
      img._tunggu.forEach(r => r._redraw ? r._redraw() : null);
      img._tunggu.clear();
    };
    // SVG sebagai gambar wajib membawa xmlns
    const lengkap = svg.includes('xmlns=') ? svg : svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(lengkap);
    _cacheIkon[svg] = img;
  }
  return img;
}

const IkonKanvas = L.CircleMarker.extend({
  options: { ukuran: 16, svg: '', ayY: 0.5 },   // ayY: titik jangkar vertikal (0 atas, 1 bawah)

  initialize(latlng, options) {
    options = Object.assign({ stroke: false, fill: false }, options);
    options.radius = (options.ukuran || 16) / 2;
    L.CircleMarker.prototype.initialize.call(this, latlng, options);
    this._img = gambarIkon(this.options.svg);
  },

  /**
   * Ukuran simbol tetap di permukaan bumi (ikut skala peta), bukan tetap di layar:
   * `ukuran` = piksel pada zoom acuan; tiap naik 1 zoom ukurannya ×2, turun 1 zoom ×½.
   * Dibatasi minPx (agar tidak hilang saat zoom jauh) dan maksPx (agar tidak menutupi peta).
   */
  _ukuranLayar() {
    const k = (typeof CONFIG !== 'undefined' && CONFIG.simbol) || { zoomAcuan: 8, minPx: 3, maksPx: 64 };
    const s = this.options.ukuran * Math.pow(2, this._map.getZoom() - k.zoomAcuan);
    return Math.max(k.minPx, Math.min(k.maksPx, s));
  },

  _project() {
    this._s = this._ukuranLayar();
    this._radius = this._s / 2;          // dipakai Leaflet untuk batas gambar & area klik
    L.CircleMarker.prototype._project.call(this);
  },

  _updatePath() {
    const r = this._renderer;
    if (!r || !r._drawing || this._empty()) return;
    if (!this._img._siap) { this._img._tunggu.add(r); return; }
    const s = this._s || this.options.ukuran, p = this._point;
    r._ctx.drawImage(this._img, p.x - s / 2, p.y - s * this.options.ayY, s, s);
  }
});

function ikonKanvas(latlng, options) { return new IkonKanvas(latlng, options); }


/* ---------- 2. Animasi angin ---------- */
const AnginAnimasi = L.Layer.extend({
  initialize(options) {
    L.setOptions(this, Object.assign({ pane: 'paneAngin', warna: 'rgba(230,242,255,0.85)', fps: 30 }, options));
    this._c = null;
  },

  onAdd(map) {
    if (!map.getPane(this.options.pane)) {
      const pane = map.createPane(this.options.pane);
      pane.style.zIndex = 455;
      pane.style.pointerEvents = 'none';
    }
    this._cv = L.DomUtil.create('canvas', 'kanvas-angin', map.getPane(this.options.pane));
    this._ctx = this._cv.getContext('2d');
    map.on('movestart zoomstart', this._jeda, this);
    map.on('moveend zoomend resize', this._mulai, this);
    this._mulai();
  },

  onRemove(map) {
    this._jeda();
    map.off('movestart zoomstart', this._jeda, this);
    map.off('moveend zoomend resize', this._mulai, this);
    L.DomUtil.remove(this._cv);
    this._cv = this._ctx = null;
  },

  /** c = baris angin harian: { arah_deg (dari mana angin datang), kecepatan_ms } */
  setAngin(c) {
    this._c = c;
    if (this._map) this._mulai();
    return this;
  },

  _jeda() {
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = null;
    if (this._ctx) this._ctx.clearRect(0, 0, this._cv.width, this._cv.height);
  },

  _mulai() {
    if (!this._map || !this._cv || !this._c) return;
    this._jeda();
    const map = this._map, uk = map.getSize();
    this._cv.width = uk.x; this._cv.height = uk.y;
    L.DomUtil.setPosition(this._cv, map.containerPointToLayerPoint([0, 0]));

    // Partikel hanya di dalam domain kajian (batas grid), bukan di seluruh layar
    const g = CONFIG.grid;
    const a = map.latLngToContainerPoint([g.utara, g.barat]), b = map.latLngToContainerPoint([g.selatan, g.timur]);
    this._kotak = { x0: Math.max(0, a.x), y0: Math.max(0, a.y), x1: Math.min(uk.x, b.x), y1: Math.min(uk.y, b.y) };
    const luas = Math.max(0, this._kotak.x1 - this._kotak.x0) * Math.max(0, this._kotak.y1 - this._kotak.y0);
    if (luas < 100) return;

    // Arah bertiup = arah datang + 180°. Kecepatan tampilan sebanding dengan m/s (bukan skala sebenarnya).
    const ke = ((+this._c.arah_deg + 180) % 360) * Math.PI / 180;
    const v = 0.6 + (+this._c.kecepatan_ms || 1) * 0.75;           // piksel per frame
    this._dx = Math.sin(ke) * v; this._dy = -Math.cos(ke) * v;
    const n = Math.min(900, Math.round(luas / 1400));
    this._p = Array.from({ length: n }, () => this._baru({}, true));

    let akhir = 0;
    const jeda = 1000 / this.options.fps;
    const langkah = t => {
      this._raf = requestAnimationFrame(langkah);
      if (t - akhir < jeda) return;
      akhir = t;
      this._gambar();
    };
    this._raf = requestAnimationFrame(langkah);
  },

  _baru(p, acakUmur) {
    const k = this._kotak;
    p.x = k.x0 + Math.random() * (k.x1 - k.x0);
    p.y = k.y0 + Math.random() * (k.y1 - k.y0);
    p.f = 0.7 + Math.random() * 0.6;                                // variasi kecepatan antar partikel
    p.maks = 40 + Math.random() * 50;
    p.umur = acakUmur ? Math.random() * p.maks : 0;
    return p;
  },

  _gambar() {
    const ctx = this._ctx, w = this._cv.width, h = this._cv.height, k = this._kotak;
    // Pudarkan jejak frame sebelumnya → efek ekor
    ctx.globalCompositeOperation = 'destination-in';
    ctx.fillStyle = 'rgba(0,0,0,0.9)';
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = this.options.warna;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    for (const p of this._p) {
      const x = p.x + this._dx * p.f, y = p.y + this._dy * p.f;
      ctx.moveTo(p.x, p.y); ctx.lineTo(x, y);
      p.x = x; p.y = y; p.umur++;
      if (p.umur > p.maks || x < k.x0 || x > k.x1 || y < k.y0 || y > k.y1) this._baru(p, false);
    }
    ctx.stroke();
  }
});
