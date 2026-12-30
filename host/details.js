/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// People's own details, confirmed once a year, so that nobody has to type them again and none are kept for ever.
//
// Owners and crew are asked "Are your details still right?" on My entries, and one press confirms them. The race
// office's page "Yearly check" shows who has confirmed, and is where reminders and deleting are switched on. The server
// (host/inc/details.php) decides who has to be asked, sends the emails and does the deleting.
//
// What the server sends is kept in `round`:
// - ask: whether to ask this person now; year: the season's year; until: when their details will be deleted if they do
//   not confirm, or 0;
// - for the race office also from (when the year began), first (when the first email goes out), end (the
//   day to confirm by) and reminded: { account: { count, at } }.
{
  let round = { ask: false, until: 0 };
  Host.part('details', update => {
    round = update;
    changed();
  });

  // ---------- For owners and crew ----------
  // Their details as they are on file, one line for each kind. Lines with nothing to show are left out.
  const onFile = person => {
    const joined = (...texts) => texts.filter(Boolean).join(', ');
    return [
      ['Name', person.name],
      ['Email', person.email],
      ['Mobile', person.mobile],
      ['Address', joined(person.address, person.country)],
      ['Shore contact', joined(person.shoreName, person.shoreRel, person.shorePhone, person.shoreEmail)],
      ['Date of birth', person.dob && Rules.fFull(person.dob)],
      ['Personal locator beacon', person.plb],
      ['AIS man overboard device', person.aisMob],
    ].filter(([, text]) => text);
  };
  // What happens to details that nobody confirms, for someone it can happen to.
  const warning = () =>
    round.until > 0 && html`<p>If you do not confirm them by <b>${Rules.fOn(round.until)}</b>, they are deleted.</p>`;
  // The question with the details, for My entries. Details with something missing can only be completed.
  const question = person => {
    const complete = Rules.crewReady(person);
    return html`
      <section class="mynow" id="confirmdetails">
        <div class="wrap">
          <div class="full">
            <h2>Are your details still right for ${round.year}?</h2>
            <dl class="said">
              ${onFile(person).map(([label, text]) => html`<div><dt>${label}</dt><dd>${text}</dd></div>`)}
            </dl>
            ${!complete && html`<p>Something is missing. Complete them to confirm them.</p>`}
            ${warning()}
            <div class="act">
              ${complete && btn('confirmdetails', 'These are still right', {}, 'primary')}
              ${btn(
                'open',
                complete ? 'Change them' : 'Complete your details',
                { dialog: 'profile' },
                complete ? '' : 'primary',
              )}
            </div>
          </div>
        </div>
      </section>
    `;
  };
  // Said on My entries after somebody's details were deleted, until they give new ones.
  const deleted = () => html`
    <section class="mynow">
      <div class="wrap">
        <article>
          <div>
            <h2>Your details were deleted</h2>
            <p>
              You did not confirm them on time, so ISORA no longer keeps them. Your boats and entries are still here. To race again, add your details.
            </p>
          </div>
          <div class="act">${btn('open', 'Add your details', { dialog: 'profile' }, 'primary')}</div>
        </article>
      </div>
    </section>
  `;
  // The question for the schedule. It shows no details, because others may be looking at the screen.
  const shortQuestion = () => html`
    <section class="mynow">
      <div class="wrap">
        <article>
          <div><h2>Are your details still right for ${round.year}?</h2>${warning()}</div>
          <div class="act">${link('enter', 'Check them', 'cta')}</div>
        </article>
      </div>
    </section>
  `;
  // Puts the question above a page.
  const above = (page, panel) => {
    const view = VIEW[page];
    VIEW[page] = () => html`${State.me && panel(State.mine.profile)}${view()}`;
  };
  above('schedule', person => person && round.ask && shortQuestion());
  above('enter', person => (person ? round.ask && question(person) : State.mine.cleared && deleted()));
  // "These are still right". The server puts in the moment.
  ACT.confirmdetails = () =>
    Store.setMine({ profile: { ...State.mine.profile, ok: true } }).then(() => {
      round = { ...round, ask: false };
      toast('Thank you, your details are confirmed');
      render();
    });

  // ---------- For the race office ----------
  DESK.splice(DESK.findIndex(([key]) => key === 'skippers') + 1, 0, ['details', 'Yearly check']);
  NO_SEASON.add('admin-details');
  // What can happen to people who do not confirm. The keys are kept in settings/details.
  const MODE = [
    ['ask', 'Ask on the website only'],
    ['remind', 'Also send two reminders by email'],
    ['delete', 'Also send two reminders, then delete the details'],
  ];
  const settings = () => ({ mode: 'ask', ...get('settings', 'details') });
  // When somebody last confirmed their details, or 0. Details saved before version 0.17.0 only have the time of saving.
  const confirmedAt = person => person.ok || person.at || 0;
  // Everyone with details of their own, as { uid, person, confirmed, reminded }.
  const everyone = () =>
    list('portal')
      .filter(portal => portal.profile)
      .map(portal => ({
        uid: portal.id,
        person: portal.profile,
        confirmed: confirmedAt(portal.profile) >= round.from,
        reminded: round.reminded?.[portal.id],
      }));
  // The columns of the table (see table() in app/core.js).
  const columns = [
    ['n', 'Name', row => html`<b>${row.person.name}</b>`],
    ['e', 'Email', row => row.person.email],
    ['s', 'Status', row => (row.confirmed ? chip('ok', 'Confirmed') : chip('warn', 'Not yet'))],
    ['c', 'Last confirmed', row => Rules.fOn(confirmedAt(row.person)), row => confirmedAt(row.person)],
    [
      'r',
      'Reminders sent',
      row => (row.reminded ? html`${row.reminded.count}, last on ${Rules.fOn(row.reminded.at)}` : ''),
      row => row.reminded?.at || 0,
    ],
  ];
  // What happens now to people who do not confirm, in words.
  const inWords = () => {
    const emails = `an email on ${Rules.fOn(round.first)} and another two weeks later`;
    return {
      ask: 'The website asks people to confirm. No reminders are sent, and nothing is deleted.',
      remind: `People who have not confirmed get ${emails}. Nothing is deleted.`,
      delete: `People who have not confirmed get ${emails}. If they still have not confirmed by ${Rules.fOn(round.end)}, their details are deleted.`,
    }[settings().mode];
  };
  // Page #admin-details: who has confirmed, what happens to the others, and the privacy notice.
  VIEW['admin-details'] = () => {
    if (!State.admin || !State.ready || !round.from) return desk('Yearly check', html`<p class="none">Loading.</p>`);
    const people = everyone(),
      waiting = people.filter(row => !row.confirmed),
      shown = (State.filters.detailswho === 'all' ? people : waiting).filter(row =>
        hit(State.filters.detailsq, row.person.name, row.person.email),
      ),
      noAccount = list('skippers').filter(owner => !owner.uid && (owner.email || owner.mobile || owner.shorePhone));
    return desk(
      'Yearly check',
      html`
        <p>
          Everyone with an account checks their own details once a year. For ${round.year}, details confirmed since ${Rules.fOn(
            round.from,
          )} count. People see the question on the schedule and on My entries until they answer it.
        </p>
        <p>
          <b>${people.length - waiting.length}</b> of ${people.length} ${
            people.length === 1 ? 'person has' : 'people have'
          } confirmed.
        </p>
        <h2>If they do not confirm</h2>
        <p>${inWords()}</p>
        ${
          settings().failed &&
          html`
            <p class="note bad">
              Emails could not be sent on ${Rules.fOn(settings().failed)}
              . The race desk tries again every day. Nobody's details are deleted without two emails first.
            </p>
          `
        }
        <p>${btn('open', 'Change this', { dialog: 'detailsrule' })}</p>
        ${PLUG.noticeOffice?.()}
        <h2>People</h2>
        <div class="bar">
          ${filter('detailswho', 'Show', [
            ['', 'Not confirmed yet'],
            ['all', 'Everyone'],
          ])}
          ${search('detailsq', 'Search name or email')}
        </div>
        ${table(
          'details',
          columns,
          shown,
          waiting.length || shown.length ? 'Nobody matches.' : 'Everyone has confirmed.',
        )}
        ${
          noAccount.length > 0 &&
          html`
            <p class="note">
              ${noAccount.length} ${noAccount.length === 1 ? 'owner' : 'owners'} under ${link(
                'admin-skippers',
                'Owners',
              )} have contact details but no account, so nobody can confirm those. Check them yourself, and delete what is no longer needed.
            </p>
          `
        }
      `,
    );
  };
  // A moment as a date for a form, and a day such as "10-31" as a text that sorts by its place in a year that begins on
  // 1 November.
  const dateOf = ms => Rules.toLocal(ms).slice(0, 10),
    inYear = day => (day < '11-01' ? 'b' : 'a') + day;
  // Chooses what happens to people who do not confirm, when the emails go out, and by which day they have to confirm.
  DLG.detailsrule = () => {
    const rule = settings();
    return {
      title: 'If people do not confirm their details',
      body: html`
        <div class="grid">
          ${field('mode', 'What happens', rule.mode, { options: MODE, wide: 1 })}
          ${field('remind', 'First email', dateOf(round.first), {
            type: 'date',
            req: 1,
            hint: 'The second follows two weeks later. If this day has passed, the first goes out within a day.',
          })}
          ${field('by', 'Confirm by', dateOf(round.end), {
            type: 'date',
            req: 1,
            hint: 'Both days are the same every year, until you change them.',
          })}
        </div>
        <h3>Before details are deleted</h3>
        <ul>
          <li>Both emails must have gone out, the second at least two weeks before.</li>
          <li>Nobody loses their details while they are in a race still ahead, or within two weeks after one.</li>
          <li>
            Contact details, shore contact, date of birth and beacon numbers go, and so do invitations to a crew that nobody accepted. Accounts, names, boats, entries, signed start declarations and payments stay.
          </li>
          <li>Deleted details cannot be brought back.</li>
        </ul>
        ${check(
          'agreed',
          'The ISORA committee has agreed to deleting details, and to this date',
          rule.mode === 'delete',
        )}
      `,
      save: values => {
        if (values.mode === 'delete' && !values.agreed)
          return 'Tick that the committee has agreed before you switch on deleting.';
        const remind = values.remind.slice(5),
          by = values.by.slice(5);
        if (inYear(by) <= inYear(remind)) return 'The day to confirm by has to come after the first email.';
        return Store.set('settings', 'details', { mode: values.mode, remind, by }).then(() => {
          toast('Saved');
        });
      },
    };
  };
}
