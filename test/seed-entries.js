/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Fills in the 2026 entries in seed.json from the season's own results: every boat with a line in a race's results was
// entered in it. The rating is the one it was scored on. Run again after changing the results:  node test/seed-entries.js
const fs = require('fs'),
  F = __dirname + '/../seed.json',
  L = require('../app/lib.js'),
  d = JSON.parse(fs.readFileSync(F, 'utf8'));
const key = s => s.toUpperCase().replace(/[^A-Z0-9]/g, ''),
  byName = col =>
    new Map(
      Object.entries(d)
        .filter(([k]) => k.startsWith(col + '/'))
        .map(([k, v]) => [key(v.name), k.slice(col.length + 1)]),
    );
for (const k in d) if (k.startsWith('entries/')) delete d[k];
const boats = byName('boats'),
  skippers = byName('skippers'),
  slug = s => L.slug(s).replace(/-/g, '').slice(0, 8);
for (const [k, r] of Object.entries(d)) {
  if (!k.startsWith('results/')) continue;
  for (const t of r.tables) {
    const at = re => t.cols.findIndex(c => re.test(c)),
      [b, sail, type, club, sk, rate] = [/^boat$/i, /^sail/i, /^type$/i, /^club$/i, /^skipper/i, /^rating/i].map(at);
    const cls = /^YTC/i.test(t.title) ? 'YTC' : /^2 Handed/i.test(t.title) ? 'IRC 2-Handed' : 'IRC';
    for (const { c } of t.rows) {
      let sid = skippers.get(key(c[sk]));
      if (!sid) {
        sid = slug(c[sk]);
        d['skippers/' + sid] = { name: c[sk] };
        skippers.set(key(c[sk]), sid);
      }
      let bid = boats.get(key(c[b])),
        tcc = Number(c[rate]) || null;
      if (!bid) {
        bid = slug(c[b]);
        d['boats/' + bid] = {
          name: c[b],
          sail: c[sail],
          design: c[type],
          club: c[club],
          cls,
          skipperId: sid,
          ratings: tcc ? [{ p: tcc, s: null, at: r.at, src: 'import' }] : [],
        };
        boats.set(key(c[b]), bid);
      }
      const id = `entries/${r.raceId}__${bid}`;
      if (d[id]) continue; // the overall table comes first; the two-handed one repeats its boats
      d[id] = {
        raceId: r.raceId,
        seasonId: r.seasonId,
        boatId: bid,
        cls,
        skipperId: sid,
        status: 'accepted',
        certs: [],
        decl: null,
        src: 'results',
        ...(tcc ? { lock: { tcc, at: r.at, by: 'results' } } : {}),
        log: [{ at: r.at, msg: 'Entry filled in from the race results' }],
      };
    }
  }
}
fs.writeFileSync(F, JSON.stringify(d));
const n = Object.keys(d).filter(k => k.startsWith('entries/'));
console.log(n.length, 'entries in', new Set(n.map(k => d[k].raceId)).size, 'races');
