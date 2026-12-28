/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Nothing on any page or in any dialog may be wider than its box, at phone, tablet and desktop widths, inside a website's template.
// Run it after t7.js, which makes the menu items:  node test/width.js [folder for pictures] [widths] [pages, or "dialogs"]
const { chromium } = require('/opt/node-tools/node_modules/playwright-core'),
  { spawn } = require('child_process'),
  fs = require('fs'),
  assert = require('assert'),
  Lists = require('./lists.js');
const [, , OUT = '/tmp/width', WS = '320,360,820,1300', only = ''] = process.argv,
  B = 'http://localhost:8097',
  PW = 'a good password 1A!',
  wide = [];
fs.mkdirSync(OUT, { recursive: true });
Lists.start({ irc: Lists.SEABHAC });
fs.writeFileSync(
  '/tmp/jrouter.php',
  `<?php $p=(string)parse_url($_SERVER['REQUEST_URI'],PHP_URL_PATH);$r=$_SERVER['DOCUMENT_ROOT'];if($p!=='/'&&is_file($r.$p))return false;$i=(strncmp($p,'/administrator',14)===0?'/administrator':'').'/index.php';$_SERVER['SCRIPT_NAME']=$_SERVER['PHP_SELF']=$i;$_SERVER['SCRIPT_FILENAME']=$r.$i;chdir(dirname($r.$i));require $r.$i;`,
);
const srv = spawn('php', ['-S', 'localhost:8097', '-t', '/tmp/jsite', '/tmp/jrouter.php'], {
  env: { ...process.env, PHP_CLI_SERVER_WORKERS: 6 },
  detached: true,
  stdio: 'ignore',
});
(async () => {
  await new Promise(r => setTimeout(r, 700));
  const br = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  let errs = [];
  const login = async u => {
    const c = await br.newContext({ viewport: { width: 1300, height: 900 } }),
      p = await c.newPage();
    p.on('pageerror', e => errs.push(e.stack));
    await p.goto(B + '/rd-enter');
    await p.waitForTimeout(900);
    await p.click('#acct a');
    await p.fill('#username', u);
    await p.fill('#password', PW);
    await p.click('.com-users-login__form button[type=submit]');
    await p.waitForTimeout(1500);
    return p;
  };
  const o = await login('office');
  // a whole season to look at
  await o.evaluate(async () => {
    const u = a => '/index.php?option=com_racedesk&format=json&task=api.call&a=' + a,
      d = (await (await fetch(u('sync&since=0'))).json()).docs,
      rs = d.filter(x => x[0] === 'races' && x[2]?.seasonId === '2026');
    if (d.some(x => x[1] === 'z1')) return;
    const many = rs.map(([, , r], i) => ({
      path: 'races/z' + (i + 1),
      data: {
        ...r,
        id: undefined,
        seasonId: '2027',
        date: (d => d.toISOString().slice(0, 10))(new Date(Date.parse(r.date) + 364 * 864e5)),
        status: 'scheduled',
        published: true,
        entryBy: r.date.replace('2026', '2027') + 'T08:00',
        ratingBy: r.date.replace('2026', '2027') + 'T08:00',
        declBy: '',
      },
    }));
    await fetch(u('write'), {
      method: 'POST',
      headers: { 'X-Race-Desk': '1', 'content-type': 'application/json' },
      body: JSON.stringify({ many }),
    });
  });
  await o.goto(B + '/rd-office');
  await o.waitForTimeout(2500);
  const a = await login('sam');
  await a.evaluate(async () => {
    const u = x => '/index.php?option=com_racedesk&format=json&task=api.call&a=' + x,
      me = (await (await fetch(u('me'))).json()).id,
      e = r => ({ raceId: r, bid: 'b1', skipper: 'Sam Test', certs: [], withdrawn: false });
    await fetch(u('write'), {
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
          entries: { big1__b1: e('big1'), z3__b1: e('z3') },
        },
      }),
    });
    location.reload();
  });
  await a.waitForTimeout(2000);
  const pages = [
    [a, 'schedule'],
    [a, 'entries'],
    [a, 'results'],
    [a, 'enter'],
    [a, 'register'],
    [a, 'finder'],
    [a, 'guide-skipper'],
    [a, 'guide-crew'],
    [a, 'race-big1'],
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
      '-clubs',
      '-results',
      '-share',
    ].map(x => [o, 'admin' + x]),
  ];
  const look = async (p, name, dlg) => {
    for (const w of WS.split(',').map(Number)) {
      await p.setViewportSize({ width: w, height: 900 });
      await p.waitForTimeout(220);
      const r = await p.evaluate(dlg => {
        const R = document.querySelector('#racedesk').shadowRoot,
          bad = [];
        for (const e of R.querySelectorAll(dlg ? '#dlg, #dlg *' : '*')) {
          if (
            (!dlg && e.closest('dialog')) ||
            !e.clientWidth ||
            e.id === 'swfile' ||
            ['SELECT', 'INPUT'].includes(e.tagName)
          )
            continue;
          if (e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).overflowX !== 'visible')
            bad.push(`${e.tagName}#${e.id}.${e.className} ${e.scrollWidth}>${e.clientWidth}`);
        }
        if (document.documentElement.scrollWidth > innerWidth) bad.push('PAGE ' + document.documentElement.scrollWidth);
        return bad.join('; ');
      }, dlg);
      if (r) {
        wide.push(`${name} ${w}: ${r}`);
      }
      await (dlg ? p : p.locator('#racedesk')).screenshot({ path: `${OUT}/${name}-${w}.png` });
    }
  };
  await Promise.all(
    [a, o].map(async who => {
      for (const [p, h] of pages)
        if (p === who && (!only || only.split(',').includes(h))) {
          await p.evaluate(h => {
            location.hash = h;
          }, h);
          await look(p, h);
        }
    }),
  );
  // the race office menu on a phone, and the longer dialogs
  if (!only || only === 'dialogs') {
    await o.setViewportSize({ width: 360, height: 900 });
    await o.evaluate(() => {
      location.hash = 'admin-fees';
    });
    await o.waitForTimeout(400);
    await o.click('#deskmenu');
    const items = await o
      .locator('#desk a')
      .evaluateAll(l => l.filter(a => a.offsetWidth).map(a => a.innerText.trim()));
    assert(items.length >= 12, items.join());
    await o.screenshot({ path: OUT + '/menu-360.png' });
    await o.click('#desk >> text=Clubs');
    await o.waitForTimeout(300);
    assert(/Clubs/.test(await o.innerText('#main h1')));
    assert(!(await o.locator('#desk a').first().isVisible()));
    for (const [p, h, sel, name] of [
      [o, 'admin-entries', '#main td button', 'd-entry'],
      [o, 'admin-season', '#main td button', 'd-race'],
      [o, 'admin-season', 'text=Edit season', 'd-season'],
      [o, 'admin-boats', '#main td button', 'd-boat'],
      [o, 'admin-skippers', '#main td button', 'd-skipper'],
      [a, 'enter', 'text=Choose races', 'd-choose'],
      [a, 'enter', 'text=Edit boat', 'd-myboat'],
      [a, 'enter', 'text=Sign declaration', 'd-sign'],
    ]) {
      await p.setViewportSize({ width: 1300, height: 900 });
      await p.evaluate(h => {
        location.hash = h;
      }, h);
      await p.waitForTimeout(400);
      if (h === 'admin-entries') await p.selectOption('#erace', '');
      await p.waitForTimeout(200);
      const opener = p.locator(`#racedesk >> ${sel}`).first();
      if (!(await opener.isVisible())) {
        console.log(`${name} not checked: there is nothing on ${h} to open it from`);
        continue;
      }
      await opener.click();
      await p.waitForTimeout(250);
      await look(p, name, true);
      await p.click('#dlg [data-act=close]');
    }
  }
  console.log(wide.length ? wide.join('\n') : 'nothing scrolls sideways', '\npage errors', errs);
  await br.close();
  process.exitCode = wide.length || errs.length ? 1 : 0;
})()
  .catch(e => {
    console.log(e);
    process.exitCode = 1;
  })
  .finally(() => {
    process.kill(-srv.pid);
    process.exit();
  });
