/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Every crew and skipper screen at phone size: sideways overflow and small tap targets. Pictures go to /tmp/ph-*.png. Needs the same test database as t3.js.
const { chromium } = require('/opt/node-tools/node_modules/playwright-core'),
  { spawn, execSync } = require('child_process'),
  fs = require('fs'),
  assert = require('assert');
const D = __dirname + '/../dist/racedesk',
  B = 'http://localhost:8099',
  MAIL = '/tmp/mails.txt',
  ok = m => console.log('ok', m),
  L = require('../app/lib.js');
assert.equal(L.crewBy({}, { date: '2027-05-08' }), '2027-05-06T12:00');
assert.equal(L.crewBy({ crew: { day: 6, time: '18:00' } }, { date: '2027-05-08' }), '2027-05-01T18:00');
assert.equal(L.crewBy({ crew: { off: true } }, { date: '2027-05-08', crewBy: '2027-05-01T10:00' }), '');
ok('deadline rule');
fs.writeFileSync(
  D + '/inc/config.php',
  `<?php return ['dsn'=>'mysql:host=127.0.0.1;port=3307;dbname=rd;charset=utf8mb4','user'=>'rd','password'=>'rdpw','prefix'=>'racedesk_','url'=>'${B}','mail_from'=>'racing@example.org','setup_key'=>'a long set-up phrase'];`,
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
  await sk('write', {
    path: 'portal/' + skid,
    data: { profile: prof, boats: { b1: boat }, entries: { r1__b1: ent('r1'), r2__b1: ent('r2'), r0__b1: ent('r0') } },
  });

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
  const a = await tab(1250, 'office@example.org');
  await a.evaluate(() => (location.hash = '#admin-inbox'));
  await wait(a);
  await a.click('text=Accept all');
  await wait(a, 2500);
  const s = await tab(390, 'alex@example.com');
  assert(/Crew list\s*Not confirmed/.test(await s.innerText('.entry >> nth=0')));
  ok('skipper sees the crew list as outstanding');
  // invite by email, for someone with an account, and by link for someone without
  await s.click('.cards [data-dialog=crew]');
  await s.fill('#d-cname', 'Sam');
  await s.fill('#d-cemail', 'SAM@example.com');
  await s.click('[data-act=crewinvite]');
  await wait(s);
  assert(/emailed to Sam/.test(await s.innerText('#dlg-body')));
  await s.fill('#d-cname', 'Lee');
  await s.click('[data-act=crewinvite]');
  await wait(s);
  const leeLink = await s.inputValue('#d-invlink');
  assert(/Send this link to Lee/.test(await s.innerText('#dlg-body')));
  await s.screenshot({ path: '/tmp/k1.png' });
  await s.click('text=Close');
  const m = await tab(390, 'sam@example.com');
  assert(/Alex Test has invited you/.test(await m.innerText('main')));
  await m.screenshot({ path: '/tmp/k2.png', fullPage: true });
  await m.click('[data-act=crewjoin]');
  await wait(m);
  assert(await m.locator('#dlg[open]').count());
  await m.fill('#d-mobile', '+353 555 0201');
  await m.fill('#d-name', 'Sam Crew');
  await m.fill('#d-email', 'sam@example.com');
  await m.selectOption('#d-age', 'under');
  await m.fill('#d-shoreName', 'Jo');
  await m.fill('#d-shorePhone', '+353 555 0202');
  await m.click('#dlg-save');
  assert(/date of birth/.test(await m.innerText('#dlg-err')));
  await m.fill('#d-dob', '2006-03-04');
  await m.click('#dlg-save');
  await wait(m);
  assert(/not on a crew list/.test(await m.innerText('main')));
  ok('invited by email, joined, details filled in by the crew member');
  const lee = await tab(390, null, leeLink);
  assert(/Alex Test has invited you to join the crew of Séabhac/.test(await lee.innerText('main')));
  await lee.screenshot({ path: '/tmp/k3.png' });
  await lee.fill('#d-name', 'Lee New');
  await lee.fill('#d-email', 'lee@example.com');
  await lee.fill('#d-pass', PW);
  await lee.click('.sign .primary');
  await wait(lee);
  await lee.goto(mailLink('verify'));
  await wait(lee, 1500);
  await lee.click('[data-act=crewjoin]');
  await wait(lee);
  await lee.keyboard.press('Escape');
  ok('invited by link, account created, joined');
  // pick for the race
  await poke(s);
  const card = s.locator('.entry', { hasText: '01O1' });
  await card.locator('[data-dialog=crewlist]').click();
  assert(/Lee New[\s\S]*Details missing/.test(await s.innerText('#dlg-body')));
  await s.locator('label.check', { hasText: 'Sam Crew' }).click();
  await s.locator('label.check', { hasText: 'Lee New' }).click();
  await s.click('#dlg-save');
  assert(/Tick to say/.test(await s.innerText('#dlg-err')));
  await s.check('#d-agree-on');
  await s.screenshot({ path: '/tmp/k4.png' });
  await s.click('#dlg-save');
  await wait(s);
  assert(/Some details missing/.test(await card.innerText()));
  ok('list confirmed, missing details flagged');
  const own = JSON.stringify([(await sk('crew')).j, (await sk('sync&since=0')).j]);
  assert(!/0201|0202|2006-03|sam@example/.test(own));
  assert(!/0201|2006-03|Sam Crew/.test(JSON.stringify([(await anon('sync&since=0')).j, (await anon('feed')).j])));
  ok('skipper and public never get crew contact details');
  await poke(m);
  assert(/You are on the crew list/.test(await m.innerText('main')));
  await m.screenshot({ path: '/tmp/k5.png', fullPage: true });
  await m.click('text=I am not sailing');
  await m.click('text=Press again');
  await wait(m);
  await poke(s);
  assert(/confirm again/.test(await card.innerText()));
  ok('crew can come off a list, and the skipper has to confirm again');
  await card.locator('[data-dialog=crewlist]').click();
  await s.locator('label.check', { hasText: 'Sam Crew' }).click();
  await s.locator('label.check', { hasText: 'Lee New' }).click();
  await s.check('#d-agree-on');
  await s.click('#dlg-save');
  await wait(s);
  assert(/Crew list\s*Confirmed/.test(await card.innerText()));
  const { devices } = require('/opt/node-tools/node_modules/playwright-core');
  const R = [];
  const ctx = async email => {
    const c = await br.newContext({
      ...devices['Galaxy S9+'],
      viewport: { width: 360, height: 740 },
      deviceScaleFactor: 1,
    });
    const p = await c.newPage();
    p.on('pageerror', e => errs.push(e.stack));
    await p.goto(B + '/#enter');
    await wait(p);
    if (email) {
      await p.fill('#d-email', email);
      await p.fill('#d-pass', PW);
      await p.tap('.sign .primary');
      await wait(p, 1500);
    }
    return p;
  };
  const audit = async (p, n, full = true) => {
    await wait(p, 300);
    await p.screenshot({ path: `/tmp/ph-${n}.png`, fullPage: full });
    R.push([
      n,
      await p.evaluate(() => {
        const root = document.querySelector('#dlg[open]') || document.body,
          w = innerWidth;
        const vis = e => {
          const r = e.getBoundingClientRect();
          return r.width && r.height ? r : null;
        };
        const small = [...root.querySelectorAll('button,a,input,select,label.check')]
          .filter(e => {
            const r = vis(e);
            return (
              r &&
              r.height < 40 &&
              !(e.closest('label.check') && e !== e.closest('label.check')) &&
              !(e.tagName === 'A' && e.closest('p,h3,li,td'))
            );
          })
          .map(e => e.textContent.trim().slice(0, 22) + ' ' + Math.round(e.getBoundingClientRect().height));
        const body = document.querySelector('#dlg[open] #dlg-body');
        return {
          over: document.documentElement.scrollWidth - w,
          dlg: body ? body.scrollWidth - body.clientWidth : 0,
          wide:
            body && body.scrollWidth > body.clientWidth
              ? [...body.querySelectorAll('*')]
                  .filter(e => e.getBoundingClientRect().right > innerWidth)
                  .map(e => e.outerHTML.slice(0, 90))
              : [],
          off: [...document.querySelectorAll('.chip,button')]
            .filter(e => {
              const r = e.getBoundingClientRect();
              return r.width && r.right > innerWidth && !e.closest('.scroll');
            })
            .map(e => e.textContent),
          small: [...new Set(small)].slice(0, 12),
        };
      }),
    ]);
  };
  await race('r3', '03O3', day(30));
  await adm('write', {
    path: 'races/r3',
    data: {
      ...(await adm('sync&since=0')).j.docs.find(d => d[1] === 'r3')[2],
      entryBy: day(20) + 'T08:00',
      ratingBy: day(20) + 'T08:00',
    },
  });
  await poke(a);
  await wait(a, 2000);
  const o = await ctx();
  await audit(o, 'signin');
  for (const h of ['schedule', 'race-r1', 'entries', 'results']) {
    await o.evaluate(h => (location.hash = '#' + h), h);
    await audit(o, h);
  }
  const k = await ctx('alex@example.com');
  await audit(k, 'enter');
  for (const [n, q] of [
    ['profile', '[data-dialog=profile]'],
    ['boat', '[data-dialog=myboat][data-bid]'],
    ['crew', '.cards [data-dialog=crew]'],
    ['choose', '[data-dialog=choose]'],
    ['crewlist', '[data-dialog=crewlist]'],
    ['sign', '[data-dialog=sign]'],
  ]) {
    await k.locator(q).first().tap();
    await audit(k, 'd-' + n, false);
    await k.keyboard.press('Escape');
    await wait(k, 200);
  }
  const q = await ctx('sam@example.com');
  await audit(q, 'crewhome');
  R.forEach(r => console.log(r[0], JSON.stringify(r[1])));
  console.log(errs);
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
