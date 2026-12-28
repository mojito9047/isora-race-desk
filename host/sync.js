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
  State.host = globalThis.RACEDESK?.url || HERE;
  /* Many web servers block a browser for some seconds when it asks for the same address more than about twice in
     a second, and every try during the block makes it longer. So: at most two requests a second, and after a
     refusal, silence until the block has passed. The app itself always answers in JSON, a block does not. */
  const PAUSE = 11000,
    starts = [0, 0],
    sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  let hold = 0;
  const turn = async () => {
    const at = Math.max(Date.now(), starts.at(-2) + 1100, hold);
    starts.push(at);
    starts.shift();
    if (at > Date.now()) await sleep(at - Date.now());
    if (hold > Date.now()) await turn();
  };
  const api = async (action, body) => {
    for (let tries = 0; ; tries++) {
      let response, answer;
      await turn();
      try {
        response = await fetch(
          Host.url(action),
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
        answer = await response.json();
      } catch {
        if (![403, 429, 503].includes(response.status))
          throw { code: 'unavailable', text: 'The server did not answer properly. Try again.' };
        hold = Date.now() + PAUSE + Math.random() * 1500;
        if (tries > 3)
          throw {
            code: 'busy',
            text: 'The website is refusing requests at the moment. Wait a minute, then try again.',
          };
        if (body && !tries) toast('The website is busy. Trying again in a few seconds.');
        continue;
      }
      if (!response.ok) throw { code: answer.error, text: answer.text };
      if (answer.all) {
        take(answer.all);
        delete answer.all;
      }
      return answer;
    }
  };
  Object.assign(Host, { api, me: () => me, url: action => 'api.php?a=' + action });
  const freeze = object => {
    if (object && typeof object === 'object') {
      Object.values(object).forEach(freeze);
      Object.freeze(object);
    }
    return object;
  };
  const snap = (id, doc) => ({ id, exists: !!doc, data: () => doc, metadata: META });
  const send = watcher => {
    const doc = watcher.path.includes('/'),
      mark = doc ? docs.get(watcher.path) : [...docs].filter(([path]) => path.startsWith(watcher.path + '/'));
    if (
      watcher.sent &&
      (doc
        ? watcher.mark === mark
        : watcher.mark.length === mark.length &&
          watcher.mark.every(([path, doc], i) => mark[i][0] === path && mark[i][1] === doc))
    )
      return;
    watcher.sent = true;
    watcher.mark = mark;
    watcher.cb(
      doc
        ? snap(watcher.path.split('/')[1], mark)
        : { docs: mark.map(([path, doc]) => snap(path.slice(path.indexOf('/') + 1), doc)), metadata: META },
    );
  };
  const parts = {}; // crew, fees and race days: each script takes its own part of what arrives
  const take = reply => {
    const changes = reply.sync;
    if (changes.rev < rev && changes.since) return; // an older answer that arrived late
    if (changes.since === 0 && rev) docs.clear();
    for (const [col, id, doc] of changes.docs)
      doc ? docs.set(col + '/' + id, freeze(doc)) : docs.delete(col + '/' + id);
    rev = changes.rev;
    State.skew = changes.now - Date.now();
    loaded = true;
    for (const part in parts)
      if (reply[part]) {
        const text = JSON.stringify(reply[part]);
        if (text !== parts[part].last) {
          parts[part].last = text;
          parts[part].take(reply[part]);
        }
      }
    subs.forEach(send);
  };
  const sync = () =>
    (busy ||= (async () => {
      try {
        const reply = await api('all&since=' + rev);
        if (reply.sync) take(reply);
        return reply.me;
      } finally {
        busy = null;
      }
    })());
  const save = async body => {
    try {
      await api('write', body);
    } catch (error) {
      if (error.code === 'signed_out') {
        toast('You have been signed out. Sign in again to save.', true);
      }
      throw error;
    }
  };
  const write = (path, write) => save({ path, ...write });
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
      const change = data ? { path, data } : { path, delete: true },
        length = new Blob([JSON.stringify(change)]).size;
      if (size + length > 200000) await flush();
      part.push(change);
      size += length;
    }
    await flush();
  };
  const watch = (path, callback) => {
    const watcher = { path, cb: callback };
    subs.add(watcher);
    if (loaded) send(watcher);
    return () => subs.delete(watcher);
  };
  const db = {
    many,
    doc: path => ({
      set: data => write(path, { data }),
      delete: () => write(path, { delete: true }),
      onSnapshot: callback => watch(path, callback),
    }),
    collection: col => ({ onSnapshot: callback => watch(col, callback) }),
  };
  Host.sync = sync;
  Host.part = (name, handler) => {
    parts[name] = { take: handler };
  };
  const user = { canEdit: async () => me.role === 'admin', id: async () => me.id, can: async () => !!me.id };
  const downloads = {
    save: async ({ filename, data }) => {
      const anchor = Object.assign(document.createElement('a'), {
        href: URL.createObjectURL(new Blob([data])),
        download: filename,
      });
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(anchor.href), 10000);
    },
  };
  /* Takes what a link brought out of the address, so that a reload or a copied address does not repeat it. */
  Host.clean = (to = 'enter') => {
    const url = new URL(location.href);
    for (const param of ['verify', 'reset', 'invite', 'paid', 'token', 'PayerID', 'finder'])
      url.searchParams.delete(param);
    url.hash = to;
    history.replaceState(null, '', url);
    go();
  };
  const ready = (async () => {
    await new Promise(resolve =>
      document.readyState === 'loading' ? addEventListener('DOMContentLoaded', resolve) : resolve(),
    ); // the scripts after this one add to Host first
    const params = new URLSearchParams(location.search);
    try {
      await Host.arrive?.(params);
      if (params.has('invite')) {
        localStorage.setItem('rd-invite', params.get('invite'));
        Host.clean();
      }
      if (params.has('paid')) {
        localStorage.setItem('rd-paid', (params.get('paid') === '1' && params.get('token')) || 'cancelled');
        Host.clean();
      }
      if (params.has('finder')) Host.clean('finder');
      me = await sync();
      Host.known(me);
      if (!State.off) await Host.start?.(Host.sign);
    } catch (error) {
      State.off = 'config';
      Host.sign('', error.text || '');
    }
    if (State.off) {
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
  window.claude = {
    use: async name => (!(await ready) ? new Promise(() => {}) : { db, user, downloads }[name] || null),
  };
  const wait = offline;
  offline = () =>
    State.off === 'config'
      ? esc(html`<section class="wrap sec"><h1>The race desk is not ready</h1><p>${Host.notice()}</p></section>`)
      : wait();
}
