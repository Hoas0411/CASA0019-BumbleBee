"""The grey conversion the recogniser uses: the red channel, stretched so that the darkest 2 % and brightest 2 % of the image
map to 0 and 255. The app applies exactly this to every analysed camera frame (src/input-prep.js) and tools/target/compile.py
applies it to every target image, so a target and a live frame of the same model look alike to the detector even when the
phone's exposure or tone mapping changes (on the painted model the red channel gave the most features and found it in every photo test).

    from grey import red_stretch;  grey3 = red_stretch(bgr_image)      # three identical channels, uint8
"""
import numpy as np, cv2

LOW, HIGH = 0.02, 0.98

def stretch_limits(red):
    """Smallest level at which the cumulative pixel share reaches 2 % / 98 % (same definition as the JavaScript)."""
    hist = np.bincount(red.ravel(), minlength=256).cumsum(); n = red.size
    lo = int(np.searchsorted(hist, LOW * n, side='left')); hi = int(np.searchsorted(hist, HIGH * n, side='left'))
    return lo, hi

def red_stretch(bgr):
    red = bgr[..., 2]
    lo, hi = stretch_limits(red)
    lut = np.clip(np.rint((np.arange(256) - lo) * 255.0 / max(hi - lo, 1)), 0, 255).astype(np.uint8)
    grey = lut[red]
    return cv2.merge([grey, grey, grey])
