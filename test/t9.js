/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Entries accepted automatically, with no race office page open, and paying without PayPal, on the separate version.
const { chromium } = require('/opt/node-tools/node_modules/playwright-core'),
  { spawn, execSync } = require('child_process'),
  fs = require('fs'),
  Lists = require('./lists.js'),
  assert = require('assert');
const D = __dirname + '/../dist/racedesk',
  B = 'http://localhost:8099',
  MAIL = '/tmp/mails.txt',
  ok = m => console.log('ok', m),
  L = require('../app/lib.js');
fs.writeFileSync(
  D + '/inc/config.php',
  `<?php return ['dsn'=>'mysql:host=127.0.0.1;port=3307;dbname=rd;charset=utf8mb4','user'=>'rd','password'=>'rdpw','prefix'=>'racedesk_','url'=>'${B}','mail_from'=>'racing@example.org',${Lists.CONFIG},'setup_key'=>'a long set-up phrase','paypal'=>['mode'=>'sandbox','client_id'=>'id','secret'=>'secret','api'=>'http://localhost:8098']];`,
);
fs.writeFileSync('/tmp/tools/fakemail', '#!/bin/sh\ncat >> ' + MAIL + '\n', { mode: 0o755 });
fs.rmSync(MAIL, { force: true });
const sql = q => execSync('mariadb -N -S /tmp/my/s.sock -uroot rd', { input: q }).toString();
execSync('mariadb -S /tmp/my/s.sock -uroot -e "DROP DATABASE rd; CREATE DATABASE rd"');
const srv = spawn('php', ['-d', 'sendmail_path=/tmp/tools/fakemail', '-S', 'localhost:8099', '-t', D], {
  env: { ...process.env, PHP_CLI_SERVER_WORKERS: 6 },
  detached: true,
  stdio: ['ignore', 'ignore', fs.openSync('/tmp/php.log', 'w')],
});
fs.rmSync('/tmp/fakepp.json', { force: true });
const pps = spawn('php', ['-S', 'localhost:8098', __dirname + '/fakepaypal.php'], { detached: true, stdio: 'ignore' }),
  pp = async (p, b) =>
    (await fetch('http://localhost:8098' + p, b && { method: 'POST', body: JSON.stringify(b) })).json();
const mailLink = k => [...fs.readFileSync(MAIL, 'utf8').matchAll(new RegExp(`${B}/\\?${k}=\\w+`, 'g'))].pop()[0],
  wait = (p, ms = 900) => p.waitForTimeout(ms);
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
const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10),
  PW = 'a good password';
const CONF = D + '/inc/config.php',
  FULL = fs.readFileSync(CONF, 'utf8');
fs.writeFileSync(CONF, FULL.replace(/'client_id'\s*=>\s*'[^']*'/, "'client_id'=>''"));
Lists.start({ irc: Lists.SEABHAC });
(async () => {
  await new Promise(r => setTimeout(r, 700));
  const adm = client(),
    sk = client(),
    kim = client(),
    eve = client(),
    docs = async (c, col) =>
      Object.fromEntries((await adm('sync&since=0')).j.docs.filter(d => d[0] === col).map(d => [d[1], d[2]]));
  assert.equal(
    (await adm('setup', { key: 'a long set-up phrase', name: 'Office One', email: 'office@example.org', pass: PW })).s,
    200,
  );
  const join = async (c, name, email) => {
    await c('register', { name, email, pass: PW });
    assert.equal((await c('verify', { token: mailLink('verify').split('=')[1] })).s, 200);
    return (await c('me')).j.id;
  };
  const U = {
      sk: await join(sk, 'Alex Test', 'alex@example.com'),
      kim: await join(kim, 'Kim Young', 'kim@example.com'),
      eve: await join(eve, 'Eve Other', 'eve@example.com'),
    },
    C = { sk, kim, eve },
    N = { sk: 'Alex Test', kim: 'Kim Young', eve: 'Eve Other' };
  const w = async (path, data) => {
      const r = await adm('write', { path, data });
      assert.equal(r.s, 200, path);
    },
    season = async x => w('seasons/2027', { ...(await docs(adm, 'seasons'))['2027'], status: 'open', ...x });
  const race = (id, code, x = {}) =>
    w('races/' + id, {
      seasonId: '2027',
      code,
      name: 'Test race',
      series: 'CI',
      date: day(12),
      time: '08:00',
      entryBy: day(5) + 'T08:00',
      ratingBy: day(5) + 'T08:00',
      declBy: '',
      status: 'scheduled',
      published: true,
      ...x,
    });
  await season({});
  await race('r1', '01O1');
  await race('r2', '02O2');
  await race('r3', '03O3');
  await race('late', '04O4', { entryBy: day(-1) + 'T08:00' });
  await w('boats/old', { name: 'Old Friend', sail: 'IRL 1234', cls: 'IRC', ratings: [], skipperId: '' });
  const send = (who, boat, ids, x = {}) =>
    C[who]('write', {
      path: 'portal/' + U[who],
      data: {
        profile: {
          name: N[who],
          email: who + '@example.com',
          mobile: '+353 555 0101',
          shoreName: 'Pat',
          shorePhone: '+353 555 0102',
          age: 'over',
          dob: '',
        },
        cats: x.cats,
        boats: { b1: { design: 'J/109', cls: 'IRC', tcc: 1.012, tcc2: 0.998, ...boat } },
        entries: Object.fromEntries(
          ids.map(id => [id + '__b1', { raceId: id, bid: 'b1', skipper: N[who], certs: [], withdrawn: false, ...x.e }]),
        ),
      },
    });
  const mineOf = async who =>
      Object.values(await docs(adm, 'entries'))
        .filter(e => e.portal?.uid === U[who])
        .map(e => e.raceId + ' ' + e.status)
        .sort()
        .join(),
    anonList = async id => (await client()('sync&since=0')).j.docs.find(d => d[1] === 'e_' + id)?.[2].items;

  await send('sk', { name: 'Séabhac', sail: 'IRL 9999' }, ['r1']);
  assert.equal(await mineOf('sk'), '');
  ok('off by default: waits');
  await season({ auto: 'now' });
  assert.equal(await mineOf('sk'), 'r1 accepted');
  await send('sk', { name: 'Séabhac', sail: 'IRL 9999' }, ['r1', 'r2', 'late']);
  assert.equal(await mineOf('sk'), 'r1 accepted,r2 accepted');
  await eve('ratings', {});
  assert.deepEqual((({ id, ref, ...x }) => x)((await anonList('r1'))[0]), {
    boat: 'Séabhac',
    sail: 'IRL 9999',
    design: 'J/109',
    club: '',
    cls: 'IRC',
    skipper: 'Alex Test',
    rating: 1.012,
    cert: 'primary',
    band: 'IRC Class 1',
    decl: false,
    status: 'accepted',
  });
  // an update that changes what a list holds rewrites the published lists by itself, with no race office page open
  sql(
    `UPDATE racedesk_docs SET body = REPLACE(body, '"band":"IRC Class 1",', '') WHERE col='public' AND id='e_r1'; UPDATE racedesk_meta SET v=1 WHERE k='listsfmt'`,
  );
  assert.equal((await anonList('r1'))[0].band, 'IRC Class 1');
  assert.equal(+sql("SELECT v FROM racedesk_meta WHERE k='listsfmt'"), 2);
  console.log('ok published lists are rewritten once after an update');
  assert.equal((await sk('sync&since=0')).j.docs.find(d => d[0] === 'feedback')[2].entries.r1__b1.status, 'accepted');
  assert.equal(Object.keys(await docs(adm, 'skippers')).length > 0, true);
  ok('straight away: accepted, public and told to the skipper, late entry waits, no office page open');
  await send('sk', { name: 'Séabhac', sail: 'IRL 9999' }, ['r1'], { e: { withdrawn: true } });
  assert.equal((await anonList('r1'))[0].status, 'accepted');
  assert.equal((await anonList('r2')).length, 1);
  await send('sk', { name: 'Séabhac', sail: 'IRL 9999' }, ['r1']);
  assert.equal((await anonList('r1'))[0].status, 'accepted');
  ok('a withdrawal sent by a skipper is ignored: the entry stands');

  await send('eve', { name: 'Old Friend', sail: 'irl-1234' }, ['r1']);
  assert.equal(await mineOf('eve'), '');
  assert.equal((await docs(adm, 'boats')).old.portal, undefined);
  await send('eve', { name: 'Copycat', sail: 'IRL9999' }, ['r1']);
  assert.equal(await mineOf('eve'), '');
  await send('eve', { name: '', sail: 'X1' }, ['r1']);
  await send('eve', { name: 'X', sail: 'X1', cls: '<b>' }, ['r1']);
  assert.equal(await mineOf('eve'), '');
  ok('a boat already on file, or incomplete, waits for the office');
  // declined and deleted entries stay that way
  await send('eve', { name: 'New One', sail: 'GBR 77' }, ['r1', 'r2']);
  assert.equal(await mineOf('eve'), 'r1 accepted,r2 accepted');
  const E = Object.entries(await docs(adm, 'entries')).filter(([, e]) => e.portal?.uid === U.eve);
  await w('entries/' + E[0][0], { ...E[0][1], status: 'rejected' });
  await adm('write', { path: 'entries/' + E[1][0], delete: true });
  await send('eve', { name: 'New One', sail: 'GBR 77' }, ['r1', 'r2'], { e: { skipper: 'Someone Else' } });
  await season({ auto: 'now', name: 'ISORA 2027' });
  assert.equal(await mineOf('eve'), E[0][1].raceId + ' rejected');
  ok('declined or deleted by the office: never accepted again by itself');

  // once paid, without and then with PayPal
  await season({ auto: 'paid', payNote: 'Bank transfer to ISORA.\nReference: your sail number.' });
  await send('kim', { name: 'Kestrel', sail: 'GBR 88' }, ['r1']);
  assert.equal(await mineOf('kim'), '');
  let f = (await kim('fees')).j;
  assert.equal(f.mode, '');
  assert.equal(f.fees['2027_b1'].due, 75);
  assert(/Bank transfer/.test(f.how['2027']));
  assert(!/Bank transfer/.test(JSON.stringify((await client()('sync&since=0')).j)));
  const br = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }),
    errs = [];
  const tab = async (width, email) => {
    const p = await (await br.newContext({ viewport: { width, height: 850 } })).newPage();
    p.on('pageerror', e => errs.push(e.stack));
    p.on('console', m => m.type() === 'error' && !/status of 4/.test(m.text()) && errs.push(m.text()));
    await p.goto(B + '/#enter');
    await wait(p);
    if (!(await p.locator('.sign[data-mode=login]').count())) await p.click('text=I already have an account');
    await p.fill('#d-email', email);
    await p.fill('#d-pass', PW);
    await p.click('.sign .primary');
    await wait(p, 1500);
    return p;
  };
  const a = await tab(1250, 'office@example.org');
  await wait(a, 2500);
  const s = await tab(390, 'kim@example.com'),
    txt = p => p.innerText('main'),
    go = async (p, h) => {
      await p.evaluate(h => (location.hash = h), h);
      await wait(p, 600);
    };
  let t = await txt(s);
  assert(/€75(\.00)? due/.test(t), t);
  assert(/How to pay\s+Bank transfer to ISORA\.\s+Reference: your sail number\./.test(t));
  assert(/Accepted once paid/.test(t));
  await s.screenshot({ path: '/tmp/a1.png', fullPage: true });
  await s.click('text=Choose races');
  await wait(s, 400);
  assert(/accepted once it is paid/.test(await s.innerText('#dlg-body')));
  await s.check('[name=races][value=r2]');
  await s.click('#dlg-save');
  await wait(s, 2500);
  t = await s.innerText('#dlg');
  assert(/€150(\.00)? is due now/.test(t) && /Bank transfer/.test(t), t);
  await s.screenshot({ path: '/tmp/a2.png' });
  await s.click('#dlg [data-act=close]');
  ok('skipper sees the amount and how to pay without PayPal');
  await go(a, '#admin-fees');
  t = await txt(a);
  assert(/PayPal is not set up, so owners cannot pay online/.test(t) && /Bank transfer/.test(t));
  await a.screenshot({ path: '/tmp/a3.png' });
  await a.click('text=Change this');
  await a.fill('#d-payNote', 'Ask the treasurer.');
  await a.click('#dlg-save');
  await wait(a, 1500);
  assert(/Ask the treasurer/.test(await txt(a)));
  await go(a, '#admin-inbox');
  assert(/accepts entries automatically once they are paid/.test(await txt(a)));
  await a.screenshot({ path: '/tmp/a4.png', fullPage: true });
  await go(a, '#admin-season');
  await a.click('text=Edit season');
  await wait(a, 400);
  assert.equal(await a.inputValue('#d-auto'), 'paid');
  await a.locator('#d-auto').scrollIntoViewIfNeeded();
  await a.screenshot({ path: '/tmp/a5.png' });
  await a.click('#dlg-save');
  await wait(a, 1500);
  assert.equal((await docs(adm, 'seasons'))['2027'].auto, 'paid');
  assert.equal(await mineOf('kim'), '');
  ok('race office is told PayPal is missing, and can change the note and the setting');
  const before = JSON.stringify(await docs(adm, 'public'));
  await wait(a, 3000);
  assert.equal(JSON.stringify(await docs(adm, 'public')), before);
  await a.context().close();
  await s.context().close();
  fs.writeFileSync(CONF, FULL);
  await new Promise(r => setTimeout(r, 4500));
  const id = (await kim('pay', { sid: '2027', bid: 'b1' })).j.go.split('=')[1];
  await fetch('http://localhost:8098/approve?token=' + id, { redirect: 'manual' });
  assert.equal(await mineOf('kim'), '');
  assert.equal((await kim('paid', { order: id })).j.status, 'paid');
  assert.equal(await mineOf('kim'), 'r1 accepted,r2 accepted');
  assert.equal(
    (await anonList('r2')).some(x => x.boat === 'Kestrel'),
    true,
  );
  ok('paid through PayPal: accepted at once');
  await send('kim', { name: 'Kestrel', sail: 'GBR 88' }, ['r1', 'r2', 'r3']);
  assert.equal(await mineOf('kim'), 'r1 accepted,r2 accepted');
  const bid = Object.entries(await docs(adm, 'boats')).find(([, b]) => b.sail === 'GBR 88')[0];
  await w('accounts/2027__' + bid, { cat: 'single', payments: [{ amt: 75, date: day(0), method: 'Cash', ref: '' }] });
  assert.equal(await mineOf('kim'), 'r1 accepted,r2 accepted,r3 accepted');
  ok('another race waits for its fee; a payment the office records lets it in');
  console.log(
    'page errors',
    errs,
    fs
      .readFileSync('/tmp/php.log', 'utf8')
      .split('\n')
      .filter(l => /race desk:|PHP (Warn|Fatal|Notice|Depr)/.test(l))
      .slice(0, 9),
  );
  assert(!errs.length);
  await br.close();
})()
  .catch(e => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => {
    for (const x of [srv, pps])
      try {
        process.kill(-x.pid);
      } catch {}
    setTimeout(() => process.exit(), 300);
  });
