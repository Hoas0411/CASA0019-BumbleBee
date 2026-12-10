import test from 'node:test';
import assert from 'node:assert/strict';
import { BEE_SPECIES, BEE_AREAS, BEE_MODEL_SITES, AREA_BY_ID, SPECIES_BY_ID, BEE_SOURCE, pageLink, inSeason, speciesInSeason, renderRecords, renderRecordsBody, siteStates, MONTH_NAMES } from '../src/bee-records.js';
import { MODEL_SPEC } from '../src/model-spec.js';

const inRing = ([x, z], ring) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [x1, z1] = ring[i], [x2, z2] = ring[j]; if ((z1 > z) !== (z2 > z) && x < (x2 - x1) * (z - z1) / (z2 - z1) + x1) c = !c; } return c; };

test('every species and area refers to existing entries, and the pages are the report pages 79-81', () => {
  assert.equal(BEE_SPECIES.length, 3);
  for (const s of BEE_SPECIES) {
    assert.ok(s.common && s.latin && s.habitat && s.status && s.seasonText);
    assert.ok(s.page >= 79 && s.page <= 81, `${s.id} page ${s.page}`);
    assert.ok(s.months.length && s.months.every(m => m >= 1 && m <= 12));
    for (const id of s.areas) { assert.ok(AREA_BY_ID[id], `${s.id} -> ${id}`); assert.ok(AREA_BY_ID[id].species.includes(s.id), `${id} lists ${s.id}`); }
  }
  for (const a of BEE_AREAS) for (const sp of a.species) assert.ok(SPECIES_BY_ID[sp].areas.includes(a.id), `${sp} lists ${a.id}`);
});

test('the species facts follow the report', () => {
  const [humilis, pilipes, hattorfiana] = [SPECIES_BY_ID.humilis, SPECIES_BY_ID.pilipes, SPECIES_BY_ID.hattorfiana];
  assert.equal(humilis.latin, 'Bombus humilis'); assert.equal(pilipes.latin, 'Andrena pilipes'); assert.equal(hattorfiana.latin, 'Andrena hattorfiana');
  assert.deepEqual([...humilis.months], [4, 5, 6, 7, 8, 9]);          // April-September
  assert.deepEqual([...pilipes.months], [4, 5, 6, 7, 8]);              // April-May and June-August
  assert.deepEqual([...hattorfiana.months], [6, 7, 8]);                // June to mid-August
  assert.deepEqual([...humilis.areas].sort(), ['carpenters', 'f03', 'northwall']);
  assert.deepEqual([...hattorfiana.areas].sort(), ['greenway', 'sidings']);   // only the Greenway / Sidings Street Loop Road
  assert.match(hattorfiana.status + hattorfiana.habitat, /Knautia arvensis/);
  assert.equal(pageLink(80), `${BEE_SOURCE.url}#page=80`);
});

test('December is outside the season of all three species, July is not', () => {
  assert.equal(speciesInSeason(12).length, 0);
  assert.equal(speciesInSeason(7).length, 3);
  assert.equal(inSeason(SPECIES_BY_ID.humilis, 9), true); assert.equal(inSeason(SPECIES_BY_ID.humilis, 10), false);
  const december = renderRecords({ month: 12 }), july = renderRecords({ month: 7 });
  assert.match(december, /outside the typical flight season of all three species/);
  assert.match(december, /simulated scenario/);
  assert.doesNotMatch(july, /outside the typical flight season of all three/);
  assert.match(july, /not counts or live flights/);
});

test('the dialog keeps the caveats: areas are not GPS points, pins are approximate, no bee counts', () => {
  const html = renderRecords({ month: 12 });
  assert.match(html, /not GPS points/); assert.match(html, /approximate/); assert.match(html, /does not count bees/);
  assert.match(html, /page=79/); assert.match(html, /page=81/);
  assert.equal((html.match(/class="rec-card"/g) || []).length, 3);
  const focused = renderRecords({ month: 12, focus: 'sidings' });
  assert.match(focused, /<h2>Sidings Street · Loop Road<\/h2>/);
  assert.ok(focused.indexOf('Black Mining Bee') < focused.indexOf('Brown-banded Carder Bee'), 'species recorded at the tapped area come first');
});

const sitePoints = site => site.kind === 'strip'
  ? [[site.x, site.z], [site.x - site.length / 2, site.z], [site.x + site.length / 2, site.z]]
  : site.kind === 'arrow' ? [[site.x, site.z], [site.x, site.z + site.length / 2 * .8]] : [[site.x, site.z]];

test('every marker belongs to a place, and only places with a marker are marked as placed', () => {
  const placed = BEE_AREAS.filter(a => a.placed).map(a => a.id).sort();
  assert.deepEqual(placed, BEE_MODEL_SITES.map(p => p.id).sort());
  for (const a of BEE_AREAS) assert.equal(a.placed, !!a.marker, `${a.id} marker flag`);
  assert.deepEqual(Object.fromEntries(BEE_MODEL_SITES.map(p => [p.id, p.kind])), { carpenters: 'pin', sidings: 'pin', greenway: 'strip', northwall: 'arrow' });
  for (const a of BEE_AREAS) assert.equal(a.marker, a.id in { carpenters: 1, sidings: 1, greenway: 1, northwall: 1 } ? BEE_MODEL_SITES.find(s => s.id === a.id).kind : null, `${a.id} marker kind matches the site`);
  // places the report names but does not locate are not drawn
  assert.equal(AREA_BY_ID.f03.marker, null); assert.equal(AREA_BY_ID.fantasticology.marker, null);
});

test('every marker sits on open ground of the print (not in a building, the water or the stadium bowl), except the lock pin which sits on the print’s bridge', () => {
  const { stadium } = MODEL_SPEC, half = { w: MODEL_SPEC.footprint.w / 2, d: MODEL_SPEC.footprint.d / 2 };
  for (const site of BEE_MODEL_SITES) {
    const margin = site.kind === 'pin' ? site.radius * .5 : 0;
    for (const [x, z] of sitePoints(site)) {
      assert.ok(Math.abs(x) < half.w - margin && Math.abs(z) < half.d - margin, `${site.id} (${x},${z}) is inside the footprint`);
      for (const block of MODEL_SPEC.blocks) for (const layer of block.layers) for (const poly of layer.polys) assert.ok(!inRing([x, z], poly.ring), `${site.id} is not inside a building`);
      for (const water of MODEL_SPEC.water) for (const poly of water.polys) assert.ok(!inRing([x, z], poly.ring), `${site.id} is not in the water`);
      const dx = (x - stadium.centre[0]) / stadium.a, dz = (z - stadium.centre[1]) / stadium.b;
      assert.ok(dx * dx + dz * dz > 1, `${site.id} is not inside the stadium bowl`);
    }
  }
});

test('Carpenters Lock is on the print’s bridge at the head of Stadium Island, about 100 m north of the stadium (Wikipedia, Canal & River Trust)', () => {
  const lock = BEE_MODEL_SITES.find(s => s.id === 'carpenters');
  // the bridge over the narrow waterway at the head of the stadium island: the only bridge centred north of the stadium and near the
  // channel gap
  const centroid = ring => ring.reduce((c, [x, z]) => [c[0] + x / ring.length, c[1] + z / ring.length], [0, 0]);
  const bridge = MODEL_SPEC.bridges.map(b => centroid(b.polys[0].ring)).find(([x, z]) => Math.abs(x + 0.16) < 0.3 && Math.abs(z + 0.54) < 0.3);
  assert.ok(bridge, 'the print has a bridge at the head of the island');
  assert.ok(Math.hypot(lock.x - bridge[0], lock.z - bridge[1]) < 0.25, 'the pin sits on that bridge');
  const st = MODEL_SPEC.stadium, north = (lock.z - st.centre[1]) * 46;   // metres north of the stadium centre (1 unit = 46 m)
  assert.ok(north > st.b * 46 * 0.7 && north < st.b * 46 + 150, `the lock is just north of the bowl (${Math.round(north)} m from the centre)`);
});

test('the other markers follow their sources: Sidings Street is behind the stadium on the Greenway side, the Greenway strip is on the south edge, Northwall points north', () => {
  const st = MODEL_SPEC.stadium.centre, sid = BEE_MODEL_SITES.find(p => p.id === 'sidings'), gw = BEE_MODEL_SITES.find(p => p.id === 'greenway'), nw = BEE_MODEL_SITES.find(p => p.id === 'northwall');
  assert.ok(sid.z < st[1] && Math.hypot(sid.x - st[0], sid.z - st[1]) < 5, 'Sidings Street pin is south of the stadium centre and within about 230 m of it');
  assert.ok(gw.z < sid.z && gw.z < -MODEL_SPEC.footprint.d / 2 + 1, 'the Greenway strip is at the southern edge, beyond the Sidings pin');
  assert.ok(nw.z > MODEL_SPEC.footprint.d / 2 - 2.5 && nw.z > 0, 'the Northwall arrow is at the northern edge');
});

test('every place says why it is (not) drawn and gives its sources; links are https', () => {
  for (const a of BEE_AREAS) {
    assert.ok(a.where.length > 20 && a.basis.length > 40, a.id);
    for (const [label, url] of a.links) { assert.match(url, /^https:\/\//); assert.ok(label.length > 3); }
  }
  for (const id of ['carpenters', 'sidings', 'greenway', 'northwall']) assert.ok(AREA_BY_ID[id].links.length >= 1, `${id} has a source link`);
  const html = renderRecords({ month: 7, focus: 'carpenters' });
  assert.match(html, /Why it is drawn here/); assert.match(html, /canalrivertrust\.org\.uk/);
  assert.match(renderRecords({ month: 7, focus: 'f03' }), /Why it is not drawn/);
  const all = renderRecords({ month: 7 });
  assert.match(all, /The six places/); assert.match(all, /only “F03 Bridge Meadows” could not be located/);
  assert.match(all, /Fantasticology meadow/);
  assert.doesNotMatch(all + html, /Fantastically/);
});

test('plants per species follow the report (pages 79-81)', () => {
  const names = id => SPECIES_BY_ID[id].plants.map(p => `${p.latin}`);
  assert.deepEqual(names('humilis'), ['Fabaceae', 'Lamiaceae', 'Scrophulariaceae', 'Trifolium', 'Asteraceae']);   // pea, mint, figwort families; clovers and daisies in lawns
  assert.deepEqual(names('pilipes'), ['Prunus spinosa', 'Salix', 'Rubus fruticosus', 'Heracleum sphondylium']);   // blackthorn, willows, bramble, hogweed
  assert.deepEqual(names('hattorfiana'), ['Knautia arvensis', 'Pastinaca sativa', 'Trifolium', 'Crepis capillaris']);
  assert.equal(SPECIES_BY_ID.hattorfiana.plants[0].name, 'Field Scabious'); assert.equal(SPECIES_BY_ID.hattorfiana.plants[0].role, 'pollen');
  for (const sp of BEE_SPECIES) for (const p of sp.plants) assert.ok(p.name && p.latin && p.role, `${sp.id} plant`);
});

test('siteStates: a species only keeps its own places, and a marker is dimmed when no shown species is in season', () => {
  const ids = st => Object.keys(st).filter(k => st[k].visible).sort();
  assert.deepEqual(ids(siteStates({ month: 7 })), ['carpenters', 'greenway', 'northwall', 'sidings']);
  assert.deepEqual(ids(siteStates({ month: 7, species: 'humilis' })), ['carpenters', 'northwall']);      // F03 has no marker (not drawn)
  assert.deepEqual(ids(siteStates({ month: 7, species: 'pilipes' })), ['greenway', 'sidings']);
  assert.deepEqual(ids(siteStates({ month: 7, species: 'hattorfiana' })), ['greenway', 'sidings']);
  assert.ok(Object.values(siteStates({ month: 12 })).every(s => s.visible && !s.inSeason), 'December: all dimmed');
  assert.ok(Object.values(siteStates({ month: 7 })).every(s => s.inSeason), 'July: none dimmed');
  const april = siteStates({ month: 4 }), aprilScabious = siteStates({ month: 4, species: 'hattorfiana' });
  assert.equal(april.greenway.inSeason, true, 'April: the Black Mining Bee flies at the Greenway');
  assert.equal(aprilScabious.greenway.inSeason, false, 'April: the Large Scabious Mining Bee does not yet');
  assert.equal(siteStates({ month: 10, species: 'humilis' }).carpenters.inSeason, false, 'October is after the Brown-banded Carder Bee season');
  assert.equal(siteStates({ month: 9, species: 'humilis' }).carpenters.inSeason, true);
});

test('the dialog has a month slider and species chips; choosing a species shows one card with its plants and the right season wording', () => {
  const all = renderRecords({ month: 7, today: 12 });
  assert.match(all, /<input id="rec-month" type="range" min="1" max="12"/);
  assert.equal((all.match(/data-rec-species=/g) || []).length, 4, 'All three + 3 species');
  assert.equal((all.match(/class="rec-card"/g) || []).length, 3);
  assert.match(all, /You chose July; today is December/); assert.match(all, /typical ones, not what is flying now/);
  assert.doesNotMatch(renderRecords({ month: 12, today: 12 }), /You chose/);
  const one = renderRecords({ month: 7, species: 'humilis' });
  assert.equal((one.match(/class="rec-card"/g) || []).length, 1);
  assert.match(one, /Fabaceae/); assert.match(one, /Scrophulariaceae/); assert.match(one, /favoured plant family/);
  assert.match(one, /Brown-banded Carder Bee is in its typical flight season in July/);
  assert.doesNotMatch(one, /class="rec-card"[^>]*><h3>Black Mining Bee/);
  assert.match(one, /aria-pressed="true">Brown-banded Carder Bee/);
  const scabious = renderRecords({ month: 12, species: 'hattorfiana' });
  assert.match(scabious, /Field Scabious/); assert.match(scabious, /main pollen source/);
  assert.match(scabious, /December is outside the typical flight season of the Large Scabious Mining Bee/);
  assert.match(scabious, /dimmed marker/);
  // single-place view: month slider only, no chips, species ordered by relevance
  const place = renderRecords({ month: 7, focus: 'greenway', species: 'humilis' });
  assert.doesNotMatch(place, /data-rec-species/); assert.match(place, /id="rec-month"/);
  assert.equal((place.match(/class="rec-card"/g) || []).length, 3);
  // the dynamic part alone can be redrawn without the slider being replaced
  const body = renderRecordsBody({ month: 5, species: 'pilipes', today: 12 });
  assert.doesNotMatch(body, /id="rec-month"/); assert.match(body, /Prunus spinosa/);
  for (let m = 1; m <= 12; m++) assert.match(renderRecords({ month: m }), new RegExp(`<output id="rec-month-value">${MONTH_NAMES[m - 1]}</output>`));
});
