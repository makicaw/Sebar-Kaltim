# -*- coding: utf-8 -*-
"""
Konversi data stasiun aqicn.org (indeks AQI US EPA) menjadi konsentrasi PM2.5 (ug/m3)
untuk WebGIS SEBAR-Kaltim.

File ekspor aqicn berkolom "date, pm25, pm10" dan berisi INDEKS AQI (median harian),
bukan ug/m3. Konversi memakai tabel breakpoint PM2.5 US EPA 2024 (interpolasi linear),
cara yang sama yang menghasilkan latar Xo 11,4 ug/m3 (rata-rata 1-14 Agt 2026).

Pemakaian (dari folder PJBL):
    python WebGIS/tools/konversi_stasiun.py "WebGIS/Data_GitHub/samarinda-air-quality.csv"
Hasil: WebGIS/data/stasiun_pm25.csv  (kolom tanggal,pm25,aqi)
"""
import csv
import os
import sys
from datetime import date

MULAI, SELESAI = date(2026, 8, 15), date(2026, 9, 15)

# (AQI rendah, AQI tinggi, konsentrasi rendah, konsentrasi tinggi), US EPA 2024
BREAKPOINT = [
    (0, 50, 0.0, 9.0),
    (51, 100, 9.1, 35.4),
    (101, 150, 35.5, 55.4),
    (151, 200, 55.5, 125.4),
    (201, 300, 125.5, 225.4),
    (301, 500, 225.5, 325.4),
]


def aqi_ke_konsentrasi(aqi):
    for i_lo, i_hi, c_lo, c_hi in BREAKPOINT:
        if i_lo <= aqi <= i_hi:
            return (c_hi - c_lo) / (i_hi - i_lo) * (aqi - i_lo) + c_lo
    raise ValueError('AQI di luar tabel: %s' % aqi)


def baca_aqicn(path):
    hasil = {}
    f = open(path, encoding='utf-8-sig')
    try:
        baris = csv.reader(f)
        kepala = [k.strip().lower() for k in next(baris)]
        i_tgl, i_pm = kepala.index('date'), kepala.index('pm25')
        for r in baris:
            if len(r) <= i_pm or not r[i_pm].strip():
                continue
            y, m, d = [int(x) for x in r[i_tgl].strip().split('/')]
            hasil[date(y, m, d)] = int(float(r[i_pm]))
    finally:
        f.close()
    return hasil


def main():
    sumber = sys.argv[1] if len(sys.argv) > 1 else os.path.join(
        os.path.dirname(__file__), '..', 'Data_GitHub', 'samarinda-air-quality.csv')
    keluaran = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data', 'stasiun_pm25.csv')

    aqi = baca_aqicn(sumber)
    tanggal = [d for d in sorted(aqi) if MULAI <= d <= SELESAI]
    hilang = (SELESAI - MULAI).days + 1 - len(tanggal)

    f = open(keluaran, 'w', newline='', encoding='utf-8')
    try:
        tulis = csv.writer(f)
        tulis.writerow(['tanggal', 'pm25', 'aqi'])
        for d in tanggal:
            tulis.writerow([d.isoformat(), '%.1f' % aqi_ke_konsentrasi(aqi[d]), aqi[d]])
    finally:
        f.close()

    print('Ditulis %d hari ke %s' % (len(tanggal), os.path.normpath(keluaran)))
    if hilang:
        print('PERINGATAN: %d hari dalam periode tidak ada datanya' % hilang)
    latar = [aqi_ke_konsentrasi(v) for d, v in aqi.items() if date(2026, 8, 1) <= d <= date(2026, 8, 14)]
    if latar:
        print('Cek latar 1-14 Agt: %.2f ug/m3 (Xo di config.js: 11,4)' % (sum(latar) / len(latar)))


if __name__ == '__main__':
    main()
