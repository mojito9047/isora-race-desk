/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Signed-in checks on an installed test website: a race office user, an owner and a crew member work through an
// invented race in a real browser, then everything the test made is removed.  Never run it against a live site.
//
//   SITE=https://test.example.org ACCOUNTS=/safe/place/accounts.json node test/site.js register|run|clean
//
// register  creates three ordinary accounts through the site's own registration page, with random passwords kept only
//           in the ACCOUNTS file. Someone then gives the first one race office access in Joomla.
// run       the checks. clean  removes the race, boat, owner's record and entries made by run (also done after a failure).
// Afterwards delete the three accounts in Joomla. Menu addresses: OFFICE, ENTER and RACES (defaults suit the ISORA test site).
const { chromium, devices } = require(process.env.PLAYWRIGHT || '/opt/node-tools/node_modules/playwright-core'),
  fs = require('fs'),
  crypto = require('crypto'),
  assert = require('assert');
const BASE = (process.env.SITE || '').replace(/\/$/, ''),
  FILE = process.env.ACCOUNTS,
  phase = process.argv[2];
const PATHS = {
  office: process.env.OFFICE || '/index.php/race-desk-office',
  enter: process.env.ENTER || '/index.php/race-desk-my-entries',
  races: process.env.RACES || '/index.php/race-desk',
};
if (!/^https?:\/\//.test(BASE) || !FILE || !['register', 'run', 'clean'].includes(phase)) {
  console.error('Usage: SITE=... ACCOUNTS=... node test/site.js register|run|clean');
  process.exit(2);
}
if (/(^|\.)isora\.org$/i.test(new URL(BASE).hostname)) {
  console.error('That is the live website. This test is for a test copy only.');
  process.exit(2);
}
const ok = message => console.log('ok', message),
  day = days => new Date(Date.now() + days * 864e5).toISOString().slice(0, 10),
  rnd = size => crypto.randomBytes(size).toString('hex');
const wait = (page, ms = 1500) => page.waitForTimeout(ms),
  API = '/index.php?option=com_racedesk&format=json&task=api.call&a=';
const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
);
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAHgAAABQCAIAAABd+SbeAAAAzElEQVR4nO3QQRHAIADAMEDNNKEE+VOx8liioNf57DP43rod8BdGR4yOGB0xOmJ0xOiI0RGjI0ZHjI4YHTE6YnTE6IjREaMjRkeMjhgdMTpidMToiNERoyNGR4yOGB0xOmJ0xOiI0RGjI0ZHjI4YHTE6YnTE6IjREaMjRkeMjhgdMTpidMToiNERoyNGR4yOGB0xOmJ0xOiI0RGjI0ZHjI4YHTE6YnTE6IjREaMjRkeMjhgdMTpidMToiNERoyNGR4yOGB0xOmJ0xOjIC+MrAZosK8a/AAAAAElFTkSuQmCC',
  'base64',
); // a plain 120 x 80 picture

// Everything below is one story, told in order: each step works on what the steps before it left. An assert stops the
// test when something is not as it should be, and each ok(...) says what the lines above it have shown.
(async () => {
  const browser = await chromium.launch({
      executablePath: process.env.CHROME || '/usr/bin/google-chrome',
      args: ['--no-sandbox'],
    }),
    errs = [];
  // Opens a page of the site. Only errors from the race desk's own scripts count, not those of the site's template.
  const open = async (opt, path) => {
    const context = await browser.newContext(opt),
      page = await context.newPage();
    page.on(
      'pageerror',
      error => /racedesk/i.test(String(error.stack)) && errs.push(String(error.stack).slice(0, 300)),
    );
    await page.goto(BASE + path, {
      waitUntil: 'domcontentloaded',
    });
    await wait(page, 2500);
    return page;
  };
  const phone = { ...devices['Galaxy S9+'], viewport: { width: 360, height: 740 }, deviceScaleFactor: 1 },
    desk = { viewport: { width: 1300, height: 900 } };
  // A request made from inside a page, so with that person's sign-in. A server that refuses because of too many
  // requests is asked again after 11 seconds.
  const api = (page, action, body) =>
    page.evaluate(
      async ([url, body]) => {
        for (let i = 0; ; i++) {
          const response = await fetch(
            url,
            body
              ? {
                  method: 'POST',
                  headers: { 'X-Race-Desk': '1', 'content-type': 'application/json' },
                  body: JSON.stringify(body),
                }
              : {},
          );
          if (response.status === 403 && i < 3 && !(response.headers.get('content-type') || '').includes('json')) {
            await new Promise(resolve => setTimeout(resolve, 11000));
            continue;
          }
          let json = null;
          try {
            json = await response.json();
          } catch (error) {}
          return { s: response.status, j: json };
        }
      },
      [API + action, body],
    );
  // main: the text of the page now. poke: makes it ask for news at once. goTo: opens another page of the race desk.
  const main = page => page.locator('#racedesk #main').innerText(),
    poke = async page => {
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await wait(page, 2000);
    },
    goTo = async (page, hash) => {
      await page.evaluate(hash => {
        location.hash = hash;
      }, hash);
      await wait(page, 1200);
    };
  // Signs in on Joomla's own page.
  const signIn = async (page, who) => {
    await page.goto(BASE + '/index.php?option=com_users&view=login', { waitUntil: 'domcontentloaded' });
    await wait(page, 1500);
    await page.fill('#username', who.u);
    await page.fill('#password', who.p);
    await page
      .locator('.com-users-login__form button[type=submit], .com-users-login button.btn-primary')
      .first()
      .click();
    await wait(page, 3500);
  };
  // Presses a dialog's main button and checks that it did not answer with an error.
  const save = async (page, ms = 2500) => {
    await page.click('#dlg-save');
    await wait(page, ms);
    const text = await page
      .locator('#dlg[open] #dlg-err')
      .innerText()
      .catch(() => '');
    assert(!text, 'The form answered: ' + text);
  };
  // A picture of the page, if SHOTS names a folder for them.
  const shot = (page, name) =>
    process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });

  // Makes the three accounts, and keeps their passwords in a file only this user can read.
  if (phase === 'register') {
    assert(
      !fs.existsSync(FILE),
      'The accounts file exists already. Delete those accounts in Joomla and the file before registering again.',
    );
    const tag = rnd(3),
      acc = {};
    for (const key of ['office', 'skipper', 'crew'])
      acc[key] = {
        u: `rdtest-${key}-${tag}`,
        p: crypto.randomBytes(18).toString('base64url') + 'aA1!',
        name: `Zztest ${key[0].toUpperCase() + key.slice(1)} ${tag}`,
        email: `rdtest-${key}-${tag}@example.com`,
      };
    fs.writeFileSync(FILE, JSON.stringify({ tag, ...acc }), { mode: 0o600 });
    for (const key of ['office', 'skipper', 'crew']) {
      const account = acc[key],
        page = await open(desk, '/index.php?option=com_users&view=registration');
      for (const [field, value] of Object.entries({
        name: account.name,
        username: account.u,
        password1: account.p,
        password2: account.p,
        email1: account.email,
      }))
        await page.fill('#jform_' + field, value);
      const extra = await page
        .locator(
          '.com-users-registration form [required]:not(#jform_name):not(#jform_username):not(#jform_password1):not(#jform_password2):not(#jform_email1)',
        )
        .count();
      assert.equal(
        extra,
        0,
        'The registration form asks for something more than a name, username, password and email. Not filling that in unasked.',
      );
      await page.locator('.com-users-registration__register').click();
      await wait(page, 4000);
      await signIn(page, account);
      await page.goto(BASE + PATHS.enter, { waitUntil: 'domcontentloaded' });
      await wait(page, 3000);
      const me = (await api(page, 'me')).j;
      assert.equal(me?.role, 'competitor', 'Could not sign in as ' + account.u);
      await page.context().close();
      ok(`registered ${account.u}, an ordinary account`);
    }
    console.log(`Next: give ${acc.office.u} race office access in Joomla, then run.`);
    await browser.close();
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
  const office = await open(desk, PATHS.races);
  await signIn(office, acc.office);
  await office.goto(BASE + PATHS.office, { waitUntil: 'domcontentloaded' });
  await wait(office, 4000);
  assert.equal((await api(office, 'me')).j?.role, 'admin', `${acc.office.u} has no race office access yet.`);
  const docs = async () => (await api(office, 'sync&since=0')).j.docs,
    mineOf = doc =>
      (doc[0] === 'races' && doc[1] === RID) ||
      (doc[0] === 'entries' && doc[2]?.raceId === RID) ||
      (doc[0] === 'boats' && doc[2]?.name === BOAT) ||
      (doc[0] === 'skippers' && doc[2]?.name === acc.skipper.name) ||
      (doc[0] === 'public' && [`e_${RID}`, `r_${RID}`].includes(doc[1]));
  const clean = async () => {
    let removed = 0;
    const all = await docs(),
      race = all.find(doc => doc[0] === 'races' && doc[1] === RID)?.[2];
    const boatIds = all.filter(doc => doc[0] === 'boats' && doc[2]?.name === BOAT).map(doc => doc[1]);
    for (const doc of all.filter(
      doc =>
        doc[0] === 'accounts' &&
        doc[2] &&
        boatIds.some(boat => doc[1].endsWith('__' + boat)) &&
        !(doc[2].payments || []).length,
    )) {
      await api(office, 'write', { path: 'accounts/' + doc[1], delete: true });
      removed++;
    }
    for (const key of ['siFile', 'raFile']) if (race?.[key]) await api(office, 'paperdrop', { id: race[key] });
    await api(office, 'results', { do: 'takedown', items: [{ collection: 'results', id: RID }] });
    for (const col of ['entries', 'races', 'boats', 'skippers'])
      for (const doc of all.filter(doc => doc[0] === col && doc[2] && mineOf(doc))) {
        assert.equal((await api(office, 'write', { path: `${doc[0]}/${doc[1]}`, delete: true })).s, 200);
        removed++;
        await wait(office, 600);
      }
    await office.goto(BASE + PATHS.office, { waitUntil: 'domcontentloaded' });
    await wait(office, 5000);
    await poke(office); // the open race office page publishes the schedule again
    const left = (await docs()).filter(doc => doc[2] && mineOf(doc));
    assert.equal(left.length, 0, 'Still there: ' + left.map(doc => doc[0] + '/' + doc[1]).join(', '));
    return removed;
  };
  if (phase === 'clean') {
    ok(
      `removed ${await clean()} test records. A submission from the test skipper can come back until that account is deleted.`,
    );
    await browser.close();
    return;
  }

  let failed = null;
  try {
    assert(/To do|Overview/.test(await main(office)));
    const before = (await docs()).filter(doc => doc[2]).length;
    const s27 = (await docs())
      .filter(doc => doc[0] === 'seasons' && doc[2]?.status === 'open')
      .map(doc => doc[2] && { id: doc[1], ...doc[2] })
      .sort((x, y) => y.year - x.year)[0];
    assert(s27, 'No season is open for entry, so a skipper cannot enter the test race.');
    assert.equal(
      (
        await api(office, 'write', {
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
    await poke(office);
    await office.reload({ waitUntil: 'domcontentloaded' });
    await wait(office, 4000);
    ok(`race office signed in, test race added to ${s27.name}`);

    const owner = await open(phone, PATHS.races);
    await signIn(owner, acc.skipper);
    await owner.goto(BASE + PATHS.enter, { waitUntil: 'domcontentloaded' });
    await wait(owner, 3500);
    assert.equal((await api(owner, 'me')).j.role, 'competitor');
    for (const x of ['write', 'paper'])
      assert.equal((await api(owner, x, { path: 'races/x', data: {}, n: 0 })).s === 200, false);
    for (const x of ['guide', 'safety&race=' + RID, 'crewof&owner=x&bid=y']) assert.equal((await api(owner, x)).s, 404);
    assert.equal(await owner.evaluate(async url => (await fetch(url)).status, API + 'fleetsheet&race=' + RID), 404);
    if (await owner.locator('text=Add your details').count()) await owner.tap('text=Add your details');
    else await owner.locator('#racedesk article', { hasText: 'Your details' }).getByRole('button').first().tap();
    await wait(owner, 600);
    for (const [key, value] of Object.entries({
      name: acc.skipper.name,
      email: acc.skipper.email,
      mobile: '+353 555 0101',
      shoreName: 'Zztest Shore',
      shorePhone: '+353 555 0102',
    }))
      await owner.fill('#d-' + key, value);
    await owner.selectOption('#d-age', 'over');
    await save(owner);
    if (await owner.locator('text=Add your boat').count()) await owner.tap('text=Add your boat');
    else await owner.tap('text=Edit boat');
    await wait(owner, 600);
    for (const [key, value] of Object.entries({
      name: BOAT,
      sail: SAIL,
      design: 'Test 30',
      tcc: '1.000',
      epirb: 'nonsense',
    }))
      await owner.fill('#d-' + key, value);
    await owner.tap('#dlg-save');
    await wait(owner, 800);
    assert(/EPIRB/.test(await owner.innerText('#dlg-err')));
    await owner.fill('#d-epirb', EPIRB);
    await owner.setInputFiles('#d-photofile', { name: 'boat.png', mimeType: 'image/png', buffer: PNG });
    await owner.waitForFunction(
      () => /^[0-9a-f]{32}$/.test(document.querySelector('#racedesk').shadowRoot.querySelector('#d-photo').value),
      null,
      { timeout: 30000 },
    );
    const photo = await owner.inputValue('#d-photo');
    await save(owner, 3000);
    await owner.tap('text=Choose races');
    await owner.check('#d-races-' + RID);
    await owner.tap('#dlg-save');
    await wait(owner, 4000);
    if (await owner.locator('#dlg[open] [data-act=close]').count())
      await owner.locator('#dlg[open] [data-act=close]').first().tap();
    await wait(owner, 800);
    assert(/Signed-in test/.test(await main(owner)));
    await shot(owner, 'skipper');
    ok('skipper signed in on a phone: details, boat with EPIRB and photo, entry sent');

    await poke(office);
    await goTo(office, '#admin-inbox');
    await wait(office, 2500);
    for (let i = 0; i < 6; i++) {
      const row = office.locator('#racedesk .inbox li', { hasText: BOAT }).first();
      if (!(await row.count())) break;
      await row.locator('[data-act=accept]').click();
      await wait(office, 3000);
    }
    assert.equal(await office.locator('#racedesk .inbox li', { hasText: BOAT }).count(), 0);
    const entry = (await docs()).find(doc => doc[0] === 'entries' && doc[2]?.raceId === RID)?.[2];
    assert.equal(entry?.status, 'accepted');
    ok('race office accepted the boat and the entry, and nothing else');

    await poke(owner);
    await owner.locator('[data-dialog=crew]').first().tap();
    await owner.fill('#d-cname', 'Zztest Crew');
    await owner.tap('[data-act=crewinvite]');
    await wait(owner, 2500);
    const inv = await owner.inputValue('#d-invlink');
    assert(inv.startsWith(BASE + '/'), 'The invitation link points somewhere else: ' + inv.slice(0, 60));
    await owner.tap('#dlg [data-act=close]');
    const crewPage = await open(phone, PATHS.races);
    await signIn(crewPage, acc.crew);
    await crewPage.goto(inv, { waitUntil: 'domcontentloaded' });
    await wait(crewPage, 3500);
    await crewPage.tap('[data-act=crewjoin]');
    await wait(crewPage, 3000);
    if (!(await crewPage.locator('#dlg[open] #d-mobile').count())) {
      await goTo(crewPage, '#enter');
      await crewPage.locator('#racedesk article', { hasText: 'Your details' }).getByRole('button').first().tap();
      await wait(crewPage, 600);
    }
    for (const [key, value] of Object.entries({
      name: acc.crew.name,
      email: acc.crew.email,
      mobile: '+353 555 0199',
      shoreName: 'Zztest Shore',
      shorePhone: '+353 555 0103',
      plb: PLB,
      aisMob: '123',
    }))
      await crewPage.fill('#d-' + key, value);
    await crewPage.selectOption('#d-age', 'over');
    await crewPage.tap('#dlg-save');
    await wait(crewPage, 800);
    assert(/972/.test(await crewPage.innerText('#dlg-err')));
    await crewPage.fill('#d-aisMob', MOB);
    await save(crewPage);
    assert.equal((await api(crewPage, 'me')).j.role, 'competitor');
    assert.equal((await api(crewPage, 'safety&race=' + RID)).s, 404);
    ok('crew member joined by invitation link and gave their own details and devices');

    await poke(owner);
    const mates = (await api(owner, 'crew')).j.boats;
    const mate = Object.values(mates)[0].find(x => x.joined);
    assert.deepEqual([mate.plb, mate.mob], [PLB, MOB]);
    assert(!JSON.stringify(mates).includes('0199'));
    await owner.locator('[data-dialog=crewlist]').first().tap();
    await wait(owner, 800);
    for (const box of await owner.locator('#dlg input[name=who]').all()) await box.check();
    await owner.check('#dlg input[name=agree]');
    await save(owner, 3000);
    await owner.locator('[data-dialog=daystart]').first().tap();
    await owner.check('#d-v-yes');
    await save(owner);
    ok(
      'skipper sees the crew member and their devices but not their phone, confirmed the crew list and said the boat will start',
    );

    await poke(office);
    await goTo(office, '#admin-season');
    await office.locator('#racedesk #main td button', { hasText: '99Z9' }).click();
    await wait(office, 800);
    await office.setInputFiles('.paper input[data-kind=si]', {
      name: 'Test SI.pdf',
      mimeType: 'application/pdf',
      buffer: PDF,
    });
    await office.waitForFunction(
      () => /^[0-9a-f]{32}$/.test(document.querySelector('#racedesk').shadowRoot.querySelector('#d-siFile').value),
      null,
      { timeout: 30000 },
    );
    const siFile = await office.inputValue('#d-siFile');
    await office.fill('#d-raUrl', 'https://example.org/risk');
    await save(office, 3500);
    await goTo(office, '#admin-safety-' + RID);
    await wait(office, 3500);
    const sheet = await main(office);
    for (const x of [BOAT, EPIRB, PLB, MOB, acc.crew.name, acc.skipper.name])
      assert(sheet.includes(x), 'The safety list lacks ' + x);
    await shot(office, 'safety');
    const fs1 = await office.evaluate(
      async url => {
        const response = await fetch(url),
          bytes = new Uint8Array(await response.arrayBuffer());
        return [
          response.status,
          response.headers.get('content-type'),
          bytes.length,
          String.fromCharCode(bytes[0], bytes[1]),
        ];
      },
      API + 'fleetsheet&race=' + RID,
    );
    assert(fs1[0] === 200 && /spreadsheetml/.test(fs1[1]) && fs1[2] > 20000 && fs1[3] === 'PK', fs1.join());
    assert((await api(office, 'guide')).j.text.length > 2000);
    await goTo(office, '#admin-day');
    await wait(office, 1500);
    await goTo(office, '#admin-crew');
    await wait(office, 1500);
    ok('race office: race documents, safety list, fleet sheet and guide');

    const visitor = await open(desk, PATHS.races + '#race-' + RID);
    await wait(visitor, 2500);
    const page = await main(visitor);
    assert(page.includes(BOAT) && /Race documents/.test(page));
    assert(await visitor.locator(`#racedesk .papers a[href$="${siFile}"]`).count());
    await shot(visitor, 'race');
    assert.equal(
      await visitor.evaluate(
        async url => {
          const response = await fetch(url);
          return response.status + ' ' + response.headers.get('content-type');
        },
        API + 'paper&id=' + siFile,
      ),
      '200 application/pdf',
    );
    assert.equal(
      await visitor.evaluate(
        async url => {
          const response = await fetch(url);
          return response.status + ' ' + response.headers.get('content-type');
        },
        API + 'photo&id=' + photo,
      ),
      '200 image/jpeg',
    );
    const pub = JSON.stringify((await api(visitor, 'sync&since=0')).j);
    for (const x of [EPIRB, PLB, MOB, acc.crew.name, acc.crew.email, acc.skipper.email, '555 01', 'Zztest Shore'])
      assert(!pub.includes(x), 'A visitor can read ' + x);
    for (const x of ['safety&race=' + RID, 'guide', 'crew', 'me'])
      assert.notEqual((await api(visitor, x)).s === 200 && x !== 'me', true);
    ok('visitor: race page shows the entry and documents; no contact details, crew names or device numbers');
    console.log(`records before ${before}`);
  } catch (error) {
    failed = error;
    console.error('FAILED', String(error.stack || error).slice(0, 1200));
    for (const path of browser.contexts().flatMap(context => context.pages()))
      await shot(path, 'failed-' + browser.contexts().indexOf(path.context()));
  }
  try {
    ok(`removed ${await clean()} test records`);
  } catch (error) {
    console.error('CLEAN-UP FAILED', String(error.message).slice(0, 500));
    failed = failed || error;
  }
  console.log('page errors', JSON.stringify(errs.slice(0, 5)));
  await browser.close();
  process.exit(failed ? 1 : 0);
})().catch(error => {
  console.error(String(error.stack || error).slice(0, 1500));
  process.exit(1);
});
