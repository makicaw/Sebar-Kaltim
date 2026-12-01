# -*- coding: utf-8 -*-
"""
Menyiapkan data tim di folder WebGIS/data menjadi file yang dibaca WebGIS.

Struktur folder data (data mentah tim) dan hasil olahan skrip ini:

  01. HYSPLIT/              shapefile kontur PM2.5   -> 01. HYSPLIT/webgis/hysplit_YYYYMMDD.geojson + indeks.json
                            (bila shapefile mentah sudah dihapus, isi webgis/ dibiarkan apa adanya)
  09. BANGUNAN/             bandara, faskes, sekolah (dipakai langsung oleh WebGIS)
  02. DISPERSI SEDERHANA/   sebaran_YYYYMMDD.geojson -> 02. DISPERSI SEDERHANA/indeks.json
  03. HOTSPOT/              hotspot_kaltim.geojson   -> 03. HOTSPOT/titik_api_webgis.json (titik api harian, ringkas)
  04. GAMBUT/               gambut.shp               -> 04. GAMBUT/gambut.geojson
  05. ARAH ANGIN/           angin_harian.csv         (dipakai langsung; dibuat ulang bila ada ERA5 mentah di Data_GitHub)
  06. FASILITAS/, 07. PENDUDUK/, 08. BATAS KABUPATEN/  (dipakai langsung)

Pemakaian (dari folder PJBL):
    python WebGIS/tools/siapkan_data.py
Jalankan ulang setiap kali data tim diperbarui. Tidak butuh pustaka tambahan (Python 3.5+).
"""
import csv
import glob
import json
import math
import os
import re
import struct
import sys
from datetime import date

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
DATA = os.path.join(ROOT, 'data')
SUMBER_MENTAH = os.path.join(ROOT, 'Data_GitHub')      # opsional (ERA5 mentah)

D_HYSPLIT = os.path.join(DATA, '01. HYSPLIT')
D_DISPERSI = os.path.join(DATA, '02. DISPERSI SEDERHANA')
D_HOTSPOT = os.path.join(DATA, '03. HOTSPOT')
D_GAMBUT = os.path.join(DATA, '04. GAMBUT')
D_ANGIN = os.path.join(DATA, '05. ARAH ANGIN')
F_BATAS = os.path.join(DATA, '08. BATAS KABUPATEN', 'batas_kabkota.geojson')

MULAI, SELESAI = date(2026, 8, 15), date(2026, 9, 15)
# Domain grid WebGIS (sama dengan CONFIG.grid di js/config.js)
BARAT, SELATAN, TIMUR, UTARA = 111.9, -3.95, 120.05, 4.1
# Penggabungan deteksi hotspot: deteksi di hari yang sama dalam satu sel ini dianggap satu titik api
SEL_GABUNG = 0.01                                        # derajat (±1,1 km)

LATAR_XO = 11.4
BATAS_ISPU = [15.5, 55.4, 150.4, 250.4]                 # batas atas Baik..Sangat Tidak Sehat
NILAI_WAKIL = [LATAR_XO, 35.5, 103.0, 200.0, 300.0]   # Baik, Sedang, Tidak Sehat, STS, Berbahaya
NAMA_ISPU = ['Baik', 'Sedang', 'Tidak Sehat', 'Sangat Tidak Sehat', 'Berbahaya']


def kategori(pm25):
    for i, b in enumerate(BATAS_ISPU):
        if pm25 <= b:
            return i
    return 4


def baca_json(path):
    f = open(path, encoding='utf-8')
    try:
        return json.load(f)
    finally:
        f.close()


def tulis_json(path, obj):
    d = os.path.dirname(path)
    if not os.path.isdir(d):
        os.makedirs(d)
    f = open(path, 'w', encoding='utf-8')
    try:
        json.dump(obj, f, ensure_ascii=False, separators=(',', ':'))
    finally:
        f.close()


def rel(path):
    return os.path.relpath(path, DATA).replace(os.sep, '/')


# ---------------------------------------------------------------- geometri
def titik_dalam_cincin(x, y, r):
    dalam = False
    j = len(r) - 1
    for i in range(len(r)):
        xi, yi = r[i][0], r[i][1]
        xj, yj = r[j][0], r[j][1]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            dalam = not dalam
        j = i
    return dalam


def titik_dalam_geometri(x, y, g):
    pols = [g['coordinates']] if g['type'] == 'Polygon' else g['coordinates']
    for p in pols:
        if titik_dalam_cincin(x, y, p[0]) and not any(titik_dalam_cincin(x, y, h) for h in p[1:]):
            return True
    return False


def bbox(g):
    pols = [g['coordinates']] if g['type'] == 'Polygon' else g['coordinates']
    xs = [c[0] for p in pols for c in p[0]]
    ys = [c[1] for p in pols for c in p[0]]
    return min(xs), min(ys), max(xs), max(ys)


def muat_batas():
    b = baca_json(F_BATAS)
    for ft in b['features']:
        ft['_bbox'] = bbox(ft['geometry'])
    return b


def cari_kab(x, y, batas):
    for ft in batas['features']:
        b = ft['_bbox']
        if b[0] <= x <= b[2] and b[1] <= y <= b[3] and titik_dalam_geometri(x, y, ft['geometry']):
            return ft['properties']['nama']
    return None


# ---------------------------------------------------------------- shapefile
def baca_dbf(path):
    f = open(path, 'rb')
    try:
        h = f.read(32)
        n, hl, rl = struct.unpack('<IHH', h[4:12])
        fields = []
        while True:
            d = f.read(32)
            if not d or d[0] == 0x0D:
                break
            fields.append((d[:11].split(b'\0')[0].decode('latin1'), d[16]))
        f.seek(hl)
        rows = []
        for _ in range(n):
            r = f.read(rl)
            q, row = 1, {}
            for nm, l in fields:
                row[nm] = r[q:q + l].decode('latin1').strip()
                q += l
            rows.append(row)
    finally:
        f.close()
    return rows


def baca_shp_poligon(path):
    """Membaca shapefile poligon (tipe 5) -> daftar record, tiap record = daftar cincin."""
    f = open(path, 'rb')
    try:
        data = f.read()
    finally:
        f.close()
    pos, rec = 100, []
    while pos + 8 <= len(data):
        _, panjang = struct.unpack('>ii', data[pos:pos + 8])
        isi = data[pos + 8: pos + 8 + panjang * 2]
        pos += 8 + panjang * 2
        tipe = struct.unpack('<i', isi[:4])[0]
        if tipe == 0:
            rec.append([])
            continue
        nparts, npoints = struct.unpack('<ii', isi[36:44])
        parts = list(struct.unpack('<%di' % nparts, isi[44:44 + 4 * nparts]))
        o = 44 + 4 * nparts
        pts = [struct.unpack('<2d', isi[o + 16 * i: o + 16 * i + 16]) for i in range(npoints)]
        parts.append(npoints)
        rec.append([[[round(x, 4), round(y, 4)] for x, y in pts[parts[i]:parts[i + 1]]] for i in range(nparts)])
    return rec


def luas_bertanda(r):
    a = 0.0
    j = len(r) - 1
    for i in range(len(r)):
        a += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1])
        j = i
    return a / 2.0


def cincin_ke_geometri(cincin):
    """Shapefile: cincin luar searah jarum jam, lubang berlawanan. Susun MultiPolygon GeoJSON."""
    luar, lubang = [], []
    for r in cincin:
        if len(r) < 4:
            continue
        (luar if luas_bertanda(r) > 0 else lubang).append(r)
    if not luar:
        luar, lubang = lubang, []
    pol = [[r] for r in luar]
    for h in lubang:
        x, y = h[0]
        for p in pol:
            if titik_dalam_cincin(x, y, p[0]):
                p.append(h)
                break
    return {'type': 'MultiPolygon', 'coordinates': [[p[0][::-1]] + [h[::-1] for h in p[1:]] for p in pol]}


# ---------------------------------------------------------------- 04. GAMBUT
def siapkan_gambut():
    p = os.path.join(D_GAMBUT, 'gambut.shp')
    if not os.path.exists(p):
        print('  [lewati] %s tidak ditemukan -> semua titik api dianggap mineral' % rel(p))
        return []
    recs = baca_shp_poligon(p)
    f_dbf = os.path.splitext(p)[0] + '.dbf'
    rows = baca_dbf(f_dbf) if os.path.exists(f_dbf) else [{}] * len(recs)
    fitur, items = [], []
    for row, cincin in zip(rows, recs):
        if not cincin:
            continue
        if str(row.get('peat', '1')).strip() not in ('1', '1.0', 'True', 'true', ''):
            continue
        g = cincin_ke_geometri(cincin)
        items.append((bbox(g), g))
        fitur.append({'type': 'Feature', 'geometry': g, 'properties': {'lahan': 'gambut'}})
    keluar = os.path.join(D_GAMBUT, 'gambut.geojson')
    tulis_json(keluar, {'type': 'FeatureCollection', 'sumber': 'Peta sebaran gambut tim (04. GAMBUT/gambut.shp)',
                        'features': fitur})
    print('  gambut: %d poligon -> %s' % (len(fitur), rel(keluar)))
    return items


def lahan_titik(x, y, gambut):
    for b, g in gambut:
        if b[0] <= x <= b[2] and b[1] <= y <= b[3] and titik_dalam_geometri(x, y, g):
            return 1
    return 0


# ---------------------------------------------------------------- 03. HOTSPOT
SINGKAT_SAT = {'NOAA-20': 'J', 'NOAA-21': 'K', 'S-NPP': 'S', 'N20': 'J', 'N21': 'K', 'N': 'S'}


def siapkan_titik_api(batas, gambut):
    """
    Deteksi hotspot (beberapa satelit, beberapa lintasan per hari) digabung menjadi titik api harian:
    deteksi pada tanggal yang sama dalam satu sel SEL_GABUNG = satu titik api. FRP = rata-rata FRP deteksi
    (bukan dijumlah, agar satu kebakaran yang terlihat berkali-kali tidak dihitung berlipat).
    """
    p = os.path.join(D_HOTSPOT, 'hotspot_kaltim.geojson')
    if not os.path.exists(p):
        cand = [x for x in glob.glob(os.path.join(D_HOTSPOT, '*.geojson')) if 'webgis' not in x]
        if not cand:
            print('  [lewati] tidak ada GeoJSON hotspot di %s' % rel(D_HOTSPOT))
            return None
        p = cand[0]
    fitur = baca_json(p)['features']
    kel, dibuang = {}, {'luar_domain': 0, 'luar_periode': 0, 'conf_rendah': 0}
    for ft in fitur:
        x, y = ft['geometry']['coordinates'][:2]
        pr = ft['properties']
        tgl = str(pr.get('tgl') or pr.get('acq_date') or pr.get('tanggal'))[:10]
        if not (BARAT <= x <= TIMUR and SELATAN <= y <= UTARA):
            dibuang['luar_domain'] += 1
            continue
        if not (MULAI.isoformat() <= tgl <= SELESAI.isoformat()):
            dibuang['luar_periode'] += 1
            continue
        conf = str(pr.get('conf', pr.get('confidence', 'n'))).lower()[:1]
        if conf == 'l':
            dibuang['conf_rendah'] += 1
            continue
        k = (tgl, int(round(x / SEL_GABUNG)), int(round(y / SEL_GABUNG)))
        g = kel.get(k)
        if g is None:
            g = kel[k] = {'x': 0.0, 'y': 0.0, 'frp': 0.0, 'n': 0, 'sat': set(), 'h': False}
        g['x'] += x; g['y'] += y; g['frp'] += float(pr.get('frp', 0) or 0); g['n'] += 1
        g['sat'].add(SINGKAT_SAT.get(str(pr.get('sat', pr.get('satellite', ''))), '?'))
        g['h'] = g['h'] or conf == 'h'
    tanggal = sorted(set(k[0] for k in kel))
    idx_tgl = dict((t, i) for i, t in enumerate(tanggal))
    nama_kab = sorted(ft['properties']['nama'] for ft in batas['features'])
    idx_kab = dict((n, i) for i, n in enumerate(nama_kab))
    baris, n_gambut, n_gambut_kaltim = [], 0, 0
    for k in sorted(kel):
        g = kel[k]
        x, y = g['x'] / g['n'], g['y'] / g['n']
        kab = cari_kab(x, y, batas)
        lahan = lahan_titik(x, y, gambut)
        n_gambut += lahan
        n_gambut_kaltim += lahan if kab else 0
        baris.append([idx_tgl[k[0]], round(x, 4), round(y, 4), round(g['frp'] / g['n'], 1), g['n'],
                      ''.join(sorted(g['sat'])), 'h' if g['h'] else 'n', lahan, idx_kab[kab] if kab else -1])
    keluar = os.path.join(D_HOTSPOT, 'titik_api_webgis.json')
    tulis_json(keluar, {
        'keterangan': 'Titik api harian untuk WebGIS dari %s. Deteksi pada tanggal sama dalam sel %.2f derajat '
                      'digabung; frp_mw = rata-rata FRP deteksi. lahan: 1 gambut, 0 mineral (04. GAMBUT). '
                      'kab: indeks ke daftar kabkota, -1 = di luar Kaltim. satelit: J NOAA-20, K NOAA-21, S S-NPP.'
                      % (os.path.basename(p), SEL_GABUNG),
        'kolom': ['tgl', 'lon', 'lat', 'frp_mw', 'n_deteksi', 'satelit', 'conf', 'lahan', 'kab'],
        'tanggal': tanggal, 'kabkota': nama_kab, 'data': baris})
    print('  hotspot: %d deteksi -> %d titik api harian (rata %.0f/hari) -> %s'
          % (sum(g['n'] for g in kel.values()), len(baris), len(baris) / max(len(tanggal), 1), rel(keluar)))
    print('    dibuang: %s' % dibuang)
    print('    lahan: %d gambut (%.1f%%; %d di Kaltim), %d mineral'
          % (n_gambut, 100.0 * n_gambut / max(len(baris), 1), n_gambut_kaltim, len(baris) - n_gambut))
    return len(baris)


# ---------------------------------------------------------------- 05. ANGIN
def siapkan_angin(batas):
    """Jika ERA5 mentah (grid) ada di Data_GitHub, buat ulang 05. ARAH ANGIN/angin_harian.csv; jika tidak, pakai yang ada."""
    keluar = os.path.join(D_ANGIN, 'angin_harian.csv')
    p = glob.glob(os.path.join(SUMBER_MENTAH, '**', 'angin_harian_era5.csv'), recursive=True) \
        if os.path.isdir(SUMBER_MENTAH) else []
    if not p:
        print('  angin: memakai %s apa adanya' % rel(keluar) if os.path.exists(keluar)
              else '  [!] %s tidak ditemukan' % rel(keluar))
        return None
    f = open(p[0], encoding='utf-8-sig')
    try:
        baris = list(csv.DictReader(f))
    finally:
        f.close()
    di_kaltim, per_tgl = {}, {}
    for r in baris:
        k = (float(r['lon']), float(r['lat']))
        if k not in di_kaltim:
            di_kaltim[k] = cari_kab(k[0], k[1], batas) is not None
        if di_kaltim[k]:
            per_tgl.setdefault(r['tanggal'][:10], []).append(r)
    if not os.path.isdir(D_ANGIN):
        os.makedirs(D_ANGIN)
    f = open(keluar, 'w', newline='', encoding='utf-8')
    try:
        w = csv.writer(f)
        w.writerow(['tanggal', 'arah_deg', 'kecepatan_ms', 'pbl_m', 'hujan_mm', 'u_ms', 'v_ms', 'n_titik'])
        for tgl in sorted(per_tgl):
            rs = per_tgl[tgl]
            u = sum(float(r['u_ms']) for r in rs) / len(rs)
            v = sum(float(r['v_ms']) for r in rs) / len(rs)
            arah = (270 - math.degrees(math.atan2(v, u))) % 360
            kec = sum(float(r['kecepatan_ms']) for r in rs) / len(rs)
            w.writerow([tgl, int(round(arah)), round(kec, 2), 900, 0, round(u, 2), round(v, 2), len(rs)])
    finally:
        f.close()
    print('  angin: %d hari dari ERA5 mentah -> %s' % (len(per_tgl), rel(keluar)))
    return sorted(per_tgl)


# ---------------------------------------------------------------- 02. DISPERSI SEDERHANA
def siapkan_dispersi():
    berkas = sorted(glob.glob(os.path.join(D_DISPERSI, 'sebaran_*.geojson')))
    if not berkas:
        print('  [lewati] %s/sebaran_*.geojson tidak ditemukan' % rel(D_DISPERSI))
        return None
    indeks, catatan = [], []
    for p in berkas:
        nama = os.path.basename(p)
        m = re.search(r'(\d{8})', nama)
        tgl = date(int(m.group(1)[:4]), int(m.group(1)[4:6]), int(m.group(1)[6:])) if m else None
        if tgl is None or not (MULAI <= tgl <= SELESAI):
            catatan.append('%s: di luar periode kajian, tidak dipakai' % nama)
            continue
        if os.path.getsize(p) == 0:
            catatan.append('%s: file kosong (0 byte), dilewati' % nama)
            continue
        try:
            gj = baca_json(p)
        except ValueError as e:
            catatan.append('%s: GeoJSON rusak (%s), dilewati' % (nama, e))
            continue
        fitur = [ft for ft in gj.get('features', []) if ft.get('geometry')]
        if not fitur:
            catatan.append('%s: tidak berisi poligon, dilewati' % nama)
            continue
        kat = sorted(set(int(ft['properties'].get('kelas', 0)) for ft in fitur))
        indeks.append({'tanggal': tgl.isoformat(), 'berkas': nama, 'format': 'kelas', 'poligon': len(fitur),
                       'kelas': kat, 'kategori': [NAMA_ISPU[k] for k in kat if 0 <= k < 5]})
    ada = set(i['tanggal'] for i in indeks)
    d = MULAI
    while d <= SELESAI:
        if d.isoformat() not in ada:
            catatan.append('%s: tidak ada file -> memakai model Gaussian' % d.isoformat())
        d = date.fromordinal(d.toordinal() + 1)
    tulis_json(os.path.join(D_DISPERSI, 'indeks.json'), {
        'keterangan': 'Sebaran ISPU PM2.5 per tanggal dari model dispersi sederhana tim. '
                      'Kelas: 1 Sedang, 2 Tidak Sehat, 3 Sangat Tidak Sehat, 4 Berbahaya.',
        'nilai_wakil': dict(zip(NAMA_ISPU, NILAI_WAKIL)), 'tanggal': indeks, 'catatan': catatan})
    print('  dispersi sederhana: %d/32 tanggal' % len(indeks))
    for c in catatan:
        print('    - ' + c)
    return indeks


# ---------------------------------------------------------------- 01. HYSPLIT
BULAN = {'agus': 8, 'aug': 8, 'sep': 9}


def tanggal_dari_nama(nama):
    n = nama.lower().strip()
    if n.startswith('tanggal'):                       # "tanggal5" = 15 Agustus
        return date(2026, 8, 10 + int(re.sub(r'\D', '', n) or 5))
    m = re.match(r'(\d{1,2})\s*([a-z]+)', n)          # "16agus", "1septt", "13Septem"
    if not m:
        m2 = re.match(r'([a-z]+?)\s*(\d{1,2})$', n)    # "september8", "september14"
        if not m2:
            return None
        hari, teks = int(m2.group(2)), m2.group(1)
    else:
        hari, teks = int(m.group(1)), m.group(2)
    for k, b in BULAN.items():
        if teks.startswith(k):
            return date(2026, b, hari)
    return None


def level_ke_kategori(conc):
    ambang = 10 ** conc                  # CONC = log10 konsentrasi ambang kontur (ug/m3)
    for i, b in enumerate(BATAS_ISPU):
        if abs(ambang - b) / b < 0.02:   # batas ISPU = "di atas batas ini" -> kategori berikutnya
            return i + 1, ambang
    return kategori(ambang), ambang


def baca_kontur(dasar):
    nama = os.path.basename(dasar)
    rows, recs = baca_dbf(dasar + '.dbf'), baca_shp_poligon(dasar + '.shp')
    fitur, levels, tgl_attr = [], set(), set()
    for row, cincin in zip(rows, recs):
        if not cincin:
            continue
        conc = float(row.get('CONC', 'nan'))
        kat, ambang = level_ke_kategori(conc)
        levels.add(conc)
        tgl_attr.add(row.get('DATE', ''))
        fitur.append({'type': 'Feature', 'geometry': cincin_ke_geometri(cincin),
                      'properties': {'conc_log10': conc, 'ambang_ugm3': round(ambang, 1), 'kategori': kat,
                                     'kategori_nama': NAMA_ISPU[kat], 'nilai_wakil': NILAI_WAKIL[kat],
                                     'date_hysplit': row.get('DATE', ''), 'time_hysplit': row.get('TIME', '')}})
    standar = bool(levels) and all(any(abs(10 ** c - b) / b < 0.02 for b in BATAS_ISPU) for c in levels)
    xs = [c[0] for ft in fitur for pol in ft['geometry']['coordinates'] for c in pol[0]]
    ys = [c[1] for ft in fitur for pol in ft['geometry']['coordinates'] for c in pol[0]]
    di_domain = bool(xs) and not (max(xs) < BARAT or min(xs) > TIMUR or max(ys) < SELATAN or min(ys) > UTARA)
    return {'nama': nama, 'fitur': fitur, 'levels': levels, 'tgl_attr': tgl_attr, 'standar': standar,
            'di_domain': di_domain, 'bbox': (min(xs), max(xs), min(ys), max(ys)) if xs else None,
            'mtime': os.path.getmtime(dasar + '.shp')}


def siapkan_hysplit():
    if not os.path.isdir(D_HYSPLIT):
        print('  [lewati] %s tidak ditemukan' % rel(D_HYSPLIT))
        return None
    keluar_dir = os.path.join(D_HYSPLIT, 'webgis')
    catatan, calon = [], {}
    for p in sorted(glob.glob(os.path.join(D_HYSPLIT, '**', '*.shx'), recursive=True)):
        if 'webgis' not in p and not os.path.exists(os.path.splitext(p)[0] + '.shp'):
            catatan.append('%s: tidak lengkap (hanya .shx), dilewati' % os.path.basename(os.path.splitext(p)[0]))
    for p in sorted(glob.glob(os.path.join(D_HYSPLIT, '**', '*.shp'), recursive=True)):
        dasar = os.path.splitext(p)[0]
        nama = os.path.basename(dasar)
        if not (os.path.exists(dasar + '.dbf') and os.path.exists(dasar + '.shx')):
            catatan.append('%s: tidak lengkap (tanpa .dbf/.shx), dilewati' % nama)
            continue
        tgl = tanggal_dari_nama(nama)
        if tgl is None or not (MULAI <= tgl <= SELESAI):
            catatan.append('%s: tanggal tidak terbaca dari nama file, dilewati' % nama)
            continue
        k = baca_kontur(dasar)
        if not k['di_domain']:
            b = k['bbox']
            catatan.append('%s: kontur di luar Kalimantan (bujur %.1f–%.1f); kemungkinan lokasi sumber salah input, dilewati'
                           % (nama, b[0], b[1]) if b else '%s: tanpa poligon, dilewati' % nama)
            continue
        calon.setdefault(tgl, []).append(k)
    if not calon:
        # Shapefile mentah sudah tidak ada: GeoJSON di 01. HYSPLIT/webgis dipakai apa adanya (jangan dihapus)
        ada = sorted(glob.glob(os.path.join(keluar_dir, 'hysplit_*.geojson')))
        print('  HYSPLIT: tidak ada shapefile mentah; memakai %d GeoJSON yang sudah ada di %s/'
              % (len(ada), rel(keluar_dir)))
        return None
    if os.path.isdir(keluar_dir):
        for lama in glob.glob(os.path.join(keluar_dir, 'hysplit_*.geojson')):
            os.remove(lama)
    indeks = []
    for tgl in sorted(calon):
        # Bila ada lebih dari satu file untuk satu tanggal: pilih yang levelnya batas ISPU, lalu yang terbaru
        pilih = sorted(calon[tgl], key=lambda k: (k['standar'], k['mtime']), reverse=True)
        k = pilih[0]
        for lain in pilih[1:]:
            catatan.append('%s & %s: dua file untuk %s, dipakai %s (%s)'
                           % (k['nama'], lain['nama'], tgl.isoformat(), k['nama'],
                              'level batas ISPU' if k['standar'] and not lain['standar'] else 'lebih baru'))
        kode = tgl.strftime('%Y%m%d')
        tulis_json(os.path.join(keluar_dir, 'hysplit_%s.geojson' % kode),
                   {'type': 'FeatureCollection', 'tanggal': tgl.isoformat(), 'berkas_asal': k['nama'],
                    'features': k['fitur']})
        indeks.append({'tanggal': tgl.isoformat(), 'berkas': 'hysplit_%s.geojson' % kode, 'asal': k['nama'],
                       'poligon': len(k['fitur']), 'level_conc': sorted(k['levels']),
                       'level_standar_ispu': k['standar'], 'date_atribut': sorted(k['tgl_attr'])})
        if not k['standar']:
            catatan.append('%s: level kontur bukan batas ISPU (%s), kategori diperkirakan dari 10^CONC'
                           % (k['nama'], ', '.join('%.3f' % c for c in sorted(k['levels']))))
        besok = date.fromordinal(tgl.toordinal() + 1).strftime('%Y%m%d')
        if k['tgl_attr'] and k['tgl_attr'] != {besok}:
            catatan.append('%s: DATE di atribut = %s, tidak mengikuti pola nama file + 1 hari (%s); perlu dicek'
                           % (k['nama'], ','.join(sorted(k['tgl_attr'])), besok))
    ada = set(i['tanggal'] for i in indeks)
    kosong = []
    d = MULAI
    while d <= SELESAI:
        if d.isoformat() not in ada:
            kosong.append(d.isoformat())
        d = date.fromordinal(d.toordinal() + 1)
    if kosong:
        catatan.append('tanggal tanpa HYSPLIT (memakai model Gaussian): ' + ', '.join(t[5:] for t in kosong))
    tulis_json(os.path.join(keluar_dir, 'indeks.json'), {
        'keterangan': 'Kontur PM2.5 HYSPLIT per tanggal (tanggal dari nama file tim). '
                      'nilai_wakil = nilai ug/m3 perwakilan kategori ISPU.',
        'nilai_wakil': dict(zip(NAMA_ISPU, NILAI_WAKIL)), 'tanggal': indeks, 'catatan': catatan})
    print('  HYSPLIT: %d/32 tanggal -> %s/' % (len(indeks), rel(keluar_dir)))
    for c in catatan:
        print('    - ' + c)
    return indeks


def main():
    if not os.path.exists(F_BATAS):
        sys.exit('Batas kab/kota tidak ditemukan: %s' % F_BATAS)
    batas = muat_batas()
    print('04) Sebaran gambut')
    gambut = siapkan_gambut()
    print('03) Hotspot')
    siapkan_titik_api(batas, gambut)
    print('05) Angin harian')
    siapkan_angin(batas)
    print('02) ISPU dispersi sederhana')
    siapkan_dispersi()
    print('01) HYSPLIT')
    siapkan_hysplit()
    print('Selesai.')


if __name__ == '__main__':
    main()
