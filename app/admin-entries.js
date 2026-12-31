/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// Race office page "Entries": every entry, what is outstanding for it, adding entries for owners who did not use
// the website, correcting one, and the competitor list for Sailwave.

// Page #admin-entries. The filters: erace the race, ecls the class, est the entry's state, eq the search, and eneed
// what is outstanding. eneed is a key of what Admin.need gives ('rating', 'cert', 'decl', 'crew', 'fee'), 'any' or
// 'none' for ready to race.
VIEW['admin-entries'] = () => {
  const season = currentSeason();
  if (!season) return desk('Entries', noSeason());
  const races = seasonRaces(season.id);
  if (State.filters.erace == null) State.filters.erace = nextRace(races)?.id || '';
  // The first test needs only the entry itself. The second has to work out what is outstanding, which takes longer.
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
              ? !need.open && !need.out
              : ['bad', 'warn'].includes(need[wanted]?.[0]))))
    );
  });
  // The filters and the table, and then the buttons at the top of the page.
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
          ['decl', 'Start declaration'],
          ...(PLUG.crewDue ? [['crew', 'Crew list']] : []),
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
// Enters boats in a race for their owners. They are accepted straight away and have no `portal` link, because no
// owner's account sent them.
DLG.addentries = args => {
  const season = currentSeason(),
    races = seasonRaces(season.id),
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
// "Certificate and rating" in the entry's dialog. Until the rating deadline the race office can say which certificate
// the owner is using (said is what was said last). After it, passed is true and the race office can set the rating
// itself. When ratings come from the published lists (Rules.byList) that is an override, folded away unless there is
// one or the lists gave nothing.
const ratingPart = (id, entry, race, boat, said, passed) => {
  const current = currentRating(boat);
  return html`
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
      Rules.byList
        ? overrideFold(id, entry, passed)
        : passed && ratingFields(entry, 'Reason for a change after the deadline')
    }
  `;
};
// The fields to set the rating of one entry by hand.
const ratingFields = (entry, reasonLabel) => html`
  <div class="grid">
    ${field('otcc', 'Rating for this race', entry.lock ? Rules.tcc(entry.lock.tcc) : '', {
      type: 'number',
      step: '0.001',
      min: 0.3,
      max: 3,
    })}
    ${field('ocert', 'Certificate', entry.lock?.cert || Admin.need(entry).rate.cert, {
      options: [
        ['primary', 'Primary'],
        ['secondary', 'Secondary'],
      ],
    })}
    ${field('why', reasonLabel, '', { wide: 1 })}
  </div>
`;
// The same as an override of the published lists. It is open when there is one, or when the lists gave nothing after the
// deadline.
const overrideFold = (id, entry, passed) => {
  const overridden = entry.lock?.by === 'office';
  return html`
    <details class="over" ${(overridden || (passed && !entry.lock)) && raw('open')}>
      <summary>${overridden ? 'Change the override' : 'Set the rating yourself'}</summary>
      ${ratingFields(entry, 'Reason')}
      <p class="sub">Your rating stays, whatever a later look-up finds.</p>
      ${overridden && btn('relook', 'Use the list instead', { id })}
    </details>
  `;
};
// The wording of the declaration somebody signed, folded away under its version number. Texts replaced before version
// 0.11.9 were not kept.
const signedWording = (sid, ver) => {
  const season = get('seasons', sid),
    text =
      (season?.declVer || 1) === ver
        ? season?.declaration
        : season?.wordings?.find(wording => wording.ver === ver)?.text;
  return html`
    <details>
      <summary>Wording version ${ver}</summary>
      ${
        text
          ? html`<div class="terms" tabindex="0">${text.split(/\n+/).map(paragraph => html`<p>${paragraph}</p>`)}</div>`
          : html`<p>The text of this wording is not on file.</p>`
      }
    </details>
  `;
};
// "Declaration" in the entry's dialog: who signed it, or fields to record one that came on paper or by email.
const declPart = entry => html`
  <h3>Start declaration</h3>
  ${
    entry.decl
      ? html`
        <p>
          Signed by <b>${entry.decl.name}</b>, ${Rules.fDT(entry.decl.at)}
          ${entry.decl.by === 'portal' ? ', through the portal' : `, recorded by the race office (${entry.decl.how})`}.
        </p>
        ${signedWording(entry.seasonId, entry.decl.ver)}
      `
      : html`
        <p>If the owner signed on paper or by email, record it here.</p>
        <div class="grid">
          ${field('dname', 'Signed by', '')}
          ${field('how', 'How it was received', 'Paper', { options: ['Paper', 'Email', 'Entry form'] })}
        </div>
      `
  }
`;
// One entry in full, and everything the race office may change about it: its state, class and owner; the
// certificate, before the rating deadline; the rating, by overriding it with a reason; a declaration that came on
// paper; and a note to the owner.
// base is the entry as saved and entry the same with the owner's own choices joined in (Admin.full). Only base may
// be saved again; the owner's part stays in the owner's record.
DLG.entry = args => {
  const base = get('entries', args.id),
    entry = Admin.full(base),
    race = get('races', entry.raceId),
    boat = get('boats', entry.boatId) || {},
    need = Admin.need(entry),
    passed = now() >= Rules.toMs(race.ratingBy),
    time = now();
  // The certificate last chosen, whenever that was.
  const said = Rules.latest(entry.certs, Infinity);
  return {
    title: `${boat.name}, ${raceName(race)}`,
    extra: btn('delentry', 'Delete', { id: args.id }, 'text bad'),
    body: html`
      <dl class="need">
        ${[
          ['Rating', need.rating],
          ['Certificate', need.cert],
          ['Start declaration', need.decl],
          ...(need.crew ? [['Crew list', need.crew]] : []),
          ...(PLUG.officeDay ? [['Race day', PLUG.officeDay(entry, race)]] : []),
          ['Fee', need.fee],
        ].map(([label, state]) => html`<div><dt>${label}</dt><dd>${chip(...state)}</dd></div>`)}
      </dl>
      ${entry.by && html`<p>Entered by <b>${entry.by}</b>, crew manager, for the owner.</p>`}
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
      ${ratingPart(args.id, entry, race, boat, said, passed)}
      ${declPart(entry)}
      ${field('note', 'Note to the competitor', entry.note, { area: 2, wide: 1 })}
      <details>
        <summary>History</summary>
        <ul class="log">
          ${[...(entry.log || [])].reverse().map(line => html`<li>${Rules.fDT(line.at)}: ${line.msg}</li>`)}
        </ul>
      </details>
    `,
    save: async values => {
      // Collect what changed, and write a line in the entry's history for each change. say() adds a line to it.
      const changes = { status: values.status, cls: values.cls, skipperId: values.skipperId, note: values.note };
      let history = base;
      const say = line => (history = { log: note(history, line) });
      if (values.status !== base.status) say('Status set to ' + Rules.entryStatus[values.status]);
      if (!passed && now() >= Rules.toMs(race.ratingBy))
        return 'The rating deadline passed while this was open. Close it and open it again.';
      if (!passed && values.cert && values.cert !== said?.v) {
        changes.certs = [...(base.certs || []), { v: values.cert, at: now(), by: 'office' }];
        say(`${values.cert === 'secondary' ? 'Secondary' : 'Primary'} certificate recorded`);
      }
      // A rating typed here becomes the entry's lock: it is fixed for this race, and no look-up changes it any
      // more.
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
      // A declaration on paper or by email: who signed, how it came, and which wording was current.
      if (values.dname) {
        changes.decl = {
          name: values.dname,
          at: now(),
          how: values.how,
          by: 'office',
          ver: get('seasons', entry.seasonId).declVer || 1,
        };
        say(`Start declaration by ${values.dname} recorded (${values.how})`);
      }
      await Store.patch('entries', args.id, { ...changes, log: history.log || [] }, base);
      toast('Entry saved');
    },
  };
};
// Deletes an entry, after a second press. If the owner sent it, it shows up under Submissions again.
ACT.delentry = async (data, element) => {
  if (!twice(element, 'Press again to delete')) return;
  await Store.del('entries', data.id);
  $('#dlg').close();
  toast('Entry deleted');
};
// Saves the competitor list for Sailwave: the boats in the chosen race with the ratings that race uses, or every
// boat of the season once, with its rating of today. The headings are the ones Sailwave recognises. Class is the
// IRC class.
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
