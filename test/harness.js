/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// The version without Joomla on a new database, for the tests that need made-up records and another date
// (t1.js, t2.js, t4.js, t20.js, t21.js, t22.js and t23.js). Needs the test database of setup.sh and the build in dist/racedesk.
//
// start({ records, lists }) begins with those records, by path, and those published rating lists (see lists.js). It gives:
// - open(person, options): a page as somebody, { id, level } with level 'admin' for the race office or 'interact' for a
//   competitor. The account is made if need be. Without an id it is a visitor;
// - store: every record by path, read from and saved to the server's own database;
// - setClock(moment): another date and time for the server, and so for every page;
// - writes(): how many changes the server has made so far;
// - stop().
const { chromium } = require('/opt/node-tools/node_modules/playwright-core'),
  { spawn, execSync, execFileSync } = require('child_process'),
  fs = require('fs'),
  Lists = require('./lists.js');
const DIST = __dirname + '/../dist/racedesk',
  BASE = 'http://localhost:8099',
  CLOCK = '/tmp/clock',
  WITH_CLOCK = ['-d', 'auto_prepend_file=' + __dirname + '/clock.php'],
  PASSWORD = 'a good password',
  SETUP_KEY = 'a long set-up phrase';

// Runs records.php with a job, and gives its answer.
const onServer = job =>
  JSON.parse(
    execFileSync('php', [...WITH_CLOCK, __dirname + '/records.php'], {
      input: JSON.stringify(job),
      maxBuffer: 1e8,
      stdio: ['pipe', 'pipe', 'inherit'],
    }),
  );

// The records as a Map would show them. Each reading asks the database, because the pages change it meanwhile.
const store = {
  all: () => onServer({}).records,
  get: path => store.all()[path],
  has: path => path in store.all(),
  keys: () => Object.keys(store.all()),
  set: (path, record) => onServer({ set: { [path]: record } }),
  delete: path => onServer({ set: { [path]: null } }),
  [Symbol.iterator]: () => Object.entries(store.all())[Symbol.iterator](),
};

const setClock = moment => fs.writeFileSync(CLOCK, String(moment ? moment - Date.now() : 0));

// One request to the server that has to succeed.
const post = async (request, action, data) => {
  const response = await request.post(`${BASE}/api.php?a=${action}`, { headers: { 'X-Race-Desk': '1' }, data });
  if (!response.ok()) throw new Error(`${action}: ${await response.text()}`);
};

exports.start = async ({ records = {}, lists = {} } = {}) => {
  fs.writeFileSync(
    DIST + '/inc/config.php',
    `<?php return ['dsn'=>'mysql:host=127.0.0.1;port=3307;dbname=rd;charset=utf8mb4','user'=>'rd','password'=>'rdpw',` +
      `'prefix'=>'racedesk_','url'=>'${BASE}','mail_from'=>'racing@example.org',${Lists.CONFIG},'setup_key'=>'${SETUP_KEY}'];`,
  );
  const usualSeed = fs.readFileSync(DIST + '/inc/seed.json');
  fs.writeFileSync(DIST + '/inc/seed.json', JSON.stringify(records));
  execSync('mariadb -S /tmp/my/s.sock -uroot -e "DROP DATABASE rd; CREATE DATABASE rd"');
  setClock(0);
  Lists.start(lists).unref(); // unref: the test may end while these servers still run
  const server = spawn('php', [...WITH_CLOCK, '-d', 'sendmail_path=/bin/true', '-S', 'localhost:8099', '-t', DIST], {
    env: { ...process.env, PHP_CLI_SERVER_WORKERS: 6 },
    detached: true,
    stdio: ['ignore', 'ignore', fs.openSync('/tmp/php.log', 'w')],
  });
  server.unref();
  process.on('exit', () => {
    try {
      process.kill(-server.pid);
    } catch {}
  });
  await new Promise(resolve => setTimeout(resolve, 700));
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }),
    known = new Set();
  const first = await browser.newContext();
  await post(first.request, 'setup', {
    key: SETUP_KEY,
    name: 'First Office',
    email: 'first@example.org',
    pass: PASSWORD,
  });
  await first.close();
  fs.writeFileSync(DIST + '/inc/seed.json', usualSeed); // other tests use the same build

  // Opens a page as this person. options: w and h the size of the window, dark, hash the page to open, and clock, the
  // date and time it is from now on.
  const open = async (person, options = {}) => {
    if (options.clock) setClock(options.clock);
    const context = await browser.newContext({
        viewport: { width: options.w || 1200, height: options.h || 850 },
        colorScheme: options.dark ? 'dark' : 'light',
      }),
      page = await context.newPage();
    page.errors = [];
    page.on('pageerror', error => page.errors.push(error.stack));
    page.on(
      'console',
      message =>
        message.type() === 'error' && !/ERR_|Failed to load/.test(message.text()) && page.errors.push(message.text()),
    );
    if (person.id) {
      const email = person.id + '@example.org';
      if (!known.has(person.id)) {
        const role = person.level === 'admin' ? 'admin' : 'competitor';
        onServer({ person: [person.id, email, person.id, role, PASSWORD] });
        known.add(person.id);
      }
      await post(context.request, 'login', { email, pass: PASSWORD });
    }
    await page.goto(`${BASE}/${options.hash || ''}`);
    await page.waitForTimeout(700);
    return page;
  };
  return { open, store, setClock, writes: () => onServer({}).rev, stop: () => browser.close() };
};

// The pages ask for news every 20 seconds, or when they are looked at again. This has them do so now.
exports.poke = async (...pages) => {
  for (const page of pages) {
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.waitForTimeout(1300);
  }
};
