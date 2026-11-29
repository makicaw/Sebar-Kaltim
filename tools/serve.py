"""Server lokal untuk uji WebGIS (http://localhost:8000).

Jalankan dari folder mana pun:  python WebGIS/tools/serve.py
Browser tidak bisa memuat file GeoJSON/CSV jika index.html dibuka langsung (file://),
jadi selama pengembangan pakai server ini. Versi online memakai GitHub Pages.
"""
import http.server
import os
import socketserver

PORT = 8000
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

Handler = http.server.SimpleHTTPRequestHandler
Handler.extensions_map.update({".geojson": "application/geo+json", ".js": "application/javascript"})

socketserver.TCPServer.allow_reuse_address = True
httpd = socketserver.TCPServer(("", PORT), Handler)  # tanpa "with" agar jalan di Python 3.5
print("WebGIS berjalan di http://localhost:%d  (Ctrl+C untuk berhenti)" % PORT)
try:
    httpd.serve_forever()
finally:
    httpd.server_close()
