"""Ask Gemini for body keypoints of the master image (recognition is delegated,
the pixel work stays local).

Usage: python -I keypoints.py <master.png> <key file, or - for $GEMINI_API_KEY> <out.json> <debug.jpg>

The API key is read at run time (a file that holds only the key, or the GEMINI_API_KEY
environment variable) and is never written anywhere by this script.
"""
import os
import sys
import io
import json
import base64
import urllib.request
from PIL import Image, ImageDraw

MODEL = "gemini-3.6-flash"
NAMES = [
    "head_top", "chin", "nose_tip", "mouth_center",
    "neck_base", "left_shoulder", "right_shoulder",
    "left_breast_center", "right_breast_center",
    "waist_center", "hip_center",
    "left_elbow", "right_elbow", "left_wrist", "right_wrist",
]
PROMPT = (
    "This is a front-facing anime character illustration. Point to these body keypoints. "
    "'left' and 'right' mean the LEFT and RIGHT side OF THE IMAGE (viewer's left/right), not the character's. "
    "Keypoints: " + ", ".join(NAMES) + ". "
    "neck_base is the center of the neck where it meets the collar. "
    "left_breast_center/right_breast_center are the centers of the two breasts. "
    "waist_center is the center of the narrowest part of the waist (the belt). "
    "hip_center is the center of the pelvis, where the legs begin. "
    "Also give breast_radius: the radius of one breast, on the same 0-1000 scale as x. "
    "Answer with JSON only: {\"points\": [{\"label\": <name>, \"point\": [y, x]}...], \"breast_radius\": <number>} "
    "with y and x normalized to 0-1000 (y first)."
)


def main():
    master_p, key_p, out_p, dbg_p = sys.argv[1:5]
    key = os.environ.get("GEMINI_API_KEY", "") if key_p == "-" else open(key_p, encoding="utf-8").read().strip()
    if not key:
        raise SystemExit("no API key: set GEMINI_API_KEY and pass - as the key file")
    im = Image.open(master_p).convert("RGBA")
    W, H = im.size
    bg = Image.new("RGBA", im.size, (96, 96, 104, 255))
    bg.alpha_composite(im)
    small = bg.convert("RGB").resize((W // 2, H // 2), Image.LANCZOS)
    buf = io.BytesIO()
    small.save(buf, format="JPEG", quality=90)
    body = {
        "contents": [{"parts": [
            {"inline_data": {"mime_type": "image/jpeg", "data": base64.b64encode(buf.getvalue()).decode()}},
            {"text": PROMPT},
        ]}],
        "generationConfig": {"responseMimeType": "application/json", "temperature": 0},
    }
    import time
    import urllib.error
    resp = None
    for attempt, model in enumerate([MODEL, MODEL, "gemini-3.5-flash", MODEL, "gemini-3.5-flash"]):
        req = urllib.request.Request(
            f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
            data=json.dumps(body).encode(),
            headers={"Content-Type": "application/json", "x-goog-api-key": key},
        )
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                resp = json.loads(r.read().decode())
            print("model used:", model, file=sys.stderr)
            break
        except urllib.error.HTTPError as e:
            print("attempt", attempt, model, "HTTP", e.code, file=sys.stderr)
            time.sleep(6 + 6 * attempt)
    if resp is None:
        raise SystemExit("Gemini unavailable")
    text = "".join(p.get("text", "") for p in resp["candidates"][0]["content"]["parts"] if not p.get("thought"))
    data = json.loads(text)
    pts = {}
    for p in data["points"]:
        y, x = p["point"]
        pts[p["label"]] = [round(x / 1000 * W, 1), round(y / 1000 * H, 1)]
    out = {"points": pts, "breast_radius": round(float(data.get("breast_radius", 0)) / 1000 * W, 1)}
    json.dump(out, open(out_p, "w", encoding="utf-8"), indent=1)
    dr = ImageDraw.Draw(small)
    for name, (x, y) in pts.items():
        sx, sy = x / 2, y / 2
        dr.ellipse([sx - 6, sy - 6, sx + 6, sy + 6], outline=(255, 40, 40), width=2)
        dr.text((sx + 9, sy - 6), name, fill=(255, 255, 0))
    small.save(dbg_p, quality=88)
    print(json.dumps(out))


if __name__ == "__main__":
    main()
