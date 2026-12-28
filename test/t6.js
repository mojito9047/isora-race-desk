/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Payments through a stand-in for PayPal, the entries feed and race day. Needs the same test database as t3.js.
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
{
  const s = { fees: { coastal: 75, offshore: 150, block: 650, sponsor: 1500 } },
    o = n => Array.from({ length: n }, () => ({ series: 'O' }));
  assert.equal(L.feeDue(s, 'single', o(4)), 600);
  assert.equal(L.feeDue(s, 'single', o(5)), 650);
  assert.equal(L.feeDue(s, 'single', [...o(6), { series: 'CI', status: 'cancelled' }]), 650);
  assert.equal(L.feeCapped(s, 'single', o(4)), false);
  assert.equal(L.feeCapped(s, 'single', o(5)), true);
  assert.equal(L.feeDue({ fees: { offshore: 150 } }, 'single', o(6)), 900);
  assert.equal(L.feeDue(s, 'single', [{ series: 'CI', status: 'cancelled' }]), 75);
  ok('pay per race is capped at the block fee over the season, and a cancelled race is still charged');
}
{
  assert.equal(L.ircClass({}, 'IRC', 1.07), 'IRC Class 0');
  assert.equal(L.ircClass({}, 'IRC', 1.069), 'IRC Class 1');
  assert.equal(L.ircClass({}, 'IRC 2-Handed', 1.009), 'IRC Class 2');
  assert.equal(L.ircClass({ bands: [1.1, 1.05] }, 'IRC', 1.07), 'IRC Class 1');
  assert.equal(L.ircClass({ bands: [1, 1.05] }, 'IRC', 1.07), 'IRC Class 0');
  assert.equal(L.ircClass({}, 'YTC', 1.0), '');
  assert.equal(L.ircClass({}, 'IRC', null), null);
  ok("IRC classes come from the season's rating bands");
}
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
Lists.start({ irc: Lists.SEABHAC });
(async () => {
  await new Promise(r => setTimeout(r, 700));
  const adm = client(),
    sk = client(),
    sam = client(),
    kim = client(),
    anon = client();
  assert.equal(
    (await adm('setup', { key: 'a long set-up phrase', name: 'Office One', email: 'office@example.org', pass: PW })).s,
    200,
  );
  const join = async (c, name, email) => {
    await c('register', { name, email, pass: PW });
    assert.equal((await c('verify', { token: mailLink('verify').split('=')[1] })).s, 200);
    return (await c('me')).j.id;
  };
  const skid = await join(sk, 'Alex Test', 'alex@example.com'),
    samid = await join(sam, 'Sam Crew', 'sam@example.com'),
    kimid = await join(kim, 'Kim Young', 'kim@example.com');
  const site = (await adm('sync&since=0')).j.docs,
    S27 = site.find(d => d[0] === 'seasons' && d[1] === '2027')[2];
  await adm('write', { path: 'seasons/2027', data: { ...S27, status: 'open' } });
  const race = (id, code, date) =>
    adm('write', {
      path: 'races/' + id,
      data: {
        seasonId: '2027',
        code,
        name: 'Test race',
        series: 'O',
        date,
        time: '08:00',
        entryBy: day(-1) + 'T08:00',
        ratingBy: day(-1) + 'T08:00',
        declBy: '',
        status: 'scheduled',
        published: true,
      },
    });
  const put = (id, code, date, x = {}) =>
    adm('write', {
      path: 'races/' + id,
      data: {
        seasonId: '2027',
        code,
        name: 'Test race',
        series: 'CI',
        date,
        time: '08:00',
        entryBy: day(5) + 'T08:00',
        ratingBy: day(5) + 'T08:00',
        declBy: '',
        status: 'scheduled',
        published: true,
        ...x,
      },
    });
  await put('r1', '01O1', day(12));
  await put('r2', '02O2', day(20));
  await put('r0', '00O9', day(-1), { ratingBy: day(-3) + 'T08:00' });
  await put('rh', '09O9', day(30), { published: false });
  const boat = {
      name: 'Séabhac',
      sail: 'IRL 9999',
      design: 'J/109',
      cls: 'IRC',
      tcc: 1.012,
      tcc2: 0.998,
      certDate: '2027-01-05',
      certDate2: '2027-01-06',
      colour: 'White',
      mmsi: '232001',
    },
    ent = (id, x) => ({ raceId: id, bid: 'b1', skipper: 'Alex Test', certs: [], withdrawn: false, ...x });
  const prof = {
      name: 'Alex Test',
      email: 'alex@example.com',
      mobile: '+353 555 0101',
      shoreName: 'Pat',
      shorePhone: '+353 555 0102',
      age: 'over',
      dob: '',
    },
    mine = es => sk('write', { path: 'portal/' + skid, data: { profile: prof, boats: { b1: boat }, entries: es } });
  await mine({});
  const br = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }),
    errs = [];
  const tab = async (w, email, url = B + '/#enter') => {
    const p = await (await br.newContext({ viewport: { width: w, height: 850 } })).newPage();
    p.on('pageerror', e => errs.push(e.stack));
    p.on('console', m => m.type() === 'error' && !/status of 4/.test(m.text()) && errs.push(m.text()));
    await p.goto(url);
    await wait(p);
    if (email) {
      if (!(await p.locator('.sign[data-mode=login]').count())) await p.click('text=I already have an account');
      await p.fill('#d-email', email);
      await p.fill('#d-pass', PW);
      await p.click('.sign .primary');
      await wait(p, 1500);
    }
    return p;
  };
  const poke = async p => {
    await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await wait(p);
  };
  const a = await tab(1250, 'office@example.org'),
    s = await tab(390, 'alex@example.com'),
    go = async (p, h) => {
      await p.evaluate(h => (location.hash = h), h);
      await wait(p, 600);
    },
    fee = async () => (await sk('fees')).j.fees['2027_b1'];
  // pay on entry
  await s.click('[data-dialog=choose]');
  await s.locator('#dlg label.check', { hasText: '01O1' }).click();
  await s.click('#dlg-save');
  await wait(s, 1500);
  assert(/Entry sent[\s\S]*75\.?0?0? is due now/.test(await s.innerText('#dlg')));
  await s.screenshot({ path: '/tmp/p1.png' });
  assert(/test mode/.test(await s.innerText('#dlg')));
  await poke(a);
  await go(a, '#admin-inbox');
  assert(/Unpaid,.*75.* due/.test(await a.innerText('main')));
  await a.screenshot({ path: '/tmp/p2.png' });
  ok('payment asked for on entry, and the office sees the entry as unpaid');
  await s.click('#dlg [data-act=pay]');
  await wait(s, 3500);
  assert(/confirmed your payment of.*75[\s\S]*test/.test(await s.innerText('#dlg')));
  assert(!/paid=/.test(s.url()));
  await s.click('text=Close');
  assert(/Entry fees[\s\S]*Paid/.test(await s.innerText('main')));
  await s.screenshot({ path: '/tmp/p3.png', fullPage: true });
  assert.equal((await fee()).paid, 75);
  await poke(a);
  assert(/Fees paid/.test(await a.innerText('main')));
  ok('paid and recorded for skipper and office');
  await a.click('text=Accept');
  await wait(a, 2500);
  for (const i of [1, 2]) {
    const b = a.locator('main [data-act=accept]').first();
    if (await b.count()) {
      await b.click();
      await wait(a, 1800);
    }
  }
  await go(a, '#admin-fees');
  let t = await a.innerText('main');
  assert(/PayPal payments[\s\S]*Séabhac[\s\S]*CAPORDER1 \(test\)/.test(t));
  await a.screenshot({ path: '/tmp/p4.png', fullPage: true });
  // second race: only the difference; cheating; two orders at once
  await mine({ r1__b1: ent('r1'), r2__b1: ent('r2') });
  assert.equal((await fee()).due, 150);
  const start = async () => (await sk('pay', { sid: '2027', bid: 'b1', amount: 1 })).j.go.split('=')[1],
    app = id => fetch('http://localhost:8098/approve?token=' + id, { redirect: 'manual' }),
    kimPay = await kim('pay', { sid: '2027', bid: 'b1' });
  assert.equal(kimPay.s, 400);
  assert.equal((await anon('pay', { sid: '2027', bid: 'b1' })).s, 401);
  const o2 = await start(),
    o3 = await start();
  assert.equal((await pp('/dump')).o[o2].purchase_units[0].amount.value, '75.00');
  assert.equal((await sk('paid', { order: o2 })).j.status, 'none');
  assert.equal((await kim('paid', { order: o2 })).s, 404);
  assert.equal((await sk('paid', { order: 'NOPE' })).s, 404);
  assert.equal((await sk('write', { path: 'payments/' + o2, data: {} })).s, 403);
  assert.equal((await adm('write', { path: 'payments/' + o2, data: {} })).s, 403);
  ok('amount set by the server, nobody can record a payment by hand as PayPal');
  await app(o2);
  await app(o3);
  await pp('/set', { mode: 'decline' });
  assert.equal((await sk('paid', { order: o2 })).s, 402);
  assert.equal((await fee()).paid, 75);
  await pp('/set', { mode: 'lost' });
  assert.equal((await sk('paid', { order: o2 })).s, 502);
  assert.deepEqual((await sk('fees')).j.unsure, [o2]);
  assert.equal((await sk('pay', { sid: '2027', bid: 'b1' })).s, 502);
  await pp('/set', { mode: '' });
  assert.equal((await sk('pay', { sid: '2027', bid: 'b1' })).j.error, 'paid');
  assert.equal((await fee()).paid, 150);
  assert.equal((await sk('paid', { order: o3 })).s, 409);
  await Promise.all([1, 2, 3].map(() => sk('paid', { order: o2 })));
  assert.equal((await pp('/dump')).caps, 2);
  assert.equal((await fee()).paid, 150);
  ok('declined card, lost answer and double payment all handled');
  // declined entry, refund
  await poke(a);
  await wait(a, 1500);
  await go(a, '#admin-inbox');
  while (await a.locator('main [data-act=decline]').count()) {
    await a.locator('main [data-act=decline]').first().click();
    await wait(a, 2000);
  }
  await go(a, '#admin-fees');
  assert(/refund due/.test(await a.innerText('main')));
  await go(a, '#admin');
  assert(/owed a refund/.test(await a.innerText('main')));
  const dump = await pp('/dump');
  dump.o[o2].purchase_units[0].payments.captures[0].status = 'REFUNDED';
  dump.o[o2].purchase_units[0].payments.refunds = [{ status: 'COMPLETED', amount: { value: '75.00' } }];
  await pp('/set', { o: dump.o });
  await go(a, '#admin-fees');
  await a
    .locator('[data-act=paycheck][data-id=' + o2 + ']')
    .first()
    .click();
  await wait(a, 1500);
  t = await a.innerText('main');
  assert(/Refunded/.test(t) && !/refund due/.test(t));
  assert.equal((await fee()).paid, 75);
  ok('refund due shown, then cleared once PayPal confirms the refund');
  // the feed
  const feed = async (q, h = {}) => {
    const r = await fetch(B + '/api.php?a=' + q, { headers: h });
    return { s: r.status, j: await r.json() };
  };
  assert.equal((await feed('races')).s, 404);
  assert.equal((await sk('feedkey', { on: true })).s, 404);
  await go(a, '#admin-share');
  await a.click('[data-act=feedkey]');
  await wait(a);
  const key = await a.inputValue('#d-copytext');
  await a.click('text=Close');
  await a.screenshot({ path: '/tmp/p5.png', fullPage: true });
  assert.equal((await feed('races')).s, 401);
  assert.equal((await feed('races', { 'X-Api-Key': 'isora_x' })).s, 401);
  assert.equal((await feed('races&key=' + key)).s, 401);
  const H = { 'X-Api-Key': key };
  const rs = (await feed('races', { Authorization: 'Bearer ' + key })).j.races;
  assert(rs.some(r => r.id === 'r1') && !rs.some(r => r.id === 'rh') && !rs[0].entries);
  assert.equal((await feed('race&id=rh', H)).s, 404);
  const one = async (id = 'r1') => (await feed('race&id=' + id, H)).j.entries[0];
  let e = await one();
  assert.deepEqual(
    [
      e.certificate,
      e.certificate_source,
      e.rating,
      e.rating_final,
      e.certificate_issued,
      e.secondary_available,
      e.certificate_declared_at,
    ],
    ['primary', 'assumed', 1.012, false, '2026-02-01', true, null],
  );
  await mine({ r1__b1: ent('r1', { certs: [{ v: 'secondary' }] }), r2__b1: ent('r2') });
  e = await one();
  assert.deepEqual(
    [e.certificate, e.certificate_source, e.rating, e.rating_final, e.certificate_issued],
    ['secondary', 'declared', 0.998, false, '2026-02-01'],
  );
  assert(e.certificate_declared_at);
  console.log(JSON.stringify(e));
  // deadline passes with the choice made before it, then the skipper changes their mind: no office page needed
  await a.close();
  await put('r1', '01O1', day(12), { ratingBy: L.toLocal(Date.now() + 60000) });
  const dl = L.toMs(L.toLocal(Date.now() + 60000));
  await wait(s, Math.max(0, dl - Date.now()) + 1500);
  await mine({ r1__b1: ent('r1', { certs: [{ v: 'secondary' }, { v: 'primary' }] }), r2__b1: ent('r2') });
  e = await one();
  assert.deepEqual(
    [e.certificate, e.certificate_source, e.rating, e.rating_final],
    ['secondary', 'declared', 0.998, true],
  );
  const doc = async p => (await adm('sync&since=0')).j.docs.find(d => d[0] + '/' + d[1] === p)[2],
    eid = (await adm('sync&since=0')).j.docs.find(d => d[0] === 'entries' && d[2]?.raceId === 'r1' && d[2].portal)[1];
  await adm('write', {
    path: 'entries/' + eid,
    data: {
      ...(await doc('entries/' + eid)),
      lock: { tcc: 1.02, cert: 'primary', at: Date.now(), by: 'office', why: 'x' },
    },
  });
  e = await one();
  assert.deepEqual(
    [e.certificate, e.certificate_source, e.rating, e.certificate_issued],
    ['primary', 'office', 1.02, null],
  );
  assert(
    !/555|example\.com|\bPat\b(?! Hogan)|mobile|232001/.test(JSON.stringify((await feed('races&entries=1', H)).j)),
  );
  assert(!(await feed('race&id=r2', H)).j.entries.length);
  ok('feed: certificate, rating, whether final and declared, no contact details');
  // race day
  const bt = (await doc('entries/' + eid)).boatId;
  const b = await tab(1250, 'office@example.org');
  await adm('write', {
    path: 'entries/r0__' + bt,
    data: { ...(await doc('entries/' + eid)), raceId: 'r0', lock: null, portal: { uid: skid, eid: 'r0__b1' } },
  });
  await mine({ r0__b1: ent('r0') });
  const D1 = x => sk('day', { eid: 'r0__b1', ...x }),
    T = day(-1) + 'T';
  await poke(s);
  let c = s.locator('.entry', { hasText: '01O1' });
  await c.locator('[data-dialog=daystart]').click();
  await s.check('#d-v-yes');
  await s.screenshot({ path: '/tmp/p6.png' });
  await s.click('#dlg-save');
  await wait(s);
  assert(/Going to start\s*Starting/.test(await c.innerText()));
  assert.equal((await one()).starting, 'yes');
  assert.equal(
    (await sk('day', { eid: 'r1__b1', do: 'finish', time: T + '10:00:00', correct: true, name: 'A' })).j.error,
    'early',
  );
  assert.equal((await D1({ do: 'start', v: 'yes' })).j.error, 'closed');
  assert.equal((await D1({ do: 'finish', time: T + '01:00:00', correct: true, name: 'A' })).j.error, 'time');
  assert.equal((await D1({ do: 'finish', time: day(1) + 'T10:00', correct: true, name: 'A' })).j.error, 'time');
  assert.equal((await D1({ do: 'finish', time: T + '10:00:00', name: 'A' })).s, 400);
  assert.equal((await kim('day', { eid: 'r0__b1', do: 'retire', time: T + '10:00' })).s, 404);
  assert.equal((await kim('day', { entry: eid, do: 'retire', time: T + '10:00' })).s, 404);
  assert.equal((await kim('write', { path: 'raceday/x', data: {} })).s, 403);
  await poke(b);
  await go(b, '#admin');
  await b.selectOption('#season', '2027').catch(() => {});
  await wait(b);
  assert(/00O9: 1 boat has not declared/.test(await b.innerText('main')));
  c = s.locator('.entry', { hasText: '00O9' });
  assert(/Finish not declared/.test(await c.innerText()));
  {
    const card = s.locator('.mynow');
    assert(
      /Your race now/i.test(await card.innerText()) &&
        /00O9/.test(await card.innerText()) &&
        !/01O1/.test(await card.innerText()),
      await card.innerText().catch(() => 'no card'),
    );
    await s.screenshot({ path: '/tmp/p7b.png' });
    await card.locator('[data-dialog=dayfinish]').first().click();
    await wait(s, 300);
    assert(/Declare finish/.test(await s.innerText('#dlg-title')));
    await s.click('#dlg [data-act=close], #dlg-foot button:not(.primary)');
    await wait(s, 300);
  }
  await c.locator('[data-dialog=dayretire]').click();
  await s.fill('#d-time', T + '09:30');
  await s.fill('#d-note', 'Torn sail');
  await s.screenshot({ path: '/tmp/p7.png' });
  await s.click('#dlg-save');
  await wait(s);
  assert(/Retired 09:30/.test(await c.innerText()));
  await c.locator('[data-dialog=dayfinish]').click();
  await s.fill('#d-time', T + '18:12:34');
  await s.fill('#d-name', 'Alex Test');
  const says = async re => {
    await s.click('#dlg-save');
    await wait(s, 300);
    assert(re.test(await s.innerText('#dlg-err')), await s.innerText('#dlg-err'));
  };
  assert(!(await s.isVisible('#d-penalties')) && !(await s.isVisible('#d-who')));
  await says(/whether you took any penalties/);
  await s.check('#d-pen-yes');
  assert(await s.isVisible('#d-penalties'));
  await says(/what penalties you took/);
  await s.fill('#d-penalties', 'One turn at the first mark, 10:40, touched the mark');
  await says(/whether you were given instructions/);
  await s.check('#d-told-yes');
  await says(/who gave the instructions/);
  await s.fill('#d-who', 'Holyhead Coastguard');
  await s.fill('#d-what', 'Keep clear of the ferry channel');
  await s.fill('#d-engineOn', '53 20.1N 004 40.2W, 14:05');
  await s.fill('#d-engineOff', '53 21.0N 004 42.0W, 14:20');
  await s.fill('#d-conditions', 'SW 18 knots, flood tide, good');
  await says(/Tick the declaration/);
  await s.check('#d-correct-on');
  await s.screenshot({ path: '/tmp/p8.png', fullPage: true });
  await s.click('#dlg-save');
  await wait(s);
  assert(/Finished 18:12:34, penalty taken, authority instructions/.test(await c.innerText()));
  {
    const txt = await s
      .locator('.mynow')
      .innerText()
      .catch(() => '');
    assert(!/00O9/.test(txt), txt);
    assert(/Certificate in use\s+Primary/i.test(txt) && /1.020 set by the race office/.test(txt), txt);
    console.log('   card after finishing:', txt.replace(/\n/g, ' | ').slice(0, 200));
    await go(s, '#schedule');
    await wait(s, 400);
    await s.screenshot({ path: '/tmp/p9b.png' });
    assert.equal((await s.locator('.board a.in').count()) >= 1, true);
    await go(s, '#race-r1');
    await wait(s, 400);
    {
      const tx = await s.innerText('main');
      assert(/Already entered: Séabhac, entry accepted/.test(tx), tx);
      assert(!/Enter this race/.test(tx));
    }
    await s.screenshot({ path: '/tmp/p9c.png' });
    await go(s, '#enter');
    await wait(s, 400);
    c = s.locator('.entry', { hasText: '00O9' });
  }
  assert.equal((await D1({ do: 'finish', time: T + '18:12:34', correct: true, name: 'A' })).s, 400);
  assert.equal(
    (await D1({ do: 'finish', time: T + '18:12:34', correct: true, name: 'A', pen: 'yes', penalties: '', told: 'no' }))
      .s,
    400,
  );
  assert.equal(
    (
      await D1({
        do: 'finish',
        time: T + '18:12:34',
        correct: true,
        name: 'A',
        pen: 'none',
        told: 'yes',
        authority: { who: 'x' },
      })
    ).s,
    400,
  );
  await s.screenshot({ path: '/tmp/p9.png', fullPage: true });
  const f0 = await one('r0');
  assert.equal(f0.finished_at, new Date(L.toMs(T + '18:12') + 34000).toISOString().replace('.000', ''));
  assert.equal(f0.retired_at, null);
  await poke(b);
  await go(b, '#admin-day');
  await b.selectOption('#drace', 'r0');
  await wait(b, 300);
  t = await b.innerText('main');
  assert(/Finished 18:12:34/.test(t) && /Alex Test/.test(t));
  await b.screenshot({ path: '/tmp/p10.png', fullPage: true });
  await b.click('main [data-dialog=dayoffice]');
  await wait(b, 300);
  assert(/Retired at .* 09:30:00: Torn sail/.test(await b.innerText('#dlg-body')));
  {
    const said = await b.innerText('#dlg-body');
    for (const x of [
      'Finish declaration',
      'One turn at the first mark',
      'Holyhead Coastguard',
      'Keep clear of the ferry channel',
      '14:05',
      '14:20',
      'SW 18 knots',
    ])
      assert(said.includes(x), x);
  }
  await b.screenshot({ path: '/tmp/p11.png' });
  await b.click('#dlg [data-dialog=dayretire]');
  await b.fill('#d-time', T + '11:00');
  await b.click('#dlg-save');
  await wait(b, 1500);
  assert(/Retired 11:00/.test(await b.innerText('main')));
  ok('race day: start, retirement, finish and the office page');
  assert(
    !/Torn|raceday|payments/.test(JSON.stringify([(await anon('sync&since=0')).j, (await kim('sync&since=0')).j])),
  );
  for (const [w, h] of [[360, '#enter']]) {
    await s.setViewportSize({ width: w, height: 740 });
    await go(s, h);
    assert.equal(await s.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  }
  assert(+sql(`SELECT COUNT(*) FROM racedesk_docs WHERE col='raceday' AND gone=0 AND id LIKE '${skid}~%'`) > 0);
  assert.equal((await adm('manage', { id: skid, do: 'delete' })).s, 200);
  assert.equal(
    sql(`SELECT COUNT(*) FROM racedesk_docs WHERE col='raceday' AND gone=0 AND id LIKE '${skid}~%'`).trim(),
    '0',
  );
  ok('a deleted account leaves no race day records');
  console.log(
    'page errors',
    errs,
    fs
      .readFileSync('/tmp/php.log', 'utf8')
      .split('\n')
      .filter(l => /race desk:|PHP (Warn|Fatal|Notice|Depr)/.test(l))
      .slice(0, 9),
  );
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
