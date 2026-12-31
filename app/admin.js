/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// The race office's own rules, on one object, Admin, and the overview page. The other race office pages are in the
// admin-*.js files:
// - admin-inbox.js: Submissions, where entries and boats sent by competitors are accepted;
// - admin-season.js: seasons and races;
// - admin-entries.js: entries;
// - admin-day.js: one race, with every boat, what it still has to do, and how the race went;
// - admin-fees.js: what each boat owes and has paid;
// - admin-people.js: boats, owners and clubs;
// - admin-results.js: bringing in results from Sailwave;
// - admin-share.js: links and copies for the website.
// Crew lists, race day, accounts and the safety list need the server, so they are in host/.
//
// Where the data comes from. The race office works on its own records (races, boats, skippers, entries, accounts),
// read with list() and get(). What a competitor sends lies in that competitor's own record, portal/<their id>,
// until it is accepted. An accepted entry or boat then has a field `portal` that points back to it: { uid, eid } or
// { uid, bid }.
//
// Three ids are easy to mix up:
// - the race office's boat id, as in entry.boatId and get('boats', id);
// - the owner's own id for the same boat, called bid in their record and in boat.portal.bid;
// - an entry's id: "<race id>__<race office's boat id>" in the race office's records, "<race id>__<owner's boat
//   id>" (eid) in the owner's.
//
// What this file does, in order: works out how each entry stands, collects what waits for a decision, accepts it,
// and publishes what competitors may see.

// ---------- How an entry stands ----------
const Admin = {};
// A season's races in date order, also those not published yet.
const seasonRaces = sid =>
  list('races')
    .filter(race => race.seasonId === sid)
    .sort(byDate);
const boatName = id => get('boats', id)?.name || 'Unknown boat';
// The owner's record for an entry. The data still calls the owner "skipper".
const skipperOf = entry => get('skippers', entry.skipperId) || {};

// An entry together with what the owner did to it since it was accepted. The certificate choices and the
// declaration stay in the owner's own record, so that they take effect without the race office accepting them
// again; this joins the two. A declaration recorded by the race office comes first. Use this, and not the bare
// record, wherever certs, decl or status matter.
Admin.full = entry => {
  const sent = entry.portal && get('portal', entry.portal.uid)?.entries?.[entry.portal.eid];
  return {
    ...entry,
    certs: [...(entry.certs || []), ...(sent?.certs || [])],
    by: sent?.by || '',
    decl: entry.decl || (sent?.decl && { ...sent.decl, by: 'portal' }) || null,
    status: sent?.withdrawn && entry.status !== 'rejected' ? 'withdrawn' : entry.status,
  };
};
// All entries that pass a test, each made full.
Admin.entries = keepEntry =>
  list('entries')
    .filter(keepEntry || (() => true))
    .map(Admin.full);
// The races of a season that an owner sent an entry for and that still wait under Submissions. Here bid is the owner's
// own id of the boat. boatId is the race office's record of it, if there is one: a race it is entered in already is
// left out.
Admin.sentRaces = (uid, bid, sid, boatId) => {
  // whether the race office has the entry already: taken over from the owner, or added by itself
  const onFile = (eid, raceId) =>
    list('entries').some(
      entry =>
        (entry.portal?.uid === uid && entry.portal.eid === eid) || (entry.boatId === boatId && entry.raceId === raceId),
    );
  return Object.entries(get('portal', uid)?.entries || {})
    .filter(([eid, entry]) => entry.bid === bid && !entry.withdrawn && !onFile(eid, entry.raceId))
    .map(([eid, entry]) => get('races', entry.raceId))
    .filter(race => race?.seasonId === sid);
};
// The way of paying that counts for a boat: the one saved in its account or, when the owner has asked for another since
// the race office last dealt with that, the one asked for. account is what is on file, if anything; wants is what the
// owner's own record says, if anything.
Admin.paysAs = (account, wants) =>
  account && (!wants || (account.asked || account.cat) === wants) ? account.cat : wants || 'single';
// What a boat owes and has paid for a season. Here bid is the race office's boat id.
// The fee is due once an entry is sent, so entries that wait under Submissions count as well. The server works out the
// same for the owner in feesOf (host/inc/pay.php).
// Gives the saved account (cat, payments, asked) and with it: races (the ones that count), sent (how many of them
// still wait), pays (the way of paying that counts: cat, or what the owner has asked for since), due, paid (recorded by
// hand and through PayPal), capped (it has reached the price of a block entry), and refund (paid too much after an entry
// was declined or taken out).
Admin.account = (sid, bid) => {
  const id = sid + '__' + bid,
    account = get('accounts', id) || { cat: 'single', payments: [] };
  const boat = get('boats', bid),
    owner = boat?.portal,
    sent = owner ? Admin.sentRaces(owner.uid, owner.bid, sid, bid) : [],
    // What the owner asked for counts at once, as it does on the owner's own page.
    wants = owner ? get('portal', owner.uid)?.cats?.[sid + '_' + owner.bid] : '',
    pays = Admin.paysAs(get('accounts', id), wants);
  const races = [
    ...Admin.entries(entry => entry.seasonId === sid && entry.boatId === bid)
      .filter(Rules.active)
      .map(entry => get('races', entry.raceId))
      .filter(Boolean),
    ...sent,
  ];
  // A boat whose every entry was declined or taken out owes nothing, also with a block entry.
  const turned = Admin.entries(entry => entry.seasonId === sid && entry.boatId === bid).some(entry =>
    ['rejected', 'withdrawn'].includes(entry.status),
  );
  const due = !races.length && turned ? 0 : Rules.feeDue(get('seasons', sid), pays, races),
    paid =
      (account.payments || []).reduce((total, payment) => total + payment.amt, 0) + (PLUG.online?.(sid, boat) || 0);
  return {
    ...account,
    id,
    sid,
    bid,
    pays,
    races,
    sent: sent.length,
    due,
    paid,
    capped: !(!races.length && turned) && Rules.feeCapped(get('seasons', sid), pays, races),
    refund: turned && paid > due ? paid - due : 0,
  };
};
// What is outstanding for an entry, for the race office. The owner's own page has the same idea in mustDo
// (app/public.js).
// Gives rating, cert, decl, fee and crew, each as [colour, words]; open, how many are red or amber; rate, the rating
// itself from Rules.ratingState; and out, true when only the fee is left to do, because the boat is not starting or the
// race is cancelled.
Admin.need = entry => {
  const race = get('races', entry.raceId),
    boat = get('boats', entry.boatId),
    time = now(),
    rate = Rules.ratingState(entry, boat, race, time),
    certState = Rules.certState(entry, boat, race, time),
    account = Admin.account(entry.seasonId, entry.boatId);
  // Who fixed the rating (entry.lock.by) in words.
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
  // An entry worked out from a finished season's results has no certificate or declaration on record, and nobody
  // should be chased for them.
  const past = entry.src === 'results';
  const cert = past
    ? ['', 'Not recorded']
    : !certState.needed
      ? ['', 'Primary only']
      : certState.v
        ? ['ok', certState.v === 'secondary' ? 'Secondary' : 'Primary']
        : certState.passed
          ? ['ok', 'Primary, by default'] // nothing left to choose: the rules use the primary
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
  const out = race.status === 'cancelled' || !!PLUG.officeOut?.(entry),
    crew = out ? null : PLUG.officeNeed?.(entry, race);
  // What is done stays as it is. What is not done need not be any more when the boat is out.
  const isOpen = state => ['bad', 'warn'].includes(state?.[0]),
    unlessOut = state => (out && isOpen(state) ? ['', 'Not needed'] : state);
  const need = { rating: unlessOut(rating), cert: unlessOut(cert), decl: unlessOut(decl), fee, crew };
  return { ...need, open: Object.values(need).filter(isOpen).length, rate, out };
};

// ---------- Submissions waiting for the race office ----------
// The fields of a boat that are compared to show the race office what an owner changed, and what to call each.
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
// Finds the race office's record of a boat that an owner sent: the one linked to this owner's boat already, else a
// boat on file with the same sail number that no account is linked to yet.
Admin.boatFor = (uid, bid, sail) =>
  list('boats').find(boat => boat.portal?.uid === uid && boat.portal.bid === bid) ||
  list('boats').find(boat => !boat.portal && Rules.normSail(boat.sail) === Rules.normSail(sail));
// Another account's boat with this sail number, for a boat that the owner uid sent: { name, owner, hidden }, where hidden
// says that its owner has hidden it. Usually the boat was sold. Null when there is none.
Admin.sameSail = (uid, sail) => {
  const wanted = Rules.normSail(sail),
    isWanted = text => Rules.normSail(text) === wanted;
  if (!wanted) return null;
  for (const portal of list('portal')) {
    if (portal.id === uid) continue;
    for (const [bid, boat] of Object.entries(portal.boats || {})) {
      // The race office may have corrected the number that the owner typed.
      if (isWanted(boat.sail) || isWanted(Admin.boatFor(portal.id, bid, boat.sail)?.sail))
        return { name: boat.name, owner: portal.profile?.name || '', hidden: !!portal.hidden?.[bid] };
    }
  }
  return null;
};
// The name of a submission, for the buttons beside it. The moment it was sent is part of it, so that a button on a page
// that has not caught up yet cannot accept something the race office has not seen.
const inboxKey = (kind, uid, id, at) => [kind, uid, id, at].join('~');
// Everything competitors sent that still needs a decision. Nothing marks a submission as "waiting": this compares
// every owner's record with the race office's records each time, and what is not there yet is waiting. Each item
// has kind, uid (the owner's account) and key (see inboxKey), and:
// - kind 'boat', a new or changed boat: bid and boat as sent, cur (the boat on file, if any), diff (the fields that
//   differ);
// - kind 'entry': eid and entry as sent, its boat and race;
// - kind 'cat', another way of paying: sid, bid, boat, cat (what is wanted) and was (what it is now).
// Boats come first, then entries, then ways of paying, because an entry needs its boat.
Admin.inbox = () => {
  const out = [];
  for (const portal of State.all.portal.values()) {
    for (const [bid, boat] of Object.entries(portal.boats || {})) {
      const cur = Admin.boatFor(portal.id, bid, boat.sail),
        linked = cur?.portal?.uid === portal.id;
      // portalAt is when the version that was last accepted had been sent. Nothing newer means nothing to decide.
      if (linked && (cur.portalAt || 0) >= boat.at) continue;
      const was = cur && { ...cur, ...currentRating(cur) },
        diff = BOAT_KEYS.filter(key => cur && String(was[key] ?? '') !== String(boat[key] ?? ''));
      out.push({
        key: inboxKey('boat', portal.id, bid, boat.at),
        kind: 'boat',
        uid: portal.id,
        bid,
        boat,
        cur,
        diff,
        at: boat.at,
        who: portal.profile?.name,
      });
    }
    for (const [eid, entry] of Object.entries(portal.entries || {})) {
      if (entry.withdrawn || !portal.boats?.[entry.bid] || !get('races', entry.raceId)) continue;
      if (list('entries').some(x => x.portal?.uid === portal.id && x.portal.eid === eid)) continue;
      out.push({
        key: inboxKey('entry', portal.id, eid, entry.at),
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
      // The key is "<season id>_<owner's boat id>".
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
      // Only when it is not what was asked for last time, whether that was agreed to or not.
      if (cat !== (account?.asked || was))
        out.push({
          key: inboxKey('cat', portal.id, key, cat),
          kind: 'cat',
          uid: portal.id,
          bid,
          boat,
          sid,
          cat,
          was,
          at: 0,
          who: portal.profile?.name,
        });
    }
  const ORDER = { boat: 0, entry: 1, cat: 2 };
  return out.sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || a.at - b.at);
};
// ---------- Accepting ----------
// The race office's record of an owner's boat, accepting the boat first when it is not on file or not linked to
// this owner yet.
Admin.linked = async (uid, bid, boat) => {
  if (Admin.boatFor(uid, bid, boat.sail)?.portal?.uid !== uid) await Admin.accept({ kind: 'boat', uid, bid, boat });
  return Admin.boatFor(uid, bid, boat.sail);
};
// Records how a boat pays for a season. asked is what the owner wants, and agree says whether the race office goes
// along with it. What was asked is kept as well, so that the same request does not come up again and a later change
// by the race office is not undone by it.
Admin.setCat = async (sid, boatId, asked, agree = true) => {
  const id = sid + '__' + boatId,
    account = get('accounts', id),
    merged = { payments: [], ...account, id, cat: agree ? asked : account?.cat || 'single', asked };
  if (Rules.canon(account) !== Rules.canon(merged)) {
    State.all.accounts.set(id, merged);
    await Store.set('accounts', id, merged);
  }
};
// The ratings the owner last typed: { tcc, tcc2 } for the primary and the secondary certificate.
const currentRating = boat => {
  const latest = Rules.latest(boat?.ratings, now());
  return { tcc: latest?.p ?? null, tcc2: latest?.s ?? null };
};
// A boat's list of typed ratings with a new pair added, or the same list when nothing changed. src says who gave
// them. The history is kept because without Rules.byList the rating that counts is the one on file at the deadline.
const addRating = (boat, primary, secondary, at, src) => {
  const current = currentRating(boat);
  return current.tcc === (primary ?? null) && current.tcc2 === (secondary ?? null)
    ? boat?.ratings || []
    : [...(boat?.ratings || []), { p: primary ?? null, s: secondary ?? null, at, src }];
};
// The fields of a boat and of an owner's details that are taken over from what the owner sent. The rest of the race
// office's record, such as its id, the account and what the rating lists say, stays as it is. The server has the same
// lists in host/inc/sent.php.
const SENT_BOAT = [
  ...['name', 'sail', 'design', 'club', 'colour', 'age', 'cls', 'sssn', 'certDate', 'certDate2'],
  ...['callsign', 'mmsi', 'tracker', 'trackerNo', 'epirb', 'photo'],
];
const SENT_OWNER = [
  ...['name', 'email', 'mobile', 'country', 'address', 'club', 'age', 'dob', 'plb', 'aisMob'],
  ...['shoreName', 'shoreRel', 'shorePhone', 'shoreEmail', 'ok'],
];
// The named fields of a record, without those it does not have.
const only = (record, fields) =>
  Object.fromEntries(fields.filter(field => record?.[field] !== undefined).map(field => [field, record[field]]));
// Accepts one item from Admin.inbox(). The changed records go into State.all at once, before they are saved,
// because accepting several items in one go needs to see the result of the ones before.
Admin.accept = async item => {
  const portal = get('portal', item.uid);
  // A boat: its fields replace those on file, except that the typed ratings go into the rating history. The owner
  // is added to the owners if need be.
  if (item.kind === 'boat') {
    const cur = Admin.boatFor(item.uid, item.bid, item.boat.sail),
      id = cur?.id || Rules.uid(),
      { tcc, tcc2, at } = item.boat;
    const owner = await Admin.skipper(portal.profile?.name, portal.profile, item.uid);
    const doc = {
      ...cur,
      ...only(item.boat, SENT_BOAT),
      id,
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
  // An entry: make sure of its boat, then add or renew the race office's entry for that race and boat.
  const boat = await Admin.linked(item.uid, item.entry.bid, item.boat);
  const id = item.entry.raceId + '__' + boat.id,
    was = get('entries', id),
    sid = item.race.seasonId;
  const accepted = {
    ...was,
    id,
    raceId: item.entry.raceId,
    boatId: boat.id,
    seasonId: sid,
    cls: boat.cls,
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
  // The entry also brings how the owner wants to pay, if that is new. A declined entry changes nothing about that;
  // admin-inbox.js sets declined.
  const cat = portal.cats?.[sid + '_' + item.entry.bid];
  if (cat && !item.declined && get('accounts', sid + '__' + boat.id)?.asked !== cat)
    await Admin.setCat(sid, boat.id, cat);
};
// Finds an owner in the race office's records, by account and then by name, or adds one. prof is the owner's own
// details, if they are to be copied in. They never go into the record of somebody with another account, because two
// people can have the same name. With batch, a list, the save is added to it and not done here. Gives the owner's id,
// or '' without a name.
Admin.skipper = async (name, prof, uid, batch) => {
  // find by name, or add
  if (!name) return '';
  const isLinking = !!(prof && uid),
    cur =
      list('skippers').find(owner => isLinking && owner.uid === uid) ||
      list('skippers').find(owner => Rules.sameName(owner.name, name) && !(isLinking && owner.uid));
  if (cur && !prof) return cur.id;
  const id = cur?.id || Rules.uid(),
    doc = { ...cur, name, ...only(prof, SENT_OWNER), id, ...(isLinking ? { uid } : {}) };
  if (!cur || Rules.canon(cur) !== Rules.canon(doc)) {
    State.all.skippers.set(id, doc);
    batch ? batch.push(['skippers', id, doc]) : await Store.set('skippers', id, doc);
  }
  return id;
};
// An entry's history with a line added. Only the last thirty lines are kept.
const note = (entry, msg) => [...(entry?.log || []), { at: now(), msg }].slice(-30);

// ---------- Publishing ----------
// The order of a published entry list: by boat name, and boats of the same name by the entry's id. The server has to
// arrive at the same order (publishRaces in host/inc/accept.php), or the two would keep replacing each other's list. So
// this is not the reader's alphabetical order, which the pages make themselves: only A to Z are taken as a to z.
const listOrder = (one, other) => {
  const plain = name => name.replace(/[A-Z]/g, letter => letter.toLowerCase());
  const [a, b] = [plain(one.boat), plain(other.boat)];
  return a === b ? (one.id < other.id ? -1 : 1) : a < b ? -1 : 1;
};
// Makes the public records from the race office's records: exactly what anyone may see and nothing more. Fields are
// named one by one, so a new private field cannot slip out by itself.
// Gives { site, e_<race id>: ... }: the season and race list, and an entry list for each race that has entries. The
// server writes the same entry lists (host/inc/accept.php), so change both together and raise LISTS_FORMAT there and
// LISTS in host/sync.js.
Admin.projection = () => {
  const pub = {},
    seasons = list('seasons').filter(season => season.status !== 'draft'),
    ids = new Set(seasons.map(season => season.id)),
    races = list('races').filter(race => race.published && ids.has(race.seasonId)),
    time = now();
  // The seasons and races anyone may see. `published` itself is left out, as every race here is.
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
    // One entry list for each race. pubCols in app/public.js says what the fields mean.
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
          cert: rating.cert || undefined, // left out when a rating from old results has none
          band: Rules.ircClass(get('seasons', race.seasonId), entry.cls, rating.tcc),
          decl: !!entry.decl,
          status: entry.status,
          ref: entry.portal ? entry.portal.uid + '/' + entry.portal.eid : '',
          ...(boat.photo ? { photo: boat.photo } : {}),
          ...(PLUG.officeTwo?.(entry) ? { two: true } : {}),
          ...(entry.src === 'results' ? { old: true } : {}),
        };
      })
      .sort(listOrder);
    if (items.length) pub['e_' + race.id] = { raceId: race.id, items };
  }
  return pub;
};
// Runs after every change, and at least once a minute, in the browser of anyone signed in as race office,
// whatever page they are on. It does three things:
// 1. fixes the rating of every entry whose rating deadline has passed. Only without Rules.byList; otherwise the
//    server does it from the published lists;
// 2. publishes what changed, and takes down entry lists that are now empty;
// 3. tells each owner what was decided about their boats and entries (feedback/<account id>).
// Only what differs from what is there already is saved. For feedback that is judged by Admin.sent, what this
// browser sent since it was opened, so opening the race desk writes it all once. busy keeps two runs from
// overlapping.
Admin.background = async () => {
  if (Admin.busy || State.importing?.saving) return;
  Admin.busy = true;
  try {
    if (!Rules.byList) await Store.many(ratingLocks());
    const feedback = changedFeedback();
    await Store.many([
      ...publicChanges(),
      ...Object.entries(feedback).map(([uid, answers]) => ['feedback', uid, answers]),
    ]);
    Admin.sent = { ...Admin.sent, ...feedback };
  } catch (error) {
    console.error(error);
    toast('The public pages could not be updated. ' + why(error), true);
  }
  Admin.busy = false;
};
// The three parts of Admin.background, in its order. Each only works out what to save, as the lists that Store.many
// takes: [collection, id, record], or without a record to delete.
//
// Entries whose rating deadline has passed, with the rating on file fixed in them. Only where ratings are typed and not
// looked up (Rules.byList).
const ratingLocks = () => {
  const time = now(),
    locks = [];
  // Boats with a change waiting for a decision. Their rating is not fixed until that is decided, because the change
  // may be the right rating, sent in time.
  const undecided = new Set(
    Admin.inbox()
      .filter(item => item.kind === 'boat' && item.cur)
      .map(item => item.cur.id),
  );
  for (const saved of list('entries')) {
    const entry = Admin.full(saved),
      race = get('races', entry.raceId),
      boat = get('boats', entry.boatId);
    if (entry.lock || !Rules.active(entry) || !race || !boat || undecided.has(boat.id)) continue;
    const rating = Rules.ratingState(entry, boat, race, time);
    if (!rating.passed || rating.tcc == null) continue;
    const lock = { tcc: rating.tcc, cert: rating.cert, at: time, deadline: rating.deadline, by: 'deadline' },
      log = note(saved, `Rating ${Rules.tcc(rating.tcc)} (${rating.cert}) captured as at the deadline`);
    locks.push(['entries', entry.id, { ...saved, lock, log }]);
  }
  return locks;
};
// The public records that differ from what they should be, and entry lists that are no longer needed.
const publicChanges = () => {
  const wanted = Admin.projection(),
    changes = [];
  for (const [id, doc] of Object.entries(wanted)) {
    const { id: ignoredId, ...current } = get('public', id) || {};
    if (Rules.canon(current) !== Rules.canon(doc)) changes.push(['public', id, doc]);
  }
  for (const id of State.all.public.keys()) if (id.startsWith('e_') && !wanted[id]) changes.push(['public', id]);
  return changes;
};
// What one owner is told (the record feedback/<account id>, see docs/RECORDS.md): the decision on each entry and its
// rating, by the owner's entry id; what each boat owes and has paid, by <season id>_<the owner's boat id>; what the
// rating lists say about each boat; and how the race office has each boat on file.
const feedbackFor = uid => {
  const feedback = { entries: {}, accounts: {} };
  for (const entry of list('entries').filter(entry => entry.portal?.uid === uid)) {
    const { lock, look } = entry,
      account = Admin.account(entry.seasonId, entry.boatId),
      bid = entry.portal.eid.split('__').pop();
    feedback.entries[entry.portal.eid] = {
      status: entry.status,
      note: entry.note || '',
      ...(lock ? { lock: { tcc: lock.tcc, cert: lock.cert, by: lock.by } } : {}),
      ...(look ? { look: look.st } : {}),
    };
    feedback.accounts[entry.seasonId + '_' + bid] = { due: account.due, paid: account.paid, cat: account.cat };
  }
  const linked = list('boats').filter(boat => boat.portal?.uid === uid),
    listed = linked.filter(boat => boat.list);
  if (linked.length)
    feedback.onFile = Object.fromEntries(
      linked.map(({ portal, name, sail, portalAt }) => [portal.bid, { name, sail, at: portalAt || 0 }]),
    );
  if (listed.length)
    feedback.boats = Object.fromEntries(
      listed.map(({ portal, list: { k, st, p, s } }) => [portal.bid, { k, st, p, s }]),
    );
  return feedback;
};
// What has changed for owners since this browser last told them, by account id.
const changedFeedback = () => {
  const changed = {};
  for (const { id: uid } of State.all.portal.values()) {
    const feedback = feedbackFor(uid);
    if (Rules.canon(Admin.sent?.[uid]) !== Rules.canon(feedback)) changed[uid] = feedback;
  }
  return changed;
};

// ---------- The race office's pages ----------
// How a boat pays, in words.
const CAT = { single: 'Per race', block: 'Block entry', sponsor: 'Sponsor entry' };
// The race office's menu: [the page's name after "admin-", what the menu says]. Files in host/ add theirs.
const DESK = [
  ['', 'Overview'],
  ['inbox', 'Submissions'],
  ['season', 'Season and races'],
  ['day', 'Race day'],
  ['entries', 'Entries'],
  ['fees', 'Fees'],
  ['boats', 'Boats'],
  ['skippers', 'Owners'],
  ['clubs', 'Clubs'],
  ['results', 'Sailwave results'],
  ['share', 'Website links'],
];
// Pages that are the same whichever season is chosen, so they show no season list.
const NO_SEASON = new Set(['admin-inbox', 'admin-boats', 'admin-skippers', 'admin-clubs', 'admin-accounts']);
// The frame round every race office page: the menu with the number of waiting submissions, the title, the season
// list and the page's own buttons (tools). It also keeps out anyone who is not the race office; the server never
// sends such a person the records anyway. On a narrow screen the menu is folded up behind one button.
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
// Opens or closes the folded menu. It remembers for which page it is open, so going to another page closes it.
ACT.deskmenu = () => {
  State.filters.menu = State.filters.menu === State.route ? '' : State.route;
  render();
};
// What a page shows before the first season is made.
const noSeason = () =>
  html`
    <p class="none">No season has been set up yet.</p>
    <p>${btn('open', 'Set up a season', { dialog: 'season' }, 'primary')}</p>
  `;
// The IRC class an entry is in for its race now, from the season's limits and the rating the race uses. null for
// an IRC boat that has no rating yet, '' for a YTC boat or when the race was deleted.
const bandOf = entry => {
  try {
    return Rules.ircClass(get('seasons', entry.seasonId), entry.cls, Rules.num(Admin.need(entry).rate.tcc));
  } catch {
    return '';
  }
};
// The columns of a list of entries, used on the page Entries. host/crew-office.js and host/raceday.js add theirs.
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
  ['decl', 'Start declaration', entry => chip(...Admin.need(entry).decl)],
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

// The deadlines ahead on the overview, one line for each: the next four, or all of them once that was asked for
// (State.filters.alldue).
const deadlineList = (due, season, time) => {
  if (!due.length) return html`<p class="none">No deadline is ahead in ${season.name}.</p>`;
  const all = State.filters.alldue === 'yes';
  return html`
    <ol class="due">
      ${(all ? due : due.slice(0, 4)).map(
        item => html`
          <li>
            <b>${Rules.until(item.time, time)}</b>
            <span>${item.label}, ${item.race.code}</span>
            <small>${Rules.fDT(item.time)}</small>
          </li>
        `,
      )}
    </ol>
    ${due.length > 4 && btn('alldue', all ? 'Show only the next four' : `Show all ${due.length} deadlines`, {}, 'text')}
  `;
};
// Shows all the deadlines ahead, or only the next ones again.
ACT.alldue = () => {
  State.filters.alldue = State.filters.alldue === 'yes' ? '' : 'yes';
  render();
};
// Page #admin, the overview: the next race or races in short (Admin.raceSummary in app/admin-day.js), what waits for the
// race office, and the next deadlines.
VIEW.admin = () => {
  const season = currentSeason();
  if (!season) return desk('Overview', noSeason());
  const races = seasonRaces(season.id),
    time = now(),
    up = races.filter(race => Rules.start(race) > time && race.status !== 'cancelled'),
    inbox = Admin.inbox();
  // The deadlines of the races ahead.
  const due = up
    .flatMap(race =>
      [
        ['Entries close', race.entryBy],
        [Rules.byList ? 'Ratings looked up' : 'Ratings captured', race.ratingBy],
        ['Start declarations close', race.declBy],
        ...(PLUG.steps?.(race) || []),
      ].map(([label, deadline]) => ({ label, race, time: Rules.toMs(deadline) })),
    )
    .filter(x => x.time > time)
    .sort((a, b) => a.time - b.time);
  // Results brought in but not published, or changed since.
  const unpublished = races.filter(race => {
    const results = get('results', race.id);
    return results && !Admin.isPublished('r_' + race.id, results);
  });
  // Boats that paid and then had their entry declined, so that money has to go back.
  const owed = new Set(
    list('entries')
      .filter(
        entry =>
          entry.seasonId === season.id && entry.status === 'rejected' && Admin.account(season.id, entry.boatId).refund,
      )
      .map(entry => entry.boatId),
  ).size;
  // Each thing to do is [words, the page it leads to]. Instead of a page it can be { race, need }: Race day with only
  // the boats that still have that one thing to do (ACT.daybusy). What does not apply is false or 0 and is taken out at the
  // end.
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
    ...Admin.unsignedTodo(races),
    unpublished.length && [
      `${unpublished.length} result ${unpublished.length === 1 ? 'set is' : 'sets are'} waiting to be published`,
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
      ${Admin.racesNow(races).map(Admin.raceSummary)}
      <div class="two">
        <div>
          <h2>To do</h2>
          ${
            todo.length
              ? html`
                <ul class="todo">
                  ${todo.map(
                    ([label, to]) => html`<li>${to.race ? btn('daybusy', label, to, 'text') : link(to, label)}</li>`,
                  )}
                </ul>
              `
              : html`<p class="none">Nothing is waiting on you.</p>`
          }
        </div>
        <div><h2>Next deadlines</h2>${deadlineList(due, season, time)}</div>
      </div>
    `,
  );
};
