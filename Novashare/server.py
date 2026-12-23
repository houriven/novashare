
from http.server import HTTPServer, SimpleHTTPRequestHandler
from urllib.parse import urlparse, parse_qs
from urllib.request import urlopen
import json
import re
import os

os.chdir(os.path.dirname(os.path.abspath(__file__)))

class Handler(SimpleHTTPRequestHandler):

    def do_GET(self):
        parsed = urlparse(self.path)

        if parsed.path == "/api/bilibili":
            bvid = parse_qs(parsed.query).get("bvid", [""])[0]

            if not re.fullmatch(r"BV[a-zA-Z0-9]{10}", bvid):
                self.send_json({"error": "Invalid BV ID"}, 400)
                return

            try:
                url = (
                    "https://api.bilibili.com/x/web-interface/view?bvid="
                    + bvid
                )

                with urlopen(url, timeout=15) as response:
                    result = json.load(response)

                if result.get("code") != 0:
                    raise ValueError("Bilibili request failed")

                data = result["data"]

                self.send_json({
                    "kind": "video",
                    "title": data["title"],
                    "author": data["owner"]["name"],
                    "desc": data["desc"],
                    "thumb": data["pic"].replace("http://", "https://", 1),
                    "duration": data["duration"],
                    "category": "游戏",
                    "tags": ["B站", "视频"],
                    "views": 0,
                    "src": "https://www.bilibili.com/video/" + bvid + "/",
                    "source": "Bilibili"
                })

            except Exception as e:
                self.send_json({"error": str(e)}, 502)

            return

        super().do_GET()

    def send_json(self, data, status=200):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

print("NOVASHARE: http://127.0.0.1:8080")
HTTPServer(("127.0.0.1", 8080), Handler).serve_forever()
