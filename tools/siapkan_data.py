# -*- coding: utf-8 -*-
"""
Menyiapkan data asli tim (folder Data_GitHub) menjadi file yang dibaca WebGIS (folder data).

  1. Titik api FIRMS VIIRS (JSON)        -> data/titik_api.geojson
  2. Angin harian ERA5 (CSV grid 0,25°)  -> data/angin_harian.csv
  3. Kontur PM2.5 HYSPLIT (shapefile)    -> data/hysplit/hysplit_YYYYMMDD.geojson + data/hysplit/indeks.json

Pemakaian (dari folder PJBL):
    python WebGIS/tools/siapkan_data.py
Jalankan ulang setiap kali data tim di Data_GitHub diperbarui. Tidak butuh pustaka tambahan.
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
SUMBER = os.path.join(ROOT, 'Data_GitHub')
TUJUAN = os.path.join(ROOT, 'data')

MULAI, SELESAI = date(2026, 8, 15), date(2026, 9, 15)
# Domain grid WebGIS (sama dengan CONFIG.grid): Kaltim + buffer sumber lintas provinsi
BARAT, SELATAN, TIMUR, UTARA = 113.8, -2.9, 119.4, 2.8

# Nilai wakil (ug/m3) tiap kategori ISPU, dipakai bila kontur hanya memberi kategori
LATAR_XO = 11.4
BATAS_ISPU = [15.5, 55.4, 150.4, 250.4]                 # batas atas Baik..Sangat Tidak Sehat
NILAI_WAKIL = [LATAR_XO, 35.5, 103.0, 200.0, 300.0]   # Baik, Sedang, Tidak Sehat, STS, Berbahaya
NAMA_ISPU = ['Baik', 'Sedang', 'Tidak Sehat', 'Sangat Tidak Sehat', 'Berbahaya']


def kategori(pm25):
    for i, b in enumerate(BATAS_ISPU):
        if pm25 <= b:
            return i
    return 4


def tulis_json(path, obj):
    d = os.path.dirname(path)
    if not os.path.isdir(d):
        os.makedirs(d)
    f = open(path, 'w', encoding='utf-8')
    try:
        json.dump(obj, f, ensure_ascii=False, separators=(',', ':'))
    finally:
        f.close()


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
    f = open(os.path.join(TUJUAN, 'batas_kabkota.geojson'), encoding='utf-8')
    try:
        b = json.load(f)
    finally:
        f.close()
    for ft in b['features']:
        ft['_bbox'] = bbox(ft['geometry'])
    return b


def cari_kab(x, y, batas):
    for ft in batas['features']:
        b = ft['_bbox']
        if b[0] <= x <= b[2] and b[1] <= y <= b[3] and titik_dalam_geometri(x, y, ft['geometry']):
            return ft['properties']['nama']
    return None


# ---------------------------------------------------------------- 0. GAMBUT
def siapkan_gambut():
    """
    Peta sebaran gambut (shapefile poligon di data/gambut/) -> data/gambut.geojson untuk layer WebGIS.
    Mengembalikan daftar (bbox, geometri) untuk klasifikasi titik api.
    """
    p = os.path.join(TUJUAN, 'gambut', 'gambut.shp')
    if not os.path.exists(p):
        print('  [lewati] data/gambut/gambut.shp tidak ditemukan -> semua titik api dianggap mineral')
        return []
    recs = baca_shp_poligon(p)
    rows = baca_dbf(os.path.splitext(p)[0] + '.dbf') if os.path.exists(os.path.splitext(p)[0] + '.dbf') else [{}] * len(recs)
    fitur, items = [], []
    for row, cincin in zip(rows, recs):
        if not cincin:
            continue
        if str(row.get('peat', '1')).strip() not in ('1', '1.0', 'True', 'true', ''):
            continue                      # hanya poligon yang ditandai gambut
        g = cincin_ke_geometri(cincin)
        items.append((bbox(g), g))
        fitur.append({'type': 'Feature', 'geometry': g, 'properties': {'lahan': 'gambut'}})
    tulis_json(os.path.join(TUJUAN, 'gambut.geojson'), {
        'type': 'FeatureCollection', 'sumber': 'Peta sebaran gambut (data/gambut/gambut.shp dari tim)',
        'features': fitur})
    print('  gambut: %d poligon -> data/gambut.geojson' % len(fitur))
    return items


def lahan_titik(x, y, gambut):
    for b, g in gambut:
        if b[0] <= x <= b[2] and b[1] <= y <= b[3] and titik_dalam_geometri(x, y, g):
            return 'gambut'
    return 'mineral'


# ---------------------------------------------------------------- 1. FIRMS
def siapkan_titik_api(batas, gambut=None):
    berkas = sorted(glob.glob(os.path.join(SUMBER, 'HOTSPOT', '**', '*.json'), recursive=True))
    if not berkas:
        print('  [lewati] JSON FIRMS tidak ditemukan di Data_GitHub/HOTSPOT')
        return None
    fitur, dibuang, unik = [], {'luar_domain': 0, 'luar_periode': 0, 'conf_rendah': 0, 'ganda': 0}, set()
    for p in berkas:
        f = open(p, encoding='utf-8')
        try:
            data = json.load(f)
        finally:
            f.close()
        if isinstance(data, dict):
            data = data.get('features', data)
        for r in data:
            r = r.get('properties', r)
            lon, lat = float(r['longitude']), float(r['latitude'])
            tgl = str(r['acq_date'])[:10]
            if not (BARAT <= lon <= TIMUR and SELATAN <= lat <= UTARA):
                dibuang['luar_domain'] += 1
                continue
            if not (MULAI.isoformat() <= tgl <= SELESAI.isoformat()):
                dibuang['luar_periode'] += 1
                continue
            conf = str(r.get('confidence', 'n')).lower()[:1]
            if conf == 'l':
                dibuang['conf_rendah'] += 1
                continue
            kunci = (tgl, str(r.get('acq_time')), round(lon, 5), round(lat, 5))
            if kunci in unik:            # arsip & NRT bisa tumpang tindih
                dibuang['ganda'] += 1
                continue
            unik.add(kunci)
            fitur.append({'type': 'Feature',
                          'geometry': {'type': 'Point', 'coordinates': [round(lon, 4), round(lat, 4)]},
                          'properties': {'tanggal': tgl, 'jam_utc': str(r.get('acq_time', '')).zfill(4),
                                         'frp_mw': round(float(r.get('frp', 0)), 1),
                                         'confidence': {'n': 'nominal', 'h': 'tinggi'}.get(conf, conf),
                                         'lahan': lahan_titik(lon, lat, gambut or []),
                                         'kabkota': cari_kab(lon, lat, batas)}})
    fitur.sort(key=lambda ft: (ft['properties']['tanggal'], ft['properties']['jam_utc']))
    tulis_json(os.path.join(TUJUAN, 'titik_api.geojson'), {
        'type': 'FeatureCollection',
        'sumber': 'NASA FIRMS VIIRS NOAA-20 (arsip + NRT), confidence nominal & tinggi',
        'catatan': ('atribut lahan dari tumpang susun dengan data/gambut/gambut.shp' if gambut
                    else 'atribut lahan belum diklasifikasi (peta gambut belum ada) -> sementara mineral'),
        'features': fitur})
    per_hari = {}
    for ft in fitur:
        per_hari[ft['properties']['tanggal']] = per_hari.get(ft['properties']['tanggal'], 0) + 1
    n_gambut = sum(1 for ft in fitur if ft['properties']['lahan'] == 'gambut')
    n_gambut_kaltim = sum(1 for ft in fitur if ft['properties']['lahan'] == 'gambut' and ft['properties']['kabkota'])
    print('  titik api: %d titik, %d hari (dibuang: %s)' % (len(fitur), len(per_hari), dibuang))
    print('  lahan: %d gambut (%.1f%%; %d di Kaltim), %d mineral'
          % (n_gambut, 100.0 * n_gambut / max(len(fitur), 1), n_gambut_kaltim, len(fitur) - n_gambut))
    return per_hari


# ---------------------------------------------------------------- 2. ERA5
def siapkan_angin(batas):
    p = glob.glob(os.path.join(SUMBER, '**', 'angin_harian_era5.csv'), recursive=True)
    if not p:
        print('  [lewati] angin_harian_era5.csv tidak ditemukan')
        return None
    f = open(p[0], encoding='utf-8-sig')
    try:
        baris = list(csv.DictReader(f))
    finally:
        f.close()
    # Titik grid ERA5 yang jatuh di daratan Kaltim (dihitung sekali)
    di_kaltim = {}
    per_tgl = {}
    for r in baris:
        lon, lat = float(r['lon']), float(r['lat'])
        k = (lon, lat)
        if k not in di_kaltim:
            di_kaltim[k] = cari_kab(lon, lat, batas) is not None
        if not di_kaltim[k]:
            continue
        per_tgl.setdefault(r['tanggal'][:10], []).append(r)
    keluar = os.path.join(TUJUAN, 'angin_harian.csv')
    f = open(keluar, 'w', newline='', encoding='utf-8')
    try:
        w = csv.writer(f)
        w.writerow(['tanggal', 'arah_deg', 'kecepatan_ms', 'pbl_m', 'hujan_mm', 'u_ms', 'v_ms', 'n_titik'])
        for tgl in sorted(per_tgl):
            rs = per_tgl[tgl]
            u = sum(float(r['u_ms']) for r in rs) / len(rs)
            v = sum(float(r['v_ms']) for r in rs) / len(rs)
            # Arah: dari rata-rata vektor (arah dominan). Kecepatan: rata-rata skalar, karena
            # rata-rata vektor mengecil bila arah angin di dalam domain berbeda-beda (bukan berarti tenang).
            arah = (270 - math.degrees(math.atan2(v, u))) % 360
            kec = sum(float(r['kecepatan_ms']) for r in rs) / len(rs)
            w.writerow([tgl, int(round(arah)), round(kec, 2), 900, 0, round(u, 2), round(v, 2), len(rs)])
    finally:
        f.close()
    print('  angin: %d hari, %d titik grid ERA5 di daratan Kaltim (PBL 900 m & hujan 0 mm = nilai bawaan)'
          % (len(per_tgl), sum(1 for x in di_kaltim.values() if x)))
    return sorted(per_tgl)


# ---------------------------------------------------------------- 3. HYSPLIT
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
        (luar if luas_bertanda(r) > 0 else lubang).append(r)   # >0 = searah jarum jam (konvensi di atas)
    if not luar:                     # orientasi tak lazim: anggap semua cincin luar
        luar, lubang = lubang, []
    pol = [[r] for r in luar]
    for h in lubang:
        x, y = h[0]
        for p in pol:
            if titik_dalam_cincin(x, y, p[0]):
                p.append(h)
                break
    # GeoJSON (RFC 7946): luar berlawanan jarum jam, lubang searah
    out = []
    for p in pol:
        out.append([p[0][::-1]] + [h[::-1] for h in p[1:]])
    return {'type': 'MultiPolygon', 'coordinates': out}


BULAN = {'agus': 8, 'aug': 8, 'sep': 9}


def tanggal_dari_nama(nama):
    n = nama.lower()
    if n.startswith('tanggal'):          # "tanggal5" = 15 Agustus (awal periode)
        return date(2026, 8, 10 + int(re.sub(r'\D', '', n) or 5))
    m = re.match(r'(\d{1,2})\s*([a-z]+)', n)
    if not m:
        return None
    for k, b in BULAN.items():
        if m.group(2).startswith(k):
            return date(2026, b, int(m.group(1)))
    return None


def level_ke_kategori(conc):
    ambang = 10 ** conc                  # CONC = log10 konsentrasi ambang kontur (ug/m3)
    # Batas ISPU sendiri (15,5; 55,4; ...) berarti "di atas batas ini" -> kategori berikutnya
    for i, b in enumerate(BATAS_ISPU):
        if abs(ambang - b) / b < 0.02:
            return i + 1, ambang
    return kategori(ambang), ambang


def siapkan_ispu():
    """
    ISPU dari model dispersi sederhana tim (data/ISPU/sebaran_YYYYMMDD.geojson): satu poligon per kategori
    ISPU dengan atribut kategori, kelas (1=Sedang .. 4=Berbahaya), pm25_min, pm25_max, date.
    File sudah siap pakai; skrip ini hanya membuat indeks tanggal.
    """
    keluar_dir = os.path.join(TUJUAN, 'ISPU')
    berkas = sorted(glob.glob(os.path.join(keluar_dir, 'sebaran_*.geojson')))
    if not berkas:
        print('  [lewati] data/ISPU/sebaran_*.geojson tidak ditemukan')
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
        f = open(p, encoding='utf-8')
        try:
            gj = json.load(f)
        except ValueError as e:
            catatan.append('%s: GeoJSON rusak (%s), dilewati' % (nama, e))
            continue
        finally:
            f.close()
        fitur = [ft for ft in gj.get('features', []) if ft.get('geometry')]
        if not fitur:
            catatan.append('%s: tidak berisi poligon, dilewati' % nama)
            continue
        kat = sorted(set(int(ft['properties'].get('kelas', 0)) for ft in fitur))
        indeks.append({'tanggal': tgl.isoformat(), 'berkas': nama, 'format': 'kelas',
                       'poligon': len(fitur), 'kelas': kat,
                       'kategori': [NAMA_ISPU[k] for k in kat if 0 <= k < 5]})
    ada = set(i['tanggal'] for i in indeks)
    d = MULAI
    while d <= SELESAI:
        if d.isoformat() not in ada:
            catatan.append('%s: tidak ada file ISPU -> memakai model Gaussian' % d.isoformat())
        d = date.fromordinal(d.toordinal() + 1)
    tulis_json(os.path.join(keluar_dir, 'indeks.json'), {
        'keterangan': 'Sebaran ISPU PM2.5 per tanggal dari model dispersi sederhana tim '
                      '(file sebaran_YYYYMMDD.geojson). Kelas: 1 Sedang, 2 Tidak Sehat, 3 Sangat Tidak Sehat, '
                      '4 Berbahaya. nilai_wakil = nilai ug/m3 perwakilan kategori ISPU.',
        'nilai_wakil': dict(zip(NAMA_ISPU, NILAI_WAKIL)),
        'tanggal': indeks, 'catatan': catatan})
    print('  ISPU dispersi tim: %d tanggal' % len(indeks))
    for c in catatan:
        print('    - ' + c)
    return indeks


def siapkan_hysplit():
    """Kontur HYSPLIT asli (shapefile di Data_GitHub) -> data/hysplit/hysplit_YYYYMMDD.geojson + indeks."""
    akar = os.path.join(SUMBER, 'HYSPLIT')
    if not os.path.isdir(akar):
        akar = SUMBER
    shp = sorted(glob.glob(os.path.join(akar, '**', '*.shp'), recursive=True))
    indeks, catatan = [], []
    # Shapefile yang hanya tersisa .shx/.dbf tanpa .shp
    for p in sorted(glob.glob(os.path.join(akar, '**', '*.shx'), recursive=True)):
        if not os.path.exists(os.path.splitext(p)[0] + '.shp'):
            catatan.append('%s: tidak lengkap (hanya .shx, tanpa .shp/.dbf), dilewati' % os.path.basename(os.path.splitext(p)[0]))
    keluar_dir = os.path.join(TUJUAN, 'hysplit')
    if os.path.isdir(keluar_dir):
        for lama in glob.glob(os.path.join(keluar_dir, 'hysplit_*.geojson')):   # hanya hasil skrip ini
            os.remove(lama)
    for p in shp:
        dasar = os.path.splitext(p)[0]
        nama = os.path.basename(dasar)
        if not (os.path.exists(dasar + '.dbf') and os.path.exists(dasar + '.shx')):
            catatan.append('%s: tidak lengkap (tanpa .dbf/.shx), dilewati' % nama)
            continue
        tgl = tanggal_dari_nama(nama)
        if tgl is None or not (MULAI <= tgl <= SELESAI):
            catatan.append('%s: tanggal tidak terbaca dari nama file, dilewati' % nama)
            continue
        rows = baca_dbf(dasar + '.dbf')
        recs = baca_shp_poligon(p)
        fitur, levels, tgl_attr = [], set(), set()
        for row, cincin in zip(rows, recs):
            if not cincin:
                continue
            conc = float(row.get('CONC', 'nan'))
            kat, ambang = level_ke_kategori(conc)
            levels.add(conc)
            tgl_attr.add(row.get('DATE', ''))
            fitur.append({'type': 'Feature', 'geometry': cincin_ke_geometri(cincin),
                          'properties': {'conc_log10': conc, 'ambang_ugm3': round(ambang, 1),
                                         'kategori': kat, 'kategori_nama': NAMA_ISPU[kat],
                                         'nilai_wakil': NILAI_WAKIL[kat],
                                         'date_hysplit': row.get('DATE', ''), 'time_hysplit': row.get('TIME', '')}})
        kode = tgl.strftime('%Y%m%d')
        # Kontur harus berada di sekitar domain Kalimantan; jika tidak, kemungkinan lokasi sumber salah input
        if fitur:
            xs = [c[0] for ft in fitur for pol in ft['geometry']['coordinates'] for c in pol[0]]
            ys = [c[1] for ft in fitur for pol in ft['geometry']['coordinates'] for c in pol[0]]
            if max(xs) < BARAT or min(xs) > TIMUR or max(ys) < SELATAN or min(ys) > UTARA:
                catatan.append('%s: koordinat kontur di luar Kalimantan (bujur %.1f–%.1f, lintang %.1f–%.1f); '
                               'kemungkinan lokasi sumber salah input saat menjalankan HYSPLIT, dilewati'
                               % (nama, min(xs), max(xs), min(ys), max(ys)))
                continue
        if any(i['tanggal'] == tgl.isoformat() for i in indeks):
            catatan.append('%s: tanggal %s sudah ada dari file lain, dilewati' % (nama, tgl.isoformat()))
            continue
        tulis_json(os.path.join(keluar_dir, 'hysplit_%s.geojson' % kode),
                   {'type': 'FeatureCollection', 'tanggal': tgl.isoformat(), 'berkas_asal': nama, 'features': fitur})
        standar = all(abs(10 ** c - b) / b < 0.02 for c in levels for b in [min(BATAS_ISPU, key=lambda x: abs(x - 10 ** c))])
        indeks.append({'tanggal': tgl.isoformat(), 'berkas': 'hysplit_%s.geojson' % kode, 'asal': nama,
                       'poligon': len(fitur), 'level_conc': sorted(levels), 'level_standar_ispu': standar,
                       'date_atribut': sorted(tgl_attr)})
        if not standar:
            catatan.append('%s: level kontur bukan batas ISPU (%s), kategori diperkirakan dari 10^CONC'
                           % (nama, ', '.join('%.3f' % c for c in sorted(levels))))
        # Pola normal: DATE di atribut = hari berikutnya (akhir rata-rata 24 jam). Tandai yang menyimpang.
        besok = date.fromordinal(tgl.toordinal() + 1).strftime('%Y%m%d')
        if tgl_attr and tgl_attr != {besok}:
            catatan.append('%s: DATE di atribut = %s, tidak mengikuti pola nama file + 1 hari (%s); perlu dicek'
                           % (nama, ','.join(sorted(tgl_attr)), besok))
    indeks.sort(key=lambda i: i['tanggal'])
    tulis_json(os.path.join(keluar_dir, 'indeks.json'), {
        'keterangan': 'Kontur PM2.5 HYSPLIT per tanggal. Tanggal diambil dari nama file tim. '
                      'nilai_wakil = nilai ug/m3 perwakilan kategori ISPU (kontur hanya memberi kategori).',
        'nilai_wakil': dict(zip(NAMA_ISPU, NILAI_WAKIL)),
        'tanggal': indeks, 'catatan': catatan})
    print('  HYSPLIT: %d tanggal -> %s' % (len(indeks), ', '.join(i['tanggal'][5:] for i in indeks)))
    for c in catatan:
        print('    - ' + c)
    return indeks


def main():
    if not os.path.isdir(SUMBER):
        sys.exit('Folder Data_GitHub tidak ditemukan: %s' % SUMBER)
    batas = muat_batas()
    print('0) Sebaran gambut')
    gambut = siapkan_gambut()
    print('1) Titik api FIRMS')
    siapkan_titik_api(batas, gambut)
    print('2) Angin harian ERA5')
    siapkan_angin(batas)
    print('3) ISPU dari dispersi sederhana tim')
    siapkan_ispu()
    print('4) Kontur PM2.5 HYSPLIT')
    siapkan_hysplit()
    print('Selesai. Hasil di %s' % TUJUAN)


if __name__ == '__main__':
    main()
