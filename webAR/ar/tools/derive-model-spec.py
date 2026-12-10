#!/usr/bin/env python3
"""Derive a compact description of the printed maquette (src/model-spec.js) from the STL.
The STL is rasterised top-down into a height map; flat plateaus become extruded footprints, the sloped bowl and the
oval mound become radial profiles, lowered areas become water channels. Park frame: x=(X-73.369568)/10 cm,
z=-(Y-76.08696)/10 cm, y=Z/10 cm (identical to the scene's STL mapping).  Usage: python3 tools/derive-model-spec.py"""
import base64, json, re, struct, sys, os
import numpy as np
import cv2
from scipy import ndimage as ndi
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = open(os.path.join(ROOT, 'src/model-data.js')).read()
raw = base64.b64decode(re.search(r"'([A-Za-z0-9+/=]+)'", src).group(1))
n = struct.unpack('<I', raw[80:84])[0]
tri = np.frombuffer(raw[84:84 + n * 50], dtype=np.dtype([('n', '<3f4'), ('v', '<9f4'), ('a', '<u2')]))
V = tri['v'].reshape(-1, 3, 3).astype(float)
RES = 0.25  # mm per pixel
Wp, Hp = int(146.74 / RES) + 2, int(152.18 / RES) + 2
hm = np.full((Hp, Wp), -1.0, dtype=np.float32)
for t in V:
    p = t[:, :2] / RES; z = t[:, 2]
    x0, x1 = int(np.floor(p[:, 0].min())), int(np.ceil(p[:, 0].max())); y0, y1 = int(np.floor(p[:, 1].min())), int(np.ceil(p[:, 1].max()))
    A = np.array([[p[0, 0] - p[2, 0], p[1, 0] - p[2, 0]], [p[0, 1] - p[2, 1], p[1, 1] - p[2, 1]]])
    if abs(np.linalg.det(A)) < 1e-9: continue
    xs, ys = np.meshgrid(np.arange(max(x0, 0), min(x1, Wp - 1) + 1), np.arange(max(y0, 0), min(y1, Hp - 1) + 1))
    l = np.linalg.inv(A) @ np.stack([xs.ravel() + .5 - p[2, 0], ys.ravel() + .5 - p[2, 1]])
    l3 = 1 - l[0] - l[1]; m = (l[0] >= -1e-6) & (l[1] >= -1e-6) & (l3 >= -1e-6)
    zz = l[0] * z[0] + l[1] * z[1] + l3 * z[2]
    yy, xx = ys.ravel()[m], xs.ravel()[m]
    hm[yy, xx] = np.maximum(hm[yy, xx], zz[m])
valid = hm >= 0
# grow validity by one pixel to fill rasterisation cracks
hm = np.where(valid, hm, ndi.maximum_filter(hm, 3)); valid = hm >= 0

def park(px, py):  # pixel -> park cm
    X = (px + .5) * RES; Y = (py + .5) * RES
    return [round((X - 73.369568) / 10, 3), round(-(Y - 76.08696) / 10, 3)]

def polygons(mask, eps_mm=0.3, min_area_mm2=3.0):
    """Outer rings with holes as park-frame polygons."""
    m = (mask.astype(np.uint8)) * 255
    cs, hier = cv2.findContours(m, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    out = []; 
    if hier is None: return out
    hier = hier[0]
    for i, c in enumerate(cs):
        if hier[i][3] != -1: continue
        area = cv2.contourArea(c) * RES * RES
        if area < min_area_mm2: continue
        ring = cv2.approxPolyDP(c, eps_mm / RES, True)[:, 0, :]
        holes = []
        j = hier[i][2]
        while j != -1:
            if cv2.contourArea(cs[j]) * RES * RES >= min_area_mm2:
                holes.append([park(*p) for p in cv2.approxPolyDP(cs[j], eps_mm / RES, True)[:, 0, :]])
            j = hier[j][0]
        out.append({'ring': [park(*p) for p in ring], 'holes': holes})
    return out

GROUND = 6.0
raised = valid & (hm > GROUND + 0.45)
lab, nl = ndi.label(ndi.binary_dilation(raised, iterations=2) & valid & (hm > GROUND + 0.1))
comps = []
for i in range(1, nl + 1):
    m = (lab == i) & raised
    if m.sum() * RES * RES < 8: continue
    ys, xs = np.where(m)
    comps.append(dict(id=i, mask=m, area=m.sum() * RES * RES, cx=(xs.mean() + .5) * RES, cy=(ys.mean() + .5) * RES,
                      x0=xs.min() * RES, x1=(xs.max() + 1) * RES, y0=ys.min() * RES, y1=(ys.max() + 1) * RES, zmax=hm[m].max(), zmin=hm[m].min()))
spec = dict(footprint=dict(w=round(146.739 / 10, 3), d=round(152.174 / 10, 3)), ground=GROUND / 10, blocks=[], bridges=[], water=[], stadium=None, mound=None, tower=None)

def radial_profile(mask, cx, cy, a, b, ang, bins=14):
    ys, xs = np.where(mask); px = (xs + .5) * RES - cx; py = (ys + .5) * RES - cy
    ca, sa = np.cos(ang), np.sin(ang)
    u = (px * ca + py * sa) / a; v = (-px * sa + py * ca) / b
    rho = np.hypot(u, v); z = hm[ys, xs]
    prof = []
    for k in range(bins):
        lo, hi = k / bins * 1.05, (k + 1) / bins * 1.05
        s = (rho >= lo) & (rho < hi)
        prof.append([round((lo + hi) / 2, 3), round(float(np.mean(z[s])) / 10, 3) if s.any() else None])
    # fill gaps
    for k in range(bins):
        if prof[k][1] is None: prof[k][1] = prof[k - 1][1] if k else GROUND / 10
    return prof

def pca_axes(mask):
    ys, xs = np.where(mask); pts = np.stack([xs, ys], 1) * RES
    c = pts.mean(0); w, v = np.linalg.eigh(np.cov((pts - c).T))
    ang = float(np.arctan2(v[1, 1], v[0, 1])); proj = (pts - c) @ v
    return c, ang, float(np.abs(proj[:, 1]).max()), float(np.abs(proj[:, 0]).max())

for c in sorted(comps, key=lambda c: -c['area']):
    m = c['mask']
    tag = None
    if c['area'] > 1500 and c['zmax'] < 16 and c['x1'] - c['x0'] > 45:
        tag = 'stadium'
    elif 300 < c['area'] < 800 and c['zmin'] < 9 and c['zmax'] < 14.5 and (c['x1'] - c['x0']) > 28 and (c['y1'] - c['y0']) < 22:
        tag = 'mound'
    elif c['zmax'] > 27: tag = 'tower'
    elif c['zmax'] < 7.2: tag = 'bridge'
    else: tag = 'block'
    if tag == 'stadium':
        cx, cy = (c['x0'] + c['x1']) / 2, (c['y0'] + c['y1']) / 2; a, b = (c['x1'] - c['x0']) / 2, (c['y1'] - c['y0']) / 2
        spec['stadium'] = dict(centre=[round((cx - 73.369568) / 10, 3), round(-(cy - 76.08696) / 10, 3)], a=round(a / 10, 3), b=round(b / 10, 3),
                               profile=radial_profile(m, cx, cy, a, b, 0.0))
    elif tag == 'mound':
        (cx, cy), ang, a, b = pca_axes(m)
        # make the long axis 'a'
        c0 = np.array([cx, cy])
        spec['mound'] = dict(centre=[round((cx - 73.369568) / 10, 3), round(-(cy - 76.08696) / 10, 3)], a=round(a / 10, 3), b=round(b / 10, 3), angle=round(-ang, 4),
                             profile=radial_profile(m, cx, cy, a, b, ang))
    elif tag == 'tower':
        ys, xs = np.where(m); cx, cy = (xs.mean() + .5) * RES, (ys.mean() + .5) * RES
        spec['tower'] = dict(centre=[round((cx - 73.369568) / 10, 3), round(-(cy - 76.08696) / 10, 3)], r=round(max(c['x1'] - c['x0'], c['y1'] - c['y0']) / 20, 3), h=round(c['zmax'] / 10, 3))
    elif tag == 'bridge':
        spec['bridges'].append(dict(h=round((c['zmax'] - GROUND) / 10, 3), polys=polygons(m, 0.3, 3)))
    else:
        levels = sorted({round(float(v) * 5) / 5 for v in hm[m]})
        # keep plateau levels covering a meaningful area
        keep = [L for L in levels if ((np.abs(hm - L) < 0.12) & m).sum() * RES * RES > 12]
        if not keep: keep = [round(float(c['zmax']), 1)]
        layers = []
        for L in keep:
            mm = m & (hm >= L - 0.2)
            ps = polygons(mm, 0.3, 4)
            if ps: layers.append(dict(h=round(L / 10, 3), polys=ps))
        spec['blocks'].append(dict(zmax=round(c['zmax'] / 10, 3), centre=[round((c['cx'] - 73.369568) / 10, 3), round(-(c['cy'] - 76.08696) / 10, 3)], layers=layers))
# water: lowered areas
low = valid & (hm < GROUND - 0.15)
for L, name in ((3.3, 'deep'), (5.3, 'shallow')):
    mm = low & (np.abs(hm - L) < 0.2)
    ps = polygons(mm, 0.35, 20)
    if ps: spec['water'].append(dict(level=round(L / 10, 3), kind=name, polys=ps))
spec['blocks'].sort(key=lambda b: b['centre'][1])
js = '// Generated by tools/derive-model-spec.py from the printed STL. Park frame, centimetres.\nexport const MODEL_SPEC = ' + json.dumps(spec, separators=(',', ':'), default=float) + ';\n'
open(os.path.join(ROOT, 'src/model-spec.js'), 'w').write(js)
print('blocks', len(spec['blocks']), 'bridges', len(spec['bridges']), 'water', [(w['kind'], len(w['polys'])) for w in spec['water']], 'stadium', bool(spec['stadium']), 'mound', bool(spec['mound']), 'tower', bool(spec['tower']), 'bytes', len(js))
for b in spec['blocks']: print(' block', [float(x) for x in b['centre']], 'zmax', b['zmax'], 'layers', [(l['h'], len(l['polys']), [len(p['ring']) for p in l['polys']]) for l in b['layers']])
print(' stadium', spec['stadium'] and (spec['stadium']['centre'], spec['stadium']['a'], spec['stadium']['b'], [p[1] for p in spec['stadium']['profile']]))
print(' mound', spec['mound'] and (spec['mound']['centre'], spec['mound']['a'], spec['mound']['b'], spec['mound']['angle'], [p[1] for p in spec['mound']['profile']]))
print(' tower', spec['tower'])
