/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// Talking to the server, for both versions that have one: the Joomla extension, and the version that runs by
// itself.
//
// The pages in app/ were first written for a place that gives them a small database through an object called
// `claude`. They still ask for their data that way, through Store in app/core.js: claude.use('db') to read and save
// records, 'user' for who this is, 'downloads' to save a file. This file makes the same object, but with ISORA's
// own server behind it.
//
// How it works:
// - the browser keeps a copy of every record this person may see, in `docs`, by path such as "races/r12";
// - each request says which revision the browser has (`rev`), and the server answers with everything newer: take();
// - whoever watches a record or a collection is told when it has changed: send();
// - that happens after every save, every 20 seconds, and when the page is looked at again.
// On the server the other side of this is host/inc/app.php: everything(), changes() and write().
//
// Host is what the other host/*.js files use:
// - Host.api(action, body): one request to the server;
// - Host.part(name, handler): gives a file its own part of the server's answers, such as 'crew' or 'fees';
// - Host.me(): who is signed in: { id, name, email, role };
// - Host.sync(): asks for news now, and gives who is signed in;
// - Host.url(action): the address of one request, for a link or a picture;
// - Host.clean(page): takes what a link brought out of the address, and goes to a page;
// - Host.feed: the address of the entries feed, where it is not the usual one (joomla/js/joomla.js sets it);
// - Host.start(sign): runs once before the first drawing. Files add to it by keeping the earlier one and calling
//   it.
const Host = {}; // for the other scripts of these versions
{
  // docs: the records, by path. subs: who is watching what. META: the pages expect it with each record, but nothing
  // here is ever unsaved or out of date.
  const HERE = location.href.split(/[?#]/)[0].replace(/index\.php$/, ''),
    docs = new Map(),
    subs = new Set(),
    META = { fromCache: false, hasPendingWrites: false };
  // me: who is signed in. rev: the newest revision the browser has. loaded: whether the first answer has come.
  // busy: the request for news that is on its way.
  let me = {},
    rev = 0,
    loaded = false,
    busy = null;
  State.host = globalThis.RACEDESK?.url || HERE;
  // ---------- Requests ----------
  // Many web servers block a browser for some seconds when it asks for the same address more than about twice in a
  // second, and every try during the block makes it longer. So: at most two requests a second, and after a refusal,
  // silence until the block has passed. The app itself always answers in JSON; a block does not.
  // starts: when the last two requests were sent. hold: no request before this time.
  const PAUSE = 11000,
    starts = [0, 0],
    sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  let hold = 0;
  // Waits until the next request may go.
  const turn = async () => {
    const at = Math.max(Date.now(), starts.at(-2) + 1100, hold);
    starts.push(at);
    starts.shift();
    if (at > Date.now()) await sleep(at - Date.now());
    if (hold > Date.now()) await turn();
  };
  // Which form of the published records this page knows. When the server's number is higher (LISTS_FORMAT in
  // host/inc/publish.php), the page was opened before an update and has to be loaded again. Raise both together.
  const LISTS = 9;
  // Whether the person has been told so.
  let told = false;
  // Sends one request and gives the answer. With a body it is a POST, and the answer then also brings everything
  // newer than the browser has (`all`). When the web server blocks us it waits and tries again, up to five times.
  // An error is thrown as { code, text }, text being for the person.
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
  // ---------- Records ----------
  // Records are shared by everything that reads them, so nobody may change one by accident.
  const freeze = object => {
    if (object && typeof object === 'object') {
      Object.values(object).forEach(freeze);
      Object.freeze(object);
    }
    return object;
  };
  // One record in the form the pages expect.
  const snap = (id, doc) => ({ id, exists: !!doc, data: () => doc, metadata: META });
  // Tells a watcher what it watches now, unless that is the same as last time. `mark` remembers what was sent. A
  // path with a / is one record, without it a whole collection.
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
  // The files that take a part of the server's answers: crew, fees, day, managed and finder.
  const parts = {};
  // Takes in an answer: new and changed records, deleted ones (doc is null), each file's own part if it changed,
  // and the server's clock. Then tells the watchers. An answer that starts from revision 0 replaces everything.
  const take = reply => {
    const changes = reply.sync;
    if (changes.rev < rev && changes.since) return; // an older answer that arrived late
    if (changes.since === 0 && rev) docs.clear();
    for (const [col, id, doc] of changes.docs)
      doc ? docs.set(col + '/' + id, freeze(doc)) : docs.delete(col + '/' + id);
    rev = changes.rev;
    State.skew = changes.now - Date.now();
    loaded = true;
    if (changes.lists > LISTS && !told) {
      told = true;
      toast('The race desk has been updated. Reload this page when you are ready.', true);
    }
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
  // Asks for news. Asking while a request is on its way waits for that one.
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
  // Saves, and says so when the person has been signed out in the meantime. When somebody else had dealt with it already
  // (refuseSecondCopy in host/inc/guard.php, waitingItem in decide.php), the page is brought up to date, so that it shows
  // what is left.
  const saveChange = async (body, action = 'write') => {
    try {
      await api(action, body);
    } catch (error) {
      if (error.code === 'signed_out') {
        toast('You have been signed out. Sign in again to save.', true);
      }
      if (error.code === 'dealt') await sync().catch(() => {});
      throw error;
    }
  };
  // Saves or deletes one record.
  const write = (path, change) => saveChange({ path, ...change });
  // Saves several records at once. list holds [path, data, was], or [path] to delete, was being the record as it was
  // when the person opened it, or null for a new one (host/inc/merge.php). They go in as few requests as
  // fit under the server's limit for one request (MAX_DOC in host/inc/app.php), with room to spare.
  const many = async list => {
    let part = [],
      size = 0;
    const flush = async () => {
      if (part.length) await saveChange({ many: part });
      part = [];
      size = 0;
    };
    for (const [path, data, was] of list) {
      const change = data ? { path, data, was } : { path, delete: true },
        length = new Blob([JSON.stringify(change)]).size;
      if (size + length > 200000) await flush();
      part.push(change);
      size += length;
    }
    await flush();
  };
  // Calls back now and whenever a record or a collection changes. Gives a function that stops it.
  const watch = (path, callback) => {
    const watcher = { path, cb: callback };
    subs.add(watcher);
    if (loaded) send(watcher);
    return () => subs.delete(watcher);
  };
  // The three things the pages ask `claude` for.
  const db = {
    many,
    decide: body => saveChange(body, 'decide'),
    importResults: body => saveChange(body, 'import'),
    results: body => saveChange(body, 'results'),
    doc: path => ({
      set: (data, was) => write(path, { data, was }),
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
  // Takes what a link brought out of the address, so that a reload or a copied address does not repeat it.
  Host.clean = (to = 'enter') => {
    const url = new URL(location.href);
    for (const param of ['verify', 'reset', 'invite', 'paid', 'token', 'PayerID', 'finder', 'details'])
      url.searchParams.delete(param);
    url.hash = to;
    history.replaceState(null, '', url);
    go();
  };
  // ---------- Starting ----------
  // Runs once. Takes what the address brought (an invitation, or coming back from PayPal) and keeps it in the
  // browser, because the person may have to sign in first. Then gets the records, and lets each file do its own
  // start. Gives false when the race desk cannot run, and says why on the page.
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
      if (params.has('details')) Host.clean();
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
  // A page that asks before everything is ready waits. If the race desk cannot run, it waits for ever, and
  // offline() below is what people see.
  window.claude = {
    use: async name => (!(await ready) ? new Promise(() => {}) : { db, user, downloads }[name] || null),
  };
  // The page when the race desk could not start.
  const wait = offline;
  offline = () =>
    State.off === 'config'
      ? esc(html`<section class="wrap sec"><h1>The race desk is not ready</h1><p>${Host.notice()}</p></section>`)
      : wait();
}
