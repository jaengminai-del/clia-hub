"""probe_img.py <images.txt> — 같은 이미지 주소가 요청 머리에 따라 다른 바이트를 주는지 (Akamai 이미지 변환). 한 줄 JSON 씩"""
import hashlib, io, json, sys
from curl_cffi import requests as cr
from PIL import Image
urls = [u.strip() for u in open(sys.argv[1]) if u.strip()][:8]
mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
lin = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36"
AV = "image/avif,image/webp,image/apng,image/*,*/*;q=0.8"
V = {"cffi-default": {}, "accept-avif": {"Accept": AV}, "accept-jpeg": {"Accept": "image/jpeg,image/*;q=0.8"},
     "mac-ua": {"User-Agent": mac}, "linux-ua": {"User-Agent": lin}, "mac-ua+avif": {"User-Agent": mac, "Accept": AV},
     "dpr2": {"Sec-CH-DPR": "2", "DPR": "2"}, "safari-ua": {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15"}}
s = cr.Session(impersonate="chrome")
for u in urls:
    row = {"url": u[-70:]}
    for k, h in V.items():
        try:
            r = s.get(u, headers={"Referer": "https://www.lg.com/", **h}, timeout=30)
            b = r.content
            try:
                im = Image.open(io.BytesIO(b)); d = f"{im.format} {im.size[0]}x{im.size[1]}"
            except Exception:
                d = None
            row[k] = {"st": r.status_code, "n": len(b), "h": hashlib.sha256(b).hexdigest()[:10], "img": d, "ct": r.headers.get("content-type"), "vary": r.headers.get("vary")}
        except Exception as e:
            row[k] = {"err": str(e)[:80]}
    print("BENCHPROBE " + json.dumps(row), flush=True)
