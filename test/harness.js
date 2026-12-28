/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// In-memory stand-in for the hosted store, enforcing the same access rules the page declares.
const { chromium } = require('/opt/node-tools/node_modules/playwright-core');
const http = require('http'),
  fs = require('fs'),
  path = require('path');
const APP = path.join(__dirname, '../app');
exports.start = async () => {
  const srv = http.createServer((q, r) => {
    const f = path.join(APP, q.url === '/' ? 'index.html' : q.url.split('?')[0]);
    if (!fs.existsSync(f)) {
      r.writeHead(404);
      return r.end();
    }
    r.writeHead(200, {
      'content-type': { html: 'text/html', css: 'text/css', js: 'text/javascript' }[f.split('.').pop()],
    });
    r.end(fs.readFileSync(f));
  });
  await new Promise(r => srv.listen(0, r));
  const store = new Map();
  let ver = 0,
    writes = 0;
  const refused = [];
  const RANK = { view: 0, interact: 1, admin: 2 };
  const may = (u, p, op) => {
    const [c, id] = p.split('/'),
      l = RANK[u.level];
    if (c === 'public') return op === 'read' || l >= 2;
    if (c === 'portal') return op === 'read' ? l >= 2 || id === u.id : id === u.id && l >= 1;
    if (c === 'feedback') return op === 'read' ? l >= 2 || id === u.id : l >= 2;
    return l >= 2;
  };
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const open = async (user, o = {}) => {
    const ctx = await browser.newContext({
        viewport: { width: o.w || 1200, height: o.h || 850 },
        colorScheme: o.dark ? 'dark' : 'light',
      }),
      page = await ctx.newPage();
    page.errors = [];
    page.on('pageerror', e => page.errors.push(e.stack));
    page.on(
      'console',
      m => m.type() === 'error' && !/ERR_|Failed to load/.test(m.text()) && page.errors.push(m.text()),
    );
    await page.exposeFunction('__db', (op, p, d) => {
      if (op === 'ver') return ver;
      if (op === 'list')
        return [...store]
          .filter(([k]) => k.split('/')[0] === p && may(user, k, 'read'))
          .map(([k, v]) => [k.split('/')[1], v])
          .sort();
      if (op === 'get') return may(user, p, 'read') ? (store.get(p) ?? null) : null;
      if (!may(user, p, 'write')) {
        refused.push(user.id + ' ' + p);
        return 'refused';
      }
      if (d && JSON.stringify(d).length > 262144) return 'refused';
      ver++;
      writes++;
      op === 'set' ? store.set(p, d) : store.delete(p);
      return 'ok';
    });
    await page.addInitScript(
      ({ user, clock }) => {
        if (clock) {
          const D = Date,
            off = clock - D.now();
          window.Date = class extends D {
            constructor(...a) {
              a.length ? super(...a) : super(D.now() + off);
            }
            static now() {
              return D.now() + off;
            }
          };
        }
        const fz = o => {
          if (o && typeof o === 'object') {
            Object.values(o).forEach(fz);
            Object.freeze(o);
          }
          return o;
        };
        const subs = [];
        let seen = -1;
        const meta = { fromCache: false, hasPendingWrites: false };
        const w = async (op, p, d) => {
          const r = await __db(op, p, d);
          if (r === 'refused') throw { code: 'invalid_argument', message: p };
        };
        const sub = (load, cb) => {
          const s = { load, cb, last: null };
          subs.push(s);
          poke(s);
          return () => subs.splice(subs.indexOf(s), 1);
        };
        const poke = async s => {
          const x = await s.load(),
            j = JSON.stringify(x);
          if (j !== s.last) {
            s.last = j;
            s.cb(x);
          }
        };
        setInterval(async () => {
          const v = await __db('ver');
          if (v !== seen) {
            seen = v;
            subs.forEach(poke);
          }
        }, 60);
        const snap = (id, d) => ({
          id,
          exists: d != null,
          data: () => (d == null ? undefined : fz(d)),
          metadata: meta,
        });
        const seg = (p, even) => {
          if ((p.split('/').length % 2 === 0) !== even || !/^[\w\-.~:@+/]+$/.test(p))
            throw new TypeError('bad path ' + p);
          return p;
        };
        const db = {
          doc: p => (
            seg(p, true),
            {
              get: async () => snap(p.split('/')[1], await __db('get', p)),
              set: d => w('set', p, JSON.parse(JSON.stringify(d))),
              delete: () => w('del', p),
              onSnapshot: cb =>
                sub(
                  () => __db('get', p),
                  d => cb(snap(p.split('/')[1], d)),
                ),
            }
          ),
          collection: c => (
            seg(c, false),
            {
              onSnapshot: cb =>
                sub(
                  () => __db('list', c),
                  l => cb({ docs: l.map(([i, d]) => snap(i, d)), metadata: meta }),
                ),
            }
          ),
        };
        window.claude = {
          use: async n =>
            user.signedOut
              ? null
              : n === 'db'
                ? db
                : n === 'user'
                  ? {
                      canEdit: async () => user.level === 'admin',
                      id: async () => user.id,
                      can: async () => user.level !== 'view',
                    }
                  : null,
        };
      },
      { user, clock: o.clock },
    );
    await page.goto(`http://localhost:${srv.address().port}/${o.hash || ''}`);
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
