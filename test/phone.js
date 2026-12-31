/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Every crew and owner screen at phone size: sideways overflow and small tap targets. Pictures go to /tmp/ph-*.png. Needs the same test database as t3.js.
const { chromium } = require('/opt/node-tools/node_modules/playwright-core'),
  { spawn, execSync } = require('child_process'),
  fs = require('fs'),
  assert = require('assert');
const DIST = __dirname + '/../dist/racedesk',
  BASE = 'http://localhost:8099',
  MAIL = '/tmp/mails.txt',
  ok = message => console.log('ok', message),
  Rules = require('../app/lib.js');
assert.equal(Rules.crewBy({}, { date: '2027-05-08' }), '2027-05-06T12:00');
assert.equal(Rules.crewBy({ crew: { day: 6, time: '18:00' } }, { date: '2027-05-08' }), '2027-05-01T18:00');
assert.equal(Rules.crewBy({ crew: { off: true } }, { date: '2027-05-08', crewBy: '2027-05-01T10:00' }), '');
ok('deadline rule');
fs.writeFileSync(
  DIST + '/inc/config.php',
  `<?php return ['dsn'=>'mysql:host=127.0.0.1;port=3307;dbname=rd;charset=utf8mb4','user'=>'rd','password'=>'rdpw','prefix'=>'racedesk_','url'=>'${BASE}','mail_from'=>'racing@example.org','setup_key'=>'a long set-up phrase'];`,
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
  await race('r1', '01O1', day(12));
  await race('r2', '02O2', day(20));
  await race('r0', '00O9', day(-2));
  const boat = {
      name: 'Séabhac',
      sail: 'IRL 9999',
      design: 'J/109',
      cls: 'IRC',
      tcc: 1.012,
      tcc2: null,
      colour: 'White',
      mmsi: '232001',
    },
    ent = id => ({ raceId: id, bid: 'b1', skipper: 'Alex Test', certs: [], withdrawn: false });
  const prof = {
    name: 'Alex Test',
    email: 'alex@example.com',
    mobile: '+353 555 0101',
    shoreName: 'Pat',
    shorePhone: '+353 555 0102',
    age: 'over',
    dob: '',
  };
  await ownerApi('write', {
    path: 'portal/' + skid,
    data: { profile: prof, boats: { b1: boat }, entries: { r1__b1: ent('r1'), r2__b1: ent('r2'), r0__b1: ent('r0') } },
  });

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
  const office = await tab(1250, 'office@example.org');
  await office.evaluate(() => (location.hash = '#admin-inbox'));
  await wait(office);
  await office.click('text=Accept all');
  await wait(office, 2500);
  const owner = await tab(390, 'alex@example.com');
  assert(/Crew list\s*Not confirmed/.test(await owner.innerText('.entry >> nth=0')));
  ok('skipper sees the crew list as outstanding');
  // invite by email, for someone with an account, and by link for someone without
  await owner.click('.cards [data-dialog=crew]');
  await owner.fill('#d-cname', 'Sam');
  await owner.fill('#d-cemail', 'SAM@example.com');
  await owner.click('[data-act=crewinvite]');
  await wait(owner);
  assert(/emailed to Sam/.test(await owner.innerText('#dlg-body')));
  await owner.fill('#d-cname', 'Lee');
  await owner.click('[data-act=crewinvite]');
  await wait(owner);
  const leeLink = await owner.inputValue('#d-invlink');
  assert(/Send this link to Lee/.test(await owner.innerText('#dlg-body')));
  await owner.screenshot({ path: '/tmp/k1.png' });
  await owner.click('text=Close');
  const crewPage = await tab(390, 'sam@example.com');
  assert(/Alex Test has invited you/.test(await crewPage.innerText('main')));
  await crewPage.screenshot({ path: '/tmp/k2.png', fullPage: true });
  await crewPage.click('[data-act=crewjoin]');
  await wait(crewPage);
  assert(await crewPage.locator('#dlg[open]').count());
  await crewPage.fill('#d-mobile', '+353 555 0201');
  await crewPage.fill('#d-name', 'Sam Crew');
  await crewPage.fill('#d-email', 'sam@example.com');
  await crewPage.selectOption('#d-age', 'under');
  await crewPage.fill('#d-shoreName', 'Jo');
  await crewPage.fill('#d-shorePhone', '+353 555 0202');
  await crewPage.click('#dlg-save');
  assert(/date of birth/.test(await crewPage.innerText('#dlg-err')));
  await crewPage.fill('#d-dob', '2006-03-04');
  await crewPage.click('#dlg-save');
  await wait(crewPage);
  assert(/not on a crew list/.test(await crewPage.innerText('main')));
  ok('invited by email, joined, details filled in by the crew member');
  const lee = await tab(390, null, leeLink);
  assert(/Join the crew of Séabhac[\s\S]*Alex Test has invited you/.test(await lee.innerText('main')));
  await lee.screenshot({ path: '/tmp/k3.png' });
  await lee.click('text=Join with a new account');
  await wait(lee, 300);
  await lee.fill('#d-name', 'Lee New');
  await lee.fill('#d-email', 'lee@example.com');
  await lee.fill('#d-pass', PASSWORD);
  await lee.click('.sign .primary');
  await wait(lee);
  await lee.goto(mailLink('verify'));
  await wait(lee, 2500);
  await lee.keyboard.press('Escape');
  ok('invited by link, account created, joined');
  // pick for the race
  await poke(owner);
  const card = owner.locator('.entry', { hasText: '01O1' });
  await card.locator('[data-dialog=crewlist]').click();
  assert(/Lee New[\s\S]*Details missing/.test(await owner.innerText('#dlg-body')));
  await owner.locator('label.check', { hasText: 'Sam Crew' }).click();
  await owner.locator('label.check', { hasText: 'Lee New' }).click();
  await owner.click('#dlg-save');
  assert(/Tick to say/.test(await owner.innerText('#dlg-err')));
  await owner.check('#d-agree-on');
  await owner.screenshot({ path: '/tmp/k4.png' });
  await owner.click('#dlg-save');
  await wait(owner);
  assert(/Some details missing/.test(await card.innerText()));
  ok('list confirmed, missing details flagged');
  const own = JSON.stringify([(await ownerApi('crew')).j, (await ownerApi('sync&since=0')).j]);
  assert(!/0201|0202|2006-03|sam@example/.test(own));
  assert(!/0201|2006-03|Sam Crew/.test(JSON.stringify([(await anon('sync&since=0')).j, (await anon('feed')).j])));
  ok('skipper and public never get crew contact details');
  await poke(crewPage);
  assert(/You are on the crew list/.test(await crewPage.innerText('main')));
  await crewPage.screenshot({ path: '/tmp/k5.png', fullPage: true });
  await crewPage.click('text=I am not sailing');
  await crewPage.click('text=Press again');
  await wait(crewPage);
  await poke(owner);
  assert(/confirm again/.test(await card.innerText()));
  ok('crew can come off a list, and the skipper has to confirm again');
  await card.locator('[data-dialog=crewlist]').click();
  await owner.locator('label.check', { hasText: 'Sam Crew' }).click();
  await owner.locator('label.check', { hasText: 'Lee New' }).click();
  await owner.check('#d-agree-on');
  await owner.click('#dlg-save');
  await wait(owner);
  assert(/Crew list\s*Confirmed/.test(await card.innerText()));
  const { devices } = require('/opt/node-tools/node_modules/playwright-core');
  const results = [];
  const ctx = async email => {
    const context = await browser.newContext({
      ...devices['Galaxy S9+'],
      viewport: { width: 360, height: 740 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    page.on('pageerror', error => errs.push(error.stack));
    await page.goto(BASE + '/#enter');
    await wait(page);
    if (email) {
      await page.fill('#d-email', email);
      await page.fill('#d-pass', PASSWORD);
      await page.tap('.sign .primary');
      await wait(page, 1500);
    }
    return page;
  };
  const audit = async (page, element, full = true) => {
    await wait(page, 300);
    await page.screenshot({ path: `/tmp/ph-${element}.png`, fullPage: full });
    results.push([
      element,
      await page.evaluate(() => {
        const root = document.querySelector('#dlg[open]') || document.body,
          windowWidth = innerWidth;
        const vis = element => {
          const rect = element.getBoundingClientRect();
          return rect.width && rect.height ? rect : null;
        };
        const small = [...root.querySelectorAll('button,a,input,select,label.check')]
          .filter(element => {
            const rect = vis(element);
            return (
              rect &&
              rect.height < 40 &&
              !(element.closest('label.check') && element !== element.closest('label.check')) &&
              !(element.tagName === 'A' && element.closest('p,h3,li,td'))
            );
          })
          .map(
            element =>
              element.textContent.trim().slice(0, 22) + ' ' + Math.round(element.getBoundingClientRect().height),
          );
        const body = document.querySelector('#dlg[open] #dlg-body');
        return {
          over: document.documentElement.scrollWidth - windowWidth,
          dlg: body ? body.scrollWidth - body.clientWidth : 0,
          wide:
            body && body.scrollWidth > body.clientWidth
              ? [...body.querySelectorAll('*')]
                  .filter(element => element.getBoundingClientRect().right > innerWidth)
                  .map(element => element.outerHTML.slice(0, 90))
              : [],
          off: [...document.querySelectorAll('.chip,button')]
            .filter(element => {
              const rect = element.getBoundingClientRect();
              return rect.width && rect.right > innerWidth && !element.closest('.scroll');
            })
            .map(element => element.textContent),
          small: [...new Set(small)].slice(0, 12),
        };
      }),
    ]);
  };
  await race('r3', '03O3', day(30));
  await adm('write', {
    path: 'races/r3',
    data: {
      ...(await adm('sync&since=0')).j.docs.find(doc => doc[1] === 'r3')[2],
      entryBy: day(20) + 'T08:00',
      ratingBy: day(20) + 'T08:00',
    },
  });
  await poke(office);
  await wait(office, 2000);
  const visitor = await ctx();
  await audit(visitor, 'signin');
  for (const hash of ['schedule', 'race-r1', 'entries', 'results']) {
    await visitor.evaluate(hash => (location.hash = '#' + hash), hash);
    await audit(visitor, hash);
  }
  const ownerPhone = await ctx('alex@example.com');
  await audit(ownerPhone, 'enter');
  for (const [name, page] of [
    ['profile', '[data-dialog=profile]'],
    ['boat', '[data-dialog=myboat][data-bid]'],
    ['crew', '.cards [data-dialog=crew]'],
    ['choose', '[data-dialog=choose]'],
    ['crewlist', '[data-dialog=crewlist]'],
    ['sign', '[data-dialog=sign]'],
  ]) {
    await ownerPhone.locator(page).first().tap();
    await audit(ownerPhone, 'd-' + name, false);
    await ownerPhone.keyboard.press('Escape');
    await wait(ownerPhone, 200);
  }
  const crewPhone = await ctx('sam@example.com');
  await audit(crewPhone, 'crewhome');
  results.forEach(([name, found]) => console.log(name, JSON.stringify(found)));
  console.log(errs);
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
