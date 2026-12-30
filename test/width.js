/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Nothing on any page or in any dialog may be wider than its box, at phone, tablet and desktop widths, inside a website's template.
// Run it after t7.js, which makes the menu items:  node test/width.js [folder for pictures] [widths] [pages, or "dialogs"]
const { chromium } = require('/opt/node-tools/node_modules/playwright-core'),
  { spawn } = require('child_process'),
  fs = require('fs'),
  assert = require('assert'),
  Lists = require('./lists.js');
const [, , OUT = '/tmp/width', WIDTHS = '320,360,820,1300', only = ''] = process.argv,
  BASE = 'http://localhost:8097',
  PASSWORD = 'a good password 1A!',
  wide = [];
fs.mkdirSync(OUT, { recursive: true });
Lists.start({ irc: Lists.SEABHAC });
fs.writeFileSync(
  '/tmp/jrouter.php',
  `<?php $p=(string)parse_url($_SERVER['REQUEST_URI'],PHP_URL_PATH);$r=$_SERVER['DOCUMENT_ROOT'];if($p!=='/'&&is_file($r.$p))return false;$i=(strncmp($p,'/administrator',14)===0?'/administrator':'').'/index.php';$_SERVER['SCRIPT_NAME']=$_SERVER['PHP_SELF']=$i;$_SERVER['SCRIPT_FILENAME']=$r.$i;chdir(dirname($r.$i));require $r.$i;`,
);

// PHP's own small web server, serving the build in dist/racedesk.
const srv = spawn('php', ['-S', 'localhost:8097', '-t', '/tmp/jsite', '/tmp/jrouter.php'], {
  env: { ...process.env, PHP_CLI_SERVER_WORKERS: 6 },
  detached: true,
  stdio: 'ignore',
});

// Everything below is one story, told in order: each step works on what the steps before it left. An assert stops the
// test when something is not as it should be, and each ok(...) says what the lines above it have shown.
(async () => {
  await new Promise(resolve => setTimeout(resolve, 700));
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  let errs = [];
  const login = async username => {
    const context = await browser.newContext({ viewport: { width: 1300, height: 900 } }),
      page = await context.newPage();
    page.on('pageerror', error => errs.push(error.stack));
    await page.goto(BASE + '/rd-enter');
    await page.waitForTimeout(900);
    await page.click('#acct a');
    await page.fill('#username', username);
    await page.fill('#password', PASSWORD);
    await page.click('.com-users-login__form button[type=submit]');
    await page.waitForTimeout(1500);
    return page;
  };
  const office = await login('office');
  // a whole season to look at
  await office.evaluate(async () => {
    const url = action => '/index.php?option=com_racedesk&format=json&task=api.call&a=' + action,
      docs = (await (await fetch(url('sync&since=0'))).json()).docs,
      races = docs.filter(x => x[0] === 'races' && x[2]?.seasonId === '2026');
    if (docs.some(x => x[1] === 'z1')) return;
    const many = races.map(([, , race], i) => ({
      path: 'races/z' + (i + 1),
      data: {
        ...race,
        id: undefined,
        seasonId: '2027',
        date: (date => date.toISOString().slice(0, 10))(new Date(Date.parse(race.date) + 364 * 864e5)),
        status: 'scheduled',
        published: true,
        entryBy: race.date.replace('2026', '2027') + 'T08:00',
        ratingBy: race.date.replace('2026', '2027') + 'T08:00',
        declBy: '',
      },
    }));
    await fetch(url('write'), {
      method: 'POST',
      headers: { 'X-Race-Desk': '1', 'content-type': 'application/json' },
      body: JSON.stringify({ many }),
    });
  });
  await office.goto(BASE + '/rd-office');
  await office.waitForTimeout(2500);
  const crewPage = await login('sam');
  await crewPage.evaluate(async () => {
    const url = x => '/index.php?option=com_racedesk&format=json&task=api.call&a=' + x,
      me = (await (await fetch(url('me'))).json()).id,
      entry = race => ({ raceId: race, bid: 'b1', skipper: 'Sam Test', certs: [], withdrawn: false });
    await fetch(url('write'), {
      method: 'POST',
      headers: { 'X-Race-Desk': '1', 'content-type': 'application/json' },
      body: JSON.stringify({
        path: 'portal/' + me,
        data: {
          profile: {
            name: 'Sam Test',
            email: 'sam@example.com',
            mobile: '+353 555 0101',
            shoreName: 'Pat Test',
            shorePhone: '+353 555 0102',
            age: 'over',
            dob: '',
          },
          boats: { b1: { name: 'Séabhac', sail: 'IRL 9999', design: 'J/109', cls: 'IRC', tcc: 1.012, tcc2: 0.998 } },
          entries: { big1__b1: entry('big1'), z3__b1: entry('z3') },
        },
      }),
    });
    location.reload();
  });
  await crewPage.waitForTimeout(2000);
  const pages = [
    [crewPage, 'schedule'],
    [crewPage, 'entries'],
    [crewPage, 'results'],
    [crewPage, 'enter'],
    [crewPage, 'register'],
    [crewPage, 'finder'],
    [crewPage, 'guide-skipper'],
    [crewPage, 'guide-crew'],
    [crewPage, 'race-big1'],
    ...[
      '',
      '-inbox',
      '-season',
      '-entries',
      '-crew',
      '-day',
      '-fees',
      '-boats',
      '-skippers',
      '-details',
      '-clubs',
      '-results',
      '-share',
    ].map(x => [office, 'admin' + x]),
  ];
  const look = async (page, name, dlg) => {
    for (const width of WIDTHS.split(',').map(Number)) {
      await page.setViewportSize({ width: width, height: 900 });
      await page.waitForTimeout(220);
      const result = await page.evaluate(dlg => {
        const root = document.querySelector('#racedesk').shadowRoot,
          bad = [];
        for (const element of root.querySelectorAll(dlg ? '#dlg, #dlg *' : '*')) {
          if (
            (!dlg && element.closest('dialog')) ||
            !element.clientWidth ||
            element.id === 'swfile' ||
            ['SELECT', 'INPUT'].includes(element.tagName)
          )
            continue;
          if (element.scrollWidth > element.clientWidth + 2 && getComputedStyle(element).overflowX !== 'visible')
            bad.push(
              `${element.tagName}#${element.id}.${element.className} ${element.scrollWidth}>${element.clientWidth}`,
            );
        }
        if (document.documentElement.scrollWidth > innerWidth) bad.push('PAGE ' + document.documentElement.scrollWidth);
        return bad.join('; ');
      }, dlg);
      if (result) {
        wide.push(`${name} ${width}: ${result}`);
      }
      await (dlg ? page : page.locator('#racedesk')).screenshot({ path: `${OUT}/${name}-${width}.png` });
    }
  };
  await Promise.all(
    [crewPage, office].map(async who => {
      for (const [page, hash] of pages)
        if (page === who && (!only || only.split(',').includes(hash))) {
          await page.evaluate(hash => {
            location.hash = hash;
          }, hash);
          await look(page, hash);
        }
    }),
  );
  // the race office menu on a phone, and the longer dialogs
  if (!only || only === 'dialogs') {
    await office.setViewportSize({ width: 360, height: 900 });
    await office.evaluate(() => {
      location.hash = 'admin-fees';
    });
    await office.waitForTimeout(400);
    await office.click('#deskmenu');
    const items = await office
      .locator('#desk a')
      .evaluateAll(list => list.filter(item => item.offsetWidth).map(item => item.innerText.trim()));
    assert(items.length >= 12, items.join());
    await office.screenshot({ path: OUT + '/menu-360.png' });
    await office.click('#desk >> text=Clubs');
    await office.waitForTimeout(300);
    assert(/Clubs/.test(await office.innerText('#main h1')));
    assert(!(await office.locator('#desk a').first().isVisible()));
    for (const [page, hash, sel, name] of [
      [office, 'admin-entries', '#main td button', 'd-entry'],
      [office, 'admin-season', '#main td button', 'd-race'],
      [office, 'admin-season', 'text=Edit season', 'd-season'],
      [office, 'admin-boats', '#main td button', 'd-boat'],
      [office, 'admin-skippers', '#main td button', 'd-skipper'],
      [crewPage, 'enter', 'text=Choose races', 'd-choose'],
      [crewPage, 'enter', 'text=Edit boat', 'd-myboat'],
      [crewPage, 'enter', 'text=Sign start declaration', 'd-sign'],
    ]) {
      await page.setViewportSize({ width: 1300, height: 900 });
      await page.evaluate(hash => {
        location.hash = hash;
      }, hash);
      await page.waitForTimeout(400);
      if (hash === 'admin-entries') await page.selectOption('#erace', '');
      await page.waitForTimeout(200);
      const opener = page.locator(`#racedesk >> ${sel}`).first();
      if (!(await opener.isVisible())) {
        console.log(`${name} not checked: there is nothing on ${hash} to open it from`);
        continue;
      }
      await opener.click();
      await page.waitForTimeout(250);
      await look(page, name, true);
      await page.click('#dlg [data-act=close]');
    }
  }
  console.log(wide.length ? wide.join('\n') : 'nothing scrolls sideways', '\npage errors', errs);
  await browser.close();
  process.exitCode = wide.length || errs.length ? 1 : 0;
})()
  .catch(error => {
    console.log(error);
    process.exitCode = 1;
  })
  .finally(() => {
    process.kill(-srv.pid);
    process.exit();
  });
