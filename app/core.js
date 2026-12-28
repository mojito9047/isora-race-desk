/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* State, storage, routing, dialogs and shared drawing. Views register themselves in VIEW, dialogs in DLG, actions in ACT. */
class Raw {
  constructor(s) {
    this.s = s;
  }
  toString() {
    return this.s;
  }
}
const raw = s => new Raw(s);
const esc = v =>
  v instanceof Raw
    ? v.s
    : Array.isArray(v)
      ? v.map(esc).join('')
      : v == null || v === false
        ? ''
        : String(v).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const html = (p, ...v) => new Raw(p.reduce((a, s, i) => a + esc(v[i - 1]) + s));
const ROOT = globalThis.RACEDESK?.root || document; // inside another site's page, the app has its own shadow root
const $ = (q, r = ROOT) => r.querySelector(q);

const ADMIN = [
  'seasons',
  'races',
  'clubs',
  'boats',
  'skippers',
  'entries',
  'accounts',
  'results',
  'standings',
  'settings',
  'portal',
];
const S = {
  route: 'schedule',
  arg: '',
  season: '',
  f: {},
  sort: {},
  me: null,
  admin: false,
  canWrite: null,
  ready: false,
  off: '',
  imp: null,
  skew: 0,
  host: '',
  all: {},
  fresh: {},
  mine: {},
  feedback: {},
};
for (const c of [...ADMIN, 'public']) S.all[c] = new Map();
const VIEW = {},
  DLG = {},
  ACT = {};
const PLUG = {}; // what the self-hosted version adds: each hook is optional
const now = () => Date.now() + S.skew; // skew: the server's clock less this one, where the host has a clock
const list = c => [...S.all[c].values()];
const get = (c, id) => S.all[c].get(id);

/* ---------- storage. The only part that knows where data lives: replace this object to move host. ---------- */
const Store = {
  db: null,
  chain: Promise.resolve(),
  async open() {
    const [db, user] = await Promise.all([claude.use('db'), claude.use('user')]);
    if (!db) {
      S.off = 'signedout';
      return render();
    }
    this.db = db;
    S.admin = (await user?.canEdit()) ?? false;
    S.me = (await user?.id()) ?? null;
    S.canWrite = S.admin || (await user?.can('data.write')) !== false; // refused writes settle it
    const slow = setTimeout(() => {
      S.off = 'slow';
      render();
    }, 10000);
    const need = new Set(['public', ...(S.admin ? ADMIN : [])]);
    for (const c of need)
      db.collection(c).onSnapshot(
        q => {
          S.all[c] = new Map(q.docs.map(d => [d.id, { ...d.data(), id: d.id }]));
          if (!q.metadata.fromCache) {
            S.fresh[c] = true;
            need.delete(c);
            if (!need.size) {
              clearTimeout(slow);
              S.off = '';
              S.ready = true;
            }
          }
          changed();
        },
        e => {
          clearTimeout(slow);
          S.off = e.code === 'revoked' ? 'revoked' : 'slow';
          render();
        },
      );
    if (S.me) {
      db.doc('portal/' + S.me).onSnapshot(
        d => {
          S.mine = d.data() || {};
          S.fresh.mine ||= !d.metadata.fromCache;
          changed();
        },
        () => {},
      );
      db.doc('feedback/' + S.me).onSnapshot(
        d => {
          S.feedback = d.data() || {};
          changed();
        },
        () => {},
      );
    }
  },
  run(job) {
    // one write at a time, with a pause and another try when the store is busy
    const go = async () => {
      for (let n = 0; ; n++)
        try {
          return await job();
        } catch (e) {
          if (n > 4 || !['unavailable', 'resource_exhausted'].includes(e.code)) throw e;
          await new Promise(r => setTimeout(r, 800 * 2 ** n + Math.random() * 400));
        }
    };
    const p = this.chain.then(go);
    this.chain = p.catch(() => {});
    return p;
  },
  /* Everything that work sets, patches or deletes goes in one save at its end. If that fails, what work changed in S.all is put back. */
  async batch(work) {
    if (this.queue) return work();
    const q = (this.queue = new Map()),
      was = ADMIN.map(c => [c, S.all[c], new Map(S.all[c])]);
    try {
      try {
        await work();
      } finally {
        this.queue = null;
      }
      await this.many([...q.values()]);
    } catch (e) {
      for (const [c, m, old] of was) if (S.all[c] === m) S.all[c] = old;
      render();
      throw e;
    }
  },
  later(c, id, data) {
    const k = c + '/' + id;
    this.queue.delete(k);
    this.queue.set(k, [c, id, data]);
    return Promise.resolve();
  },
  set(c, id, data) {
    if (this.queue) return this.later(c, id, data);
    const { id: _, ...body } = JSON.parse(JSON.stringify(data));
    return this.run(() => this.db.doc(c + '/' + id).set(body));
  },
  patch(c, id, p) {
    return this.set(c, id, { ...get(c, id), ...p });
  },
  async many(list) {
    if (this.queue) {
      for (const w of list) this.later(...w);
      return;
    } // [collection, id, data], or no data to delete: one save where the host can, else one after another
    const all = list.map(([c, id, d]) => {
      const { id: _, ...body } = JSON.parse(JSON.stringify(d || {}));
      return [c + '/' + id, d && body];
    });
    if (this.db.many) return all.length && this.run(() => this.db.many(all));
    for (const [p, d] of all) await this.run(() => (d ? this.db.doc(p).set(d) : this.db.doc(p).delete()));
  },
  del(c, id) {
    if (this.queue) return this.later(c, id);
    return this.run(() => this.db.doc(c + '/' + id).delete());
  },
  setMine(p) {
    if (!S.fresh.mine) return Promise.reject({ code: 'unavailable' });
    S.mine = { ...S.mine, ...p };
    return this.set('portal', S.me, S.mine);
  },
};
const why = e =>
  ({
    busy: 'The website is refusing requests at the moment. Wait a minute, then try again.',
    quota_exceeded: 'The data store is full. Remove old seasons, then try again.',
    invalid_argument: 'Your access level does not allow this change.',
    revoked: 'The connection to the data was lost. Reopen the page.',
  })[e?.code] || 'It could not be saved. Check your connection and try again.';

/* ---------- drawing ---------- */
let timer;
const changed = () => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    render();
    if (S.admin && S.ready) Admin.background();
  }, 60);
};
function render() {
  const main = $('#main'),
    a = ROOT.activeElement,
    keep = a && main.contains(a) && a.id ? { id: a.id, s: a.selectionStart, e: a.selectionEnd } : null;
  const scrolls = [...main.querySelectorAll('.scroll[id]')].map(x => [x.id, x.scrollLeft]);
  $('#nav').innerHTML = nav();
  const v = VIEW[S.route] || VIEW.schedule;
  main.innerHTML =
    (S.off && S.off !== 'slow') || !S.fresh.public
      ? offline()
      : esc(
          html`${S.off === 'slow' && raw('<p class="note bad">The data cannot be reached just now, so this may be out of date.</p>')}${v()}`,
        );
  (ROOT.host || document.body).dataset.route = S.route;
  for (const [id, x] of scrolls) {
    const el = ROOT.getElementById(id);
    if (el) el.scrollLeft = x;
  }
  fit(main);
  if (keep) {
    const el = ROOT.getElementById(keep.id);
    if (el) {
      el.focus({ preventScroll: true });
      try {
        el.setSelectionRange(keep.s, keep.e);
      } catch {}
    }
  }
}
/* Nothing scrolls sideways: every wide part is measured where it stands, because a page inside another website can
   have any width on any screen. A table first gives up its extra columns, then becomes a list with a block for each row.
   Results leave out the least important columns, and the boat's name opens the whole row. */
const Fit = []; // more things to fit: the season board adds itself
function fit(el) {
  if (!el.clientWidth) return;
  for (const f of Fit) f(el);
  for (const t of el.querySelectorAll('table.stack')) {
    const box = t.parentElement,
      wide = () => t.scrollWidth > box.clientWidth + 1;
    box.classList.remove('lean', 'blocks');
    if (wide()) {
      box.classList.add('lean');
      if (wide()) box.classList.replace('lean', 'blocks');
    }
  }
  for (const t of el.querySelectorAll('table.res:not(.all)')) {
    const rows = [t.tHead.rows[0], ...[...t.tBodies[0].rows].filter(r => !r.classList.contains('more'))],
      cols = [...rows[0].cells],
      room = t.parentElement.clientWidth;
    for (const r of rows) for (const c of r.cells) c.hidden = false;
    t.classList.add('measure');
    const w = cols.map(c => c.getBoundingClientRect().width);
    t.classList.remove('measure');
    const order = cols
      .map((c, i) => i)
      .filter(i => cols[i].dataset.cut)
      .sort((a, b) => cols[a].dataset.cut - cols[b].dataset.cut);
    let sum = w.reduce((a, b) => a + b, 0),
      cut = 0;
    while (sum > room && cut < order.length) {
      const i = order[cut++];
      sum -= w[i];
      for (const r of rows) r.cells[i].hidden = true;
    }
    t.classList.toggle('tight', sum > room);
    t.parentElement.classList.toggle('cut', cut > 0);
  }
}
let offline = () =>
  esc(html`<section class="band wrap empty">
      <h1>${S.off === 'signedout' ? 'Sign in to see the race desk' : S.off === 'revoked' ? 'The connection was closed' : S.off ? 'Still trying to reach the data' : 'Loading the season'}</h1>
  <p>${S.off === 'signedout' ? 'Schedules, entries and results are shown to people who are signed in and have been given access.' : S.off === 'revoked' ? 'Reopen the page to carry on.' : S.off ? 'It will appear here as soon as it answers.' : 'One moment.'}</p>
    </section>`);
const link = (to, label, cls = '') => html`<a href="#${to}" class="${cls}">${label}</a>`;
const TABS = [
  ['schedule', 'Schedule'],
  ['entries', 'Entry lists'],
  ['results', 'Results'],
  ['enter', 'My entries'],
];
const nav = () =>
  esc(
    html`${(PLUG.tabs?.(TABS) || TABS).map(([r, l]) => html`<a href="#${r}" ${S.route === r || (r === 'schedule' && S.route === 'race') ? raw('aria-current="page"') : ''}>${l}</a>`)}${S.admin && html`<a href="#admin" class="desk" ${S.route.startsWith('admin') ? raw('aria-current="page"') : ''}>Race office</a>`}`,
  );

const chip = (kind, text) => html`<span class="chip ${kind}">${text}</span>`;
const btn = (act, label, data = {}, cls = '') =>
  html`<button type="button" class="${cls}" data-act="${act}" ${raw(
    Object.entries(data)
      .map(([k, v]) => `data-${k}="${esc(v)}"`)
      .join(' '),
  )}>${label}</button>`;
const opts = (items, sel) =>
  items.map(i => {
    const [v, l] = Array.isArray(i) ? i : [i, i];
    return html`<option value="${v}" ${String(v) === String(sel ?? '') && raw('selected')}>${l}</option>`;
  });
const filter = (id, label, items) =>
  html`<label class="f"><span>${label}</span><select id="${id}" data-f="${id}">
        ${opts(items, S.f[id])}
      </select></label>`;
const search = (id, label) =>
  html`<label class="f grow"><span>${label}</span><input id="${id}" data-f="${id}" type="search" value="${S.f[id] || ''}" autocomplete="off"></label>`;
const hit = (q, ...parts) => {
  const t = parts.join(' ').toLowerCase();
  return (q || '')
    .toLowerCase()
    .split(/\s+/)
    .every(w => t.includes(w));
};
/* cols: [key, label, cell(row), sortValue(row)?, extra?]. Extra columns give way first when there is little room. */
const TOP = new Set(['Status', 'Entry', 'Balance']); // beside the name when a row becomes a block
function table(id, cols, rows, none, cls = 'stack') {
  const s = S.sort[id],
    c = s && cols.find(x => x[0] === s.k);
  if (c) {
    const val =
      c[3] ||
      (r =>
        String(esc(c[2](r)))
          .replace(/<[^>]*>/g, '')
          .toLowerCase());
    rows = [...rows].sort((a, b) => {
      const x = val(a),
        y = val(b);
      return (x > y ? 1 : x < y ? -1 : 0) * s.d;
    });
  }
  if (!rows.length) return html`<p class="none">${none}</p>`;
  return html`<div class="scroll" id="t-${id}"><label class="f sorter"><span>Sort by</span><select id="so-${id}" data-act-change="sortby" data-t="${id}">
          <option value="">As listed</option>
          ${opts(
            cols.filter(x => x[1]).map(x => [x[0], x[1]]),
            s?.k,
          )}
        </select></label><table class="${cls}">
        <thead>
          <tr>
            ${cols.map(([k, l, , , x]) => html`<th scope="col" class="${x && 'x'}" ${s?.k === k && raw(`aria-sort="${s.d > 0 ? 'ascending' : 'descending'}"`)}>${l ? html`<button type="button" class="sort" data-act="sort" data-t="${id}" data-k="${k}">${l}</button>` : ''}</th>`)}
          </tr>
        </thead>
  <tbody>
          ${rows.map(
            r => html`<tr>
        ${cols.map(([k, l, f, , x]) => html`<td data-l="${l}" class="${x && 'x'} ${TOP.has(l) && 'state'}">${f(r)}</td>`)}
      </tr>`,
          )}
        </tbody>
      </table>
    </div>`;
}
// Button action "sortby" (data-act="sortby").
ACT.sortby = d => {
  if (d.value) S.sort[d.t] = { k: d.value, d: 1 };
  else delete S.sort[d.t];
  render();
};
// Button action "sort" (data-act="sort").
ACT.sort = d => {
  const s = S.sort[d.t];
  S.sort[d.t] = { k: d.k, d: s?.k === d.k ? -s.d : 1 };
  render();
};

/* ---------- dialogs ---------- */
const field = (name, label, value = '', o = {}) =>
  html`<label class="field ${o.wide && 'wide'}"><span>${label}${o.req && raw(' <i>required</i>')}</span>${
    o.options
      ? html`<select id="d-${name}" name="${name}" ${o.req && raw('required')}>${opts(o.options, value)}</select>`
      : o.area
        ? html`<textarea id="d-${name}" name="${name}" rows="${o.area}" ${o.req && raw('required')}>${value}</textarea>`
        : html`<input id="d-${name}" name="${name}" type="${o.type || 'text'}" value="${value}" ${o.req && raw('required')} ${o.step && raw(`step="${o.step}"`)} ${o.min != null && raw(`min="${o.min}"`)} ${o.max != null && raw(`max="${o.max}"`)} ${o.list && raw(`list="${o.list}"`)} autocomplete="${o.ac || 'off'}">`
  }${o.hint && html`<small>${o.hint}</small>`}</label>`;
// A club is chosen from the race office's list. A club that is not on it is typed after choosing "Not listed", and a club already on file stays as it is.
const clubField = (value, clubs) => {
  const names = [...new Set(clubs.filter(Boolean))].sort((x, y) => x.localeCompare(y)),
    kept = value && !names.includes(value);
  return html`<label class="field club"><span>Club</span><select id="d-club" name="club">
        ${opts([['', 'Choose a club'], ...names, ...(kept ? [value] : []), ['__other', 'Not listed']], value || '')}
      </select><input id="d-clubOther" name="clubOther" type="text" placeholder="Club name" aria-label="Club name, if not listed" autocomplete="off"></label>`;
};
const check = (name, label, on, val = 'on') =>
  html`<label class="check"><input type="checkbox" id="d-${name}-${L.slug(val)}" name="${name}" value="${val}" ${on && raw('checked')}><span>${label}</span></label>`;
let dlg = null;
function openDlg(name, args = {}, values) {
  const d = DLG[name](args);
  if (!d) return;
  dlg = { name, args, save: d.save };
  $('#dlg-title').textContent = d.title;
  $('#dlg-body').innerHTML = esc(d.body);
  $('#dlg-foot').innerHTML = esc(
    html`${d.extra}<span class="gap"></span><button type="button" data-act="close">${d.save ? 'Cancel' : 'Close'}</button>${d.save && html`<button class="primary" id="dlg-save">${d.cta || 'Save'}</button>`}`,
  );
  $('#dlg-err').textContent = '';
  if (values)
    for (const [id, v] of values) {
      const e = ROOT.getElementById(id);
      if (e) e.type === 'checkbox' || e.type === 'radio' ? (e.checked = v) : (e.value = v);
    }
  if (!$('#dlg').open) $('#dlg').showModal();
  d.after?.();
}
// Button action "close" (data-act="close").
ACT.close = () => {
  $('#dlg').close();
};
// Button action "open" (data-act="open").
ACT.open = d => openDlg(d.d, { ...d });
let sure = null;
/* A second press confirms anything that removes data. */
const twice = (el, text) => {
  if (sure === el) {
    sure = null;
    return true;
  }
  sure = el;
  const old = el.textContent;
  el.textContent = text;
  setTimeout(() => {
    if (sure === el) sure = null;
    if (el.isConnected) el.textContent = old;
  }, 4000);
  return false;
};
const toast = (t, bad) => {
  const e = $('#toast');
  e.textContent = t;
  e.className = bad ? 'on bad' : 'on';
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (e.className = ''), bad ? 7000 : 3500);
};
const copy = async (text, what) => {
  try {
    await navigator.clipboard.writeText(text);
    toast(what + ' copied');
  } catch {
    openDlg('text', { text, what });
  }
};
// Dialog "text": returns its title, body and what Save does.
DLG.text = a => ({
  title: a.what,
  body: html`<p>Select the text and copy it.</p><textarea id="d-copytext" readonly rows="12">${a.text}</textarea>`,
  after: () => $('#d-copytext').select(),
});
const save = async (filename, data, what) => {
  const dl = await claude.use('downloads');
  if (!dl) return copy(data, what);
  try {
    await dl.save({ filename, data });
  } catch (e) {
    if (e?.code !== 'cancelled' && e?.code !== 'declined') copy(data, what);
  }
};

/* ---------- shared lookups on published data ---------- */
const site = () => get('public', 'site') || { seasons: [], races: [] };
const pubSeasons = () => site().seasons;
function season() {
  // the season being viewed: the visitor's choice, else the one that is open, else the newest
  const l = S.route.startsWith('admin') ? list('seasons') : pubSeasons();
  return (
    l.find(s => s.id === S.season) ||
    l.find(s => s.status === 'open') ||
    [...l].sort((a, b) => b.year - a.year)[0] ||
    null
  );
}
const byDate = (a, b) =>
  (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')) || a.code.localeCompare(b.code);
const pubRaces = sid =>
  site()
    .races.filter(r => r.seasonId === sid)
    .sort(byDate);
const SERIES = { CI: 'Irish coastal', CW: 'Welsh coastal', O: 'Offshore' };
// The classes a boat can be entered in. "IRC 2-Handed" was a class until 0.11.1: double-handed is now a tick on each
// race's crew list. A boat or entry saved with an older class keeps it, and classOptions still offers it for that one.
const CLASSES = ['IRC', 'IRC Non-Spinnaker', 'YTC'];
const classOptions = current => (!current || CLASSES.includes(current) ? CLASSES : [...CLASSES, current]);
const TWO_NOTE =
  'Sailing double-handed? Enter as IRC, then tick "Sailing double-handed" on the crew list for each race.';
const route = r => (r.from && r.to && r.from !== r.to ? `${r.from} to ${r.to}` : r.from || r.to || '');
const raceName = r => `${r.code} ${r.name}`;
const nextRace = l => l.find(r => r.status !== 'cancelled' && L.start(r) > now());
const seasonPick = l =>
  l.length > 1
    ? html`<label class="f"><span>Season</span><select id="season" data-act-change="season">
          ${opts(
            [...l].sort((a, b) => b.year - a.year).map(s => [s.id, s.name]),
            season()?.id,
          )}
        </select></label>`
    : '';
const web = u => (/^https:\/\//.test(u || '') ? u : '');

/* ---------- events and routing ---------- */
const R = /^(admin)(?:-([a-z]+))?(?:-(.+))?$|^([a-z]+)(?:-(.+))?$/;
function go() {
  const m = R.exec(location.hash.slice(1) || globalThis.RACEDESK?.page || '') || [];
  S.route = m[1] ? 'admin' + (m[2] ? '-' + m[2] : '') : m[4] || 'schedule';
  S.arg = m[3] || m[5] || '';
  if (!VIEW[S.route]) {
    S.route = 'schedule';
    S.arg = '';
  }
  render();
  if (!ROOT.host) scrollTo(0, 0);
  else if (ROOT.host.getBoundingClientRect().top < 0) ROOT.host.scrollIntoView();
}
addEventListener('hashchange', go);
ROOT.addEventListener('click', async ev => {
  const el = ev.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const act = ACT[el.dataset.act];
  if (!act) return;
  try {
    await act({ ...el.dataset }, el);
  } catch (e) {
    console.error(e);
    toast(why(e), true);
  }
});
ROOT.addEventListener('input', ev => {
  const k = ev.target.dataset?.f;
  if (k && ev.target.type === 'search') {
    S.f[k] = ev.target.value;
    render();
  }
});
ROOT.addEventListener('change', ev => {
  const t = ev.target,
    k = t.dataset?.f;
  if (k && t.type !== 'search') {
    S.f[k] = t.value;
    render();
  }
  if (t.dataset?.actChange) ACT[t.dataset.actChange]({ ...t.dataset, value: t.value }, t);
});
// Button action "season" (data-act="season").
ACT.season = d => {
  S.season = d.value;
  for (const k of ['race', 'erace', 'rrace']) delete S.f[k];
  render();
};
addEventListener('DOMContentLoaded', () => {
  $('#dlg').addEventListener('close', () => {
    dlg = null;
    $('#dlg-body').innerHTML = '';
  });
  $('#dlg-form').addEventListener('submit', async ev => {
    ev.preventDefault();
    if (!dlg?.save) return;
    const b = $('#dlg-save'),
      fd = new FormData(ev.target),
      v = Object.fromEntries(
        [...fd.keys()].map(k => [k, typeof fd.get(k) === 'string' ? fd.get(k).trim() : fd.get(k)]),
      );
    if ('clubOther' in v) {
      if (v.club === '__other') v.club = v.clubOther;
      delete v.clubOther;
    }
    b.disabled = true;
    $('#dlg-err').textContent = '';
    try {
      const err = await dlg.save(v, fd);
      if (err) $('#dlg-err').textContent = err;
      else $('#dlg').close();
    } catch (e) {
      console.error(e);
      $('#dlg-err').textContent = why(e);
    }
    b.disabled = false;
  });
  /* A new version of the page reloads it: put back the open form and the filters. */
  const hot = window.claude?.hot;
  hot?.snapshot?.(() => ({
    f: S.f,
    season: S.season,
    dlg: dlg &&
      dlg.name !== 'text' && {
        name: dlg.name,
        args: dlg.args,
        v: [...$('#dlg-form').querySelectorAll('input:not([type=file]),select,textarea')].map(e => [
          e.id,
          /checkbox|radio/.test(e.type) ? e.checked : e.value,
        ]),
      },
  }));
  const start = async d => {
    S.f = d?.f || {};
    S.season = d?.season || '';
    go();
    await Store.open();
    if (d?.dlg) {
      for (let i = 0; i < 100 && !S.ready; i++) await new Promise(r => setTimeout(r, 100));
      try {
        openDlg(d.dlg.name, d.dlg.args, d.dlg.v);
      } catch {}
    }
  };
  let width = 0;
  new ResizeObserver(() => {
    const w = $('#main').clientWidth;
    if (w !== width) {
      width = w;
      fit($('#main'));
    }
  }).observe($('#main'));
  document.fonts?.ready.then(() => fit($('#main')));
  hot?.ready ? hot.ready(start) : start(hot?.data);
  setInterval(() => {
    if (!$('#dlg').open && !$('#main').contains(ROOT.activeElement)) changed();
  }, 60000); // countdowns, and capture at a deadline
});
