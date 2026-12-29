/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Fills in the 2026 entries in seed.json from the season's own results: every boat with a line in a race's results was
// entered in it. The rating is the one it was scored on. Run again after changing the results:  node test/seed-entries.js
const fs = require('fs'),
  SEED = __dirname + '/../seed.json',
  Rules = require('../app/lib.js'),
  seed = JSON.parse(fs.readFileSync(SEED, 'utf8'));
const key = text => text.toUpperCase().replace(/[^A-Z0-9]/g, ''),
  byName = col =>
    new Map(
      Object.entries(seed)
        .filter(([path]) => path.startsWith(col + '/'))
        .map(([path, data]) => [key(data.name), path.slice(col.length + 1)]),
    );
for (const path in seed) if (path.startsWith('entries/')) delete seed[path];
const boats = byName('boats'),
  skippers = byName('skippers'),
  slug = text => Rules.slug(text).replace(/-/g, '').slice(0, 8);
for (const [path, race] of Object.entries(seed)) {
  if (!path.startsWith('results/')) continue;
  for (const table of race.tables) {
    const at = pattern => table.cols.findIndex(heading => pattern.test(heading)),
      [boat, sail, type, club, skipper, rate] = [
        /^boat$/i,
        /^sail/i,
        /^type$/i,
        /^club$/i,
        /^skipper/i,
        /^rating/i,
      ].map(at);
    const cls = /^YTC/i.test(table.title) ? 'YTC' : /^2 Handed/i.test(table.title) ? 'IRC 2-Handed' : 'IRC';
    for (const { c: collection } of table.rows) {
      let sid = skippers.get(key(collection[skipper]));
      if (!sid) {
        sid = slug(collection[skipper]);
        seed['skippers/' + sid] = { name: collection[skipper] };
        skippers.set(key(collection[skipper]), sid);
      }
      let bid = boats.get(key(collection[boat])),
        tcc = Number(collection[rate]) || null;
      if (!bid) {
        bid = slug(collection[boat]);
        seed['boats/' + bid] = {
          name: collection[boat],
          sail: collection[sail],
          design: collection[type],
          club: collection[club],
          cls,
          skipperId: sid,
          ratings: tcc ? [{ p: tcc, s: null, at: race.at, src: 'import' }] : [],
        };
        boats.set(key(collection[boat]), bid);
      }
      const id = `entries/${race.raceId}__${bid}`;
      if (seed[id]) continue; // the overall table comes first; the two-handed one repeats its boats
      seed[id] = {
        raceId: race.raceId,
        seasonId: race.seasonId,
        boatId: bid,
        cls,
        skipperId: sid,
        status: 'accepted',
        certs: [],
        decl: null,
        src: 'results',
        ...(tcc ? { lock: { tcc, at: race.at, by: 'results' } } : {}),
        log: [{ at: race.at, msg: 'Entry filled in from the race results' }],
      };
    }
  }
}
fs.writeFileSync(SEED, JSON.stringify(seed));
const entryPaths = Object.keys(seed).filter(key => key.startsWith('entries/'));
console.log(entryPaths.length, 'entries in', new Set(entryPaths.map(key => seed[key].raceId)).size, 'races');
