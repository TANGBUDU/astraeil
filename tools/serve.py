"""Local server for the page in ../web.

Usage: python tools/serve.py [port]            (default 8765)

Any static file server works for the page itself (it only needs http://localhost or https, for the camera). This one adds
two things the tools use:

GET  /__work/<path>    read-only view of ../work, up to four levels deep, so a model you built can be opened without
                       copying it into web/:   http://127.0.0.1:8765/?mdir=/__work/mychar/model/
POST /__save/<name>    stores the body in ../work/capture/<name>. The page's offline frame export (window.__rig in the
                       console) writes its pictures here.

It listens on 127.0.0.1 only and refuses requests that were not addressed to this machine by a local name, or that come
from a page on another site.
"""
import os
import re
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(ROOT, "web")
WORK = os.path.join(ROOT, "work")
CAP = os.path.join(WORK, "capture")
NAME = r"[A-Za-z0-9_-][A-Za-z0-9_.-]{0,79}"
LOCAL = {"127.0.0.1", "localhost", "::1"}


def host_of(value):
    """The host of a Host header ("127.0.0.1:8765", "[::1]:8765") or of an Origin ("http://localhost:8765")."""
    value = (value or "").strip().lower()
    return (urlsplit(value if "//" in value else "//" + value).hostname or "")


class Handler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"   # keep-alive: the frame export posts hundreds of files in a row
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map,
                      ".js": "text/javascript", ".json": "application/json", ".png": "image/png",
                      ".wasm": "application/wasm", ".task": "application/octet-stream"}

    def __init__(self, *a, **k):
        super().__init__(*a, directory=WEB, **k)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def refused(self):
        """True (and a 403 sent) unless the request names this machine and, if a page sent it, that page is local too."""
        origin = self.headers.get("Origin")
        if host_of(self.headers.get("Host")) in LOCAL and (not origin or host_of(origin) in LOCAL):
            return False
        self.send_error(403)
        return True

    def do_GET(self):
        if self.refused():
            return
        if self.path.split("?", 1)[0] == "/demo/Astraeil.mp4":
            return self.serve_film()
        m = re.fullmatch(r"/__work/((?:%s/){0,3}%s)" % (NAME, NAME), self.path.split("?")[0])
        if not m:
            super().do_GET()
            return
        path = os.path.join(WORK, *m.group(1).split("/"))
        if not os.path.isfile(path):
            self.send_error(404)
            return
        with open(path, "rb") as f:
            body = f.read()
        self.send_response(200)
        self.send_header("Content-Type", self.guess_type(path))
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_HEAD(self):
        if not self.refused():
            super().do_HEAD()

    def serve_film(self):
        """Chrome and Safari request byte ranges when seeking in the demo."""
        try:
            film = open(os.path.join(WEB, "demo", "Astraeil.mp4"), "rb")
        except OSError:
            self.send_error(404)
            return
        with film:
            size = os.fstat(film.fileno()).st_size
            first, last = 0, size - 1
            match = re.fullmatch(r"bytes=(\d{0,16})-(\d{0,16})", self.headers.get("Range", ""))
            partial = match and any(match.groups())
            if partial:
                left, right = match.groups()
                first = int(left) if left else max(0, size - int(right))
                if left and right:
                    last = min(int(right), last)
                if first > last:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
            self.send_response(206 if partial else 200)
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Type", "video/mp4")
            self.send_header("Connection", "close")
            if partial:
                self.send_header("Content-Range", f"bytes {first}-{last}/{size}")
            remaining = last - first + 1
            self.send_header("Content-Length", str(remaining))
            self.end_headers()
            film.seek(first)
            try:
                while remaining:
                    block = film.read(min(remaining, 128 * 1024))
                    if not block:
                        break
                    self.wfile.write(block)
                    remaining -= len(block)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass  # The viewer sought again or closed the tab.

    def do_POST(self):
        if self.refused():
            return
        n = int(self.headers.get("Content-Length", "0"))
        if n > 64 * 1024 * 1024:
            self.send_error(413)
            return
        m = re.fullmatch(r"/__save/(%s)" % NAME, self.path)
        if not m:
            self.send_error(404)
            return
        os.makedirs(CAP, exist_ok=True)
        with open(os.path.join(CAP, m.group(1)), "wb") as f:
            f.write(self.rfile.read(n))
        self.send_response(204)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def log_message(self, fmt, *args):
        if "/__save/" not in str(args[0] if args else ""):
            super().log_message(fmt, *args)


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    print(f"Astraeil: http://127.0.0.1:{port}/", flush=True)
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
