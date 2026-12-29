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
