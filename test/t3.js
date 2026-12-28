/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// The self-hosted version on a real MySQL-family database: whole workflow, then attempts to get round the rules.
const { chromium } = require('/opt/node-tools/node_modules/playwright-core'),
  { spawn, execSync } = require('child_process'),
  fs = require('fs'),
  Lists = require('./lists.js'),
  assert = require('assert');
const D = __dirname + '/../dist/racedesk',
  B = 'http://localhost:8099',
  MAIL = '/tmp/mails.txt',
  ok = m => console.log('ok', m);
fs.writeFileSync(
  D + '/inc/config.php',
  `<?php return ['dsn'=>'mysql:host=127.0.0.1;port=3307;dbname=rd;charset=utf8mb4','user'=>'rd','password'=>'rdpw','prefix'=>'racedesk_','url'=>'${B}','mail_from'=>'racing@example.org',${Lists.CONFIG},'setup_key'=>'a long set-up phrase'];`,
);
fs.writeFileSync('/tmp/tools/fakemail', '#!/bin/sh\ncat >> ' + MAIL + '\n', { mode: 0o755 });
fs.rmSync(MAIL, { force: true });
execSync(`mariadb -S /tmp/my/s.sock -uroot -e "DROP DATABASE rd; CREATE DATABASE rd"`);
const srv = spawn('php', ['-d', 'sendmail_path=/tmp/tools/fakemail', '-S', 'localhost:8099', '-t', D], {
  env: { ...process.env, PHP_CLI_SERVER_WORKERS: 6 },
  detached: true,
  stdio: ['ignore', 'ignore', fs.openSync('/tmp/php.log', 'w')],
});
const mailLink = k => [...fs.readFileSync(MAIL, 'utf8').matchAll(new RegExp(`${B}/\\?${k}=\\w+`, 'g'))].pop()[0],
  wait = (p, ms = 700) => p.waitForTimeout(ms);
const client = () => {
  let ck = '';
  const f = async (a, body, h = {}) => {
    const r = await fetch(B + '/api.php?a=' + a, {
      method: body !== undefined ? 'POST' : 'GET',
      headers: {
        ...(ck && { cookie: ck }),
        ...(body !== undefined && { 'X-Race-Desk': '1', 'content-type': 'application/json' }),
        ...h,
      },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const s = r.headers.get('set-cookie');
    if (s) ck = s.split(';')[0];
    return { s: r.status, j: await r.json().catch(() => null), h: r.headers };
  };
  return f;
};
Lists.start({ irc: Lists.SEABHAC });
(async () => {
  await new Promise(r => setTimeout(r, 700));
  const br = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }),
    errs = [];
  const tab = async (w = 1200) => {
    const p = await (
      await br.newContext({ viewport: { width: w, height: 850 }, permissions: ['clipboard-read', 'clipboard-write'] })
    ).newPage();
    p.on('pageerror', e => errs.push(e.stack));
    p.on('console', m => m.type() === 'error' && !/status of 4/.test(m.text()) && errs.push(m.text()));
    return p;
  };
  const a = await tab();
  await a.goto(B);
  await wait(a);
  await a.fill('#d-key', 'wrong wrong wrong');
  await a.fill('#d-name', 'Office One');
  await a.fill('#d-email', 'office@example.org');
  await a.fill('#d-pass', 'office password');
  await a.click('.sign .primary');
  await wait(a, 900);
  assert(/not the set-up phrase/.test(await a.innerText('.sign')));
  await a.fill('#d-key', 'a long set-up phrase');
  await a.click('.sign .primary');
  await a.waitForSelector('#desk', { timeout: 15000 });
  await wait(a, 1500);
  ok('set up');
  await a.screenshot({ path: '/tmp/h1.png' });
  await a.evaluate(() => (location.hash = '#admin-season'));
  await wait(a);
  await a.selectOption('#season', '2027');
  await wait(a, 300);
  await a.click('text=Copy races from another season');
  await a.click('#dlg-save');
  await a.waitForSelector('text=19 races copied', { timeout: 15000 });
  await wait(a);
  await a.click('text=Publish all races');
  await a.waitForSelector('text=Races published', { timeout: 15000 });
  await a.click('text=Edit season');
  await a.selectOption('#d-status', 'open');
  await a.click('#dlg-save');
  await wait(a, 1500);
  ok('2027 open');
  const g = await tab(390);
  await g.goto(B);
  await wait(g);
  assert(/ISORA 2027/.test(await g.innerText('h1')));
  await g.screenshot({ path: '/tmp/h2.png' });
  assert.equal(await g.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  ok('public pages without sign-in');
  await g.click('text=Sign in');
  await wait(g, 300);
  await g.screenshot({ path: '/tmp/h3.png' });
  await g.click('text=Create an account');
  await g.fill('#d-name', 'Alex Test');
  await g.fill('#d-email', 'alex@example.com');
  await g.fill('#d-pass', 'short');
  await g.click('.sign .primary');
  await wait(g);
  assert(/at least 10/.test(await g.innerText('.note')));
  await g.fill('#d-pass', 'alex password 1');
  await g.click('.sign .primary');
  await wait(g, 900);
  assert(/Check your email/.test(await g.innerText('main')));
  await g.goto(mailLink('verify'));
  await wait(g, 1200);
  assert(/Your details/.test(await g.innerText('main')));
  assert(!g.url().includes('verify'));
  ok('register and confirm');
  await g.click('text=Add your details');
  for (const [k, v] of Object.entries({
    name: 'Alex Test',
    email: 'alex@example.com',
    mobile: '+353 555 0101',
    shoreName: 'Sam',
    shorePhone: '+353 555 0102',
  }))
    await g.fill('#d-' + k, v);
  await g.selectOption('#d-age', 'over');
  await g.click('#dlg-save');
  await wait(g);
  await g.click('text=Add your boat');
  for (const [k, v] of Object.entries({
    name: 'Séabhac',
    sail: 'IRL 9999',
    design: 'J/109',
    tcc: '1.012',
    tcc2: '0.998',
  }))
    await g.fill('#d-' + k, v);
  // the club is a drop-down of the race office's clubs, with a box for one that is not listed
  {
    const names = await g.locator('#d-club option').allInnerTexts();
    assert(names.length > 3 && names[0] === 'Choose a club' && names.at(-1) === 'Not listed', names.join());
    assert.deepEqual(
      names.slice(1, -1),
      [...names.slice(1, -1)].sort((x, y) => x.localeCompare(y)),
    );
    assert(!(await g.isVisible('#d-clubOther')));
    assert.deepEqual(await g.locator('#d-cls option').allInnerTexts(), ['IRC', 'IRC Non-Spinnaker', 'YTC']);
    assert(
      /tick "Sailing double-handed"/.test(await g.locator('label.field', { hasText: 'Class' }).first().innerText()),
    );
    await g.selectOption('#d-club', '__other');
    assert(await g.isVisible('#d-clubOther'));
    await g.fill('#d-clubOther', 'Test Harbour SC');
    await g.screenshot({ path: '/tmp/club.png' });
    await g.click('#dlg-save');
    await wait(g);
    await g.locator('[data-dialog=myboat][data-bid]').first().click();
    await wait(g, 400);
    assert.equal(await g.inputValue('#d-club'), 'Test Harbour SC');
    assert(!(await g.isVisible('#d-clubOther')));
    await g.selectOption('#d-club', names[1]);
    await g.click('#dlg-save');
    await wait(g);
    await g.locator('[data-dialog=myboat][data-bid]').first().click();
    await wait(g, 400);
    assert.equal(await g.inputValue('#d-club'), names[1]);
    assert(!(await g.locator('#d-club option').allInnerTexts()).includes('Test Harbour SC'));
    await g.selectOption('#d-club', '');
    await g.click('#dlg-save');
    await wait(g);
    console.log('ok club chosen from a list, or typed when not listed');
  }
  await g.click('text=Choose races');
  await g.check('#d-races-2027-6o1');
  await g.click('#dlg-save');
  await wait(g);
  assert(/due now/.test(await g.innerText('#dlg')));
  await g.click('#dlg [data-act=close]');
  await wait(g, 300);
  await g.locator('[data-dialog=mycert]').first().click();
  await g.check('#d-v-secondary');
  await g.click('#dlg-save');
  await wait(g);
  await g.locator('[data-dialog=sign]').first().click();
  await g.fill('#d-signed', 'Alex Test');
  await g.check('#d-agree-on');
  await g.check('#d-privacy-on');
  await g.click('#dlg-save');
  await wait(g);
  ok('entered, certificate chosen, signed');
  await a.evaluate(() => {
    location.hash = '#admin-inbox';
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await wait(a, 1000);
  await a.click('text=Accept all');
  await a.waitForSelector('text=/All .*accepted/');
  await wait(a, 1500);
  await g.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await wait(g, 900);
  const t = await g.innerText('main');
  assert(/Accepted/.test(t) && /€150 due/.test(t) && /Ready|outstanding/.test(t));
  ok('accepted, status back to competitor');
  await a.evaluate(() => (location.hash = '#admin-accounts'));
  await wait(a, 900);
  await a.screenshot({ path: '/tmp/h4.png' });
  assert(/alex@example.com/.test(await a.innerText('main')));
  const [dl] = await Promise.all([
    a.waitForEvent('download'),
    a.evaluate(() => {
      State.filters.erace = '2027-6o1';
      ACT.csventries();
    }),
  ]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  assert(/Séabhac,IRL 9999,J\/109,,Alex Test,0.998/.test(csv));
  ok('Sailwave export');
  if (fs.existsSync('/tmp/real/339.html')) {
    await a.evaluate(() => {
      location.hash = '#admin-results';
      State.season = '2026';
    });
    await wait(a, 400);
    await a.setInputFiles('#swfile', '/tmp/real/339.html');
    await wait(a, 900);
    assert(/18 races, 3 series tables, 37 boats/.test(await a.innerText('main')));
    assert(/37 already on file/.test(await a.innerText('main')));
    ok('Sailwave import');
  }

  /* ---------- getting round the rules ---------- */
  const anon = client(),
    c = client(),
    m = client(),
    adm = client(),
    id = await (async () => {
      assert.equal((await c('login', { email: 'ALEX@example.com', pass: 'alex password 1' })).s, 200);
      return (await c('me')).j.id;
    })();
  assert.equal((await adm('login', { email: 'office@example.org', pass: 'office password' })).s, 200);
  const seen = async f => new Set((await f('sync&since=0')).j.docs.map(d => d[0]));
  assert.deepEqual([...(await seen(anon))], ['public']);
  assert.deepEqual([...(await seen(c))].sort(), ['feedback', 'portal', 'public']);
  assert(!JSON.stringify((await anon('sync&since=0')).j).match(/example\.com|0101|0102/));
  ok('visitors see published data only');
  assert.equal((await anon('write', { path: 'public/site', data: {} })).s, 401);
  for (const p of ['public/site', 'boats/x', 'entries/x', 'feedback/' + id, 'settings/site', 'portal/u0000', 'users/x'])
    assert.equal((await c('write', { path: p, data: { x: 1 } })).s, 403, p);
  assert.equal((await c('write', { path: 'portal/' + id, delete: true })).s, 403);
  assert.equal((await adm('write', { path: 'portal/' + id, data: {} })).s, 403);
  for (const p of ['../x', 'boats/a/b', 'boats/', "boats/'"])
    assert.equal((await adm('write', { path: p, data: {} })).s, 400, p);
  assert.equal((await adm('write', { path: 'boats/x', data: [1] })).s, 400);
  assert.equal((await c('users')).s, 404);
  assert.equal((await c('manage', { id, do: 'admin' })).s, 404);
  ok('competitors cannot write office data or promote themselves');
  assert.equal((await c('write', { path: 'portal/' + id, data: {} }, { 'X-Race-Desk': '' })).s, 403);
  assert.equal((await c('logout', {}, { 'Sec-Fetch-Site': 'cross-site' })).s, 403);
  ok('requests from other sites refused');
  const mine = async () => (await c('sync&since=0')).j.docs.find(d => d[0] === 'portal')[2],
    p0 = await mine(),
    ek = Object.keys(p0.entries)[0],
    x = structuredClone(p0),
    bid = p0.entries[ek].bid;
  x.entries[ek].certs = [
    { v: 'primary', at: 1 },
    { v: 'primary', at: 1 },
  ];
  x.entries[ek].decl = { name: 'Someone Else', at: 5, ver: 9 };
  x.boats[bid].tcc = 0.5;
  x.boats[bid].at = 1;
  const before = Date.now();
  assert.equal((await c('write', { path: 'portal/' + id, data: x })).s, 200);
  const p1 = await mine();
  assert.equal(p1.entries[ek].certs[0].v, 'secondary');
  assert(p1.entries[ek].certs[1].at >= before - 2000);
  assert.equal(p1.entries[ek].decl.name, 'Alex Test');
  assert(p1.boats[bid].at >= before - 2000);
  ok('times cannot be backdated, signatures cannot be changed');
  assert.equal((await c('write', { path: 'portal/' + id, data: { boats: {}, entries: {} } })).s, 200);
  assert.equal(Object.keys((await mine()).entries).length, 1);
  ok('an old tab cannot wipe entries');
  assert.equal((await c('write', { path: 'portal/' + id, data: { profile: { name: 'x'.repeat(300000) } } })).s, 413);
  assert.equal(
    (await anon('setup', { key: 'a long set-up phrase', name: 'x', email: 'x@example.com', pass: '1234567890' })).s,
    403,
  );
  for (const f of ['forgot']) {
    const n1 = await anon(f, { email: 'nobody@example.com' }),
      n2 = await anon(f, { email: 'alex@example.com' });
    assert.deepEqual([n1.s, n1.j], [n2.s, n2.j]);
  }
  const r1 = await anon('register', { name: 'A', email: 'alex@example.com', pass: '1234567890' });
  assert.deepEqual([r1.s, r1.j], [200, { ok: true }]);
  ok('does not reveal who has an account');
  const tok = mailLink('reset').split('=')[1];
  assert.equal((await m('reset', { token: 'f'.repeat(64), pass: 'new password 1' })).s, 400);
  assert.equal((await m('verify', { token: tok })).s, 400);
  assert.equal((await m('reset', { token: tok, pass: 'new password 1' })).s, 200);
  assert.equal((await m('reset', { token: tok, pass: 'new password 2' })).s, 400);
  assert.equal((await c('me')).j.id, null);
  ok('reset works once and signs out other devices');
  let codes = [];
  for (let i = 0; i < 12; i++) codes.push((await anon('login', { email: 'alex@example.com', pass: 'guess' + i })).s);
  assert(codes.includes(429));
  ok('password guessing slowed');
  assert.equal((await adm('manage', { id: (await adm('me')).j.id, do: 'competitor' })).s, 400);
  const N = 40,
    r0 = (await adm('me'), (await adm('sync&since=0')).j.rev);
  const w = await Promise.all(
    Array.from({ length: N }, (_, i) => adm('write', { path: 'settings/t' + i, data: { i } })),
  );
  assert(w.every(r => r.s === 200));
  const after = (await adm('sync&since=' + r0)).j;
  assert.equal(after.docs.length, N);
  assert.equal(after.rev, r0 + N);
  ok('40 writes at once, none lost');
  const feed = await anon('feed');
  assert.equal(feed.h.get('access-control-allow-origin'), '*');
  assert(feed.j.races.length === 38 && feed.j.results.length === 18 && !JSON.stringify(feed.j).includes('"ref"'));
  ok('data feed');
  assert.equal((await adm('manage', { id, do: 'delete' })).s, 200);
  assert.equal((await m('me')).j.id, null);
  assert(!(await adm('sync&since=0')).j.docs.some(d => d[0] === 'portal'));
  ok('account deletion removes personal record');
  const pg = await fetch(B);
  console.log(pg.headers.get('content-security-policy').slice(0, 60));
  console.log('page errors', errs);
  console.log(
    fs
      .readFileSync('/tmp/php.log', 'utf8')
      .split('\n')
      .filter(l => /race desk|PHP|Warn|Fatal/.test(l))
      .slice(0, 5),
  );
  await br.close();
})()
  .catch(e => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => {
    try {
      process.kill(-srv.pid);
    } catch {}
    setTimeout(() => process.exit(), 300);
  });
