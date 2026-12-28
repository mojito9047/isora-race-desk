/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Crew accounts and crew lists on the self-hosted version. Needs the same test database as t3.js.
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
assert.equal(L.crewBy({}, { date: '2027-05-08' }), '2027-05-06T12:00');
assert.equal(L.crewBy({ crew: { day: 6, time: '18:00' } }, { date: '2027-05-08' }), '2027-05-01T18:00');
assert.equal(L.crewBy({ crew: { off: true } }, { date: '2027-05-08', crewBy: '2027-05-01T10:00' }), '');
ok('deadline rule');
fs.writeFileSync(
  D + '/inc/config.php',
  `<?php return ['dsn'=>'mysql:host=127.0.0.1;port=3307;dbname=rd;charset=utf8mb4','user'=>'rd','password'=>'rdpw','prefix'=>'racedesk_','url'=>'${B}','mail_from'=>'racing@example.org',${Lists.CONFIG},'setup_key'=>'a long set-up phrase'];`,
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
    p.on('pageerror', e => errs.push(e.stack || e.message));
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
  assert(/Crew list\s*Not confirmed/.test(await s.innerText('.entry:has-text("01O1")')));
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
  // race office
  await poke(a);
  await a.evaluate(() => (location.hash = '#admin-crew'));
  await wait(a);
  await a.selectOption('#crace', 'r1');
  await wait(a, 300);
  const t = await a.innerText('main');
  assert(/Séabhac/.test(t) && /Confirmed/.test(t) && /Alex Test, Sam Crew/.test(t));
  await a.screenshot({ path: '/tmp/k6.png' });
  await a.click('main [data-dialog=crewoffice]');
  await wait(a);
  await a.screenshot({ path: '/tmp/k7.png' });
  assert(/0201/.test(await a.innerText('#dlg-body')));
  await a.locator('#d-who label.check', { hasText: 'Lee New' }).click();
  await a.click('#dlg-save');
  await wait(a, 1500);
  assert(/Lee New/.test(await a.innerText('main')));
  ok('race office sees the list and can change it');
  await a.click('main [data-dialog=crewoffice]');
  await wait(a);
  await a.click('[data-act=crewsheet]');
  await wait(a);
  assert(!(await a.locator('#dlg[open]').count()) && /Séabhac/.test(await a.innerText('main')));
  await a.click('text=Back to crew lists');
  await wait(a);
  await a.click('text=Emergency sheets');
  await wait(a);
  const sh = await a.innerText('main');
  assert(/4 Mar 2006/.test(sh) && /\+353 555 0202/.test(sh) && /missing/.test(sh));
  await a.emulateMedia({ media: 'print' });
  await a.screenshot({ path: '/tmp/k8.png' });
  await a.emulateMedia({ media: 'screen' });
  ok('emergency sheet');
  // deadline settings
  await a.evaluate(() => (location.hash = '#admin-season'));
  await wait(a, 400);
  await a.click('text=Edit season');
  await a.selectOption('#d-crewDay', '5');
  await a.fill('#d-crewTime', '18:00');
  await a.click('#dlg-save');
  await wait(a, 1800);
  await a.click('main [data-dialog=race][data-id=r1]');
  assert(/18:00/.test(await a.innerText('#dlg-body')));
  await a.fill('#d-crewBy', day(-1) + 'T09:00');
  await a.click('#dlg-save');
  await wait(a, 1800);
  assert(
    /Friday|18:00/.test(
      JSON.stringify((await anon('sync&since=0')).j.docs.find(d => d[1] === 'site')[2].seasons.map(x => x.crew)),
    ),
  );
  await poke(s);
  await card.locator('[data-dialog=crewlist]').click();
  assert(/marked as late/.test(await s.innerText('#dlg-body')));
  await s.check('#d-agree-on');
  await s.click('#dlg-save');
  await wait(s);
  await poke(a);
  await a.evaluate(() => (location.hash = '#admin-crew'));
  await wait(a);
  assert(/After the deadline/.test(await a.innerText('main')));
  ok('deadline set for season and race, late changes marked');
  // getting round the rules
  const crew = async (c, b) => await c('crew', b),
    mem = (await sk('crew')).j.boats.b1,
    samc = mem.find(x => x.name === 'Sam Crew').id;
  assert.equal((await crew(sk, { do: 'list', eid: 'r0__b1', people: ['me'] })).j.error, 'closed');
  assert.equal((await crew(adm, { do: 'list', owner: skid, eid: 'r0__b1', people: ['me', samc] })).s, 200);
  ok('after the start only the race office changes a list');
  assert.equal((await crew(kim, { do: 'list', owner: skid, eid: 'r1__b1', people: ['me'] })).s, 404);
  assert.equal((await crew(kim, { do: 'leave', id: samc })).s, 404);
  assert.equal((await crew(kim, { do: 'off', id: samc, eid: 'r1__b1' })).s, 404);
  assert.equal((await crew(sk, { do: 'list', eid: 'r1__b1', people: ['me', kimid] })).s, 400);
  assert.equal((await crew(sk, { do: 'invite', bid: 'nope', name: 'x' })).s, 404);
  assert.equal((await kim('crewof&owner=' + skid + '&bid=b1')).s, 404);
  assert.equal((await anon('crew')).s, 404);
  assert.equal((await crew(anon, { do: 'invite' })).s, 401);
  assert.equal((await kim('write', { path: `crewlists/${skid}~r1__b1`, data: {} })).s, 403);
  assert.equal((await adm('write', { path: `crewlists/${skid}~r1__b1`, data: {} })).s, 403);
  ok('nobody else can change a crew, and no one can be listed without joining');
  const tok = leeLink.split('=')[1];
  assert.equal((await crew(kim, { do: 'join', token: tok })).s, 400);
  assert.equal((await crew(kim, { do: 'join', id: samc })).s, 400);
  const inv = (await crew(sk, { do: 'invite', bid: 'b1', name: 'Kim', email: 'other@example.com' })).j;
  const pend = (await sk('crew')).j.boats.b1.find(x => !x.joined).id;
  assert.equal((await crew(kim, { do: 'join', id: pend })).s, 400);
  assert.equal((await crew(sk, { do: 'join', token: inv.link.split('=')[1] })).s, 400);
  const inv2 = (await crew(sk, { do: 'link', id: pend })).j;
  assert.equal((await crew(kim, { do: 'join', token: inv.link.split('=')[1] })).s, 400);
  assert.equal((await crew(kim, { do: 'join', token: inv2.link.split('=')[1] })).s, 200);
  assert.equal((await crew(kim, { do: 'join', token: inv2.link.split('=')[1] })).s, 400);
  ok('invitations work once, for the right person');
  // the Person In Charge
  assert.equal((await crew(sk, { do: 'list', eid: 'r1__b1', people: ['me'], pic: samc })).s, 400);
  assert.equal((await crew(sk, { do: 'list', eid: 'r1__b1', people: ['me', samc], pic: samc })).s, 200);
  {
    const doc = () => JSON.parse(sql(`SELECT body FROM racedesk_docs WHERE col='crewlists' AND id='${skid}~r1__b1'`));
    assert.equal(doc().pic, samid);
    assert.equal((await sk('crew')).j.lists.r1__b1.pic, samc);
    assert.equal((await sam('crew')).j.aboard[0].races.find(x => x.eid === 'r1__b1').pic, true);
    const as = { owner: skid, eid: 'r1__b1' };
    assert.equal((await kim('day', { ...as, do: 'start', v: 'yes' })).s, 404);
    assert.equal((await sam('day', { owner: skid, eid: 'r2__b1', do: 'start', v: 'yes' })).s, 404);
    assert.equal((await sam('day', { ...as, do: 'start', v: 'yes' })).s, 200);
    assert.equal((await sam('day', { ...as, do: 'sign', agree: true, privacy: true, name: '' })).s, 400);
    assert.equal((await sam('day', { ...as, do: 'sign', agree: true, privacy: true, name: 'Sam Crew' })).s, 200);
    assert.equal((await sam('day', { ...as, do: 'sign', agree: true, privacy: true, name: 'Sam Crew' })).s, 400);
    const pe = JSON.parse(sql(`SELECT body FROM racedesk_docs WHERE col='portal' AND id='${skid}'`)).entries.r1__b1;
    assert.equal(pe.decl.name, 'Sam Crew');
    assert.equal(pe.decl.pic, samid);
    const day = JSON.parse(sql(`SELECT body FROM racedesk_docs WHERE col='raceday' AND id='${skid}~r1__b1'`));
    assert.equal(day.start.v, 'yes');
    assert(/Person In Charge/.test(day.start.by));
    await sk('write', {
      path: 'portal/' + skid,
      data: {
        profile: prof,
        boats: { b1: boat },
        entries: { r1__b1: ent('r1'), r2__b1: ent('r2'), r0__b1: ent('r0') },
      },
    });
    assert.equal(
      JSON.parse(sql(`SELECT body FROM racedesk_docs WHERE col='portal' AND id='${skid}'`)).entries.r1__b1.decl.name,
      'Sam Crew',
    );
    assert.equal((await crew(sk, { do: 'list', eid: 'r1__b1', people: ['me', samc] })).s, 200);
    assert.equal(doc().pic, samid);
    await m.reload();
    await wait(m, 2500);
    const panel = await m.locator('.mynow').innerText();
    assert(
      /You are Person In Charge/i.test(panel) &&
        /Séabhac IRL 9999/.test(panel) &&
        /Declaration signed/.test(panel) &&
        /Change start/.test(panel),
      panel,
    );
    await m.screenshot({ path: '/tmp/pic1.png' });
    await s.reload();
    await wait(s, 1500);
    await s.locator('.entry', { hasText: '01O1' }).locator('[data-dialog=crewlist]').click();
    await wait(s, 400);
    assert.equal(await s.locator('#d-pic').inputValue(), samc);
    await s.screenshot({ path: '/tmp/pic2.png' });
    await s.click('#dlg-foot button:not(.primary)');
    await wait(s, 300);
    ok('the owner names a Person In Charge, who can sign and say whether the boat starts for that race only');
  }
  // double-handed
  {
    const kimc = (await sk('crew')).j.boats.b1.find(x => x.name === 'Kim Young').id,
      doc = () => JSON.parse(sql(`SELECT body FROM racedesk_docs WHERE col='crewlists' AND id='${skid}~r1__b1'`));
    const three = await crew(sk, { do: 'list', eid: 'r1__b1', people: ['me', samc, kimc], pic: 'me', two: true });
    assert.equal(three.s, 400);
    assert.equal(three.j.error, 'two');
    assert.equal((await crew(sk, { do: 'list', eid: 'r1__b1', people: ['me', samc], pic: 'me', two: true })).s, 200);
    assert.equal(doc().two, true);
    assert.equal((await sk('crew')).j.lists.r1__b1.two, true);
    assert.equal((await crew(sk, { do: 'list', eid: 'r1__b1', people: ['me', samc, kimc], pic: 'me' })).s, 400);
    assert.equal(doc().people.length, 2);
    await s.reload();
    await wait(s, 1500);
    await s.locator('.entry', { hasText: '01O1' }).locator('[data-dialog=crewlist]').click();
    await wait(s, 400);
    assert(await s.isChecked('#d-two-on'));
    await s.screenshot({ path: '/tmp/two.png' });
    await s.click('#dlg-foot button:not(.primary)');
    await wait(s, 300);
    assert.equal(
      (await crew(sk, { do: 'list', eid: 'r1__b1', people: ['me', samc, kimc], pic: samc, two: false })).s,
      200,
    );
    assert.equal(doc().two, false);
    assert.equal((await crew(sk, { do: 'list', eid: 'r1__b1', people: ['me', samc], pic: samc, two: true })).s, 200);
    ok('a boat can say it sails double-handed, and its list then holds two people at most');
  }
  // leaving, and deleting an account
  await crew(sam, { do: 'leave', id: samc });
  let l = JSON.parse(sql(`SELECT body FROM racedesk_docs WHERE col='crewlists' AND id='${skid}~r1__b1'`));
  assert(!l.people.some(p => p.uid === samid) && !l.confirmed && !l.pic);
  let past = JSON.parse(sql(`SELECT body FROM racedesk_docs WHERE col='crewlists' AND id='${skid}~r0__b1'`));
  assert(past.people.some(p => p.uid === samid));
  ok('leaving takes them off races ahead, past lists stay');
  assert.equal((await adm('manage', { id: skid, do: 'delete' })).s, 200);
  assert.equal(sql("SELECT COUNT(*) FROM racedesk_docs WHERE col='crewlists' AND gone=0").trim(), '0');
  assert.equal(sql('SELECT COUNT(*) FROM racedesk_crew').trim(), '0');
  assert.deepEqual((await kim('crew')).j.aboard, []);
  ok('deleting an account removes its crew and lists');
  // switched off, and a site installed before crew lists existed
  sql("DROP TABLE racedesk_crew; DELETE FROM racedesk_meta WHERE k='crew'");
  assert.equal((await kim('crew')).s, 200);
  ok('older installs add the crew table by themselves');
  await adm('write', { path: 'seasons/2027', data: { ...S27, status: 'open', crew: { off: true } } });
  await poke(a);
  await a.selectOption('#season', '2027').catch(() => {});
  await wait(a);
  assert(/not collected here/.test(await a.innerText('main')));
  ok('can be switched off');
  for (const p of [m, lee]) assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  console.log(
    'page errors',
    errs,
    fs
      .readFileSync('/tmp/php.log', 'utf8')
      .split('\n')
      .filter(l => /race desk:|PHP (Warn|Fatal|Notice|Depr)/.test(l))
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
