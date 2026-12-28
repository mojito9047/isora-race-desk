/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* The race office. Working records are readable by editors only; background() copies what may be public. */
const Admin = {};
const aRaces = sid =>
  list('races')
    .filter(r => r.seasonId === sid)
    .sort(byDate);
const boatName = id => get('boats', id)?.name || 'Unknown boat';
const skipperOf = e => get('skippers', e.skipperId) || {};

/* An entry with the competitor's own certificate choices, declaration and withdrawal folded in. */
Admin.full = e => {
  const p = e.portal && get('portal', e.portal.uid)?.entries?.[e.portal.eid];
  return {
    ...e,
    certs: [...(e.certs || []), ...(p?.certs || [])],
    decl: e.decl || (p?.decl && { ...p.decl, by: 'portal' }) || null,
    status: p?.withdrawn && e.status !== 'rejected' ? 'withdrawn' : e.status,
  };
};
Admin.entries = f =>
  list('entries')
    .filter(f || (() => true))
    .map(Admin.full);
Admin.account = (sid, bid) => {
  const id = sid + '__' + bid,
    a = get('accounts', id) || { cat: 'single', payments: [] };
  const races = Admin.entries(e => e.seasonId === sid && e.boatId === bid)
    .filter(L.active)
    .map(e => get('races', e.raceId))
    .filter(Boolean);
  const turned = list('entries').some(e => e.seasonId === sid && e.boatId === bid && e.status === 'rejected');
  const due = !races.length && turned ? 0 : L.feeDue(get('seasons', sid), a.cat, races),
    paid = (a.payments || []).reduce((t, p) => t + p.amt, 0) + (PLUG.online?.(sid, get('boats', bid)) || 0);
  return {
    ...a,
    id,
    sid,
    bid,
    races,
    due,
    paid,
    capped: !(!races.length && turned) && L.feeCapped(get('seasons', sid), a.cat, races),
    refund: turned && paid > due ? paid - due : 0,
  };
};
Admin.need = e => {
  const r = get('races', e.raceId),
    b = get('boats', e.boatId),
    t = now(),
    rs = L.ratingState(e, b, r, t),
    c = L.certState(e, b, r, t),
    a = Admin.account(e.seasonId, e.boatId);
  const from = { office: ' set by office', list: ' final', results: ' from results' }[rs.by] || ' captured';
  const rating = L.byList
    ? rs.tcc != null
      ? ['ok', L.tcc(rs.tcc) + (rs.locked ? from : '')]
      : rs.st
        ? ['bad', L.LOOK[rs.st]]
        : ['warn', 'Being looked up']
    : rs.tcc == null
      ? ['bad', rs.passed ? 'Missing at deadline' : 'Missing']
      : ['ok', L.tcc(rs.tcc) + (rs.locked ? ' captured' : rs.passed ? ' at deadline' : '')];
  const past = e.src === 'results'; // filled in from a finished season's results: nothing to chase
  const cert = past
    ? ['', 'Not recorded']
    : !c.needed
      ? ['', 'Primary only']
      : c.v
        ? ['ok', c.v === 'secondary' ? 'Secondary' : 'Primary']
        : c.passed
          ? ['warn', 'Not said, primary']
          : ['bad', 'Not said'];
  if (c.late) cert[1] += ', late change ignored';
  const decl = e.decl
    ? ['ok', 'Signed']
    : past
      ? ['', 'Not recorded']
      : L.declOpen(r, t)
        ? ['warn', 'Due']
        : ['bad', 'Missing'];
  const fee =
    a.paid >= a.due
      ? ['ok', a.due ? 'Paid' : 'Nothing due']
      : ['warn', L.money(a.due - a.paid, get('seasons', e.seasonId)?.currency) + ' due'];
  const crew = PLUG.officeNeed?.(e, r);
  return {
    rating,
    cert,
    decl,
    fee,
    crew,
    open: [rating, cert, decl, fee, crew || []].filter(x => x[0] === 'bad' || x[0] === 'warn').length,
    rs,
  };
};

/* ---------- submissions waiting for the race office ---------- */
const BOAT_KEYS = [
  'name',
  'sail',
  'design',
  'cls',
  'club',
  'colour',
  'age',
  'sssn',
  'tcc',
  'tcc2',
  'certDate',
  'certDate2',
  'callsign',
  'mmsi',
  'tracker',
  'trackerNo',
  'photo',
  'epirb',
];
const KEY_LABEL = {
  name: 'name',
  sail: 'sail number',
  design: 'design',
  cls: 'class',
  club: 'club',
  colour: 'hull colour',
  age: 'age',
  sssn: 'SSS base',
  tcc: 'primary rating',
  tcc2: 'secondary rating',
  certDate: 'certificate date',
  certDate2: 'secondary certificate date',
  callsign: 'call sign',
  mmsi: 'MMSI',
  tracker: 'tracker',
  trackerNo: 'tracker number',
  photo: 'photo',
  epirb: 'EPIRB',
};
Admin.boatFor = (uid, bid, sail) =>
  list('boats').find(b => b.portal?.uid === uid && b.portal.bid === bid) ||
  list('boats').find(b => !b.portal && L.normSail(b.sail) === L.normSail(sail));
Admin.inbox = () => {
  const out = [];
  for (const p of S.all.portal.values()) {
    for (const [bid, b] of Object.entries(p.boats || {})) {
      const cur = Admin.boatFor(p.id, bid, b.sail),
        linked = cur?.portal?.uid === p.id;
      if (linked && (cur.portalAt || 0) >= b.at) continue;
      const was = cur && { ...cur, ...currentRating(cur) },
        diff = BOAT_KEYS.filter(k => cur && String(was[k] ?? '') !== String(b[k] ?? ''));
      out.push({ kind: 'boat', uid: p.id, bid, b, cur, diff, at: b.at, who: p.profile?.name });
    }
    for (const [eid, e] of Object.entries(p.entries || {})) {
      if (e.withdrawn || !p.boats?.[e.bid] || !get('races', e.raceId)) continue;
      if (list('entries').some(x => x.portal?.uid === p.id && x.portal.eid === eid)) continue;
      out.push({
        kind: 'entry',
        uid: p.id,
        eid,
        e,
        b: p.boats[e.bid],
        race: get('races', e.raceId),
        at: e.at,
        who: p.profile?.name,
      });
    }
  }
  for (const p of S.all.portal.values())
    for (const [key, cat] of Object.entries(p.cats || {})) {
      // a change of entry type sent on its own; with an entry, it goes in when the entry is accepted
      const cut = key.lastIndexOf('_'),
        sid = key.slice(0, cut),
        bid = key.slice(cut + 1),
        b = p.boats?.[bid];
      if (!b || !get('seasons', sid)) continue;
      if (out.some(i => i.kind === 'entry' && i.uid === p.id && i.e.bid === bid && i.race.seasonId === sid)) continue;
      const a = get('accounts', sid + '__' + Admin.boatFor(p.id, bid, b.sail)?.id),
        was = a?.cat || 'single';
      if (cat !== (a?.asked || was))
        out.push({ kind: 'cat', uid: p.id, bid, b, sid, cat, was, at: 0, who: p.profile?.name });
    }
  const ORDER = { boat: 0, entry: 1, cat: 2 };
  return out.sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || a.at - b.at);
};
/* The competitor's boat in the office records, added or linked to their account first if need be. */
Admin.linked = async (uid, bid, b) => {
  if (Admin.boatFor(uid, bid, b.sail)?.portal?.uid !== uid) await Admin.accept({ kind: 'boat', uid, bid, b });
  return Admin.boatFor(uid, bid, b.sail);
};
/* asked: the last entry type the competitor sent that has been dealt with, so a later office change is not undone by it. */
Admin.setCat = async (sid, boatId, asked, agree = true) => {
  const id = sid + '__' + boatId,
    a = get('accounts', id),
    n = { payments: [], ...a, id, cat: agree ? asked : a?.cat || 'single', asked };
  if (L.canon(a) !== L.canon(n)) {
    S.all.accounts.set(id, n);
    await Store.set('accounts', id, n);
  }
};
const currentRating = b => {
  const r = L.latest(b?.ratings, now());
  return { tcc: r?.p ?? null, tcc2: r?.s ?? null };
};
const addRating = (b, p, s, at, src) => {
  const c = currentRating(b);
  return c.tcc === (p ?? null) && c.tcc2 === (s ?? null)
    ? b?.ratings || []
    : [...(b?.ratings || []), { p: p ?? null, s: s ?? null, at, src }];
};
Admin.accept = async it => {
  const p = get('portal', it.uid);
  if (it.kind === 'boat') {
    const cur = Admin.boatFor(it.uid, it.bid, it.b.sail),
      id = cur?.id || L.uid(),
      { tcc, tcc2, at, ...rest } = it.b;
    const sk = await Admin.skipper(p.profile?.name, p.profile, it.uid);
    const doc = {
      ...cur,
      id,
      ...rest,
      skipperId: cur?.skipperId || sk || '',
      ratings: addRating(cur, tcc, tcc2, at, 'portal'),
      portal: { uid: it.uid, bid: it.bid },
      portalAt: at,
    };
    S.all.boats.set(id, doc);
    await Store.set('boats', id, doc);
    return;
  }
  if (it.kind === 'cat') {
    await Admin.setCat(it.sid, (await Admin.linked(it.uid, it.bid, it.b)).id, it.cat);
    return;
  }
  const b = await Admin.linked(it.uid, it.e.bid, it.b);
  const id = it.e.raceId + '__' + b.id,
    was = get('entries', id),
    sid = it.race.seasonId;
  const e = {
    ...was,
    id,
    raceId: it.e.raceId,
    boatId: b.id,
    seasonId: sid,
    cls: b.cls,
    skipperId: await Admin.skipper(it.e.skipper, L.sameName(it.e.skipper, p.profile?.name) ? p.profile : null, it.uid),
    status: 'accepted',
    certs: was?.certs || [],
    decl: was?.decl || null,
    portal: { uid: it.uid, eid: it.eid },
    log: note(was, 'Entry accepted from the portal'),
  };
  S.all.entries.set(id, e);
  await Store.set('entries', id, e);
  const cat = p.cats?.[sid + '_' + it.e.bid];
  if (cat && !it.declined && get('accounts', sid + '__' + b.id)?.asked !== cat) await Admin.setCat(sid, b.id, cat);
};
Admin.skipper = async (name, prof, uid, batch) => {
  // find by name, or add
  if (!name) return '';
  const cur =
    list('skippers').find(s => prof && uid && s.uid === uid) || list('skippers').find(s => L.sameName(s.name, name));
  if (cur && !prof) return cur.id;
  const { at, ...pr } = prof || {},
    id = cur?.id || L.uid(),
    doc = { ...cur, id, name, ...pr, ...(prof && uid ? { uid } : {}) };
  if (!cur || L.canon(cur) !== L.canon(doc)) {
    S.all.skippers.set(id, doc);
    batch ? batch.push(['skippers', id, doc]) : await Store.set('skippers', id, doc);
  }
  return id;
};
const note = (e, msg) => [...(e?.log || []), { at: now(), msg }].slice(-30);

/* ---------- background: capture ratings at the deadline, then refresh the public copy ---------- */
Admin.projection = () => {
  const pub = {},
    seasons = list('seasons').filter(s => s.status !== 'draft'),
    ids = new Set(seasons.map(s => s.id)),
    races = list('races').filter(r => r.published && ids.has(r.seasonId)),
    t = now();
  pub.site = {
    seasons: seasons.map(
      ({ id, name, year, status, fees, currency, declaration, declVer, norUrl, crew, auto, bands }) => ({
        id,
        name,
        year,
        status,
        fees,
        currency,
        declaration,
        declVer,
        norUrl,
        crew,
        auto,
        bands,
      }),
    ),
    races: races.map(({ published, ...r }) => r).sort(byDate),
    clubs: list('clubs')
      .map(c => c.name)
      .sort(),
  };
  for (const r of races) {
    const items = Admin.entries(e => e.raceId === r.id)
      .filter(e => e.status !== 'rejected')
      .map(e => {
        const b = get('boats', e.boatId) || {},
          rs = L.ratingState(e, b, r, t);
        return {
          id: e.id,
          boat: b.name || '',
          sail: b.sail || '',
          design: b.design || '',
          club: b.club || '',
          cls: e.cls,
          skipper: skipperOf(e).name || '',
          rating: rs.tcc,
          cert: rs.cert,
          band: L.ircClass(get('seasons', r.seasonId), e.cls, rs.tcc),
          decl: !!e.decl,
          status: e.status,
          ref: e.portal ? e.portal.uid + '/' + e.portal.eid : '',
          ...(PLUG.officeTwo?.(e) ? { two: true } : {}),
          ...(e.src === 'results' ? { old: true } : {}),
        };
      })
      .sort((a, b) => a.boat.localeCompare(b.boat));
    if (items.length) pub['e_' + r.id] = { raceId: r.id, items };
  }
  return pub;
};
Admin.background = async () => {
  if (Admin.busy || S.imp?.saving) return;
  Admin.busy = true;
  try {
    const t = now(),
      waiting = new Set(
        Admin.inbox()
          .filter(i => i.kind === 'boat' && i.cur)
          .map(i => i.cur.id),
      );
    const locks = [],
      out = [],
      told = {};
    for (const raw0 of list('entries')) {
      const e = Admin.full(raw0),
        r = get('races', e.raceId),
        b = get('boats', e.boatId);
      if (e.lock || !L.active(e) || !r || !b || waiting.has(b.id)) continue;
      const rs = L.ratingState(e, b, r, t);
      if (!L.byList && rs.passed && rs.tcc != null)
        locks.push([
          'entries',
          e.id,
          {
            ...raw0,
            lock: { tcc: rs.tcc, cert: rs.cert, at: t, deadline: rs.deadline, by: 'deadline' },
            log: note(raw0, `Rating ${L.tcc(rs.tcc)} (${rs.cert}) captured as at the deadline`),
          },
        ]);
    }
    await Store.many(locks);
    const want = Admin.projection();
    for (const [id, d] of Object.entries(want)) {
      const { id: _, ...cur } = get('public', id) || {};
      if (L.canon(cur) !== L.canon(d)) out.push(['public', id, d]);
    }
    for (const id of S.all.public.keys()) if (id.startsWith('e_') && !want[id]) out.push(['public', id]);
    for (const p of S.all.portal.values()) {
      const fb = { entries: {}, accounts: {} };
      for (const e of list('entries').filter(e => e.portal?.uid === p.id)) {
        fb.entries[e.portal.eid] = {
          status: e.status,
          note: e.note || '',
          ...(e.lock ? { lock: { tcc: e.lock.tcc, cert: e.lock.cert, by: e.lock.by } } : {}),
          ...(e.look ? { look: e.look.st } : {}),
        };
        const a = Admin.account(e.seasonId, e.boatId);
        fb.accounts[e.seasonId + '_' + e.portal.eid.split('__').pop()] = { due: a.due, paid: a.paid, cat: a.cat };
      }
      const seen = list('boats').filter(b => b.list && b.portal?.uid === p.id);
      if (seen.length)
        fb.boats = Object.fromEntries(seen.map(({ portal, list: { k, st, p, s } }) => [portal.bid, { k, st, p, s }]));
      if (L.canon(Admin.sent?.[p.id]) !== L.canon(fb)) {
        out.push(['feedback', p.id, fb]);
        told[p.id] = fb;
      }
    }
    await Store.many(out);
    Admin.sent = { ...Admin.sent, ...told };
  } catch (e) {
    console.error(e);
    toast('The public pages could not be updated. ' + why(e), true);
  }
  Admin.busy = false;
};

/* ---------- views ---------- */
const CAT = { single: 'Per race', block: 'Block entry', sponsor: 'Sponsor entry' };
const DESK = [
  ['', 'Overview'],
  ['inbox', 'Submissions'],
  ['season', 'Season and races'],
  ['entries', 'Entries'],
  ['fees', 'Fees'],
  ['boats', 'Boats'],
  ['skippers', 'Owners'],
  ['clubs', 'Clubs'],
  ['results', 'Sailwave results'],
  ['share', 'Website links'],
];
const NO_SEASON = new Set(['admin-inbox', 'admin-boats', 'admin-skippers', 'admin-clubs', 'admin-accounts']); // the same whichever season is chosen
const desk = (title, body, tools = '') => {
  if (!S.admin)
    return html`<section class="wrap sec"><h1>Race office</h1><p>This area is for ISORA race administrators.</p></section>`;
  if (!S.ready)
    return html`<section class="wrap sec"><h1>Race office</h1><p>Loading the working records.</p></section>`;
  const n = Admin.inbox().length;
  return html`<nav class="sub ${S.f.menu === S.route && 'open'}" id="desk" aria-label="Race office">
      <div class="wrap"><button type="button" id="deskmenu" data-act="deskmenu" aria-expanded="${String(S.f.menu === S.route)}"><b>${DESK.find(x => S.route === 'admin' + (x[0] && '-' + x[0]))?.[1] || title}</b><span>${S.f.menu === S.route ? 'Close menu' : 'Race office menu'}${n > 0 && S.f.menu !== S.route && html` <span class="n">${n}</span>`}</span></button>${DESK.map(
        ([k, l]) => {
          const to = 'admin' + (k && '-' + k);
          return html`<a href="#${to}" ${S.route === to && raw('aria-current="page"')}>${l}${k === 'inbox' && n > 0 && html` <span class="n">${n}</span>`}</a>`;
        },
      )}
      </div>
    </nav>
  <section class="wrap sec">
      <div class="top">
        <h1>${title}</h1>
        <div class="tools">
          ${tools}${!NO_SEASON.has(S.route) && seasonPick(list('seasons'))}
        </div>
      </div>
      ${body}
    </section>`;
};
// Button action "deskmenu" (data-act="deskmenu").
ACT.deskmenu = () => {
  S.f.menu = S.f.menu === S.route ? '' : S.route;
  render();
};
const noSeason = () =>
  html`<p class="none">No season has been set up yet.</p>
    <p>${btn('open', 'Set up a season', { d: 'season' }, 'primary')}</p>`;
const entryCols = [
  [
    'boat',
    'Boat',
    e =>
      btn('open', html`<b>${boatName(e.boatId)}</b> ${get('boats', e.boatId)?.sail}`, { d: 'entry', id: e.id }, 'text'),
  ],
  ['race', 'Race', e => get('races', e.raceId)?.code, e => get('races', e.raceId)?.date],
  ['cls', 'Class', e => bandOf(e) || e.cls, , 1],
  ['skipper', 'Owner', e => skipperOf(e).name],
  ['cert', 'Certificate', e => chip(...Admin.need(e).cert)],
  ['rating', 'Rating', e => chip(...Admin.need(e).rating), e => Admin.need(e).rs.tcc ?? 0],
  ['decl', 'Declaration', e => chip(...Admin.need(e).decl)],
  ['fee', 'Fee', e => chip(...Admin.need(e).fee)],
  [
    'st',
    'Entry',
    e => chip(e.status === 'accepted' ? 'ok' : e.status === 'pending' ? 'warn' : '', L.entryStatus[e.status]),
  ],
];

// Page #admin.
VIEW.admin = () => {
  const s = season();
  if (!s) return desk('Overview', noSeason());
  const races = aRaces(s.id),
    t = now(),
    up = races.filter(r => L.start(r) > t && r.status !== 'cancelled'),
    next = up[0],
    inbox = Admin.inbox();
  const es = next ? Admin.entries(e => e.raceId === next.id).filter(L.active) : [],
    bad = es.filter(e => Admin.need(e).open);
  const due = up
    .flatMap(r =>
      [
        ['Entries close', r.entryBy],
        [L.byList ? 'Ratings looked up' : 'Ratings captured', r.ratingBy],
        ['Declarations close', r.declBy],
        ...(PLUG.steps?.(r) || []),
      ].map(([l, d]) => ({ l, r, ms: L.toMs(d) })),
    )
    .filter(x => x.ms > t)
    .sort((a, b) => a.ms - b.ms)
    .slice(0, 6);
  const draft = races.filter(r => {
    const w = get('results', r.id);
    return w && !Admin.isPublished('r_' + r.id, w);
  });
  const unsigned = Admin.entries(e => e.seasonId === s.id && !e.decl).filter(e => {
    const r = get('races', e.raceId);
    return L.active(e) && e.src !== 'results' && r && L.start(r) <= t && L.declOpen(r, t) && r.status !== 'cancelled';
  }).length;
  const owed = new Set(
    list('entries')
      .filter(e => e.seasonId === s.id && e.status === 'rejected' && Admin.account(s.id, e.boatId).refund)
      .map(e => e.boatId),
  ).size;
  const todo = [
    inbox.length && [
      `${inbox.length} competitor ${inbox.length === 1 ? 'submission needs' : 'submissions need'} a decision`,
      'admin-inbox',
    ],
    s.status === 'draft' && [`${s.name} is a draft, so competitors cannot see it`, 'admin-season'],
    !races.length && [`${s.name} has no races yet`, 'admin-season'],
    races.length &&
      races.some(r => !r.published) && [
        `${races.filter(r => !r.published).length} races are not published`,
        'admin-season',
      ],
    unsigned && [
      `${unsigned} ${unsigned === 1 ? 'declaration is' : 'declarations are'} still open for races already started`,
      'admin-entries',
    ],
    draft.length && [
      `${draft.length} result ${draft.length === 1 ? 'set is' : 'sets are'} waiting to be published`,
      'admin-results',
    ],
    races.some(r => r.ratingBy > r.date + 'T' + (r.time || '23:59')) && [
      'A rating deadline falls after its race starts',
      'admin-season',
    ],
    ...(PLUG.todo?.(s) || []),
    owed && [`${owed} ${owed === 1 ? 'boat is' : 'boats are'} owed a refund after a declined entry`, 'admin-fees'],
  ].filter(Boolean);
  return desk(
    'Overview',
    html`
  <div class="two">
        <div>
          <h2>To do</h2>${todo.length ? html`<ul class="todo">${todo.map(([l, to]) => html`<li>${link(to, l)}</li>`)}</ul>` : html`<p class="none">Nothing is waiting on you.</p>`}
        </div>
  <div>
          <h2>Next deadlines</h2>${
            due.length
              ? html`<ol class="due">
        ${due.map(d => html`<li><b>${L.until(d.ms, t)}</b><span>${d.l}, ${d.r.code}<small>${L.fDT(d.ms)}</small></span></li>`)}
      </ol>`
              : html`<p class="none">No deadline is ahead in ${s.name}.</p>`
          }
        </div>
      </div>
  ${
    next &&
    html`<h2>${raceName(next)}, ${L.fDay(next.date)}</h2>
        <div class="figs">
          ${[
            [es.length, 'entered'],
            [es.length - bad.length, 'ready to race'],
            [es.filter(e => Admin.need(e).rating[0] === 'bad').length, 'without a rating'],
            [es.filter(e => Admin.need(e).cert[0] === 'bad').length, 'certificate not said'],
            [es.filter(e => !e.decl).length, 'declarations missing'],
          ].map(([n, l]) => html`<div><b>${n}</b>${l}</div>`)}
        </div>
        ${table(
          'ov',
          entryCols.filter(c => c[0] !== 'race'),
          bad.sort((a, b) => Admin.need(b).open - Admin.need(a).open),
          es.length ? 'Every boat is ready to race.' : 'No boats have entered yet.',
        )}`
  }`,
  );
};

// Page #admin-inbox.
VIEW['admin-inbox'] = () => {
  const l = Admin.inbox();
  return desk(
    'Submissions',
    html`<p>New boats, changed ratings, entries and changes of entry type sent by competitors. Certificate choices, declarations and withdrawals apply to accepted entries by themselves.</p>${PLUG.inboxNote?.()}${
      l.length
        ? html`<ul class="inbox">
              ${l.map((i, n) => {
                const late = i.kind === 'entry' && i.at > L.toMs(i.race.entryBy),
                  hitLock =
                    i.kind === 'boat' &&
                    i.cur &&
                    list('entries').some(
                      e =>
                        e.boatId === i.cur.id &&
                        e.lock?.by === 'deadline' &&
                        i.at <= e.lock.deadline &&
                        i.diff.some(k => k.startsWith('tcc')),
                    );
                if (i.kind === 'cat') {
                  const s = get('seasons', i.sid),
                    fee = s.fees?.[i.cat];
                  return html`<li>
                      <div><b>Entry type: ${i.b.name} ${i.b.sail}</b><p>${s.name}: ${CAT[i.was]} to ${CAT[i.cat]}${fee ? ', ' + L.money(fee, s.currency) : ''}</p><small>From ${i.who || 'a competitor'}</small></div>
                      <div>
                        ${btn('accept', 'Accept', { n }, 'primary')}${btn('decline', 'Decline', { n })}
                      </div>
                    </li>`;
                }
                return html`<li>
                    <div><b>${i.kind === 'boat' ? (i.cur ? 'Boat details' : 'New boat') : 'Entry'}: ${i.b.name} ${i.b.sail}</b><p>${i.kind === 'boat' ? (i.cur ? (i.diff.length ? 'Changed: ' + i.diff.map(k => `${KEY_LABEL[k]} ${/tcc/.test(k) ? L.tcc(currentRating(i.cur)[k]) || 'none' : i.cur[k] || 'empty'} to ${/tcc/.test(k) ? L.tcc(i.b[k]) || 'none' : i.b[k] || 'empty'}`).join('; ') : 'Links this account to the boat on file') : `${i.b.design || ''}, ${i.b.cls}, ${L.byList ? 'rating given' : 'rating'} ${L.tcc(i.b.tcc) || (L.byList ? 'none' : 'missing')}${i.b.tcc2 != null ? ', secondary ' + L.tcc(i.b.tcc2) : ''}`) : `${raceName(i.race)}, ${L.fDay(i.race.date)}. Owner ${i.e.skipper}`}</p><small>From ${i.who || 'a competitor'}, ${L.fDT(i.at)}</small> ${i.kind === 'entry' && PLUG.inboxFee?.(i)} ${late && chip('warn', 'After entries closed')}${i.kind === 'boat' && i.cur && !i.cur.portal && chip('', 'Matches a boat on file by sail number')}${hitLock && chip('warn', 'Sent before a deadline already captured, check that entry')}
                    </div>
                    <div>
                      ${btn('accept', 'Accept', { n }, 'primary')}${i.kind === 'entry' && btn('decline', 'Decline', { n })}
                    </div>
                  </li>`;
              })}
            </ul>`
        : html`<p class="none">Nothing is waiting. New submissions appear here as they arrive.</p>`
    }`,
    l.length > 1 && btn('acceptall', 'Accept all ' + l.length),
  );
};
// Button action "accept" (data-act="accept").
ACT.accept = async (d, el) => {
  el.disabled = true;
  await Store.batch(() => Admin.accept(Admin.inbox()[d.n]));
  toast('Accepted');
};
// Button action "acceptall" (data-act="acceptall").
ACT.acceptall = async (d, el) => {
  const l = Admin.inbox();
  el.disabled = true;
  el.textContent = 'Accepting ' + l.length;
  await Store.batch(async () => {
    for (const i of l) await Admin.accept(i);
  });
  toast(`All ${l.length} accepted`);
};
// Button action "decline" (data-act="decline").
ACT.decline = async d => {
  const i = Admin.inbox()[d.n];
  if (i.kind === 'cat') {
    await Store.batch(async () => Admin.setCat(i.sid, (await Admin.linked(i.uid, i.bid, i.b)).id, i.cat, false));
    toast('Change declined');
    return;
  }
  await Store.batch(async () => {
    if (Admin.boatFor(i.uid, i.e.bid, i.b.sail)?.portal?.uid !== i.uid)
      await Admin.accept({ kind: 'boat', uid: i.uid, bid: i.e.bid, b: i.b });
    await Admin.accept({ ...i, declined: true });
    const id = i.e.raceId + '__' + Admin.boatFor(i.uid, i.e.bid, i.b.sail).id;
    await Store.set('entries', id, {
      ...S.all.entries.get(id),
      status: 'rejected',
      log: note(S.all.entries.get(id), 'Entry declined'),
    });
  });
  toast('Entry declined');
};

/* season and races */
const SSTAT = [
  ['draft', 'Draft, hidden from competitors'],
  ['published', 'Published, entries not open yet'],
  ['open', 'Open for entry'],
  ['closed', 'Closed, results only'],
];
// Page #admin-season.
VIEW['admin-season'] = () => {
  const s = season();
  if (!s) return desk('Season and races', noSeason());
  const races = aRaces(s.id),
    rows = races.filter(
      r => hit(S.f.arq, r.code, r.name, r.from, r.to, SERIES[r.series]) && (!S.f.aseries || r.series === S.f.aseries),
    );
  return desk(
    'Season and races',
    html`<div class="facts">
        <div><b>${s.name}</b> ${chip(s.status === 'open' ? 'ok' : s.status === 'draft' ? 'warn' : '', SSTAT.find(x => x[0] === s.status)[1])}<p>Coastal ${L.money(s.fees.coastal, s.currency)}, offshore ${L.money(s.fees.offshore, s.currency)}, block ${L.money(s.fees.block, s.currency)}, sponsor ${L.money(s.fees.sponsor, s.currency)}. Default deadlines before the start: entry ${span(s.hours.entry)}, rating and certificate ${span(s.hours.rating)}, declarations ${s.hours.decl == null ? 'stay open after the start until you close them' : s.hours.decl < 0 ? `close ${span(-s.hours.decl)} after it` : `close ${span(s.hours.decl)} before it`}.</p>
        </div>
        <div>
          ${btn('open', 'Edit season', { d: 'season', id: s.id })}${btn('open', 'New season', { d: 'season' })}
        </div>
      </div>
  <div class="bar">
        ${search('arq', 'Search races')}${filter('aseries', 'Series', [['', 'All series'], ...Object.entries(SERIES)])}
        <div class="tools">
          ${btn('open', 'Add race', { d: 'race', sid: s.id }, 'primary')}${list('seasons').some(x => x.id !== s.id && aRaces(x.id).length) && btn('open', 'Copy races from another season', { d: 'copyraces', sid: s.id })}${races.some(r => !r.published) && btn('pubraces', 'Publish all races', { sid: s.id })}
        </div>
      </div>
  ${table(
    'ar',
    [
      [
        'code',
        'Race',
        r => btn('open', html`<b>${r.code}</b> ${r.name}`, { d: 'race', id: r.id }, 'text'),
        r => L.raceNo(r.code),
      ],
      ['date', 'Start', r => `${L.fDay(r.date)} ${r.time || ''}`, r => r.date + r.time],
      ['course', 'Course', r => `${route(r) || SERIES[r.series]}${r.miles ? `, ${r.miles} mi` : ''}`, , 1],
      ['w', 'Weight', r => r.weight ?? '', r => r.weight || 0, 1],
      ['e', 'Entries close', r => L.fDT(r.entryBy), r => r.entryBy],
      ['ra', 'Rating deadline', r => L.fDT(r.ratingBy), r => r.ratingBy],
      ['d', 'Declaration', r => L.declText(r), r => r.declBy, 1],
      [
        'n',
        'Entries',
        r => list('entries').filter(e => e.raceId === r.id).length,
        r => list('entries').filter(e => e.raceId === r.id).length,
      ],
      [
        'p',
        'Status',
        r =>
          r.status !== 'scheduled'
            ? chip(r.status === 'cancelled' ? 'bad' : 'warn', r.status[0].toUpperCase() + r.status.slice(1))
            : r.published
              ? chip('ok', 'Published')
              : chip('', 'Hidden'),
      ],
    ],
    rows,
    races.length
      ? 'No race matches that search.'
      : 'No races yet. Add them one at a time, or copy last season and adjust the dates.',
  )}`,
  );
};
// Button action "pubraces" (data-act="pubraces").
ACT.pubraces = async (d, el) => {
  el.disabled = true;
  await Store.many(
    aRaces(d.sid)
      .filter(r => !r.published)
      .map(r => ['races', r.id, { ...r, published: true }]),
  );
  toast('Races published');
};
const span = h => (h && h % 24 === 0 ? `${h / 24} ${h === 24 ? 'day' : 'days'}` : `${h} ${h === 1 ? 'hour' : 'hours'}`);
const lead = (k, label, h) => {
  const d = h && h % 24 === 0;
  return html`<div class="lead">
      ${field(k, label, d ? h / 24 : h, { type: 'number', min: 0, step: 'any', req: 1 })}<select id="d-${k}Unit" name="${k}Unit" aria-label="Unit for ${label}">
        ${opts(
          [
            ['24', 'days'],
            ['1', 'hours'],
          ],
          d ? '24' : '1',
        )}
      </select></div>`;
};
const declLead = h => {
  const n = Math.abs(h || 0),
    d = n && n % 24 === 0;
  return html`<h3>Declarations</h3>
    <div class="grid">
      ${field('declMode', 'Close', h == null ? 'open' : h < 0 ? 'after' : 'before', {
        options: [
          ['open', 'When the race office closes them'],
          ['before', 'At a set time before the start'],
          ['after', 'At a set time after the start'],
        ],
      })}
      <div class="lead">
        ${field('decl', 'Set time', h == null ? '' : d ? n / 24 : n, { type: 'number', min: 0, step: 'any' })}<select id="d-declUnit" name="declUnit" aria-label="Unit for declarations">
          ${opts(
            [
              ['24', 'days'],
              ['1', 'hours'],
            ],
            d ? '24' : '1',
          )}
        </select>
      </div>
    </div>`;
};
// The IRC class an entry falls in for its race, from the season's bands and the rating the race uses now.
const bandOf = e => {
  try {
    return L.ircClass(get('seasons', e.seasonId), e.cls, L.num(Admin.need(e).rs.tcc));
  } catch {
    return '';
  }
};
// Dialog "season": returns its title, body and what Save does.
DLG.season = a => {
  const s = get('seasons', a.id) || {
    year: new Date().getFullYear() + 1,
    status: 'draft',
    currency: 'EUR',
    fees: {},
    hours: { entry: 168, rating: 168, decl: null },
    declaration: [...list('seasons')].sort((x, y) => y.year - x.year)[0]?.declaration || '',
  };
  return {
    title: a.id ? 'Edit season' : 'New season',
    body: html`<div class="grid">
        ${field('name', 'Name', s.name, { req: 1 })}${field('year', 'Year', s.year, { type: 'number', req: 1, min: 2000, max: 2100 })}${field('status', 'Status', s.status, { options: SSTAT })}${field('currency', 'Currency', s.currency, { options: ['EUR', 'GBP'] })}
      </div>
      <h3>Entry fees</h3>
      <div class="grid">
        ${[
          ['coastal', 'Coastal race'],
          ['offshore', 'Offshore race'],
          ['block', 'Block entry'],
          ['sponsor', 'Sponsor entry'],
        ].map(([k, l]) => field(k, l, s.fees[k] ?? '', { type: 'number', min: 0, step: '0.01' }))}
      </div>
      <h3>Default deadlines, before the start of each race</h3>
      <div class="grid">
        ${lead('entry', 'Entry closes', s.hours.entry)}${lead('rating', 'Rating and certificate', s.hours.rating)}
      </div>
      ${declLead(s.hours.decl)}${a.id && html`<p class="sub">Changing these deadlines moves every upcoming race that still uses the old default. Races with their own deadline, or with ratings already captured, stay as they are.</p>`}
      <h3>IRC classes</h3>
      <p class="sub">Each boat's class for a race comes from the rating used for that race. Class 2 is every rating below Class 1. A change here applies to every race of the season straight away.</p>
      <div class="grid">
        ${field('band0', 'Class 0: rating at or above', L.bands(s)[0].toFixed(3), { type: 'number', step: '0.001', min: 0.5, max: 2, req: 1 })}${field('band1', 'Class 1: rating at or above', L.bands(s)[1].toFixed(3), { type: 'number', step: '0.001', min: 0.5, max: 2, req: 1 })}
      </div>
      ${PLUG.seasonForm?.(s)}
      <div class="grid">
        ${field('norUrl', 'Notice of Race link', s.norUrl, { type: 'url', wide: 1 })}${field('declaration', 'Declaration', s.declaration, { area: 8, wide: 1, hint: 'Changing the wording marks a new version. Declarations already signed keep the version they were signed against.' })}
      </div>`,
    save: async v => {
      if (v.declMode !== 'open' && v.decl === '') return 'Give the time for closing declarations.';
      const bands = [L.num(v.band0), L.num(v.band1)];
      if (!(bands[0] > bands[1] && bands[1] > 0)) return 'Class 0 has to start at a higher rating than Class 1.';
      const hours = Object.fromEntries(['entry', 'rating'].map(k => [k, +v[k] * +v[k + 'Unit']]));
      hours.decl = v.declMode === 'open' ? null : +v.decl * +v.declUnit * (v.declMode === 'after' ? -1 : 1);
      const id = a.id || String(v.year) + (get('seasons', String(v.year)) ? '-' + L.uid().slice(0, 3) : '');
      await Store.set('seasons', id, {
        ...s,
        ...PLUG.seasonSave?.(v),
        name: v.name,
        year: +v.year,
        status: v.status,
        currency: v.currency,
        norUrl: v.norUrl,
        bands,
        fees: {
          coastal: L.num(v.coastal) || 0,
          offshore: L.num(v.offshore) || 0,
          block: L.num(v.block) || 0,
          sponsor: L.num(v.sponsor) || 0,
        },
        hours,
        declaration: v.declaration,
        declVer: (s.declVer || 0) + (v.declaration !== s.declaration || !s.declVer ? 1 : 0),
      });
      S.season = id;
      const moved = [];
      if (a.id)
        for (const r of aRaces(id)) {
          // races still on the old default follow the new one
          if (L.start(r) <= now()) continue;
          const old = deadlines(r, s.hours),
            neu = deadlines(r, hours),
            locked = list('entries').some(e => e.raceId === r.id && e.lock),
            p = {};
          for (const k in old) if (r[k] === old[k] && neu[k] !== old[k] && !(locked && k === 'ratingBy')) p[k] = neu[k];
          if (Object.keys(p).length) moved.push(['races', r.id, { ...r, ...p }]);
        }
      await Store.many(moved);
      const n = moved.length;
      toast(n ? `Season saved, deadlines moved for ${n} ${n === 1 ? 'race' : 'races'}` : 'Season saved');
    },
  };
};
const deadlines = (r, h) => {
  const st = r.date + 'T' + (r.time || '09:00');
  return {
    entryBy: L.shiftHours(st, -h.entry),
    ratingBy: L.shiftHours(st, -h.rating),
    declBy: h.decl == null ? '' : L.shiftHours(st, -h.decl),
  };
};
// Dialog "race": returns its title, body and what Save does.
DLG.race = a => {
  const r = get('races', a.id) || { seasonId: a.sid, series: 'O', status: 'scheduled' },
    s = get('seasons', r.seasonId),
    n = a.id && list('entries').filter(e => e.raceId === a.id),
    locked = n && n.some(e => e.lock);
  return {
    title: a.id ? raceName(r) : 'Add race',
    extra: a.id && !n.length && btn('delrace', 'Delete', { id: a.id }, 'text bad'),
    body: html`<div class="grid">
        ${field('code', 'Race code', r.code, { req: 1, hint: 'Same as in Sailwave, such as 06O1' })}${field('name', 'Name', r.name, { req: 1 })}${field('series', 'Series', r.series, { options: Object.entries(SERIES) })}${field(
          'status',
          'Status',
          r.status,
          {
            options: [
              ['scheduled', 'Scheduled'],
              ['postponed', 'Postponed'],
              ['cancelled', 'Cancelled'],
            ],
          },
        )}${field('date', 'Date', r.date, { type: 'date', req: 1 })}${field('time', 'First warning', r.time, { type: 'time' })}${field('from', 'From', r.from)}${field('to', 'To', r.to)}${field('miles', 'Distance, miles', r.miles, { type: 'number', min: 0, step: '0.1' })}${field('weight', 'Points weighting', r.weight, { type: 'number', min: 0, step: '0.05' })}${field('fee', 'Fee for this race', r.fee, { type: 'number', min: 0, step: '0.01', hint: 'Leave empty to use the season fee' })}${!PLUG.raceDocs && field('siUrl', 'Sailing Instructions link', r.siUrl, { type: 'url' })}
      </div>
      ${PLUG.raceDocs?.(r)}<h3>Deadlines, Irish and UK time</h3>
      <p>Leave empty to use the season defaults.${s.hours.decl == null ? ' Declarations then stay open until you close them.' : ''}</p>${locked && html`<p class="note">Ratings have been captured for this race. Moving the rating deadline does not change them.</p>`}
      <div class="grid three">
        ${field('entryBy', 'Entries close', r.entryBy, { type: 'datetime-local' })}${field('ratingBy', 'Rating and certificate', r.ratingBy, { type: 'datetime-local' })}${field('declBy', 'Declarations close', r.declBy, { type: 'datetime-local' })}${PLUG.raceForm?.(r, s)}
      </div>
      ${field('notes', 'Notes for competitors', r.notes, { area: 3, wide: 1 })}${check('declClosed', 'Declarations closed: competitors can no longer sign for this race', r.declClosed)}${check('published', 'Show this race to competitors', r.published)}`,
    save: async v => {
      const k = L.raceKey(v.code) || v.code,
        id = a.id || r.seasonId + '-' + L.slug(k);
      if (!a.id && get('races', id)) return 'That race code is already in this season.';
      const moved =
          a.id &&
          (v.date !== r.date || v.time !== (r.time || '')) &&
          v.entryBy === r.entryBy &&
          v.ratingBy === r.ratingBy &&
          v.declBy === r.declBy,
        d = deadlines(v, s.hours);
      await Store.set('races', id, {
        ...r,
        ...v,
        fee: L.num(v.fee),
        miles: L.num(v.miles),
        weight: L.num(v.weight),
        entryBy: moved ? d.entryBy : v.entryBy || d.entryBy,
        ratingBy: moved ? d.ratingBy : v.ratingBy || d.ratingBy,
        declBy: moved ? d.declBy : v.declBy || d.declBy,
        declClosed: !!v.declClosed,
        published: !!v.published,
        crewBy: moved && v.crewBy === (r.crewBy || '') ? '' : v.crewBy,
      });
      PLUG.raceSaved?.(r, v);
      toast(moved ? 'Race saved, deadlines moved with it' : 'Race saved');
    },
  };
};
// Button action "delrace" (data-act="delrace").
ACT.delrace = async (d, el) => {
  if (!twice(el, 'Press again to delete')) return;
  await Store.del('races', d.id);
  $('#dlg').close();
  toast('Race deleted');
};
// Dialog "copyraces": returns its title, body and what Save does.
DLG.copyraces = a => {
  const to = get('seasons', a.sid),
    from = list('seasons')
      .filter(x => x.id !== a.sid && aRaces(x.id).length)
      .sort((x, y) => y.year - x.year);
  return {
    title: 'Copy races',
    cta: 'Copy as hidden races',
    body: html`<p>Races keep their weekday, moved to the same week of ${to.year}. They stay hidden until you check and publish them.</p>
      <div class="grid">
        ${field('from', 'Copy from', from[0].id, { options: from.map(x => [x.id, x.name]) })}
      </div>`,
    save: async v => {
      const f = get('seasons', v.from),
        days = Math.round((Date.UTC(to.year, 0, 1) - Date.UTC(f.year, 0, 1)) / 864e5 / 7) * 7;
      const made = [];
      for (const r of aRaces(v.from)) {
        const id = a.sid + '-' + L.slug(L.raceKey(r.code) || r.code);
        if (get('races', id)) continue;
        const x = {
          ...r,
          seasonId: a.sid,
          date: L.shiftDays(r.date, days),
          status: 'scheduled',
          published: false,
          declClosed: false,
          siUrl: '',
          notes: '',
          crewBy: '',
        };
        made.push(['races', id, { ...x, ...deadlines(x, to.hours) }]);
      }
      await Store.many(made);
      toast(`${made.length} races copied`);
    },
  };
};

/* entries */
VIEW['admin-entries'] = () => {
  const s = season();
  if (!s) return desk('Entries', noSeason());
  const races = aRaces(s.id);
  if (S.f.erace == null) S.f.erace = nextRace(races)?.id || '';
  const rows = Admin.entries(
    e => e.seasonId === s.id && (!S.f.erace || e.raceId === S.f.erace) && (!S.f.ecls || e.cls === S.f.ecls),
  ).filter(e => {
    const b = get('boats', e.boatId) || {},
      m = Admin.need(e),
      f = S.f.eneed;
    return (
      (!S.f.est || e.status === S.f.est) &&
      hit(S.f.eq, b.name, b.sail, b.club, skipperOf(e).name) &&
      (!f || (L.active(e) && (f === 'any' ? m.open : f === 'none' ? !m.open : ['bad', 'warn'].includes(m[f]?.[0]))))
    );
  });
  return desk(
    'Entries',
    html`<div class="bar">
        ${filter('erace', 'Race', [['', 'All races'], ...races.map(r => [r.id, `${r.code} ${L.fDay(r.date)}`])])}${filter('ecls', 'Class', [['', 'All classes'], ...CLASSES])}${filter('est', 'Entry', [['', 'Any status'], ...Object.entries(L.entryStatus).filter(x => x[0] !== 'pending')])}${filter('eneed', 'Outstanding', [['', 'Everything'], ['any', 'Anything outstanding'], ['rating', 'Rating'], ['cert', 'Certificate'], ['decl', 'Declaration'], ...(PLUG.steps ? [['crew', 'Crew list']] : []), ['fee', 'Fee'], ['none', 'Ready to race']])}${search('eq', 'Search')}
      </div>
      <p class="count">${rows.length} ${rows.length === 1 ? 'entry' : 'entries'}</p>
  ${table(
    'ae',
    entryCols.filter(c => !S.f.erace || c[0] !== 'race'),
    rows,
    'No entries match.',
  )}`,
    html`${races.length > 0 && btn('open', 'Add entries', { d: 'addentries', rid: S.f.erace || '' }, 'primary')}${rows.length > 0 && btn('csventries', 'Export for Sailwave')}${S.f.erace && rows.length > 0 && PLUG.raceTools?.(S.f.erace)}`,
  );
};
// Dialog "addentries": returns its title, body and what Save does.
DLG.addentries = a => {
  const s = season(),
    races = aRaces(s.id),
    bs = list('boats').sort((x, y) => x.name.localeCompare(y.name));
  if (!bs.length) return { title: 'Add entries', body: html`<p>Add boats first, on the Boats page.</p>` };
  return {
    title: 'Add entries',
    cta: 'Add entries',
    body: html`<div class="grid">
        ${field('race', 'Race', a.rid || nextRace(races)?.id, { options: races.map(r => [r.id, `${raceName(r)}, ${L.fDay(r.date)}`]) })}
      </div>
      <fieldset>
        <legend>Boats</legend>
        <div class="picks">
          ${bs.map(b => check('boats', html`<b>${b.name}</b> ${b.sail}`, false, b.id))}
        </div>
      </fieldset>`,
    save: async (v, fd) => {
      const ids = fd.getAll('boats');
      if (!ids.length) return 'Choose at least one boat.';
      const made = [];
      for (const bid of ids) {
        const id = v.race + '__' + bid,
          b = get('boats', bid);
        if (get('entries', id)) continue;
        made.push([
          'entries',
          id,
          {
            raceId: v.race,
            seasonId: s.id,
            boatId: bid,
            cls: b.cls,
            skipperId: b.skipperId || '',
            status: 'accepted',
            certs: [],
            decl: null,
            log: note(null, 'Entry added by the race office'),
          },
        ]);
      }
      await Store.many(made);
      const n = made.length;
      toast(`${n} ${n === 1 ? 'entry' : 'entries'} added${ids.length > n ? `, ${ids.length - n} already there` : ''}`);
    },
  };
};
// Dialog "entry": returns its title, body and what Save does.
DLG.entry = a => {
  const base = get('entries', a.id),
    e = Admin.full(base),
    r = get('races', e.raceId),
    b = get('boats', e.boatId) || {},
    m = Admin.need(e),
    c = currentRating(b),
    passed = now() >= L.toMs(r.ratingBy),
    t = now();
  const said = L.latest(e.certs, Infinity);
  return {
    title: `${b.name}, ${raceName(r)}`,
    extra: btn('delentry', 'Delete', { id: a.id }, 'text bad'),
    body: html`<dl class="need">
        ${[['Rating', m.rating], ['Certificate', m.cert], ['Declaration', m.decl], ...(m.crew ? [['Crew list', m.crew]] : []), ...(PLUG.officeDay ? [['Race day', PLUG.officeDay(e, r)]] : []), ['Fee', m.fee]].map(([l, s]) => html`<div><dt>${l}</dt><dd>${chip(...s)}</dd></div>`)}
      </dl>
  <div class="grid">
        ${field('status', 'Entry status', base.status, { options: Object.entries(L.entryStatus) })}${field('cls', 'Class', e.cls, { options: classOptions(e.cls) })}${field(
          'skipperId',
          'Owner',
          e.skipperId,
          {
            options: [
              ['', 'Not set'],
              ...list('skippers')
                .sort((x, y) => x.name.localeCompare(y.name))
                .map(x => [x.id, x.name]),
            ],
          },
        )}
      </div>
  <h3>Certificate and rating</h3>${PLUG.entryRating?.(e, r, b) || html`<p>On file now: primary ${L.tcc(c.tcc) || 'none'}, secondary ${L.tcc(c.tcc2) || 'none'}. Deadline ${L.fDT(r.ratingBy)}.</p>`}
  ${
    !passed &&
    html`<div class="grid">
          ${field('cert', 'Owner is using', said?.v || '', {
            options: [
              ['', 'Not said'],
              ['primary', 'Primary certificate'],
              ['secondary', 'Secondary certificate'],
            ],
          })}
        </div>`
  }
  ${
    passed || L.byList
      ? html`${
          L.byList &&
          html`<details class="over" ${e.lock?.by === 'office' || (passed && !e.lock) ? raw('open') : ''}>
              <summary>${e.lock?.by === 'office' ? 'Change the override' : 'Set the rating yourself'}</summary>`
        }
          <div class="grid">
            ${field('otcc', 'Rating for this race', e.lock ? L.tcc(e.lock.tcc) : '', { type: 'number', step: '0.001', min: 0.3, max: 3 })}${field(
              'ocert',
              'Certificate',
              e.lock?.cert || m.rs.cert,
              {
                options: [
                  ['primary', 'Primary'],
                  ['secondary', 'Secondary'],
                ],
              },
            )}${field('why', L.byList ? 'Reason' : 'Reason for a change after the deadline', '', { wide: 1 })}
          </div>
          ${
            L.byList &&
            html`<p class="sub">Your rating stays, whatever a later look-up finds.</p>${e.lock?.by === 'office' && btn('relook', 'Use the list instead', { id: a.id })}
              </details>`
          }`
      : ''
  }
  <h3>Declaration</h3>${
    e.decl
      ? html`<p>Signed by <b>${e.decl.name}</b>, ${L.fDT(e.decl.at)}${e.decl.by === 'portal' ? ', through the portal' : `, recorded by the race office (${e.decl.how})`}. Wording version ${e.decl.ver}.</p>`
      : html`<p>If the owner signed on paper or by email, record it here.</p>
      <div class="grid">
        ${field('dname', 'Signed by', '')}${field('how', 'How it was received', 'Paper', { options: ['Paper', 'Email', 'Entry form'] })}
      </div>`
  }
  ${field('note', 'Note to the competitor', e.note, { area: 2, wide: 1 })}
      <details>
        <summary>History</summary>
        <ul class="log">
          ${[...(e.log || [])].reverse().map(l => html`<li>${L.fDT(l.at)}: ${l.msg}</li>`)}
        </ul>
      </details>`,
    save: async v => {
      const p = { status: v.status, cls: v.cls, skipperId: v.skipperId, note: v.note };
      let log = base,
        say = x => (log = { log: note(log, x) });
      if (v.status !== base.status) say('Status set to ' + L.entryStatus[v.status]);
      if (!passed && now() >= L.toMs(r.ratingBy))
        return 'The rating deadline passed while this was open. Close it and open it again.';
      if (!passed && v.cert && v.cert !== said?.v) {
        p.certs = [...(base.certs || []), { v: v.cert, at: now(), by: 'office' }];
        say(`${v.cert === 'secondary' ? 'Secondary' : 'Primary'} certificate recorded`);
      }
      if (passed || L.byList) {
        const n = L.num(v.otcc);
        if (n != null && (n !== e.lock?.tcc || v.ocert !== e.lock?.cert)) {
          if (!v.why)
            return L.byList
              ? 'Give a reason for setting the rating yourself.'
              : 'Give a reason for changing the rating after the deadline.';
          p.lock = { tcc: n, cert: v.ocert, at: now(), deadline: L.toMs(r.ratingBy), by: 'office', why: v.why };
          say(`Rating set to ${L.tcc(n)} (${v.ocert}) by the race office: ${v.why}`);
        }
      }
      if (v.dname) {
        p.decl = { name: v.dname, at: now(), how: v.how, by: 'office', ver: get('seasons', e.seasonId).declVer || 1 };
        say(`Declaration by ${v.dname} recorded (${v.how})`);
      }
      await Store.patch('entries', a.id, { ...p, log: log.log || [] });
      toast('Entry saved');
    },
  };
};
// Button action "delentry" (data-act="delentry").
ACT.delentry = async (d, el) => {
  if (!twice(el, 'Press again to delete')) return;
  await Store.del('entries', d.id);
  $('#dlg').close();
  toast('Entry deleted');
};
// Button action "csventries" (data-act="csventries").
ACT.csventries = () => {
  const s = season(),
    r = get('races', S.f.erace),
    es = Admin.entries(e => e.seasonId === s.id && (!r || e.raceId === r.id)).filter(L.active),
    seen = new Set(),
    rows = [];
  for (const e of es) {
    const b = get('boats', e.boatId);
    if (!b || (!r && seen.has(b.id))) continue;
    seen.add(b.id);
    const t = r ? Admin.need(e).rs.tcc : L.byList ? L.listed(b, e.cls, 'primary') : currentRating(b).tcc;
    rows.push([
      e.cls,
      b.name,
      b.sail,
      b.design,
      b.club,
      skipperOf(e).name,
      L.tcc(t),
      L.ircClass(s, e.cls, L.num(t)) || '',
    ]);
  }
  return save(
    `isora-${r ? L.slug(r.code) : s.year}-sailwave.csv`,
    L.csv([['Fleet', 'Boat', 'SailNo', 'Division', 'Club', 'HelmName', 'Rating', 'Class'], ...rows]),
    'Sailwave competitor list',
  );
};

/* fees */
VIEW['admin-fees'] = () => {
  const s = season();
  if (!s) return desk('Fees', noSeason());
  const ids = [
    ...new Set([
      ...list('entries')
        .filter(e => e.seasonId === s.id)
        .map(e => e.boatId),
      ...list('accounts')
        .filter(a => a.id.startsWith(s.id + '__'))
        .map(a => a.id.split('__')[1]),
    ]),
  ];
  const all = ids.map(b => Admin.account(s.id, b)),
    rows = all.filter(
      a =>
        hit(S.f.fq, boatName(a.bid), get('boats', a.bid)?.sail) &&
        (!S.f.fst || (S.f.fst === 'due' ? a.paid < a.due : a.paid >= a.due)),
    ),
    sum = k => all.reduce((t, a) => t + a[k], 0);
  return desk(
    'Fees',
    html`${PLUG.feesTop?.(s)}
      <div class="figs">
        ${[
          [L.money(sum('due'), s.currency), 'due in all'],
          [L.money(sum('paid'), s.currency), 'received'],
          [all.filter(a => a.paid < a.due).length, 'boats still to pay'],
        ].map(([n, l]) => html`<div><b>${n}</b>${l}</div>`)}
      </div>
      <div class="bar">
        ${search('fq', 'Search boats')}${filter('fst', 'Payment', [
          ['', 'All'],
          ['due', 'Still to pay'],
          ['paid', 'Paid'],
        ])}
      </div>
  ${table(
    'fees',
    [
      [
        'b',
        'Boat',
        a =>
          btn(
            'open',
            html`<b>${boatName(a.bid)}</b> ${get('boats', a.bid)?.sail}`,
            { d: 'account', sid: s.id, bid: a.bid },
            'text',
          ),
      ],
      [
        'c',
        'Entry type',
        a => html`${CAT[a.cat]}${a.capped && html` <span class="sub">capped at the block fee</span>`}`,
      ],
      ['r', 'Races', a => a.races.length, a => a.races.length, 1],
      ['d', 'Due', a => L.money(a.due, s.currency), a => a.due],
      ['p', 'Paid', a => L.money(a.paid, s.currency), a => a.paid],
      [
        's',
        'Balance',
        a =>
          a.refund
            ? chip('bad', L.money(a.refund, s.currency) + ' refund due')
            : a.paid >= a.due
              ? chip('ok', a.paid > a.due ? L.money(a.paid - a.due, s.currency) + ' over' : 'Settled')
              : chip('warn', L.money(a.due - a.paid, s.currency) + ' due'),
        a => a.due - a.paid,
      ],
    ],
    rows,
    'No boats have entered this season yet.',
  )}${PLUG.feesExtra?.(s)}`,
  );
};
// Dialog "account": returns its title, body and what Save does.
DLG.account = d => {
  const s = get('seasons', d.sid),
    a = Admin.account(d.sid, d.bid);
  return {
    title: `${boatName(d.bid)}, ${s.name} fees`,
    body: html`<div class="grid">
        ${field('cat', 'Entry type', a.cat, {
          options: [
            ['single', 'Per race'],
            ['block', 'Block entry'],
            ['sponsor', 'Sponsor entry'],
          ],
        })}
      </div>
      <p>${a.races.length} ${a.races.length === 1 ? 'race' : 'races'}, ${L.money(a.due, s.currency)} due, ${L.money(a.paid, s.currency)} received.</p>${
        (a.payments || []).length > 0 &&
        html`<ul class="log">
          ${a.payments.map(p => html`<li>${L.fFull(p.date)}: ${L.money(p.amt, s.currency)}, ${p.method}${p.ref ? ', ' + p.ref : ''}</li>`)}
        </ul>`
      }${PLUG.onlineList?.(d.sid, d.bid)}<h3>Record a payment</h3>
      <div class="grid">
        ${field('amt', 'Amount', '', { type: 'number', step: '0.01', hint: 'Use a minus figure for a refund' })}${field('date', 'Date', L.toLocal(now()).slice(0, 10), { type: 'date' })}${field('method', 'Method', 'PayPal', { options: ['PayPal', 'Card', 'Bank transfer', 'Cash', 'Other'] })}${field('ref', 'Reference')}
      </div>`,
    save: async v => {
      const n = L.num(v.amt),
        b = get('boats', d.bid)?.portal,
        asked = b && get('portal', b.uid)?.cats?.[d.sid + '_' + b.bid];
      await Store.set('accounts', a.id, {
        cat: v.cat,
        ...(v.cat !== a.cat && asked ? { asked } : a.asked && { asked: a.asked }),
        payments: [...(a.payments || []), ...(n ? [{ amt: n, date: v.date, method: v.method, ref: v.ref }] : [])],
      });
      toast(n ? 'Payment recorded' : 'Saved');
    },
  };
};

/* boats, skippers, clubs */
const rateOf = (b, cert = 'primary') =>
  L.byList ? L.listed(b, b.cls, cert) : currentRating(b)[cert === 'secondary' ? 'tcc2' : 'tcc'];
// Page #admin-boats.
VIEW['admin-boats'] = () => {
  const rows = list('boats').filter(
    b =>
      hit(S.f.bq, b.name, b.sail, b.design, b.club, get('skippers', b.skipperId)?.name) &&
      (!S.f.bcls || b.cls === S.f.bcls) &&
      (!S.f.brat || (S.f.brat === 'none' ? rateOf(b) == null : rateOf(b, 'secondary') != null)),
  );
  return desk(
    'Boats',
    html`<div class="bar">
        ${search('bq', 'Search boat, sail number, design, club or owner')}${filter('bcls', 'Class', [['', 'All classes'], ...CLASSES])}${filter(
          'brat',
          'Ratings',
          [
            ['', 'All'],
            ['none', L.byList ? 'No rating from the list' : 'No rating on file'],
            ['two', 'Has a secondary certificate'],
          ],
        )}
      </div>
      <p class="count">${rows.length} ${rows.length === 1 ? 'boat' : 'boats'}</p>
  ${PLUG.lists?.()}${table(
    'boats',
    [
      ['n', 'Boat', b => btn('open', html`<b>${b.name}</b>`, { d: 'boat', id: b.id }, 'text')],
      ['s', 'Sail number', b => b.sail],
      ['d', 'Design', b => b.design, , 1],
      ['c', 'Class', b => b.cls],
      ['cl', 'Club', b => b.club, , 1],
      ['sk', 'Owner', b => get('skippers', b.skipperId)?.name],
      [
        'p',
        'Primary',
        b => L.tcc(rateOf(b)) || (b.list ? chip('bad', L.LOOK[b.list.st] || L.LOOK.nocert) : chip('warn', 'None')),
        b => rateOf(b) || 0,
      ],
      ['r2', 'Secondary', b => L.tcc(rateOf(b, 'secondary')), b => rateOf(b, 'secondary') || 0],
    ],
    [...rows].sort((a, b) => a.name.localeCompare(b.name)),
    list('boats').length ? 'No boat matches.' : 'No boats yet. Add one, or import a list on the Sailwave results page.',
  )}`,
    btn('open', 'Add boat', { d: 'boat' }, 'primary'),
  );
};
// Dialog "boat": returns its title, body and what Save does.
DLG.boat = a => {
  const b = get('boats', a.id) || {},
    used = a.id && list('entries').some(e => e.boatId === a.id);
  return {
    title: a.id ? b.name : 'Add boat',
    extra: a.id && !used && btn('del', 'Delete', { c: 'boats', id: a.id }, 'text bad'),
    body: html`${boatFields(
      { ...b, ...currentRating(b) },
      list('clubs').map(c => c.name),
    )}
      <div class="grid">
        ${field('skipperId', 'Owner', b.skipperId, {
          options: [
            ['', 'Not set'],
            ...list('skippers')
              .sort((x, y) => x.name.localeCompare(y.name))
              .map(x => [x.id, x.name]),
          ],
        })}
      </div>
      ${PLUG.boatRating?.(b)}${
        (b.ratings || []).length > 0 &&
        html`<h3>${L.byList ? 'Ratings the owner gave' : 'Rating history'}</h3>${!L.byList && html`<p>Each race uses the last rating recorded at or before its deadline.</p>`}
        <ul class="log">
          ${[...b.ratings].reverse().map(r => html`<li>${L.fFull(L.toLocal(r.at))} ${L.toLocal(r.at).slice(11)}: primary ${L.tcc(r.p) || 'none'}, secondary ${L.tcc(r.s) || 'none'} (${r.src})</li>`)}
        </ul>`
      }`,
    save: async v => {
      const { tcc, tcc2, ...x } = readBoat(v),
        dup = list('boats').find(o => o.id !== a.id && L.normSail(o.sail) === L.normSail(v.sail));
      if (dup) return `${dup.name} already has that sail number.`;
      await Store.set('boats', a.id || L.uid(), { ...b, ...x, ratings: addRating(b, tcc, tcc2, now(), 'race office') });
      toast('Boat saved');
    },
  };
};
// Page #admin-skippers.
VIEW['admin-skippers'] = () => {
  const rows = list('skippers').filter(s => hit(S.f.kq, s.name, s.email, s.club, s.mobile));
  return desk(
    'Owners',
    html`<div class="bar">
        ${search('kq', 'Search name, email or phone')}
      </div>
      <p class="count">${rows.length} ${rows.length === 1 ? 'owner' : 'owners'}</p>${table(
        'sk',
        [
          ['n', 'Owner', s => btn('open', html`<b>${s.name}</b>`, { d: 'skipper', id: s.id }, 'text')],
          [
            'b',
            'Boats',
            s =>
              list('boats')
                .filter(b => b.skipperId === s.id)
                .map(b => b.name)
                .join(', '),
          ],
          ['c', 'Club', s => s.club, , 1],
          ['e', 'Email', s => s.email],
          ['m', 'Mobile', s => s.mobile],
          ['sh', 'Shore contact', s => [s.shoreName, s.shorePhone].filter(Boolean).join(', ')],
        ],
        [...rows].sort((a, b) => a.name.localeCompare(b.name)),
        'No owners match.',
      )}`,
    btn('open', 'Add owner', { d: 'skipper' }, 'primary'),
  );
};
// Dialog "skipper": returns its title, body and what Save does.
DLG.skipper = a => {
  const s = get('skippers', a.id) || {},
    used = a.id && (list('boats').some(b => b.skipperId === a.id) || list('entries').some(e => e.skipperId === a.id));
  return {
    title: a.id ? s.name : 'Add owner',
    extra: a.id && !used && btn('del', 'Delete', { c: 'skippers', id: a.id }, 'text bad'),
    body: html`<div class="grid">
        ${field('name', 'Full name', s.name, { req: 1 })}${clubField(
          s.club,
          list('clubs').map(c => c.name),
        )}${field('email', 'Email', s.email, { type: 'email' })}${field('mobile', 'Mobile', s.mobile, { type: 'tel' })}${field('address', 'Postal address', s.address, { area: 2, wide: 1 })}
      </div>
      <h3>Shore contact</h3>
      <div class="grid">
        ${field('shoreName', 'Name', s.shoreName)}${field('shoreRel', 'Relationship', s.shoreRel, { options: REL })}${field('shorePhone', 'Phone', s.shorePhone, { type: 'tel' })}${field('shoreEmail', 'Email', s.shoreEmail, { type: 'email' })}
      </div>`,
    save: async v => {
      await Store.set('skippers', a.id || L.uid(), { ...s, ...v });
      toast('Owner saved');
    },
  };
};
// Page #admin-clubs.
VIEW['admin-clubs'] = () => {
  const rows = list('clubs').filter(c => hit(S.f.cq, c.name, c.short, c.place));
  return desk(
    'Clubs',
    html`<div class="bar">
        ${search('cq', 'Search clubs')}
      </div>
      ${table(
        'clubs',
        [
          ['n', 'Club', c => btn('open', html`<b>${c.name}</b>`, { d: 'club', id: c.id }, 'text')],
          ['s', 'Short name', c => c.short],
          ['p', 'Country', c => c.place],
          [
            'b',
            'Boats',
            c => list('boats').filter(b => b.club === c.name).length,
            c => list('boats').filter(b => b.club === c.name).length,
          ],
          ['w', 'Website', c => web(c.url) && html`<a href="${web(c.url)}">${c.url.replace(/^https:\/\//, '')}</a>`],
        ],
        [...rows].sort((a, b) => a.name.localeCompare(b.name)),
        'No clubs match.',
      )}`,
    btn('open', 'Add club', { d: 'club' }, 'primary'),
  );
};
// Dialog "club": returns its title, body and what Save does.
DLG.club = a => {
  const c = get('clubs', a.id) || {};
  return {
    title: a.id ? c.name : 'Add club',
    extra:
      a.id && !list('boats').some(b => b.club === c.name) && btn('del', 'Delete', { c: 'clubs', id: a.id }, 'text bad'),
    body: html`<div class="grid">
        ${field('name', 'Name', c.name, { req: 1 })}${field('short', 'Short name', c.short, { hint: 'As Sailwave may show it, such as CHPSC' })}${field('place', 'Country', c.place, { options: ['', 'Ireland', 'Northern Ireland', 'Wales', 'England', 'Isle of Man', 'Scotland', 'Other'] })}${field('url', 'Website', c.url, { type: 'url', hint: 'Starts with https://' })}
      </div>`,
    save: async v => {
      await Store.many([
        ['clubs', a.id || L.slug(v.name), { ...c, ...v }],
        ...(a.id && c.name !== v.name
          ? list('boats')
              .filter(b => b.club === c.name)
              .map(b => ['boats', b.id, { ...b, club: v.name }])
          : []),
      ]);
      toast('Club saved');
    },
  };
};
// Button action "del" (data-act="del").
ACT.del = async (d, el) => {
  if (!twice(el, 'Press again to delete')) return;
  await Store.del(d.c, d.id);
  $('#dlg').close();
  toast('Deleted');
};
const clubName = t =>
  list('clubs').find(c => L.sameName(c.name, t) || (c.short && L.sameName(c.short, t)))?.name || t || '';

/* ---------- Sailwave: read, review, save as draft, publish ---------- */
Admin.pubDoc = w => {
  const { id, source, at, ...d } = w;
  return d;
};
Admin.isPublished = (pid, w) => {
  const { id, ...p } = get('public', pid) || {};
  return L.canon(p) === L.canon(Admin.pubDoc(w));
};
Admin.findBoat = sail => {
  const k = L.normSail(sail),
    all = list('boats'),
    exact = all.find(b => L.normSail(b.sail) === k);
  if (exact) return exact;
  const tail = x => L.normSail(x).replace(/^(GBR|IRL|FRA|NED|GER|BEL|USA)/, ''),
    near = all.filter(b => tail(b.sail) === tail(k));
  return near.length === 1 ? near[0] : null;
};
Admin.read = (text, name) => {
  const p = L.parseSailwave(text, name),
    s = season(),
    races = aRaces(s.id);
  if (!p.kind || (p.kind === 'page' && !p.races.length && !p.standings.length)) return null;
  p.source = name;
  p.provisional = !/final/i.test(p.note);
  for (const r of p.races) {
    const m =
      races.find(x => r.key && L.raceKey(x.code) === r.key) || (r.no && races.find(x => L.raceNo(x.code) === r.no));
    r.raceId = m?.id || '';
  }
  p.boats = L.boatsIn(p).map(b => {
    const m = Admin.findBoat(b.sail);
    return { ...b, to: m ? m.id : 'new' };
  });
  return p;
};
Admin.warnings = p => {
  const w = [],
    used = {};
  for (const r of p.races) {
    const race = get('races', r.raceId);
    if (!race) {
      if (r.raceId !== 'skip')
        w.push([r.label, 'does not match a race in this season. Choose one below or it will be left out.']);
      continue;
    }
    if (used[race.id]) w.push([r.label, `goes to the same race as ${used[race.id]}.`]);
    used[race.id] = r.label;
    if (r.date && r.date !== race.date)
      w.push([race.code, `is dated ${L.fFull(r.date)} in Sailwave and ${L.fFull(race.date)} in the schedule.`]);
    const es = Admin.entries(e => e.raceId === race.id).filter(L.active),
      seen = new Set();
    for (const t of r.tables) {
      const ix = L.columns(t.cols),
        here = new Set();
      for (const { c } of t.rows) {
        const k = L.normSail(c[ix.sail]),
          b = p.boats.find(x => x.key === k),
          bid = b?.to;
        if (here.has(k)) w.push([race.code, `${c[ix.sail]} appears twice in ${t.title}.`]);
        here.add(k);
        if (!es.length) continue;
        seen.add(bid);
        const e = es.find(x => x.boatId === bid),
          n = ix.rating != null ? L.num(c[ix.rating]) : null;
        if (!e) {
          if (!/DNC/.test(c.join(' '))) w.push([race.code, `${c[ix.boat] || c[ix.sail]} has a result but no entry.`]);
        } else {
          const rs = Admin.need(e).rs;
          if (n != null && rs.tcc != null && Math.abs(n - rs.tcc) > 0.0005)
            w.push([
              race.code,
              `${boatName(e.boatId)} was scored on ${L.tcc(n)}, but ${L.tcc(rs.tcc)} (${rs.cert}) ${rs.locked ? 'was captured' : 'is on file'}.`,
            ]);
        }
      }
    }
    for (const e of es)
      if (!seen.has(e.boatId)) w.push([race.code, `${boatName(e.boatId)} entered but is not in the results.`]);
  }
  return w;
};
// Page #admin-results.
VIEW['admin-results'] = () => {
  const s = season();
  if (!s) return desk('Sailwave results', noSeason());
  const p = S.imp;
  if (p) return review(p);
  const races = aRaces(s.id),
    st = list('standings').filter(x => x.seasonId === s.id),
    sets = [
      ...st.map(w => ({ w, pid: 's_' + w.id, c: 'standings', name: w.title, d: '' })),
      ...races
        .filter(r => get('results', r.id))
        .map(r => ({ w: get('results', r.id), pid: 'r_' + r.id, c: 'results', name: raceName(r), d: r.date })),
    ];
  return desk(
    'Sailwave results',
    html`<div class="drop" id="drop">
        <div>
          <h2>Import from Sailwave</h2>
          <p>Use the results page Sailwave publishes (.htm), or a CSV export of a race, a series or a competitor list. You check everything before it is saved, and nothing reaches competitors until you publish it.</p>
        </div>
        <div><label class="filebtn"><input type="file" id="swfile" accept=".htm,.html,.csv,.txt" data-act-change="swfile"><span>Choose a file</span></label>${btn('open', 'Paste instead', { d: 'paste' })}
        </div>
      </div>
  <h2>Result sets for ${s.name}</h2>${table(
    'sets',
    [
      ['n', 'Set', x => html`<b>${x.name}</b>`],
      ['d', 'Race date', x => x.d && L.fDay(x.d), x => x.d],
      [
        'b',
        'Boats',
        x => x.w.tables.reduce((n, t) => n + t.rows.length, 0),
        x => x.w.tables.reduce((n, t) => n + t.rows.length, 0),
      ],
      ['i', 'Imported', x => html`${L.fDT(x.w.at)} <span class="sub">${x.w.source}</span>`, x => x.w.at],
      ['k', 'Standing', x => btn('provis', x.w.provisional ? 'Provisional' : 'Final', { c: x.c, id: x.w.id }, 'text')],
      [
        'p',
        'Status',
        x =>
          Admin.isPublished(x.pid, x.w)
            ? chip('ok', 'Published')
            : get('public', x.pid)
              ? chip('warn', 'Changed since publishing')
              : chip('warn', 'Draft'),
      ],
      [
        'a',
        '',
        x =>
          html`${!Admin.isPublished(x.pid, x.w) && btn('pubset', 'Publish', { c: x.c, id: x.w.id, pid: x.pid }, 'primary')}${get('public', x.pid) ? btn('unpub', 'Take down', { pid: x.pid }) : btn('delset', 'Delete', { c: x.c, id: x.w.id })}`,
      ],
    ],
    sets,
    'No results have been imported for this season.',
  )}`,
    sets.some(x => !Admin.isPublished(x.pid, x.w)) && btn('puball', 'Publish all drafts', {}, 'primary'),
  );
};
const review = p => {
  const s = season(),
    races = aRaces(s.id),
    warn = Admin.warnings(p),
    fresh = p.boats.filter(b => b.to === 'new');
  return desk(
    'Check the import',
    html`<p><b>${p.title || (p.source === 'pasted' ? 'Pasted rows' : p.source)}</b>${p.note && ', ' + p.note.charAt(0).toLowerCase() + p.note.slice(1)}. ${[p.races.length && `${p.races.length} ${p.races.length === 1 ? 'race' : 'races'}`, p.standings.length && `${p.standings.length} series ${p.standings.length === 1 ? 'table' : 'tables'}`, `${p.boats.length} boats`].filter(Boolean).join(', ')}, going into <b>${s.name}</b>.</p>
  ${
    warn.length
      ? html`<div class="note"><b>${warn.length} ${warn.length === 1 ? 'thing' : 'things'} to check</b><ul>
          ${warn.slice(0, 40).map(([a, b]) => html`<li><b>${a}</b> ${b}</li>`)}
        </ul>
        ${warn.length > 40 && html`<p>And ${warn.length - 40} more.</p>`}
      </div>`
      : html`<p>${chip('ok', 'No problems found')}</p>`
  }
  ${p.standings.length > 0 && html`<h2>Series tables</h2><label class="field"><span>Published as</span><input id="imptitle" data-act-change="imptitle" value="${p.stTitle}"></label><p class="sub">${p.standings.map(t => `${t.title} (${t.rows.length})`).join(', ')}</p>`}
  ${
    p.races.length > 0 &&
    html`<h2>Races</h2>${table(
      'impr',
      [
        [
          'l',
          'In Sailwave',
          r => html`<b>${r.label}</b>${r.date && html` <span class="sub">${L.fDay(r.date)}</span>`}`,
        ],
        ['t', 'Classes', r => r.tables.map(t => `${t.title} (${t.rows.length})`).join(', ')],
        [
          'to',
          'Goes to',
          r =>
            html`<select id="imp-r-${p.races.indexOf(r)}" aria-label="Race for ${r.label}" data-act-change="imprace" data-n="${p.races.indexOf(r)}">
                    ${opts([['', 'Choose a race'], ['skip', 'Leave out'], ...races.map(x => [x.id, raceName(x)])], r.raceId)}
                  </select>`,
        ],
      ],
      p.races,
      '',
    )}`
  }
  <h2>Boats</h2>
      <p>${p.boats.length - fresh.length} already on file. ${fresh.length} not found by sail number: they will be added unless you match or skip them.${p.kind === 'boats' ? ' Ratings in this list are recorded for every matched boat.' : ' Ratings already on file are not changed.'}</p>
  ${table(
    'impb',
    [
      ['b', 'Boat', b => html`<b>${b.name || b.sail}</b> <span class="sub">${b.sail}</span>`],
      ['d', 'Design', b => b.design],
      ['s', 'Owner', b => b.skipper],
      ['r', 'Rating', b => L.tcc(b.rating), b => b.rating || 0],
      [
        'to',
        'On file as',
        b =>
          html`<select id="imp-b-${b.key}" aria-label="Match for ${b.name || b.sail}" data-act-change="impboat" data-k="${b.key}">
                ${opts(
                  [
                    ['new', 'Add as a new boat'],
                    ['skip', 'Do not add'],
                    ...list('boats')
                      .sort((x, y) => x.name.localeCompare(y.name))
                      .map(x => [x.id, `${x.name} ${x.sail}`]),
                  ],
                  b.to,
                )}
              </select>`,
      ],
    ],
    p.kind === 'boats' ? p.boats : fresh.concat(p.boats.filter(b => b.touched && b.to !== 'new')),
    'Every boat is already on file.',
  )}
  <div class="act">
        ${btn('impsave', p.saving ? 'Saving' : p.kind === 'boats' ? 'Save boats' : 'Save as draft', {}, 'primary')}${btn('impcancel', 'Discard import')}
      </div>`,
  );
};
Admin.take = (text, name) => {
  const p = Admin.read(text, name);
  if (!p) {
    toast(
      'That file has no Sailwave results or sail numbers in it. Use the published .htm page or a CSV export.',
      true,
    );
    return false;
  }
  p.stTitle = (p.title || season().name + ' series').replace(/\s+-\s+/, ' ');
  S.imp = p;
  render();
  scrollTo(0, 0);
  return true;
};
// Button action "swfile" (data-act="swfile").
ACT.swfile = async (d, el) => {
  const f = el.files[0];
  if (!f) return;
  if (/\.blw$/i.test(f.name))
    return toast(
      'That is the Sailwave working file. Publish the results from Sailwave and import the .htm page.',
      true,
    );
  Admin.take(L.decode(await f.arrayBuffer()), f.name);
};
for (const t of ['dragover', 'drop'])
  ROOT.addEventListener(t, async ev => {
    if (!$('#drop')) return;
    ev.preventDefault();
    if (t === 'drop' && ev.dataTransfer.files[0]) ACT.swfile({}, { files: ev.dataTransfer.files });
  });
// Dialog "paste": returns its title, body and what Save does.
DLG.paste = () => ({
  title: 'Paste from Sailwave',
  cta: 'Check it',
  body: html`${field('text', 'CSV rows with their heading line, or the source of a results page', '', { area: 12, wide: 1, req: 1 })}`,
  save: v => (Admin.take(v.text, 'pasted') ? '' : 'No sail number column was found.'),
});
// Button action "imprace" (data-act="imprace").
ACT.imprace = d => {
  S.imp.races[d.n].raceId = d.value;
  render();
};
// Button action "impboat" (data-act="impboat").
ACT.impboat = d => {
  const b = S.imp.boats.find(x => x.key === d.k);
  b.to = d.value;
  b.touched = true;
  render();
};
// Button action "imptitle" (data-act="imptitle").
ACT.imptitle = d => {
  S.imp.stTitle = d.value;
};
// Button action "impcancel" (data-act="impcancel").
ACT.impcancel = () => {
  S.imp = null;
  render();
};
// Button action "impsave" (data-act="impsave").
ACT.impsave = async (d, el) => {
  const p = S.imp,
    s = season();
  if (p.saving) return;
  p.saving = true;
  el.disabled = true;
  let added = 0;
  const batch = [],
    placed = [];
  try {
    for (const b of p.boats) {
      if (b.to === 'skip') continue;
      const cur = get('boats', b.to);
      if (cur && p.kind !== 'boats') continue;
      if (cur) {
        if (b.rating != null) {
          const c = currentRating(cur),
            n = addRating(cur, b.rating, b.rating2 ?? c.tcc2, now(), 'import');
          if (n !== cur.ratings) batch.push(['boats', cur.id, { ...cur, ratings: n }]);
        }
        continue;
      }
      const id = L.uid(),
        sk = await Admin.skipper(b.skipper, null, null, batch),
        cls = /ytc/i.test(b.fleet) ? 'YTC' : /2|two/i.test(b.fleet) && /hand/i.test(b.fleet) ? 'IRC 2-Handed' : 'IRC';
      const doc = {
        name: b.name || b.sail,
        sail: b.sail,
        design: b.design,
        club: clubName(b.club),
        cls,
        skipperId: sk,
        ratings: b.rating != null || b.rating2 != null ? [{ p: b.rating, s: b.rating2, at: now(), src: 'import' }] : [],
      };
      S.all.boats.set(id, { ...doc, id });
      batch.push(['boats', id, doc]);
      placed.push([b, id]);
      added++;
    }
    if (batch.length) {
      toast('Saving boats');
      await Store.many(batch);
    }
    for (const [b, id] of placed) b.to = id;
    const base = { provisional: p.provisional, note: p.note, source: p.source, at: now() },
      strip = t => ({ title: t.title, caption: t.caption, cols: t.cols, rows: t.rows });
    await Store.many(
      p.races
        .filter(r => get('races', r.raceId))
        .map(r => ['results', r.raceId, { ...base, seasonId: s.id, raceId: r.raceId, tables: r.tables.map(strip) }])
        .concat(
          p.standings.length
            ? [
                [
                  'standings',
                  s.id + '-' + L.slug(p.stTitle),
                  { ...base, seasonId: s.id, title: p.stTitle, tables: p.standings.map(strip) },
                ],
              ]
            : [],
        ),
    );
    S.imp = null;
    toast(p.kind === 'boats' ? `${added} boats added` : 'Saved as draft. Publish when you are happy with it.');
    render();
  } catch (e) {
    p.saving = false;
    render();
    throw e;
  }
};
// Button action "pubset" (data-act="pubset").
ACT.pubset = async d => {
  await Store.set('public', d.pid, Admin.pubDoc(get(d.c, d.id)));
  toast('Published');
};
// Button action "unpub" (data-act="unpub").
ACT.unpub = async (d, el) => {
  if (!twice(el, 'Press again to take down')) return;
  await Store.del('public', d.pid);
  toast('Taken down');
};
// Button action "delset" (data-act="delset").
ACT.delset = async (d, el) => {
  if (!twice(el, 'Press again to delete')) return;
  await Store.del(d.c, d.id);
  toast('Deleted');
};
// Button action "provis" (data-act="provis").
ACT.provis = async d => {
  await Store.patch(d.c, d.id, { provisional: !get(d.c, d.id).provisional });
};
// Button action "puball" (data-act="puball").
ACT.puball = async (d, el) => {
  el.disabled = true;
  const s = season();
  await Store.many(
    [
      ['standings', 's_'],
      ['results', 'r_'],
    ].flatMap(([c, x]) =>
      list(c)
        .filter(w => w.seasonId === s.id && !Admin.isPublished(x + w.id, w))
        .map(w => ['public', x + w.id, Admin.pubDoc(w)]),
    ),
  );
  toast('Published');
};

/* ---------- links and copies for the Joomla site ---------- */
const plain = (cols, rows) =>
  esc(
    html`<table class="table">
        <thead>
          <tr>
            ${cols.map(c => html`<th>${c}</th>`)}
          </tr>
        </thead>
        <tbody>
          ${rows.map(r => html`<tr>${r.map(c => html`<td>${c}</td>`)}</tr>`)}
        </tbody>
      </table>`,
  );
// Page #admin-share.
VIEW['admin-share'] = () => {
  const s = season();
  if (!s) return desk('Website links', noSeason());
  const base = get('settings', 'site')?.url || S.host || '',
    races = pubRaces(s.id),
    pages = [
      ['Race schedule', 'schedule'],
      ['Entry lists', 'entries'],
      ['Results', 'results'],
      ['Enter a race', 'enter'],
      ...(PLUG.pages || []),
      ...races.map(r => [raceName(r), 'race-' + r.id]),
    ];
  return desk(
    'Website links',
    html`<div class="bar">
        <label class="f grow"><span>Address of this app</span><input id="siteurl" type="url" value="${base}" data-act-change="siteurl" placeholder="https://">
        </label>
      </div>
  <h2>Joomla menu links</h2>
      <p>${PLUG.menuHelp || 'In Joomla, add a menu item of type URL and paste the address. Each page of the app has its own.'}</p>${table(
        'links',
        [
          ['p', 'Page', x => html`<b>${x[0]}</b>`],
          ['u', 'Address', x => html`<code>${base ? base + '#' + x[1] : '#' + x[1]}</code>`],
          ['c', '', x => btn('copylink', 'Copy', { to: x[1] })],
        ],
        pages,
        '',
      )}
  <h2>Copies for a Joomla article</h2>
      <p>Published information as an HTML table. Paste it in the editor's code view. Anyone can read it on isora.org${S.host ? '' : ', without signing in here'}. It is a copy, so paste again after a change.</p>
  <div class="tools">
        ${btn('snip', 'Race schedule', { k: 'schedule' })}${btn('snip', 'Entry list for the next race', { k: 'entries' })}${btn('snip', 'Series standings', { k: 'standings' })}
      </div>
  <h2>Data feed</h2>
      <p>All published data as JSON, in the same shape this app uses: seasons, races, entries, results and standings. No contact details are in it.</p>
      <div class="tools">
        ${btn('feed', 'Download JSON')}
      </div>
      ${PLUG.share?.()}`,
  );
};
// Button action "siteurl" (data-act="siteurl").
ACT.siteurl = async d => {
  if (d.value && !web(d.value)) return toast('The address must start with https://', true);
  await Store.set('settings', 'site', { url: d.value.replace(/#.*$/, '') });
  toast('Address saved');
};
// Button action "copylink" (data-act="copylink").
ACT.copylink = d => copy((get('settings', 'site')?.url || S.host || '') + '#' + d.to, 'Link');
// Button action "snip" (data-act="snip").
ACT.snip = d => {
  const s = season(),
    races = pubRaces(s.id),
    n = nextRace(races) || races.at(-1);
  if (!n) return toast('No races are published in this season', true);
  if (d.k === 'schedule')
    return copy(
      plain(
        ['Race', 'Name', 'Date', 'Course', 'Entries close'],
        races.map(r => [r.code, r.name, L.fFull(r.date), route(r) || SERIES[r.series], L.fDT(r.entryBy)]),
      ),
      'Schedule',
    );
  if (d.k === 'entries')
    return copy(
      `<h3>${esc(raceName(n))}</h3>` +
        plain(
          ['Boat', 'Sail number', 'Class', 'IRC class', 'Club', 'Owner', 'Rating', 'Double-handed'],
          (get('public', 'e_' + n.id)?.items || [])
            .filter(L.active)
            .map(e => [
              e.boat,
              e.sail,
              e.cls,
              e.band ?? (e.band === null ? 'Not known yet' : ''),
              e.club,
              e.skipper,
              L.tcc(e.rating),
              e.two ? 'Yes' : '',
            ]),
        ),
      'Entry list',
    );
  const st = list('public').filter(x => x.id.startsWith('s_') && x.seasonId === s.id);
  if (!st.length) return toast('No standings are published in this season', true);
  return copy(
    st
      .map(
        x =>
          `<h2>${esc(x.title)}</h2>` +
          x.tables
            .map(
              t =>
                `<h3>${esc(t.title)}</h3>` +
                plain(
                  t.cols,
                  t.rows.map(r => r.c),
                ),
            )
            .join(''),
      )
      .join(''),
    'Standings',
  );
};
// Button action "feed" (data-act="feed").
ACT.feed = () => {
  const g = p =>
    list('public')
      .filter(d => d.id.startsWith(p))
      .map(({ id, ...d }) => (p === 'e_' ? { ...d, items: d.items.map(({ ref, ...x }) => x) } : d));
  return save(
    'isora-feed.json',
    JSON.stringify(
      {
        version: 1,
        generated: new Date().toISOString(),
        seasons: site().seasons,
        races: site().races,
        entries: g('e_'),
        results: g('r_'),
        standings: g('s_'),
      },
      null,
      1,
    ),
    'Data feed',
  );
};
