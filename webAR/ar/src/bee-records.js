// Recorded bee areas in Queen Elizabeth Olympic Park.

export const BEE_SOURCE = Object.freeze({
  title: 'Queen Elizabeth Olympic Park Biodiversity Action Plan 2025-2030',
  url: 'https://www.queenelizabetholympicpark.co.uk/sites/default/files/attachments/QEOP_Biodiversity%20Action%20Plan%202025-2030%20web_0.pdf',
});
export const pageLink = page => `${BEE_SOURCE.url}#page=${page}`;

export const BEE_SPECIES = Object.freeze([
  Object.freeze({
    id: 'humilis', common: 'Brown-banded Carder Bee', latin: 'Bombus humilis', colour: '#c9953a',
    status: 'Widely recorded across the Park, with three named hotspots. One of 65 bee species on the Park’s list.',
    months: Object.freeze([4, 5, 6, 7, 8, 9]), seasonText: 'Usually on the wing April to September.',
    habitat: 'Long grass with a variety of perennial wildflowers. Favours plants of the pea, mint and figwort families; clovers and daisies in lawns help.',
    areas: Object.freeze(['f03', 'carpenters', 'northwall']), pages: '79-80', page: 79,
    plants: Object.freeze([
      Object.freeze({ name: 'Pea family', latin: 'Fabaceae', role: 'favoured' }),
      Object.freeze({ name: 'Mint family', latin: 'Lamiaceae', role: 'favoured' }),
      Object.freeze({ name: 'Figwort family', latin: 'Scrophulariaceae', role: 'favoured' }),
      Object.freeze({ name: 'Clovers', latin: 'Trifolium', role: 'lawn' }),
      Object.freeze({ name: 'Daisies', latin: 'Asteraceae', role: 'lawn' }),
    ]),
  }),
  Object.freeze({
    id: 'pilipes', common: 'Black Mining Bee', latin: 'Andrena pilipes', colour: '#6b5a7e',
    status: 'Sparse records, along the Greenway, the Sidings Street / Loop Road area and the Fantasticology meadow.',
    months: Object.freeze([4, 5, 6, 7, 8]), seasonText: 'Two generations a year: April-May and June-August.',
    habitat: 'Nests in cliffs and south-facing slopes; aggregate piles beside meadows are favoured. Visits blackthorn, willows, bramble and hogweed. Flowering scrub matters for the spring generation.',
    areas: Object.freeze(['greenway', 'sidings', 'fantasticology']), pages: '80-81', page: 80,
    plants: Object.freeze([
      Object.freeze({ name: 'Blackthorn', latin: 'Prunus spinosa', role: 'visits' }),
      Object.freeze({ name: 'Willows', latin: 'Salix', role: 'visits' }),
      Object.freeze({ name: 'Bramble', latin: 'Rubus fruticosus', role: 'visits' }),
      Object.freeze({ name: 'Hogweed', latin: 'Heracleum sphondylium', role: 'visits' }),
    ]),
  }),
  Object.freeze({
    id: 'hattorfiana', common: 'Large Scabious Mining Bee', latin: 'Andrena hattorfiana', colour: '#8f6fa8',
    status: 'Recorded only along the Greenway and the Sidings Street / Loop Road area, where large stands of Field Scabious (Knautia arvensis) grow.',
    months: Object.freeze([6, 7, 8]), seasonText: 'Flies from June to mid-August.',
    habitat: 'Nests in bare soil or short turf in open grassland, roadside verges and woodland edges on sandy or chalky soils. Field Scabious is its main pollen source; it also takes nectar from wild parsnip, clover and smooth hawk’s-beard.',
    areas: Object.freeze(['greenway', 'sidings']), pages: '81', page: 81,
    plants: Object.freeze([
      Object.freeze({ name: 'Field Scabious', latin: 'Knautia arvensis', role: 'pollen' }),
      Object.freeze({ name: 'Wild Parsnip', latin: 'Pastinaca sativa', role: 'nectar' }),
      Object.freeze({ name: 'Clover', latin: 'Trifolium', role: 'nectar' }),
      Object.freeze({ name: 'Smooth Hawk’s-beard', latin: 'Crepis capillaris', role: 'nectar' }),
    ]),
  }),
]);

const WIKI_LOCK = 'https://en.wikipedia.org/wiki/Carpenter%27s_Road_Lock';
const CRT_LOCK = 'https://canalrivertrust.org.uk/about-us/where-we-work/london-waterways/carpenters-road-lock/history-of-carpenters-road-lock';
const PARK_LOCK = 'https://queenelizabetholympicpark.co.uk/node/1346';
const PARK_NOTICE = 'https://www.queenelizabetholympicpark.co.uk/node/121';
const LONDONIST_GREENWAY = 'https://londonist.com/london/great-outdoors/huge-chunk-of-capital-ring-to-close-for-years';
const NORTHWALL_NOTE = 'https://diamondgeezer.blogspot.com/2020/04/northwall-road.html';
const NORTHWALL_PROJECT = 'https://www.yoursay.queenelizabetholympicpark.co.uk/northwall-road-rewilding-project';
const OSM_SIDINGS = 'https://www.openstreetmap.org/way/296034272/history/10';
const OSM_LOOP = 'https://www.openstreetmap.org/way/57869071/history/19';

/** `marker`: 'pin' | 'strip' | 'arrow' | null (named in the report but not located). */
export const BEE_AREAS = Object.freeze([
  Object.freeze({
    id: 'f03', name: 'F03 Bridge Meadows', species: ['humilis'], marker: null, placed: false,
    where: 'Named in the report as a Brown-banded Carder Bee hotspot. The report does not define “F03” or say where it is, so it is not drawn.',
    basis: 'The report names it only in the hotspot sentence on page 80; no other source consulted locates it.', links: Object.freeze([]), pages: '80',
  }),
  Object.freeze({
    id: 'carpenters', name: 'Carpenters Lock', species: ['humilis'], marker: 'pin', placed: true,
    where: 'Carpenters Road Lock, at the north tip of Stadium Island.',
    basis: 'The lock sits between the Waterworks River and the City Mill River, about 100 m north of the stadium, with a wide bridge over it leading to the stadium island. The print has a bridge at that spot (the head of the stadium island), so the pin sits on it. The Park describes the lock as being in the south of the Park, and the report places it in the South Park (page 66).',
    links: Object.freeze([['Wikipedia: Carpenter’s Road Lock', WIKI_LOCK], ['Canal & River Trust: history of the lock', CRT_LOCK], ['Park: the lock in the south of the Park', PARK_LOCK]]), pages: '80, 66',
  }),
  Object.freeze({
    id: 'northwall', name: 'Northwall Road', species: ['humilis'], marker: 'arrow', placed: true,
    where: 'A service road about 1 km long across the northern end of the Park, beside the A12. It lies beyond this model.',
    basis: 'The report puts Northwall Road in the North Park (page 42). The Park’s rewilding project describes it as a route from Waterden Road to the River Lea. The print covers only about 700 m around the Stadium, so the arrow points to where it lies instead of marking a spot.',
    links: Object.freeze([['Diamond Geezer: Northwall Road', NORTHWALL_NOTE], ['Park: Northwall Road rewilding project', NORTHWALL_PROJECT]]), pages: '80, 42',
  }),
  Object.freeze({
    id: 'greenway', name: 'Greenway', species: ['pilipes', 'hattorfiana'], marker: 'strip', placed: true,
    where: 'The raised path on the Northern Outfall Sewer embankment, along the southern side of the Park.',
    basis: 'The report places the Greenway inside the Park boundary and in the South Park (pages 17 and 32). The whole Greenway is a 7 km route, and only the stretch beside the Park is meant. The strip along the model’s southern edge shows direction only; the print may not reach the path itself.',
    links: Object.freeze([['Londonist: the Greenway runs along the southern side of the Park', LONDONIST_GREENWAY]]), pages: '80-81, 17, 32',
  }),
  Object.freeze({
    id: 'sidings', name: 'Sidings Street · Loop Road', species: ['pilipes', 'hattorfiana'], marker: 'pin', placed: true,
    where: 'The roads at the rear of the Stadium, on the side toward the Greenway.',
    basis: 'The Park calls Sidings Street the road at the rear of the London Stadium, and map edits for it refer to the area around the View Tube on the Greenway. Loop Road joins it. The pin is an area just behind the stadium bowl, not a street line.',
    links: Object.freeze([['Park: Sidings Street at the rear of the London Stadium', PARK_NOTICE], ['OpenStreetMap: Sidings Street edits', OSM_SIDINGS], ['OpenStreetMap: Loop Road', OSM_LOOP]]), pages: '80-81',
  }),
  Object.freeze({
    id: 'fantasticology', name: 'Fantasticology meadow', species: ['pilipes'], marker: null, placed: false,
    where: 'A planted meadow in the Park, beside the City Mill River. The report does not say which bank, so it is not drawn.',
    basis: 'The report mentions the meadow in a City Mill River passage (page 69) and shows it as a Park meadow in photo captions (pages 34, 37, 38). It gives no position. (The document’s “Fantastically” is spelled “Fantasticology” in the report.)',
    links: Object.freeze([]), pages: '81, 69',
  }),
]);

/** Markers drawn on the model (park frame). `kind` is the shape; the unit tests check they sit on open ground. */
export const BEE_MODEL_SITES = Object.freeze([
  // On the print's bridge at the head of Stadium Island (centre of the 4th bridge in MODEL_SPEC).
  Object.freeze({ id: 'carpenters', kind: 'pin', x: -0.16, z: -0.54, radius: 0.75, label: 'Carpenters Lock' }),
  Object.freeze({ id: 'sidings', kind: 'pin', x: 2.1, z: -5.65, radius: 1.2, label: 'Sidings St · Loop Rd area' }),
  // Direction only, along the southern edge of the print.
  Object.freeze({ id: 'greenway', kind: 'strip', x: 2.4, z: -7.2, length: 4, width: 0.8, label: 'Greenway · southern side' }),
  // Points north, beyond the print.
  Object.freeze({ id: 'northwall', kind: 'arrow', x: -3.7, z: 6.4, length: 1.7, width: 1.3, label: 'Northwall Rd → North Park' }),
]);
/** Kept for older callers: the same list. */
export const BEE_PIN_SITES = BEE_MODEL_SITES;

export const MARKER_NOTE = Object.freeze({
  pin: 'approximate area on the model', strip: 'direction strip on the model', arrow: 'arrow beyond the model', none: 'not placed',
});

export const AREA_BY_ID = Object.freeze(Object.fromEntries(BEE_AREAS.map(a => [a.id, a])));
export const SPECIES_BY_ID = Object.freeze(Object.fromEntries(BEE_SPECIES.map(s => [s.id, s])));
export const MONTH_NAMES = Object.freeze(['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']);

export const PLANT_ROLE = Object.freeze({
  favoured: 'favoured plant family', lawn: 'helps when allowed to grow in lawns', pollen: 'main pollen source', nectar: 'nectar', visits: 'visited',
});
export const currentMonth = () => new Date().getMonth() + 1;

export const inSeason = (species, month) => species.months.includes(month);
/** Number of the three species in their typical flight season in this month (1-12). */
export const speciesInSeason = month => BEE_SPECIES.filter(s => inSeason(s, month));

/**
 * Per model marker for the chosen month and species: `visible` (a record exists for that species)
 * and `inSeason` (a shown species recorded there is in its typical flight season). Not a bee count.
 */
export function siteStates({ month = currentMonth(), species = null } = {}) {
  const states = {};
  for (const site of BEE_MODEL_SITES) {
    const area = AREA_BY_ID[site.id], ids = species ? area.species.filter(id => id === species) : area.species;
    states[site.id] = { visible: ids.length > 0, inSeason: ids.some(id => inSeason(SPECIES_BY_ID[id], month)) };
  }
  return states;
}

const esc = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function monthStrip(species, month) {
  const cells = MONTH_NAMES.map((name, i) => {
    const on = species.months.includes(i + 1), now = month === i + 1;
    return `<span class="${on ? 'on' : ''}${now ? ' now' : ''}" title="${name}">${name[0]}</span>`;
  }).join('');
  const first = MONTH_NAMES[species.months[0] - 1], last = MONTH_NAMES[species.months[species.months.length - 1] - 1];
  return `<div class="rec-months" role="img" aria-label="Typical flight season: ${first} to ${last}">${cells}</div>`;
}

const sourceLinks = area => area.links && area.links.length
  ? `<p class="rec-sources">${area.links.map(([label, url]) => `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(label)}</a>`).join(' · ')}</p>` : '';

/** One line per named place: where it is and how it is shown on the model. */
function placesList() {
  const rows = BEE_AREAS.map(a => `<li><strong>${esc(a.name)}</strong> — ${esc(a.where)} <em>${esc(MARKER_NOTE[a.marker || 'none'])}</em></li>`).join('');
  return `<section class="rec-places"><h3>The six places and how sure we are</h3><ul>${rows}</ul><p class="rec-caveat">All six are within Queen Elizabeth Olympic Park, as far as the report and the sources linked on each place show; only “F03 Bridge Meadows” could not be located independently. Tap a marker on the model for the evidence.</p></section>`;
}

function plantsBlock(species, detailed) {
  if (!detailed) return `<dt>Plants it uses</dt><dd>${species.plants.map(p => esc(p.name)).join(', ')}</dd>`;
  const chips = species.plants.map(p => `<li class="rec-plant rec-plant-${p.role}"><strong>${esc(p.name)}</strong> <i>${esc(p.latin)}</i><small>${esc(PLANT_ROLE[p.role])}</small></li>`).join('');
  return `<dt>Plants it uses</dt><dd><ul class="rec-plants">${chips}</ul></dd>`;
}

function speciesCard(species, month, focusArea, detailed = false) {
  const areas = species.areas.map(id => AREA_BY_ID[id]).map(a => `<li${a.id === focusArea ? ' class="focus"' : ''}>${esc(a.name)} <em>${esc(MARKER_NOTE[a.marker || 'none'])}</em></li>`).join('');
  const now = inSeason(species, month) ? 'In its typical flight season this month.' : `Outside its typical flight season in ${MONTH_NAMES[month - 1]}.`;
  return `<article class="rec-card" style="--rec:${species.colour}"><h3>${esc(species.common)} <i>${esc(species.latin)}</i></h3><p>${esc(species.status)}</p>${monthStrip(species, month)}<p class="rec-season">${esc(species.seasonText)} <strong>${now}</strong></p><dl><dt>Recorded at</dt><dd><ul>${areas}</ul></dd>${plantsBlock(species, detailed)}<dt>Habitat needs</dt><dd>${esc(species.habitat)}</dd></dl><a class="rec-source" href="${pageLink(species.page)}" target="_blank" rel="noopener">Report page ${esc(species.pages)}</a></article>`;
}

/** The month slider and the species chips (the chips are left out in a single-place view). */
function controls({ month, species, withSpecies }) {
  const chips = withSpecies
    ? `<div class="rec-chips" role="group" aria-label="Show one bee species">${[['all', 'All three'], ...BEE_SPECIES.map(sp => [sp.id, sp.common])].map(([id, label]) => `<button type="button" class="rec-chip" data-rec-species="${id}" aria-pressed="${(species || 'all') === id}">${esc(label)}</button>`).join('')}</div>`
    : '';
  return `<div class="rec-controls">${chips}<div class="rec-month-row"><label for="rec-month">Typical season in <output id="rec-month-value">${MONTH_NAMES[month - 1]}</output></label><input id="rec-month" type="range" min="1" max="12" step="1" value="${month}" aria-valuetext="${MONTH_NAMES[month - 1]}"></div><div class="rec-month-ticks" aria-hidden="true">${MONTH_NAMES.map(n => `<span>${n[0]}</span>`).join('')}</div></div>`;
}

/** Part of the dialog that changes with month and species: season note, species cards, places list. */
export function renderRecordsBody({ focus = null, month = currentMonth(), species = null, today = currentMonth() } = {}) {
  const area = focus ? AREA_BY_ID[focus] : null, chosen = !area && species ? SPECIES_BY_ID[species] : null, monthName = MONTH_NAMES[month - 1];
  const ordered = area ? [...BEE_SPECIES].sort((a, b) => Number(b.areas.includes(focus)) - Number(a.areas.includes(focus))) : chosen ? [chosen] : BEE_SPECIES;
  const live = speciesInSeason(month).length;
  const chosenNote = chosen ? (inSeason(chosen, month)
    ? `<strong>${esc(chosen.common)} is in its typical flight season in ${monthName}.</strong> The park view still shows a simulated scenario of weather and foraging, not counts or live flights.`
    : `<strong>${monthName} is outside the typical flight season of the ${esc(chosen.common)}.</strong> What you see in the park is a simulated scenario of weather and foraging, not a record of bees flying now.`) : '';
  const allNote = live === 0
    ? `<strong>${monthName} is outside the typical flight season of all three species.</strong> What you see in the park is a simulated scenario of weather and foraging, not a record of bees flying now.`
    : `${live} of the 3 species are in their typical flight season in ${monthName}. The park view still shows a simulated scenario of weather and foraging, not counts or live flights.`;
  const chosenMonth = month === today ? '' : ` You chose ${monthName}; today is ${MONTH_NAMES[today - 1]}. The seasons are the report’s typical ones, not what is flying now.`;
  const dimNote = ' On the model, a dimmed marker means none of the species shown there is in its typical season in that month.';
  const seasonNote = `<p class="rec-note">${chosen ? chosenNote : allNote}${chosenMonth}${dimNote}</p>`;
  const lead = area ? '<p class="rec-lead">Species recorded here:</p>' : '';
  return `${seasonNote}${lead}${ordered.map(sp => speciesCard(sp, month, focus, !!chosen)).join('')}${area || chosen ? '' : placesList()}`;
}

/**
 * Dialog content. `focus`: area id (tapped marker) or null; `month`: 1-12 (default: this month); `species`: one species id or null;
 * `today`: this month, for the "you chose" wording; `shown`: whether the markers are on.
 */
export function renderRecords({ focus = null, month = currentMonth(), species = null, today = currentMonth(), shown = false } = {}) {
  const area = focus ? AREA_BY_ID[focus] : null;
  const head = area
    ? `<h2>${esc(area.name)}</h2><p class="rec-lead">${esc(area.where)}</p><p class="rec-basis"><strong>${area.placed ? 'Why it is drawn here.' : 'Why it is not drawn.'}</strong> ${esc(area.basis)} <em>${esc(MARKER_NOTE[area.marker || 'none'])}.</em></p>${sourceLinks(area)}`
    : `<h2>Where bees have been recorded in the Park.</h2><p class="rec-lead">Three bee species have documented records in the Park. The places come from the Park’s Biodiversity Action Plan 2025-2030 (report pages 79-81). Choose a month and, if you like, one species.</p>`;
  const body = renderRecordsBody({ focus, month, species: area ? null : species, today });
  return `${head}${controls({ month, species, withSpecies: !area })}<div id="rec-body">${body}</div><p class="rec-caveat">Places are landmarks and areas named in the report, not GPS points of individual bees. The model is a stylised print, so markers are approximate: a pin follows a feature that is on the print, a strip or arrow shows direction only, and places the report does not locate are listed but not drawn. The months are the typical flight seasons the report gives, not observations. The weather model shows how suitable conditions are for foraging; it does not count bees or show whether they are flying.</p><button id="rec-toggle" class="mission-button">${shown ? 'Hide areas on the model' : 'Show areas on the model'}</button><p class="rec-source">Source: <a href="${BEE_SOURCE.url}" target="_blank" rel="noopener">${esc(BEE_SOURCE.title)}</a></p>`;
}
