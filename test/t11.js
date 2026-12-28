/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Registering and the crew finder on the self-hosted version. Needs the same test database as t3.js. Pictures go in /tmp/finder.
const { chromium } = require('/opt/node-tools/node_modules/playwright-core'),
  { spawn, execSync } = require('child_process'),
  fs = require('fs'),
  Lists = require('./lists.js'),
  assert = require('assert');
const D = __dirname + '/../dist/racedesk',
  B = 'http://localhost:8099',
  MAIL = '/tmp/mails.txt',
  OUT = '/tmp/finder',
  ok = m => console.log('ok', m),
  PW = 'a good password';
fs.mkdirSync(OUT, { recursive: true });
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
const mails = () => (fs.existsSync(MAIL) ? fs.readFileSync(MAIL, 'utf8') : ''),
  mailLink = k => [...mails().matchAll(new RegExp(`${B}/\\?${k}=\\w+`, 'g'))].pop()[0],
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
const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
Lists.start({ irc: Lists.SEABHAC });
(async () => {
  await new Promise(r => setTimeout(r, 700));
  const adm = client(),
    sk = client(),
    sam = client(),
    kid = client(),
    anon = client(),
    zed = client();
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
    kidid = await join(kid, 'Kit Young', 'kit@example.com'),
    zedid = await join(zed, 'Zed Other', 'zed@example.com');
  const S27 = (await adm('sync&since=0')).j.docs.find(d => d[0] === 'seasons' && d[1] === '2027')[2];
  await adm('write', { path: 'seasons/2027', data: { ...S27, status: 'open' } });
  for (const [id, code, n] of [
    ['r1', '01O1', 12],
    ['r2', '02O2', 20],
    ['r3', '03O3', 30],
    ['r0', '00O9', -2],
  ])
    await adm('write', {
      path: 'races/' + id,
      data: {
        seasonId: '2027',
        code,
        name: 'Test race',
        series: 'O',
        date: day(n),
        time: '08:00',
        entryBy: day(5) + 'T08:00',
        ratingBy: day(5) + 'T08:00',
        declBy: '',
        status: 'scheduled',
        published: true,
      },
    });
  const boat = {
      name: 'Séabhac',
      sail: 'IRL 9999',
      design: 'J/109',
      club: 'Test Club',
      cls: 'IRC',
      tcc: 1.012,
      tcc2: null,
    },
    ent = (id, bid = 'b1') => ({ raceId: id, bid, skipper: 'Alex Test', certs: [], withdrawn: false });
  const prof = (name, email, x = {}) => ({
    name,
    email,
    mobile: '+353 555 0101',
    shoreName: 'Pat',
    shorePhone: '+353 555 0102',
    age: 'over',
    dob: '',
    ...x,
  });
  await sk('write', {
    path: 'portal/' + skid,
    data: {
      profile: prof('Alex Test', 'alex@example.com'),
      boats: { b1: boat },
      entries: { r1__b1: ent('r1'), r2__b1: ent('r2') },
    },
  });
  await zed('write', {
    path: 'portal/' + zedid,
    data: {
      profile: prof('Zed Other', 'zed@example.com'),
      boats: { b1: { ...boat, name: 'Unknown', sail: 'GBR 1' } },
      entries: { r1__b1: ent('r1') },
    },
  });

  const br = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }),
    errs = [];
  const tab = async (w, url = B + '/') => {
    const p = await (await br.newContext({ viewport: { width: w, height: 850 } })).newPage();
    p.on('pageerror', e => errs.push(e.stack));
    p.on('console', m => m.type() === 'error' && !/status of 4/.test(m.text()) && errs.push(m.text()));
    await p.goto(url);
    await wait(p);
    return p;
  };
  const signIn = async (p, email) => {
    await p.goto(B + '/#enter');
    await wait(p, 300);
    if (!(await p.locator('.sign[data-mode=login]').count())) await p.click('text=I already have an account');
    await p.fill('#d-email', email);
    await p.fill('#d-pass', PW);
    await p.click('.sign .primary');
    await wait(p, 1700);
  };
  const go = async (p, h) => {
      await p.evaluate(h => {
        location.hash = h;
      }, h);
      await wait(p, 400);
    },
    poke = async p => {
      await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await wait(p);
    },
    main = p => p.innerText('#main'),
    shot = (p, n) => p.screenshot({ path: `${OUT}/${n}.png`, fullPage: true });

  // a race office page publishes the races
  const a = await tab(1250);
  await signIn(a, 'office@example.org');
  await go(a, 'admin');
  await wait(a, 2500);
  // a visitor
  const c = await tab(360);
  assert(/Register/.test(await c.innerText('#nav')) && !/My entries/.test(await c.innerText('#nav')));
  await shot(c, 'schedule-360');
  await c.click('text=Register to race');
  await wait(c, 300);
  assert(/I own or manage a boat[\s\S]*I'm crew/.test(await main(c)));
  await c.click('text=Read the crew guide');
  await wait(c, 300);
  assert(/#guide-crew$/.test(c.url()) && /guide for crew[\s\S]*Join a boat that has invited you/.test(await main(c)));
  assert.equal(await c.locator('#main ol').count(), 6);
  assert(!/\*\*|##/.test(await main(c)));
  await shot(c, 'guide-360');
  await c.click('text=Read the owner guide');
  await wait(c, 300);
  assert(/10\. Say whether you will start/.test(await main(c)));
  await c.click('.guide nav >> text=Find crew');
  await wait(c, 300);
  assert(await c.evaluate(() => document.querySelector('#g-find-crew').getBoundingClientRect().top < 200));
  await c.setViewportSize({ width: 1200, height: 850 });
  await shot(c, 'guide-1200');
  await c.setViewportSize({ width: 360, height: 850 });
  await go(c, 'guide-nothing');
  assert(/Crew guide[\s\S]*Owner guide/.test(await main(c)));
  await go(c, 'register');
  await shot(c, 'register-360');
  await go(c, 'finder');
  assert(/Register/.test(await main(c)));
  const w = await tab(1200, B + '/#register');
  await shot(w, 'register-1200');
  await w.click('text=Register as a boat owner');
  await wait(w, 400);
  assert(/Create an account/.test(await main(w)));
  await go(c, 'register');
  await c.click('text=Register as crew');
  await wait(c, 400);
  await c.fill('#d-name', 'Sam Crew');
  await c.fill('#d-email', 'sam@example.com');
  await c.fill('#d-pass', PW);
  await c.click('.sign .primary');
  await wait(c, 1200);
  await c.goto(mailLink('verify'));
  await wait(c, 2200);
  assert(/#finder$/.test(c.url()), c.url());
  assert(/My entries[\s\S]*Crew finder/.test(await c.innerText('#nav')) && !/Register/.test(await c.innerText('#nav')));
  ok('visitors see Register, and someone who registers as crew lands on the crew finder');
  await sam('login', { email: 'sam@example.com', pass: PW });
  const samid = (await sam('me')).j.id;

  // who may do what
  assert.equal((await anon('finder')).s, 404);
  assert.equal((await anon('finder', { do: 'seek' })).s, 401);
  assert.equal((await sam('finder', { do: 'seek', level: 'some' })).j.error, 'profile');
  await c.click('text=Add your details');
  for (const [k, v] of Object.entries({
    name: 'Sam Crew',
    email: 'sam@example.com',
    mobile: '+353 555 0199',
    shoreName: 'Lee',
    shorePhone: '+353 555 0103',
  }))
    await c.fill('#d-' + k, v);
  await c.selectOption('#d-age', 'over');
  await c.click('#dlg-save');
  await wait(c);
  await kid('write', {
    path: 'portal/' + kidid,
    data: { profile: prof('Kit Young', 'kit@example.com', { age: 'under', dob: day(-365 * 16) }) },
  });
  assert.equal((await kid('finder', { do: 'seek', level: 'new' })).j.error, 'age');
  ok('details needed, and nobody under 18');
  await c.click('text=List myself as crew');
  await c.selectOption('#d-level', 'regular');
  await c.fill('#d-where', 'Pwllheli');
  await c.fill('#d-note', 'Bowman, 6 seasons.');
  await c.check('#d-races-r1');
  await c.check('#d-races-r3');
  await shot(c, 'seek-360');
  await c.click('#dlg-save');
  await wait(c);
  assert(/Showing/.test(await main(c)));
  const secret = j => /0199|sam@example/.test(JSON.stringify(j));
  let v = (await sk('finder')).j;
  assert(!v.sees && !v.crew.length && !v.boats.length);
  assert.equal((await sk('finder', { do: 'offer', bid: 'b1', n: 1, races: ['r1'] })).j.error, 'boat');
  ok('a skipper whose entry is not accepted sees no crew and can offer nothing');
  await poke(a);
  await go(a, 'admin-inbox');
  const row = a.locator('.inbox li', { hasText: 'Séabhac' });
  for (let i = 0; i < 6; i++) {
    if (await row.locator('[data-act=accept]').count()) await row.locator('[data-act=accept]').first().click();
    await wait(a, 1300);
  }
  v = (await sk('finder')).j;
  assert(v.sees);
  assert.deepEqual(v.boats[0].races.sort(), ['r1', 'r2']);
  assert.equal(v.crew[0].name, 'Sam Crew');
  assert.deepEqual(v.crew[0].races.sort(), ['r1', 'r3']);
  assert(!secret(v) && !JSON.stringify(v).includes(samid));
  assert(!(await zed('finder')).j.sees);
  assert(!(await adm('sync&since=0')).j.docs.some(d => ['seekers', 'places', 'asks'].includes(d[0])));
  ok('once accepted, the skipper sees the crew, without phone, email or account');

  // the skipper asks, the crew says yes, and joins the boat
  const s = await tab(1200);
  await signIn(s, 'alex@example.com');
  await go(s, 'finder');
  await s.click('text=Offer a place');
  assert(!(await s.locator('#d-races-r3').count()));
  await s.fill('#d-n', '2');
  await s.fill('#d-note', 'Two for the foredeck.');
  await s.check('#d-races-r1');
  await shot(s, 'offer-1200');
  await s.click('#dlg-save');
  await wait(s);
  assert.equal((await zed('finder', { do: 'ask', ref: v.crew[0].ref, bid: 'b1' })).s, 403);
  await s.click('[data-dialog=fask]');
  await s.fill('#d-msg', 'We need a bowman <b>now</b>.');
  await s.click('#dlg-save');
  await wait(s);
  assert(/They have not answered yet/.test(await main(s)));
  await shot(s, 'skipper-1200');
  assert(!secret((await sk('finder')).j));
  assert(/alex@example|To: sam@example.com[\s\S]*crew finder/i.test(mails()) && !/bowman/.test(mails()));
  await poke(c);
  assert(/Crew finder\s*1/.test(await c.innerText('#nav')));
  assert(/<b>now<\/b>/.test(await main(c)));
  await shot(c, 'asked-360');
  assert.equal((await sam('finder', { do: 'ask', ref: (await sam('finder')).j.places[0].ref })).j.error, 'again');
  await c.click('text=Yes, share my number');
  await wait(c);
  assert(/0101/.test(await main(c)));
  await poke(s);
  assert(/0199[\s\S]*sam@example.com/.test(await main(s)));
  await shot(s, 'yes-1200');
  await s.click("text=Invite to Séabhac's crew");
  await wait(s);
  assert(/Invited to the crew/.test(await main(s)));
  await poke(c);
  await go(c, 'enter');
  await c.click('text=Join the crew');
  await wait(c);
  assert.equal((await sk('crew')).j.boats.b1[0].name, 'Sam Crew');
  ok('asked, answered, details shared both ways, invited and in the crew');
  const id = (await sk('finder')).j.asks[0].id;
  assert.equal((await zed('finder', { do: 'drop', id })).s, 404);
  assert.equal((await sam('finder', { do: 'drop', id })).s, 200);
  v = (await sk('finder')).j;
  assert(!secret(v));
  assert.equal(v.asks[0].state, 'no');
  assert.equal((await sk('finder', { do: 'ask', ref: v.crew[0].ref, bid: 'b1' })).j.error, 'again');
  ok('details can be taken back, and a no is final');

  // the organizers' guide: the race office only, and in no file a browser can fetch
  const PHRASE = 'Deal with submissions';
  assert.equal((await anon('guide')).s, 404);
  assert.equal((await sam('guide')).s, 404);
  assert.equal((await sk('guide')).s, 404);
  assert((await adm('guide')).j.text.includes(PHRASE));
  for (const f of fs.readdirSync(D))
    if (fs.statSync(D + '/' + f).isFile()) assert(!fs.readFileSync(D + '/' + f, 'utf8').includes(PHRASE), f);
  assert(!(await (await fetch(B + '/inc/organizer.php')).text()).includes(PHRASE));
  await go(c, 'admin-guide');
  assert(!(await main(c)).includes(PHRASE));
  await go(c, 'finder');
  await go(a, 'admin-guide');
  await wait(a, 1500);
  assert(
    (await main(a)).includes(PHRASE) &&
      /Who can do what/.test(await a.innerText('.guide nav')) &&
      !/\*\*|##/.test(await main(a)),
  );
  await shot(a, 'office-guide-1250');
  await a.setViewportSize({ width: 360, height: 850 });
  await wait(a, 300);
  assert(await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await shot(a, 'office-guide-360');
  await a.setViewportSize({ width: 1250, height: 850 });
  ok("the organizers' guide is in the race office, and nobody else can read it");
  // the YB fleet sheet: the race office only, YB's own workbook with this race's boats
  const xl = async (cookieOf, race) => {
    const r = await fetch(B + '/api.php?a=fleetsheet&race=' + race, { headers: { cookie: cookieOf } });
    return {
      s: r.status,
      type: r.headers.get('content-type'),
      name: r.headers.get('content-disposition'),
      buf: Buffer.from(await r.arrayBuffer()),
    };
  };
  const cookies = async p => (await p.context().cookies()).map(x => `${x.name}=${x.value}`).join('; ');
  assert.equal((await xl('', 'r1')).s, 404);
  assert.equal((await xl(await cookies(s), 'r1')).s, 404);
  assert.equal((await xl(await cookies(a), 'nothing')).s, 404);
  await sk('write', {
    path: 'portal/' + skid,
    data: { boats: { b1: { ...boat, tracker: 'Own YB tracker', trackerNo: 'YB-4411' } } },
  });
  await poke(a);
  await go(a, 'admin-inbox');
  for (let i = 0; i < 3; i++) {
    if (await a.locator('[data-act=accept]').count()) await a.locator('[data-act=accept]').first().click();
    await wait(a, 1300);
  }
  const x = await xl(await cookies(a), 'r1');
  assert.equal(x.s, 200);
  assert(/spreadsheetml/.test(x.type));
  assert.equal(x.name, `attachment; filename="${day(12).slice(0, 4)}_ISORA_01O1_Test_race_Fleetsheet.xlsx"`);
  fs.writeFileSync(OUT + '/fleet.xlsx', x.buf);
  const cells = JSON.parse(
    execSync(
      `python3 -c "import openpyxl,json,sys; w=openpyxl.load_workbook(sys.argv[1]); s=w['Fleet Info']; print(json.dumps([[c.value for c in r] for r in s.iter_rows(min_row=5,max_row=9)])); assert w.sheetnames==['Fleet Info','Lookups']" ${OUT}/fleet.xlsx`,
    ).toString(),
  );
  assert.deepEqual(cells[0].slice(17, 23), [
    'Line Honours',
    'IRC Overall',
    'IRC Class 0',
    'IRC Class 1',
    'IRC Class 2',
    'IRC 2-Handed',
  ]);
  assert.equal(cells[0][2], 'Yacht Name');
  const frow = cells[2];
  assert.deepEqual(frow.slice(0, 13), [
    null,
    'YB-4411',
    'Séabhac',
    1.012,
    null,
    null,
    'Alex Test',
    'Alex Test',
    'MEDIUM MONOHULL',
    'J/109',
    null,
    'IRL 9999',
    null,
  ]);
  assert.deepEqual(frow.slice(17, 23), ['X', 'X', null, 'X', null, null]);
  assert.equal(cells[3][2], 'Unknown');
  assert.equal(cells[3][1], null);
  assert.equal(
    cells[4].every(v => v == null),
    true,
  );
  await go(a, 'admin-day');
  assert.equal(await a.locator('#main a[download]').count(), 1);
  assert(/a=fleetsheet&race=/.test(await a.locator('#main a[download]').getAttribute('href')));
  await shot(a, 'day-1250');
  ok("the YB fleet sheet has the race's boats in YB's layout, for the race office only");
  // the season's own rating bands decide the IRC class
  {
    const cur = async () => (await adm('sync&since=0')).j.docs.find(d => d[0] === 'seasons' && d[1] === '2027')[2],
      col = async () => {
        const y = await xl(await cookies(a), 'r1');
        fs.writeFileSync(OUT + '/fleet2.xlsx', y.buf);
        return JSON.parse(
          execSync(
            `python3 -W ignore -c "import openpyxl,json,sys; s=openpyxl.load_workbook(sys.argv[1])['Fleet Info']; print(json.dumps([c.value for c in list(s.iter_rows(min_row=7,max_row=7))[0]][17:23]))" ${OUT}/fleet2.xlsx`,
          ).toString(),
        );
      };
    await adm('write', { path: 'seasons/2027', data: { ...(await cur()), bands: [1.2, 1.1] } });
    assert.deepEqual(await col(), ['X', 'X', null, null, 'X', null]);
    await adm('write', { path: 'seasons/2027', data: { ...(await cur()), bands: [1.0, 0.95] } });
    assert.deepEqual(await col(), ['X', 'X', 'X', null, null, null]);
    const feed = (await adm('sync&since=0')).j.docs.find(d => d[0] === 'public' && d[1] === 'e_r1');
    const s0 = await cur();
    delete s0.bands;
    await adm('write', { path: 'seasons/2027', data: s0 });
    assert.deepEqual(await col(), ['X', 'X', null, 'X', null, null]);
    ok("the IRC class comes from the season's rating bands");
  }
  // a boat's photo: added by the skipper, fetched by anyone who has its address, and in the fleet sheet
  const jpg = fs.readFileSync('/tmp/boat.jpg').toString('base64');
  assert.equal((await anon('photo', { data: jpg })).s, 401);
  assert.equal((await sk('photo', { data: Buffer.from('<?php echo 1;').toString('base64') })).j.error, 'photo');
  assert.equal(
    (await sk('photo', { data: fs.readFileSync('/tmp/boat.png').toString('base64').slice(0, 200000) })).j.error,
    'photo',
  );
  await poke(s);
  await go(s, 'enter');
  await s.click('text=Edit boat');
  await s.setInputFiles('#d-photofile', '/tmp/boat.png');
  await wait(s, 1500);
  const pid = await s.inputValue('#d-photo');
  assert(/^[0-9a-f]{32}$/.test(pid), pid);
  await s.locator('#d-photobox').scrollIntoViewIfNeeded();
  await shot(s, 'photo-1200');
  await s.click('#dlg-save');
  await wait(s, 1200);
  assert.equal(await s.locator('#main img.thumb').count(), 1);
  const got = await fetch(B + '/api.php?a=photo&id=' + pid);
  assert.equal(got.status, 200);
  assert.equal(got.headers.get('content-type'), 'image/jpeg');
  const pic = Buffer.from(await got.arrayBuffer());
  assert(pic[0] === 0xff && pic[1] === 0xd8 && pic.length < 190000);
  fs.writeFileSync(OUT + '/got.jpg', pic);
  assert.equal(
    execSync(`python3 -c "from PIL import Image; print(max(Image.open('${OUT}/got.jpg').size))"`).toString().trim(),
    '1200',
  );
  assert.equal((await fetch(B + '/api.php?a=photo&id=' + '0'.repeat(32))).status, 404);
  assert.equal((await fetch(B + '/api.php?a=photo&id=../x')).status, 404);
  assert(!JSON.stringify((await adm('sync&since=0')).j).includes('/9j/'));
  const m7 = async f => {
    fs.writeFileSync(OUT + f, (await xl(await cookies(a), 'r1')).buf);
    return execSync(
      `python3 -W ignore -c "import openpyxl; print(openpyxl.load_workbook('${OUT}${f}')['Fleet Info']['M7'].value)"`,
    )
      .toString()
      .trim();
  };
  assert.equal(await m7('/fleet1.xlsx'), 'None'); // not in the sheet until the race office has accepted the change
  await poke(a);
  await go(a, 'admin-inbox');
  await wait(a, 1200);
  await a.locator('#main [data-act=accept]').first().click();
  await wait(a, 1800);
  fs.writeFileSync(OUT + '/fleet2.xlsx', (await xl(await cookies(a), 'r1')).buf);
  assert.equal(
    execSync(
      `python3 -W ignore -c "import openpyxl; print(openpyxl.load_workbook('${OUT}/fleet2.xlsx')['Fleet Info']['M7'].value)"`,
    )
      .toString()
      .trim(),
    B + '/api.php?a=photo&id=' + pid,
  );
  await s.click('text=Edit boat');
  await s.setInputFiles('#d-photofile', '/tmp/boat.jpg');
  await wait(s, 1500);
  const pid2 = await s.inputValue('#d-photo');
  assert(pid2 !== pid);
  await s.setInputFiles('#d-photofile', '/tmp/boat.png');
  await wait(s, 1500);
  assert.equal((await fetch(B + '/api.php?a=photo&id=' + pid2)).status, 404);
  await s.click('[data-act=photodrop]');
  await s.click('#dlg-save');
  await wait(s, 1200);
  assert.equal(await s.locator('#main img.thumb').count(), 0);
  await poke(a);
  await go(a, 'admin-boats');
  await a.locator('#main td button', { hasText: 'Séabhac' }).click();
  await a.setInputFiles('#d-photofile', '/tmp/boat.jpg');
  await wait(a, 1500);
  const pid3 = await a.inputValue('#d-photo');
  await a.click('#dlg-save');
  await wait(a, 1500);
  assert.equal(
    (await adm('sync&since=0')).j.docs.find(d => d[0] === 'boats' && d[2]?.name === 'Séabhac')[2].photo,
    pid3,
  );
  fs.writeFileSync(OUT + '/fleet3.xlsx', (await xl(await cookies(a), 'r1')).buf);
  assert(
    execSync(
      `python3 -W ignore -c "import openpyxl; print(openpyxl.load_workbook('${OUT}/fleet3.xlsx')['Fleet Info']['M7'].value)"`,
    )
      .toString()
      .trim()
      .endsWith(pid3),
  );
  ok('a boat photo is made small, kept, shown to anyone with its address, and listed in the fleet sheet');
  // a race's papers: the race office uploads a PDF or gives a link, and anyone can open them from the race's page
  assert.equal(
    (await sk('paper', { n: 0, parts: 1, name: 'x.pdf', data: Buffer.from('%PDF-1.4 x').toString('base64') })).s,
    404,
  );
  assert.equal(
    (await adm('paper', { n: 0, parts: 1, name: 'x.pdf', data: Buffer.from('<html>').toString('base64') })).j.error,
    'paper',
  );
  await poke(a);
  await go(a, 'admin-season');
  await a.locator('#main td button', { hasText: '01O1' }).click();
  await a.setInputFiles('.paper input[data-kind=si]', '/tmp/si.pdf');
  await a.waitForFunction(() => /^[0-9a-f]{32}$/.test(document.querySelector('#d-siFile')?.value || ''), null, {
    timeout: 30000,
  });
  const sid1 = await a.inputValue('#d-siFile');
  await a.fill('#d-raUrl', 'https://example.org/risk.pdf');
  await a.locator('#d-sibox').scrollIntoViewIfNeeded();
  await shot(a, 'papers-office');
  await a.click('#dlg-save');
  await wait(a, 2500);
  const pdf = await fetch(B + '/api.php?a=paper&id=' + sid1);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert(Buffer.from(await pdf.arrayBuffer()).equals(fs.readFileSync('/tmp/si.pdf')));
  assert.equal((await fetch(B + '/api.php?a=paper&id=' + 'b'.repeat(32))).status, 404);
  const vis = await tab(1200, B + '/#race-r1');
  await wait(vis, 1500);
  const hrefs = await vis
    .locator('#main .papers a')
    .evaluateAll(l => l.map(x => [x.textContent, x.getAttribute('href')]));
  assert.equal(hrefs.length, 2);
  assert(hrefs[0][0].startsWith('Sailing instructions') && hrefs[0][1].endsWith(sid1));
  assert.deepEqual(hrefs[1], ['Risk assessment', 'https://example.org/risk.pdf']);
  await shot(vis, 'papers-race');
  await vis.close();
  assert(!JSON.stringify((await adm('sync&since=0')).j).includes('JVBERi0'));
  await a.locator('#main td button', { hasText: '01O1' }).click();
  await a.setInputFiles('.paper input[data-kind=ra]', '/tmp/ra.pdf');
  await wait(a, 2500);
  const rid1 = await a.inputValue('#d-raFile');
  assert(/^[0-9a-f]{32}$/.test(rid1));
  await a.click('[data-act=paperdrop][data-kind=si]');
  await a.click('#dlg-save');
  await wait(a, 3000);
  assert.equal((await fetch(B + '/api.php?a=paper&id=' + sid1)).status, 404);
  assert.equal((await fetch(B + '/api.php?a=paper&id=' + rid1)).status, 200);
  ok('sailing instructions and the risk assessment are uploaded or linked, and open from the race page');
  // distress beacons: the boat's EPIRB, each person's PLB and AIS MOB device, and the race office's list
  await poke(s);
  await go(s, 'enter');
  await s.click('text=Edit boat');
  await s.fill('#d-epirb', 'not a beacon');
  await s.click('#dlg-save');
  await wait(s, 500);
  assert(/EPIRB: give the hex ID/.test(await s.innerText('#dlg-err')));
  await s.fill('#d-epirb', '2dcc 7a9f 4eff bff');
  await s.click('#dlg-save');
  await wait(s, 1500);
  await poke(a);
  await go(a, 'admin-inbox');
  await wait(a, 1200);
  await a.locator('#main [data-act=accept]').first().click();
  await wait(a, 1800);
  await poke(c);
  await go(c, 'enter');
  await c.locator('article', { hasText: 'Your details' }).getByRole('button', { name: 'Edit' }).click();
  await c.fill('#d-plb', '2DCC7A9F4EFFBAA');
  await c.fill('#d-aisMob', '123456789');
  await c.click('#dlg-save');
  await wait(c, 500);
  assert(/starts 972/.test(await c.innerText('#dlg-err')));
  await c.fill('#d-aisMob', '972 123 456');
  await c.click('#dlg-save');
  await wait(c, 1500);
  {
    const inv = (await sam('crew')).j.invites[0];
    if (inv) assert.equal((await sam('crew', { do: 'join', id: inv.id })).s, 200);
  }
  const mates = (await sk('crew')).j.boats.b1;
  assert.equal(mates[0].plb, '2DCC7A9F4EFFBAA');
  assert.equal(mates[0].mob, '972123456');
  assert.equal((await sk('crew', { do: 'list', eid: 'r1__b1', people: ['me', mates[0].id] })).s, 200);
  assert.equal((await sk('safety&race=r1')).s, 404);
  assert.equal((await anon('safety&race=r1')).s, 404);
  const sl = (await adm('safety&race=r1')).j,
    sb = sl.boats.find(b => b.boat === 'Séabhac');
  assert.equal(sb.epirb, '2DCC7A9F4EFFBFF');
  assert.equal(sb.people.length, 2);
  assert.deepEqual(
    [sb.people[1].name, sb.people[1].plb, sb.people[1].mob],
    ['Sam Crew', '2DCC7A9F4EFFBAA', '972123456'],
  );
  await go(a, 'admin-safety-r1');
  await wait(a, 1800);
  assert(/2DCC7A9F4EFFBFF/.test(await main(a)) && /972123456/.test(await main(a)));
  await shot(a, 'safety-office');
  assert(!JSON.stringify((await anon('sync&since=0')).j).includes('2DCC7A9F'));
  ok('beacons are recorded, shown to the skipper and listed for the race office only');
  // crew asks, a withdrawn entry, the race office removes, an account goes
  v = (await zed('finder')).j;
  assert.equal(v.places[0].boat, 'Séabhac');
  assert.equal((await zed('finder', { do: 'ask', ref: v.places[0].ref, msg: 'Hello' })).s, 200);
  v = (await sk('finder')).j.asks.find(x => x.state === 'asked');
  assert(!v.contact && !v.mine && v.skipper);
  await sk('finder', { do: 'yes', id: v.id });
  assert.equal((await zed('finder')).j.asks[0].contact.email, 'alex@example.com');
  assert.equal((await sam('finder', { do: 'remove', ref: 'x' })).s, 403);
  await go(a, 'finder');
  await shot(a, 'office-1250');
  const rm = a.locator('.entry', { hasText: 'Sam Crew' }).locator('[data-act=fremove]');
  await rm.click();
  await rm.click();
  await wait(a);
  assert.equal((await sam('finder')).j.seek, null);
  await sk('write', {
    path: 'portal/' + skid,
    data: { entries: { r1__b1: { ...ent('r1'), withdrawn: true }, r2__b1: ent('r2') } },
  });
  assert.equal(
    (await sk('sync&since=0')).j && JSON.stringify((await sk('sync&since=0')).j).includes('"withdrawn":true'),
    false,
  );
  ok('crew can ask, the race office can remove a listing, and a skipper cannot withdraw an entry');
  {
    const names = async () => {
      const x = await xl(await cookies(a), 'r1');
      fs.writeFileSync(OUT + '/fleet2.xlsx', x.buf);
      return execSync(
        `python3 -c "import openpyxl,sys; print([r[2].value for r in openpyxl.load_workbook(sys.argv[1])['Fleet Info'].iter_rows(min_row=7,max_row=12)])" ${OUT}/fleet2.xlsx`,
      ).toString();
    };
    assert(/Séabhac/.test(await names()));
    const no = await sk('day', { eid: 'r1__b1', do: 'start', v: 'no' });
    assert.equal(no.s, 200, JSON.stringify(no.j));
    assert(!/Séabhac/.test(await names()));
    assert.equal((await adm('safety&race=r1')).j.boats.find(b => b.boat === 'Séabhac').starting, 'no');
    await go(a, 'admin-safety-r1');
    await wait(a, 800);
    await a.locator('[data-act=safetyagain]').click();
    await wait(a, 1800);
    assert(/NOT STARTING/.test(await main(a)));
    await sk('day', { eid: 'r1__b1', do: 'start', v: 'yes' });
    assert(/Séabhac/.test(await names()));
    assert.equal((await adm('safety&race=r1')).j.boats.find(b => b.boat === 'Séabhac').starting, '');
    ok(
      'a boat that is not starting comes off the YB fleet sheet, is marked on the safety list, and returns if it changes its mind',
    );
  }
  assert.equal((await adm('manage', { id: zedid, do: 'delete' })).s, 200);
  assert(!(await sk('finder')).j.asks.some(x => x.name === 'Zed Other'));
  assert.equal(
    sql(`SELECT COUNT(*) FROM racedesk_docs WHERE col='asks' AND gone=0 AND body LIKE '%${zedid}%'`).trim(),
    '0',
  );
  ok('a deleted account leaves nothing in the finder');
  for (const [p, n] of [
    [c, 'crew'],
    [s, 'skipper'],
  ])
    for (const wd of [320, 360, 820, 1300]) {
      await p.setViewportSize({ width: wd, height: 850 });
      for (const h of ['finder', 'register', 'enter', 'schedule', 'guide-skipper', 'guide-crew']) {
        await go(p, h);
        const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        assert(over <= 0, `${n} ${h} ${wd}: ${over}`);
      }
    }
  ok('nothing scrolls sideways');
  console.log('page errors', errs);
  assert(!errs.length);
  await br.close();
})()
  .catch(e => {
    console.log(e);
    process.exitCode = 1;
  })
  .finally(() => {
    process.kill(-srv.pid);
    process.exit();
  });
