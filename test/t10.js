/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Ratings looked up in the published lists after each race's deadline, on the separate version, with a stand-in for the lists.
const { chromium } = require('/opt/node-tools/node_modules/playwright-core'),
  { spawn, execSync } = require('child_process'),
  fs = require('fs'),
  assert = require('assert'),
  Lists = require('./lists.js');
const D = __dirname + '/../dist/racedesk',
  B = 'http://localhost:8099',
  ok = m => console.log('ok', m),
  L = require('../app/lib.js'),
  PW = 'a good password';
fs.writeFileSync(
  D + '/inc/config.php',
  `<?php return ['dsn'=>'mysql:host=127.0.0.1;port=3307;dbname=rd;charset=utf8mb4','user'=>'rd','password'=>'rdpw','prefix'=>'racedesk_','url'=>'${B}','setup_key'=>'a long set-up phrase',${Lists.CONFIG}];`,
);
const sql = q => execSync('mariadb -N -S /tmp/my/s.sock -uroot rd', { input: q }).toString().trim();
execSync('mariadb -S /tmp/my/s.sock -uroot -e "DROP DATABASE rd; CREATE DATABASE rd"');
const srv = spawn('php', ['-S', 'localhost:8099', '-t', D], {
  env: { ...process.env, PHP_CLI_SERVER_WORKERS: 6 },
  detached: true,
  stdio: ['ignore', 'ignore', fs.openSync('/tmp/php.log', 'w')],
});
const IRC = [
  ['MOJITO', 'GBR4822R', 1.084, 1.05, 'C1'],
  ['MOJITO - SEC', 'GBR4822R', 1.08, 1.04, 'C2', '01/02/2026', 'SEC'],
  ['SEABHAC', 'IRL9999', 1.012, 0.99, 'C3'],
  ['TWICE', 'IRL1', 1.1, 1, 'C4'],
  ['TWICE', 'IRL1', 1.2, 1, 'C5'],
  ['SAME', 'IRL22', 1.02, 1, 'C6', '01/02/2026'],
  ['SAME', 'IRL22', 1.02, 1, 'C7', '01/03/2026'],
  ['TYPO', 'IRL7654', 0.95, 0.94, 'C8'],
  ['WHITESAIL', 'IRL 300', 1.01, 0.977, 'C9'],
];
Lists.start({ irc: IRC, ytc: [['Brizo', 'IRL 13778', 902]] });
const client = () => {
  let ck = '';
  return async (a, body) => {
    const r = await fetch(B + '/api.php?a=' + a, {
      method: body ? 'POST' : 'GET',
      headers: { ...(ck && { cookie: ck }), ...(body && { 'X-Race-Desk': '1', 'content-type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
    const s = r.headers.get('set-cookie');
    if (s) ck = s.split(';')[0];
    return { s: r.status, j: await r.json().catch(() => null) };
  };
};
const local = ms => L.toLocal(Date.now() + ms),
  H = 36e5,
  DAY = 24 * H;
(async () => {
  await new Promise(r => setTimeout(r, 700));
  const adm = client(),
    any = client(),
    docs = async col =>
      Object.fromEntries((await adm('sync&since=0')).j.docs.filter(d => d[0] === col).map(d => [d[1], d[2]])),
    w = async (path, data) => assert.equal((await adm('write', { path, data })).s, 200);
  assert.equal(
    (await adm('setup', { key: 'a long set-up phrase', name: 'Office One', email: 'office@example.org', pass: PW })).s,
    200,
  );
  for (const c of ['boats', 'entries', 'races', 'seasons']) sql(`DELETE FROM racedesk_docs WHERE col='${c}'`);
  await w('seasons/s', {
    name: 'Test season',
    year: 2027,
    status: 'open',
    currency: 'EUR',
    fees: { coastal: 0, offshore: 0 },
    hours: { entry: 168, rating: 168, decl: null },
  });
  const start = local(10 * DAY),
    race = by => ({
      seasonId: 's',
      code: '1O1',
      name: 'Race',
      series: 'offshore',
      date: start.slice(0, 10),
      time: start.slice(11),
      status: 'open',
      published: true,
      entryBy: by,
      ratingBy: by,
    });
  await w('races/r', race(local(3 * DAY)));
  const boats = {
    mojito: ['Mojito', 'GBR 4822R', 'IRC'],
    second: ['MOJITO', '4822R', 'IRC'],
    seabhac: ['Séabhac', 'IRL 9999', 'IRC'],
    twice: ['Twice', 'IRL1', 'IRC'],
    same: ['Same', 'IRL 22', 'IRC'],
    typo: ['Typo', 'IRL 7645', 'IRC'],
    ghost: ['Ghost', 'IRL 5', 'IRC'],
    white: ['Whitesail', 'IRL300', 'IRC Non-Spinnaker'],
    brizo: ['Brizo', 'IRL13778', 'YTC'],
    nosec: ['Seabhac', 'IRL9999', 'IRC'],
  };
  for (const [id, [name, sail, cls]] of Object.entries(boats)) {
    await w('boats/' + id, { name, sail, cls, ratings: [{ p: 0.777, s: null, at: 1, src: 'portal' }] });
    await w('entries/r__' + id, {
      raceId: 'r',
      seasonId: 's',
      boatId: id,
      cls,
      status: 'accepted',
      certs: ['second', 'nosec'].includes(id) ? [{ v: 'secondary', at: 5 }] : [],
      decl: null,
      log: [],
    });
  }
  const pub = async () => Object.fromEntries((await docs('public')).e_r.items.map(i => [i.id.slice(3), i.rating]));

  assert((await any('all&since=0')).j.due);
  const n0 = Lists.reads();
  const both = await Promise.all([any('ratings', {}), any('ratings', {}), any('ratings', {})]);
  assert.equal(both.filter(x => x.j.ran).length, 1);
  assert.equal(Lists.reads() - n0, 2);
  assert(!(await any('all&since=0')).j.due);
  ok("anyone's open page sets the look-up off, and only one request does it");
  let b = await docs('boats');
  assert.equal(b.mojito.list.p.tcc, 1.084);
  assert.equal(b.mojito.list.s.tcc, 1.08);
  assert.equal(b.brizo.list.p.tcc, 0.902);
  assert.deepEqual(
    ['twice', 'typo', 'ghost', 'same'].map(k => b[k].list.st),
    ['many', 'check', 'none', 'ok'],
  );
  assert.equal(b.typo.list.near[0].sail, 'IRL7654');
  assert.equal((await docs('entries')).r__mojito.lock, undefined);
  ok("before the deadline: today's list beside each boat, nothing fixed");
  let p = await pub();
  assert.deepEqual(
    [p.mojito, p.second, p.seabhac, p.white, p.brizo, p.typo, p.twice, p.nosec],
    [1.084, 1.08, 1.012, 0.977, 0.902, null, null, null],
  );

  // the list moves on, then the deadline passes. One certificate reissued after it, one first issued after it
  const today = new Date().toLocaleDateString('en-GB', { timeZone: 'Europe/Dublin' }),
    dl = local(-DAY - H);
  sql(`UPDATE racedesk_lists SET at=at-${3 * DAY}, src=src-${3 * DAY}`);
  Lists.set({
    irc: IRC.map(r =>
      r[0] === 'SEABHAC'
        ? ['SEABHAC', 'IRL9999', 1.099, 0.99, 'C33', today]
        : r[4] === 'C1'
          ? ['MOJITO', 'GBR4822R', 1.085, 1.05, 'C1b', '02/02/2026']
          : r,
    ).concat([['GHOST', 'IRL5', 0.9, 0.88, 'C99', today]]),
    ytc: [['Brizo', 'IRL 13778', 905]],
  });
  await w('races/r', race(dl));
  const n1 = Lists.reads();
  assert((await any('ratings', {})).j.ran);
  assert.equal(Lists.reads() - n1, 2);
  let e = await docs('entries');
  const lock = k => e['r__' + k].lock && [e['r__' + k].lock.tcc, e['r__' + k].lock.cert, e['r__' + k].lock.by],
    st = k => e['r__' + k].look.st;
  assert.deepEqual(lock('mojito'), [1.085, 'primary', 'list']);
  assert.deepEqual(lock('second'), [1.08, 'secondary', 'list']);
  assert.deepEqual(lock('brizo'), [0.905, 'primary', 'list']);
  assert.deepEqual(lock('white'), [0.977, 'primary', 'list']);
  ok('after the deadline: each boat gets the rating of the certificate declared, for its class');
  assert.deepEqual(lock('seabhac'), [1.012, 'primary', 'list']);
  assert.equal(e.r__seabhac.look.no, 'C3');
  assert.equal(st('ghost'), 'late');
  assert(!lock('ghost'));
  ok('a certificate issued after the deadline does not count, and the earlier one does');
  assert.deepEqual(['typo', 'twice', 'nosec'].map(st), ['check', 'many', 'nocert']);
  assert(!lock('typo') && !lock('twice') && !lock('nosec'));
  p = await pub();
  assert.equal(p.typo, null);
  assert.equal(p.mojito, 1.085);
  ok('no match, two matches and a missing certificate are left for the race office');

  // fixed: a later list changes nothing
  Lists.set({ irc: IRC.map(r => (r[4] === 'C1' ? ['MOJITO', 'GBR4822R', 1.2, 1.05, 'C1c', '02/02/2026'] : r)) });
  sql(`UPDATE racedesk_lists SET at=at-${70 * 1000}, src=src-${70 * 1000}`);
  assert((await adm('ratings', { now: true })).j.ran);
  e = await docs('entries');
  assert.equal(e.r__mojito.lock.tcc, 1.085);
  assert.equal((await docs('boats')).mojito.list.p.tcc, 1.2);
  ok('a later list does not change a race already looked up');
  // the office corrects a sail number: looked up again in the copy kept for the deadline
  await w('boats/typo', { ...(await docs('boats')).typo, sail: 'IRL 7654' });
  const n2 = Lists.reads();
  assert((await any('ratings', {})).j.ran);
  assert.equal(Lists.reads(), n2);
  e = await docs('entries');
  assert.deepEqual(lock('typo'), [0.95, 'primary', 'list']);
  ok('correcting a sail number looks the boat up again, without reading the list again');

  // the race office, in the browser
  const br = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }),
    errs = [];
  const a = await (await br.newContext({ viewport: { width: 1300, height: 900 } })).newPage();
  a.on('pageerror', x => errs.push(x.stack));
  a.on('dialog', d => d.accept());
  await a.goto(B + '/#enter');
  await a.waitForTimeout(900);
  await a.fill('#d-email', 'office@example.org');
  await a.fill('#d-pass', PW);
  await a.click('.sign button.primary');
  await a.waitForTimeout(1500);
  const go = async h => {
      await a.evaluate(h => (location.hash = h), h);
      await a.waitForTimeout(500);
    },
    open = async name => {
      await go('#admin-entries');
      await a.click(`main tr:has-text("${name}") button >> nth=0`);
      await a.waitForTimeout(200);
      return a.innerText('#dlg');
    };
  await go('#admin');
  assert(/boats have no rating from the list/.test(await a.innerText('main')));
  await a.screenshot({ path: '/tmp/r1.png' });
  await go('#admin-boats');
  const bt = await a.innerText('main');
  assert(/IRC list read/.test(bt) && /Not on the list|Listed more than once/.test(bt));
  await a.screenshot({ path: '/tmp/r2.png' });
  let t = await open('Twice');
  assert(/more than one certificate/.test(t) && /1\.200/.test(t));
  await a.screenshot({ path: '/tmp/r3.png' });
  await a.fill('#d-otcc', '1.150');
  await a.click('#dlg-save');
  await a.waitForTimeout(400);
  assert(/Give a reason/.test(await a.innerText('#dlg')));
  await a.fill('#d-why', 'Certificate seen');
  await a.click('#dlg-save');
  await a.waitForTimeout(1500);
  e = await docs('entries');
  assert.deepEqual(lock('twice'), [1.15, 'primary', 'office']);
  assert.equal(e.r__twice.look.st, 'many');
  t = await open('Mojito');
  assert(/1\.085/.test(t) && /as at the deadline/.test(t) && /owner gave 0\.777/i.test(t));
  await a.screenshot({ path: '/tmp/r4.png' });
  await a.click('#dlg summary >> nth=0');
  await a.fill('#d-otcc', '1.090');
  await a.fill('#d-why', 'Protest');
  await a.click('#dlg-save');
  await a.waitForTimeout(1500);
  await adm('ratings', { now: true });
  await w('races/r', race(local(-DAY - 2 * H)));
  await any('ratings', {});
  e = await docs('entries');
  const mk = Object.keys(e).find(k => e[k].lock?.why === 'Protest');
  assert.equal(e[mk].lock.tcc, 1.09);
  assert(e[mk].look.tcc);
  ok('an override needs a reason, keeps the looked-up rating beside it, and a later look-up leaves it alone');
  const key = (await adm('feedkey', { on: true })).j.key,
    feed = async () =>
      Object.fromEntries(
        (await (await fetch(B + '/api.php?a=race&id=r', { headers: { 'X-Api-Key': key } })).json()).entries.map(x => [
          x.id.slice(3),
          x,
        ]),
      );
  let f = await feed();
  const M = mk.slice(3),
    O = M === 'mojito' ? 'second' : 'mojito';
  assert.deepEqual(
    [f[M].rating, f[M].rating_source, f[M].rating_final, f[M].certificate_number],
    [1.09, 'office', true, null],
  );
  assert.deepEqual([f[O].rating_source, f[O].certificate_number], ['list', O === 'second' ? 'C2' : 'C1b']);
  assert.deepEqual([f.ghost.rating, f.ghost.rating_source, f.ghost.rating_final], [null, null, false]);
  ok('the feed says whether a rating was looked up or set by the office');
  await go('#admin');
  await a.reload();
  await a.waitForTimeout(1500);
  await go('#admin-entries');
  await a.click(`main tr:has-text("1.090") button >> nth=0`);
  await a.waitForTimeout(200);
  await a.click('#dlg [data-act=relook]');
  await a.click('#dlg [data-act=relook]');
  await a.waitForTimeout(2500);
  e = await docs('entries');
  assert.equal(e[mk].lock.by, 'list');
  ok("dropping the override brings the list's rating back");

  // the list cannot be reached at the deadline
  await w('races/q', { ...race(local(-60e3)), code: '2O2' });
  await w('entries/q__mojito', {
    raceId: 'q',
    seasonId: 's',
    boatId: 'mojito',
    cls: 'IRC',
    status: 'accepted',
    certs: [],
    decl: null,
    log: [],
  });
  sql(`UPDATE racedesk_lists SET at=at-${5 * H}, src=src-${5 * H}`);
  Lists.down(true);
  const r = (await any('ratings', {})).j;
  assert(/answered with error 503/.test(r.wrong));
  e = await docs('entries');
  assert(!e.q__mojito.lock && !e.q__mojito.look);
  assert(!(await any('all&since=0')).j.due);
  assert(sql("SELECT v FROM racedesk_meta WHERE k='ratenext'") - Date.now() > 14 * 6e4);
  await go('#admin-boats');
  await a.reload();
  await a.waitForTimeout(1500);
  assert(/Last try failed/.test(await a.innerText('main')));
  await a.screenshot({ path: '/tmp/r5.png' });
  Lists.down(false);
  await a.click('[data-act=looknow]');
  await a.waitForTimeout(2500);
  e = await docs('entries');
  assert.equal(e.q__mojito.lock.tcc, 1.2);
  assert(!/Last try failed/.test(await a.innerText('main')));
  ok('a list that cannot be read is said so and tried again');
  await w('races/q', { ...race(local(2 * DAY)), code: '2O2' });
  await any('ratings', {});
  e = await docs('entries');
  assert(!e.q__mojito.lock && !e.q__mojito.look);
  ok('moving the deadline later lets go of the rating');
  assert.equal((await any('ratings', { now: true })).j.ran, false);
  ok('only the race office can ask for it out of turn');
  assert.deepEqual(errs, []);
  const log = fs
    .readFileSync('/tmp/php.log', 'utf8')
    .split('\n')
    .filter(x => /PHP (Warn|Notice|Fatal|Dep)/.test(x));
  assert.deepEqual(log, []);
  console.log('ALL PASSED');
  await br.close();
  process.kill(-srv.pid);
  process.exit();
})().catch(e => {
  console.error(e);
  try {
    process.kill(-srv.pid);
  } catch {}
  process.exit(1);
});
