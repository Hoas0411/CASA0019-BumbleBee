import * as THREE from 'three';

/**
 * Procedural facade and roof textures for the park model, one tile per centimetre of the maquette.
 * The look follows the soft isometric toy-city illustration: warm cream walls, pastel accents (mint-teal glass, coral tile,
 * ochre, gold), slate ribbon windows, vertical ribs and stepped setbacks. Each style is a toy-scale take on a real park building:
 *
 *   bands   Here East: white floors with slate ribbon windows
 *   copper  Copper Box Arena: copper-pipe cladding under a coral roof
 *   cedar   Lee Valley VeloPark: cedar shiplap over a glazed concourse
 *   glass   Aquatics Centre and glass slabs: mint-teal glazing, cream wave roof
 *   fins    East Village: ochre pre-cast, gold window strips between ribs
 *   relief  East Village: cream pre-cast with carved relief panels
 *   sand    V&A East Museum: cream panels scored in pleated V lines
 *   hall    sports hall: pale membrane panels with a mint band
 */
export const seeded = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
export const hex = c => `#${c.toString(16).padStart(6, '0')}`;

export function canvasTexture(draw, size, { repeat = true, srgb = true } = {}) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
  draw(canvas.getContext('2d'), size);
  const tex = new THREE.CanvasTexture(canvas);
  if (repeat) tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** The illustration's palette: one place to retune the whole city. */
export const CITY = Object.freeze({
  cream: 0xf4ecda, creamDeep: 0xe9dcc0, peach: 0xeab28a, terracotta: 0xe0906d, coral: 0xe2765f, ochre: 0xe8b966, gold: 0xf2c866,
  mint: 0xa8d4c9, teal: 0x78b3ab, slate: 0x5f6e84, sky: 0xcfd8db, copper: 0xc98458, flag: 0xd9604c,
});

const GLASS_TOP = '#a9d6cd', GLASS_BOTTOM = '#8cc3ba';
function glass(g, x, y, w, h, top = GLASS_TOP, bottom = GLASS_BOTTOM) {
  const grad = g.createLinearGradient(x, y, x, y + h); grad.addColorStop(0, top); grad.addColorStop(1, bottom);
  g.fillStyle = grad; g.fillRect(x, y, w, h);
}
/** A glazed ribbon with fine mullions, used for the concourse level of the arenas. */
function glazedBand(g, s, y0, y1, step) {
  glass(g, 0, y0, s, y1 - y0);
  g.fillStyle = 'rgba(70,110,110,.30)'; for (let x = 0; x < s; x += step) g.fillRect(x, y0, 2, y1 - y0);
  g.fillStyle = 'rgba(95,80,60,.30)'; g.fillRect(0, y0, s, 3);
}

export const FACADES = {
  bands: s => canvasTexture((g, size) => {
    g.fillStyle = hex(CITY.cream); g.fillRect(0, 0, size, size);
    const rows = 8, rh = size / rows;
    for (let r = 0; r < rows; r++) {
      const y = r * rh;
      glass(g, 0, y + rh * .2, size, rh * .52, '#7d8a9e', '#56647b');                                  // slate ribbon window
      g.fillStyle = 'rgba(255,255,255,.22)'; g.fillRect(0, y + rh * .2, size, rh * .1);
      g.fillStyle = '#fffaf0'; g.fillRect(0, y + rh * .72, size, rh * .09);                              // pale sill
      g.fillStyle = 'rgba(160,140,105,.30)'; g.fillRect(0, y + rh * .81, size, rh * .05);
    }
    g.fillStyle = 'rgba(244,236,218,.92)'; for (let x = 0; x < size; x += size / 4) for (let r = 0; r < rows; r++) g.fillRect(x, r * rh + rh * .2, 5, rh * .52);   // piers
  }, s),
  copper: s => canvasTexture((g, size) => {
    g.fillStyle = '#e6a98a'; g.fillRect(0, 0, size, size);
    const pipes = 22, pw = size / pipes, h = size * .74;
    for (let i = 0; i < pipes; i++) {                                                                      // copper pipe cladding
      g.fillStyle = i % 2 ? 'rgba(190,105,70,.34)' : 'rgba(255,225,200,.30)'; g.fillRect(i * pw, 0, pw, h);
      g.fillStyle = 'rgba(255,240,225,.35)'; g.fillRect(i * pw, 0, 2, h);
    }
    g.fillStyle = 'rgba(150,80,50,.35)'; for (let r = 0; r <= 4; r++) g.fillRect(0, r * h / 4, size, 2);
    glazedBand(g, size, size * .76, size, size / 8);
  }, s),
  cedar: s => canvasTexture((g, size) => {
    g.fillStyle = '#dfb27c'; g.fillRect(0, 0, size, size);
    const boards = 22, bh = size * .8 / boards;
    for (let i = 0; i < boards; i++) {
      g.fillStyle = i % 2 ? 'rgba(170,105,45,.18)' : 'rgba(255,235,190,.22)'; g.fillRect(0, i * bh, size, bh);
      g.fillStyle = 'rgba(120,70,30,.40)'; g.fillRect(0, i * bh + bh - 2, size, 2);
      if (i % 5 === 2) { g.fillStyle = 'rgba(70,40,20,.50)'; for (let x = 8 + (i * 17) % 20; x < size; x += 36) g.fillRect(x, i * bh + 2, 9, 3); }    // vents
    }
    glazedBand(g, size, size * .82, size, size / 8);
  }, s),
  glass: s => canvasTexture((g, size) => {
    glass(g, 0, 0, size, size);
    g.fillStyle = 'rgba(55,105,105,.34)'; for (let x = 0; x < size; x += size / 8) g.fillRect(x, 0, 3, size);
    g.fillStyle = 'rgba(255,255,255,.30)'; for (let r = 1; r < 6; r++) g.fillRect(0, r * size / 6, size, 2);
    g.fillStyle = 'rgba(255,255,255,.20)'; g.beginPath(); g.moveTo(0, size); g.lineTo(size * .5, 0); g.lineTo(size * .72, 0); g.lineTo(size * .22, size); g.fill();
  }, s),
  fins: s => canvasTexture((g, size) => {
    g.fillStyle = '#e8b98b'; g.fillRect(0, 0, size, size);
    const cols = 6, cw = size / cols, rows = 9, rh = size / rows;
    for (let c = 0; c < cols; c++) {
      const x = c * cw;
      if (c % 3 === 1) {                                                                                   // gold window strip
        glass(g, x + cw * .1, 0, cw * .8, size, '#f7d982', '#e9b24d');
        g.fillStyle = 'rgba(120,75,25,.40)'; for (let r = 0; r <= rows; r++) g.fillRect(x + cw * .1, r * rh, cw * .8, 2);
        g.fillStyle = 'rgba(255,245,210,.55)'; g.fillRect(x + cw * .5 - 1, 0, 2, size);
      } else {                                                                                             // vertical ribs
        for (let k = 0; k < 4; k++) {
          g.fillStyle = k % 2 ? '#d99d70' : '#f2cda6'; g.fillRect(x + k * cw / 4, 0, cw / 4, size);
          g.fillStyle = 'rgba(255,240,220,.55)'; g.fillRect(x + k * cw / 4, 0, 2, size);
        }
      }
    }
    g.fillStyle = 'rgba(140,90,50,.28)'; for (let r = 0; r < rows; r++) g.fillRect(0, r * rh + rh - 2, size, 2);
  }, s),
  relief: s => canvasTexture((g, size) => {
    g.fillStyle = '#f4e8d2'; g.fillRect(0, 0, size, size);
    for (const x0 of [size * .1, size * .58]) {                                                            // recessed carved panels
      const w = size * .32, y0 = size * .06, h = size * .88;
      g.fillStyle = '#cdb28a'; g.fillRect(x0, y0, w, h);
      g.strokeStyle = 'rgba(250,236,206,.85)'; g.lineWidth = 2;
      for (let y = y0; y < y0 + h; y += 10) { g.beginPath(); g.moveTo(x0, y + 8); g.lineTo(x0 + w / 2, y); g.lineTo(x0 + w, y + 8); g.stroke(); }
      g.fillStyle = 'rgba(110,80,45,.40)'; g.fillRect(x0, y0, 3, h); g.fillRect(x0, y0, w, 3);
      g.fillStyle = 'rgba(255,248,230,.7)'; g.fillRect(x0 + w - 3, y0, 3, h);
    }
    g.fillStyle = 'rgba(150,125,90,.20)'; for (let r = 0; r < 9; r++) g.fillRect(0, r * size / 9 + size / 9 - 2, size, 2);
  }, s),
  sand: s => canvasTexture((g, size) => {
    g.fillStyle = '#f1e2c4'; g.fillRect(0, 0, size, size);
    const band = size / 4;
    for (let c = 0; c < 4; c++) {
      g.fillStyle = c % 2 ? 'rgba(190,140,90,.12)' : 'rgba(255,248,232,.22)'; g.fillRect(c * band, 0, band, size);
      g.strokeStyle = 'rgba(205,140,105,.45)'; g.lineWidth = 2;
      for (let y = 0; y < size; y += size / 8) { g.beginPath(); g.moveTo(c * band, y + (c % 2 ? 0 : size / 8)); g.lineTo(c * band + band, y + (c % 2 ? size / 8 : 0)); g.stroke(); }
    }
    g.fillStyle = 'rgba(150,110,70,.40)'; for (let c = 0; c <= 4; c++) g.fillRect(c * band, 0, 3, size);
    g.fillStyle = 'rgba(95,110,132,.75)'; g.fillRect(size * .08, size * .56, size * .1, size * .18); g.fillRect(size * .58, size * .3, size * .1, size * .18);   // slot windows
  }, s),
  hall: s => canvasTexture((g, size) => {
    g.fillStyle = '#f7f2e6'; g.fillRect(0, 0, size, size);
    g.fillStyle = 'rgba(160,145,120,.16)'; for (let x = 0; x < size; x += size / 10) g.fillRect(x, 0, 2, size);
    g.fillStyle = '#a8d4c9'; g.fillRect(0, size * .1, size, size * .1);
    glazedBand(g, size, size * .72, size * .92, size / 6);
  }, s),
};

/** Roof skins: coral ribbed tile, cream standing-seam wave, pale slate-blue flat roofs. */
const seamed = (base, line, step, vertical = true) => s => canvasTexture((g, size) => {
  g.fillStyle = base; g.fillRect(0, 0, size, size); g.fillStyle = line;
  for (let k = 0; k < size; k += step) vertical ? g.fillRect(k, 0, 2, size) : g.fillRect(0, k, size, 2);
}, s);
FACADES.roofCoral = s => canvasTexture((g, size) => {
  g.fillStyle = '#e07f69'; g.fillRect(0, 0, size, size);
  for (let k = 0; k < size; k += 16) { g.fillStyle = 'rgba(125,45,35,.34)'; g.fillRect(k, 0, 3, size); g.fillStyle = 'rgba(255,210,190,.30)'; g.fillRect(k + 3, 0, 2, size); }
}, s);
FACADES.roofWave = seamed('#f2ecdf', 'rgba(170,150,115,.32)', 16, false);
FACADES.roofSlate = s => canvasTexture((g, size) => {
  g.fillStyle = '#cfd8db'; g.fillRect(0, 0, size, size);
  g.fillStyle = 'rgba(120,135,145,.16)'; for (let k = 0; k < size; k += 64) { g.fillRect(k, 0, 2, size); g.fillRect(0, k, size, 2); }
}, s);

/** Fallback colours for when there is no canvas (unit tests), and the tint behind every texture. */
export const STYLES = {
  hereEast: { tex: 'bands', roofTex: 'roofSlate', wall: CITY.cream, roof: CITY.sky, band: CITY.ochre, bandH: 0.035, parapet: CITY.cream },
  copper:   { tex: 'copper', roofTex: 'roofCoral', wall: 0xe6a98a, roof: 0xe07f69, band: CITY.cream, parapet: CITY.cream, plant: 0xf7efdb, pipes: true },
  aquatics: { tex: 'glass', roofTex: 'roofWave', wall: CITY.mint, roof: 0xf2ecdf, band: CITY.peach, wave: true },
  mint:     { tex: 'glass', roofTex: 'roofSlate', wall: CITY.mint, roof: CITY.sky, band: CITY.cream, parapet: CITY.cream },
  village:  { tex: 'fins', wall: 0xe8b98b, roof: 0xedd0a6, band: CITY.cream, parapet: CITY.cream, tiers: [[0.8, 0.18], [0.6, 0.16]] },
  relief:   { tex: 'relief', wall: 0xf4e8d2, roof: 0xe9dcc0, band: CITY.peach, parapet: CITY.cream, tiers: [[0.84, 0.14]] },
  sand:     { tex: 'sand', wall: 0xf1e2c4, roof: 0xe6d2ae, band: CITY.peach, parapet: CITY.cream, tiers: [[0.8, 0.12], [0.58, 0.1]] },
  hall:     { tex: 'hall', roofTex: 'roofSlate', wall: 0xf7f2e6, roof: CITY.sky, band: CITY.mint, parapet: CITY.cream },
};

/**
 * Which real building each printed block stands for (best effort from the layout; north up, west left).
 * Change a name to restyle a block; the geometry always follows the printed footprint.
 */
export const BLOCK_STYLE = [
  'sand',      // 0  south-east: Stratford Waterfront / V&A East
  'aquatics',  // 1  beside the Orbit: London Aquatics Centre
  'village',   // 2  east edge, tallest: East Village (ochre tower with gold fins)
  'relief',    // 3  east edge, tall: East Village (cream tower with carved relief panels)
  'copper',    // 4  north-east, low hall by the water: Copper Box Arena
  'hall',      // 5  north-east, low hall: sports hall
  'hereEast',  // 6  north-west row: Here East
  'mint',      // 7  Here East: the glass slab
  'hereEast',  // 8  the long shed: broadcast centre (with its colourful gantry)
  'hereEast',  // 9  tall: Here East theatre / tower
  'hereEast',  // 10
];

/** Roof furniture per block: masts, air-conditioning boxes, a banded dome, a mint tank. */
export const BLOCK_ROOF = [
  [],                     // 0
  [],                     // 1  the wave roof is left bare
  ['mast', 'flag'],       // 2
  ['mast'],               // 3
  [],                     // 4  (light pipes)
  ['dome', 'drum'],       // 5
  ['ac'],                 // 6
  ['tank'],               // 7
  ['ac'],                 // 8
  ['mast', 'ac'],         // 9
  ['ac'],                 // 10
];
