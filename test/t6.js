/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Payments through a stand-in for PayPal, the entries feed and race day. Needs the same test database as t3.js.
const { chromium } = require('/opt/node-tools/node_modules/playwright-core'),
  { spawn, execSync } = require('child_process'),
  fs = require('fs'),
  Lists = require('./lists.js'),
  assert = require('assert');
const DIST = __dirname + '/../dist/racedesk',
  BASE = 'http://localhost:8099',
  MAIL = '/tmp/mails.txt',
  ok = message => console.log('ok', message),
  Rules = require('../app/lib.js');
{
  const season = { fees: { coastal: 75, offshore: 150, block: 650, sponsor: 1500 } },
    offshore = count => Array.from({ length: count }, () => ({ series: 'O' }));
  assert.equal(Rules.feeDue(season, 'single', offshore(4)), 600);
  assert.equal(Rules.feeDue(season, 'single', offshore(5)), 650);
  assert.equal(Rules.feeDue(season, 'single', [...offshore(6), { series: 'CI', status: 'cancelled' }]), 650);
  assert.equal(Rules.feeCapped(season, 'single', offshore(4)), false);
  assert.equal(Rules.feeCapped(season, 'single', offshore(5)), true);
  assert.equal(Rules.feeDue({ fees: { offshore: 150 } }, 'single', offshore(6)), 900);
  assert.equal(Rules.feeDue(season, 'single', [{ series: 'CI', status: 'cancelled' }]), 75);
  ok('pay per race is capped at the block fee over the season, and a cancelled race is still charged');
  const races = [{ fee: 12 }, { fee: 5 }, { fee: 20 }],
    owed = paid => races.map((race, place) => Rules.raceOwes({ fees: {} }, races, place, paid));
  assert.deepEqual(owed(0), [12, 5, 20]);
  assert.deepEqual(owed(12), [0, 5, 20]);
  assert.deepEqual(owed(14.5), [0, 2.5, 20]);
  assert.deepEqual(owed(37), [0, 0, 0]);
  ok('what was paid counts for the races in the order they were entered');
}
{
  assert.equal(Rules.ircClass({}, 'IRC', 1.07), 'IRC Class 0');
  assert.equal(Rules.ircClass({}, 'IRC', 1.069), 'IRC Class 1');
  assert.equal(Rules.ircClass({}, 'IRC 2-Handed', 1.009), 'IRC Class 2');
  assert.equal(Rules.ircClass({ bands: [1.1, 1.05] }, 'IRC', 1.07), 'IRC Class 1');
  assert.equal(Rules.ircClass({ bands: [1, 1.05] }, 'IRC', 1.07), 'IRC Class 0');
  assert.equal(Rules.ircClass({}, 'YTC', 1.0), '');
  assert.equal(Rules.ircClass({}, 'IRC', null), null);
  ok("IRC classes come from the season's rating bands");
}
fs.writeFileSync(
  DIST + '/inc/config.php',
  `<?php return ['dsn'=>'mysql:host=127.0.0.1;port=3307;dbname=rd;charset=utf8mb4','user'=>'rd','password'=>'rdpw','prefix'=>'racedesk_','url'=>'${BASE}','mail_from'=>'racing@example.org',${Lists.CONFIG},'setup_key'=>'a long set-up phrase','paypal'=>['mode'=>'sandbox','client_id'=>'id','secret'=>'secret','api'=>'http://localhost:8098']];`,
);

// Emails are not sent but added to a file, where the test reads the links in them.
fs.writeFileSync('/tmp/tools/fakemail', '#!/bin/sh\ncat >> ' + MAIL + '\n', { mode: 0o755 });
fs.rmSync(MAIL, { force: true });

// Looks into the database directly, for what no page shows.
const sql = query => execSync('mariadb -N -S /tmp/my/s.sock -uroot rd', { input: query }).toString();
execSync('mariadb -S /tmp/my/s.sock -uroot -e "DROP DATABASE rd; CREATE DATABASE rd"');

// PHP's own small web server, serving the build in dist/racedesk.
const srv = spawn('php', ['-d', 'sendmail_path=/tmp/tools/fakemail', '-S', 'localhost:8099', '-t', DIST], {
  env: { ...process.env, PHP_CLI_SERVER_WORKERS: 6 },
  detached: true,
  stdio: ['ignore', 'ignore', fs.openSync('/tmp/php.log', 'w')],
});
fs.rmSync('/tmp/fakepp.json', { force: true });

// The stand-in for PayPal, and a way to talk to it.
const pps = spawn('php', ['-S', 'localhost:8098', __dirname + '/fakepaypal.php'], { detached: true, stdio: 'ignore' }),
  paypal = async (page, body) =>
    (await fetch('http://localhost:8098' + page, body && { method: 'POST', body: JSON.stringify(body) })).json();

// mailLink: the newest link of one kind (verify, reset, crew) in the emails sent so far. wait: gives the page time to
// ask the server and draw.
const mailLink = kind =>
    [...fs.readFileSync(MAIL, 'utf8').matchAll(new RegExp(`${BASE}/\\?${kind}=\\w+`, 'g'))].pop()[0],
  wait = (page, ms = 900) => page.waitForTimeout(ms);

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

// day(3) is the date in three days, as text.
const day = days => new Date(Date.now() + days * 864e5).toISOString().slice(0, 10),
  PASSWORD = 'a good password';
Lists.start({ irc: Lists.SEABHAC });

// Everything below is one story, told in order: each step works on what the steps before it left. An assert stops the
// test when something is not as it should be, and each ok(...) says what the lines above it have shown.
(async () => {
  await new Promise(resolve => setTimeout(resolve, 700));
  const adm = client(),
    ownerApi = client(),
    sam = client(),
    kim = client(),
    anon = client();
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
  const join = async (client, name, email) => {
    await client('register', { name, email, pass: PASSWORD });
    assert.equal((await client('verify', { token: mailLink('verify').split('=')[1] })).s, 200);
    return (await client('me')).j.id;
  };
  const skid = await join(ownerApi, 'Alex Test', 'alex@example.com'),
    samid = await join(sam, 'Sam Crew', 'sam@example.com'),
    kimid = await join(kim, 'Kim Young', 'kim@example.com');
  const site = (await adm('sync&since=0')).j.docs,
    S27 = site.find(doc => doc[0] === 'seasons' && doc[1] === '2027')[2];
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
    mine = entries =>
      ownerApi('write', { path: 'portal/' + skid, data: { profile: prof, boats: { b1: boat }, entries: entries } });
  await mine({});
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }),
    errs = [];
  const tab = async (width, email, url = BASE + '/#enter') => {
    const page = await (await browser.newContext({ viewport: { width: width, height: 850 } })).newPage();
    page.on('pageerror', error => errs.push(error.stack));
    page.on(
      'console',
      message => message.type() === 'error' && !/status of 4/.test(message.text()) && errs.push(message.text()),
    );
    await page.goto(url);
    await wait(page);
    if (email) {
      if (!(await page.locator('.sign[data-mode=login]').count())) await page.click('text=I already have an account');
      await page.fill('#d-email', email);
      await page.fill('#d-pass', PASSWORD);
      await page.click('.sign .primary');
      await wait(page, 1500);
    }
    return page;
  };
  const poke = async page => {
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await wait(page);
  };
  const office = await tab(1250, 'office@example.org'),
    owner = await tab(390, 'alex@example.com'),
    goTo = async (page, hash) => {
      await page.evaluate(hash => (location.hash = hash), hash);
      await wait(page, 600);
    },
    fee = async () => (await ownerApi('fees')).j.fees['2027_b1'];
  // pay on entry
  await owner.click('[data-dialog=choose]');
  await owner.locator('#dlg label.check', { hasText: '01O1' }).click();
  await owner.click('#dlg-save');
  await wait(owner, 1500);
  assert(/Entry sent[\s\S]*75\.?0?0? is due now/.test(await owner.innerText('#dlg')));
  await owner.screenshot({ path: '/tmp/p1.png' });
  assert(/test mode/.test(await owner.innerText('#dlg')));
  await poke(office);
  await goTo(office, '#admin-inbox');
  assert(/Unpaid,.*75.* due/.test(await office.innerText('main')));
  await office.screenshot({ path: '/tmp/p2.png' });
  ok('payment asked for on entry, and the office sees the entry as unpaid');
  await owner.click('#dlg [data-act=pay]');
  await wait(owner, 3500);
  assert(/confirmed your payment of.*75[\s\S]*test/.test(await owner.innerText('#dlg')));
  assert(!/paid=/.test(owner.url()));
  await owner.click('text=Close');
  assert(/Entry fees[\s\S]*Paid/.test(await owner.innerText('main')));
  await owner.screenshot({ path: '/tmp/p3.png', fullPage: true });
  assert.equal((await fee()).paid, 75);
  await poke(office);
  assert(/Fees paid/.test(await office.innerText('main')));
  ok('paid and recorded for skipper and office');
  await office.click('text=Accept');
  await wait(office, 2500);
  for (const i of [1, 2]) {
    const acceptButton = office.locator('main [data-act=accept]').first();
    if (await acceptButton.count()) {
      await acceptButton.click();
      await wait(office, 1800);
    }
  }
  await goTo(office, '#admin-fees');
  let text = await office.innerText('main');
  assert(/PayPal payments[\s\S]*Séabhac[\s\S]*CAPORDER1 \(test\)/.test(text));
  await office.screenshot({ path: '/tmp/p4.png', fullPage: true });
  // second race: only the difference; cheating; two orders at once
  await mine({ r1__b1: ent('r1'), r2__b1: ent('r2') });
  assert.equal((await fee()).due, 150);
  const start = async () => (await ownerApi('pay', { sid: '2027', bid: 'b1', amount: 1 })).j.go.split('=')[1],
    app = id => fetch('http://localhost:8098/approve?token=' + id, { redirect: 'manual' }),
    kimPay = await kim('pay', { sid: '2027', bid: 'b1' });
  assert.equal(kimPay.s, 400);
  assert.equal((await anon('pay', { sid: '2027', bid: 'b1' })).s, 401);
  const second = await start(),
    third = await start();
  assert.equal((await paypal('/dump')).o[second].purchase_units[0].amount.value, '75.00');
  assert.equal((await ownerApi('paid', { order: second })).j.status, 'none');
  assert.equal((await kim('paid', { order: second })).s, 404);
  assert.equal((await ownerApi('paid', { order: 'NOPE' })).s, 404);
  assert.equal((await ownerApi('write', { path: 'payments/' + second, data: {} })).s, 403);
  assert.equal((await adm('write', { path: 'payments/' + second, data: {} })).s, 403);
  ok('amount set by the server, nobody can record a payment by hand as PayPal');
  await app(second);
  await app(third);
  await paypal('/set', { mode: 'decline' });
  assert.equal((await ownerApi('paid', { order: second })).s, 402);
  assert.equal((await fee()).paid, 75);
  await paypal('/set', { mode: 'lost' });
  assert.equal((await ownerApi('paid', { order: second })).s, 502);
  assert.deepEqual((await ownerApi('fees')).j.unsure, [second]);
  assert.equal((await ownerApi('pay', { sid: '2027', bid: 'b1' })).s, 502);
  await paypal('/set', { mode: '' });
  assert.equal((await ownerApi('pay', { sid: '2027', bid: 'b1' })).j.error, 'paid');
  assert.equal((await fee()).paid, 150);
  assert.equal((await ownerApi('paid', { order: third })).s, 409);
  await Promise.all([1, 2, 3].map(() => ownerApi('paid', { order: second })));
  assert.equal((await paypal('/dump')).caps, 2);
  assert.equal((await fee()).paid, 150);
  ok('declined card, lost answer and double payment all handled');
  // a payment that PayPal has not cleared: the office sees why, and the button asks again
  await poke(office);
  await goTo(office, '#admin-fees');
  const captured = async change => {
    const { o } = await paypal('/dump');
    Object.assign(o[second].purchase_units[0].payments.captures[0], change);
    await paypal('/set', { o });
    await office.locator(`[data-act=paycheck][data-id=${second}]`).first().click();
    await wait(office, 1500);
    return office.innerText('main');
  };
  const reason = 'RECEIVING_PREFERENCE_MANDATES_MANUAL_ACTION';
  assert(
    /Clearing\s*Waiting: open it in the PayPal account/.test(
      await captured({ status: 'PENDING', status_details: { reason } }),
    ),
  );
  await office.screenshot({ path: '/tmp/p6b.png', fullPage: true });
  assert.equal((await fee()).waiting, true);
  assert(!JSON.stringify((await ownerApi('paid', { order: second })).j).includes('RECEIVING'));
  assert(/receives the fees \(NEW_REASON\)/.test(await captured({ status_details: { reason: 'NEW_REASON' } })));
  assert(/Press "Check with PayPal" to see why/.test(await captured({ status_details: null })));
  assert(/Not paid/.test(await captured({ status: 'DECLINED' })));
  assert.deepEqual([(await fee()).waiting, (await fee()).paid], [false, 75]);
  assert(!/Not paid|Clearing/.test(await captured({ status: 'COMPLETED' })));
  assert.equal((await fee()).paid, 150);
  ok('a payment that is still clearing says why, and one that PayPal turns down is not paid');
  // declined entry, refund
  await poke(office);
  await wait(office, 1500);
  await goTo(office, '#admin-inbox');
  while (await office.locator('main [data-act=decline]').count()) {
    await office.locator('main [data-act=decline]').first().dblclick();
    await wait(office, 2000);
  }
  await goTo(office, '#admin-fees');
  assert(/refund due/.test(await office.innerText('main')));
  await goTo(office, '#admin');
  assert(/owed a refund/.test(await office.innerText('main')));
  const dump = await paypal('/dump');
  dump.o[second].purchase_units[0].payments.captures[0].status = 'REFUNDED';
  dump.o[second].purchase_units[0].payments.refunds = [{ status: 'COMPLETED', amount: { value: '75.00' } }];
  await paypal('/set', { o: dump.o });
  await goTo(office, '#admin-fees');
  await office
    .locator('[data-act=paycheck][data-id=' + second + ']')
    .first()
    .click();
  await wait(office, 1500);
  text = await office.innerText('main');
  assert(/Refunded/.test(text) && !/refund due/.test(text));
  assert.equal((await fee()).paid, 75);
  ok('refund due shown, then cleared once PayPal confirms the refund');
  // the feed
  const feed = async (query, headers = {}) => {
    const response = await fetch(BASE + '/api.php?a=' + query, { headers: headers });
    return { s: response.status, j: await response.json() };
  };
  assert.equal((await feed('races')).s, 404);
  assert.equal((await ownerApi('feedkey', { on: true })).s, 404);
  await goTo(office, '#admin-share');
  await office.click('[data-act=feedkey]');
  await wait(office);
  const key = await office.inputValue('#d-copytext');
  await office.click('text=Close');
  await office.screenshot({ path: '/tmp/p5.png', fullPage: true });
  assert.equal((await feed('races')).s, 401);
  assert.equal((await feed('races', { 'X-Api-Key': 'isora_x' })).s, 401);
  assert.equal((await feed('races&key=' + key)).s, 401);
  const feedHeaders = { 'X-Api-Key': key };
  const races = (await feed('races', { Authorization: 'Bearer ' + key })).j.races;
  assert(races.some(race => race.id === 'r1') && !races.some(race => race.id === 'rh') && !races[0].entries);
  assert.equal((await feed('race&id=rh', feedHeaders)).s, 404);
  const one = async (id = 'r1') => (await feed('race&id=' + id, feedHeaders)).j.entries[0];
  let feedEntry = await one();
  assert.deepEqual(
    [
      feedEntry.certificate,
      feedEntry.certificate_source,
      feedEntry.rating,
      feedEntry.rating_final,
      feedEntry.certificate_issued,
      feedEntry.secondary_available,
      feedEntry.certificate_declared_at,
    ],
    ['primary', 'assumed', 1.012, false, '2026-02-01', true, null],
  );
  await mine({ r1__b1: ent('r1', { certs: [{ v: 'secondary' }] }), r2__b1: ent('r2') });
  feedEntry = await one();
  assert.deepEqual(
    [
      feedEntry.certificate,
      feedEntry.certificate_source,
      feedEntry.rating,
      feedEntry.rating_final,
      feedEntry.certificate_issued,
    ],
    ['secondary', 'declared', 0.998, false, '2026-02-01'],
  );
  assert(feedEntry.certificate_declared_at);
  console.log(JSON.stringify(feedEntry));
  // deadline passes with the choice made before it, then the skipper changes their mind: no office page needed
  await office.close();
  await put('r1', '01O1', day(12), { ratingBy: Rules.toLocal(Date.now() + 60000) });
  const deadline = Rules.toMs(Rules.toLocal(Date.now() + 60000));
  await wait(owner, Math.max(0, deadline - Date.now()) + 1500);
  await mine({ r1__b1: ent('r1', { certs: [{ v: 'secondary' }, { v: 'primary' }] }), r2__b1: ent('r2') });
  feedEntry = await one();
  assert.deepEqual(
    [feedEntry.certificate, feedEntry.certificate_source, feedEntry.rating, feedEntry.rating_final],
    ['secondary', 'declared', 0.998, true],
  );
  const doc = async page => (await adm('sync&since=0')).j.docs.find(doc => doc[0] + '/' + doc[1] === page)[2],
    eid = (await adm('sync&since=0')).j.docs.find(
      doc => doc[0] === 'entries' && doc[2]?.raceId === 'r1' && doc[2].portal,
    )[1];
  await adm('write', {
    path: 'entries/' + eid,
    data: {
      ...(await doc('entries/' + eid)),
      lock: { tcc: 1.02, cert: 'primary', at: Date.now(), by: 'office', why: 'x' },
    },
  });
  feedEntry = await one();
  assert.deepEqual(
    [feedEntry.certificate, feedEntry.certificate_source, feedEntry.rating, feedEntry.certificate_issued],
    ['primary', 'office', 1.02, null],
  );
  assert(
    !/555|example\.com|\bPat\b(?! Hogan)|mobile|232001/.test(
      JSON.stringify((await feed('races&entries=1', feedHeaders)).j),
    ),
  );
  assert(!(await feed('race&id=r2', feedHeaders)).j.entries.length);
  ok('feed: certificate, rating, whether final and declared, no contact details');
  // race day
  const boatId = (await doc('entries/' + eid)).boatId;
  const officePage = await tab(1250, 'office@example.org');
  await adm('write', {
    path: 'entries/r0__' + boatId,
    data: { ...(await doc('entries/' + eid)), raceId: 'r0', lock: null, portal: { uid: skid, eid: 'r0__b1' } },
  });
  await mine({ r0__b1: ent('r0') });
  const dayAct = x => ownerApi('day', { eid: 'r0__b1', ...x }),
    yesterdayAt = day(-1) + 'T';
  await poke(owner);
  let card = owner.locator('.entry', { hasText: '01O1' });
  await card.locator('[data-dialog=daystart]').click();
  await owner.check('#d-v-yes');
  await owner.screenshot({ path: '/tmp/p6.png' });
  await owner.click('#dlg-save');
  await wait(owner);
  assert(/Going to start\s*Starting/.test(await card.innerText()));
  assert.equal((await one()).starting, 'yes');
  assert.equal(
    (await ownerApi('day', { eid: 'r1__b1', do: 'finish', time: yesterdayAt + '10:00:00', correct: true, name: 'A' })).j
      .error,
    'early',
  );
  assert.equal((await dayAct({ do: 'start', v: 'yes' })).j.error, 'closed');
  assert.equal(
    (await dayAct({ do: 'finish', time: yesterdayAt + '01:00:00', correct: true, name: 'A' })).j.error,
    'time',
  );
  assert.equal((await dayAct({ do: 'finish', time: day(1) + 'T10:00', correct: true, name: 'A' })).j.error, 'time');
  assert.equal((await dayAct({ do: 'finish', time: yesterdayAt + '10:00:00', name: 'A' })).s, 400);
  assert.equal((await kim('day', { eid: 'r0__b1', do: 'retire', time: yesterdayAt + '10:00' })).s, 404);
  assert.equal((await kim('day', { entry: eid, do: 'retire', time: yesterdayAt + '10:00' })).s, 404);
  assert.equal((await kim('write', { path: 'raceday/x', data: {} })).s, 403);
  await poke(officePage);
  await goTo(officePage, '#admin');
  await officePage.selectOption('#season', '2027').catch(() => {});
  await wait(officePage);
  assert(/00O9: 1 boat has not declared/.test(await officePage.innerText('main')));
  card = owner.locator('.entry', { hasText: '00O9' });
  assert(/Finish not declared/.test(await card.innerText()));
  {
    const card = owner.locator('.mynow');
    assert(
      /Your race now/i.test(await card.innerText()) &&
        /00O9/.test(await card.innerText()) &&
        !/01O1/.test(await card.innerText()),
      await card.innerText().catch(() => 'no card'),
    );
    await owner.screenshot({ path: '/tmp/p7b.png' });
    await card.locator('[data-dialog=dayfinish]').first().click();
    await wait(owner, 300);
    assert(/Declare finish/.test(await owner.innerText('#dlg-title')));
    await owner.click('#dlg [data-act=close], #dlg-foot button:not(.primary)');
    await wait(owner, 300);
  }
  await card.locator('[data-dialog=dayretire]').click();
  await owner.fill('#d-time', yesterdayAt + '09:30');
  await owner.fill('#d-note', 'Torn sail');
  await owner.screenshot({ path: '/tmp/p7.png' });
  await owner.click('#dlg-save');
  await wait(owner);
  assert(/Retired 09:30/.test(await card.innerText()));
  await card.locator('[data-dialog=dayfinish]').click();
  await owner.fill('#d-time', yesterdayAt + '18:12:34');
  await owner.fill('#d-name', 'Alex Test');
  const says = async pattern => {
    await owner.click('#dlg-save');
    await wait(owner, 300);
    assert(pattern.test(await owner.innerText('#dlg-err')), await owner.innerText('#dlg-err'));
  };
  assert(!(await owner.isVisible('#d-penalties')) && !(await owner.isVisible('#d-who')));
  await says(/whether you took any penalties/);
  await owner.check('#d-pen-yes');
  assert(await owner.isVisible('#d-penalties'));
  await says(/what penalties you took/);
  await owner.fill('#d-penalties', 'One turn at the first mark, 10:40, touched the mark');
  await says(/whether you were given instructions/);
  await owner.check('#d-told-yes');
  await says(/who gave the instructions/);
  await owner.fill('#d-who', 'Holyhead Coastguard');
  await owner.fill('#d-what', 'Keep clear of the ferry channel');
  await owner.fill('#d-engineOn', '53 20.1N 004 40.2W, 14:05');
  await owner.fill('#d-engineOff', '53 21.0N 004 42.0W, 14:20');
  await owner.fill('#d-conditions', 'SW 18 knots, flood tide, good');
  await says(/Tick the finish declaration/);
  await owner.check('#d-correct-on');
  await owner.screenshot({ path: '/tmp/p8.png', fullPage: true });
  await owner.click('#dlg-save');
  await wait(owner);
  assert(/Finished 18:12:34, penalty taken, authority instructions/.test(await card.innerText()));
  {
    const txt = await owner
      .locator('.mynow')
      .innerText()
      .catch(() => '');
    assert(!/00O9/.test(txt), txt);
    assert(/Certificate in use\s+Primary/i.test(txt) && /1.020 set by the race office/.test(txt), txt);
    console.log('   card after finishing:', txt.replace(/\n/g, ' | ').slice(0, 200));
    await goTo(owner, '#schedule');
    await wait(owner, 400);
    await owner.screenshot({ path: '/tmp/p9b.png' });
    assert.equal((await owner.locator('.board a.in').count()) >= 1, true);
    await goTo(owner, '#race-r1');
    await wait(owner, 400);
    {
      const text = await owner.innerText('main');
      assert(/Already entered: Séabhac, entry accepted/.test(text), text);
      assert(!/Enter this race/.test(text));
    }
    await owner.screenshot({ path: '/tmp/p9c.png' });
    await goTo(owner, '#enter');
    await wait(owner, 400);
    card = owner.locator('.entry', { hasText: '00O9' });
  }
  assert.equal((await dayAct({ do: 'finish', time: yesterdayAt + '18:12:34', correct: true, name: 'A' })).s, 400);
  assert.equal(
    (
      await dayAct({
        do: 'finish',
        time: yesterdayAt + '18:12:34',
        correct: true,
        name: 'A',
        pen: 'yes',
        penalties: '',
        told: 'no',
      })
    ).s,
    400,
  );
  assert.equal(
    (
      await dayAct({
        do: 'finish',
        time: yesterdayAt + '18:12:34',
        correct: true,
        name: 'A',
        pen: 'none',
        told: 'yes',
        authority: { who: 'x' },
      })
    ).s,
    400,
  );
  await owner.screenshot({ path: '/tmp/p9.png', fullPage: true });
  const feedRace = await one('r0');
  assert.equal(
    feedRace.finished_at,
    new Date(Rules.toMs(yesterdayAt + '18:12') + 34000).toISOString().replace('.000', ''),
  );
  assert.equal(feedRace.retired_at, null);
  await poke(officePage);
  await goTo(officePage, '#admin-day');
  await officePage.selectOption('#drace', 'r0');
  await wait(officePage, 300);
  text = await officePage.innerText('main');
  // the table only says that it was sent, and the line above it that there is something to read
  assert(/Submitted/.test(text) && !/18:12:34/.test(text), text);
  assert(/Penalties or instructions declared: /.test(text), text);
  await officePage.screenshot({ path: '/tmp/p10.png', fullPage: true });
  await officePage.click('main >> text=Submitted');
  await wait(officePage, 300);
  assert(/Retired at .* 09:30:00: Torn sail/.test(await officePage.innerText('#dlg-body')));
  {
    const said = await officePage.innerText('#dlg-body');
    for (const x of [
      'Finish declaration',
      '18:12:34',
      'Alex Test',
      'Sent',
      'One turn at the first mark',
      'Holyhead Coastguard',
      'Keep clear of the ferry channel',
      '14:05',
      '14:20',
      'SW 18 knots',
    ])
      assert(said.includes(x), x);
  }
  await officePage.screenshot({ path: '/tmp/p11.png' });
  await officePage.click('#dlg [data-dialog=dayretire]');
  await officePage.fill('#d-time', yesterdayAt + '11:00');
  await officePage.click('#dlg-save');
  await wait(officePage, 1500);
  assert(/Retired/.test(await officePage.innerText('main')));
  ok('race day: start, retirement, finish and the office page');
  assert(
    !/Torn|raceday|payments/.test(JSON.stringify([(await anon('sync&since=0')).j, (await kim('sync&since=0')).j])),
  );
  for (const [width, hash] of [[360, '#enter']]) {
    await owner.setViewportSize({ width: width, height: 740 });
    await goTo(owner, hash);
    assert.equal(await owner.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  }
  assert(+sql(`SELECT COUNT(*) FROM racedesk_docs WHERE col='raceday' AND gone=0 AND id LIKE '${skid}~%'`) > 0);
  assert.equal((await adm('manage', { id: skid, do: 'delete' })).s, 200);
  const dayRecords = () =>
    +sql(`SELECT COUNT(*) FROM racedesk_docs WHERE col='raceday' AND gone=0 AND id LIKE '${skid}~%'`);
  assert(dayRecords() > 0, 'the race office keeps what was said about a race that is not long over');
  sql(`UPDATE racedesk_docs SET body=JSON_SET(body, '$.date', '${day(-15)}') WHERE col='races' AND gone=0`);
  sql("UPDATE racedesk_meta SET v=0 WHERE k='detailsnext'");
  assert.equal((await adm('ratings', {})).s, 200);
  assert.equal(dayRecords(), 0);
  ok('a deleted account leaves no race day records two weeks after the race');
  console.log(
    'page errors',
    errs,
    fs
      .readFileSync('/tmp/php.log', 'utf8')
      .split('\n')
      .filter(line => /race desk:|PHP (Warn|Fatal|Notice|Depr)/.test(line))
      .slice(0, 9),
  );
  await browser.close();
})()
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    for (const x of [srv, pps])
      try {
        process.kill(-x.pid);
      } catch {}
    setTimeout(() => process.exit(), 300);
  });
