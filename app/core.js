/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// The framework every page stands on: the state, reading and saving data, drawing, dialogs and buttons. There is no
// outside library; this file is all of it.
//
// How the app works, in the order things happen:
// 1. The browser loads the script files in the order given in app/index.html (or host/build.sh, or
//    joomla/build.py). Each file adds its pages, dialogs and button actions to the registries VIEW, DLG and ACT
//    below. Nothing runs yet.
// 2. When the page has loaded, the last part of this file calls go(), which reads the address (#schedule,
//    #race-2027-6o1) into State.route and State.arg, and Store.open(), which starts listening to the saved data.
// 3. Whenever data arrives, or somebody presses something, render() draws the whole page again from State, by
//    calling the function in VIEW for the current route. Pages never change the screen piece by piece: they change
//    State, or save something, and are drawn again.
// 4. A press on anything with data-act="name" calls ACT.name. ACT.open opens a dialog from DLG.
//
// The sections: making HTML, State and the registries, Store (reading and saving), drawing, building blocks for
// pages (chips, buttons, filters, tables), dialogs and form fields, look-ups in the published data, and events.
//
// The saved records (seasons, races, boats, entries and so on) are described in docs/RECORDS.md.

// ---------- Making HTML ----------
// A piece of text that is already HTML and must not be escaped again. html`...` gives one, and raw() makes one by
// hand for text written in the code itself. Never pass anything a person typed to raw().
class Raw {
  constructor(text) {
    this.s = text;
  }
  toString() {
    return this.s;
  }
}
const raw = text => new Raw(text);
// Turns any value into safe HTML text: Raw as it is, a list piece by piece, nothing for null, undefined and false
// (so `condition && html`...`` can be used in a template), and anything else with & < > " ' made harmless.
const esc = value =>
  value instanceof Raw
    ? value.s
    : Array.isArray(value)
      ? value.map(esc).join('')
      : value == null || value === false
        ? ''
        : String(value).replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);
// Makes HTML from a template: html`<p>${name}</p>`. Values are escaped. A line break in the template and the
// indentation after it are dropped, so templates can be laid out over several lines without adding spaces to the
// page.
const templateParts = new WeakMap(); // the tidied text of each template, worked out once
const html = (parts, ...values) => {
  if (!templateParts.has(parts))
    templateParts.set(
      parts,
      parts.map(text => text.replace(/\n\s*/g, '')),
    );
  return new Raw(templateParts.get(parts).reduce((joined, text, i) => joined + esc(values[i - 1]) + text));
};
// Where the app draws. By itself it owns the page. In Joomla it sits in a "shadow root", a closed-off part of the
// page made by joomla/js/mount.js, so that the website's styles and the app's leave each other alone. Always look
// for elements with $() and never with document.querySelector, which cannot see inside it.
const ROOT = globalThis.RACEDESK?.root || document;
const $ = (selector, within = ROOT) => within.querySelector(selector);

// ---------- State and the registries ----------
// The collections the race office reads. Everyone reads 'public' as well, and a signed-in person also their own record
// in 'portal' and in 'feedback'.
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
// Everything the pages are drawn from. Change it, then call render().
// - route, arg: the page shown and what it is about, from the address. "#race-2027-6o1" gives 'race' and
//   '2027-6o1'.
// - season: the season chosen in the season list, '' for the usual one (see currentSeason).
// - filters: what is chosen or typed in each filter, by the filter's name. Also a few things that are open or
//   closed on a page, such as filters.menu.
// - sort: how each table is sorted, by the table's name: { key, direction }.
// - me: the signed-in person's account id, null for a visitor.
// - admin: true for the race office.
// - canWrite: false when the account may not save anything.
// - ready: true once every collection has arrived.
// - off: why there is no data, '' when all is well. host/sync.js sets 'config' when the server's settings are missing
//   or its database does not answer, and host/host.js 'setup' when nobody has set the race desk up yet. 'signedout',
//   'slow' and 'revoked' come from Store.open and need another data service than ISORA's own: host/sync.js starts the
//   pages after the first answer, and tries again by itself when the connection drops.
// - importing: the Sailwave file being checked (app/admin-results.js), null when there is none.
// - skew: the server's clock less this computer's, in ms. Use now(), which allows for it.
// - host: the address of the race desk.
// - all: every collection as a Map from id to record, for example all.boats.get(id). Use list() and get().
// - fresh: which collections have arrived from the server.
// - mine: the signed-in owner's own record (portal/<id>): profile, boats, entries, cats.
// - feedback: what the race office decided about it (feedback/<id>).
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
// The registries. VIEW holds a function for each page, which gives its HTML. DLG holds a function for each dialog,
// which gives { title, body, save } (see openDlg). ACT holds a function for each button action. A later file may
// put its own function in place of an earlier one and call the earlier one from it: host/raceday.js adds the "Your
// next race" panel to VIEW.schedule that way.
const VIEW = {},
  DLG = {},
  ACT = {};
// Hooks: functions or values that the files in host/ add for the pages here to use, for example PLUG.fee, which
// gives the payment state of an entry. Every hook is optional, so the pages always ask with PLUG.name?.() and work
// without it. docs/HOOKS.md lists them.
const PLUG = {};
// The time to judge deadlines by, in ms: the server's clock, because a computer's or phone's own clock can be
// wrong.
const now = () => Date.now() + State.skew;
// All the records of a collection as a list, and one record by its id.
const list = col => [...State.all[col].values()];
const get = (col, id) => State.all[col].get(id);

// ---------- Reading and saving ----------
// The only part that knows where the data lives. It uses three services that claude.use() gives: db (the data),
// user (who is signed in) and downloads. On ISORA's own website host/sync.js provides all three; the name
// claude.use comes from where the app was first made.
const Store = {
  db: null,
  chain: Promise.resolve(),
  // Starts everything: finds out who is signed in, then listens to every collection that person may read. From then
  // on the service calls back with the whole collection each time anything in it changes, here or on another
  // computer, and the page is drawn again.
  async open() {
    const [db, user] = await Promise.all([claude.use('db'), claude.use('user')]);
    if (!db) {
      State.off = 'signedout';
      return render();
    }
    this.db = db;
    State.admin = (await user?.canEdit()) ?? false;
    State.me = (await user?.id()) ?? null;
    State.canWrite = State.admin || (await user?.can('data.write')) !== false;
    // After ten seconds without an answer, say so on the page.
    const slow = setTimeout(() => {
      State.off = 'slow';
      render();
    }, 10000);
    // need holds the collections that have not arrived yet. State.ready is set when it is empty.
    const need = new Set(['public', ...(State.admin ? ADMIN : [])]);
    for (const col of need)
      db.collection(col).onSnapshot(
        found => {
          State.all[col] = new Map(found.docs.map(doc => [doc.id, { ...doc.data(), id: doc.id }]));
          if (!found.metadata.fromCache) {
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
    // A signed-in person also listens to their own two records: what they sent, and the race office's answers.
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
  // Does one save at a time, in the order asked for, and tries again with longer and longer pauses while the
  // service is busy. Gives a promise for the job's result. chain is the last save in the queue.
  run(job) {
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
  // Does everything in work() as one save. While work runs, set, patch, del and many only collect their writes in
  // this.queue; at the end they are sent together, so moving a season's deadlines with sixteen races is one request and not seventeen. If
  // that save fails, the records work() changed in State.all are put back as they were and the error is passed on.
  async batch(work) {
    if (this.queue) return work();
    const writes = (this.queue = new Map()),
      was = ADMIN.map(col => [col, State.all[col], new Map(State.all[col])]);
    try {
      try {
        await work();
      } finally {
        this.queue = null;
      }
      await this.many([...writes.values()]);
    } catch (error) {
      // Unless the server's own newer data has taken a collection's place in the meantime.
      for (const [col, map, old] of was) if (State.all[col] === map) State.all[col] = old;
      render();
      throw error;
    }
  },
  // Collects one write during a batch. A second write to the same record replaces the first and moves to the end.
  // No data means delete.
  later(col, id, data, was) {
    const path = col + '/' + id;
    this.queue.delete(path);
    this.queue.set(path, [col, id, data, was]);
    return Promise.resolve();
  },
  // A record as it is saved. The id is left out, because it is the record's name and not part of it. Going through
  // JSON makes a separate copy and drops fields that are undefined.
  body(record) {
    const { id: ignoredId, ...body } = JSON.parse(JSON.stringify(record));
    return body;
  },
  // Saves a whole record. was is the record as it was when the person opened it, and is left out for a new one. The
  // server compares the two with what is on file, keeps what a colleague changed meanwhile, and refuses the save when
  // both changed the same thing (host/inc/merge.php).
  // State.all does not change here but when the server's answer comes in, so code that needs its own change
  // sooner puts it into State.all itself.
  set(col, id, data, was) {
    if (this.queue) return this.later(col, id, data, was);
    const body = this.body(data),
      before = was ? this.body(was) : null;
    return this.run(() => this.db.doc(col + '/' + id).set(body, before));
  },
  // Saves a record with some fields changed. was is the record as the person opened it, if that was some time ago.
  patch(col, id, changes, was = get(col, id)) {
    return this.set(col, id, { ...was, ...changes }, was);
  },
  // Saves or deletes several records at once: each is [collection, id, data, was], with was as in set, or
  // [collection, id] to delete it.
  async many(list) {
    if (this.queue) {
      for (const write of list) this.later(...write);
      return;
    }
    const all = list.map(([col, id, doc, was]) => [col + '/' + id, doc && this.body(doc), was ? this.body(was) : null]);
    if (this.db.many) return all.length && this.run(() => this.db.many(all));
    for (const [path, doc, was] of all)
      await this.run(() => (doc ? this.db.doc(path).set(doc, was) : this.db.doc(path).delete()));
  },
  // Deletes a record.
  del(col, id) {
    if (this.queue) return this.later(col, id);
    return this.run(() => this.db.doc(col + '/' + id).delete());
  },
  // Accepts or declines submissions, by their keys (inboxKey in app/admin.js). answer is 'accept' or 'decline', and the
  // server does the rest (host/inc/decide.php).
  decide(answer, keys) {
    return this.run(() => this.db.decide({ answer, keys }));
  },
  // Saves a checked Sailwave file: its results as drafts, and the boats that are new. See importResults in
  // host/inc/results.php for what file holds.
  importResults(file) {
    return this.run(() => this.db.importResults(file));
  },
  // Does one thing to sets of results: 'publish', 'takedown', 'remove' or 'standing' (resultsDo in
  // host/inc/results.php). sets holds { collection, id, at } for each, and more what else the server has to know.
  results(what, sets, more = {}) {
    return this.run(() => this.db.results({ do: what, items: sets, ...more }));
  },
  // Changes the signed-in owner's own record, for example setMine({ boats }). Refused until that record has
  // arrived, because saving before then would wipe what is already in it. The page shows the change at once, and
  // goes back to what it was if the save fails.
  setMine(changes) {
    if (!State.fresh.mine) return Promise.reject({ code: 'unavailable' });
    const was = State.mine,
      mine = (State.mine = { ...was, ...changes });
    return this.set('portal', State.me, mine).catch(error => {
      if (State.mine === mine) State.mine = was;
      render();
      throw error;
    });
  },
};
// What to tell the person when a save failed.
const why = error =>
  ({
    busy: 'The website is refusing requests at the moment. Wait a minute, then try again.',
    quota_exceeded: 'The data store is full. Remove old seasons, then try again.',
    invalid_argument: 'Your access level does not allow this change.',
    closed: 'Start declarations for this race have closed. Contact the race office.',
    revoked: 'The connection to the data was lost. Reopen the page.',
    // Saves by the race office that the server refuses, in its own words (host/inc/guard.php).
    used: error?.text,
    dealt: error?.text,
    currency: error?.text,
  })[error?.code] || 'It could not be saved. Check your connection and try again.';

// ---------- Drawing ----------
// Called when any data changed: draws the page again, once, a moment after the last of several changes.
let timer;
const changed = () => {
  clearTimeout(timer);
  timer = setTimeout(render, 60);
};
// Draws the current page from State. Because this replaces the page's whole HTML, it first notes what would
// otherwise be lost, and puts it back afterwards: which field the person was typing in and where in it, and how far
// each wide table was scrolled.
function render() {
  const main = $('#main'),
    active = ROOT.activeElement,
    keep =
      active && main.contains(active) && active.id
        ? { id: active.id, start: active.selectionStart, end: active.selectionEnd }
        : null;
  const scrolls = [...main.querySelectorAll('.scroll[id]')].map(box => [box.id, box.scrollLeft]),
    unfolded = [...main.querySelectorAll('details[id][open]')].map(details => details.id);
  $('#nav').innerHTML = nav();
  const view = VIEW[State.route] || VIEW.schedule;
  // With no data yet, show why; with data but no answer just now, show the page with a warning.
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
  for (const id of unfolded) ROOT.getElementById(id)?.setAttribute('open', '');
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
// Nothing on a page scrolls sideways if that can be avoided. A page inside another website can have any width on
// any screen, so every wide part is measured where it stands, after drawing and whenever the width changes. Three
// kinds of thing are fitted:
// - ordinary tables (table.stack): first the extra columns go ("lean"), and if that is not enough each row becomes
//   a block with its labels ("blocks");
// - result tables (table.res): the least important columns go one by one, and pressing a boat's name shows its
//   whole row;
// - whatever a page has added to Fit: the season board in app/public.js does.
const Fit = [];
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
    // A results table: show every column again, measure them all, then hide columns in the order given by data-cut
    // (lowest first) until the rest have room.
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
// The page shown when there is no data to draw from. A variable and not a constant, because host/sync.js and
// host/host.js put their own version in front for "not set up yet" and "not ready".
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
// A link to another page of the app: link('race-' + id, 'Read more').
const link = (to, label, cls = '') => html`<a href="#${to}" class="${cls}">${label}</a>`;
// The main menu for everyone. host/finder.js changes it through PLUG.tabs.
const TABS = [
  ['schedule', 'Schedule'],
  ['entries', 'Entry lists'],
  ['results', 'Results'],
  ['enter', 'My entries'],
];
// The main menu, with the current page marked. A race's own page counts as part of the schedule.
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

// ---------- Building blocks for pages ----------
// A small coloured label. kind is the colour: 'ok' green, 'warn' amber, 'bad' red, '' plain. Many functions give a
// state as [kind, text], to be shown with chip(...state).
const chip = (kind, text) => html`<span class="chip ${kind}">${text}</span>`;
// A button that calls ACT[act] when pressed. data becomes data- attributes, which the action receives: btn('open',
// 'Edit', { dialog: 'boat', id }) calls ACT.open({ dialog: 'boat', id }).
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
// The choices of a drop-down list. Each item is [value, label], or one text for both. sel is the value chosen.
const opts = (items, sel) =>
  items.map(i => {
    const [value, label] = Array.isArray(i) ? i : [i, i];
    return html`<option value="${value}" ${String(value) === String(sel ?? '') && raw('selected')}>${label}</option>`;
  });
// A drop-down that filters the page. What is chosen is kept in State.filters[id], where the page reads it.
const filter = (id, label, items) =>
  html`
    <label class="f">
      <span>${label}</span>
      <select id="${id}" data-filter="${id}">${opts(items, State.filters[id])}</select>
    </label>
  `;
// A search box, kept in State.filters[id] in the same way.
const search = (id, label) =>
  html`
    <label class="f grow">
      <span>${label}</span>
      <input id="${id}" data-filter="${id}" type="search" value="${State.filters[id] || ''}" autocomplete="off">
    </label>
  `;
// Whether every word typed in a search box appears somewhere in the given texts. An empty search matches
// everything.
const hit = (query, ...parts) => {
  const text = parts.join(' ').toLowerCase();
  return (query || '')
    .toLowerCase()
    .split(/\s+/)
    .every(word => text.includes(word));
};
// The columns shown beside the name when a table's row becomes a block on a narrow screen.
const TOP = new Set(['Status', 'Entry', 'Balance']);
// A table that can be sorted by its headings and fits narrow screens (see fit).
// - id: its name, for remembering how it is sorted.
// - cols: its columns, each [key, heading, cell(row), sortValue(row), extra]. cell gives what to show. sortValue is
//   only needed when the shown text does not sort properly, such as a date. extra is 1 for a column that may be
//   left out when there is little room.
// - rows: the records to show, already filtered.
// - none: what to say when there are no rows.
function table(id, cols, rows, none, cls = 'stack') {
  const sort = State.sort[id],
    sortCol = sort && cols.find(x => x[0] === sort.key);
  if (sortCol) {
    // Without a sortValue, sort by the cell's own text, without its HTML.
    const val =
      sortCol[3] ||
      (row =>
        String(esc(sortCol[2](row)))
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
// The "Sort by" list, which takes the place of the headings on a narrow screen.
ACT.sortby = data => {
  if (data.value) State.sort[data.table] = { key: data.value, direction: 1 };
  else delete State.sort[data.table];
  render();
};
// A press on a column's heading: sort by it, or turn the order round if it is sorted by it already.
ACT.sort = data => {
  const sort = State.sort[data.table];
  State.sort[data.table] = { key: data.key, direction: sort?.key === data.key ? -sort.direction : 1 };
  render();
};

// ---------- Dialogs and form fields ----------
// One field of a form, with its label. name is what the value is called in the dialog's save(values).
// options: type (as in HTML), options (makes it a drop-down, see opts), area (makes it a text box with so many
// lines), req (must be filled in), hint (small text below), wide (the full width), and min, max, step, list and ac
// (autocomplete) as in HTML.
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
// The club, chosen from the race office's list. A club that is not on it is typed after choosing "Not listed",
// which the form handler at the end of this file turns into an ordinary club value. A club already on file stays as
// it is, even when it is not on the list.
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
// A tick box. Several with the same name and different val make a list of choices, read with formData.getAll(name).
const check = (name, label, on, val = 'on') =>
  html`
    <label class="check">
      <input type="checkbox" id="d-${name}-${Rules.slug(val)}" name="${name}" value="${val}" ${on && raw('checked')}>
      <span>${label}</span>
    </label>
  `;
// The dialog that is open, as { save }, or null.
let dlg = null;
// Opens the dialog DLG[name], or replaces the one that is open. Each DLG function takes args and gives:
// - title and body: what it shows;
// - save(values, formData): what its main button does. values holds the form's fields by name. Give back a text to
//   show as an error and keep the dialog open, or nothing to close it. Without save the dialog only has a Close
//   button;
// - cta: the main button's text, "Save" if left out;
// - extra: another button beside it;
// - back: [name, args] of the dialog that this one was opened from. Cancel and a finished save go back to it, where they
//   would otherwise close the dialog;
// - closes: true if a finished save closes the dialog even though it has a back;
// - after(): runs once the dialog is on the screen.
function openDlg(name, args = {}) {
  const dialog = DLG[name](args);
  if (!dialog) return;
  dlg = { save: dialog.save, back: dialog.back, closes: dialog.closes };
  $('#dlg-title').textContent = dialog.title;
  $('#dlg-body').innerHTML = esc(dialog.body);
  $('#dlg-foot').innerHTML = esc(
    html`
      ${dialog.extra}
      <span class="gap"></span>
      <button type="button" data-act="${dialog.back ? 'back' : 'close'}">${dialog.save ? 'Cancel' : 'Close'}</button>
      ${dialog.save && html`<button class="primary" id="dlg-save">${dialog.cta || 'Save'}</button>`}
    `,
  );
  $('#dlg-err').textContent = '';
  $('#dlg-form').onchange = null; // the dialog before may have left one
  if (!$('#dlg').open) $('#dlg').showModal();
  dialog.after?.();
}
// Closes the dialog.
ACT.close = () => {
  $('#dlg').close();
};
// Goes back to the dialog that the open one came from.
ACT.back = () => openDlg(...dlg.back);
// Opens a dialog from a button: btn('open', 'Edit', { dialog: 'boat', id }).
ACT.open = data => openDlg(data.dialog, { ...data });
// Asks for a second press before anything is removed. The first press changes the button's text to the question for
// four seconds and gives false; a second press in that time gives true. Used as: if (!twice(element, 'Press again
// to delete')) return;
let sure = null;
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
// A short message at the bottom of the screen. bad makes it red and keeps it longer.
const toast = (text, bad) => {
  const box = $('#toast');
  box.textContent = text;
  box.className = bad ? 'on bad' : 'on';
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (box.className = ''), bad ? 7000 : 3500);
};
// Copies text, or shows it in a dialog to copy by hand when the browser does not allow it.
const copy = async (text, what) => {
  try {
    await navigator.clipboard.writeText(text);
    toast(what + ' copied');
  } catch {
    openDlg('text', { text, what });
  }
};
// The dialog that shows a text to copy by hand.
DLG.text = args => ({
  title: args.what,
  body: html`<p>Select the text and copy it.</p><textarea id="d-copytext" readonly rows="12">${args.text}</textarea>`,
  after: () => $('#d-copytext').select(),
});
// Gives the person a file to keep, or its text to copy when files cannot be saved here.
const save = async (filename, data, what) => {
  const downloads = await claude.use('downloads');
  if (!downloads) return copy(data, what);
  try {
    await downloads.save({ filename, data });
  } catch (error) {
    if (error?.code !== 'cancelled' && error?.code !== 'declined') copy(data, what);
  }
};

// ---------- Look-ups in the published data ----------
// Everyone reads these: one record with every season and race that competitors may see (public/site), one entry list for
// each race (public/e_<race id>), both written by the server, and results (public/r_<race id> for a race, public/s_<id>
// for standings).
const site = () => get('public', 'site') || { seasons: [], races: [] };
const pubSeasons = () => site().seasons;
// The season being looked at: the one chosen in the list, else the one open for entry, else the newest. The race
// office also sees drafts.
function currentSeason() {
  const seasons = State.route.startsWith('admin') ? list('seasons') : pubSeasons();
  return (
    seasons.find(season => season.id === State.season) ||
    seasons.find(season => season.status === 'open') ||
    [...seasons].sort((a, b) => b.year - a.year)[0] ||
    null
  );
}
// For sorting races by date and time, then by code.
const byDate = (one, other) =>
  (one.date + (one.time || '')).localeCompare(other.date + (other.time || '')) || one.code.localeCompare(other.code);
// A season's published races in date order.
const pubRaces = sid =>
  site()
    .races.filter(race => race.seasonId === sid)
    .sort(byDate);
// The three series, by the code used in race codes.
const SERIES = { CI: 'Irish coastal', CW: 'Welsh coastal', O: 'Offshore' };
// The classes a boat can be entered in. "IRC 2-Handed" was a class until 0.11.1: double-handed is now a tick on each
// race's crew list. A boat or entry saved with an older class keeps it, and classOptions still offers it for that one.
const CLASSES = ['IRC', 'IRC Non-Spinnaker', 'YTC'];
const classOptions = current => (!current || CLASSES.includes(current) ? CLASSES : [...CLASSES, current]);
const TWO_NOTE =
  'Sailing double-handed? Enter as IRC, then tick "Sailing double-handed" on the crew list for each race.';
// A race's course in words, "Dun Laoghaire to Pwllheli", or the one place when it starts and finishes there.
const route = race =>
  race.from && race.to && race.from !== race.to ? `${race.from} to ${race.to}` : race.from || race.to || '';
const raceName = race => `${race.code} ${race.name}`;
// The first race still to start. races has to be in date order.
const nextRace = races => races.find(race => race.status !== 'cancelled' && Rules.start(race) > now());
// The season list, shown when there is more than one season.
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
// The address if it is a secure web address, otherwise ''. Every link typed by a person goes through this, so that
// nothing else can be hidden in one.
const web = url => (/^https:\/\//.test(url || '') ? url : '');

// ---------- Events ----------
// The part of the address after #. It is a page's name and, after a dash, what the page is about: "race-2027-6o1",
// or for the race office "admin-crewsheet-2027-6o1".
const ROUTE = /^(admin)(?:-([a-z]+))?(?:-(.+))?$|^([a-z]+)(?:-(.+))?$/;
// Reads the address into State and draws that page. Runs whenever the part after # changes. In Joomla the menu item
// says which page to start on (RACEDESK.page). An unknown page shows the schedule.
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
// Every press on a button: one listener for the whole app finds the element with data-act and calls that action
// with its data- attributes. If the action fails, the reason is shown.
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
// Typing in a search box filters the page straight away.
ROOT.addEventListener('input', event => {
  const filterName = event.target.dataset?.filter;
  if (filterName && event.target.type === 'search') {
    State.filters[filterName] = event.target.value;
    render();
  }
});
// Choosing in a filter, or changing anything with data-act-change="name", which calls ACT.name with the new value.
ROOT.addEventListener('change', event => {
  const input = event.target,
    filterName = input.dataset?.filter;
  if (filterName && input.type !== 'search') {
    State.filters[filterName] = input.value;
    render();
  }
  if (input.dataset?.actChange) ACT[input.dataset.actChange]({ ...input.dataset, value: input.value }, input);
});
// Another season chosen: forget which race was picked on each page, because it belongs to the old season. Crew
// lists and Race day look after this themselves: they go to another race when theirs is not in the season.
ACT.season = data => {
  State.season = data.value;
  for (const raceFilter of ['race', 'erace', 'rrace']) delete State.filters[raceFilter];
  render();
};
// Once the page has loaded: connect the dialog's form, then start.
addEventListener('DOMContentLoaded', () => {
  $('#dlg').addEventListener('close', () => {
    dlg = null;
    $('#dlg-body').innerHTML = '';
  });
  // A dialog's form was sent: collect its fields, without spaces around them, and call the dialog's save.
  $('#dlg-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (!dlg?.save) return;
    const { back, closes } = dlg,
      saveButton = $('#dlg-save'),
      formData = new FormData(event.target),
      values = Object.fromEntries(
        [...formData.keys()].map(name => [
          name,
          typeof formData.get(name) === 'string' ? formData.get(name).trim() : formData.get(name),
        ]),
      );
    // "Not listed" was chosen in clubField: the typed name is the club.
    if ('clubOther' in values) {
      if (values.club === '__other') values.club = values.clubOther;
      delete values.clubOther;
    }
    saveButton.disabled = true;
    $('#dlg-err').textContent = '';
    try {
      const err = await dlg.save(values, formData);
      if (err) $('#dlg-err').textContent = err;
      else if (back && !closes) openDlg(...back);
      else $('#dlg').close();
    } catch (error) {
      console.error(error);
      $('#dlg-err').textContent = why(error);
    }
    saveButton.disabled = false;
  });
  // Fit the page again when its width changes, or when the fonts or styles arrive and change the width of the text. In
  // Joomla the styles arrive again when a tablet is turned, because joomla/js/mount.js then moves the race desk to
  // another place in the page. What was measured in between was measured without them.
  let lastWidth = 0;
  new ResizeObserver(() => {
    const width = $('#main').clientWidth;
    if (width !== lastWidth) {
      lastWidth = width;
      fit($('#main'));
    }
  }).observe($('#main'));
  document.fonts?.ready.then(() => fit($('#main')));
  for (const sheet of ROOT.querySelectorAll('link[rel=stylesheet]'))
    sheet.addEventListener('load', () => fit($('#main')));
  go();
  Store.open();
  // Draw again every minute, so that "in 5 min" stays true and a deadline passing is noticed, but not while
  // somebody is typing or has a dialog open.
  setInterval(() => {
    if (!$('#dlg').open && !$('#main').contains(ROOT.activeElement)) changed();
  }, 60000);
});
