/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Signed-in checks on an installed test website: a race office user, a skipper and a crew member work through an
// invented race in a real browser, then everything the test made is removed.  Never run it against a live site.
//
//   SITE=https://test.example.org ACCOUNTS=/safe/place/accounts.json node test/site.js register|run|clean
//
// register  creates three ordinary accounts through the site's own registration page, with random passwords kept only
//           in the ACCOUNTS file. Someone then gives the first one race office access in Joomla.
// run       the checks. clean  removes the race, boat, skipper record and entries made by run (also done after a failure).
// Afterwards delete the three accounts in Joomla. Menu addresses: OFFICE, ENTER and RACES (defaults suit the ISORA test site).
const { chromium, devices } = require(process.env.PLAYWRIGHT || '/opt/node-tools/node_modules/playwright-core'),
  fs = require('fs'),
  crypto = require('crypto'),
  assert = require('assert');
const B = (process.env.SITE || '').replace(/\/$/, ''),
  FILE = process.env.ACCOUNTS,
  phase = process.argv[2];
const P = {
  office: process.env.OFFICE || '/index.php/race-desk-office',
  enter: process.env.ENTER || '/index.php/race-desk-my-entries',
  races: process.env.RACES || '/index.php/race-desk',
};
if (!/^https?:\/\//.test(B) || !FILE || !['register', 'run', 'clean'].includes(phase)) {
  console.error('Usage: SITE=... ACCOUNTS=... node test/site.js register|run|clean');
  process.exit(2);
}
if (/(^|\.)isora\.org$/i.test(new URL(B).hostname)) {
  console.error('That is the live website. This test is for a test copy only.');
  process.exit(2);
}
const ok = m => console.log('ok', m),
  day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10),
  rnd = n => crypto.randomBytes(n).toString('hex');
const wait = (p, ms = 1500) => p.waitForTimeout(ms),
  API = '/index.php?option=com_racedesk&format=json&task=api.call&a=';
const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
);
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAHgAAABQCAIAAABd+SbeAAAAzElEQVR4nO3QQRHAIADAMEDNNKEE+VOx8liioNf57DP43rod8BdGR4yOGB0xOmJ0xOiI0RGjI0ZHjI4YHTE6YnTE6IjREaMjRkeMjhgdMTpidMToiNERoyNGR4yOGB0xOmJ0xOiI0RGjI0ZHjI4YHTE6YnTE6IjREaMjRkeMjhgdMTpidMToiNERoyNGR4yOGB0xOmJ0xOiI0RGjI0ZHjI4YHTE6YnTE6IjREaMjRkeMjhgdMTpidMToiNERoyNGR4yOGB0xOmJ0xOjIC+MrAZosK8a/AAAAAElFTkSuQmCC',
  'base64',
); // a plain 120 x 80 picture

(async () => {
  const br = await chromium.launch({
      executablePath: process.env.CHROME || '/usr/bin/google-chrome',
      args: ['--no-sandbox'],
    }),
    errs = [];
  const open = async (opt, path) => {
    const c = await br.newContext(opt),
      p = await c.newPage();
    p.on('pageerror', e => /racedesk/i.test(String(e.stack)) && errs.push(String(e.stack).slice(0, 300)));
    /* only the race desk's own errors, not the site template's */ await p.goto(B + path, {
      waitUntil: 'domcontentloaded',
    });
    await wait(p, 2500);
    return p;
  };
  const phone = { ...devices['Galaxy S9+'], viewport: { width: 360, height: 740 }, deviceScaleFactor: 1 },
    desk = { viewport: { width: 1300, height: 900 } };
  const api = (p, a, body) =>
    p.evaluate(
      async ([u, body]) => {
        for (let i = 0; ; i++) {
          const r = await fetch(
            u,
            body
              ? {
                  method: 'POST',
                  headers: { 'X-Race-Desk': '1', 'content-type': 'application/json' },
                  body: JSON.stringify(body),
                }
              : {},
          );
          if (r.status === 403 && i < 3 && !(r.headers.get('content-type') || '').includes('json')) {
            await new Promise(f => setTimeout(f, 11000));
            continue;
          }
          let j = null;
          try {
            j = await r.json();
          } catch (e) {}
          return { s: r.status, j };
        }
      },
      [API + a, body],
    );
  const main = p => p.locator('#racedesk #main').innerText(),
    poke = async p => {
      await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await wait(p, 2000);
    },
    go = async (p, h) => {
      await p.evaluate(h => {
        location.hash = h;
      }, h);
      await wait(p, 1200);
    };
  const signIn = async (p, who) => {
    await p.goto(B + '/index.php?option=com_users&view=login', { waitUntil: 'domcontentloaded' });
    await wait(p, 1500);
    await p.fill('#username', who.u);
    await p.fill('#password', who.p);
    await p.locator('.com-users-login__form button[type=submit], .com-users-login button.btn-primary').first().click();
    await wait(p, 3500);
  };
  const save = async (p, ms = 2500) => {
    await p.click('#dlg-save');
    await wait(p, ms);
    const e = await p
      .locator('#dlg[open] #dlg-err')
      .innerText()
      .catch(() => '');
    assert(!e, 'The form answered: ' + e);
  };
  const shot = (p, n) => process.env.SHOTS && p.screenshot({ path: `${process.env.SHOTS}/${n}.png`, fullPage: true });

  if (phase === 'register') {
    assert(
      !fs.existsSync(FILE),
      'The accounts file exists already. Delete those accounts in Joomla and the file before registering again.',
    );
    const tag = rnd(3),
      acc = {};
    for (const k of ['office', 'skipper', 'crew'])
      acc[k] = {
        u: `rdtest-${k}-${tag}`,
        p: crypto.randomBytes(18).toString('base64url') + 'aA1!',
        name: `Zztest ${k[0].toUpperCase() + k.slice(1)} ${tag}`,
        email: `rdtest-${k}-${tag}@example.com`,
      };
    fs.writeFileSync(FILE, JSON.stringify({ tag, ...acc }), { mode: 0o600 });
    for (const k of ['office', 'skipper', 'crew']) {
      const a = acc[k],
        p = await open(desk, '/index.php?option=com_users&view=registration');
      for (const [f, v] of Object.entries({
        name: a.name,
        username: a.u,
        password1: a.p,
        password2: a.p,
        email1: a.email,
      }))
        await p.fill('#jform_' + f, v);
      const extra = await p
        .locator(
          '.com-users-registration form [required]:not(#jform_name):not(#jform_username):not(#jform_password1):not(#jform_password2):not(#jform_email1)',
        )
        .count();
      assert.equal(
        extra,
        0,
        'The registration form asks for something more than a name, username, password and email. Not filling that in unasked.',
      );
      await p.locator('.com-users-registration__register').click();
      await wait(p, 4000);
      await signIn(p, a);
      await p.goto(B + P.enter, { waitUntil: 'domcontentloaded' });
      await wait(p, 3000);
      const me = (await api(p, 'me')).j;
      assert.equal(me?.role, 'competitor', 'Could not sign in as ' + a.u);
      await p.context().close();
      ok(`registered ${a.u}, an ordinary account`);
    }
    console.log(`Next: give ${acc.office.u} race office access in Joomla, then run.`);
    await br.close();
    return;
  }

  const acc = JSON.parse(fs.readFileSync(FILE, 'utf8')),
    tag = acc.tag,
    RID = 'zztest-' + tag,
    BOAT = 'Zztest Boat ' + tag,
    SAIL = 'ZZ ' + (parseInt(tag, 16) % 9000),
    EPIRB = '2DCC7A9F4EFFBFF',
    PLB = '2DCC7A9F4EFFBAA',
    MOB = '972123456';
  const a = await open(desk, P.races);
  await signIn(a, acc.office);
  await a.goto(B + P.office, { waitUntil: 'domcontentloaded' });
  await wait(a, 4000);
  assert.equal((await api(a, 'me')).j?.role, 'admin', `${acc.office.u} has no race office access yet.`);
  const docs = async () => (await api(a, 'sync&since=0')).j.docs,
    mineOf = d =>
      (d[0] === 'races' && d[1] === RID) ||
      (d[0] === 'entries' && d[2]?.raceId === RID) ||
      (d[0] === 'boats' && d[2]?.name === BOAT) ||
      (d[0] === 'skippers' && d[2]?.name === acc.skipper.name) ||
      (d[0] === 'public' && [`e_${RID}`, `r_${RID}`].includes(d[1]));
  const clean = async () => {
    let n = 0;
    const all = await docs(),
      race = all.find(d => d[0] === 'races' && d[1] === RID)?.[2];
    const boatIds = all.filter(d => d[0] === 'boats' && d[2]?.name === BOAT).map(d => d[1]);
    for (const d of all.filter(
      d => d[0] === 'accounts' && d[2] && boatIds.some(b => d[1].endsWith('__' + b)) && !(d[2].payments || []).length,
    )) {
      await api(a, 'write', { path: 'accounts/' + d[1], delete: true });
      n++;
    }
    for (const k of ['siFile', 'raFile']) if (race?.[k]) await api(a, 'paperdrop', { id: race[k] });
    for (const col of ['entries', 'public', 'races', 'boats', 'skippers'])
      for (const d of all.filter(d => d[0] === col && d[2] && mineOf(d))) {
        assert.equal((await api(a, 'write', { path: `${d[0]}/${d[1]}`, delete: true })).s, 200);
        n++;
        await wait(a, 600);
      }
    await a.goto(B + P.office, { waitUntil: 'domcontentloaded' });
    await wait(a, 5000);
    await poke(a); // the open race office page publishes the schedule again
    const left = (await docs()).filter(d => d[2] && mineOf(d));
    assert.equal(left.length, 0, 'Still there: ' + left.map(d => d[0] + '/' + d[1]).join(', '));
    return n;
  };
  if (phase === 'clean') {
    ok(
      `removed ${await clean()} test records. A submission from the test skipper can come back until that account is deleted.`,
    );
    await br.close();
    return;
  }

  let failed = null;
  try {
    assert(/To do|Overview/.test(await main(a)));
    const before = (await docs()).filter(d => d[2]).length;
    const s27 = (await docs())
      .filter(d => d[0] === 'seasons' && d[2]?.status === 'open')
      .map(d => d[2] && { id: d[1], ...d[2] })
      .sort((x, y) => y.year - x.year)[0];
    assert(s27, 'No season is open for entry, so a skipper cannot enter the test race.');
    assert.equal(
      (
        await api(a, 'write', {
          path: 'races/' + RID,
          data: {
            seasonId: s27.id,
            code: '99Z9',
            name: 'Signed-in test, please ignore',
            series: 'CI',
            date: day(20),
            time: '08:00',
            entryBy: day(13) + 'T08:00',
            ratingBy: day(13) + 'T08:00',
            declBy: '',
            status: 'scheduled',
            published: true,
          },
        })
      ).s,
      200,
    );
    await poke(a);
    await a.reload({ waitUntil: 'domcontentloaded' });
    await wait(a, 4000);
    ok(`race office signed in, test race added to ${s27.name}`);

    const s = await open(phone, P.races);
    await signIn(s, acc.skipper);
    await s.goto(B + P.enter, { waitUntil: 'domcontentloaded' });
    await wait(s, 3500);
    assert.equal((await api(s, 'me')).j.role, 'competitor');
    for (const x of ['write', 'paper'])
      assert.equal((await api(s, x, { path: 'races/x', data: {}, n: 0 })).s === 200, false);
    for (const x of ['guide', 'safety&race=' + RID, 'crewof&owner=x&bid=y']) assert.equal((await api(s, x)).s, 404);
    assert.equal(await s.evaluate(async u => (await fetch(u)).status, API + 'fleetsheet&race=' + RID), 404);
    if (await s.locator('text=Add your details').count()) await s.tap('text=Add your details');
    else await s.locator('#racedesk article', { hasText: 'Your details' }).getByRole('button').first().tap();
    await wait(s, 600);
    for (const [k, v] of Object.entries({
      name: acc.skipper.name,
      email: acc.skipper.email,
      mobile: '+353 555 0101',
      shoreName: 'Zztest Shore',
      shorePhone: '+353 555 0102',
    }))
      await s.fill('#d-' + k, v);
    await s.selectOption('#d-age', 'over');
    await save(s);
    if (await s.locator('text=Add your boat').count()) await s.tap('text=Add your boat');
    else await s.tap('text=Edit boat');
    await wait(s, 600);
    for (const [k, v] of Object.entries({ name: BOAT, sail: SAIL, design: 'Test 30', tcc: '1.000', epirb: 'nonsense' }))
      await s.fill('#d-' + k, v);
    await s.tap('#dlg-save');
    await wait(s, 800);
    assert(/EPIRB/.test(await s.innerText('#dlg-err')));
    await s.fill('#d-epirb', EPIRB);
    await s.setInputFiles('#d-photofile', { name: 'boat.png', mimeType: 'image/png', buffer: PNG });
    await s.waitForFunction(
      () => /^[0-9a-f]{32}$/.test(document.querySelector('#racedesk').shadowRoot.querySelector('#d-photo').value),
      null,
      { timeout: 30000 },
    );
    const photo = await s.inputValue('#d-photo');
    await save(s, 3000);
    await s.tap('text=Choose races');
    await s.check('#d-races-' + RID);
    await s.tap('#dlg-save');
    await wait(s, 4000);
    if (await s.locator('#dlg[open] [data-act=close]').count())
      await s.locator('#dlg[open] [data-act=close]').first().tap();
    await wait(s, 800);
    assert(/Signed-in test/.test(await main(s)));
    await shot(s, 'skipper');
    ok('skipper signed in on a phone: details, boat with EPIRB and photo, entry sent');

    await poke(a);
    await go(a, '#admin-inbox');
    await wait(a, 2500);
    for (let i = 0; i < 6; i++) {
      const row = a.locator('#racedesk .inbox li', { hasText: BOAT }).first();
      if (!(await row.count())) break;
      await row.locator('[data-act=accept]').click();
      await wait(a, 3000);
    }
    assert.equal(await a.locator('#racedesk .inbox li', { hasText: BOAT }).count(), 0);
    const entry = (await docs()).find(d => d[0] === 'entries' && d[2]?.raceId === RID)?.[2];
    assert.equal(entry?.status, 'accepted');
    ok('race office accepted the boat and the entry, and nothing else');

    await poke(s);
    await s.locator('[data-dialog=crew]').first().tap();
    await s.fill('#d-cname', 'Zztest Crew');
    await s.tap('[data-act=crewinvite]');
    await wait(s, 2500);
    const inv = await s.inputValue('#d-invlink');
    assert(inv.startsWith(B + '/'), 'The invitation link points somewhere else: ' + inv.slice(0, 60));
    await s.tap('#dlg [data-act=close]');
    const c = await open(phone, P.races);
    await signIn(c, acc.crew);
    await c.goto(inv, { waitUntil: 'domcontentloaded' });
    await wait(c, 3500);
    await c.tap('[data-act=crewjoin]');
    await wait(c, 3000);
    if (!(await c.locator('#dlg[open] #d-mobile').count())) {
      await go(c, '#enter');
      await c.locator('#racedesk article', { hasText: 'Your details' }).getByRole('button').first().tap();
      await wait(c, 600);
    }
    for (const [k, v] of Object.entries({
      name: acc.crew.name,
      email: acc.crew.email,
      mobile: '+353 555 0199',
      shoreName: 'Zztest Shore',
      shorePhone: '+353 555 0103',
      plb: PLB,
      aisMob: '123',
    }))
      await c.fill('#d-' + k, v);
    await c.selectOption('#d-age', 'over');
    await c.tap('#dlg-save');
    await wait(c, 800);
    assert(/972/.test(await c.innerText('#dlg-err')));
    await c.fill('#d-aisMob', MOB);
    await save(c);
    assert.equal((await api(c, 'me')).j.role, 'competitor');
    assert.equal((await api(c, 'safety&race=' + RID)).s, 404);
    ok('crew member joined by invitation link and gave their own details and devices');

    await poke(s);
    const mates = (await api(s, 'crew')).j.boats;
    const mate = Object.values(mates)[0].find(x => x.joined);
    assert.deepEqual([mate.plb, mate.mob], [PLB, MOB]);
    assert(!JSON.stringify(mates).includes('0199'));
    await s.locator('[data-dialog=crewlist]').first().tap();
    await wait(s, 800);
    for (const b of await s.locator('#dlg input[name=who]').all()) await b.check();
    await s.check('#dlg input[name=agree]');
    await save(s, 3000);
    await s.locator('[data-dialog=daystart]').first().tap();
    await s.check('#d-v-yes');
    await save(s);
    ok(
      'skipper sees the crew member and their devices but not their phone, confirmed the crew list and said the boat will start',
    );

    await poke(a);
    await go(a, '#admin-season');
    await a.locator('#racedesk #main td button', { hasText: '99Z9' }).click();
    await wait(a, 800);
    await a.setInputFiles('.paper input[data-kind=si]', {
      name: 'Test SI.pdf',
      mimeType: 'application/pdf',
      buffer: PDF,
    });
    await a.waitForFunction(
      () => /^[0-9a-f]{32}$/.test(document.querySelector('#racedesk').shadowRoot.querySelector('#d-siFile').value),
      null,
      { timeout: 30000 },
    );
    const si = await a.inputValue('#d-siFile');
    await a.fill('#d-raUrl', 'https://example.org/risk');
    await save(a, 3500);
    await go(a, '#admin-safety-' + RID);
    await wait(a, 3500);
    const sheet = await main(a);
    for (const x of [BOAT, EPIRB, PLB, MOB, acc.crew.name, acc.skipper.name])
      assert(sheet.includes(x), 'The safety list lacks ' + x);
    await shot(a, 'safety');
    const fs1 = await a.evaluate(
      async u => {
        const r = await fetch(u),
          b = new Uint8Array(await r.arrayBuffer());
        return [r.status, r.headers.get('content-type'), b.length, String.fromCharCode(b[0], b[1])];
      },
      API + 'fleetsheet&race=' + RID,
    );
    assert(fs1[0] === 200 && /spreadsheetml/.test(fs1[1]) && fs1[2] > 20000 && fs1[3] === 'PK', fs1.join());
    assert((await api(a, 'guide')).j.text.length > 2000);
    await go(a, '#admin-day');
    await wait(a, 1500);
    await go(a, '#admin-crew');
    await wait(a, 1500);
    ok('race office: race documents, safety list, fleet sheet and guide');

    const v = await open(desk, P.races + '#race-' + RID);
    await wait(v, 2500);
    const page = await main(v);
    assert(page.includes(BOAT) && /Race documents/.test(page));
    assert(await v.locator(`#racedesk .papers a[href$="${si}"]`).count());
    await shot(v, 'race');
    assert.equal(
      await v.evaluate(
        async u => {
          const r = await fetch(u);
          return r.status + ' ' + r.headers.get('content-type');
        },
        API + 'paper&id=' + si,
      ),
      '200 application/pdf',
    );
    assert.equal(
      await v.evaluate(
        async u => {
          const r = await fetch(u);
          return r.status + ' ' + r.headers.get('content-type');
        },
        API + 'photo&id=' + photo,
      ),
      '200 image/jpeg',
    );
    const pub = JSON.stringify((await api(v, 'sync&since=0')).j);
    for (const x of [EPIRB, PLB, MOB, acc.crew.name, acc.crew.email, acc.skipper.email, '555 01', 'Zztest Shore'])
      assert(!pub.includes(x), 'A visitor can read ' + x);
    for (const x of ['safety&race=' + RID, 'guide', 'crew', 'me'])
      assert.notEqual((await api(v, x)).s === 200 && x !== 'me', true);
    ok('visitor: race page shows the entry and documents; no contact details, crew names or device numbers');
    console.log(`records before ${before}`);
  } catch (e) {
    failed = e;
    console.error('FAILED', String(e.stack || e).slice(0, 1200));
    for (const p of br.contexts().flatMap(c => c.pages()))
      await shot(p, 'failed-' + br.contexts().indexOf(p.context()));
  }
  try {
    ok(`removed ${await clean()} test records`);
  } catch (e) {
    console.error('CLEAN-UP FAILED', String(e.message).slice(0, 500));
    failed = failed || e;
  }
  console.log('page errors', JSON.stringify(errs.slice(0, 5)));
  await br.close();
  process.exit(failed ? 1 : 0);
})().catch(e => {
  console.error(String(e.stack || e).slice(0, 1500));
  process.exit(1);
});
