# Static server for the composer, plus PUT to save the finished video.
import http.server, os, sys
class H(http.server.SimpleHTTPRequestHandler):
    def do_PUT(self):
        n = int(self.headers['Content-Length']); data = self.rfile.read(n)
        name = os.path.basename(self.path)
        with open(name, 'wb') as f: f.write(data)
        self.send_response(200); self.end_headers(); self.wfile.write(b'ok')
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(('127.0.0.1', int(sys.argv[1])), H).serve_forever()
