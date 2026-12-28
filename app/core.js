/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* State, storage, routing, dialogs and shared drawing. Views register themselves in VIEW, dialogs in DLG, actions in ACT. */
class Raw {
  constructor(text) {
    this.s = text;
  }
  toString() {
    return this.s;
  }
}
const raw = text => new Raw(text);
const esc = value =>
  value instanceof Raw
    ? value.s
    : Array.isArray(value)
      ? value.map(esc).join('')
      : value == null || value === false
        ? ''
        : String(value).replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);
// Makes HTML from a template: html`<p>${name}</p>`. Values are escaped. A line break in the template and the indentation
// after it are dropped, so templates can be laid out over several lines without adding spaces to the page.
const templateParts = new WeakMap(); // the tidied text of each template, worked out once
const html = (parts, ...values) => {
  if (!templateParts.has(parts))
    templateParts.set(
      parts,
      parts.map(text => text.replace(/\n\s*/g, '')),
    );
  return new Raw(templateParts.get(parts).reduce((joined, text, i) => joined + esc(values[i - 1]) + text));
};
const ROOT = globalThis.RACEDESK?.root || document; // inside another site's page, the app has its own shadow root
const $ = (selector, within = ROOT) => within.querySelector(selector);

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
const State = {
  route: 'schedule',
  arg: '',
  season: '',
  filters: {},
  sort: {},
  me: null,
  admin: false,
  canWrite: null,
  ready: false,
  off: '',
  importing: null,
  skew: 0,
  host: '',
  all: {},
  fresh: {},
  mine: {},
  feedback: {},
};
for (const col of [...ADMIN, 'public']) State.all[col] = new Map();
const VIEW = {},
  DLG = {},
  ACT = {};
const PLUG = {}; // what the self-hosted version adds: each hook is optional
const now = () => Date.now() + State.skew; // skew: the server's clock less this one, where the host has a clock
const list = col => [...State.all[col].values()];
const get = (col, id) => State.all[col].get(id);

/* ---------- storage. The only part that knows where data lives: replace this object to move host. ---------- */
const Store = {
  db: null,
  chain: Promise.resolve(),
  async open() {
    const [db, user] = await Promise.all([claude.use('db'), claude.use('user')]);
    if (!db) {
      State.off = 'signedout';
      return render();
    }
    this.db = db;
    State.admin = (await user?.canEdit()) ?? false;
    State.me = (await user?.id()) ?? null;
    State.canWrite = State.admin || (await user?.can('data.write')) !== false; // refused writes settle it
    const slow = setTimeout(() => {
      State.off = 'slow';
      render();
    }, 10000);
    const need = new Set(['public', ...(State.admin ? ADMIN : [])]);
    for (const col of need)
      db.collection(col).onSnapshot(
        query => {
          State.all[col] = new Map(query.docs.map(doc => [doc.id, { ...doc.data(), id: doc.id }]));
          if (!query.metadata.fromCache) {
            State.fresh[col] = true;
            need.delete(col);
            if (!need.size) {
              clearTimeout(slow);
              State.off = '';
              State.ready = true;
            }
          }
          changed();
        },
        error => {
          clearTimeout(slow);
          State.off = error.code === 'revoked' ? 'revoked' : 'slow';
          render();
        },
      );
    if (State.me) {
      db.doc('portal/' + State.me).onSnapshot(
        doc => {
          State.mine = doc.data() || {};
          State.fresh.mine ||= !doc.metadata.fromCache;
          changed();
        },
        () => {},
      );
      db.doc('feedback/' + State.me).onSnapshot(
        doc => {
          State.feedback = doc.data() || {};
          changed();
        },
        () => {},
      );
    }
  },
  run(job) {
    // one write at a time, with a pause and another try when the store is busy
    const go = async () => {
      for (let tries = 0; ; tries++)
        try {
          return await job();
        } catch (error) {
          if (tries > 4 || !['unavailable', 'resource_exhausted'].includes(error.code)) throw error;
          await new Promise(resolve => setTimeout(resolve, 800 * 2 ** tries + Math.random() * 400));
        }
    };
    const result = this.chain.then(go);
    this.chain = result.catch(() => {});
    return result;
  },
  /* Everything that work sets, patches or deletes goes in one save at its end. If that fails, what work changed in S.all is put back. */
  async batch(work) {
    if (this.queue) return work();
    const query = (this.queue = new Map()),
      was = ADMIN.map(col => [col, State.all[col], new Map(State.all[col])]);
    try {
      try {
        await work();
      } finally {
        this.queue = null;
      }
      await this.many([...query.values()]);
    } catch (error) {
      for (const [col, map, old] of was) if (State.all[col] === map) State.all[col] = old;
      render();
      throw error;
    }
  },
  later(col, id, data) {
    const path = col + '/' + id;
    this.queue.delete(path);
    this.queue.set(path, [col, id, data]);
    return Promise.resolve();
  },
  set(col, id, data) {
    if (this.queue) return this.later(col, id, data);
    const { id: ignoredId, ...body } = JSON.parse(JSON.stringify(data));
    return this.run(() => this.db.doc(col + '/' + id).set(body));
  },
  patch(col, id, changes) {
    return this.set(col, id, { ...get(col, id), ...changes });
  },
  async many(list) {
    if (this.queue) {
      for (const write of list) this.later(...write);
      return;
    } // [collection, id, data], or no data to delete: one save where the host can, else one after another
    const all = list.map(([col, id, doc]) => {
      const { id: ignoredId, ...body } = JSON.parse(JSON.stringify(doc || {}));
      return [col + '/' + id, doc && body];
    });
    if (this.db.many) return all.length && this.run(() => this.db.many(all));
    for (const [path, doc] of all)
      await this.run(() => (doc ? this.db.doc(path).set(doc) : this.db.doc(path).delete()));
  },
  del(col, id) {
    if (this.queue) return this.later(col, id);
    return this.run(() => this.db.doc(col + '/' + id).delete());
  },
  setMine(changes) {
    if (!State.fresh.mine) return Promise.reject({ code: 'unavailable' });
    State.mine = { ...State.mine, ...changes };
    return this.set('portal', State.me, State.mine);
  },
};
const why = error =>
  ({
    busy: 'The website is refusing requests at the moment. Wait a minute, then try again.',
    quota_exceeded: 'The data store is full. Remove old seasons, then try again.',
    invalid_argument: 'Your access level does not allow this change.',
    revoked: 'The connection to the data was lost. Reopen the page.',
  })[error?.code] || 'It could not be saved. Check your connection and try again.';

/* ---------- drawing ---------- */
let timer;
const changed = () => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    render();
    if (State.admin && State.ready) Admin.background();
  }, 60);
};
function render() {
  const main = $('#main'),
    active = ROOT.activeElement,
    keep =
      active && main.contains(active) && active.id
        ? { id: active.id, start: active.selectionStart, end: active.selectionEnd }
        : null;
  const scrolls = [...main.querySelectorAll('.scroll[id]')].map(box => [box.id, box.scrollLeft]);
  $('#nav').innerHTML = nav();
  const view = VIEW[State.route] || VIEW.schedule;
  main.innerHTML =
    (State.off && State.off !== 'slow') || !State.fresh.public
      ? offline()
      : esc(
          html`
            ${
              State.off === 'slow' &&
              raw('<p class="note bad">The data cannot be reached just now, so this may be out of date.</p>')
            }
            ${view()}
          `,
        );
  (ROOT.host || document.body).dataset.route = State.route;
  for (const [id, left] of scrolls) {
    const element = ROOT.getElementById(id);
    if (element) element.scrollLeft = left;
  }
  fit(main);
  if (keep) {
    const element = ROOT.getElementById(keep.id);
    if (element) {
      element.focus({ preventScroll: true });
      try {
        element.setSelectionRange(keep.start, keep.end);
      } catch {}
    }
  }
}
/* Nothing scrolls sideways: every wide part is measured where it stands, because a page inside another website can
   have any width on any screen. A table first gives up its extra columns, then becomes a list with a block for each row.
   Results leave out the least important columns, and the boat's name opens the whole row. */
const Fit = []; // more things to fit: the season board adds itself
function fit(element) {
  if (!element.clientWidth) return;
  for (const fitOne of Fit) fitOne(element);
  for (const table of element.querySelectorAll('table.stack')) {
    const box = table.parentElement,
      wide = () => table.scrollWidth > box.clientWidth + 1;
    box.classList.remove('lean', 'blocks');
    if (wide()) {
      box.classList.add('lean');
      if (wide()) box.classList.replace('lean', 'blocks');
    }
  }
  for (const table of element.querySelectorAll('table.res:not(.all)')) {
    const rows = [table.tHead.rows[0], ...[...table.tBodies[0].rows].filter(row => !row.classList.contains('more'))],
      cols = [...rows[0].cells],
      room = table.parentElement.clientWidth;
    for (const row of rows) for (const cell of row.cells) cell.hidden = false;
    table.classList.add('measure');
    const widths = cols.map(col => col.getBoundingClientRect().width);
    table.classList.remove('measure');
    const order = cols
      .map((col, i) => i)
      .filter(i => cols[i].dataset.cut)
      .sort((a, b) => cols[a].dataset.cut - cols[b].dataset.cut);
    let sum = widths.reduce((total, width) => total + width, 0),
      cut = 0;
    while (sum > room && cut < order.length) {
      const i = order[cut++];
      sum -= widths[i];
      for (const row of rows) row.cells[i].hidden = true;
    }
    table.classList.toggle('tight', sum > room);
    table.parentElement.classList.toggle('cut', cut > 0);
  }
}
let offline = () =>
  esc(html`
    <section class="band wrap empty">
      <h1>
        ${
          State.off === 'signedout'
            ? 'Sign in to see the race desk'
            : State.off === 'revoked'
              ? 'The connection was closed'
              : State.off
                ? 'Still trying to reach the data'
                : 'Loading the season'
        }
      </h1>
      <p>
        ${
          State.off === 'signedout'
            ? 'Schedules, entries and results are shown to people who are signed in and have been given access.'
            : State.off === 'revoked'
              ? 'Reopen the page to carry on.'
              : State.off
                ? 'It will appear here as soon as it answers.'
                : 'One moment.'
        }
      </p>
    </section>
  `);
const link = (to, label, cls = '') => html`<a href="#${to}" class="${cls}">${label}</a>`;
const TABS = [
  ['schedule', 'Schedule'],
  ['entries', 'Entry lists'],
  ['results', 'Results'],
  ['enter', 'My entries'],
];
const nav = () =>
  esc(
    html`
      ${(PLUG.tabs?.(TABS) || TABS).map(
        ([route, label]) => html`
          <a href="#${route}" ${
            State.route === route || (route === 'schedule' && State.route === 'race') ? raw('aria-current="page"') : ''
          }>
            ${label}
          </a>
        `,
      )}
      ${
        State.admin &&
        html`
          <a href="#admin" class="desk" ${State.route.startsWith('admin') ? raw('aria-current="page"') : ''}>
            Race office
          </a>
        `
      }
    `,
  );

const chip = (kind, text) => html`<span class="chip ${kind}">${text}</span>`;
const btn = (act, label, data = {}, cls = '') =>
  html`
    <button type="button" class="${cls}" data-act="${act}" ${raw(
      Object.entries(data)
        .map(([key, value]) => `data-${key}="${esc(value)}"`)
        .join(' '),
    )}>
      ${label}
    </button>
  `;
const opts = (items, sel) =>
  items.map(i => {
    const [value, label] = Array.isArray(i) ? i : [i, i];
    return html`<option value="${value}" ${String(value) === String(sel ?? '') && raw('selected')}>${label}</option>`;
  });
const filter = (id, label, items) =>
  html`
    <label class="f">
      <span>${label}</span>
      <select id="${id}" data-filter="${id}">${opts(items, State.filters[id])}</select>
    </label>
  `;
const search = (id, label) =>
  html`
    <label class="f grow">
      <span>${label}</span>
      <input id="${id}" data-filter="${id}" type="search" value="${State.filters[id] || ''}" autocomplete="off">
    </label>
  `;
const hit = (query, ...parts) => {
  const text = parts.join(' ').toLowerCase();
  return (query || '')
    .toLowerCase()
    .split(/\s+/)
    .every(word => text.includes(word));
};
/* cols: [key, label, cell(row), sortValue(row)?, extra?]. Extra columns give way first when there is little room. */
const TOP = new Set(['Status', 'Entry', 'Balance']); // beside the name when a row becomes a block
function table(id, cols, rows, none, cls = 'stack') {
  const sort = State.sort[id],
    sortCol = sort && cols.find(x => x[0] === sort.key);
  if (sortCol) {
    const val =
      sortCol[3] ||
      (ordered =>
        String(esc(sortCol[2](ordered)))
          .replace(/<[^>]*>/g, '')
          .toLowerCase());
    rows = [...rows].sort((a, b) => {
      const valueA = val(a),
        valueB = val(b);
      return (valueA > valueB ? 1 : valueA < valueB ? -1 : 0) * sort.direction;
    });
  }
  if (!rows.length) return html`<p class="none">${none}</p>`;
  return html`
    <div class="scroll" id="t-${id}">
      <label class="f sorter">
        <span>Sort by</span>
        <select id="so-${id}" data-act-change="sortby" data-table="${id}">
          <option value="">As listed</option>
          ${opts(
            cols.filter(x => x[1]).map(x => [x[0], x[1]]),
            sort?.key,
          )}
        </select>
      </label>
      <table class="${cls}">
        <thead>
          <tr>
            ${cols.map(
              ([key, label, , , extra]) => html`
                <th scope="col" class="${extra && 'x'}" ${
                  sort?.key === key && raw(`aria-sort="${sort.direction > 0 ? 'ascending' : 'descending'}"`)
                }>
                  ${
                    label
                      ? html`
                        <button type="button" class="sort" data-act="sort" data-table="${id}" data-key="${key}">
                          ${label}
                        </button>
                      `
                      : ''
                  }
                </th>
              `,
            )}
          </tr>
        </thead>
        <tbody>
          ${rows.map(
            row => html`
              <tr>
                ${cols.map(
                  ([key, label, draw, , extra]) => html`
                    <td data-label="${label}" class="${extra && 'x'} ${TOP.has(label) && 'state'}">${draw(row)}</td>
                  `,
                )}
              </tr>
            `,
          )}
        </tbody>
      </table>
    </div>
  `;
}
// Button action "sortby" (data-act="sortby").
ACT.sortby = data => {
  if (data.value) State.sort[data.table] = { key: data.value, direction: 1 };
  else delete State.sort[data.table];
  render();
};
// Button action "sort" (data-act="sort").
ACT.sort = data => {
  const sort = State.sort[data.table];
  State.sort[data.table] = { key: data.key, direction: sort?.key === data.key ? -sort.direction : 1 };
  render();
};

/* ---------- dialogs ---------- */
const field = (name, label, value = '', options = {}) =>
  html`
    <label class="field ${options.wide && 'wide'}">
      <span>${label}${options.req && raw(' <i>required</i>')}</span>
      ${
        options.options
          ? html`
            <select id="d-${name}" name="${name}" ${options.req && raw('required')}>
              ${opts(options.options, value)}
            </select>
          `
          : options.area
            ? html`
              <textarea id="d-${name}" name="${name}" rows="${options.area}" ${options.req && raw('required')}>
                ${value}
              </textarea>
            `
            : html`<input id="d-${name}" name="${name}" type="${options.type || 'text'}" value="${value}" ${
                options.req && raw('required')
              } ${options.step && raw(`step="${options.step}"`)} ${
                options.min != null && raw(`min="${options.min}"`)
              } ${options.max != null && raw(`max="${options.max}"`)} ${
                options.list && raw(`list="${options.list}"`)
              } autocomplete="${options.ac || 'off'}">`
      }
      ${options.hint && html`<small>${options.hint}</small>`}
    </label>
  `;
// A club is chosen from the race office's list. A club that is not on it is typed after choosing "Not listed", and a club already on file stays as it is.
const clubField = (value, clubs) => {
  const names = [...new Set(clubs.filter(Boolean))].sort((x, y) => x.localeCompare(y)),
    kept = value && !names.includes(value);
  return html`
    <label class="field club">
      <span>Club</span>
      <select id="d-club" name="club">
        ${opts([['', 'Choose a club'], ...names, ...(kept ? [value] : []), ['__other', 'Not listed']], value || '')}
      </select>
      <input id="d-clubOther" name="clubOther" type="text" placeholder="Club name" aria-label="Club name, if not listed" autocomplete="off">
    </label>
  `;
};
const check = (name, label, on, val = 'on') =>
  html`
    <label class="check">
      <input type="checkbox" id="d-${name}-${Rules.slug(val)}" name="${name}" value="${val}" ${on && raw('checked')}>
      <span>${label}</span>
    </label>
  `;
let dlg = null;
function openDlg(name, args = {}, values) {
  const dialog = DLG[name](args);
  if (!dialog) return;
  dlg = { name, args, save: dialog.save };
  $('#dlg-title').textContent = dialog.title;
  $('#dlg-body').innerHTML = esc(dialog.body);
  $('#dlg-foot').innerHTML = esc(
    html`
      ${dialog.extra}
      <span class="gap"></span>
      <button type="button" data-act="close">${dialog.save ? 'Cancel' : 'Close'}</button>
      ${dialog.save && html`<button class="primary" id="dlg-save">${dialog.cta || 'Save'}</button>`}
    `,
  );
  $('#dlg-err').textContent = '';
  if (values)
    for (const [id, value] of values) {
      const input = ROOT.getElementById(id);
      if (input) input.type === 'checkbox' || input.type === 'radio' ? (input.checked = value) : (input.value = value);
    }
  if (!$('#dlg').open) $('#dlg').showModal();
  dialog.after?.();
}
// Button action "close" (data-act="close").
ACT.close = () => {
  $('#dlg').close();
};
// Button action "open" (data-act="open").
ACT.open = data => openDlg(data.dialog, { ...data });
let sure = null;
/* A second press confirms anything that removes data. */
const twice = (element, text) => {
  if (sure === element) {
    sure = null;
    return true;
  }
  sure = element;
  const old = element.textContent;
  element.textContent = text;
  setTimeout(() => {
    if (sure === element) sure = null;
    if (element.isConnected) element.textContent = old;
  }, 4000);
  return false;
};
const toast = (text, bad) => {
  const box = $('#toast');
  box.textContent = text;
  box.className = bad ? 'on bad' : 'on';
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (box.className = ''), bad ? 7000 : 3500);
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
DLG.text = args => ({
  title: args.what,
  body: html`<p>Select the text and copy it.</p><textarea id="d-copytext" readonly rows="12">${args.text}</textarea>`,
  after: () => $('#d-copytext').select(),
});
const save = async (filename, data, what) => {
  const downloads = await claude.use('downloads');
  if (!downloads) return copy(data, what);
  try {
    await downloads.save({ filename, data });
  } catch (error) {
    if (error?.code !== 'cancelled' && error?.code !== 'declined') copy(data, what);
  }
};

/* ---------- shared lookups on published data ---------- */
const site = () => get('public', 'site') || { seasons: [], races: [] };
const pubSeasons = () => site().seasons;
function currentSeason() {
  // the season being viewed: the visitor's choice, else the one that is open, else the newest
  const seasons = State.route.startsWith('admin') ? list('seasons') : pubSeasons();
  return (
    seasons.find(season => season.id === State.season) ||
    seasons.find(season => season.status === 'open') ||
    [...seasons].sort((a, b) => b.year - a.year)[0] ||
    null
  );
}
const byDate = (one, other) =>
  (one.date + (one.time || '')).localeCompare(other.date + (other.time || '')) || one.code.localeCompare(other.code);
const pubRaces = sid =>
  site()
    .races.filter(race => race.seasonId === sid)
    .sort(byDate);
const SERIES = { CI: 'Irish coastal', CW: 'Welsh coastal', O: 'Offshore' };
// The classes a boat can be entered in. "IRC 2-Handed" was a class until 0.11.1: double-handed is now a tick on each
// race's crew list. A boat or entry saved with an older class keeps it, and classOptions still offers it for that one.
const CLASSES = ['IRC', 'IRC Non-Spinnaker', 'YTC'];
const classOptions = current => (!current || CLASSES.includes(current) ? CLASSES : [...CLASSES, current]);
const TWO_NOTE =
  'Sailing double-handed? Enter as IRC, then tick "Sailing double-handed" on the crew list for each race.';
const route = race =>
  race.from && race.to && race.from !== race.to ? `${race.from} to ${race.to}` : race.from || race.to || '';
const raceName = race => `${race.code} ${race.name}`;
const nextRace = races => races.find(race => race.status !== 'cancelled' && Rules.start(race) > now());
const seasonPick = seasons =>
  seasons.length > 1
    ? html`
      <label class="f">
        <span>Season</span>
        <select id="season" data-act-change="season">
          ${opts(
            [...seasons].sort((a, b) => b.year - a.year).map(season => [season.id, season.name]),
            currentSeason()?.id,
          )}
        </select>
      </label>
    `
    : '';
const web = url => (/^https:\/\//.test(url || '') ? url : '');

/* ---------- events and routing ---------- */
const ROUTE = /^(admin)(?:-([a-z]+))?(?:-(.+))?$|^([a-z]+)(?:-(.+))?$/;
function go() {
  const match = ROUTE.exec(location.hash.slice(1) || globalThis.RACEDESK?.page || '') || [];
  State.route = match[1] ? 'admin' + (match[2] ? '-' + match[2] : '') : match[4] || 'schedule';
  State.arg = match[3] || match[5] || '';
  if (!VIEW[State.route]) {
    State.route = 'schedule';
    State.arg = '';
  }
  render();
  if (!ROOT.host) scrollTo(0, 0);
  else if (ROOT.host.getBoundingClientRect().top < 0) ROOT.host.scrollIntoView();
}
addEventListener('hashchange', go);
ROOT.addEventListener('click', async event => {
  const element = event.target.closest('[data-act]');
  if (!element || element.disabled) return;
  const act = ACT[element.dataset.act];
  if (!act) return;
  try {
    await act({ ...element.dataset }, element);
  } catch (error) {
    console.error(error);
    toast(why(error), true);
  }
});
ROOT.addEventListener('input', event => {
  const filterName = event.target.dataset?.filter;
  if (filterName && event.target.type === 'search') {
    State.filters[filterName] = event.target.value;
    render();
  }
});
ROOT.addEventListener('change', event => {
  const input = event.target,
    filterName = input.dataset?.filter;
  if (filterName && input.type !== 'search') {
    State.filters[filterName] = input.value;
    render();
  }
  if (input.dataset?.actChange) ACT[input.dataset.actChange]({ ...input.dataset, value: input.value }, input);
});
// Button action "season" (data-act="season").
ACT.season = data => {
  State.season = data.value;
  for (const raceFilter of ['race', 'erace', 'rrace']) delete State.filters[raceFilter];
  render();
};
addEventListener('DOMContentLoaded', () => {
  $('#dlg').addEventListener('close', () => {
    dlg = null;
    $('#dlg-body').innerHTML = '';
  });
  $('#dlg-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (!dlg?.save) return;
    const saveButton = $('#dlg-save'),
      formData = new FormData(event.target),
      values = Object.fromEntries(
        [...formData.keys()].map(name => [
          name,
          typeof formData.get(name) === 'string' ? formData.get(name).trim() : formData.get(name),
        ]),
      );
    if ('clubOther' in values) {
      if (values.club === '__other') values.club = values.clubOther;
      delete values.clubOther;
    }
    saveButton.disabled = true;
    $('#dlg-err').textContent = '';
    try {
      const err = await dlg.save(values, formData);
      if (err) $('#dlg-err').textContent = err;
      else $('#dlg').close();
    } catch (error) {
      console.error(error);
      $('#dlg-err').textContent = why(error);
    }
    saveButton.disabled = false;
  });
  /* A new version of the page reloads it: put back the open form and the filters. */
  const hot = window.claude?.hot;
  hot?.snapshot?.(() => ({
    f: State.filters,
    season: State.season,
    dlg: dlg &&
      dlg.name !== 'text' && {
        name: dlg.name,
        args: dlg.args,
        v: [...$('#dlg-form').querySelectorAll('input:not([type=file]),select,textarea')].map(input => [
          input.id,
          /checkbox|radio/.test(input.type) ? input.checked : input.value,
        ]),
      },
  }));
  const start = async data => {
    State.filters = data?.f || {};
    State.season = data?.season || '';
    go();
    await Store.open();
    if (data?.dlg) {
      for (let i = 0; i < 100 && !State.ready; i++) await new Promise(resolve => setTimeout(resolve, 100));
      try {
        openDlg(data.dlg.name, data.dlg.args, data.dlg.v);
      } catch {}
    }
  };
  let lastWidth = 0;
  new ResizeObserver(() => {
    const width = $('#main').clientWidth;
    if (width !== lastWidth) {
      lastWidth = width;
      fit($('#main'));
    }
  }).observe($('#main'));
  document.fonts?.ready.then(() => fit($('#main')));
  hot?.ready ? hot.ready(start) : start(hot?.data);
  setInterval(() => {
    if (!$('#dlg').open && !$('#main').contains(ROOT.activeElement)) changed();
  }, 60000); // countdowns, and capture at a deadline
});
