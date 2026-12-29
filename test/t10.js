/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Ratings looked up in the published lists after each race's deadline, on the separate version, with a stand-in for the lists.
const { chromium } = require('/opt/node-tools/node_modules/playwright-core'),
  { spawn, execSync } = require('child_process'),
  fs = require('fs'),
  assert = require('assert'),
  Lists = require('./lists.js');
const DIST = __dirname + '/../dist/racedesk',
  BASE = 'http://localhost:8099',
  ok = message => console.log('ok', message),
  Rules = require('../app/lib.js'),
  PASSWORD = 'a good password';
fs.writeFileSync(
  DIST + '/inc/config.php',
  `<?php return ['dsn'=>'mysql:host=127.0.0.1;port=3307;dbname=rd;charset=utf8mb4','user'=>'rd','password'=>'rdpw','prefix'=>'racedesk_','url'=>'${BASE}','setup_key'=>'a long set-up phrase',${Lists.CONFIG}];`,
);

// Looks into the database directly, for what no page shows.
const sql = query => execSync('mariadb -N -S /tmp/my/s.sock -uroot rd', { input: query }).toString().trim();
execSync('mariadb -S /tmp/my/s.sock -uroot -e "DROP DATABASE rd; CREATE DATABASE rd"');

// PHP's own small web server, serving the build in dist/racedesk.
const srv = spawn('php', ['-S', 'localhost:8099', '-t', DIST], {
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

// A person without a browser: gives a function that sends one request to the server and keeps its cookie, so that
// several people can be signed in at once. It gives { s: the status, j: the answer }.
const client = () => {
  let cookie = '';
  return async (action, body) => {
    const response = await fetch(BASE + '/api.php?a=' + action, {
      method: body ? 'POST' : 'GET',
      headers: {
        ...(cookie && { cookie: cookie }),
        ...(body && { 'X-Race-Desk': '1', 'content-type': 'application/json' }),
      },
      body: body && JSON.stringify(body),
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    return { s: response.status, j: await response.json().catch(() => null) };
  };
};
const local = ms => Rules.toLocal(Date.now() + ms),
  HOUR = 36e5,
  DAY = 24 * HOUR;

// Everything below is one story, told in order: each step works on what the steps before it left. An assert stops the
// test when something is not as it should be, and each ok(...) says what the lines above it have shown.
(async () => {
  await new Promise(resolve => setTimeout(resolve, 700));
  const adm = client(),
    any = client(),
    docs = async col =>
      Object.fromEntries((await adm('sync&since=0')).j.docs.filter(doc => doc[0] === col).map(doc => [doc[1], doc[2]])),
    write = async (path, data) => assert.equal((await adm('write', { path, data })).s, 200);
  assert.equal(
    (
      await adm('setup', {
        key: 'a long set-up phrase',
        name: 'Office One',
        email: 'office@example.org',
        pass: PASSWORD,
      })
    ).s,
    200,
  );
  for (const collection of ['boats', 'entries', 'races', 'seasons'])
    sql(`DELETE FROM racedesk_docs WHERE col='${collection}'`);
  await write('seasons/s', {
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
  await write('races/r', race(local(3 * DAY)));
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
    await write('boats/' + id, { name, sail, cls, ratings: [{ p: 0.777, s: null, at: 1, src: 'portal' }] });
    await write('entries/r__' + id, {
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
  const readsBefore = Lists.reads();
  const both = await Promise.all([any('ratings', {}), any('ratings', {}), any('ratings', {})]);
  assert.equal(both.filter(x => x.j.ran).length, 1);
  assert.equal(Lists.reads() - readsBefore, 2);
  assert(!(await any('all&since=0')).j.due);
  ok("anyone's open page sets the look-up off, and only one request does it");
  let b = await docs('boats');
  assert.equal(b.mojito.list.p.tcc, 1.084);
  assert.equal(b.mojito.list.s.tcc, 1.08);
  assert.equal(b.brizo.list.p.tcc, 0.902);
  assert.deepEqual(
    ['twice', 'typo', 'ghost', 'same'].map(key => b[key].list.st),
    ['many', 'check', 'none', 'ok'],
  );
  assert.equal(b.typo.list.near[0].sail, 'IRL7654');
  assert.equal((await docs('entries')).r__mojito.lock, undefined);
  ok("before the deadline: today's list beside each boat, nothing fixed");
  let published = await pub();
  assert.deepEqual(
    [
      published.mojito,
      published.second,
      published.seabhac,
      published.white,
      published.brizo,
      published.typo,
      published.twice,
      published.nosec,
    ],
    [1.084, 1.08, 1.012, 0.977, 0.902, null, null, null],
  );

  // the list moves on, then the deadline passes. One certificate reissued after it, one first issued after it
  const today = new Date().toLocaleDateString('en-GB', { timeZone: 'Europe/Dublin' }),
    deadline = local(-DAY - HOUR);
  sql(`UPDATE racedesk_lists SET at=at-${3 * DAY}, src=src-${3 * DAY}`);
  Lists.set({
    irc: IRC.map(doc =>
      doc[0] === 'SEABHAC'
        ? ['SEABHAC', 'IRL9999', 1.099, 0.99, 'C33', today]
        : doc[4] === 'C1'
          ? ['MOJITO', 'GBR4822R', 1.085, 1.05, 'C1b', '02/02/2026']
          : doc,
    ).concat([['GHOST', 'IRL5', 0.9, 0.88, 'C99', today]]),
    ytc: [['Brizo', 'IRL 13778', 905]],
  });
  await write('races/r', race(deadline));
  const readsAtDeadline = Lists.reads();
  assert((await any('ratings', {})).j.ran);
  assert.equal(Lists.reads() - readsAtDeadline, 2);
  let entries = await docs('entries');
  const lock = boatId =>
      entries['r__' + boatId].lock && [
        entries['r__' + boatId].lock.tcc,
        entries['r__' + boatId].lock.cert,
        entries['r__' + boatId].lock.by,
      ],
    state = boatId => entries['r__' + boatId].look.st;
  assert.deepEqual(lock('mojito'), [1.085, 'primary', 'list']);
  assert.deepEqual(lock('second'), [1.08, 'secondary', 'list']);
  assert.deepEqual(lock('brizo'), [0.905, 'primary', 'list']);
  assert.deepEqual(lock('white'), [0.977, 'primary', 'list']);
  ok('after the deadline: each boat gets the rating of the certificate declared, for its class');
  assert.deepEqual(lock('seabhac'), [1.012, 'primary', 'list']);
  assert.equal(entries.r__seabhac.look.no, 'C3');
  assert.equal(state('ghost'), 'late');
  assert(!lock('ghost'));
  ok('a certificate issued after the deadline does not count, and the earlier one does');
  assert.deepEqual(['typo', 'twice', 'nosec'].map(state), ['check', 'many', 'nocert']);
  assert(!lock('typo') && !lock('twice') && !lock('nosec'));
  published = await pub();
  assert.equal(published.typo, null);
  assert.equal(published.mojito, 1.085);
  ok('no match, two matches and a missing certificate are left for the race office');

  // fixed: a later list changes nothing
  Lists.set({
    irc: IRC.map(row => (row[4] === 'C1' ? ['MOJITO', 'GBR4822R', 1.2, 1.05, 'C1c', '02/02/2026'] : row)),
  });
  sql(`UPDATE racedesk_lists SET at=at-${70 * 1000}, src=src-${70 * 1000}`);
  assert((await adm('ratings', { now: true })).j.ran);
  entries = await docs('entries');
  assert.equal(entries.r__mojito.lock.tcc, 1.085);
  assert.equal((await docs('boats')).mojito.list.p.tcc, 1.2);
  ok('a later list does not change a race already looked up');
  // the office corrects a sail number: looked up again in the copy kept for the deadline
  await write('boats/typo', { ...(await docs('boats')).typo, sail: 'IRL 7654' });
  const readsLater = Lists.reads();
  assert((await any('ratings', {})).j.ran);
  assert.equal(Lists.reads(), readsLater);
  entries = await docs('entries');
  assert.deepEqual(lock('typo'), [0.95, 'primary', 'list']);
  ok('correcting a sail number looks the boat up again, without reading the list again');

  // the race office, in the browser
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }),
    errs = [];
  const office = await (await browser.newContext({ viewport: { width: 1300, height: 900 } })).newPage();
  office.on('pageerror', x => errs.push(x.stack));
  office.on('dialog', dialog => dialog.accept());
  await office.goto(BASE + '/#enter');
  await office.waitForTimeout(900);
  await office.fill('#d-email', 'office@example.org');
  await office.fill('#d-pass', PASSWORD);
  await office.click('.sign button.primary');
  await office.waitForTimeout(1500);
  const goTo = async hash => {
      await office.evaluate(hash => (location.hash = hash), hash);
      await office.waitForTimeout(500);
    },
    open = async name => {
      await goTo('#admin-entries');
      await office.click(`main tr:has-text("${name}") button >> nth=0`);
      await office.waitForTimeout(200);
      return office.innerText('#dlg');
    };
  await goTo('#admin');
  assert(/boats have no rating from the list/.test(await office.innerText('main')));
  await office.screenshot({ path: '/tmp/r1.png' });
  await goTo('#admin-boats');
  const text = await office.innerText('main');
  assert(/IRC list read/.test(text) && /Not on the list|Listed more than once/.test(text));
  await office.screenshot({ path: '/tmp/r2.png' });
  let dialogText = await open('Twice');
  assert(/more than one certificate/.test(dialogText) && /1\.200/.test(dialogText));
  await office.screenshot({ path: '/tmp/r3.png' });
  await office.fill('#d-otcc', '1.150');
  await office.click('#dlg-save');
  await office.waitForTimeout(400);
  assert(/Give a reason/.test(await office.innerText('#dlg')));
  await office.fill('#d-why', 'Certificate seen');
  await office.click('#dlg-save');
  await office.waitForTimeout(1500);
  entries = await docs('entries');
  assert.deepEqual(lock('twice'), [1.15, 'primary', 'office']);
  assert.equal(entries.r__twice.look.st, 'many');
  dialogText = await open('Mojito');
  assert(/1\.085/.test(dialogText) && /as at the deadline/.test(dialogText) && /owner gave 0\.777/i.test(dialogText));
  await office.screenshot({ path: '/tmp/r4.png' });
  await office.click('#dlg summary >> nth=0');
  await office.fill('#d-otcc', '1.090');
  await office.fill('#d-why', 'Protest');
  await office.click('#dlg-save');
  await office.waitForTimeout(1500);
  await adm('ratings', { now: true });
  await write('races/r', race(local(-DAY - 2 * HOUR)));
  await any('ratings', {});
  entries = await docs('entries');
  const protestId = Object.keys(entries).find(key => entries[key].lock?.why === 'Protest');
  assert.equal(entries[protestId].lock.tcc, 1.09);
  assert(entries[protestId].look.tcc);
  ok('an override needs a reason, keeps the looked-up rating beside it, and a later look-up leaves it alone');
  const key = (await adm('feedkey', { on: true })).j.key,
    feed = async () =>
      Object.fromEntries(
        (await (await fetch(BASE + '/api.php?a=race&id=r', { headers: { 'X-Api-Key': key } })).json()).entries.map(
          x => [x.id.slice(3), x],
        ),
      );
  let answer = await feed();
  const protested = protestId.slice(3),
    untouched = protested === 'mojito' ? 'second' : 'mojito';
  assert.deepEqual(
    [
      answer[protested].rating,
      answer[protested].rating_source,
      answer[protested].rating_final,
      answer[protested].certificate_number,
    ],
    [1.09, 'office', true, null],
  );
  assert.deepEqual(
    [answer[untouched].rating_source, answer[untouched].certificate_number],
    ['list', untouched === 'second' ? 'C2' : 'C1b'],
  );
  assert.deepEqual([answer.ghost.rating, answer.ghost.rating_source, answer.ghost.rating_final], [null, null, false]);
  ok('the feed says whether a rating was looked up or set by the office');
  await goTo('#admin');
  await office.reload();
  await office.waitForTimeout(1500);
  await goTo('#admin-entries');
  await office.click(`main tr:has-text("1.090") button >> nth=0`);
  await office.waitForTimeout(200);
  await office.click('#dlg [data-act=relook]');
  await office.click('#dlg [data-act=relook]');
  await office.waitForTimeout(2500);
  entries = await docs('entries');
  assert.equal(entries[protestId].lock.by, 'list');
  ok("dropping the override brings the list's rating back");

  // the list cannot be reached at the deadline
  await write('races/q', { ...race(local(-60e3)), code: '2O2' });
  await write('entries/q__mojito', {
    raceId: 'q',
    seasonId: 's',
    boatId: 'mojito',
    cls: 'IRC',
    status: 'accepted',
    certs: [],
    decl: null,
    log: [],
  });
  sql(`UPDATE racedesk_lists SET at=at-${5 * HOUR}, src=src-${5 * HOUR}`);
  Lists.down(true);
  const result = (await any('ratings', {})).j;
  assert(/answered with error 503/.test(result.wrong));
  entries = await docs('entries');
  assert(!entries.q__mojito.lock && !entries.q__mojito.look);
  assert(!(await any('all&since=0')).j.due);
  assert(sql("SELECT v FROM racedesk_meta WHERE k='ratenext'") - Date.now() > 14 * 6e4);
  await goTo('#admin-boats');
  await office.reload();
  await office.waitForTimeout(1500);
  assert(/Last try failed/.test(await office.innerText('main')));
  await office.screenshot({ path: '/tmp/r5.png' });
  Lists.down(false);
  await office.click('[data-act=looknow]');
  await office.waitForTimeout(2500);
  entries = await docs('entries');
  assert.equal(entries.q__mojito.lock.tcc, 1.2);
  assert(!/Last try failed/.test(await office.innerText('main')));
  ok('a list that cannot be read is said so and tried again');
  await write('races/q', { ...race(local(2 * DAY)), code: '2O2' });
  await any('ratings', {});
  entries = await docs('entries');
  assert(!entries.q__mojito.lock && !entries.q__mojito.look);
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
  await browser.close();
  process.kill(-srv.pid);
  process.exit();
})().catch(error => {
  console.error(error);
  try {
    process.kill(-srv.pid);
  } catch {}
  process.exit(1);
});
