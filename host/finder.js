/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* Registering, and the crew finder: crew looking for a boat, and boats with places to offer. Who may see what is decided in inc/finder.php. */
{
  const NONE = { ready: false, sees: false, races: [], boats: [], seek: null, crew: [], places: [], asks: [] },
    ACCOUNT_KEY = 'rd-as';
  const LEVEL = {
    new: 'New to sailing',
    some: 'Some experience',
    regular: 'Regular racing crew',
    offshore: 'Experienced offshore',
  };
  let finder = NONE;
  Host.part('finder', x => {
    finder = { ...NONE, ...x };
    changed();
  });
  const me = () => Host.me().id,
    act = async (body, said) => {
      await Host.api('finder', body);
      if (said) toast(said);
    };
  const told = async work => {
    try {
      return await work();
    } catch (error) {
      toast(error.text || why(error), true);
    }
  };
  const sent = (body, said) =>
    act(body, said).then(
      () => '',
      error => error.text || why(error),
    ); // for a dialog: '' or what is wrong
  const waiting = () => finder.asks.filter(ask => !ask.mine && ask.state === 'asked');

  /* ---------- the menu: what a visitor needs, or what someone signed in needs ---------- */
  PLUG.tabs = all =>
    me()
      ? [
          ...all,
          ['finder', html`Crew finder${waiting().length > 0 && html` <span class="n">${waiting().length}</span>`}`],
        ]
      : [...all.filter(tab => tab[0] !== 'enter'), ['register', 'Register']];
  // Hook "pages": the pages call it if it is there.
  PLUG.pages = [
    ['Register', 'register'],
    ['Crew finder', 'finder'],
  ];
  // Hook "hero": the pages call it if it is there.
  PLUG.hero = () => !me() && html`<p>${link('register', 'Register to race', 'cta')}</p>`;

  /* ---------- registering ---------- */
  const closed = () => globalThis.RACEDESK && !RACEDESK.register;
  const signin = () => (globalThis.RACEDESK ? html`<a href="${RACEDESK.login}">Sign in</a>` : link('enter', 'Sign in'));
  // Button action "join" (data-act="join").
  ACT.join = data => {
    localStorage.setItem(ACCOUNT_KEY, data.as);
    globalThis.RACEDESK ? location.assign(RACEDESK.register) : Host.join();
  };
  const start = Host.start;
  Host.start = async sign => {
    await start(sign);
    const role = me() && localStorage.getItem(ACCOUNT_KEY);
    if (!role) return;
    localStorage.removeItem(ACCOUNT_KEY);
    if (role === 'crew' && !localStorage.getItem('rd-invite')) location.hash = '#finder';
  };
  // Page #register.
  VIEW.register = () => {
    const go = (role, label) =>
      me()
        ? link(
            role === 'crew' ? 'finder' : 'enter',
            role === 'crew' ? 'Go to the crew finder' : 'Go to my entries',
            'cta',
          )
        : !closed() && btn('join', label, { as: role }, 'primary');
    return html`
      <section class="band hero slim">
        <div class="wrap">
          <h1>Register</h1>
          <p>
            ${
              me()
                ? 'You are signed in, so you are registered already.'
                : html`One account covers everything, as boat owner, as crew or both. Registered already? ${signin()}.`
            }
          </p>
        </div>
      </section>
      <section class="wrap sec">
        ${
          closed() &&
          !me() &&
          html`<p class="note">New accounts are set up by the race office just now. Contact them to register.</p>`
        }
        <div class="cards two-up">
          <article>
            <h2>I own or manage a boat and want to enter it</h2>
            <ol>
              <li>Create your account.</li>
              <li>Add your contact details and your boat.</li>
              <li>Choose your races. The race office accepts each entry.</li>
            </ol>
            <p class="sub">
              For the owner, or whoever manages the boat’s entries. The owner is the Person In Charge in each race unless they name someone else on the crew list.
            </p>
            <div class="act">${go('skipper', 'Register as a boat owner')}</div>
            <p>${PLUG.guide?.('skipper')}</p>
          </article>
          <article>
            <h2>I'm crew</h2>
            <ol>
              <li>Create your account.</li>
              <li>Add your contact details and someone ashore.</li>
              <li>Say which races you can do, and find a boat in the crew finder.</li>
            </ol>
            <p>Has an owner sent you an invitation? Open the link in it instead.</p>
            <div class="act">${go('crew', 'Register as crew')}</div>
            <p>${PLUG.guide?.('crew')}</p>
          </article>
        </div>
      </section>
    `;
  };

  /* ---------- the crew finder ---------- */
  const raceOf = id => site().races.find(race => race.id === id);
  const when = ids => {
    const races = ids.map(raceOf).filter(Boolean).sort(byDate);
    return races.length
      ? races.map(race => html`<li>${link('race-' + race.id, raceName(race))}, ${Rules.fDay(race.date)}</li>`)
      : '';
  };
  const racesText = x =>
    x.races.length ? html`<ul class="log">${when(x.races)}</ul>` : html`<p>Any race this season.</p>`;
  const openAsk = (ref, mine) => finder.asks.find(ask => ask.ref === ref && (!mine || ask.mine));
  const asked = ask =>
    ask.state === 'yes'
      ? chip('ok', 'In touch, see above')
      : ask.state === 'no'
        ? chip('', 'No thanks')
        : chip('warn', ask.mine ? 'You have asked' : 'Has asked you, see above');
  const office = x => State.admin && btn('fremove', 'Remove listing', { ref: x.ref }, 'text bad');
  const inRace = x => !State.filters.frace || !x.races.length || x.races.includes(State.filters.frace);
  const live = x => (x.live ? chip('ok', 'Showing') : chip('warn', 'Not showing'));

  const ask = ask => {
    const who = ask.skipper ? ask.name : `${ask.name}, owner of ${ask.boat}`,
      contact = ask.contact;
    const text =
      ask.state === 'yes'
        ? ''
        : ask.mine
          ? ask.state === 'no'
            ? 'Said no thanks.'
            : 'You asked. They have not answered yet.'
          : ask.state === 'no'
            ? 'You said no thanks.'
            : ask.skipper
              ? `Would like to sail on ${ask.boat}.`
              : `Would like you to crew on ${ask.boat}.`;
    return html`
      <article class="entry">
        <header>
          <div><h3>${who}</h3><p>${text || (ask.skipper ? `For ${ask.boat}.` : '')}</p></div>
          ${
            ask.state === 'asked' && !ask.mine
              ? chip('warn', 'Answer')
              : ask.state === 'yes'
                ? chip('ok', 'In touch')
                : ''
          }
        </header>
        ${ask.msg && html`<p class="notes">${ask.mine ? 'You wrote' : 'They wrote'}: ${ask.msg}</p>`}
        ${
          contact &&
          html`
            <p>
              <a href="tel:${contact.mobile.replace(/[^+\d]/g, '')}">${contact.mobile}</a>
              <br>
              <a href="mailto:${contact.email}">${contact.email}</a>
            </p>
          `
        }
        <footer>
          ${
            ask.state === 'asked' && !ask.mine
              ? html`
                ${btn('fyes', 'Yes, share my number and email', { id: ask.id }, 'primary')}
                ${btn('fno', 'No thanks', { id: ask.id })}
              `
              : ''
          }
          ${
            ask.state === 'yes' &&
            ask.skipper &&
            (ask.aboard
              ? chip('', 'Invited to the crew')
              : btn('finvite', `Invite to ${ask.boat}'s crew`, { id: ask.id }, 'primary'))
          }
          ${
            ask.state !== 'no' &&
            (ask.mine || ask.state === 'yes') &&
            btn('fdrop', ask.state === 'yes' ? 'Stop sharing my details' : 'Take back', { id: ask.id }, 'text')
          }
        </footer>
      </article>
    `;
  };
  // Page #finder.
  VIEW.finder = () => {
    const head = html`
      <section class="band hero slim">
        <div class="wrap"><h1>Crew finder</h1><p>For crew looking for a boat, and owners with a place to fill.</p></div>
      </section>
    `;
    if (!me())
      return html`
        ${head}
        <section class="wrap sec">
          <p>
            Boats and crew are shown to people with an account. No phone number or email is shown until both people agree.
          </p>
          <div class="act">${link('register', 'Register', 'cta')}</div>
          <p>Registered already? ${signin()}.</p>
        </section>
      `;
    const asks = finder.asks.filter(ask => ask.state !== 'no' || ask.mine),
      seeking = finder.seek,
      races = finder.races.map(raceOf).filter(Boolean).sort(byDate),
      places = finder.places.filter(inRace),
      crew = finder.crew.filter(inRace);
    return html`
      ${head}
      <section class="wrap sec">
        ${
          !finder.ready &&
          html`
            <p class="note">
              Add your own details before you list yourself or get in touch with anyone. ${btn(
                'open',
                State.mine.profile ? 'Complete your details' : 'Add your details',
                { dialog: 'profile' },
                'text',
              )}
            </p>
          `
        }
        ${asks.length > 0 && html`<h2>Getting in touch</h2>${asks.map(ask)}`}
        <div class="cards two-up">
          <article>
            <h2>Looking for a boat?</h2>
            ${
              seeking
                ? html`
                  <p>${live(seeking)} ${LEVEL[seeking.level]}</p>
                  ${racesText(seeking)}
                  ${
                    !seeking.live &&
                    html`<p>Your races have passed or your listing has run out. Edit it to show it again.</p>`
                  }
                  <div class="act">
                    ${btn('open', 'Edit my listing', { dialog: 'seek' })}
                    ${btn('funseek', 'Take it down', {}, 'text')}
                  </div>
                `
                : html`
                  <p>List yourself, and owners with an accepted entry can ask to get in touch.</p>
                  ${
                    finder.ready &&
                    html`<div class="act">${btn('open', 'List myself as crew', { dialog: 'seek' }, 'primary')}</div>`
                  }
                `
            }
          </article>
          <article>
            <h2>Places on your boat?</h2>
            ${
              finder.boats.length
                ? finder.boats.map(
                    boat =>
                      html`
                        <p><b>${boat.name}</b> ${boat.place ? live(boat.place) : ''}</p>
                        ${
                          boat.place &&
                          html`
                            <p>${boat.place.n} ${boat.place.n === 1 ? 'place' : 'places'}</p>
                            ${racesText(boat.place)}
                          `
                        }
                        ${
                          boat.races.length
                            ? html`
                              <div class="act">
                                ${
                                  finder.ready &&
                                  btn(
                                    'open',
                                    boat.place ? 'Edit' : 'Offer a place',
                                    { dialog: 'offer', bid: boat.bid },
                                    boat.place ? '' : 'primary',
                                  )
                                }
                                ${boat.place && btn('funoffer', 'Take it down', { bid: boat.bid }, 'text')}
                              </div>
                            `
                            : html`<p>No accepted race ahead.</p>`
                        }
                      `,
                  )
                : html`
                  <p>
                    You can offer places, and see who is looking, once the race office has accepted an entry for your boat.
                  </p>
                `
            }
          </article>
        </div>
        ${
          races.length > 0 &&
          (finder.places.length > 0 || finder.crew.length > 0) &&
          html`
            <div class="bar">
              ${filter('frace', 'Race', [
                ['', 'All races'],
                ...races.map(race => [race.id, `${raceName(race)}, ${Rules.fDay(race.date)}`]),
              ])}
            </div>
          `
        }
        <h2>Boats with a place</h2>
        ${places.map(place => {
          const ask = openAsk(place.ref, true);
          return html`
            <article class="entry">
              <header>
                <div>
                  <h3>${place.boat} <span class="sub">${place.sail}</span></h3>
                  <p>${[place.design, place.club, 'owner ' + place.skipper].filter(Boolean).join(', ')}</p>
                </div>
                ${chip('', `${place.n} ${place.n === 1 ? 'place' : 'places'}`)}
              </header>
              ${racesText(place)}
              ${place.note && html`<p class="notes">${place.note}</p>`}
              <footer>
                ${
                  ask
                    ? asked(ask)
                    : finder.ready && btn('open', 'Ask about this place', { dialog: 'fask', ref: place.ref }, 'primary')
                }
                ${office(place)}
              </footer>
            </article>
          `;
        })}
        ${!places.length && html`<p class="none">No boat is offering a place just now.</p>`}
        ${
          finder.sees &&
          html`
            <h2>Crew looking for a boat</h2>
            ${crew.map(person => {
              const ask = finder.boats.length < 2 ? openAsk(person.ref, true) : null;
              return html`
                <article class="entry">
                  <header>
                    <div>
                      <h3>${person.name}</h3>
                      <p>${LEVEL[person.level]}${person.where ? `. Can join at ${person.where}` : ''}</p>
                    </div>
                  </header>
                  ${racesText(person)}
                  ${person.note && html`<p class="notes">${person.note}</p>`}
                  <footer>
                    ${
                      ask
                        ? asked(ask)
                        : finder.boats.length > 0 &&
                          finder.ready &&
                          btn('open', 'Ask to get in touch', { dialog: 'fask', ref: person.ref }, 'primary')
                    }
                    ${office(person)}
                  </footer>
                </article>
              `;
            })}
            ${!crew.length && html`<p class="none">Nobody is looking just now.</p>`}
          `
        }
      </section>
    `;
  };

  const ticks = (ids, on, legend) =>
    html`
      <fieldset>
        <legend>${legend}</legend>
        ${ids
          .map(raceOf)
          .filter(Boolean)
          .sort(byDate)
          .map(race =>
            check('races', html`<b>${raceName(race)}</b> ${Rules.fDay(race.date)}`, on.includes(race.id), race.id),
          )}
      </fieldset>
    `;
  // Dialog "seek": returns its title, body and what Save does.
  DLG.seek = () => {
    const seeking = finder.seek || { races: [] };
    return {
      title: 'Looking for a boat',
      cta: 'Show my listing',
      body: html`
        <p>
          Owners with an accepted entry, and the race office, see this and your name. They do not see your phone number or email unless you say yes to them.
        </p>
        <div class="grid">
          ${field('level', 'Your sailing', seeking.level, {
            req: 1,
            options: [['', 'Choose'], ...Object.entries(LEVEL)],
          })}
          ${field('where', 'Where you can join a boat', seeking.where, {
            hint: 'For example Pwllheli or Dun Laoghaire',
          })}
          ${field('note', 'About you', seeking.note, {
            area: 4,
            wide: 1,
            hint: 'What you do on board, courses and longer passages. Leave out phone numbers and emails.',
          })}
        </div>
        ${
          finder.races.length
            ? html`
              ${ticks(finder.races, seeking.races, 'Races you can do')}
              <p class="sub">
                Tick none if you could do any of them. The listing comes down by itself after your last race, or after 90 days if you tick none.
              </p>
            `
            : html`
              <p class="sub">No race is open yet, so this says any race. It comes down by itself after 90 days.</p>
            `
        }
      `,
      save: (values, formData) =>
        sent({ do: 'seek', ...values, races: formData.getAll('races') }, 'Owners can now see your listing'),
    };
  };
  // Dialog "offer": returns its title, body and what Save does.
  DLG.offer = args => {
    const boat = finder.boats.find(x => x.bid === args.bid),
      place = boat.place || { races: [], n: 1 };
    return {
      title: `Places on ${boat.name}`,
      cta: 'Show this',
      body: html`
        <p>
          Everyone with an account sees the boat, your name and what you write here. They do not see your phone number or email unless you say yes to them.
        </p>
        <div class="grid">
          ${field('n', 'Places', place.n, { type: 'number', min: 1, max: 20, req: 1 })}
          ${field('note', 'What you are looking for', place.note, {
            area: 3,
            wide: 1,
            hint: 'Experience, positions, where the boat is kept, what crew share in costs',
          })}
        </div>
        ${ticks(boat.races, place.races, 'Races with a place')}
      `,
      save: (values, formData) =>
        sent({ do: 'offer', bid: args.bid, ...values, races: formData.getAll('races') }, 'Crew can now see the place'),
    };
  };
  // Dialog "fask": returns its title, body and what Save does.
  DLG.fask = args => {
    const place = finder.places.find(x => x.ref === args.ref),
      person = finder.crew.find(x => x.ref === args.ref);
    if (!place && !person) return null;
    return {
      title: place ? `Ask about ${place.boat}` : `Ask ${person.name}`,
      cta: 'Send',
      body: html`
        <p>
          ${place ? place.skipper : person.name} sees your name and message. If they say yes, you see each other's mobile number and email.
        </p>
        ${
          person &&
          (finder.boats.length > 1
            ? field('bid', 'Boat', finder.boats[0].bid, { options: finder.boats.map(boat => [boat.bid, boat.name]) })
            : html`<input type="hidden" name="bid" value="${finder.boats[0].bid}">`)
        }
        ${field('msg', 'Message', '', {
          area: 4,
          hint: place ? 'What you have sailed, and which race you are asking about' : 'About the boat and the races',
        })}
      `,
      save: values => sent({ do: 'ask', ref: args.ref, ...values }, 'Sent'),
    };
  };
  // Button action "fyes" (data-act="fyes").
  ACT.fyes = data => told(() => act({ do: 'yes', id: data.id }, 'You can now see how to reach each other'));
  // Button action "fno" (data-act="fno").
  ACT.fno = data => told(() => act({ do: 'no', id: data.id }));
  // Button action "fdrop" (data-act="fdrop").
  ACT.fdrop = (data, element) =>
    twice(element, 'Press again to confirm') && told(() => act({ do: 'drop', id: data.id }, 'Done'));
  // Button action "finvite" (data-act="finvite").
  ACT.finvite = data =>
    told(() => act({ do: 'invite', id: data.id }, 'Invited. They accept on their My entries page.'));
  // Button action "funseek" (data-act="funseek").
  ACT.funseek = () => told(() => act({ do: 'unseek' }, 'Your listing is down'));
  // Button action "funoffer" (data-act="funoffer").
  ACT.funoffer = data => told(() => act({ do: 'unoffer', bid: data.bid }, 'The listing is down'));
  // Button action "fremove" (data-act="fremove").
  ACT.fremove = (data, element) =>
    twice(element, 'Press again to remove') && told(() => act({ do: 'remove', ref: data.ref }, 'Listing removed'));
}
