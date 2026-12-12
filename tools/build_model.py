"""Turn the raw AI layers into the model the web viewer loads.

Usage: python -I build_model.py <raw_dir> <keypoints.json> <out_dir> <debug_dir>

- cuts the mouth shapes and the closed-eye shapes out of the edited head variants, as patches
  that share one footprint and are colour-matched to the blank face
- measures eyes / irises / brows from the layer alphas, and where the drawn closed lids sit
- finds, for every layer that swings (hair, ribbon, earrings, sheer cloth), the part that is
  fixed, the chains that run from there to each tip, and how every mesh vertex follows them
- crops every layer to its bounding box and writes model.json + skin.json
"""
import os
import sys
import json
import numpy as np
import cv2
from PIL import Image
from scipy import ndimage as ndi
from scipy.ndimage import gaussian_filter1d
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import dijkstra

PAD = 16
MOUTHS = ["closed", "half", "a", "o", "happy", "i", "u", "e"]      # the order is the index app.js picks them by
CELL = {"back_hair": 26, "neck": 10, "neck_shade": 8, "body": 28, "face_base": 20, "eye_white": 6, "iris": 6, "lash": 6, "brow": 8,
        "front_hair": 16, "ribbon": 9, "earrings": 6}


def load(raw, name):
    a = np.array(Image.open(os.path.join(raw, name + ".png")).convert("RGBA"))
    a[a[..., 3] < 16] = 0
    return a


def bbox(mask):
    ys, xs = np.where(mask)
    return [int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1]


def ell(r):
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def two_components(mask, min_area=20):
    """Left and right blobs (all pieces on each side of the gap between them)."""
    n, lab, st, cen = cv2.connectedComponentsWithStats(mask.astype(np.uint8), connectivity=8)
    comps = [i for i in range(1, n) if st[i, 4] >= min_area]
    xs = np.array([cen[i][0] for i in comps])
    mid = (xs.min() + xs.max()) / 2
    left = np.isin(lab, [c for c in comps if cen[c][0] < mid])
    right = np.isin(lab, [c for c in comps if cen[c][0] >= mid])
    return left, right


# ------------------------------------------------------------------ face measurements
def eye_metrics(white, lash, iris):
    out = []
    wl, wr = two_components(white[..., 3] > 128)
    il, ir = two_components(iris[..., 3] > 128, min_area=60)
    lash_a = lash[..., 3] > 128
    for wm, im in ((wl, il), (wr, ir)):
        x0, y0, x1, y1 = bbox(wm)
        vis = wm & ~lash_a
        top = np.full(x1 - x0, np.nan)
        bot = np.full(x1 - x0, np.nan)
        for k, x in enumerate(range(x0, x1)):
            ys = np.where(vis[:, x])[0]
            if len(ys) >= 2:
                top[k], bot[k] = ys.min(), ys.max() + 1
        ok = ~np.isnan(top)
        idx = np.arange(len(top))
        first, last = idx[ok][0], idx[ok][-1]
        # outside the visible opening the lids meet: zero gap at the corner height
        top[:first] = bot[:first] = (top[first] + bot[first]) / 2
        top[last + 1:] = bot[last + 1:] = (top[last] + bot[last]) / 2
        hole = np.isnan(top)
        top[hole] = np.interp(idx[hole], idx[~hole], top[~hole])
        bot[hole] = np.interp(idx[hole], idx[~hole], bot[~hole])
        top = gaussian_filter1d(top, 2.0)
        bot = gaussian_filter1d(bot, 2.0)
        iy, ix = np.where(im)
        out.append({
            "x0": x0, "x1": x1, "y0": y0, "y1": y1,
            "cx": round(float((x0 + x1) / 2), 1), "cy": round(float((np.nanmin(top) + np.nanmax(bot)) / 2), 1),
            "top": [round(float(v), 1) for v in top],
            "bot": [round(float(v), 1) for v in bot],
            "open": round(float((bot - top).max()), 1),
            "iris": {"cx": round(float(ix.mean()), 1), "cy": round(float(iy.mean()), 1),
                     "rx": round(float((ix.max() - ix.min() + 1) / 2), 1), "ry": round(float((iy.max() - iy.min() + 1) / 2), 1)},
        })
    return out


def changed(a, b, thr=18):
    both = (a[..., 3] > 128) & (b[..., 3] > 128)
    d = np.abs(a[..., :3].astype(np.int16) - b[..., :3].astype(np.int16)).max(axis=2)
    return (d > thr) & both


def run_filter(v, r, fn):
    v = np.asarray(v, np.float64)
    return np.array([fn(v[max(0, i - r):i + r + 1]) for i in range(len(v))])


def split_neck(body, face, ext=200, side=48, keep_aa=2, fill=12):
    """The neck goes to a layer of its own, behind the body, and the shadow the jaw casts on it to another, which app.js
    moves with the head and draws as a multiplier, only where the neck is. Left on the body, the neck ended just under the
    jaw (its corners were only 13-19 px behind the face): a head that went up or tilted showed the neck's flat top. Made
    longer in the colour under the jaw (12/11), it showed a band of shadow that grew as the head went up, up to 73 px.

    The neck layer: per column of the neck (its outline included) the pixels above the collar move from the body, except
    the last `keep_aa` rows, where the collar's edge is blended in: they stay on the body, which is drawn over the neck.
    Under those rows the neck goes on for `fill` px in the colour just above them, hidden behind the collar. In the band
    under the jaw the shadow is divided out; above the jaw the neck goes on for `ext` px, hidden behind the face, in the
    colour it has (without the shadow) 3 px under the jaw, so that a head going up shows more neck, lit.
    The shadow layer: RGB = how much of the light gets through (the drawn colour over the lit colour of the column, the
    median of its lit strip), from 3 px above the jaw line to 2 px under where the lit skin starts; at rest, neck times
    shadow is the drawing. It goes on `side` px beyond the neck on both sides, along the jaw line, and `ext` px up behind
    the face, so that it still covers the neck when it moves with the head.
    Returns the neck layer, the shadow layer and a report."""
    H, W = body.shape[:2]
    a = body[..., 3].astype(np.int32)
    lum = body[..., :3].astype(np.float32).mean(axis=2)
    fa = face[..., 3] > 128
    fb = bbox(fa)
    cx = (fb[0] + fb[2]) // 2
    top = int(np.argmax(a[:, cx] >= 128))

    def run(y, thr):
        l = r = cx
        while l > 0 and a[y, l - 1] >= thr:
            l -= 1
        while r < W - 1 and a[y, r + 1] >= thr:
            r += 1
        return l, r
    # the straight part of the neck (below the arc of its top, above the collar): the width most rows have
    rows = np.arange(top, fb[3] + 40)
    width = np.array([run(y, 128)[1] - run(y, 128)[0] + 1 for y in rows])
    full = width[int(np.argmax([(np.abs(width - w) <= 3).sum() for w in width]))]
    straight = rows[np.abs(width - full) <= 4]
    L0 = min(run(y, 16)[0] for y in straight)
    R0 = max(run(y, 16)[1] for y in straight)
    xs = np.arange(L0, R0 + 1)
    J = np.array([int(np.max(np.where(fa[:, x])[0])) for x in xs])            # the jaw line
    C = np.zeros(len(xs))
    S = np.zeros(len(xs))
    for k, x in enumerate(xs):
        y = J[k] + 2
        while y < H - 1 and not (a[y, x] >= 128 and lum[y, x] < 120):        # the collar: the first dark pixel
            y += 1
        C[k] = y
    # the columns of skin between the outlines: skin under the jaw, and the first dark pixel is the collar, well below
    inner = np.array([a[j + 3, x] >= 200 and lum[j + 3, x] >= 140 and c - j >= 24 for x, j, c in zip(xs, J, C)])
    ki = np.where(inner)[0]
    mid = int(np.argmin(np.abs(xs - cx)))
    kL, kR = mid, mid
    while kL - 1 >= 0 and inner[kL - 1]:
        kL -= 1
    while kR + 1 < len(xs) and inner[kR + 1]:
        kR += 1
    for k in range(kL, kR + 1):
        x = xs[k]
        y = int(C[k])
        seg = np.arange(J[k] + 1, y)
        seg = seg[a[seg, x] >= 200]
        S[k] = y
        if len(seg) >= 3:
            sh, lit = float(np.median(lum[seg[:5], x])), float(np.percentile(lum[seg, x], 80))
            if lit - sh >= 6:                                                  # where the shadow gives way to the lit skin
                S[k] = next(v for v in seg if lum[v, x] >= (sh + lit) / 2)

    def flap(x, fallback):                     # beside the neck: where the collar starts (below the corners of the neck's top)
        y0 = int(np.max(np.where(fa[:, x])[0])) + 10
        ys = np.where(a[y0:, x] >= 128)[0]
        return min(fallback, y0 + int(ys[0])) if len(ys) else fallback
    fl, fr = flap(L0 - 1, C[kL]), flap(R0 + 1, C[kR])
    for k in range(kL):                         # the outline: from the collar beside it to the collar under the neck
        C[k] = fl + (C[kL] - fl) * (k + 1) / (kL + 1)
    for k in range(kR + 1, len(xs)):
        C[k] = C[kR] + (fr - C[kR]) * (k - kR) / (len(xs) - kR)
    S[:kL] = S[kL]
    S[kR + 1:] = S[kR]

    rgb = body[..., :3].astype(np.float32)
    nk = len(xs)
    # the lit colour of each column of skin: the median of its lit strip (one without takes its neighbours')
    lit = np.zeros((nk, 3), np.float32)
    has = np.zeros(nk, bool)
    for k in range(kL, kR + 1):
        ys = np.arange(int(S[k]) + 1, int(C[k]) - 2)
        ys = ys[a[ys, xs[k]] >= 250]
        if len(ys) >= 2:
            lit[k] = np.median(rgb[ys, xs[k]], axis=0)
            has[k] = True
    kk = np.arange(nk)
    # (smoothed across columns: the neck shows it, unshadowed, wherever the head has gone up; its column-to-column noise
    # would be stripes there)
    lit = np.stack([run_filter(run_filter(np.interp(kk, kk[has], lit[has, ch]), 2, np.median), 2, np.mean)
                    for ch in range(3)], axis=1)
    # the shadow of each column of skin, from 3 px above the jaw line (where the face's edge is blended in) down
    prof = {}
    for k in range(kL, kR + 1):
        ys = J[k] + np.arange(-3, int(S[k]) + 3 - J[k])
        f = np.clip(rgb[ys, xs[k]] / np.maximum(lit[k], 1.0), 0, 1)
        f[a[ys, xs[k]] < 250] = 1
        prof[k] = np.round(f * 255).astype(np.uint8)
    shade = np.zeros_like(body)
    face_bottom = np.where(fa.any(axis=0), H - 1 - np.argmax(fa[::-1], axis=0), -1)
    for x in range(max(0, L0 - side), min(W, R0 + side + 1)):
        jx = face_bottom[x]
        if jx < 0:
            continue
        f = prof[int(np.clip(x - L0, kL, kR))]
        y0 = jx - 3
        shade[max(0, jx - ext):y0, x, :3] = f[5]          # behind the face: as 2 px under the jaw
        shade[y0:y0 + len(f), x, :3] = f
        shade[max(0, jx - ext):y0 + len(f), x, 3] = 255

    neck = np.zeros_like(body)
    moved = filled = 0
    for k, x in enumerate(xs):
        ck = int(round(C[k])) - keep_aa
        y0 = max(0, min(top - 30, J[k] - ext))
        moved += int((body[y0:ck, x, 3] > 0).sum())
        neck[y0:ck, x] = body[y0:ck, x]
        body[y0:ck, x] = 0
        # the shadow out (the stored, rounded multiplier, so that at rest the product is the drawing)
        ys = np.arange(J[k] - 3, ck)
        f = shade[ys, x, :3].astype(np.float32)
        on = shade[ys, x, 3] > 0
        v = neck[ys, x, :3].astype(np.float32)
        v[on] = np.clip(np.round(v[on] * 255.0 / np.maximum(f[on], 1.0)), 0, 255)
        neck[ys, x, :3] = v.astype(np.uint8)
        # above the jaw: the neck as it is 3 px under it
        neck[y0:J[k] - 3, x] = 0
        neck[max(0, J[k] - ext):J[k] - 3, x] = neck[J[k] + 3, x]
        src = neck[ck - 1, x].copy()
        if src[3] >= 250:
            src[3] = 255
            for y in range(ck, min(H, ck + keep_aa + fill)):
                if body[y, x, 3] == 255:
                    neck[y, x] = src
                    filled += 1
    dark = 1 - np.concatenate([prof[k][3:int(S[k]) - J[k] - 2].mean(axis=1) for k in range(kL, kR + 1)]) / 255.0
    report = {"cols": [int(L0), int(R0)], "inner": [int(xs[kL]), int(xs[kR])],
              "shadow_px": int(np.median((S - J)[kL:kR + 1])), "lit_px": int(np.median((C - S)[kL:kR + 1])),
              "shadow_darkens": round(float(np.median(dark)), 3), "moved_px": moved, "fill_px": filled,
              "shade_px": int((shade[..., 3] > 0).sum())}
    return neck, shade, report


def membrane(variant, base, ring, sigma):
    """`variant` plus a smooth colour offset that makes it meet `base` on the ring of plain skin around a patch."""
    v = variant[..., :3].astype(np.float32)
    b = base[..., :3].astype(np.float32)
    r = ring.astype(np.float32)
    num = cv2.GaussianBlur((b - v) * r[..., None], (0, 0), sigma)
    den = cv2.GaussianBlur(r, (0, 0), sigma)[..., None]
    off = np.where(den > 1e-3, num / np.maximum(den, 1e-3), 0)
    return np.clip(v + off, 0, 255)


def cut_patches(base, variants, core, feather, grow, forbid=None):
    """Patches of the `variants` (name -> RGBA) that all share one soft footprint around `core`."""
    k = cv2.dilate(core.astype(np.uint8), ell(grow))
    k = cv2.morphologyEx(k, cv2.MORPH_CLOSE, ell(grow + 8))
    k = ndi.binary_fill_holes(k > 0)
    if forbid is not None:
        k &= ~forbid
    foot = k & (base[..., 3] > 200)
    x0, y0, x1, y1 = bbox(foot)
    m = int(4 * feather + 16)
    box = [max(0, x0 - m), max(0, y0 - m), min(base.shape[1], x1 + m), min(base.shape[0], y1 + m)]
    sl = (slice(box[1], box[3]), slice(box[0], box[2]))
    alpha = cv2.GaussianBlur(foot[sl].astype(np.float32), (0, 0), feather)
    # the patch must hide everything it replaces: opaque over the core, soft only outside it
    alpha = np.maximum(alpha, cv2.GaussianBlur(cv2.dilate(core[sl].astype(np.uint8), ell(3)).astype(np.float32), (0, 0), 1.2))
    alpha = np.clip(alpha * 1.25, 0, 1) * (base[sl][..., 3] / 255.0)
    ring = (cv2.dilate(foot[sl].astype(np.uint8), ell(12)) > 0) & ~(cv2.dilate(core[sl].astype(np.uint8), ell(5)) > 0) & (base[sl][..., 3] > 250)
    if forbid is not None:
        ring &= ~forbid[sl]
    out = {}
    for name, v in variants.items():
        rgb = membrane(v[sl], base[sl], ring, 9.0)
        p = np.dstack([rgb, alpha * 255]).astype(np.uint8)
        p[p[..., 3] < 4] = 0
        out[name] = p
    ys, xs = np.where(alpha > 4 / 255)
    c = [int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1]
    out = {n: p[c[1]:c[3], c[0]:c[2]] for n, p in out.items()}
    return out, [box[0] + c[0], box[1] + c[1], box[0] + c[2], box[1] + c[3]]


def lid_line(variant, e, lo, hi):
    """Height of the drawn closed lash line for every column of an eye."""
    x0, x1 = e["x0"], e["x1"]
    rgb = variant[lo:hi, x0:x1, :3].astype(np.float32)
    dark = np.clip(120 - rgb.mean(axis=2), 0, None)          # the lash line is the only dark thing here
    ys = np.arange(lo, hi, dtype=np.float32)[:, None]
    s = dark.sum(axis=0)
    y = np.where(s > 60, (dark * ys).sum(axis=0) / np.maximum(s, 1e-3), np.nan)
    idx = np.arange(x1 - x0)
    ok = ~np.isnan(y)
    y = np.interp(idx, idx[ok], y[ok])
    return [round(float(v), 1) for v in gaussian_filter1d(y, 2.5)]


# ------------------------------------------------------------------ chains
def geodesic(mask, src, step, bias=5.0):
    """Shortest paths inside `mask` from the `src` pixels on a grid coarsened by `step`; paths prefer the middle of the shape."""
    h, w = mask.shape
    hs, ws = h // step, w // step
    m = cv2.resize(mask.astype(np.float32), (ws, hs), interpolation=cv2.INTER_AREA) > 0.3
    s = (cv2.resize(src.astype(np.float32), (ws, hs), interpolation=cv2.INTER_AREA) > 0.01) & m
    idx = -np.ones((hs, ws), np.int64)
    ys, xs = np.where(m)
    n = len(ys)
    idx[ys, xs] = np.arange(n)
    dt = cv2.distanceTransform(m.astype(np.uint8), cv2.DIST_L2, 5)
    c = 1.0 + bias / (dt + 1.0)
    rows, cols, vals = [], [], []
    for dx, dy in ((1, 0), (0, 1), (1, 1), (1, -1)):
        ya, xa = ys, xs
        yb, xb = ys + dy, xs + dx
        ok = (yb >= 0) & (yb < hs) & (xb < ws)
        ya, xa, yb, xb = ya[ok], xa[ok], yb[ok], xb[ok]
        ok = m[yb, xb]
        ya, xa, yb, xb = ya[ok], xa[ok], yb[ok], xb[ok]
        rows.append(idx[ya, xa]); cols.append(idx[yb, xb])
        vals.append(np.hypot(dx, dy) * 0.5 * (c[ya, xa] + c[yb, xb]))
    sy, sx = np.where(s)
    rows.append(np.full(len(sy), n)); cols.append(idx[sy, sx]); vals.append(np.full(len(sy), 1e-6))
    g = coo_matrix((np.concatenate(vals), (np.concatenate(rows), np.concatenate(cols))), shape=(n + 1, n + 1)).tocsr()
    dist, pred = dijkstra(g, directed=False, indices=n, return_predecessors=True)
    img = np.full((hs, ws), -1.0)
    ok = np.isfinite(dist[:n])
    img[ys[ok], xs[ok]] = dist[:n][ok]
    return {"dist": img, "pred": pred, "idx": idx, "ys": ys, "xs": xs, "n": n, "step": step, "src": s}


def find_tips(geo, nms_r, dmin, maxn):
    step = geo["step"]
    d = geo["dist"]
    r = max(1, int(round(nms_r / step)))
    mx = ndi.maximum_filter(d, size=2 * r + 1)
    cand = np.argwhere((d == mx) & (d >= dmin / step))
    cand = sorted(cand.tolist(), key=lambda p: -d[p[0], p[1]])
    keep = []
    for y, x in cand:
        if all(np.hypot(y - ky, x - kx) > r for ky, kx in keep):
            keep.append((y, x))
        if len(keep) >= maxn:
            break
    return keep


def trace(geo, tip):
    step = geo["step"]
    k = geo["idx"][tip[0], tip[1]]
    pts = []
    while k != geo["n"] and k >= 0:
        pts.append(((geo["xs"][k] + 0.5) * step, (geo["ys"][k] + 0.5) * step))
        k = geo["pred"][k]
    return np.array(pts[::-1], np.float32)          # root -> tip


def resample(path, seg_len, nmin, nmax):
    p = path.astype(np.float64)
    if len(p) > 6:                                   # the grid path is a staircase: smooth it, keep both ends
        q = p.copy()
        for _ in range(3):
            q[1:-1] = (q[:-2] + 2 * q[1:-1] + q[2:]) / 4
        p = q
    d = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
    n = int(np.clip(round(d[-1] / seg_len), nmin, nmax))
    t = np.linspace(0, d[-1], n + 1)
    return np.stack([np.interp(t, d, p[:, 0]), np.interp(t, d, p[:, 1])], axis=1)


def make_chains(mask, anchor, step, nms_r, dmin, maxn, seg_len, nmin, nmax, min_len=0.0, forbid=None, merge_r=0.0, max_shared=0.6):
    """One chain per tip, longest first. A path that mostly runs along a chain that is already there
    (a wisp at the end of a lock) gets no chain of its own: its pixels follow that chain."""
    geo = geodesic(mask, anchor & mask, step)
    chains, paths = [], []
    for tip in find_tips(geo, nms_r, dmin, maxn * 4):
        if forbid is not None and forbid[min(mask.shape[0] - 1, tip[0] * step), min(mask.shape[1] - 1, tip[1] * step)]:
            continue
        path = trace(geo, tip)
        if len(path) < 3:
            continue
        if merge_r > 0 and paths:
            near = np.concatenate(paths)
            d = np.sqrt(((path[:, None, :] - near[None, :, :]) ** 2).sum(-1)).min(axis=1)
            if (d < merge_r).mean() > max_shared:
                continue
        j = resample(path, seg_len, nmin, nmax)
        if np.hypot(*(j[-1] - j[0])) < min_len:
            continue
        chains.append(j)
        paths.append(path)
        if len(chains) >= maxn:
            break
    chains.sort(key=lambda j: j[-1][0])
    return chains


def grid(L):
    i = np.arange(L["nx"] + 1) / L["nx"]
    j = np.arange(L["ny"] + 1) / L["ny"]
    gx, gy = np.meshgrid(L["x"] + L["w"] * i, L["y"] + L["h"] * j)
    return np.stack([gx.ravel(), gy.ravel()], axis=1)          # same order as makeMesh in app.js


def sample_filled(value, mask, pts):
    """`value` at the vertices; vertices that sit outside the shape take the value of its nearest pixel."""
    _, (iy, ix) = ndi.distance_transform_edt(~mask, return_indices=True)
    h, w = mask.shape
    x = np.clip(np.round(pts[:, 0]).astype(int), 0, w - 1)
    y = np.clip(np.round(pts[:, 1]).astype(int), 0, h - 1)
    return value[iy[y, x], ix[y, x]]


def bind(pts, chains, free, sigma):
    """For every vertex: the two nearest chains, the blend between them and where along each chain it sits."""
    n = len(pts)
    D = np.full((len(chains), n), 1e9)
    S = np.zeros((len(chains), n))
    for c, j in enumerate(chains):
        for k in range(len(j) - 1):
            a, b = j[k], j[k + 1]
            ab = b - a
            t = np.clip(((pts - a) @ ab) / (ab @ ab), 0, 1)
            d = np.hypot(*(pts - (a + t[:, None] * ab)).T)
            better = d < D[c]
            D[c][better] = d[better]
            S[c][better] = k + t[better]
    order = np.argsort(D, axis=0)
    c0 = order[0]
    c1 = order[1] if len(chains) > 1 else order[0]
    ar = np.arange(n)
    w0 = np.exp(-(D[c0, ar] / sigma) ** 2) + 1e-9
    w1 = np.exp(-(D[c1, ar] / sigma) ** 2)
    w1 = w1 / (w0 + w1)
    w1[w1 < 0.03] = 0
    c1 = np.where(w1 > 0, c1, c0)
    return {
        "a": [round(float(v), 3) for v in free],
        "c0": c0.tolist(), "c1": c1.tolist(),
        "w1": [round(float(v), 3) for v in w1],
        "s0": [round(float(v), 3) for v in S[c0, ar]], "s1": [round(float(v), 3) for v in S[c1, ar]],
    }


def skin(L, chains, free_map, mask, sigma):
    pts = grid(L)
    free = sample_filled(free_map, mask, pts)
    out = bind(pts, chains, free, sigma)
    out["chains"] = [[[round(float(x), 1), round(float(y), 1)] for x, y in j] for j in chains]
    return out


def dist_to(region):
    return cv2.distanceTransform((~region).astype(np.uint8), cv2.DIST_L2, 5)


# ------------------------------------------------------------------ main
def main():
    raw, kp_path, out_dir, dbg_dir = sys.argv[1:5]
    os.makedirs(out_dir, exist_ok=True)
    os.makedirs(dbg_dir, exist_ok=True)
    master = load(raw, "master")
    H, W = master.shape[:2]
    names = ["back_hair", "body", "face_base", "eye_white", "iris", "lash", "brow", "front_hair", "ribbon", "earrings"]
    layers = {n: load(raw, n) for n in names}
    for n, a in layers.items():
        assert a.shape[:2] == (H, W), (n, a.shape)
    head = load(raw, "head")
    kp = json.load(open(kp_path, encoding="utf-8"))
    P = kp["points"]
    report = {}

    # ---- face
    face_box = bbox(layers["face_base"][..., 3] > 128)
    fcx, fcy = (face_box[0] + face_box[2]) / 2, (face_box[1] + face_box[3]) / 2
    frx, fry = (face_box[2] - face_box[0]) / 2, (face_box[3] - face_box[1]) / 2
    chin_y = face_box[3]
    eyes = eye_metrics(layers["eye_white"], layers["lash"], layers["iris"])
    bl, br = two_components(layers["brow"][..., 3] > 100, min_area=10)
    brows = []
    for m in (bl, br):
        b = bbox(m)
        brows.append({"box": b, "cx": (b[0] + b[2]) / 2, "cy": (b[1] + b[3]) / 2})
    brow_bottom = max(b["box"][3] for b in brows)

    # ---- mouth shapes: one footprint, one drawing per mouth shape
    mv = {"closed": head}
    for n in MOUTHS[1:]:
        mv[n] = load(raw, "head_mouth_" + n)
    nose_y = int(max(e["y1"] for e in eyes) + 0.25 * (chin_y - max(e["y1"] for e in eyes)))
    zone = np.zeros((H, W), bool)
    zone[nose_y + 26:chin_y - 4, int(fcx - 0.5 * frx):int(fcx + 0.5 * frx)] = True
    core = changed(head, layers["face_base"]) & zone
    for n in MOUTHS[1:]:
        core |= changed(head, mv[n]) & zone
    core = cv2.morphologyEx(core.astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)) > 0
    nlab, lab, st, cen = cv2.connectedComponentsWithStats(core.astype(np.uint8), connectivity=8)
    core = np.isin(lab, [i for i in range(1, nlab) if st[i, 4] >= 30])
    mouth_patches, mouth_box = cut_patches(layers["face_base"], mv, core, feather=4.0, grow=9)
    closed_core = changed(head, layers["face_base"]) & zone
    mb = bbox(cv2.morphologyEx(closed_core.astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)) > 0)
    mouth = {"cx": (mb[0] + mb[2]) / 2, "cy": (mb[1] + mb[3]) / 2, "hw": (mb[2] - mb[0]) / 2, "box": mouth_box}

    # ---- drawn closed eyes (calm / smiling), one footprint per eye
    ev = {"closed": load(raw, "head_eyes_closed"), "smile": load(raw, "head_eyes_smile")}
    brow_zone = cv2.dilate((layers["brow"][..., 3] > 30).astype(np.uint8), ell(3)) > 0
    eye_patches = []
    for s, e in enumerate(eyes):
        side = np.zeros((H, W), bool)
        side[brow_bottom + 3:e["y1"] + 40, e["x0"] - 46:e["x1"] + 46] = True
        opened = ((layers["eye_white"][..., 3] > 40) | (layers["lash"][..., 3] > 40) | (layers["iris"][..., 3] > 40)) & side
        core = opened.copy()
        for v in ev.values():
            core |= changed(head, v) & side
        core = cv2.morphologyEx(core.astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)) > 0
        nlab, lab, st, cen = cv2.connectedComponentsWithStats(core.astype(np.uint8), connectivity=8)
        core = np.isin(lab, [i for i in range(1, nlab) if st[i, 4] >= 25])
        patches, box = cut_patches(layers["face_base"], ev, core, feather=3.0, grow=7, forbid=brow_zone)
        eye_patches.append((patches, box))
        lo, hi = e["y0"] - 12, e["y1"] + 14
        e["meetC"] = lid_line(ev["closed"], e, lo, hi)
        e["meetS"] = lid_line(ev["smile"], e, lo, hi)

    # ---- ribbon: where the illustration shows the hair ornament in front of the bow, cut the bow
    rb, fh = layers["ribbon"], layers["front_hair"]
    mf = master[..., :3].astype(np.int16)
    d_rb = np.abs(mf - rb[..., :3].astype(np.int16)).sum(axis=2)
    d_fh = np.abs(mf - fh[..., :3].astype(np.int16)).sum(axis=2)
    cut = (rb[..., 3] > 20) & (fh[..., 3] > 200) & (d_fh + 24 < d_rb)
    cut = cv2.morphologyEx(cut.astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    cut = cv2.morphologyEx(cut, cv2.MORPH_CLOSE, ell(3))
    report["ribbon_cut_px"] = int(cut.sum())
    keep = 1.0 - cv2.GaussianBlur(cut.astype(np.float32), (0, 0), 0.8)
    rb[..., 3] = (rb[..., 3] * np.clip(keep * 1.15 - 0.15, 0, 1)).astype(np.uint8)
    rb[rb[..., 3] < 16] = 0

    # ---- the neck: a layer of its own behind the body, and the jaw's shadow on it, which goes with the head
    neck_img, shade_img, report["neck"] = split_neck(layers["body"], layers["face_base"])

    # ---- layer rectangles and grids
    meta, by_name = [], {}

    def add(name, img, x0, y0, cell, ny=None, pad=PAD):
        ys, xs = np.where(img[..., 3] > 0)
        bx0, by0, bx1, by1 = xs.min(), ys.min(), xs.max() + 1, ys.max() + 1
        c = [max(0, bx0 - pad), max(0, by0 - pad), min(img.shape[1], bx1 + pad), min(img.shape[0], by1 + pad)]
        Image.fromarray(img[c[1]:c[3], c[0]:c[2]]).save(os.path.join(out_dir, name + ".png"), optimize=True)
        L = {"name": name, "file": name + ".png", "x": int(x0 + c[0]), "y": int(y0 + c[1]), "w": int(c[2] - c[0]), "h": int(c[3] - c[1])}
        L["nx"] = max(2, round(L["w"] / cell))
        L["ny"] = ny(L) if ny else max(2, round(L["h"] / cell))
        meta.append(L)
        by_name[name] = L
        return L

    add("back_hair", layers["back_hair"], 0, 0, CELL["back_hair"])
    add("neck", neck_img, 0, 0, CELL["neck"])
    add("neck_shade", shade_img, 0, 0, CELL["neck_shade"])
    add("body", layers["body"], 0, 0, CELL["body"])
    add("face_base", layers["face_base"], 0, 0, CELL["face_base"])
    for n in ("eye_white", "iris", "lash"):
        # room for the lids to travel; the lids need fine rows
        add(n, layers[n], 0, 0, CELL[n], ny=(lambda L: max(2, round(L["h"] / 3))) if n != "iris" else None, pad=28)
    for s, (patches, box) in enumerate(eye_patches):
        for n, p in patches.items():
            add("eye%s_%s" % ("LR"[s], n), p, box[0], box[1], 7, pad=0)
    for n in MOUTHS:
        add("mouth_" + n, mouth_patches[n], mouth_box[0], mouth_box[1], 7, pad=0)
    add("brow", layers["brow"], 0, 0, CELL["brow"])
    add("front_hair", layers["front_hair"], 0, 0, CELL["front_hair"])
    add("ribbon", rb, 0, 0, CELL["ribbon"])
    add("earrings", layers["earrings"], 0, 0, CELL["earrings"])

    # ---- swinging parts
    skins = {}
    yy, xx = np.mgrid[0:H, 0:W]
    u = (xx - fcx) / frx

    # back hair: everything above the chin sits on the head
    m = layers["back_hair"][..., 3] > 40
    anchor = m & (yy < chin_y - 30)
    chains = make_chains(m, anchor, 4, nms_r=96, dmin=170, maxn=12, seg_len=135, nmin=2, nmax=7, min_len=120, merge_r=30)
    skins["back_hair"] = skin(by_name["back_hair"], chains, smoothstep(0, 120, dist_to(anchor)), m, 62)

    # front hair: the crown and the temples sit on the head, and so do the gold ornaments
    f = layers["front_hair"]
    m = f[..., 3] > 40
    r_, g_, b_ = (f[..., k].astype(np.int16) for k in range(3))
    gold = m & (r_ > 150) & (g_ > 105) & (b_ < 150) & (r_ - b_ > 60)
    gold = cv2.morphologyEx(gold.astype(np.uint8), cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))
    nlab, lab, st, cen = cv2.connectedComponentsWithStats(gold, connectivity=8)
    orn = np.zeros((H, W), bool)
    big = [i for i in range(1, nlab) if st[i, 4] >= 12]
    if big:
        k = max(big, key=lambda i: st[i, 4])                     # the crescent: take its whole box (the star sits inside it)
        orn[st[k, 1] - 8:st[k, 1] + st[k, 3] + 8, st[k, 0] - 8:st[k, 0] + st[k, 2] + 8] = True
        orn |= cv2.dilate(np.isin(lab, big).astype(np.uint8), ell(7)) > 0
    hair_line = fcy - 0.50 * fry
    ear_y = fcy + 0.25 * fry
    y_a = hair_line + (ear_y - hair_line) * smoothstep(0.75, 1.0, np.abs(u))
    anchor = m & ((yy < y_a) | orn)
    chains = make_chains(m, anchor, 2, nms_r=40, dmin=60, maxn=14, seg_len=78, nmin=2, nmax=7, min_len=45, forbid=orn, merge_r=14)
    skins["front_hair"] = skin(by_name["front_hair"], chains, smoothstep(0, 70, dist_to(anchor)), m, 26)
    report["ornament_box"] = bbox(orn)

    # ribbon: the bow is tied to the hair, the tails hang
    m = rb[..., 3] > 40
    rows = m.sum(axis=1)
    y0r = np.where(rows > 0)[0][0]
    wide = np.where(rows >= 0.6 * rows.max())[0]
    y_cut = int(wide.max() + 0.35 * (wide.max() - y0r))            # a little below the widest part of the bow
    for y in range(wide.max(), np.where(rows > 0)[0][-1]):
        if rows[y] < 0.5 * rows.max():
            y_cut = y
            break
    anchor = m & (yy < y_cut)
    chains = make_chains(m, anchor, 2, nms_r=30, dmin=50, maxn=4, seg_len=55, nmin=2, nmax=6, min_len=40)
    skins["ribbon"] = skin(by_name["ribbon"], chains, smoothstep(0, 34, dist_to(anchor)), m, 16)
    report["ribbon_cut_y"] = y_cut

    # earrings: each one is a little pendulum hanging from its stud
    m = layers["earrings"][..., 3] > 60
    el, er = two_components(m, min_area=6)
    chains, free = [], np.zeros((H, W), np.float32)
    earrings = []
    for em in (el, er):
        ys, xs = np.where(em)
        top = float(ys.min())
        px = float(xs[ys <= top + 6].mean())
        tip = float(ys.max())
        tx = float(xs[ys >= tip - 6].mean())
        mid = top + 0.45 * (tip - top)
        mx = float(xs[np.abs(ys - mid) <= 3].mean())
        chains.append(np.array([[px, top + 4], [mx, mid], [tx, tip]]))
        free[em] = smoothstep(3, 16, (yy - top)[em])
        earrings.append({"pivot": [px, top + 4], "len": tip - top})
    skins["earrings"] = skin(by_name["earrings"], chains, free, m, 14)

    # body: opaque parts are solid, sheer cloth (sleeves, overskirt) flutters
    a = layers["body"][..., 3]
    m = a > 30
    opaque = a >= 250
    solid = cv2.morphologyEx(opaque.astype(np.uint8), cv2.MORPH_OPEN, ell(14)) > 0      # drops the opaque trim painted on the sheer cloth
    # fingers are thinner than that trim: near the wrists, opaque skin-coloured pixels are solid too
    r_, g_, b_ = (layers["body"][..., k].astype(np.int16) for k in range(3))
    skin_px = opaque & (r_ > 190) & (r_ - g_ > 6) & (r_ - g_ < 80) & (g_ - b_ > -4) & (g_ - b_ < 32) & (r_ - b_ > 18)
    near = np.zeros((H, W), bool)
    for k in ("left_wrist", "right_wrist"):
        near |= np.hypot(xx - P[k][0], yy - P[k][1]) < 420
    solid |= cv2.morphologyEx((skin_px & near).astype(np.uint8), cv2.MORPH_CLOSE, ell(4)) > 0
    nlab, lab, st, cen = cv2.connectedComponentsWithStats(solid.astype(np.uint8), connectivity=8)
    solid = np.isin(lab, [i for i in range(1, nlab) if st[i, 4] >= 4000])
    d_solid = dist_to(solid)
    chains = make_chains(m, solid, 4, nms_r=110, dmin=80, maxn=12, seg_len=95, nmin=2, nmax=5, min_len=60, merge_r=30)
    skins["body"] = skin(by_name["body"], chains, smoothstep(10, 150, d_solid), m, 85)
    report["solid_share"] = round(float(solid.sum() / m.sum()), 3)
    # the raised hand turns a little at its wrist, along the direction of the forearm
    ax = np.array(P["right_wrist"], float) - np.array(P["right_elbow"], float)
    hand = {"pivot": [float(v) for v in P["right_wrist"]], "axis": [float(v) for v in ax / np.hypot(*ax)]}

    model = {
        "canvas": [W, H],
        "layers": meta,
        "face": {"box": face_box, "cx": fcx, "cy": fcy, "rx": frx, "ry": fry},
        "eyes": eyes,
        "brows": brows,
        "mouth": mouth,
        "mouths": MOUTHS,
        "earrings": earrings,
        "hand": hand,
        "keypoints": P,
        "breast_radius": kp["breast_radius"],
        "bottom": H,
    }
    json.dump(model, open(os.path.join(out_dir, "model.json"), "w", encoding="utf-8"))
    json.dump(skins, open(os.path.join(out_dir, "skin.json"), "w", encoding="utf-8"), separators=(",", ":"))

    # ------------------------------------------------------------------ debug sheets
    def over(dst, src, x=0, y=0, alpha=1.0):
        h, w = src.shape[:2]
        s = src.astype(np.float32) / 255
        a = s[..., 3:4] * alpha
        dst[y:y + h, x:x + w] = s[..., :3] * a + dst[y:y + h, x:x + w] * (1 - a)

    # chains over each swinging layer, with the fixed part tinted red
    for n in ("back_hair", "front_hair", "ribbon", "earrings", "body"):
        L = by_name[n]
        img = layers[n] if n != "ribbon" else rb
        canvas = np.full((H, W, 3), 0.25, np.float32)
        over(canvas, img)
        pts = grid(L)
        free = np.array(skins[n]["a"])
        vis = (canvas * 255).astype(np.uint8)
        for (x, y), fr in zip(pts, free):
            if 0 <= int(y) < H and 0 <= int(x) < W:
                cv2.circle(vis, (int(x), int(y)), 2, (int(255 * (1 - fr)), int(255 * fr), 60), -1)
        for j in skins[n]["chains"]:
            q = np.array(j, np.int32)
            cv2.polylines(vis, [q], False, (255, 255, 0), 3)
            for k, (x, y) in enumerate(q):
                cv2.circle(vis, (int(x), int(y)), 7, (255, 60, 60) if k == 0 else (60, 220, 255), -1)
        c = [max(0, L["x"] - 10), max(0, L["y"] - 10), min(W, L["x"] + L["w"] + 10), min(H, L["y"] + L["h"] + 10)]
        crop = Image.fromarray(vis[c[1]:c[3], c[0]:c[2]])
        sc = min(1.0, 1500 / max(crop.size)) if n not in ("ribbon", "earrings") else 2.0
        crop.resize((int(crop.width * sc), int(crop.height * sc)), Image.LANCZOS).save(os.path.join(dbg_dir, "dbg_chain_%s.jpg" % n), quality=88)

    # every mouth and every eye shape over the blank face
    fx0, fy0, fx1, fy1 = face_box
    tiles = []
    for n in MOUTHS:
        canvas = np.full((H, W, 3), 0.35, np.float32)
        over(canvas, layers["face_base"])
        over(canvas, mouth_patches[n], mouth_box[0], mouth_box[1])
        t = (canvas[mouth_box[1] - 40:mouth_box[3] + 40, mouth_box[0] - 60:mouth_box[2] + 60] * 255).astype(np.uint8)
        tiles.append(Image.fromarray(t).resize((t.shape[1] * 2, t.shape[0] * 2), Image.LANCZOS))
    sheet = Image.new("RGB", (sum(t.width for t in tiles), tiles[0].height))
    x = 0
    for t in tiles:
        sheet.paste(t, (x, 0)); x += t.width
    sheet.save(os.path.join(dbg_dir, "dbg_mouths.jpg"), quality=92)

    tiles = []
    for mode in ("open", "closed", "smile"):
        canvas = np.full((H, W, 3), 0.35, np.float32)
        over(canvas, layers["face_base"])
        if mode == "open":
            w_ = layers["eye_white"].astype(np.float32) / 255
            for n in ("eye_white", "iris", "lash"):
                s = layers[n].copy()
                if n == "iris":
                    s[..., 3] = (s[..., 3] * w_[..., 3]).astype(np.uint8)
                over(canvas, s)
        else:
            for patches, box in eye_patches:
                over(canvas, patches[mode], box[0], box[1])
        over(canvas, layers["brow"])
        vis = (canvas * 255).astype(np.uint8)
        for e in eyes:
            for k, x in enumerate(range(e["x0"], e["x1"])):
                if mode == "open":
                    vis[int(round(e["top"][k])), x] = (255, 0, 0)
                    vis[min(H - 1, int(round(e["bot"][k]))), x] = (0, 255, 0)
                else:
                    vis[int(round(e["meetC" if mode == "closed" else "meetS"][k])), x] = (0, 255, 255)
        t = vis[fy0 + 150:fy0 + 330, fx0 + 10:fx1 - 10]
        tiles.append(Image.fromarray(t).resize((t.shape[1] * 2, t.shape[0] * 2), Image.LANCZOS))
    sheet = Image.new("RGB", (tiles[0].width, sum(t.height for t in tiles)))
    y = 0
    for t in tiles:
        sheet.paste(t, (0, y)); y += t.height
    sheet.save(os.path.join(dbg_dir, "dbg_eyes.jpg"), quality=92)

    report["layers"] = [(L["name"], L["x"], L["y"], L["w"], L["h"], L["nx"], L["ny"]) for L in meta]
    report["chains"] = {n: [len(j) - 1 for j in s["chains"]] for n, s in skins.items() if "chains" in s}
    report["eyes"] = [{k: e[k] for k in ("x0", "x1", "y0", "y1", "cx", "cy", "open", "iris")} for e in eyes]
    report["brows"] = brows
    report["mouth"] = mouth
    report["face"] = model["face"]
    report["earrings"] = earrings
    print(json.dumps(report))


if __name__ == "__main__":
    main()
