/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* Storage and sync with the server, shared by the separate version and the Joomla extension. */
const Host = {}; // for the other scripts of these versions
{
  const HERE = location.href.split(/[?#]/)[0].replace(/index\.php$/, ''),
    docs = new Map(),
    subs = new Set(),
    META = { fromCache: false, hasPendingWrites: false };
  let me = {},
    rev = 0,
    loaded = false,
    busy = null;
  S.host = globalThis.RACEDESK?.url || HERE;
  /* Many web servers block a browser for some seconds when it asks for the same address more than about twice in
     a second, and every try during the block makes it longer. So: at most two requests a second, and after a
     refusal, silence until the block has passed. The app itself always answers in JSON, a block does not. */
  const PAUSE = 11000,
    starts = [0, 0],
    sleep = ms => new Promise(r => setTimeout(r, ms));
  let hold = 0;
  const turn = async () => {
    const at = Math.max(Date.now(), starts.at(-2) + 1100, hold);
    starts.push(at);
    starts.shift();
    if (at > Date.now()) await sleep(at - Date.now());
    if (hold > Date.now()) await turn();
  };
  const api = async (a, body) => {
    for (let n = 0; ; n++) {
      let r, j;
      await turn();
      try {
        r = await fetch(
          Host.url(a),
          body
            ? {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Race-Desk': '1' },
                body: JSON.stringify({ ...body, since: rev }),
              }
            : {},
        );
      } catch {
        throw { code: 'unavailable', text: 'The server did not answer. Check your connection and try again.' };
      }
      try {
        j = await r.json();
      } catch {
        if (![403, 429, 503].includes(r.status))
          throw { code: 'unavailable', text: 'The server did not answer properly. Try again.' };
        hold = Date.now() + PAUSE + Math.random() * 1500;
        if (n > 3)
          throw {
            code: 'busy',
            text: 'The website is refusing requests at the moment. Wait a minute, then try again.',
          };
        if (body && !n) toast('The website is busy. Trying again in a few seconds.');
        continue;
      }
      if (!r.ok) throw { code: j.error, text: j.text };
      if (j.all) {
        take(j.all);
        delete j.all;
      }
      return j;
    }
  };
  Object.assign(Host, { api, me: () => me, url: a => 'api.php?a=' + a });
  const freeze = o => {
    if (o && typeof o === 'object') {
      Object.values(o).forEach(freeze);
      Object.freeze(o);
    }
    return o;
  };
  const snap = (id, d) => ({ id, exists: !!d, data: () => d, metadata: META });
  const send = s => {
    const doc = s.path.includes('/'),
      mark = doc ? docs.get(s.path) : [...docs].filter(([k]) => k.startsWith(s.path + '/'));
    if (
      s.sent &&
      (doc
        ? s.mark === mark
        : s.mark.length === mark.length && s.mark.every(([k, d], i) => mark[i][0] === k && mark[i][1] === d))
    )
      return;
    s.sent = true;
    s.mark = mark;
    s.cb(
      doc
        ? snap(s.path.split('/')[1], mark)
        : { docs: mark.map(([k, d]) => snap(k.slice(k.indexOf('/') + 1), d)), metadata: META },
    );
  };
  const parts = {}; // crew, fees and race days: each script takes its own part of what arrives
  const take = r => {
    const s = r.sync;
    if (s.rev < rev && s.since) return; // an older answer that arrived late
    if (s.since === 0 && rev) docs.clear();
    for (const [c, id, d] of s.docs) d ? docs.set(c + '/' + id, freeze(d)) : docs.delete(c + '/' + id);
    rev = s.rev;
    S.skew = s.now - Date.now();
    loaded = true;
    for (const k in parts)
      if (r[k]) {
        const j = JSON.stringify(r[k]);
        if (j !== parts[k].last) {
          parts[k].last = j;
          parts[k].take(r[k]);
        }
      }
    subs.forEach(send);
  };
  const sync = () =>
    (busy ||= (async () => {
      try {
        const r = await api('all&since=' + rev);
        if (r.sync) take(r);
        return r.me;
      } finally {
        busy = null;
      }
    })());
  const save = async body => {
    try {
      await api('write', body);
    } catch (e) {
      if (e.code === 'signed_out') {
        toast('You have been signed out. Sign in again to save.', true);
      }
      throw e;
    }
  };
  const write = (path, o) => save({ path, ...o });
  const many = async list => {
    // [path, data], or [path] to delete
    let part = [],
      size = 0;
    const flush = async () => {
      if (part.length) await save({ many: part });
      part = [];
      size = 0;
    };
    for (const [path, data] of list) {
      const w = data ? { path, data } : { path, delete: true },
        n = new Blob([JSON.stringify(w)]).size;
      if (size + n > 200000) await flush();
      part.push(w);
      size += n;
    }
    await flush();
  };
  const watch = (path, cb) => {
    const s = { path, cb };
    subs.add(s);
    if (loaded) send(s);
    return () => subs.delete(s);
  };
  const db = {
    many,
    doc: p => ({
      set: data => write(p, { data }),
      delete: () => write(p, { delete: true }),
      onSnapshot: cb => watch(p, cb),
    }),
    collection: c => ({ onSnapshot: cb => watch(c, cb) }),
  };
  Host.sync = sync;
  Host.part = (k, f) => {
    parts[k] = { take: f };
  };
  const user = { canEdit: async () => me.role === 'admin', id: async () => me.id, can: async () => !!me.id };
  const downloads = {
    save: async ({ filename, data }) => {
      const a = Object.assign(document.createElement('a'), {
        href: URL.createObjectURL(new Blob([data])),
        download: filename,
      });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    },
  };
  /* Takes what a link brought out of the address, so that a reload or a copied address does not repeat it. */
  Host.clean = (to = 'enter') => {
    const u = new URL(location.href);
    for (const k of ['verify', 'reset', 'invite', 'paid', 'token', 'PayerID', 'finder']) u.searchParams.delete(k);
    u.hash = to;
    history.replaceState(null, '', u);
    go();
  };
  const ready = (async () => {
    await new Promise(r => (document.readyState === 'loading' ? addEventListener('DOMContentLoaded', r) : r())); // the scripts after this one add to Host first
    const q = new URLSearchParams(location.search);
    try {
      await Host.arrive?.(q);
      if (q.has('invite')) {
        localStorage.setItem('rd-invite', q.get('invite'));
        Host.clean();
      }
      if (q.has('paid')) {
        localStorage.setItem('rd-paid', (q.get('paid') === '1' && q.get('token')) || 'cancelled');
        Host.clean();
      }
      if (q.has('finder')) Host.clean('finder');
      me = await sync();
      Host.known(me);
      if (!S.off) await Host.start?.(Host.sign);
    } catch (e) {
      S.off = 'config';
      Host.sign('', e.text || '');
    }
    if (S.off) {
      render();
      return false;
    }
    const tick = () => {
      if (!document.hidden) sync().catch(() => {});
    };
    setInterval(tick, 20000);
    document.addEventListener('visibilitychange', tick);
    return true;
  })();
  window.claude = { use: async n => (!(await ready) ? new Promise(() => {}) : { db, user, downloads }[n] || null) };
  const wait = offline;
  offline = () =>
    S.off === 'config'
      ? esc(html`<section class="wrap sec"><h1>The race desk is not ready</h1><p>${Host.notice()}</p></section>`)
      : wait();
}
