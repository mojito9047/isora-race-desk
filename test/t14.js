/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Notices from PayPal: a payment is settled although the payer never comes back, and never twice. Needs the same test
// database as t3.js. fakepaypal.php stands in for PayPal, and this test sends the notices.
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
  `<?php return ['dsn'=>'mysql:host=127.0.0.1;port=3307;dbname=rd;charset=utf8mb4','user'=>'rd','password'=>'rdpw','prefix'=>'racedesk_','url'=>'${BASE}','mail_from'=>'racing@example.org',${Lists.CONFIG},'setup_key'=>'a long set-up phrase','paypal'=>['mode'=>'sandbox','client_id'=>'id','secret'=>'secret','api'=>'http://localhost:8098']];`,
);

// Emails are not sent but added to a file, where the test reads the links in them.
fs.writeFileSync('/tmp/tools/fakemail', '#!/bin/sh\ncat >> ' + MAIL + '\n', { mode: 0o755 });
fs.rmSync(MAIL, { force: true });

// A new, empty database.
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
  await ownerApi('register', { name: 'Alex Test', email: 'alex@example.com', pass: PASSWORD });
  await ownerApi('verify', { token: mailLink('verify').split('=')[1] });
  const owner = (await ownerApi('me')).j.id;

  // Races of 10 each. Entering one more is what makes something due again.
  const season = (await adm('sync&since=0')).j.docs.find(doc => doc[0] === 'seasons' && doc[1] === '2027')[2];
  await adm('write', {
    path: 'seasons/2027',
    data: { ...season, status: 'open', fees: { coastal: 10, offshore: 10, block: 0, sponsor: 0 } },
  });
  const RACES = ['r1', 'r2', 'r3', 'r4', 'r5', 'r6'];
  for (const [i, id] of RACES.entries()) {
    const race = { seasonId: '2027', code: '0' + i, name: 'Race ' + i, series: 'CI', date: day(20 + i), time: '08:00' };
    const by = day(10) + 'T08:00';
    await adm('write', {
      path: 'races/' + id,
      data: { ...race, entryBy: by, ratingBy: by, declBy: '', status: 'scheduled', published: true },
    });
  }
  const enter = count =>
    ownerApi('write', {
      path: 'portal/' + owner,
      data: {
        profile: { name: 'Alex Test', email: 'alex@example.com', mobile: '+353 555 0101', age: 'over' },
        boats: { b1: { name: 'Séabhac', sail: 'IRL 9999', design: 'J/109', cls: 'IRC' } },
        entries: Object.fromEntries(
          RACES.slice(0, count).map(id => [
            id + '__b1',
            { raceId: id, bid: 'b1', skipper: 'Alex Test', certs: [], withdrawn: false },
          ]),
        ),
      },
    });
  const fee = async () => (await ownerApi('fees')).j.fees['2027_b1'],
    order = async () => (await ownerApi('pay', { sid: '2027', bid: 'b1' })).j.go.split('=')[1],
    approve = id => fetch('http://localhost:8098/approve?token=' + id, { redirect: 'manual' }),
    collected = async () => (await paypal('/dump')).caps;
  // What PayPal would send. It carries neither a cookie nor the header of the race desk's own pages.
  const notice = async body => {
    const response = await fetch(BASE + '/api.php?a=paypal', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    return [response.status, (await response.json()).ok];
  };
  const approved = id => notice({ event_type: 'CHECKOUT.ORDER.APPROVED', resource: { id } }),
    captured = id =>
      notice({
        event_type: 'PAYMENT.CAPTURE.COMPLETED',
        resource: { id: 'CAP' + id, supplementary_data: { related_ids: { order_id: id } } },
      });
  const change = async (id, capture, more = {}) => {
    const { o } = await paypal('/dump');
    Object.assign(o[id].purchase_units[0].payments.captures[0], capture);
    Object.assign(o[id].purchase_units[0].payments, more);
    await paypal('/set', { o });
  };
  const DONE = [200, true];

  await enter(1);
  const first = await order();
  assert.deepEqual(await approved(first), DONE);
  assert.equal(await collected(), 0);
  await approve(first);
  assert.deepEqual(await approved(first), DONE);
  assert.deepEqual([await collected(), (await fee()).paid], [1, 10]);
  assert.deepEqual([await approved(first), await captured(first), await collected()], [DONE, DONE, 1]);
  ok('a payment is collected although the owner never comes back, and once however often PayPal says so');

  await enter(2);
  const [second, spare] = [await order(), await order()];
  await approve(second);
  await approve(spare);
  const both = [approved(second), approved(second), ownerApi('paid', { order: second }), captured(second)];
  const [, , back] = await Promise.all(both);
  assert.deepEqual([back.s, back.j.status], [200, 'paid'], JSON.stringify(back));
  assert.deepEqual([await collected(), (await fee()).paid], [2, 20]);
  for (const _ of [1, 2]) assert.deepEqual(await approved(spare), DONE);
  assert.equal((await ownerApi('paid', { order: spare })).s, 409);
  assert.deepEqual([await collected(), (await fee()).paid], [2, 20]);
  ok('the owner and PayPal at the same moment, and a second order for what is already paid');

  await enter(3);
  await paypal('/set', { mode: 'pending' });
  const [held, extra] = [await order(), await order()];
  await approve(held);
  await approved(held);
  assert.deepEqual([(await fee()).waiting, (await fee()).paid], [true, 20]);
  await approve(extra);
  assert.deepEqual([await approved(extra), await collected()], [DONE, 3]);
  await paypal('/set', { mode: '' });
  await change(held, { status: 'COMPLETED' });
  assert.deepEqual(await captured(held), DONE);
  assert.deepEqual([(await fee()).waiting, (await fee()).paid], [false, 30]);
  await change(held, { status: 'REFUNDED' }, { refunds: [{ status: 'COMPLETED', amount: { value: '10.00' } }] });
  const up = 'https://api.paypal.com/v2/payments/captures/CAP' + held;
  const refund = {
    id: 'REFUND1',
    links: [
      { rel: 'self', href: 'x' },
      { rel: 'up', href: up },
    ],
  };
  assert.deepEqual(await notice({ event_type: 'PAYMENT.CAPTURE.REFUNDED', resource: refund }), DONE);
  assert.equal((await fee()).paid, 20);
  ok('a held payment and a refund are recorded without anybody asking, and nothing more is taken while one is held');

  for (const junk of ['', 'x', '[]', '{}', '{"resource":7}', '{"resource":{"id":["x"],"links":7}}', 'x'.repeat(69000)])
    assert.deepEqual(await notice(junk), DONE, junk.slice(0, 40));
  assert.deepEqual(await captured('NOTOURS'), DONE);
  await paypal('/set', { mode: 'down' });
  assert.equal((await captured(first))[0], 502);
  // Without PayPal nobody is told that nothing was charged for an order that was paid, only for a new one.
  await paypal('/set', { mode: 'locked' });
  const paidBefore = await ownerApi('paid', { order: first }),
    fresh = await ownerApi('pay', { sid: '2027', bid: 'b1' });
  assert.deepEqual([paidBefore.s, fresh.s], [502, 502]);
  assert(!/charged/.test(JSON.stringify(paidBefore.j)), JSON.stringify(paidBefore.j));
  assert(/nothing has been charged/.test(JSON.stringify(fresh.j)), JSON.stringify(fresh.j));
  await paypal('/set', { mode: '' });
  assert.deepEqual([await collected(), (await fee()).paid], [3, 20]);
  ok('a false notice changes nothing, and PayPal is told to try again when it could not be asked');

  // Switching notices on.
  assert.equal((await ownerApi('paytell', { secure: true })).s, 404);
  assert.equal((await anon('paytell', { secure: true })).s, 401);
  assert.equal((await ownerApi('fees')).j.told, false);
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }),
    office = await (await browser.newContext({ viewport: { width: 1250, height: 850 } })).newPage(),
    errors = [];
  office.on('pageerror', error => errors.push(error.stack));
  await office.goto(BASE + '/#enter');
  await wait(office);
  if (!(await office.locator('.sign[data-mode=login]').count())) await office.click('text=I already have an account');
  await office.fill('#d-email', 'office@example.org');
  await office.fill('#d-pass', PASSWORD);
  await office.click('.sign .primary');
  await wait(office, 1500);
  const show = async hash => {
    await office.evaluate(hash => (location.hash = hash), hash);
    await wait(office);
    return office.innerText('main');
  };
  assert(/PayPal does not tell the race desk/.test(await show('#admin')));
  assert(/PayPal does not tell the race desk/.test(await show('#admin-fees')));
  await office.screenshot({ path: '/tmp/q1.png', fullPage: true });
  await office.click('[data-act=paytell]');
  await wait(office, 1500);
  assert(/has to start with|only reach an address/.test(await office.innerText('body')));
  assert.equal((await paypal('/dump')).hooks, undefined);
  for (const _ of [1, 2]) assert.equal((await adm('paytell', { secure: true })).s, 200);
  const { hooks } = await paypal('/dump');
  assert.equal(hooks.length, 1);
  assert.equal(hooks[0].url, BASE.replace('http', 'https') + '/api.php?a=paypal');
  assert(hooks[0].event_types.some(type => type.name === 'CHECKOUT.ORDER.APPROVED'));
  await office.reload();
  await wait(office, 1500);
  assert(/PayPal tells the race desk about every payment/.test(await show('#admin-fees')));
  assert(!/PayPal does not tell/.test(await show('#admin')));
  await office.setViewportSize({ width: 390, height: 850 });
  await show('#admin-fees');
  await office.screenshot({ path: '/tmp/q2.png', fullPage: true });
  ok('the race office switches notices on once, at an https address only');
  console.log(
    'page errors',
    errors,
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
