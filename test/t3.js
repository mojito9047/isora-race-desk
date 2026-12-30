/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// The self-hosted version on a real MySQL-family database: whole workflow, then attempts to get round the rules.
const { chromium } = require('/opt/node-tools/node_modules/playwright-core'),
  { spawn, execSync } = require('child_process'),
  fs = require('fs'),
  Lists = require('./lists.js'),
  assert = require('assert');
const DIST = __dirname + '/../dist/racedesk',
  BASE = 'http://localhost:8099',
  MAIL = '/tmp/mails.txt',
  ok = message => console.log('ok', message);
fs.writeFileSync(
  DIST + '/inc/config.php',
  `<?php return ['dsn'=>'mysql:host=127.0.0.1;port=3307;dbname=rd;charset=utf8mb4','user'=>'rd','password'=>'rdpw','prefix'=>'racedesk_','url'=>'${BASE}','mail_from'=>'racing@example.org',${Lists.CONFIG},'setup_key'=>'a long set-up phrase'];`,
);

// Emails are not sent but added to a file, where the test reads the links in them.
fs.writeFileSync('/tmp/tools/fakemail', '#!/bin/sh\ncat >> ' + MAIL + '\n', { mode: 0o755 });
fs.rmSync(MAIL, { force: true });
execSync(`mariadb -S /tmp/my/s.sock -uroot -e "DROP DATABASE rd; CREATE DATABASE rd"`);

// PHP's own small web server, serving the build in dist/racedesk.
const srv = spawn('php', ['-d', 'sendmail_path=/tmp/tools/fakemail', '-S', 'localhost:8099', '-t', DIST], {
  env: { ...process.env, PHP_CLI_SERVER_WORKERS: 6 },
  detached: true,
  stdio: ['ignore', 'ignore', fs.openSync('/tmp/php.log', 'w')],
});

// mailLink: the newest link of one kind (verify, reset, crew) in the emails sent so far. wait: gives the page time to
// ask the server and draw.
const mailLink = kind =>
    [...fs.readFileSync(MAIL, 'utf8').matchAll(new RegExp(`${BASE}/\\?${kind}=\\w+`, 'g'))].pop()[0],
  wait = (page, ms = 700) => page.waitForTimeout(ms);

// A person without a browser: gives a function that sends one request to the server and keeps its cookie, so that
// several people can be signed in at once. It gives { s: the status, j: the answer }.
const client = () => {
  let cookie = '';
  const call = async (action, body, headers = {}) => {
    const response = await fetch(BASE + '/api.php?a=' + action, {
      method: body !== undefined ? 'POST' : 'GET',
      headers: {
        ...(cookie && { cookie: cookie }),
        ...(body !== undefined && { 'X-Race-Desk': '1', 'content-type': 'application/json' }),
        ...headers,
      },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    return { s: response.status, j: await response.json().catch(() => null), h: response.headers };
  };
  return call;
};
Lists.start({ irc: Lists.SEABHAC });

// Everything below is one story, told in order: each step works on what the steps before it left. An assert stops the
// test when something is not as it should be, and each ok(...) says what the lines above it have shown.
(async () => {
  await new Promise(resolve => setTimeout(resolve, 700));
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }),
    errs = [];
  const tab = async (width = 1200) => {
    const page = await (
      await browser.newContext({
        viewport: { width: width, height: 850 },
        permissions: ['clipboard-read', 'clipboard-write'],
      })
    ).newPage();
    page.on('pageerror', error => errs.push(error.stack));
    page.on(
      'console',
      message => message.type() === 'error' && !/status of 4/.test(message.text()) && errs.push(message.text()),
    );
    return page;
  };
  const office = await tab();
  await office.goto(BASE);
  await wait(office);
  await office.fill('#d-key', 'wrong wrong wrong');
  await office.fill('#d-name', 'Office One');
  await office.fill('#d-email', 'office@example.org');
  await office.fill('#d-pass', 'office password');
  await office.click('.sign .primary');
  await wait(office, 900);
  assert(/not the set-up phrase/.test(await office.innerText('.sign')));
  await office.fill('#d-key', 'a long set-up phrase');
  await office.click('.sign .primary');
  await office.waitForSelector('#desk', { timeout: 15000 });
  await wait(office, 1500);
  ok('set up');
  await office.screenshot({ path: '/tmp/h1.png' });
  await office.evaluate(() => (location.hash = '#admin-season'));
  await wait(office);
  await office.selectOption('#season', '2027');
  await wait(office, 300);
  await office.click('text=Copy races from another season');
  await office.click('#dlg-save');
  await office.waitForSelector('text=19 races copied', { timeout: 15000 });
  await wait(office);
  await office.click('text=Publish all races');
  await office.waitForSelector('text=Races published', { timeout: 15000 });
  await office.click('text=Edit season');
  await office.selectOption('#d-status', 'open');
  await office.click('#dlg-save');
  await wait(office, 1500);
  ok('2027 open');
  const visitor = await tab(390);
  await visitor.goto(BASE);
  await wait(visitor);
  assert(/ISORA 2027/.test(await visitor.innerText('h1')));
  await visitor.screenshot({ path: '/tmp/h2.png' });
  assert.equal(await visitor.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  const version = /<version>(.*?)</.exec(
    fs.readFileSync(__dirname + '/../joomla/pkg_racedesk/pkg_racedesk.xml', 'utf8'),
  )[1];
  assert.equal(await visitor.innerText('.version'), 'Version ' + version);
  ok('public pages without sign-in, with the version at the bottom');

  // The entry list without a race chosen: every boat of the 2026 season once, with how many races of each kind it is in.
  const reader = await tab();
  await reader.goto(BASE + '/#entries');
  await wait(reader);
  assert(/No entries are listed for this season/.test(await reader.innerText('#main')));
  await reader.selectOption('#season', '2026');
  await wait(reader, 300);
  const heads = (await reader.locator('#t-season th').allInnerTexts()).map(text => text.trim().toLowerCase()),
    lines = await reader
      .locator('#t-season tbody tr')
      .evaluateAll(all => all.map(line => [...line.cells].map(cell => cell.textContent.trim().replace(/\s+/g, ' '))));
  assert.deepEqual(heads.slice(-4), ['offshore', 'welsh coastal', 'irish coastal', 'all races']);
  const entered = await reader.evaluate(() =>
    pubRaces('2026').map(race => [race.id, race.series, get('public', 'e_' + race.id)?.items || []]),
  );
  const name = item => `${item.boat} ${item.sail}`.trim(),
    boats = new Set(entered.flatMap(([, , items]) => items.map(item => name(item))));
  assert(boats.size > 20);
  assert.deepEqual(new Set(lines.map(line => line[0])), boats);
  assert.equal(lines.length, boats.size);
  for (const line of lines) {
    const mine = entered.filter(([, , items]) => items.some(item => name(item) === line[0])),
      count = series => String(mine.filter(race => race[1] === series).length);
    assert.deepEqual(line.slice(-4), [count('O'), count('CW'), count('CI'), String(mine.length)]);
  }
  await reader.screenshot({ path: '/tmp/season.png' });
  await reader.setViewportSize({ width: 390, height: 850 });
  await wait(reader, 300);
  assert.equal(await reader.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  await reader.screenshot({ path: '/tmp/season-phone.png' });
  // a boat withdrawn from a race is not counted in it
  const withdrawn = await reader.evaluate(() => {
    const total = () => seasonBoats(pubRaces('2026'), () => true).reduce((sum, boat) => sum + boat.races.length, 0),
      before = total(),
      id = 'e_' + pubRaces('2026').find(one => get('public', 'e_' + one.id)).id,
      saved = get('public', id),
      [first, ...rest] = saved.items;
    State.all.public.set(id, { ...saved, items: [{ ...first, status: 'withdrawn' }, ...rest] });
    const after = total();
    State.all.public.set(id, saved);
    return before - after;
  });
  assert.equal(withdrawn, 1);
  const [raceId, , starters] = entered.find(([, , items]) => items.length);
  await reader.selectOption('#race', raceId);
  await wait(reader, 300);
  assert.equal(await reader.locator('#t-plist tbody tr').count(), starters.length);
  assert.equal(await reader.locator('#t-season').count(), 0);
  await reader.close();
  ok('the entry list shows the whole season until a race is chosen');
  await visitor.click('text=Sign in');
  await wait(visitor, 300);
  await visitor.screenshot({ path: '/tmp/h3.png' });
  await visitor.click('text=Create an account');
  await visitor.fill('#d-name', 'Alex Test');
  await visitor.fill('#d-email', 'alex@example.com');
  await visitor.fill('#d-pass', 'short');
  await visitor.click('.sign .primary');
  await wait(visitor);
  assert(/at least 10/.test(await visitor.innerText('.note')));
  await visitor.fill('#d-pass', 'alex password 1');
  await visitor.click('.sign .primary');
  await wait(visitor, 900);
  assert(/Check your email/.test(await visitor.innerText('main')));
  await visitor.goto(mailLink('verify'));
  await wait(visitor, 1200);
  assert(/Your details/.test(await visitor.innerText('main')));
  assert(!visitor.url().includes('verify'));
  ok('register and confirm');
  await visitor.click('text=Add your details');
  for (const [key, value] of Object.entries({
    name: 'Alex Test',
    email: 'alex@example.com',
    mobile: '+353 555 0101',
    shoreName: 'Sam',
    shorePhone: '+353 555 0102',
  }))
    await visitor.fill('#d-' + key, value);
  await visitor.selectOption('#d-age', 'over');
  await visitor.click('#dlg-save');
  await wait(visitor);
  await visitor.click('text=Add your boat');
  for (const [key, value] of Object.entries({
    name: 'Séabhac',
    sail: 'IRL 9999',
    design: 'J/109',
    tcc: '1.012',
    tcc2: '0.998',
  }))
    await visitor.fill('#d-' + key, value);
  // the club is a drop-down of the race office's clubs, with a box for one that is not listed
  {
    const names = await visitor.locator('#d-club option').allInnerTexts();
    assert(names.length > 3 && names[0] === 'Choose a club' && names.at(-1) === 'Not listed', names.join());
    assert.deepEqual(
      names.slice(1, -1),
      [...names.slice(1, -1)].sort((x, y) => x.localeCompare(y)),
    );
    assert(!(await visitor.isVisible('#d-clubOther')));
    assert.deepEqual(await visitor.locator('#d-cls option').allInnerTexts(), ['IRC', 'IRC Non-Spinnaker', 'YTC']);
    assert(
      /tick "Sailing double-handed"/.test(
        await visitor.locator('label.field', { hasText: 'Class' }).first().innerText(),
      ),
    );
    await visitor.selectOption('#d-club', '__other');
    assert(await visitor.isVisible('#d-clubOther'));
    await visitor.fill('#d-clubOther', 'Test Harbour SC');
    await visitor.screenshot({ path: '/tmp/club.png' });
    await visitor.click('#dlg-save');
    await wait(visitor);
    await visitor.locator('[data-dialog=myboat][data-bid]').first().click();
    await wait(visitor, 400);
    assert.equal(await visitor.inputValue('#d-club'), 'Test Harbour SC');
    assert(!(await visitor.isVisible('#d-clubOther')));
    await visitor.selectOption('#d-club', names[1]);
    await visitor.click('#dlg-save');
    await wait(visitor);
    await visitor.locator('[data-dialog=myboat][data-bid]').first().click();
    await wait(visitor, 400);
    assert.equal(await visitor.inputValue('#d-club'), names[1]);
    assert(!(await visitor.locator('#d-club option').allInnerTexts()).includes('Test Harbour SC'));
    await visitor.selectOption('#d-club', '');
    await visitor.click('#dlg-save');
    await wait(visitor);
    console.log('ok club chosen from a list, or typed when not listed');
  }
  await visitor.click('text=Choose races');
  await visitor.check('#d-races-2027-6o1');
  await visitor.click('#dlg-save');
  await wait(visitor);
  assert(/due now/.test(await visitor.innerText('#dlg')));
  await visitor.click('#dlg [data-act=close]');
  await wait(visitor, 300);
  await visitor.locator('[data-dialog=mycert]').first().click();
  await visitor.check('#d-v-secondary');
  await visitor.click('#dlg-save');
  await wait(visitor);
  await visitor.locator('[data-dialog=sign]').first().click();
  await visitor.fill('#d-signed', 'Alex Test');
  await visitor.check('#d-agree-on');
  await visitor.check('#d-privacy-on');
  await visitor.click('#dlg-save');
  await wait(visitor);
  ok('entered, certificate chosen, signed');
  await office.evaluate(() => {
    location.hash = '#admin-inbox';
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await wait(office, 1000);
  await office.click('text=Accept all');
  await office.waitForSelector('text=/All .*accepted/');
  await wait(office, 1500);
  await visitor.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await wait(visitor, 900);
  const text = await visitor.innerText('main');
  assert(/Accepted/.test(text) && /€150 due/.test(text) && /Ready|outstanding/.test(text));
  ok('accepted, status back to competitor');
  await office.evaluate(() => (location.hash = '#admin-accounts'));
  await wait(office, 900);
  await office.screenshot({ path: '/tmp/h4.png' });
  assert(/alex@example.com/.test(await office.innerText('main')));
  const [download] = await Promise.all([
    office.waitForEvent('download'),
    office.evaluate(() => {
      State.filters.erace = '2027-6o1';
      ACT.csventries();
    }),
  ]);
  const csv = fs.readFileSync(await download.path(), 'utf8');
  assert(/Séabhac,IRL 9999,J\/109,,Alex Test,0.998/.test(csv));
  ok('Sailwave export');
  if (fs.existsSync('/tmp/real/339.html')) {
    await office.evaluate(() => {
      location.hash = '#admin-results';
      State.season = '2026';
    });
    await wait(office, 400);
    await office.setInputFiles('#swfile', '/tmp/real/339.html');
    await wait(office, 900);
    assert(/18 races, 3 series tables, 37 boats/.test(await office.innerText('main')));
    assert(/37 already on file/.test(await office.innerText('main')));
    ok('Sailwave import');
  }

  /* ---------- getting round the rules ---------- */
  const anon = client(),
    clientA = client(),
    clientB = client(),
    adm = client(),
    id = await (async () => {
      assert.equal((await clientA('login', { email: 'ALEX@example.com', pass: 'alex password 1' })).s, 200);
      return (await clientA('me')).j.id;
    })();
  assert.equal((await adm('login', { email: 'office@example.org', pass: 'office password' })).s, 200);
  const seen = async client => new Set((await client('sync&since=0')).j.docs.map(doc => doc[0]));
  assert.deepEqual([...(await seen(anon))], ['public']);
  assert.deepEqual([...(await seen(clientA))].sort(), ['feedback', 'portal', 'public']);
  assert(!JSON.stringify((await anon('sync&since=0')).j).match(/example\.com|0101|0102/));
  ok('visitors see published data only');
  assert.equal((await anon('write', { path: 'public/site', data: {} })).s, 401);
  for (const path of [
    'public/site',
    'boats/x',
    'entries/x',
    'feedback/' + id,
    'settings/site',
    'portal/u0000',
    'users/x',
  ])
    assert.equal((await clientA('write', { path: path, data: { x: 1 } })).s, 403, path);
  assert.equal((await clientA('write', { path: 'portal/' + id, delete: true })).s, 403);
  assert.equal((await adm('write', { path: 'portal/' + id, data: {} })).s, 403);
  for (const path of ['../x', 'boats/a/b', 'boats/', "boats/'"])
    assert.equal((await adm('write', { path: path, data: {} })).s, 400, path);
  assert.equal((await adm('write', { path: 'boats/x', data: [1] })).s, 400);
  assert.equal((await clientA('users')).s, 404);
  assert.equal((await clientA('manage', { id, do: 'admin' })).s, 404);
  ok('competitors cannot write office data or promote themselves');
  assert.equal((await clientA('write', { path: 'portal/' + id, data: {} }, { 'X-Race-Desk': '' })).s, 403);
  assert.equal((await clientA('logout', {}, { 'Sec-Fetch-Site': 'cross-site' })).s, 403);
  ok('requests from other sites refused');
  const mine = async () => (await clientA('sync&since=0')).j.docs.find(doc => doc[0] === 'portal')[2],
    mineBefore = await mine(),
    entryKey = Object.keys(mineBefore.entries)[0],
    x = structuredClone(mineBefore),
    bid = mineBefore.entries[entryKey].bid;
  x.entries[entryKey].certs = [
    { v: 'primary', at: 1 },
    { v: 'primary', at: 1 },
  ];
  x.entries[entryKey].decl = { name: 'Someone Else', at: 5, ver: 9 };
  x.boats[bid].tcc = 0.5;
  x.boats[bid].at = 1;
  const before = Date.now();
  assert.equal((await clientA('write', { path: 'portal/' + id, data: x })).s, 200);
  const mineAfter = await mine();
  assert.equal(mineAfter.entries[entryKey].certs[0].v, 'secondary');
  assert(mineAfter.entries[entryKey].certs[1].at >= before - 2000);
  assert.equal(mineAfter.entries[entryKey].decl.name, 'Alex Test');
  assert(mineAfter.boats[bid].at >= before - 2000);
  ok('times cannot be backdated, signatures cannot be changed');
  assert.equal((await clientA('write', { path: 'portal/' + id, data: { boats: {}, entries: {} } })).s, 200);
  assert.equal(Object.keys((await mine()).entries).length, 1);
  ok('an old tab cannot wipe entries');
  assert.equal(
    (await clientA('write', { path: 'portal/' + id, data: { profile: { name: 'x'.repeat(300000) } } })).s,
    413,
  );
  assert.equal(
    (await anon('setup', { key: 'a long set-up phrase', name: 'x', email: 'x@example.com', pass: '1234567890' })).s,
    403,
  );
  for (const field of ['forgot']) {
    const unknown = await anon(field, { email: 'nobody@example.com' }),
      known = await anon(field, { email: 'alex@example.com' });
    assert.deepEqual([unknown.s, unknown.j], [known.s, known.j]);
  }
  const again = await anon('register', { name: 'A', email: 'alex@example.com', pass: '1234567890' });
  assert.deepEqual([again.s, again.j], [200, { ok: true }]);
  ok('does not reveal who has an account');
  const tok = mailLink('reset').split('=')[1];
  assert.equal((await clientB('reset', { token: 'f'.repeat(64), pass: 'new password 1' })).s, 400);
  assert.equal((await clientB('verify', { token: tok })).s, 400);
  assert.equal((await clientB('reset', { token: tok, pass: 'new password 1' })).s, 200);
  assert.equal((await clientB('reset', { token: tok, pass: 'new password 2' })).s, 400);
  assert.equal((await clientA('me')).j.id, null);
  ok('reset works once and signs out other devices');
  let codes = [];
  for (let i = 0; i < 12; i++) codes.push((await anon('login', { email: 'alex@example.com', pass: 'guess' + i })).s);
  assert(codes.includes(429));
  ok('password guessing slowed');
  assert.equal((await adm('manage', { id: (await adm('me')).j.id, do: 'competitor' })).s, 400);
  const WRITES = 40,
    revBefore = (await adm('me'), (await adm('sync&since=0')).j.rev);
  const results = await Promise.all(
    Array.from({ length: WRITES }, (_, i) => adm('write', { path: 'settings/t' + i, data: { i } })),
  );
  assert(results.every(result => result.s === 200));
  const after = (await adm('sync&since=' + revBefore)).j;
  assert.equal(after.docs.length, WRITES);
  assert.equal(after.rev, revBefore + WRITES);
  ok('40 writes at once, none lost');
  const feed = await anon('feed');
  assert.equal(feed.h.get('access-control-allow-origin'), '*');
  assert(feed.j.races.length === 38 && feed.j.results.length === 18 && !JSON.stringify(feed.j).includes('"ref"'));
  ok('data feed');
  assert.equal((await adm('manage', { id, do: 'delete' })).s, 200);
  assert.equal((await clientB('me')).j.id, null);
  assert(!(await adm('sync&since=0')).j.docs.some(doc => doc[0] === 'portal'));
  ok('account deletion removes personal record');
  const response = await fetch(BASE);
  console.log(response.headers.get('content-security-policy').slice(0, 60));
  console.log('page errors', errs);
  console.log(
    fs
      .readFileSync('/tmp/php.log', 'utf8')
      .split('\n')
      .filter(line => /race desk|PHP|Warn|Fatal/.test(line))
      .slice(0, 5),
  );
  await browser.close();
})()
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    try {
      process.kill(-srv.pid);
    } catch {}
    setTimeout(() => process.exit(), 300);
  });
