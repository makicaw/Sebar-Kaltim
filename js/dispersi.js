/*
 * MODEL DISPERSI SEDERHANA (Gaussian plume / angin-jarak) — dihitung di browser.
 *
 * Dipakai untuk:
 *  1) mode data 'contoh' (PM2.5 harian dihitung dari titik api + angin harian), dan
 *  2) panel on-the-fly (pengguna menambah titik api / mengubah angin, peta dihitung ulang).
 *
 * Alur per titik api:
 *   Q [g/s]  = FRP [MW = MJ/s] × koefFRE [kg/MJ] × EF [g/kg]
 *   C(x,y,0) = Q / (π u σy σz) · exp(−y² / 2σy²) · exp(−H² / 2σz²)        (pantulan tanah)
 *   jika σz > 0,8·PBL → tercampur merata: C = Q / (√(2π) u σy PBL) · exp(−y² / 2σy²)
 *   C harian = C × (jamAktif / 24) × exp(−0,05 × hujan) × faktorKalibrasi
 *   PM2.5    = Xo + Σ C  (µg/m³)
 * σy, σz memakai koefisien Briggs (1973) untuk kondisi pedesaan, kelas stabilitas Pasquill A–F.
 * σy ditambah suku ayunan arah angin harian (sebaranArah, derajat) agar sesuai rata-rata 24 jam.
 *
 * Keterbatasan: angin dianggap seragam di seluruh domain dan konstan sepanjang hari,
 * tidak ada kimia atmosfer, topografi diabaikan. Hasilnya estimasi pola, bukan pengganti HYSPLIT.
 */
const BRIGGS = {
  A: { ay: 0.22, sz: x => 0.20 * x },
  B: { ay: 0.16, sz: x => 0.12 * x },
  C: { ay: 0.11, sz: x => 0.08 * x / Math.sqrt(1 + 0.0002 * x) },
  D: { ay: 0.08, sz: x => 0.06 * x / Math.sqrt(1 + 0.0015 * x) },
  E: { ay: 0.06, sz: x => 0.03 * x / (1 + 0.0003 * x) },
  F: { ay: 0.04, sz: x => 0.016 * x / (1 + 0.0003 * x) }
};

const M_PER_DERAJAT_LAT = 110540;

/** Laju emisi PM2.5 (g/s) dari FRP dan jenis lahan. */
function lajuEmisi(frpMW, lahan, p) {
  const ef = lahan === 'gambut' ? p.efGambut : p.efMineral;
  return frpMW * p.koefFRE * ef;
}

/**
 * Kontribusi satu sumber di satu titik penerima (µg/m³, rata-rata 24 jam, sebelum Xo).
 * cuaca: { arah_deg (dari mana angin bertiup), kecepatan_ms, pbl_m, hujan_mm }
 */
function kontribusiSumber(sumber, lon, lat, cuaca, p) {
  const cosLat = Math.cos(sumber.lat * Math.PI / 180);
  const dx = (lon - sumber.lon) * 111320 * cosLat;   // m ke timur
  const dy = (lat - sumber.lat) * M_PER_DERAJAT_LAT; // m ke utara
  // Angin bertiup KE arah (arah_deg + 180)
  const th = (cuaca.arah_deg + 180) * Math.PI / 180;
  const ux = Math.sin(th), uy = Math.cos(th);
  const x = dx * ux + dy * uy;        // jarak searah angin
  const y = -dx * uy + dy * ux;       // jarak tegak lurus angin
  if (x < 100 || x > p.jarakMaks) return 0;

  const kls = BRIGGS[p.stabilitas] || BRIGGS.D;
  // σy Briggs berlaku untuk rata-rata ±1 jam; untuk rata-rata 24 jam arah angin berayun,
  // sehingga plume melebar: σy² = σy,Briggs² + (x · tan σθ)²
  const syBriggs = kls.ay * x / Math.sqrt(1 + 0.0001 * x);
  const meander = x * Math.tan((p.sebaranArah || 0) * Math.PI / 180);
  const sy = Math.sqrt(syBriggs * syBriggs + meander * meander);
  if (Math.abs(y) > 4 * sy) return 0;
  const sz = kls.sz(x);
  const u = Math.max(cuaca.kecepatan_ms, 0.5);
  const Q = lajuEmisi(sumber.frp_mw, sumber.lahan, p);
  const pbl = Math.max(cuaca.pbl_m || 1000, 100);

  let c; // g/m³
  const lateral = Math.exp(-(y * y) / (2 * sy * sy));
  if (sz > 0.8 * pbl) {
    c = Q / (Math.sqrt(2 * Math.PI) * u * sy * pbl) * lateral;
  } else {
    const H = p.tinggiSumber;
    c = Q / (Math.PI * u * sy * sz) * lateral * Math.exp(-(H * H) / (2 * sz * sz));
  }
  const faktorHari = p.jamAktif / 24;
  const pencucian = Math.exp(-0.05 * (cuaca.hujan_mm || 0));
  return c * 1e6 * faktorHari * pencucian * p.faktorKalibrasi;
}

/** Membuat grid kosong sesuai domain di CONFIG.grid. */
function buatGrid(g) {
  const nx = Math.round((g.timur - g.barat) / g.sel);
  const ny = Math.round((g.utara - g.selatan) / g.sel);
  return {
    barat: g.barat, selatan: g.selatan, timur: g.barat + nx * g.sel, utara: g.selatan + ny * g.sel,
    sel: g.sel, nx, ny,
    nilai: new Float32Array(nx * ny),        // PM2.5 total (µg/m³)
    dariLuar: new Float32Array(nx * ny)      // bagian PM2.5 dari api di luar Kaltim
  };
}

/** Pusat sel (i = kolom dari barat, j = baris dari selatan). */
function pusatSel(grid, i, j) {
  return [grid.barat + (i + 0.5) * grid.sel, grid.selatan + (j + 0.5) * grid.sel];
}

/** Hitung PM2.5 harian di seluruh grid dari daftar sumber dan cuaca hari itu. */
function hitungGridPM25(sumberList, cuaca, p, gridCfg) {
  const grid = buatGrid(gridCfg);
  grid.nilai.fill(p.latarXo);
  for (const s of sumberList) {
    for (let j = 0; j < grid.ny; j++) {
      for (let i = 0; i < grid.nx; i++) {
        const [lon, lat] = pusatSel(grid, i, j);
        const c = kontribusiSumber(s, lon, lat, cuaca, p);
        if (c > 0) {
          const k = j * grid.nx + i;
          grid.nilai[k] += c;
          if (s.luar) grid.dariLuar[k] += c;
        }
      }
    }
  }
  return grid;
}

/** PM2.5 di satu titik (misalnya lokasi stasiun). */
function hitungTitikPM25(sumberList, lon, lat, cuaca, p) {
  let total = p.latarXo;
  for (const s of sumberList) total += kontribusiSumber(s, lon, lat, cuaca, p);
  return total;
}

/** Ambil nilai grid di koordinat tertentu (null jika di luar domain). */
function nilaiGridDi(grid, lon, lat) {
  const i = Math.floor((lon - grid.barat) / grid.sel);
  const j = Math.floor((lat - grid.selatan) / grid.sel);
  if (i < 0 || j < 0 || i >= grid.nx || j >= grid.ny) return null;
  const v = grid.nilai[j * grid.nx + i];
  return Number.isFinite(v) ? v : null;
}
