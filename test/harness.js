/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// In-memory stand-in for the hosted store, enforcing the same access rules the page declares.
const { chromium } = require('/opt/node-tools/node_modules/playwright-core');
const http = require('http'),
  fs = require('fs'),
  path = require('path');
const APP = path.join(__dirname, '../app');
exports.start = async () => {
  const srv = http.createServer((request, response) => {
    const file = path.join(APP, request.url === '/' ? 'index.html' : request.url.split('?')[0]);
    if (!fs.existsSync(file)) {
      response.writeHead(404);
      return response.end();
    }
    response.writeHead(200, {
      'content-type': { html: 'text/html', css: 'text/css', js: 'text/javascript' }[file.split('.').pop()],
    });
    response.end(fs.readFileSync(file));
  });
  await new Promise(resolve => srv.listen(0, resolve));
  const store = new Map();
  let ver = 0,
    writes = 0;
  const refused = [];
  const RANK = { view: 0, interact: 1, admin: 2 };
  const may = (user, path, operation) => {
    const [collection, id] = path.split('/'),
      level = RANK[user.level];
    if (collection === 'public') return operation === 'read' || level >= 2;
    if (collection === 'portal')
      return operation === 'read' ? level >= 2 || id === user.id : id === user.id && level >= 1;
    if (collection === 'feedback') return operation === 'read' ? level >= 2 || id === user.id : level >= 2;
    return level >= 2;
  };
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const open = async (user, options = {}) => {
    const ctx = await browser.newContext({
        viewport: { width: options.w || 1200, height: options.h || 850 },
        colorScheme: options.dark ? 'dark' : 'light',
      }),
      page = await ctx.newPage();
    page.errors = [];
    page.on('pageerror', error => page.errors.push(error.stack));
    page.on(
      'console',
      message =>
        message.type() === 'error' && !/ERR_|Failed to load/.test(message.text()) && page.errors.push(message.text()),
    );
    await page.exposeFunction('__db', (operation, path, doc) => {
      if (operation === 'ver') return ver;
      if (operation === 'list')
        return [...store]
          .filter(([key]) => key.split('/')[0] === path && may(user, key, 'read'))
          .map(([key, value]) => [key.split('/')[1], value])
          .sort();
      if (operation === 'get') return may(user, path, 'read') ? (store.get(path) ?? null) : null;
      if (!may(user, path, 'write')) {
        refused.push(user.id + ' ' + path);
        return 'refused';
      }
      if (doc && JSON.stringify(doc).length > 262144) return 'refused';
      ver++;
      writes++;
      operation === 'set' ? store.set(path, doc) : store.delete(path);
      return 'ok';
    });
    await page.addInitScript(
      ({ user, clock }) => {
        if (clock) {
          const RealDate = Date,
            off = clock - RealDate.now();
          window.Date = class extends RealDate {
            constructor(...args) {
              args.length ? super(...args) : super(RealDate.now() + off);
            }
            static now() {
              return RealDate.now() + off;
            }
          };
        }
        const freeze = object => {
          if (object && typeof object === 'object') {
            Object.values(object).forEach(freeze);
            Object.freeze(object);
          }
          return object;
        };
        const subs = [];
        let seen = -1;
        const meta = { fromCache: false, hasPendingWrites: false };
        const callDb = async (operation, path, doc) => {
          const result = await __db(operation, path, doc);
          if (result === 'refused') throw { code: 'invalid_argument', message: path };
        };
        const sub = (load, callback) => {
          const subscription = { load, cb: callback, last: null };
          subs.push(subscription);
          poke(subscription);
          return () => subs.splice(subs.indexOf(subscription), 1);
        };
        const poke = async subscription => {
          const x = await subscription.load(),
            json = JSON.stringify(x);
          if (json !== subscription.last) {
            subscription.last = json;
            subscription.cb(x);
          }
        };
        setInterval(async () => {
          const version = await __db('ver');
          if (version !== seen) {
            seen = version;
            subs.forEach(poke);
          }
        }, 60);
        const snap = (id, doc) => ({
          id,
          exists: doc != null,
          data: () => (doc == null ? undefined : freeze(doc)),
          metadata: meta,
        });
        const seg = (page, even) => {
          if ((page.split('/').length % 2 === 0) !== even || !/^[\w\-.~:@+/]+$/.test(page))
            throw new TypeError('bad path ' + page);
          return page;
        };
        const db = {
          doc: page => (
            seg(page, true),
            {
              get: async () => snap(page.split('/')[1], await __db('get', page)),
              set: doc => callDb('set', page, JSON.parse(JSON.stringify(doc))),
              delete: () => callDb('del', page),
              onSnapshot: callback =>
                sub(
                  () => __db('get', page),
                  doc => callback(snap(page.split('/')[1], doc)),
                ),
            }
          ),
          collection: collection => (
            seg(collection, false),
            {
              onSnapshot: callback =>
                sub(
                  () => __db('list', collection),
                  list => callback({ docs: list.map(([i, data]) => snap(i, data)), metadata: meta }),
                ),
            }
          ),
        };
        window.claude = {
          use: async name =>
            user.signedOut
              ? null
              : name === 'db'
                ? db
                : name === 'user'
                  ? {
                      canEdit: async () => user.level === 'admin',
                      id: async () => user.id,
                      can: async () => user.level !== 'view',
                    }
                  : null,
        };
      },
      { user, clock: options.clock },
    );
    await page.goto(`http://localhost:${srv.address().port}/${options.hash || ''}`);
    await page.waitForTimeout(500);
    return page;
  };
  return {
    open,
    store,
    refused,
    writes: () => writes,
    stop: async () => {
      await browser.close();
      srv.close();
    },
  };
};
