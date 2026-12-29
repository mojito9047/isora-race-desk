/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// What a boat's submission changes, in words: "Changed: sail number IRL1 to IRL2".
const changedText = item => {
  const show = (boat, key) => (/tcc/.test(key) ? Rules.tcc(boat[key]) : boat[key]);
  const changes = item.diff.map(
    key =>
      `${KEY_LABEL[key]} ${show(/tcc/.test(key) ? currentRating(item.cur) : item.cur, key) || (/tcc/.test(key) ? 'none' : 'empty')} to ${show(item.boat, key) || (/tcc/.test(key) ? 'none' : 'empty')}`,
  );
  return changes.length ? 'Changed: ' + changes.join('; ') : 'Links this account to the boat on file';
};
// A new boat in one line: its design, class and ratings.
const newBoatText = boat => {
  const none = Rules.byList ? 'none' : 'missing';
  return [
    `${boat.design || ''}, ${boat.cls}, ${Rules.byList ? 'rating given' : 'rating'} ${Rules.tcc(boat.tcc) || none}`,
    boat.tcc2 != null && `secondary ${Rules.tcc(boat.tcc2)}`,
  ]
    .filter(Boolean)
    .join(', ');
};
// True when a rating was sent before a deadline whose rating has already been fixed for an entry.
const sentBeforeLock = item =>
  item.kind === 'boat' &&
  item.cur &&
  item.diff.some(key => key.startsWith('tcc')) &&
  list('entries').some(
    entry => entry.boatId === item.cur.id && entry.lock?.by === 'deadline' && item.at <= entry.lock.deadline,
  );
// One row under Submissions: a change of entry type.
const typeRow = (item, index) => {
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
};
// One row under Submissions: a new boat, changed boat details or an entry.
const submissionRow = (item, index) => {
  const isEntry = item.kind === 'entry',
    what = isEntry ? 'Entry' : item.cur ? 'Boat details' : 'New boat',
    late = isEntry && item.at > Rules.toMs(item.race.entryBy);
  const about = isEntry
    ? `${raceName(item.race)}, ${Rules.fDay(item.race.date)}. Owner ${item.entry.skipper}`
    : item.cur
      ? changedText(item)
      : newBoatText(item.boat);
  return html`
    <li>
      <div>
        <b>${what}: ${item.boat.name} ${item.boat.sail}</b>
        <p>${about}</p>
        <small>From ${item.who || 'a competitor'}, ${Rules.fDT(item.at)}</small> ${isEntry && PLUG.inboxFee?.(item)} ${
          late && chip('warn', 'After entries closed')
        }
        ${!isEntry && item.cur && !item.cur.portal && chip('', 'Matches a boat on file by sail number')}
        ${sentBeforeLock(item) && chip('warn', 'Sent before a deadline already captured, check that entry')}
      </div>
      <div>${btn('accept', 'Accept', { index }, 'primary')}${isEntry && btn('decline', 'Decline', { index })}</div>
    </li>
  `;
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
              ${waiting.map((item, index) => (item.kind === 'cat' ? typeRow(item, index) : submissionRow(item, index)))}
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
