/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// Race office page "Submissions": the boats, entries and changes that competitors sent, each with Accept and
// Decline. The list itself comes from Admin.inbox() and accepting is done by Admin.accept(), both in app/admin.js.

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
// A line for a new boat, or a changed sail number, when another account has a boat with that number. Accepting it is
// fine after a sale: each account keeps its own boat, entries and fees.
const sameSailNote = item => {
  const isNewNumber = !item.cur?.portal || item.diff.includes('sail'),
    other = isNewNumber && Admin.sameSail(item.uid, item.boat.sail);
  if (!other) return '';
  const whose = [other.name, other.owner].filter(Boolean).join(', '),
    question = other.hidden ? 'That owner has hidden it. Has it been sold?' : 'Has it been sold?';
  return html`<p><b>Same sail number as a boat in another account:</b> ${whose}. ${question}</p>`;
};
// One row under Submissions: a change of entry type.
const typeRow = item => {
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
      <div>${btn('accept', 'Accept', { key: item.key }, 'primary')}${btn('decline', 'Decline', { key: item.key })}</div>
    </li>
  `;
};
// One row under Submissions: a new boat, changed boat details or an entry.
const submissionRow = item => {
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
        ${!isEntry && sameSailNote(item)}
        <small>From ${item.who || 'a competitor'}, ${Rules.fDT(item.at)}</small> ${
          isEntry && PLUG.inboxFee && chip(...PLUG.inboxFee(item))
        } ${late && chip('warn', 'After entries closed')}
        ${!isEntry && item.cur && !item.cur.portal && chip('', 'Matches a boat on file by sail number')}
        ${sentBeforeLock(item) && chip('warn', 'Sent before a deadline already captured, check that entry')}
      </div>
      <div>
        ${btn('accept', 'Accept', { key: item.key }, 'primary')}
        ${isEntry && btn('decline', 'Decline', { key: item.key })}
      </div>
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
        New boats, changed ratings, entries and changes of entry type sent by competitors. Certificate choices and start declarations apply to accepted entries by themselves.
      </p>
      ${PLUG.inboxNote?.()}
      ${
        waiting.length
          ? html`
            <ul class="inbox">${waiting.map(item => (item.kind === 'cat' ? typeRow(item) : submissionRow(item)))}</ul>
          `
          : html`<p class="none">Nothing is waiting. New submissions appear here as they arrive.</p>`
      }
    `,
    waiting.length > 1 && btn('acceptall', 'Accept all ' + waiting.length),
  );
};
// The submission a button belongs to. It is gone when somebody dealt with it, or the owner changed it, after the page was
// drawn. Then this says so and nothing is done.
const pressedItem = data => {
  const item = Admin.inbox().find(item => item.key === data.key);
  if (!item) {
    toast('That submission has changed or was dealt with already. Check the list again.', true);
    render();
  }
  return item;
};
// Accepts one submission. Store.batch sends everything that changes as one save.
ACT.accept = async (data, element) => {
  const item = pressedItem(data);
  if (!item) return;
  element.disabled = true;
  await Store.batch(() => Admin.accept(item));
  toast('Accepted');
};
// Accepts everything on the page, in the order shown, as one save.
ACT.acceptall = async (data, element) => {
  const waiting = Admin.inbox();
  element.disabled = true;
  element.textContent = 'Accepting ' + waiting.length;
  await Store.batch(async () => {
    for (const item of waiting) await Admin.accept(item);
  });
  toast(`All ${waiting.length} accepted`);
};
// Declines a submission. For a way of paying, only the answer is recorded. An entry is first accepted like any
// other and then marked as declined: the race office keeps a record of it, and the owner is told.
ACT.decline = async (data, element) => {
  const item = pressedItem(data);
  if (!item) return;
  element.disabled = true;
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
