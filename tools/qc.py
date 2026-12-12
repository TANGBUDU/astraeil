"""Quality check for one AI-made layer against the master image.

Usage: python -I qc.py <master.png> <layer.png> <preview_out.jpg>

Reports canvas size, alpha coverage, how well the layer is registered to the
master (similarity transform estimated from matched features), and how much of
the layer reproduces master pixels. Writes a half-size preview on gray.
"""
import sys
import json
import numpy as np
import cv2
from PIL import Image


def load_rgba(path):
    return np.array(Image.open(path).convert("RGBA"))


def over_gray(rgba, g=96):
    a = rgba[..., 3:4].astype(np.float32) / 255.0
    rgb = rgba[..., :3].astype(np.float32)
    return (rgb * a + g * (1 - a)).astype(np.uint8)


def estimate_similarity(master, layer):
    """Similarity transform mapping layer coords -> master coords."""
    gm = cv2.cvtColor(over_gray(master), cv2.COLOR_RGB2GRAY)
    gl = cv2.cvtColor(over_gray(layer), cv2.COLOR_RGB2GRAY)
    mask_l = (layer[..., 3] > 200).astype(np.uint8) * 255
    mask_l = cv2.erode(mask_l, np.ones((5, 5), np.uint8))
    mask_m = (master[..., 3] > 200).astype(np.uint8) * 255
    det = cv2.SIFT.create(nfeatures=6000) if hasattr(cv2, "SIFT") else cv2.SIFT_create(nfeatures=6000)
    k1, d1 = det.detectAndCompute(gl, mask_l)
    k2, d2 = det.detectAndCompute(gm, mask_m)
    if d1 is None or d2 is None or len(k1) < 8 or len(k2) < 8:
        return None
    bf = cv2.BFMatcher(cv2.NORM_L2)
    good = []
    for pair in bf.knnMatch(d1, d2, k=2):
        if len(pair) < 2:
            continue
        m, n = pair
        if m.distance < 0.75 * n.distance:
            p1 = np.array(k1[m.queryIdx].pt)
            p2 = np.array(k2[m.trainIdx].pt)
            # the layer is supposed to be registered: reject far-away matches
            if np.linalg.norm(p1 - p2) < 0.05 * max(master.shape[:2]):
                good.append((p1, p2))
    if len(good) < 8:
        return None
    src = np.float32([g[0] for g in good])
    dst = np.float32([g[1] for g in good])
    M, inl = cv2.estimateAffinePartial2D(src, dst, method=cv2.RANSAC, ransacReprojThreshold=2.0)
    if M is None:
        return None
    inl = inl.ravel().astype(bool)
    scale = float(np.hypot(M[0, 0], M[1, 0]))
    rot = float(np.degrees(np.arctan2(M[1, 0], M[0, 0])))
    d = dst[inl] - src[inl]
    return {
        "matches": int(len(good)),
        "inliers": int(inl.sum()),
        "scale": round(scale, 5),
        "rot_deg": round(rot, 4),
        "tx": round(float(M[0, 2]), 2),
        "ty": round(float(M[1, 2]), 2),
        "median_shift_px": [round(float(np.median(d[:, 0])), 2), round(float(np.median(d[:, 1])), 2)],
        "p90_shift_px": round(float(np.percentile(np.linalg.norm(d, axis=1), 90)), 2),
        "M": M.tolist(),
    }


def main():
    master_p, layer_p, out_p = sys.argv[1:4]
    master = load_rgba(master_p)
    layer = load_rgba(layer_p)
    rep = {"layer": layer_p, "master_size": [master.shape[1], master.shape[0]], "layer_size": [layer.shape[1], layer.shape[0]]}
    if layer.shape[:2] != master.shape[:2]:
        rep["resized"] = True
        layer = np.array(Image.fromarray(layer).resize((master.shape[1], master.shape[0]), Image.LANCZOS))
    a = layer[..., 3]
    ys, xs = np.where(a > 16)
    rep["alpha"] = {
        "opaque_frac": round(float((a >= 240).mean()), 4),
        "semi_frac": round(float(((a > 16) & (a < 240)).mean()), 4),
        "stray_frac": round(float(((a > 0) & (a <= 16)).mean()), 4),
        "bbox": [int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())] if len(xs) else None,
    }
    # is the "transparent" area really transparent, or a painted backdrop?
    corners = [a[:40, :40].mean(), a[:40, -40:].mean(), a[-40:, :40].mean(), a[-40:, -40:].mean()]
    rep["corner_alpha_mean"] = [round(float(c), 1) for c in corners]
    sim = estimate_similarity(master, layer)
    if sim:
        M = np.array(sim.pop("M"), dtype=np.float32)
        rep["registration"] = sim
    else:
        rep["registration"] = None
    # how much of the layer reproduces the master as-is
    both = (a >= 240) & (master[..., 3] >= 240)
    diff = np.abs(layer[..., :3].astype(np.int16) - master[..., :3].astype(np.int16)).max(axis=2)
    if both.sum():
        rep["same_as_master"] = {
            "both_opaque_frac_of_layer": round(float(both.sum() / max(1, (a >= 240).sum())), 4),
            "frac_diff_le_12": round(float((diff[both] <= 12).mean()), 4),
            "frac_diff_le_30": round(float((diff[both] <= 30).mean()), 4),
            "mean_abs_diff": round(float(diff[both].mean()), 2),
        }
    outside = (a >= 240) & (master[..., 3] < 16)
    rep["opaque_outside_master_frac_of_layer"] = round(float(outside.sum() / max(1, (a >= 240).sum())), 4)
    prev = Image.fromarray(over_gray(layer, 70))
    prev = prev.resize((prev.width // 2, prev.height // 2), Image.LANCZOS)
    prev.save(out_p, quality=88)
    print(json.dumps(rep, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
