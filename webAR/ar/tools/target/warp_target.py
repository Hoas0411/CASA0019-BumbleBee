#!/usr/bin/env python3
"""Oblique recognition targets: a target image as seen by a virtual pinhole camera that looks at the model from
`tilt` degrees to one side of its normal (tilt about the target's horizontal axis = the phone pitching up/down over the model; `yaw` about its
vertical axis), cut out of a flat fill so the matcher sees no fake corners. Writes <out>/w_<tilt>_<yaw>.png and <out>/warps.json with, for
each image, T = the homography from target pixels to warped pixels (both y down) and the warped size.

usage: warp_target.py out_dir "tilt:yaw,tilt:yaw,..."  [env SRC=tools/target/model_front.png  DIST=1.5 (camera distance in target widths)  LONGEST=720 (px of the copy's longest edge)]"""
import sys, os, json
import numpy as np, cv2

def rot(axis, a):
    c, s = np.cos(a), np.sin(a)
    return {'x': np.array([[1, 0, 0], [0, c, -s], [0, s, c]]), 'y': np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])}[axis]

def make(src, tilt, yaw, dist=1.5, longest=1200):
    """Returns (image, T) with T mapping target pixels to warped pixels."""
    H, W = src.shape[:2]
    R = rot('x', np.radians(tilt)) @ rot('y', np.radians(yaw))
    s = 1.0 / W                                                              # target width = 1 unit
    A = np.array([[s, 0, -W / 2 * s], [0, s, -H / 2 * s], [0, 0, 1]])        # target px -> plane units (centred, y down)
    F = dist * W
    Kv = np.array([[F, 0, 0], [0, F, 0], [0, 0, 1.]])
    G = Kv @ np.column_stack([R[:, 0], R[:, 1], [0, 0, dist]]) @ A           # target px -> virtual image px
    c = np.array([[0, 0, 1], [W, 0, 1], [W, H, 1], [0, H, 1.]]).T
    q = G @ c; q = (q[:2] / q[2]).T
    S = longest / max(np.linalg.norm(q[1] - q[0]), np.linalg.norm(q[2] - q[3]), np.linalg.norm(q[3] - q[0]), np.linalg.norm(q[2] - q[1]))
    G2 = np.diag([S, S, 1.]) @ G
    q2 = (G2 @ c); q2 = (q2[:2] / q2[2]).T
    off = q2.min(0)
    T = np.array([[1, 0, -off[0]], [0, 1, -off[1]], [0, 0, 1.]]) @ G2; T /= T[2, 2]
    size = tuple(int(v) for v in np.ceil(q2.max(0) - off))
    img = cv2.warpPerspective(src, T, size, flags=cv2.INTER_AREA, borderMode=cv2.BORDER_REPLICATE)
    mask = cv2.warpPerspective(np.full(src.shape[:2], 255, np.uint8), T, size, flags=cv2.INTER_NEAREST)
    mask = cv2.erode(mask, np.ones((3, 3), np.uint8))
    fill = np.empty_like(img); fill[:] = src.reshape(-1, 3).mean(0).astype(np.uint8)
    return np.where(mask[..., None] > 0, img, fill), T

if __name__ == '__main__':
    out = sys.argv[1]; os.makedirs(out, exist_ok=True)
    src = cv2.imread(os.environ.get('SRC', os.path.join(os.path.dirname(__file__), 'model_front.png')))
    dist = float(os.environ.get('DIST', 1.5)); meta = {}
    for spec in sys.argv[2].split(','):
        tl, yw = [float(v) for v in spec.split(':')]
        img, T = make(src, tl, yw, dist, longest=int(os.environ.get('LONGEST', 1200))); name = f'w_{int(tl)}_{int(yw)}'.replace('-', 'm')
        cv2.imwrite(f'{out}/{name}.png', img); meta[name] = dict(tilt=tl, yaw=yw, T=T.tolist(), size=[img.shape[1], img.shape[0]])
        print(name, img.shape[1], 'x', img.shape[0])
    json.dump(meta, open(f'{out}/warps.json', 'w'), indent=1)
