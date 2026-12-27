from __future__ import annotations

import argparse
import ssl
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from functools import partial
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("root", type=Path)
args = parser.parse_args()
handler = partial(SimpleHTTPRequestHandler, directory=args.root)
server = ThreadingHTTPServer(("127.0.0.1", 45431), handler)
context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.load_cert_chain(args.root / "server.crt", args.root / "server.key")
server.socket = context.wrap_socket(server.socket, server_side=True)
server.serve_forever()
