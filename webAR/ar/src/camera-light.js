// A restrained colour cue from the camera image, not a physical light estimate. Pixels are sampled locally and discarded; no frame is saved
// or uploaded.
export const NEUTRAL_CAMERA_LIGHT = Object.freeze({ brightness: 1, warmth: 0 });
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

export function estimateCameraLight(pixels) {
  let red = 0, green = 0, blue = 0, weight = 0, usable = 0;
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3] < 230) continue;
    const r = pixels[i] / 255, g = pixels[i + 1] / 255, b = pixels[i + 2] / 255;
    const luminance = .2126 * r + .7152 * g + .0722 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    // Exclude the black marker, clipped highlights and strongly coloured objects.
    if (luminance < .10 || luminance > .93 || chroma > .50) continue;
    const w = Math.max(.15, 1 - chroma * 1.6);
    red += r * w; green += g * w; blue += b * w; weight += w; usable++;
  }
  if (usable < Math.max(8, pixels.length / 4 * .08) || weight === 0) return { ...NEUTRAL_CAMERA_LIGHT };
  red /= weight; green /= weight; blue /= weight;
  const luminance = .2126 * red + .7152 * green + .0722 * blue;
  return {
    brightness: clamp(1 + (luminance - .52) * .35, .86, 1.12),
    warmth: clamp((red - blue) * .65, -.16, .16),
  };
}

export function createCameraLightSampler(onLight, createCanvas = () => document.createElement('canvas')) {
  let enabled = true, canvas = null, context = null, nextSampleAt = 0;
  let current = { ...NEUTRAL_CAMERA_LIGHT };

  function neutral() {
    if (current.brightness !== 1 || current.warmth !== 0) {
      current = { ...NEUTRAL_CAMERA_LIGHT };
      onLight({ ...current });
    }
  }

  function reset() {
    neutral(); nextSampleAt = 0;
    if (canvas) { canvas.width = 1; canvas.height = 1; }
    canvas = context = null;
  }

  return {
    reset,
    setEnabled(value) { enabled = !!value; if (!enabled) reset(); else nextSampleAt = 0; },
    getEnabled() { return enabled; },
    update(video, now, tracking) {
      if (!enabled || !tracking || video?.readyState < 2 || !video?.videoWidth || !video?.videoHeight) {
        neutral(); return;
      }
      if (now < nextSampleAt) return;
      nextSampleAt = now + 1000;
      try {
        if (!canvas) {
          canvas = createCanvas(); canvas.width = 24; canvas.height = 18;
          context = canvas.getContext('2d', { willReadFrequently: true });
          if (!context) throw new Error('Small camera sampler unavailable');
        }
        context.drawImage(video, 0, 0, 24, 18);
        const pixels = context.getImageData(0, 0, 24, 18).data;
        context.clearRect(0, 0, 24, 18);
        const target = estimateCameraLight(pixels);
        // Slow changes also suppress the camera's auto-exposure/white-balance steps.
        current.brightness += (target.brightness - current.brightness) * .4;
        current.warmth += (target.warmth - current.warmth) * .4;
        onLight({ ...current });
      } catch {
        // A Safari canvas/readback error must never interrupt marker tracking.
        reset(); nextSampleAt = now + 5000;
      }
    },
  };
}
