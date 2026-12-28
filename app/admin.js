/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* The race office. Working records are readable by editors only; background() copies what may be public. */
const Admin = {};
const aRaces = sid =>
  list('races')
    .filter(race => race.seasonId === sid)
    .sort(byDate);
const boatName = id => get('boats', id)?.name || 'Unknown boat';
const skipperOf = entry => get('skippers', entry.skipperId) || {};

/* An entry with the competitor's own certificate choices, declaration and withdrawal folded in. */
Admin.full = entry => {
  const sent = entry.portal && get('portal', entry.portal.uid)?.entries?.[entry.portal.eid];
  return {
    ...entry,
    certs: [...(entry.certs || []), ...(sent?.certs || [])],
    decl: entry.decl || (sent?.decl && { ...sent.decl, by: 'portal' }) || null,
    status: sent?.withdrawn && entry.status !== 'rejected' ? 'withdrawn' : entry.status,
  };
};
Admin.entries = keepEntry =>
  list('entries')
    .filter(keepEntry || (() => true))
    .map(Admin.full);
Admin.account = (sid, bid) => {
  const id = sid + '__' + bid,
    account = get('accounts', id) || { cat: 'single', payments: [] };
  const races = Admin.entries(entry => entry.seasonId === sid && entry.boatId === bid)
    .filter(Rules.active)
    .map(entry => get('races', entry.raceId))
    .filter(Boolean);
  const turned = list('entries').some(
    entry => entry.seasonId === sid && entry.boatId === bid && entry.status === 'rejected',
  );
  const due = !races.length && turned ? 0 : Rules.feeDue(get('seasons', sid), account.cat, races),
    paid =
      (account.payments || []).reduce((total, payment) => total + payment.amt, 0) +
      (PLUG.online?.(sid, get('boats', bid)) || 0);
  return {
    ...account,
    id,
    sid,
    bid,
    races,
    due,
    paid,
    capped: !(!races.length && turned) && Rules.feeCapped(get('seasons', sid), account.cat, races),
    refund: turned && paid > due ? paid - due : 0,
  };
};
Admin.need = entry => {
  const race = get('races', entry.raceId),
    boat = get('boats', entry.boatId),
    time = now(),
    rate = Rules.ratingState(entry, boat, race, time),
    certState = Rules.certState(entry, boat, race, time),
    account = Admin.account(entry.seasonId, entry.boatId);
  const from = { office: ' set by office', list: ' final', results: ' from results' }[rate.by] || ' captured';
  const rating = Rules.byList
    ? rate.tcc != null
      ? ['ok', Rules.tcc(rate.tcc) + (rate.locked ? from : '')]
      : rate.st
        ? ['bad', Rules.LOOK[rate.st]]
        : ['warn', 'Being looked up']
    : rate.tcc == null
      ? ['bad', rate.passed ? 'Missing at deadline' : 'Missing']
      : ['ok', Rules.tcc(rate.tcc) + (rate.locked ? ' captured' : rate.passed ? ' at deadline' : '')];
  const past = entry.src === 'results'; // filled in from a finished season's results: nothing to chase
  const cert = past
    ? ['', 'Not recorded']
    : !certState.needed
      ? ['', 'Primary only']
      : certState.v
        ? ['ok', certState.v === 'secondary' ? 'Secondary' : 'Primary']
        : certState.passed
          ? ['warn', 'Not said, primary']
          : ['bad', 'Not said'];
  if (certState.late) cert[1] += ', late change ignored';
  const decl = entry.decl
    ? ['ok', 'Signed']
    : past
      ? ['', 'Not recorded']
      : Rules.declOpen(race, time)
        ? ['warn', 'Due']
        : ['bad', 'Missing'];
  const fee =
    account.paid >= account.due
      ? ['ok', account.due ? 'Paid' : 'Nothing due']
      : ['warn', Rules.money(account.due - account.paid, get('seasons', entry.seasonId)?.currency) + ' due'];
  const crew = PLUG.officeNeed?.(entry, race);
  return {
    rating,
    cert,
    decl,
    fee,
    crew,
    open: [rating, cert, decl, fee, crew || []].filter(x => x[0] === 'bad' || x[0] === 'warn').length,
    rate,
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
  list('boats').find(boat => boat.portal?.uid === uid && boat.portal.bid === bid) ||
  list('boats').find(boat => !boat.portal && Rules.normSail(boat.sail) === Rules.normSail(sail));
Admin.inbox = () => {
  const out = [];
  for (const portal of State.all.portal.values()) {
    for (const [bid, boat] of Object.entries(portal.boats || {})) {
      const cur = Admin.boatFor(portal.id, bid, boat.sail),
        linked = cur?.portal?.uid === portal.id;
      if (linked && (cur.portalAt || 0) >= boat.at) continue;
      const was = cur && { ...cur, ...currentRating(cur) },
        diff = BOAT_KEYS.filter(key => cur && String(was[key] ?? '') !== String(boat[key] ?? ''));
      out.push({ kind: 'boat', uid: portal.id, bid, boat, cur, diff, at: boat.at, who: portal.profile?.name });
    }
    for (const [eid, entry] of Object.entries(portal.entries || {})) {
      if (entry.withdrawn || !portal.boats?.[entry.bid] || !get('races', entry.raceId)) continue;
      if (list('entries').some(x => x.portal?.uid === portal.id && x.portal.eid === eid)) continue;
      out.push({
        kind: 'entry',
        uid: portal.id,
        eid,
        entry,
        boat: portal.boats[entry.bid],
        race: get('races', entry.raceId),
        at: entry.at,
        who: portal.profile?.name,
      });
    }
  }
  for (const portal of State.all.portal.values())
    for (const [key, cat] of Object.entries(portal.cats || {})) {
      // a change of entry type sent on its own; with an entry, it goes in when the entry is accepted
      const cut = key.lastIndexOf('_'),
        sid = key.slice(0, cut),
        bid = key.slice(cut + 1),
        boat = portal.boats?.[bid];
      if (!boat || !get('seasons', sid)) continue;
      if (
        out.some(
          item =>
            item.kind === 'entry' && item.uid === portal.id && item.entry.bid === bid && item.race.seasonId === sid,
        )
      )
        continue;
      const account = get('accounts', sid + '__' + Admin.boatFor(portal.id, bid, boat.sail)?.id),
        was = account?.cat || 'single';
      if (cat !== (account?.asked || was))
        out.push({ kind: 'cat', uid: portal.id, bid, boat, sid, cat, was, at: 0, who: portal.profile?.name });
    }
  const ORDER = { boat: 0, entry: 1, cat: 2 };
  return out.sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || a.at - b.at);
};
/* The competitor's boat in the office records, added or linked to their account first if need be. */
Admin.linked = async (uid, bid, boat) => {
  if (Admin.boatFor(uid, bid, boat.sail)?.portal?.uid !== uid) await Admin.accept({ kind: 'boat', uid, bid, boat });
  return Admin.boatFor(uid, bid, boat.sail);
};
/* asked: the last entry type the competitor sent that has been dealt with, so a later office change is not undone by it. */
Admin.setCat = async (sid, boatId, asked, agree = true) => {
  const id = sid + '__' + boatId,
    account = get('accounts', id),
    merged = { payments: [], ...account, id, cat: agree ? asked : account?.cat || 'single', asked };
  if (Rules.canon(account) !== Rules.canon(merged)) {
    State.all.accounts.set(id, merged);
    await Store.set('accounts', id, merged);
  }
};
const currentRating = boat => {
  const latest = Rules.latest(boat?.ratings, now());
  return { tcc: latest?.p ?? null, tcc2: latest?.s ?? null };
};
const addRating = (boat, primary, secondary, at, src) => {
  const current = currentRating(boat);
  return current.tcc === (primary ?? null) && current.tcc2 === (secondary ?? null)
    ? boat?.ratings || []
    : [...(boat?.ratings || []), { p: primary ?? null, s: secondary ?? null, at, src }];
};
Admin.accept = async item => {
  const portal = get('portal', item.uid);
  if (item.kind === 'boat') {
    const cur = Admin.boatFor(item.uid, item.bid, item.boat.sail),
      id = cur?.id || Rules.uid(),
      { tcc, tcc2, at, ...rest } = item.boat;
    const owner = await Admin.skipper(portal.profile?.name, portal.profile, item.uid);
    const doc = {
      ...cur,
      id,
      ...rest,
      skipperId: cur?.skipperId || owner || '',
      ratings: addRating(cur, tcc, tcc2, at, 'portal'),
      portal: { uid: item.uid, bid: item.bid },
      portalAt: at,
    };
    State.all.boats.set(id, doc);
    await Store.set('boats', id, doc);
    return;
  }
  if (item.kind === 'cat') {
    await Admin.setCat(item.sid, (await Admin.linked(item.uid, item.bid, item.boat)).id, item.cat);
    return;
  }
  const boatId = await Admin.linked(item.uid, item.entry.bid, item.boat);
  const id = item.entry.raceId + '__' + boatId.id,
    was = get('entries', id),
    sid = item.race.seasonId;
  const accepted = {
    ...was,
    id,
    raceId: item.entry.raceId,
    boatId: boatId.id,
    seasonId: sid,
    cls: boatId.cls,
    skipperId: await Admin.skipper(
      item.entry.skipper,
      Rules.sameName(item.entry.skipper, portal.profile?.name) ? portal.profile : null,
      item.uid,
    ),
    status: 'accepted',
    certs: was?.certs || [],
    decl: was?.decl || null,
    portal: { uid: item.uid, eid: item.eid },
    log: note(was, 'Entry accepted from the portal'),
  };
  State.all.entries.set(id, accepted);
  await Store.set('entries', id, accepted);
  const cat = portal.cats?.[sid + '_' + item.entry.bid];
  if (cat && !item.declined && get('accounts', sid + '__' + boatId.id)?.asked !== cat)
    await Admin.setCat(sid, boatId.id, cat);
};
Admin.skipper = async (name, prof, uid, batch) => {
  // find by name, or add
  if (!name) return '';
  const cur =
    list('skippers').find(owner => prof && uid && owner.uid === uid) ||
    list('skippers').find(owner => Rules.sameName(owner.name, name));
  if (cur && !prof) return cur.id;
  const { at, ...details } = prof || {},
    id = cur?.id || Rules.uid(),
    doc = { ...cur, id, name, ...details, ...(prof && uid ? { uid } : {}) };
  if (!cur || Rules.canon(cur) !== Rules.canon(doc)) {
    State.all.skippers.set(id, doc);
    batch ? batch.push(['skippers', id, doc]) : await Store.set('skippers', id, doc);
  }
  return id;
};
const note = (entry, msg) => [...(entry?.log || []), { at: now(), msg }].slice(-30);

/* ---------- background: capture ratings at the deadline, then refresh the public copy ---------- */
Admin.projection = () => {
  const pub = {},
    seasons = list('seasons').filter(season => season.status !== 'draft'),
    ids = new Set(seasons.map(season => season.id)),
    races = list('races').filter(race => race.published && ids.has(race.seasonId)),
    time = now();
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
    races: races.map(({ published, ...publicRace }) => publicRace).sort(byDate),
    clubs: list('clubs')
      .map(club => club.name)
      .sort(),
  };
  for (const race of races) {
    const items = Admin.entries(entry => entry.raceId === race.id)
      .filter(entry => entry.status !== 'rejected')
      .map(entry => {
        const boat = get('boats', entry.boatId) || {},
          rating = Rules.ratingState(entry, boat, race, time);
        return {
          id: entry.id,
          boat: boat.name || '',
          sail: boat.sail || '',
          design: boat.design || '',
          club: boat.club || '',
          cls: entry.cls,
          skipper: skipperOf(entry).name || '',
          rating: rating.tcc,
          cert: rating.cert,
          band: Rules.ircClass(get('seasons', race.seasonId), entry.cls, rating.tcc),
          decl: !!entry.decl,
          status: entry.status,
          ref: entry.portal ? entry.portal.uid + '/' + entry.portal.eid : '',
          ...(PLUG.officeTwo?.(entry) ? { two: true } : {}),
          ...(entry.src === 'results' ? { old: true } : {}),
        };
      })
      .sort((a, b) => a.boat.localeCompare(b.boat));
    if (items.length) pub['e_' + race.id] = { raceId: race.id, items };
  }
  return pub;
};
Admin.background = async () => {
  if (Admin.busy || State.importing?.saving) return;
  Admin.busy = true;
  try {
    const time = now(),
      waiting = new Set(
        Admin.inbox()
          .filter(item => item.kind === 'boat' && item.cur)
          .map(item => item.cur.id),
      );
    const locks = [],
      out = [],
      told = {};
    for (const raw0 of list('entries')) {
      const entry = Admin.full(raw0),
        race = get('races', entry.raceId),
        boat = get('boats', entry.boatId);
      if (entry.lock || !Rules.active(entry) || !race || !boat || waiting.has(boat.id)) continue;
      const rating = Rules.ratingState(entry, boat, race, time);
      if (!Rules.byList && rating.passed && rating.tcc != null)
        locks.push([
          'entries',
          entry.id,
          {
            ...raw0,
            lock: { tcc: rating.tcc, cert: rating.cert, at: time, deadline: rating.deadline, by: 'deadline' },
            log: note(raw0, `Rating ${Rules.tcc(rating.tcc)} (${rating.cert}) captured as at the deadline`),
          },
        ]);
    }
    await Store.many(locks);
    const want = Admin.projection();
    for (const [id, doc] of Object.entries(want)) {
      const { id: ignoredId, ...cur } = get('public', id) || {};
      if (Rules.canon(cur) !== Rules.canon(doc)) out.push(['public', id, doc]);
    }
    for (const id of State.all.public.keys()) if (id.startsWith('e_') && !want[id]) out.push(['public', id]);
    for (const portal of State.all.portal.values()) {
      const feedback = { entries: {}, accounts: {} };
      for (const entry of list('entries').filter(entry => entry.portal?.uid === portal.id)) {
        feedback.entries[entry.portal.eid] = {
          status: entry.status,
          note: entry.note || '',
          ...(entry.lock ? { lock: { tcc: entry.lock.tcc, cert: entry.lock.cert, by: entry.lock.by } } : {}),
          ...(entry.look ? { look: entry.look.st } : {}),
        };
        const account = Admin.account(entry.seasonId, entry.boatId);
        feedback.accounts[entry.seasonId + '_' + entry.portal.eid.split('__').pop()] = {
          due: account.due,
          paid: account.paid,
          cat: account.cat,
        };
      }
      const seen = list('boats').filter(boat => boat.list && boat.portal?.uid === portal.id);
      if (seen.length)
        feedback.boats = Object.fromEntries(
          seen.map(({ portal, list: { k: scheme, st: status, p: primary, s: secondary } }) => [
            portal.bid,
            { k: scheme, st: status, p: primary, s: secondary },
          ]),
        );
      if (Rules.canon(Admin.sent?.[portal.id]) !== Rules.canon(feedback)) {
        out.push(['feedback', portal.id, feedback]);
        told[portal.id] = feedback;
      }
    }
    await Store.many(out);
    Admin.sent = { ...Admin.sent, ...told };
  } catch (error) {
    console.error(error);
    toast('The public pages could not be updated. ' + why(error), true);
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
  if (!State.admin)
    return html`
      <section class="wrap sec"><h1>Race office</h1><p>This area is for ISORA race administrators.</p></section>
    `;
  if (!State.ready)
    return html`<section class="wrap sec"><h1>Race office</h1><p>Loading the working records.</p></section>`;
  const count = Admin.inbox().length;
  return html`
    <nav class="sub ${State.filters.menu === State.route && 'open'}" id="desk" aria-label="Race office">
      <div class="wrap">
        <button type="button" id="deskmenu" data-act="deskmenu" aria-expanded="${String(
          State.filters.menu === State.route,
        )}">
          <b>${DESK.find(x => State.route === 'admin' + (x[0] && '-' + x[0]))?.[1] || title}</b>
          <span>
            ${State.filters.menu === State.route ? 'Close menu' : 'Race office menu'}
            ${count > 0 && State.filters.menu !== State.route && html` <span class="n">${count}</span>`}
          </span>
        </button>
        ${DESK.map(([key, label]) => {
          const to = 'admin' + (key && '-' + key);
          return html`
            <a href="#${to}" ${State.route === to && raw('aria-current="page"')}>
              ${label}
              ${key === 'inbox' && count > 0 && html` <span class="n">${count}</span>`}
            </a>
          `;
        })}
      </div>
    </nav>
    <section class="wrap sec">
      <div class="top">
        <h1>${title}</h1>
        <div class="tools">${tools}${!NO_SEASON.has(State.route) && seasonPick(list('seasons'))}</div>
      </div>
      ${body}
    </section>
  `;
};
// Button action "deskmenu" (data-act="deskmenu").
ACT.deskmenu = () => {
  State.filters.menu = State.filters.menu === State.route ? '' : State.route;
  render();
};
const noSeason = () =>
  html`
    <p class="none">No season has been set up yet.</p>
    <p>${btn('open', 'Set up a season', { dialog: 'season' }, 'primary')}</p>
  `;
const entryCols = [
  [
    'boat',
    'Boat',
    entry =>
      btn(
        'open',
        html`<b>${boatName(entry.boatId)}</b> ${get('boats', entry.boatId)?.sail}`,
        { dialog: 'entry', id: entry.id },
        'text',
      ),
  ],
  ['race', 'Race', entry => get('races', entry.raceId)?.code, entry => get('races', entry.raceId)?.date],
  ['cls', 'Class', entry => bandOf(entry) || entry.cls, , 1],
  ['skipper', 'Owner', entry => skipperOf(entry).name],
  ['cert', 'Certificate', entry => chip(...Admin.need(entry).cert)],
  ['rating', 'Rating', entry => chip(...Admin.need(entry).rating), entry => Admin.need(entry).rate.tcc ?? 0],
  ['decl', 'Declaration', entry => chip(...Admin.need(entry).decl)],
  ['fee', 'Fee', entry => chip(...Admin.need(entry).fee)],
  [
    'st',
    'Entry',
    entry =>
      chip(
        entry.status === 'accepted' ? 'ok' : entry.status === 'pending' ? 'warn' : '',
        Rules.entryStatus[entry.status],
      ),
  ],
];

// Page #admin.
VIEW.admin = () => {
  const season = currentSeason();
  if (!season) return desk('Overview', noSeason());
  const races = aRaces(season.id),
    time = now(),
    up = races.filter(race => Rules.start(race) > time && race.status !== 'cancelled'),
    next = up[0],
    inbox = Admin.inbox();
  const entries = next ? Admin.entries(entry => entry.raceId === next.id).filter(Rules.active) : [],
    bad = entries.filter(entry => Admin.need(entry).open);
  const due = up
    .flatMap(race =>
      [
        ['Entries close', race.entryBy],
        [Rules.byList ? 'Ratings looked up' : 'Ratings captured', race.ratingBy],
        ['Declarations close', race.declBy],
        ...(PLUG.steps?.(race) || []),
      ].map(([label, deadline]) => ({ label, race, time: Rules.toMs(deadline) })),
    )
    .filter(x => x.time > time)
    .sort((a, b) => a.time - b.time)
    .slice(0, 6);
  const draft = races.filter(race => {
    const results = get('results', race.id);
    return results && !Admin.isPublished('r_' + race.id, results);
  });
  const unsigned = Admin.entries(entry => entry.seasonId === season.id && !entry.decl).filter(entry => {
    const race = get('races', entry.raceId);
    return (
      Rules.active(entry) &&
      entry.src !== 'results' &&
      race &&
      Rules.start(race) <= time &&
      Rules.declOpen(race, time) &&
      race.status !== 'cancelled'
    );
  }).length;
  const owed = new Set(
    list('entries')
      .filter(
        entry =>
          entry.seasonId === season.id && entry.status === 'rejected' && Admin.account(season.id, entry.boatId).refund,
      )
      .map(entry => entry.boatId),
  ).size;
  const todo = [
    inbox.length && [
      `${inbox.length} competitor ${inbox.length === 1 ? 'submission needs' : 'submissions need'} a decision`,
      'admin-inbox',
    ],
    season.status === 'draft' && [`${season.name} is a draft, so competitors cannot see it`, 'admin-season'],
    !races.length && [`${season.name} has no races yet`, 'admin-season'],
    races.length &&
      races.some(race => !race.published) && [
        `${races.filter(race => !race.published).length} races are not published`,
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
    races.some(race => race.ratingBy > race.date + 'T' + (race.time || '23:59')) && [
      'A rating deadline falls after its race starts',
      'admin-season',
    ],
    ...(PLUG.todo?.(season) || []),
    owed && [`${owed} ${owed === 1 ? 'boat is' : 'boats are'} owed a refund after a declined entry`, 'admin-fees'],
  ].filter(Boolean);
  return desk(
    'Overview',
    html`
      <div class="two">
        <div>
          <h2>To do</h2>
          ${
            todo.length
              ? html`<ul class="todo">${todo.map(([label, to]) => html`<li>${link(to, label)}</li>`)}</ul>`
              : html`<p class="none">Nothing is waiting on you.</p>`
          }
        </div>
        <div>
          <h2>Next deadlines</h2>
          ${
            due.length
              ? html`
                <ol class="due">
                  ${due.map(
                    item => html`
                      <li>
                        <b>${Rules.until(item.time, time)}</b>
                        <span>${item.label}, ${item.race.code}<small>${Rules.fDT(item.time)}</small></span>
                      </li>
                    `,
                  )}
                </ol>
              `
              : html`<p class="none">No deadline is ahead in ${season.name}.</p>`
          }
        </div>
      </div>
      ${
        next &&
        html`
          <h2>${raceName(next)}, ${Rules.fDay(next.date)}</h2>
          <div class="figs">
            ${[
              [entries.length, 'entered'],
              [entries.length - bad.length, 'ready to race'],
              [entries.filter(entry => Admin.need(entry).rating[0] === 'bad').length, 'without a rating'],
              [entries.filter(entry => Admin.need(entry).cert[0] === 'bad').length, 'certificate not said'],
              [entries.filter(entry => !entry.decl).length, 'declarations missing'],
            ].map(([count, label]) => html`<div><b>${count}</b>${label}</div>`)}
          </div>
          ${table(
            'ov',
            entryCols.filter(col => col[0] !== 'race'),
            bad.sort((a, b) => Admin.need(b).open - Admin.need(a).open),
            entries.length ? 'Every boat is ready to race.' : 'No boats have entered yet.',
          )}
        `
      }
    `,
  );
};

// Page #admin-inbox.
VIEW['admin-inbox'] = () => {
  const waiting = Admin.inbox();
  return desk(
    'Submissions',
    html`
      <p>
        New boats, changed ratings, entries and changes of entry type sent by competitors. Certificate choices, declarations and withdrawals apply to accepted entries by themselves.
      </p>
      ${PLUG.inboxNote?.()}
      ${
        waiting.length
          ? html`
            <ul class="inbox">
              ${waiting.map((item, index) => {
                const late = item.kind === 'entry' && item.at > Rules.toMs(item.race.entryBy),
                  hitLock =
                    item.kind === 'boat' &&
                    item.cur &&
                    list('entries').some(
                      entry =>
                        entry.boatId === item.cur.id &&
                        entry.lock?.by === 'deadline' &&
                        item.at <= entry.lock.deadline &&
                        item.diff.some(key => key.startsWith('tcc')),
                    );
                if (item.kind === 'cat') {
                  const season = get('seasons', item.sid),
                    fee = season.fees?.[item.cat];
                  return html`
                    <li>
                      <div>
                        <b>Entry type: ${item.boat.name} ${item.boat.sail}</b>
                        <p>
                          ${season.name}: ${CAT[item.was]} to ${CAT[item.cat]}
                          ${fee ? ', ' + Rules.money(fee, season.currency) : ''}
                        </p>
                        <small>From ${item.who || 'a competitor'}</small>
                      </div>
                      <div>${btn('accept', 'Accept', { index }, 'primary')}${btn('decline', 'Decline', { index })}</div>
                    </li>
                  `;
                }
                return html`
                  <li>
                    <div>
                      <b>
                        ${item.kind === 'boat' ? (item.cur ? 'Boat details' : 'New boat') : 'Entry'}: ${item.boat.name} ${item.boat.sail}
                      </b>
                      <p>
                        ${
                          item.kind === 'boat'
                            ? item.cur
                              ? item.diff.length
                                ? 'Changed: ' +
                                  item.diff
                                    .map(
                                      key =>
                                        `${KEY_LABEL[key]} ${/tcc/.test(key) ? Rules.tcc(currentRating(item.cur)[key]) || 'none' : item.cur[key] || 'empty'} to ${/tcc/.test(key) ? Rules.tcc(item.boat[key]) || 'none' : item.boat[key] || 'empty'}`,
                                    )
                                    .join('; ')
                                : 'Links this account to the boat on file'
                              : `${item.boat.design || ''}, ${item.boat.cls}, ${Rules.byList ? 'rating given' : 'rating'} ${Rules.tcc(item.boat.tcc) || (Rules.byList ? 'none' : 'missing')}${item.boat.tcc2 != null ? ', secondary ' + Rules.tcc(item.boat.tcc2) : ''}`
                            : `${raceName(item.race)}, ${Rules.fDay(item.race.date)}. Owner ${item.entry.skipper}`
                        }
                      </p>
                      <small>From ${item.who || 'a competitor'}, ${Rules.fDT(item.at)}</small> ${
                        item.kind === 'entry' && PLUG.inboxFee?.(item)
                      } ${late && chip('warn', 'After entries closed')}
                      ${
                        item.kind === 'boat' &&
                        item.cur &&
                        !item.cur.portal &&
                        chip('', 'Matches a boat on file by sail number')
                      }
                      ${hitLock && chip('warn', 'Sent before a deadline already captured, check that entry')}
                    </div>
                    <div>
                      ${btn('accept', 'Accept', { index }, 'primary')}
                      ${item.kind === 'entry' && btn('decline', 'Decline', { index })}
                    </div>
                  </li>
                `;
              })}
            </ul>
          `
          : html`<p class="none">Nothing is waiting. New submissions appear here as they arrive.</p>`
      }
    `,
    waiting.length > 1 && btn('acceptall', 'Accept all ' + waiting.length),
  );
};
// Button action "accept" (data-act="accept").
ACT.accept = async (data, element) => {
  element.disabled = true;
  await Store.batch(() => Admin.accept(Admin.inbox()[data.index]));
  toast('Accepted');
};
// Button action "acceptall" (data-act="acceptall").
ACT.acceptall = async (data, element) => {
  const waiting = Admin.inbox();
  element.disabled = true;
  element.textContent = 'Accepting ' + waiting.length;
  await Store.batch(async () => {
    for (const i of waiting) await Admin.accept(i);
  });
  toast(`All ${waiting.length} accepted`);
};
// Button action "decline" (data-act="decline").
ACT.decline = async data => {
  const item = Admin.inbox()[data.index];
  if (item.kind === 'cat') {
    await Store.batch(async () =>
      Admin.setCat(item.sid, (await Admin.linked(item.uid, item.bid, item.boat)).id, item.cat, false),
    );
    toast('Change declined');
    return;
  }
  await Store.batch(async () => {
    if (Admin.boatFor(item.uid, item.entry.bid, item.boat.sail)?.portal?.uid !== item.uid)
      await Admin.accept({ kind: 'boat', uid: item.uid, bid: item.entry.bid, boat: item.boat });
    await Admin.accept({ ...item, declined: true });
    const id = item.entry.raceId + '__' + Admin.boatFor(item.uid, item.entry.bid, item.boat.sail).id;
    await Store.set('entries', id, {
      ...State.all.entries.get(id),
      status: 'rejected',
      log: note(State.all.entries.get(id), 'Entry declined'),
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
  const season = currentSeason();
  if (!season) return desk('Season and races', noSeason());
  const races = aRaces(season.id),
    rows = races.filter(
      race =>
        hit(State.filters.arq, race.code, race.name, race.from, race.to, SERIES[race.series]) &&
        (!State.filters.aseries || race.series === State.filters.aseries),
    );
  return desk(
    'Season and races',
    html`
      <div class="facts">
        <div>
          <b>${season.name}</b> ${chip(
            season.status === 'open' ? 'ok' : season.status === 'draft' ? 'warn' : '',
            SSTAT.find(x => x[0] === season.status)[1],
          )}
          <p>
            Coastal ${Rules.money(season.fees.coastal, season.currency)}, offshore ${Rules.money(
              season.fees.offshore,
              season.currency,
            )}
            , block ${Rules.money(season.fees.block, season.currency)}, sponsor ${Rules.money(
              season.fees.sponsor,
              season.currency,
            )}
            . Default deadlines before the start: entry ${span(season.hours.entry)}, rating and certificate ${span(
              season.hours.rating,
            )}
            , declarations ${
              season.hours.decl == null
                ? 'stay open after the start until you close them'
                : season.hours.decl < 0
                  ? `close ${span(-season.hours.decl)} after it`
                  : `close ${span(season.hours.decl)} before it`
            }
            .
          </p>
        </div>
        <div>
          ${btn('open', 'Edit season', { dialog: 'season', id: season.id })}
          ${btn('open', 'New season', { dialog: 'season' })}
        </div>
      </div>
      <div class="bar">
        ${search('arq', 'Search races')}
        ${filter('aseries', 'Series', [['', 'All series'], ...Object.entries(SERIES)])}
        <div class="tools">
          ${btn('open', 'Add race', { dialog: 'race', sid: season.id }, 'primary')}
          ${
            list('seasons').some(x => x.id !== season.id && aRaces(x.id).length) &&
            btn('open', 'Copy races from another season', { dialog: 'copyraces', sid: season.id })
          }
          ${races.some(race => !race.published) && btn('pubraces', 'Publish all races', { sid: season.id })}
        </div>
      </div>
      ${table(
        'ar',
        [
          [
            'code',
            'Race',
            race => btn('open', html`<b>${race.code}</b> ${race.name}`, { dialog: 'race', id: race.id }, 'text'),
            race => Rules.raceNo(race.code),
          ],
          ['date', 'Start', race => `${Rules.fDay(race.date)} ${race.time || ''}`, race => race.date + race.time],
          [
            'course',
            'Course',
            race => `${route(race) || SERIES[race.series]}${race.miles ? `, ${race.miles} mi` : ''}`,
            ,
            1,
          ],
          ['w', 'Weight', race => race.weight ?? '', race => race.weight || 0, 1],
          ['e', 'Entries close', race => Rules.fDT(race.entryBy), race => race.entryBy],
          ['ra', 'Rating deadline', race => Rules.fDT(race.ratingBy), race => race.ratingBy],
          ['d', 'Declaration', race => Rules.declText(race), race => race.declBy, 1],
          [
            'n',
            'Entries',
            race => list('entries').filter(entry => entry.raceId === race.id).length,
            race => list('entries').filter(entry => entry.raceId === race.id).length,
          ],
          [
            'p',
            'Status',
            race =>
              race.status !== 'scheduled'
                ? chip(
                    race.status === 'cancelled' ? 'bad' : 'warn',
                    race.status[0].toUpperCase() + race.status.slice(1),
                  )
                : race.published
                  ? chip('ok', 'Published')
                  : chip('', 'Hidden'),
          ],
        ],
        rows,
        races.length
          ? 'No race matches that search.'
          : 'No races yet. Add them one at a time, or copy last season and adjust the dates.',
      )}
    `,
  );
};
// Button action "pubraces" (data-act="pubraces").
ACT.pubraces = async (data, element) => {
  element.disabled = true;
  await Store.many(
    aRaces(data.sid)
      .filter(race => !race.published)
      .map(race => ['races', race.id, { ...race, published: true }]),
  );
  toast('Races published');
};
const span = hours =>
  hours && hours % 24 === 0
    ? `${hours / 24} ${hours === 24 ? 'day' : 'days'}`
    : `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
const lead = (key, label, hours) => {
  const inDays = hours && hours % 24 === 0;
  return html`
    <div class="lead">
      ${field(key, label, inDays ? hours / 24 : hours, { type: 'number', min: 0, step: 'any', req: 1 })}
      <select id="d-${key}Unit" name="${key}Unit" aria-label="Unit for ${label}">
        ${opts(
          [
            ['24', 'days'],
            ['1', 'hours'],
          ],
          inDays ? '24' : '1',
        )}
      </select>
    </div>
  `;
};
const declLead = hours => {
  const amount = Math.abs(hours || 0),
    inDays = amount && amount % 24 === 0;
  return html`
    <h3>Declarations</h3>
    <div class="grid">
      ${field('declMode', 'Close', hours == null ? 'open' : hours < 0 ? 'after' : 'before', {
        options: [
          ['open', 'When the race office closes them'],
          ['before', 'At a set time before the start'],
          ['after', 'At a set time after the start'],
        ],
      })}
      <div class="lead">
        ${field('decl', 'Set time', hours == null ? '' : inDays ? amount / 24 : amount, {
          type: 'number',
          min: 0,
          step: 'any',
        })}
        <select id="d-declUnit" name="declUnit" aria-label="Unit for declarations">
          ${opts(
            [
              ['24', 'days'],
              ['1', 'hours'],
            ],
            inDays ? '24' : '1',
          )}
        </select>
      </div>
    </div>
  `;
};
// The IRC class an entry falls in for its race, from the season's bands and the rating the race uses now.
const bandOf = entry => {
  try {
    return Rules.ircClass(get('seasons', entry.seasonId), entry.cls, Rules.num(Admin.need(entry).rate.tcc));
  } catch {
    return '';
  }
};
// Dialog "season": returns its title, body and what Save does.
DLG.season = args => {
  const season = get('seasons', args.id) || {
    year: new Date().getFullYear() + 1,
    status: 'draft',
    currency: 'EUR',
    fees: {},
    hours: { entry: 168, rating: 168, decl: null },
    declaration: [...list('seasons')].sort((x, y) => y.year - x.year)[0]?.declaration || '',
  };
  return {
    title: args.id ? 'Edit season' : 'New season',
    body: html`
      <div class="grid">
        ${field('name', 'Name', season.name, { req: 1 })}
        ${field('year', 'Year', season.year, { type: 'number', req: 1, min: 2000, max: 2100 })}
        ${field('status', 'Status', season.status, { options: SSTAT })}
        ${field('currency', 'Currency', season.currency, { options: ['EUR', 'GBP'] })}
      </div>
      <h3>Entry fees</h3>
      <div class="grid">
        ${[
          ['coastal', 'Coastal race'],
          ['offshore', 'Offshore race'],
          ['block', 'Block entry'],
          ['sponsor', 'Sponsor entry'],
        ].map(([key, label]) => field(key, label, season.fees[key] ?? '', { type: 'number', min: 0, step: '0.01' }))}
      </div>
      <h3>Default deadlines, before the start of each race</h3>
      <div class="grid">
        ${lead('entry', 'Entry closes', season.hours.entry)}
        ${lead('rating', 'Rating and certificate', season.hours.rating)}
      </div>
      ${declLead(season.hours.decl)}
      ${
        args.id &&
        html`
          <p class="sub">
            Changing these deadlines moves every upcoming race that still uses the old default. Races with their own deadline, or with ratings already captured, stay as they are.
          </p>
        `
      }
      <h3>IRC classes</h3>
      <p class="sub">
        Each boat's class for a race comes from the rating used for that race. Class 2 is every rating below Class 1. A change here applies to every race of the season straight away.
      </p>
      <div class="grid">
        ${field('band0', 'Class 0: rating at or above', Rules.bands(season)[0].toFixed(3), {
          type: 'number',
          step: '0.001',
          min: 0.5,
          max: 2,
          req: 1,
        })}
        ${field('band1', 'Class 1: rating at or above', Rules.bands(season)[1].toFixed(3), {
          type: 'number',
          step: '0.001',
          min: 0.5,
          max: 2,
          req: 1,
        })}
      </div>
      ${PLUG.seasonForm?.(season)}
      <div class="grid">
        ${field('norUrl', 'Notice of Race link', season.norUrl, { type: 'url', wide: 1 })}
        ${field('declaration', 'Declaration', season.declaration, {
          area: 8,
          wide: 1,
          hint: 'Changing the wording marks a new version. Declarations already signed keep the version they were signed against.',
        })}
      </div>
    `,
    save: async values => {
      if (values.declMode !== 'open' && values.decl === '') return 'Give the time for closing declarations.';
      const bands = [Rules.num(values.band0), Rules.num(values.band1)];
      if (!(bands[0] > bands[1] && bands[1] > 0)) return 'Class 0 has to start at a higher rating than Class 1.';
      const hours = Object.fromEntries(['entry', 'rating'].map(key => [key, +values[key] * +values[key + 'Unit']]));
      hours.decl =
        values.declMode === 'open' ? null : +values.decl * +values.declUnit * (values.declMode === 'after' ? -1 : 1);
      const id =
        args.id || String(values.year) + (get('seasons', String(values.year)) ? '-' + Rules.uid().slice(0, 3) : '');
      await Store.set('seasons', id, {
        ...season,
        ...PLUG.seasonSave?.(values),
        name: values.name,
        year: +values.year,
        status: values.status,
        currency: values.currency,
        norUrl: values.norUrl,
        bands,
        fees: {
          coastal: Rules.num(values.coastal) || 0,
          offshore: Rules.num(values.offshore) || 0,
          block: Rules.num(values.block) || 0,
          sponsor: Rules.num(values.sponsor) || 0,
        },
        hours,
        declaration: values.declaration,
        declVer: (season.declVer || 0) + (values.declaration !== season.declaration || !season.declVer ? 1 : 0),
      });
      State.season = id;
      const moved = [];
      if (args.id)
        for (const race of aRaces(id)) {
          // races still on the old default follow the new one
          if (Rules.start(race) <= now()) continue;
          const old = deadlines(race, season.hours),
            neu = deadlines(race, hours),
            locked = list('entries').some(entry => entry.raceId === race.id && entry.lock),
            changes = {};
          for (const key in old)
            if (race[key] === old[key] && neu[key] !== old[key] && !(locked && key === 'ratingBy'))
              changes[key] = neu[key];
          if (Object.keys(changes).length) moved.push(['races', race.id, { ...race, ...changes }]);
        }
      await Store.many(moved);
      const count = moved.length;
      toast(count ? `Season saved, deadlines moved for ${count} ${count === 1 ? 'race' : 'races'}` : 'Season saved');
    },
  };
};
const deadlines = (race, hours) => {
  const start = race.date + 'T' + (race.time || '09:00');
  return {
    entryBy: Rules.shiftHours(start, -hours.entry),
    ratingBy: Rules.shiftHours(start, -hours.rating),
    declBy: hours.decl == null ? '' : Rules.shiftHours(start, -hours.decl),
  };
};
// Dialog "race": returns its title, body and what Save does.
DLG.race = args => {
  const race = get('races', args.id) || { seasonId: args.sid, series: 'O', status: 'scheduled' },
    season = get('seasons', race.seasonId),
    count = args.id && list('entries').filter(entry => entry.raceId === args.id),
    locked = count && count.some(entry => entry.lock);
  return {
    title: args.id ? raceName(race) : 'Add race',
    extra: args.id && !count.length && btn('delrace', 'Delete', { id: args.id }, 'text bad'),
    body: html`
      <div class="grid">
        ${field('code', 'Race code', race.code, { req: 1, hint: 'Same as in Sailwave, such as 06O1' })}
        ${field('name', 'Name', race.name, { req: 1 })}
        ${field('series', 'Series', race.series, { options: Object.entries(SERIES) })}
        ${field('status', 'Status', race.status, {
          options: [
            ['scheduled', 'Scheduled'],
            ['postponed', 'Postponed'],
            ['cancelled', 'Cancelled'],
          ],
        })}
        ${field('date', 'Date', race.date, { type: 'date', req: 1 })}
        ${field('time', 'First warning', race.time, { type: 'time' })}
        ${field('from', 'From', race.from)}
        ${field('to', 'To', race.to)}
        ${field('miles', 'Distance, miles', race.miles, { type: 'number', min: 0, step: '0.1' })}
        ${field('weight', 'Points weighting', race.weight, { type: 'number', min: 0, step: '0.05' })}
        ${field('fee', 'Fee for this race', race.fee, {
          type: 'number',
          min: 0,
          step: '0.01',
          hint: 'Leave empty to use the season fee',
        })}
        ${!PLUG.raceDocs && field('siUrl', 'Sailing Instructions link', race.siUrl, { type: 'url' })}
      </div>
      ${PLUG.raceDocs?.(race)}
      <h3>Deadlines, Irish and UK time</h3>
      <p>
        Leave empty to use the season defaults.
        ${season.hours.decl == null ? ' Declarations then stay open until you close them.' : ''}
      </p>
      ${
        locked &&
        html`
          <p class="note">Ratings have been captured for this race. Moving the rating deadline does not change them.</p>
        `
      }
      <div class="grid three">
        ${field('entryBy', 'Entries close', race.entryBy, { type: 'datetime-local' })}
        ${field('ratingBy', 'Rating and certificate', race.ratingBy, { type: 'datetime-local' })}
        ${field('declBy', 'Declarations close', race.declBy, { type: 'datetime-local' })}
        ${PLUG.raceForm?.(race, season)}
      </div>
      ${field('notes', 'Notes for competitors', race.notes, { area: 3, wide: 1 })}
      ${check('declClosed', 'Declarations closed: competitors can no longer sign for this race', race.declClosed)}
      ${check('published', 'Show this race to competitors', race.published)}
    `,
    save: async values => {
      const key = Rules.raceKey(values.code) || values.code,
        id = args.id || race.seasonId + '-' + Rules.slug(key);
      if (!args.id && get('races', id)) return 'That race code is already in this season.';
      const moved =
          args.id &&
          (values.date !== race.date || values.time !== (race.time || '')) &&
          values.entryBy === race.entryBy &&
          values.ratingBy === race.ratingBy &&
          values.declBy === race.declBy,
        byDefault = deadlines(values, season.hours);
      await Store.set('races', id, {
        ...race,
        ...values,
        fee: Rules.num(values.fee),
        miles: Rules.num(values.miles),
        weight: Rules.num(values.weight),
        entryBy: moved ? byDefault.entryBy : values.entryBy || byDefault.entryBy,
        ratingBy: moved ? byDefault.ratingBy : values.ratingBy || byDefault.ratingBy,
        declBy: moved ? byDefault.declBy : values.declBy || byDefault.declBy,
        declClosed: !!values.declClosed,
        published: !!values.published,
        crewBy: moved && values.crewBy === (race.crewBy || '') ? '' : values.crewBy,
      });
      PLUG.raceSaved?.(race, values);
      toast(moved ? 'Race saved, deadlines moved with it' : 'Race saved');
    },
  };
};
// Button action "delrace" (data-act="delrace").
ACT.delrace = async (data, element) => {
  if (!twice(element, 'Press again to delete')) return;
  await Store.del('races', data.id);
  $('#dlg').close();
  toast('Race deleted');
};
// Dialog "copyraces": returns its title, body and what Save does.
DLG.copyraces = args => {
  const to = get('seasons', args.sid),
    from = list('seasons')
      .filter(x => x.id !== args.sid && aRaces(x.id).length)
      .sort((x, y) => y.year - x.year);
  return {
    title: 'Copy races',
    cta: 'Copy as hidden races',
    body: html`
      <p>
        Races keep their weekday, moved to the same week of ${to.year}. They stay hidden until you check and publish them.
      </p>
      <div class="grid">
        ${field('from', 'Copy from', from[0].id, { options: from.map(season => [season.id, season.name]) })}
      </div>
    `,
    save: async values => {
      const from = get('seasons', values.from),
        days = Math.round((Date.UTC(to.year, 0, 1) - Date.UTC(from.year, 0, 1)) / 864e5 / 7) * 7;
      const made = [];
      for (const race of aRaces(values.from)) {
        const id = args.sid + '-' + Rules.slug(Rules.raceKey(race.code) || race.code);
        if (get('races', id)) continue;
        const raceBody = {
          ...race,
          seasonId: args.sid,
          date: Rules.shiftDays(race.date, days),
          status: 'scheduled',
          published: false,
          declClosed: false,
          siUrl: '',
          notes: '',
          crewBy: '',
        };
        made.push(['races', id, { ...raceBody, ...deadlines(raceBody, to.hours) }]);
      }
      await Store.many(made);
      toast(`${made.length} races copied`);
    },
  };
};

/* entries */
VIEW['admin-entries'] = () => {
  const season = currentSeason();
  if (!season) return desk('Entries', noSeason());
  const races = aRaces(season.id);
  if (State.filters.erace == null) State.filters.erace = nextRace(races)?.id || '';
  const rows = Admin.entries(
    entry =>
      entry.seasonId === season.id &&
      (!State.filters.erace || entry.raceId === State.filters.erace) &&
      (!State.filters.ecls || entry.cls === State.filters.ecls),
  ).filter(entry => {
    const boat = get('boats', entry.boatId) || {},
      need = Admin.need(entry),
      wanted = State.filters.eneed;
    return (
      (!State.filters.est || entry.status === State.filters.est) &&
      hit(State.filters.eq, boat.name, boat.sail, boat.club, skipperOf(entry).name) &&
      (!wanted ||
        (Rules.active(entry) &&
          (wanted === 'any'
            ? need.open
            : wanted === 'none'
              ? !need.open
              : ['bad', 'warn'].includes(need[wanted]?.[0]))))
    );
  });
  return desk(
    'Entries',
    html`
      <div class="bar">
        ${filter('erace', 'Race', [
          ['', 'All races'],
          ...races.map(race => [race.id, `${race.code} ${Rules.fDay(race.date)}`]),
        ])}
        ${filter('ecls', 'Class', [['', 'All classes'], ...CLASSES])}
        ${filter('est', 'Entry', [
          ['', 'Any status'],
          ...Object.entries(Rules.entryStatus).filter(x => x[0] !== 'pending'),
        ])}
        ${filter('eneed', 'Outstanding', [
          ['', 'Everything'],
          ['any', 'Anything outstanding'],
          ['rating', 'Rating'],
          ['cert', 'Certificate'],
          ['decl', 'Declaration'],
          ...(PLUG.steps ? [['crew', 'Crew list']] : []),
          ['fee', 'Fee'],
          ['none', 'Ready to race'],
        ])}
        ${search('eq', 'Search')}
      </div>
      <p class="count">${rows.length} ${rows.length === 1 ? 'entry' : 'entries'}</p>
      ${table(
        'ae',
        entryCols.filter(col => !State.filters.erace || col[0] !== 'race'),
        rows,
        'No entries match.',
      )}
    `,
    html`
      ${
        races.length > 0 &&
        btn('open', 'Add entries', { dialog: 'addentries', rid: State.filters.erace || '' }, 'primary')
      }
      ${rows.length > 0 && btn('csventries', 'Export for Sailwave')}
      ${State.filters.erace && rows.length > 0 && PLUG.raceTools?.(State.filters.erace)}
    `,
  );
};
// Dialog "addentries": returns its title, body and what Save does.
DLG.addentries = args => {
  const season = currentSeason(),
    races = aRaces(season.id),
    boats = list('boats').sort((x, y) => x.name.localeCompare(y.name));
  if (!boats.length) return { title: 'Add entries', body: html`<p>Add boats first, on the Boats page.</p>` };
  return {
    title: 'Add entries',
    cta: 'Add entries',
    body: html`
      <div class="grid">
        ${field('race', 'Race', args.rid || nextRace(races)?.id, {
          options: races.map(race => [race.id, `${raceName(race)}, ${Rules.fDay(race.date)}`]),
        })}
      </div>
      <fieldset>
        <legend>Boats</legend>
        <div class="picks">
          ${boats.map(boat => check('boats', html`<b>${boat.name}</b> ${boat.sail}`, false, boat.id))}
        </div>
      </fieldset>
    `,
    save: async (values, formData) => {
      const ids = formData.getAll('boats');
      if (!ids.length) return 'Choose at least one boat.';
      const made = [];
      for (const bid of ids) {
        const id = values.race + '__' + bid,
          boat = get('boats', bid);
        if (get('entries', id)) continue;
        made.push([
          'entries',
          id,
          {
            raceId: values.race,
            seasonId: season.id,
            boatId: bid,
            cls: boat.cls,
            skipperId: boat.skipperId || '',
            status: 'accepted',
            certs: [],
            decl: null,
            log: note(null, 'Entry added by the race office'),
          },
        ]);
      }
      await Store.many(made);
      const count = made.length;
      toast(
        `${count} ${count === 1 ? 'entry' : 'entries'} added${ids.length > count ? `, ${ids.length - count} already there` : ''}`,
      );
    },
  };
};
// Dialog "entry": returns its title, body and what Save does.
DLG.entry = args => {
  const base = get('entries', args.id),
    entry = Admin.full(base),
    race = get('races', entry.raceId),
    boat = get('boats', entry.boatId) || {},
    need = Admin.need(entry),
    current = currentRating(boat),
    passed = now() >= Rules.toMs(race.ratingBy),
    time = now();
  const said = Rules.latest(entry.certs, Infinity);
  return {
    title: `${boat.name}, ${raceName(race)}`,
    extra: btn('delentry', 'Delete', { id: args.id }, 'text bad'),
    body: html`
      <dl class="need">
        ${[
          ['Rating', need.rating],
          ['Certificate', need.cert],
          ['Declaration', need.decl],
          ...(need.crew ? [['Crew list', need.crew]] : []),
          ...(PLUG.officeDay ? [['Race day', PLUG.officeDay(entry, race)]] : []),
          ['Fee', need.fee],
        ].map(([label, state]) => html`<div><dt>${label}</dt><dd>${chip(...state)}</dd></div>`)}
      </dl>
      <div class="grid">
        ${field('status', 'Entry status', base.status, { options: Object.entries(Rules.entryStatus) })}
        ${field('cls', 'Class', entry.cls, { options: classOptions(entry.cls) })}
        ${field('skipperId', 'Owner', entry.skipperId, {
          options: [
            ['', 'Not set'],
            ...list('skippers')
              .sort((x, y) => x.name.localeCompare(y.name))
              .map(person => [person.id, person.name]),
          ],
        })}
      </div>
      <h3>Certificate and rating</h3>
      ${
        PLUG.entryRating?.(entry, race, boat) ||
        html`
          <p>
            On file now: primary ${Rules.tcc(current.tcc) || 'none'}, secondary ${Rules.tcc(current.tcc2) || 'none'}. Deadline ${Rules.fDT(
              race.ratingBy,
            )}
            .
          </p>
        `
      }
      ${
        !passed &&
        html`
          <div class="grid">
            ${field('cert', 'Owner is using', said?.v || '', {
              options: [
                ['', 'Not said'],
                ['primary', 'Primary certificate'],
                ['secondary', 'Secondary certificate'],
              ],
            })}
          </div>
        `
      }
      ${
        passed || Rules.byList
          ? html`
            ${
              Rules.byList &&
              html`
                <details class="over" ${entry.lock?.by === 'office' || (passed && !entry.lock) ? raw('open') : ''}>
                  <summary>${entry.lock?.by === 'office' ? 'Change the override' : 'Set the rating yourself'}</summary>
              `
            }
            <div class="grid">
              ${field('otcc', 'Rating for this race', entry.lock ? Rules.tcc(entry.lock.tcc) : '', {
                type: 'number',
                step: '0.001',
                min: 0.3,
                max: 3,
              })}
              ${field('ocert', 'Certificate', entry.lock?.cert || need.rate.cert, {
                options: [
                  ['primary', 'Primary'],
                  ['secondary', 'Secondary'],
                ],
              })}
              ${field('why', Rules.byList ? 'Reason' : 'Reason for a change after the deadline', '', { wide: 1 })}
            </div>
            ${
              Rules.byList &&
              html`
                <p class="sub">Your rating stays, whatever a later look-up finds.</p>
                ${entry.lock?.by === 'office' && btn('relook', 'Use the list instead', { id: args.id })}
                </details>
              `
            }
          `
          : ''
      }
      <h3>Declaration</h3>
      ${
        entry.decl
          ? html`
            <p>
              Signed by <b>${entry.decl.name}</b>, ${Rules.fDT(entry.decl.at)}
              ${
                entry.decl.by === 'portal'
                  ? ', through the portal'
                  : `, recorded by the race office (${entry.decl.how})`
              }
              . Wording version ${entry.decl.ver}.
            </p>
          `
          : html`
            <p>If the owner signed on paper or by email, record it here.</p>
            <div class="grid">
              ${field('dname', 'Signed by', '')}
              ${field('how', 'How it was received', 'Paper', { options: ['Paper', 'Email', 'Entry form'] })}
            </div>
          `
      }
      ${field('note', 'Note to the competitor', entry.note, { area: 2, wide: 1 })}
      <details>
        <summary>History</summary>
        <ul class="log">
          ${[...(entry.log || [])].reverse().map(line => html`<li>${Rules.fDT(line.at)}: ${line.msg}</li>`)}
        </ul>
      </details>
    `,
    save: async values => {
      const changes = { status: values.status, cls: values.cls, skipperId: values.skipperId, note: values.note };
      let log = base,
        say = x => (log = { log: note(log, x) });
      if (values.status !== base.status) say('Status set to ' + Rules.entryStatus[values.status]);
      if (!passed && now() >= Rules.toMs(race.ratingBy))
        return 'The rating deadline passed while this was open. Close it and open it again.';
      if (!passed && values.cert && values.cert !== said?.v) {
        changes.certs = [...(base.certs || []), { v: values.cert, at: now(), by: 'office' }];
        say(`${values.cert === 'secondary' ? 'Secondary' : 'Primary'} certificate recorded`);
      }
      if (passed || Rules.byList) {
        const amount = Rules.num(values.otcc);
        if (amount != null && (amount !== entry.lock?.tcc || values.ocert !== entry.lock?.cert)) {
          if (!values.why)
            return Rules.byList
              ? 'Give a reason for setting the rating yourself.'
              : 'Give a reason for changing the rating after the deadline.';
          changes.lock = {
            tcc: amount,
            cert: values.ocert,
            at: now(),
            deadline: Rules.toMs(race.ratingBy),
            by: 'office',
            why: values.why,
          };
          say(`Rating set to ${Rules.tcc(amount)} (${values.ocert}) by the race office: ${values.why}`);
        }
      }
      if (values.dname) {
        changes.decl = {
          name: values.dname,
          at: now(),
          how: values.how,
          by: 'office',
          ver: get('seasons', entry.seasonId).declVer || 1,
        };
        say(`Declaration by ${values.dname} recorded (${values.how})`);
      }
      await Store.patch('entries', args.id, { ...changes, log: log.log || [] });
      toast('Entry saved');
    },
  };
};
// Button action "delentry" (data-act="delentry").
ACT.delentry = async (data, element) => {
  if (!twice(element, 'Press again to delete')) return;
  await Store.del('entries', data.id);
  $('#dlg').close();
  toast('Entry deleted');
};
// Button action "csventries" (data-act="csventries").
ACT.csventries = () => {
  const season = currentSeason(),
    race = get('races', State.filters.erace),
    entries = Admin.entries(entry => entry.seasonId === season.id && (!race || entry.raceId === race.id)).filter(
      Rules.active,
    ),
    seen = new Set(),
    rows = [];
  for (const entry of entries) {
    const boat = get('boats', entry.boatId);
    if (!boat || (!race && seen.has(boat.id))) continue;
    seen.add(boat.id);
    const rating = race
      ? Admin.need(entry).rate.tcc
      : Rules.byList
        ? Rules.listed(boat, entry.cls, 'primary')
        : currentRating(boat).tcc;
    rows.push([
      entry.cls,
      boat.name,
      boat.sail,
      boat.design,
      boat.club,
      skipperOf(entry).name,
      Rules.tcc(rating),
      Rules.ircClass(season, entry.cls, Rules.num(rating)) || '',
    ]);
  }
  return save(
    `isora-${race ? Rules.slug(race.code) : season.year}-sailwave.csv`,
    Rules.csv([['Fleet', 'Boat', 'SailNo', 'Division', 'Club', 'HelmName', 'Rating', 'Class'], ...rows]),
    'Sailwave competitor list',
  );
};

/* fees */
VIEW['admin-fees'] = () => {
  const season = currentSeason();
  if (!season) return desk('Fees', noSeason());
  const ids = [
    ...new Set([
      ...list('entries')
        .filter(entry => entry.seasonId === season.id)
        .map(entry => entry.boatId),
      ...list('accounts')
        .filter(account => account.id.startsWith(season.id + '__'))
        .map(account => account.id.split('__')[1]),
    ]),
  ];
  const all = ids.map(boatId => Admin.account(season.id, boatId)),
    rows = all.filter(
      account =>
        hit(State.filters.fq, boatName(account.bid), get('boats', account.bid)?.sail) &&
        (!State.filters.fst ||
          (State.filters.fst === 'due' ? account.paid < account.due : account.paid >= account.due)),
    ),
    sum = key => all.reduce((sum, account) => sum + account[key], 0);
  return desk(
    'Fees',
    html`
      ${PLUG.feesTop?.(season)}
      <div class="figs">
        ${[
          [Rules.money(sum('due'), season.currency), 'due in all'],
          [Rules.money(sum('paid'), season.currency), 'received'],
          [all.filter(account => account.paid < account.due).length, 'boats still to pay'],
        ].map(([count, label]) => html`<div><b>${count}</b>${label}</div>`)}
      </div>
      <div class="bar">
        ${search('fq', 'Search boats')}
        ${filter('fst', 'Payment', [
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
            account =>
              btn(
                'open',
                html`<b>${boatName(account.bid)}</b> ${get('boats', account.bid)?.sail}`,
                { dialog: 'account', sid: season.id, bid: account.bid },
                'text',
              ),
          ],
          [
            'c',
            'Entry type',
            account =>
              html`${CAT[account.cat]}${account.capped && html` <span class="sub">capped at the block fee</span>`}`,
          ],
          ['r', 'Races', account => account.races.length, account => account.races.length, 1],
          ['d', 'Due', account => Rules.money(account.due, season.currency), account => account.due],
          ['p', 'Paid', account => Rules.money(account.paid, season.currency), account => account.paid],
          [
            's',
            'Balance',
            account =>
              account.refund
                ? chip('bad', Rules.money(account.refund, season.currency) + ' refund due')
                : account.paid >= account.due
                  ? chip(
                      'ok',
                      account.paid > account.due
                        ? Rules.money(account.paid - account.due, season.currency) + ' over'
                        : 'Settled',
                    )
                  : chip('warn', Rules.money(account.due - account.paid, season.currency) + ' due'),
            account => account.due - account.paid,
          ],
        ],
        rows,
        'No boats have entered this season yet.',
      )}
      ${PLUG.feesExtra?.(season)}
    `,
  );
};
// Dialog "account": returns its title, body and what Save does.
DLG.account = data => {
  const season = get('seasons', data.sid),
    account = Admin.account(data.sid, data.bid);
  return {
    title: `${boatName(data.bid)}, ${season.name} fees`,
    body: html`
      <div class="grid">
        ${field('cat', 'Entry type', account.cat, {
          options: [
            ['single', 'Per race'],
            ['block', 'Block entry'],
            ['sponsor', 'Sponsor entry'],
          ],
        })}
      </div>
      <p>
        ${account.races.length} ${account.races.length === 1 ? 'race' : 'races'}, ${Rules.money(
          account.due,
          season.currency,
        )} due, ${Rules.money(account.paid, season.currency)} received.
      </p>
      ${
        (account.payments || []).length > 0 &&
        html`
          <ul class="log">
            ${account.payments.map(
              payment => html`
                <li>
                  ${Rules.fFull(payment.date)}: ${Rules.money(payment.amt, season.currency)}, ${payment.method}
                  ${payment.ref ? ', ' + payment.ref : ''}
                </li>
              `,
            )}
          </ul>
        `
      }
      ${PLUG.onlineList?.(data.sid, data.bid)}
      <h3>Record a payment</h3>
      <div class="grid">
        ${field('amt', 'Amount', '', { type: 'number', step: '0.01', hint: 'Use a minus figure for a refund' })}
        ${field('date', 'Date', Rules.toLocal(now()).slice(0, 10), { type: 'date' })}
        ${field('method', 'Method', 'PayPal', { options: ['PayPal', 'Card', 'Bank transfer', 'Cash', 'Other'] })}
        ${field('ref', 'Reference')}
      </div>
    `,
    save: async values => {
      const amount = Rules.num(values.amt),
        boat = get('boats', data.bid)?.portal,
        asked = boat && get('portal', boat.uid)?.cats?.[data.sid + '_' + boat.bid];
      await Store.set('accounts', account.id, {
        cat: values.cat,
        ...(values.cat !== account.cat && asked ? { asked } : account.asked && { asked: account.asked }),
        payments: [
          ...(account.payments || []),
          ...(amount ? [{ amt: amount, date: values.date, method: values.method, ref: values.ref }] : []),
        ],
      });
      toast(amount ? 'Payment recorded' : 'Saved');
    },
  };
};

/* boats, skippers, clubs */
const rateOf = (boat, cert = 'primary') =>
  Rules.byList ? Rules.listed(boat, boat.cls, cert) : currentRating(boat)[cert === 'secondary' ? 'tcc2' : 'tcc'];
// Page #admin-boats.
VIEW['admin-boats'] = () => {
  const rows = list('boats').filter(
    boat =>
      hit(State.filters.bq, boat.name, boat.sail, boat.design, boat.club, get('skippers', boat.skipperId)?.name) &&
      (!State.filters.bcls || boat.cls === State.filters.bcls) &&
      (!State.filters.brat ||
        (State.filters.brat === 'none' ? rateOf(boat) == null : rateOf(boat, 'secondary') != null)),
  );
  return desk(
    'Boats',
    html`
      <div class="bar">
        ${search('bq', 'Search boat, sail number, design, club or owner')}
        ${filter('bcls', 'Class', [['', 'All classes'], ...CLASSES])}
        ${filter('brat', 'Ratings', [
          ['', 'All'],
          ['none', Rules.byList ? 'No rating from the list' : 'No rating on file'],
          ['two', 'Has a secondary certificate'],
        ])}
      </div>
      <p class="count">${rows.length} ${rows.length === 1 ? 'boat' : 'boats'}</p>
      ${PLUG.lists?.()}
      ${table(
        'boats',
        [
          ['n', 'Boat', boat => btn('open', html`<b>${boat.name}</b>`, { dialog: 'boat', id: boat.id }, 'text')],
          ['s', 'Sail number', boat => boat.sail],
          ['d', 'Design', boat => boat.design, , 1],
          ['c', 'Class', boat => boat.cls],
          ['cl', 'Club', boat => boat.club, , 1],
          ['sk', 'Owner', boat => get('skippers', boat.skipperId)?.name],
          [
            'p',
            'Primary',
            boat =>
              Rules.tcc(rateOf(boat)) ||
              (boat.list ? chip('bad', Rules.LOOK[boat.list.st] || Rules.LOOK.nocert) : chip('warn', 'None')),
            boat => rateOf(boat) || 0,
          ],
          ['r2', 'Secondary', boat => Rules.tcc(rateOf(boat, 'secondary')), boat => rateOf(boat, 'secondary') || 0],
        ],
        [...rows].sort((a, b) => a.name.localeCompare(b.name)),
        list('boats').length
          ? 'No boat matches.'
          : 'No boats yet. Add one, or import a list on the Sailwave results page.',
      )}
    `,
    btn('open', 'Add boat', { dialog: 'boat' }, 'primary'),
  );
};
// Dialog "boat": returns its title, body and what Save does.
DLG.boat = args => {
  const boat = get('boats', args.id) || {},
    used = args.id && list('entries').some(entry => entry.boatId === args.id);
  return {
    title: args.id ? boat.name : 'Add boat',
    extra: args.id && !used && btn('del', 'Delete', { collection: 'boats', id: args.id }, 'text bad'),
    body: html`
      ${boatFields(
        { ...boat, ...currentRating(boat) },
        list('clubs').map(club => club.name),
      )}
      <div class="grid">
        ${field('skipperId', 'Owner', boat.skipperId, {
          options: [
            ['', 'Not set'],
            ...list('skippers')
              .sort((x, y) => x.name.localeCompare(y.name))
              .map(person => [person.id, person.name]),
          ],
        })}
      </div>
      ${PLUG.boatRating?.(boat)}
      ${
        (boat.ratings || []).length > 0 &&
        html`
          <h3>${Rules.byList ? 'Ratings the owner gave' : 'Rating history'}</h3>
          ${!Rules.byList && html`<p>Each race uses the last rating recorded at or before its deadline.</p>`}
          <ul class="log">
            ${[...boat.ratings].reverse().map(
              rating => html`
                <li>
                  ${Rules.fFull(Rules.toLocal(rating.at))} ${Rules.toLocal(rating.at).slice(11)}: primary ${
                    Rules.tcc(rating.p) || 'none'
                  }
                  , secondary ${Rules.tcc(rating.s) || 'none'} (${rating.src})
                </li>
              `,
            )}
          </ul>
        `
      }
    `,
    save: async values => {
      const { tcc, tcc2, ...boatBody } = readBoat(values),
        dup = list('boats').find(
          other => other.id !== args.id && Rules.normSail(other.sail) === Rules.normSail(values.sail),
        );
      if (dup) return `${dup.name} already has that sail number.`;
      await Store.set('boats', args.id || Rules.uid(), {
        ...boat,
        ...boatBody,
        ratings: addRating(boat, tcc, tcc2, now(), 'race office'),
      });
      toast('Boat saved');
    },
  };
};
// Page #admin-skippers.
VIEW['admin-skippers'] = () => {
  const rows = list('skippers').filter(owner =>
    hit(State.filters.kq, owner.name, owner.email, owner.club, owner.mobile),
  );
  return desk(
    'Owners',
    html`
      <div class="bar">${search('kq', 'Search name, email or phone')}</div>
      <p class="count">${rows.length} ${rows.length === 1 ? 'owner' : 'owners'}</p>
      ${table(
        'sk',
        [
          ['n', 'Owner', owner => btn('open', html`<b>${owner.name}</b>`, { dialog: 'skipper', id: owner.id }, 'text')],
          [
            'b',
            'Boats',
            owner =>
              list('boats')
                .filter(boat => boat.skipperId === owner.id)
                .map(boat => boat.name)
                .join(', '),
          ],
          ['c', 'Club', owner => owner.club, , 1],
          ['e', 'Email', owner => owner.email],
          ['m', 'Mobile', owner => owner.mobile],
          ['sh', 'Shore contact', owner => [owner.shoreName, owner.shorePhone].filter(Boolean).join(', ')],
        ],
        [...rows].sort((a, b) => a.name.localeCompare(b.name)),
        'No owners match.',
      )}
    `,
    btn('open', 'Add owner', { dialog: 'skipper' }, 'primary'),
  );
};
// Dialog "skipper": returns its title, body and what Save does.
DLG.skipper = args => {
  const owner = get('skippers', args.id) || {},
    used =
      args.id &&
      (list('boats').some(boat => boat.skipperId === args.id) ||
        list('entries').some(entry => entry.skipperId === args.id));
  return {
    title: args.id ? owner.name : 'Add owner',
    extra: args.id && !used && btn('del', 'Delete', { collection: 'skippers', id: args.id }, 'text bad'),
    body: html`
      <div class="grid">
        ${field('name', 'Full name', owner.name, { req: 1 })}
        ${clubField(
          owner.club,
          list('clubs').map(club => club.name),
        )}
        ${field('email', 'Email', owner.email, { type: 'email' })}
        ${field('mobile', 'Mobile', owner.mobile, { type: 'tel' })}
        ${field('address', 'Postal address', owner.address, { area: 2, wide: 1 })}
      </div>
      <h3>Shore contact</h3>
      <div class="grid">
        ${field('shoreName', 'Name', owner.shoreName)}
        ${field('shoreRel', 'Relationship', owner.shoreRel, { options: REL })}
        ${field('shorePhone', 'Phone', owner.shorePhone, { type: 'tel' })}
        ${field('shoreEmail', 'Email', owner.shoreEmail, { type: 'email' })}
      </div>
    `,
    save: async values => {
      await Store.set('skippers', args.id || Rules.uid(), { ...owner, ...values });
      toast('Owner saved');
    },
  };
};
// Page #admin-clubs.
VIEW['admin-clubs'] = () => {
  const rows = list('clubs').filter(club => hit(State.filters.cq, club.name, club.short, club.place));
  return desk(
    'Clubs',
    html`
      <div class="bar">${search('cq', 'Search clubs')}</div>
      ${table(
        'clubs',
        [
          ['n', 'Club', club => btn('open', html`<b>${club.name}</b>`, { dialog: 'club', id: club.id }, 'text')],
          ['s', 'Short name', club => club.short],
          ['p', 'Country', club => club.place],
          [
            'b',
            'Boats',
            club => list('boats').filter(boat => boat.club === club.name).length,
            club => list('boats').filter(boat => boat.club === club.name).length,
          ],
          [
            'w',
            'Website',
            club => web(club.url) && html`<a href="${web(club.url)}">${club.url.replace(/^https:\/\//, '')}</a>`,
          ],
        ],
        [...rows].sort((a, b) => a.name.localeCompare(b.name)),
        'No clubs match.',
      )}
    `,
    btn('open', 'Add club', { dialog: 'club' }, 'primary'),
  );
};
// Dialog "club": returns its title, body and what Save does.
DLG.club = args => {
  const club = get('clubs', args.id) || {};
  return {
    title: args.id ? club.name : 'Add club',
    extra:
      args.id &&
      !list('boats').some(boat => boat.club === club.name) &&
      btn('del', 'Delete', { collection: 'clubs', id: args.id }, 'text bad'),
    body: html`
      <div class="grid">
        ${field('name', 'Name', club.name, { req: 1 })}
        ${field('short', 'Short name', club.short, { hint: 'As Sailwave may show it, such as CHPSC' })}
        ${field('place', 'Country', club.place, {
          options: ['', 'Ireland', 'Northern Ireland', 'Wales', 'England', 'Isle of Man', 'Scotland', 'Other'],
        })}
        ${field('url', 'Website', club.url, { type: 'url', hint: 'Starts with https://' })}
      </div>
    `,
    save: async values => {
      await Store.many([
        ['clubs', args.id || Rules.slug(values.name), { ...club, ...values }],
        ...(args.id && club.name !== values.name
          ? list('boats')
              .filter(boat => boat.club === club.name)
              .map(boat => ['boats', boat.id, { ...boat, club: values.name }])
          : []),
      ]);
      toast('Club saved');
    },
  };
};
// Button action "del" (data-act="del").
ACT.del = async (data, element) => {
  if (!twice(element, 'Press again to delete')) return;
  await Store.del(data.collection, data.id);
  $('#dlg').close();
  toast('Deleted');
};
const clubName = clubText =>
  list('clubs').find(
    club => Rules.sameName(club.name, clubText) || (club.short && Rules.sameName(club.short, clubText)),
  )?.name ||
  clubText ||
  '';

/* ---------- Sailwave: read, review, save as draft, publish ---------- */
Admin.pubDoc = published => {
  const { id, source, at, ...doc } = published;
  return doc;
};
Admin.isPublished = (pid, published) => {
  const { id, ...current } = get('public', pid) || {};
  return Rules.canon(current) === Rules.canon(Admin.pubDoc(published));
};
Admin.findBoat = sail => {
  const sailKey = Rules.normSail(sail),
    all = list('boats'),
    exact = all.find(boat => Rules.normSail(boat.sail) === sailKey);
  if (exact) return exact;
  const tail = x => Rules.normSail(x).replace(/^(GBR|IRL|FRA|NED|GER|BEL|USA)/, ''),
    near = all.filter(boat => tail(boat.sail) === tail(sailKey));
  return near.length === 1 ? near[0] : null;
};
Admin.read = (text, name) => {
  const imported = Rules.parseSailwave(text, name),
    season = currentSeason(),
    races = aRaces(season.id);
  if (!imported.kind || (imported.kind === 'page' && !imported.races.length && !imported.standings.length)) return null;
  imported.source = name;
  imported.provisional = !/final/i.test(imported.note);
  for (const race of imported.races) {
    const match =
      races.find(x => race.key && Rules.raceKey(x.code) === race.key) ||
      (race.no && races.find(x => Rules.raceNo(x.code) === race.no));
    race.raceId = match?.id || '';
  }
  imported.boats = Rules.boatsIn(imported).map(boat => {
    const match = Admin.findBoat(boat.sail);
    return { ...boat, to: match ? match.id : 'new' };
  });
  return imported;
};
Admin.warnings = imported => {
  const warnings = [],
    used = {};
  for (const parsed of imported.races) {
    const race = get('races', parsed.raceId);
    if (!race) {
      if (parsed.raceId !== 'skip')
        warnings.push([parsed.label, 'does not match a race in this season. Choose one below or it will be left out.']);
      continue;
    }
    if (used[race.id]) warnings.push([parsed.label, `goes to the same race as ${used[race.id]}.`]);
    used[race.id] = parsed.label;
    if (parsed.date && parsed.date !== race.date)
      warnings.push([
        race.code,
        `is dated ${Rules.fFull(parsed.date)} in Sailwave and ${Rules.fFull(race.date)} in the schedule.`,
      ]);
    const entries = Admin.entries(entry => entry.raceId === race.id).filter(Rules.active),
      seen = new Set();
    for (const table of parsed.tables) {
      const columns = Rules.columns(table.cols),
        here = new Set();
      for (const { c: cells } of table.rows) {
        const sailKey = Rules.normSail(cells[columns.sail]),
          boat = imported.boats.find(x => x.key === sailKey),
          bid = boat?.to;
        if (here.has(sailKey)) warnings.push([race.code, `${cells[columns.sail]} appears twice in ${table.title}.`]);
        here.add(sailKey);
        if (!entries.length) continue;
        seen.add(bid);
        const entry = entries.find(x => x.boatId === bid),
          amount = columns.rating != null ? Rules.num(cells[columns.rating]) : null;
        if (!entry) {
          if (!/DNC/.test(cells.join(' ')))
            warnings.push([race.code, `${cells[columns.boat] || cells[columns.sail]} has a result but no entry.`]);
        } else {
          const rating = Admin.need(entry).rate;
          if (amount != null && rating.tcc != null && Math.abs(amount - rating.tcc) > 0.0005)
            warnings.push([
              race.code,
              `${boatName(entry.boatId)} was scored on ${Rules.tcc(amount)}, but ${Rules.tcc(rating.tcc)} (${rating.cert}) ${rating.locked ? 'was captured' : 'is on file'}.`,
            ]);
        }
      }
    }
    for (const entry of entries)
      if (!seen.has(entry.boatId))
        warnings.push([race.code, `${boatName(entry.boatId)} entered but is not in the results.`]);
  }
  return warnings;
};
// Page #admin-results.
VIEW['admin-results'] = () => {
  const season = currentSeason();
  if (!season) return desk('Sailwave results', noSeason());
  const imported = State.importing;
  if (imported) return review(imported);
  const races = aRaces(season.id),
    standings = list('standings').filter(x => x.seasonId === season.id),
    sets = [
      ...standings.map(published => ({
        doc: published,
        pid: 's_' + published.id,
        collection: 'standings',
        name: published.title,
        date: '',
      })),
      ...races
        .filter(race => get('results', race.id))
        .map(race => ({
          doc: get('results', race.id),
          pid: 'r_' + race.id,
          collection: 'results',
          name: raceName(race),
          date: race.date,
        })),
    ];
  return desk(
    'Sailwave results',
    html`
      <div class="drop" id="drop">
        <div>
          <h2>Import from Sailwave</h2>
          <p>
            Use the results page Sailwave publishes (.htm), or a CSV export of a race, a series or a competitor list. You check everything before it is saved, and nothing reaches competitors until you publish it.
          </p>
        </div>
        <div>
          <label class="filebtn">
            <input type="file" id="swfile" accept=".htm,.html,.csv,.txt" data-act-change="swfile">
            <span>Choose a file</span>
          </label>
          ${btn('open', 'Paste instead', { dialog: 'paste' })}
        </div>
      </div>
      <h2>Result sets for ${season.name}</h2>
      ${table(
        'sets',
        [
          ['n', 'Set', x => html`<b>${x.name}</b>`],
          ['d', 'Race date', row => row.date && Rules.fDay(row.date), row => row.date],
          [
            'b',
            'Boats',
            x => x.doc.tables.reduce((sum, table) => sum + table.rows.length, 0),
            x => x.doc.tables.reduce((sum, table) => sum + table.rows.length, 0),
          ],
          ['i', 'Imported', x => html`${Rules.fDT(x.doc.at)} <span class="sub">${x.doc.source}</span>`, x => x.doc.at],
          [
            'k',
            'Standing',
            row =>
              btn(
                'provis',
                row.doc.provisional ? 'Provisional' : 'Final',
                { collection: row.collection, id: row.doc.id },
                'text',
              ),
          ],
          [
            'p',
            'Status',
            row =>
              Admin.isPublished(row.pid, row.doc)
                ? chip('ok', 'Published')
                : get('public', row.pid)
                  ? chip('warn', 'Changed since publishing')
                  : chip('warn', 'Draft'),
          ],
          [
            'a',
            '',
            row =>
              html`
                ${
                  !Admin.isPublished(row.pid, row.doc) &&
                  btn('pubset', 'Publish', { collection: row.collection, id: row.doc.id, pid: row.pid }, 'primary')
                }
                ${
                  get('public', row.pid)
                    ? btn('unpub', 'Take down', { pid: row.pid })
                    : btn('delset', 'Delete', { collection: row.collection, id: row.doc.id })
                }
              `,
          ],
        ],
        sets,
        'No results have been imported for this season.',
      )}
    `,
    sets.some(row => !Admin.isPublished(row.pid, row.doc)) && btn('puball', 'Publish all drafts', {}, 'primary'),
  );
};
const review = imported => {
  const season = currentSeason(),
    races = aRaces(season.id),
    warn = Admin.warnings(imported),
    fresh = imported.boats.filter(boat => boat.to === 'new');
  return desk(
    'Check the import',
    html`
      <p>
        <b>${imported.title || (imported.source === 'pasted' ? 'Pasted rows' : imported.source)}</b>
        ${imported.note && ', ' + imported.note.charAt(0).toLowerCase() + imported.note.slice(1)}. ${[
          imported.races.length && `${imported.races.length} ${imported.races.length === 1 ? 'race' : 'races'}`,
          imported.standings.length &&
            `${imported.standings.length} series ${imported.standings.length === 1 ? 'table' : 'tables'}`,
          `${imported.boats.length} boats`,
        ]
          .filter(Boolean)
          .join(', ')}
        , going into <b>${season.name}</b>.
      </p>
      ${
        warn.length
          ? html`
            <div class="note">
              <b>${warn.length} ${warn.length === 1 ? 'thing' : 'things'} to check</b>
              <ul>${warn.slice(0, 40).map(([title, detail]) => html`<li><b>${title}</b> ${detail}</li>`)}</ul>
              ${warn.length > 40 && html`<p>And ${warn.length - 40} more.</p>`}
            </div>
          `
          : html`<p>${chip('ok', 'No problems found')}</p>`
      }
      ${
        imported.standings.length > 0 &&
        html`
          <h2>Series tables</h2>
          <label class="field">
            <span>Published as</span>
            <input id="imptitle" data-act-change="imptitle" value="${imported.stTitle}">
          </label>
          <p class="sub">${imported.standings.map(table => `${table.title} (${table.rows.length})`).join(', ')}</p>
        `
      }
      ${
        imported.races.length > 0 &&
        html`
          <h2>Races</h2>
          ${table(
            'impr',
            [
              [
                'l',
                'In Sailwave',
                race =>
                  html`<b>${race.label}</b>${race.date && html` <span class="sub">${Rules.fDay(race.date)}</span>`}`,
              ],
              ['t', 'Classes', race => race.tables.map(table => `${table.title} (${table.rows.length})`).join(', ')],
              [
                'to',
                'Goes to',
                race =>
                  html`
                    <select id="imp-r-${imported.races.indexOf(race)}" aria-label="Race for ${race.label}" data-act-change="imprace" data-index="${imported.races.indexOf(
                      race,
                    )}">
                      ${opts(
                        [['', 'Choose a race'], ['skip', 'Leave out'], ...races.map(x => [x.id, raceName(x)])],
                        race.raceId,
                      )}
                    </select>
                  `,
              ],
            ],
            imported.races,
            '',
          )}
        `
      }
      <h2>Boats</h2>
      <p>
        ${imported.boats.length - fresh.length} already on file. ${fresh.length} not found by sail number: they will be added unless you match or skip them.
        ${
          imported.kind === 'boats'
            ? ' Ratings in this list are recorded for every matched boat.'
            : ' Ratings already on file are not changed.'
        }
      </p>
      ${table(
        'impb',
        [
          ['b', 'Boat', boat => html`<b>${boat.name || boat.sail}</b> <span class="sub">${boat.sail}</span>`],
          ['d', 'Design', boat => boat.design],
          ['s', 'Owner', boat => boat.skipper],
          ['r', 'Rating', boat => Rules.tcc(boat.rating), boat => boat.rating || 0],
          [
            'to',
            'On file as',
            event =>
              html`
                <select id="imp-b-${event.key}" aria-label="Match for ${event.name || event.sail}" data-act-change="impboat" data-key="${event.key}">
                  ${opts(
                    [
                      ['new', 'Add as a new boat'],
                      ['skip', 'Do not add'],
                      ...list('boats')
                        .sort((x, y) => x.name.localeCompare(y.name))
                        .map(boat => [boat.id, `${boat.name} ${boat.sail}`]),
                    ],
                    event.to,
                  )}
                </select>
              `,
          ],
        ],
        imported.kind === 'boats'
          ? imported.boats
          : fresh.concat(imported.boats.filter(boat => boat.touched && boat.to !== 'new')),
        'Every boat is already on file.',
      )}
      <div class="act">
        ${btn(
          'impsave',
          imported.saving ? 'Saving' : imported.kind === 'boats' ? 'Save boats' : 'Save as draft',
          {},
          'primary',
        )}
        ${btn('impcancel', 'Discard import')}
      </div>
    `,
  );
};
Admin.take = (text, name) => {
  const imported = Admin.read(text, name);
  if (!imported) {
    toast(
      'That file has no Sailwave results or sail numbers in it. Use the published .htm page or a CSV export.',
      true,
    );
    return false;
  }
  imported.stTitle = (imported.title || currentSeason().name + ' series').replace(/\s+-\s+/, ' ');
  State.importing = imported;
  render();
  scrollTo(0, 0);
  return true;
};
// Button action "swfile" (data-act="swfile").
ACT.swfile = async (data, element) => {
  const file = element.files[0];
  if (!file) return;
  if (/\.blw$/i.test(file.name))
    return toast(
      'That is the Sailwave working file. Publish the results from Sailwave and import the .htm page.',
      true,
    );
  Admin.take(Rules.decode(await file.arrayBuffer()), file.name);
};
for (const type of ['dragover', 'drop'])
  ROOT.addEventListener(type, async event => {
    if (!$('#drop')) return;
    event.preventDefault();
    if (type === 'drop' && event.dataTransfer.files[0]) ACT.swfile({}, { files: event.dataTransfer.files });
  });
// Dialog "paste": returns its title, body and what Save does.
DLG.paste = () => ({
  title: 'Paste from Sailwave',
  cta: 'Check it',
  body: html`${field('text', 'CSV rows with their heading line, or the source of a results page', '', {
    area: 12,
    wide: 1,
    req: 1,
  })}`,
  save: values => (Admin.take(values.text, 'pasted') ? '' : 'No sail number column was found.'),
});
// Button action "imprace" (data-act="imprace").
ACT.imprace = data => {
  State.importing.races[data.index].raceId = data.value;
  render();
};
// Button action "impboat" (data-act="impboat").
ACT.impboat = data => {
  const boat = State.importing.boats.find(x => x.key === data.key);
  boat.to = data.value;
  boat.touched = true;
  render();
};
// Button action "imptitle" (data-act="imptitle").
ACT.imptitle = data => {
  State.importing.stTitle = data.value;
};
// Button action "impcancel" (data-act="impcancel").
ACT.impcancel = () => {
  State.importing = null;
  render();
};
// Button action "impsave" (data-act="impsave").
ACT.impsave = async (data, element) => {
  const imported = State.importing,
    season = currentSeason();
  if (imported.saving) return;
  imported.saving = true;
  element.disabled = true;
  let added = 0;
  const batch = [],
    placed = [];
  try {
    for (const boat of imported.boats) {
      if (boat.to === 'skip') continue;
      const cur = get('boats', boat.to);
      if (cur && imported.kind !== 'boats') continue;
      if (cur) {
        if (boat.rating != null) {
          const current = currentRating(cur),
            added = addRating(cur, boat.rating, boat.rating2 ?? current.tcc2, now(), 'import');
          if (added !== cur.ratings) batch.push(['boats', cur.id, { ...cur, ratings: added }]);
        }
        continue;
      }
      const id = Rules.uid(),
        owner = await Admin.skipper(boat.skipper, null, null, batch),
        cls = /ytc/i.test(boat.fleet)
          ? 'YTC'
          : /2|two/i.test(boat.fleet) && /hand/i.test(boat.fleet)
            ? 'IRC 2-Handed'
            : 'IRC';
      const doc = {
        name: boat.name || boat.sail,
        sail: boat.sail,
        design: boat.design,
        club: clubName(boat.club),
        cls,
        skipperId: owner,
        ratings:
          boat.rating != null || boat.rating2 != null
            ? [{ p: boat.rating, s: boat.rating2, at: now(), src: 'import' }]
            : [],
      };
      State.all.boats.set(id, { ...doc, id });
      batch.push(['boats', id, doc]);
      placed.push([boat, id]);
      added++;
    }
    if (batch.length) {
      toast('Saving boats');
      await Store.many(batch);
    }
    for (const [boat, id] of placed) boat.to = id;
    const base = { provisional: imported.provisional, note: imported.note, source: imported.source, at: now() },
      strip = table => ({ title: table.title, caption: table.caption, cols: table.cols, rows: table.rows });
    await Store.many(
      imported.races
        .filter(race => get('races', race.raceId))
        .map(race => [
          'results',
          race.raceId,
          { ...base, seasonId: season.id, raceId: race.raceId, tables: race.tables.map(strip) },
        ])
        .concat(
          imported.standings.length
            ? [
                [
                  'standings',
                  season.id + '-' + Rules.slug(imported.stTitle),
                  { ...base, seasonId: season.id, title: imported.stTitle, tables: imported.standings.map(strip) },
                ],
              ]
            : [],
        ),
    );
    State.importing = null;
    toast(imported.kind === 'boats' ? `${added} boats added` : 'Saved as draft. Publish when you are happy with it.');
    render();
  } catch (error) {
    imported.saving = false;
    render();
    throw error;
  }
};
// Button action "pubset" (data-act="pubset").
ACT.pubset = async data => {
  await Store.set('public', data.pid, Admin.pubDoc(get(data.collection, data.id)));
  toast('Published');
};
// Button action "unpub" (data-act="unpub").
ACT.unpub = async (data, element) => {
  if (!twice(element, 'Press again to take down')) return;
  await Store.del('public', data.pid);
  toast('Taken down');
};
// Button action "delset" (data-act="delset").
ACT.delset = async (data, element) => {
  if (!twice(element, 'Press again to delete')) return;
  await Store.del(data.collection, data.id);
  toast('Deleted');
};
// Button action "provis" (data-act="provis").
ACT.provis = async data => {
  await Store.patch(data.collection, data.id, { provisional: !get(data.collection, data.id).provisional });
};
// Button action "puball" (data-act="puball").
ACT.puball = async (data, element) => {
  element.disabled = true;
  const season = currentSeason();
  await Store.many(
    [
      ['standings', 's_'],
      ['results', 'r_'],
    ].flatMap(([collection, prefix]) =>
      list(collection)
        .filter(result => result.seasonId === season.id && !Admin.isPublished(prefix + result.id, result))
        .map(doc => ['public', prefix + doc.id, Admin.pubDoc(doc)]),
    ),
  );
  toast('Published');
};

/* ---------- links and copies for the Joomla site ---------- */
const plain = (cols, rows) =>
  esc(
    html`
      <table class="table">
        <thead><tr>${cols.map(col => html`<th>${col}</th>`)}</tr></thead>
        <tbody>${rows.map(row => html`<tr>${row.map(cell => html`<td>${cell}</td>`)}</tr>`)}</tbody>
      </table>
    `,
  );
// Page #admin-share.
VIEW['admin-share'] = () => {
  const season = currentSeason();
  if (!season) return desk('Website links', noSeason());
  const base = get('settings', 'site')?.url || State.host || '',
    races = pubRaces(season.id),
    pages = [
      ['Race schedule', 'schedule'],
      ['Entry lists', 'entries'],
      ['Results', 'results'],
      ['Enter a race', 'enter'],
      ...(PLUG.pages || []),
      ...races.map(race => [raceName(race), 'race-' + race.id]),
    ];
  return desk(
    'Website links',
    html`
      <div class="bar">
        <label class="f grow">
          <span>Address of this app</span>
          <input id="siteurl" type="url" value="${base}" data-act-change="siteurl" placeholder="https://">
        </label>
      </div>
      <h2>Joomla menu links</h2>
      <p>
        ${
          PLUG.menuHelp ||
          'In Joomla, add a menu item of type URL and paste the address. Each page of the app has its own.'
        }
      </p>
      ${table(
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
      <p>
        Published information as an HTML table. Paste it in the editor's code view. Anyone can read it on isora.org
        ${State.host ? '' : ', without signing in here'}. It is a copy, so paste again after a change.
      </p>
      <div class="tools">
        ${btn('snip', 'Race schedule', { key: 'schedule' })}
        ${btn('snip', 'Entry list for the next race', { key: 'entries' })}
        ${btn('snip', 'Series standings', { key: 'standings' })}
      </div>
      <h2>Data feed</h2>
      <p>
        All published data as JSON, in the same shape this app uses: seasons, races, entries, results and standings. No contact details are in it.
      </p>
      <div class="tools">${btn('feed', 'Download JSON')}</div>
      ${PLUG.share?.()}
    `,
  );
};
// Button action "siteurl" (data-act="siteurl").
ACT.siteurl = async data => {
  if (data.value && !web(data.value)) return toast('The address must start with https://', true);
  await Store.set('settings', 'site', { url: data.value.replace(/#.*$/, '') });
  toast('Address saved');
};
// Button action "copylink" (data-act="copylink").
ACT.copylink = data => copy((get('settings', 'site')?.url || State.host || '') + '#' + data.to, 'Link');
// Button action "snip" (data-act="snip").
ACT.snip = data => {
  const season = currentSeason(),
    races = pubRaces(season.id),
    next = nextRace(races) || races.at(-1);
  if (!next) return toast('No races are published in this season', true);
  if (data.key === 'schedule')
    return copy(
      plain(
        ['Race', 'Name', 'Date', 'Course', 'Entries close'],
        races.map(race => [
          race.code,
          race.name,
          Rules.fFull(race.date),
          route(race) || SERIES[race.series],
          Rules.fDT(race.entryBy),
        ]),
      ),
      'Schedule',
    );
  if (data.key === 'entries')
    return copy(
      `<h3>${esc(raceName(next))}</h3>` +
        plain(
          ['Boat', 'Sail number', 'Class', 'IRC class', 'Club', 'Owner', 'Rating', 'Double-handed'],
          (get('public', 'e_' + next.id)?.items || [])
            .filter(Rules.active)
            .map(entry => [
              entry.boat,
              entry.sail,
              entry.cls,
              entry.band ?? (entry.band === null ? 'Not known yet' : ''),
              entry.club,
              entry.skipper,
              Rules.tcc(entry.rating),
              entry.two ? 'Yes' : '',
            ]),
        ),
      'Entry list',
    );
  const standings = list('public').filter(doc => doc.id.startsWith('s_') && doc.seasonId === season.id);
  if (!standings.length) return toast('No standings are published in this season', true);
  return copy(
    standings
      .map(
        standing =>
          `<h2>${esc(standing.title)}</h2>` +
          standing.tables
            .map(
              table =>
                `<h3>${esc(table.title)}</h3>` +
                plain(
                  table.cols,
                  table.rows.map(row => row.c),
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
  const withPrefix = prefix =>
    list('public')
      .filter(doc => doc.id.startsWith(prefix))
      .map(({ id, ...doc }) =>
        prefix === 'e_' ? { ...doc, items: doc.items.map(({ ref, ...publicItem }) => publicItem) } : doc,
      );
  return save(
    'isora-feed.json',
    JSON.stringify(
      {
        version: 1,
        generated: new Date().toISOString(),
        seasons: site().seasons,
        races: site().races,
        entries: withPrefix('e_'),
        results: withPrefix('r_'),
        standings: withPrefix('s_'),
      },
      null,
      1,
    ),
    'Data feed',
  );
};
