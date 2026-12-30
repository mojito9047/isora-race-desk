/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// The Register page, and the crew finder: crew looking for a boat, and boats with places to offer.
//
// How the crew finder works:
// - somebody looking for a boat lists themselves (dialog "seek"), and an owner with an accepted entry offers places
//   (dialog "offer");
// - one side asks the other to get in touch (dialog "fask"), and the other says yes or no;
// - only after a yes do both see each other's mobile number and email address. The owner can then invite the person
//   to the boat's crew.
// The server (host/inc/finder.php) decides who sees what, and leaves out whatever this person may not see. Nothing
// here has to be hidden.
//
// What the server sends is kept in `finder`:
// - ready: whether this person's own details are complete. Listing and asking need that;
// - sees: whether they may see who is looking (owners with an accepted entry, and the race office);
// - races: ids of the races a listing can name, and boats: their own boats with an accepted entry ahead;
// - seek: their own listing as crew, or null;
// - crew and places: other people's listings. Each has a `ref`, a random name that gives nothing away;
// - asks: requests this person sent (mine: true) or received.
{
  const NONE = { ready: false, sees: false, races: [], boats: [], seek: null, crew: [], places: [], asks: [] },
    ACCOUNT_KEY = 'rd-as';
  const LEVEL = {
    new: 'New to sailing',
    some: 'Some experience',
    regular: 'Regular racing crew',
    offshore: 'Experienced offshore',
  };
  // What the server sent last.
  let finder = NONE;
  Host.part('finder', update => {
    finder = { ...NONE, ...update };
    changed();
  });
  // The account's id, or nothing for a visitor.
  const me = () => Host.me().id,
    // Asks the server to do something: body.do says what (finderDo in host/inc/finder.php). said is shown when it
    // is done.
    act = async (body, said) => {
      await Host.api('finder', body);
      if (said) toast(said);
    };
  // Runs an action from a button, and shows the server's own words if it refuses.
  const told = async work => {
    try {
      return await work();
    } catch (error) {
      toast(error.text || why(error), true);
    }
  };
  // The same for a dialog's save: gives '' when it went well, or what is wrong.
  const sent = (body, said) =>
    act(body, said).then(
      () => '',
      error => error.text || why(error),
    );
  // Requests this person still has to answer.
  const waiting = () => finder.asks.filter(ask => !ask.mine && ask.state === 'asked');

  // ---------- The menu and the first page ----------
  // The menu's pages. A visitor gets "Register" in place of "My entries", because people who have no account yet
  // did not see that My entries was where to start. Signed-in people also get the crew finder, with the number of
  // requests to answer.
  PLUG.tabs = all =>
    me()
      ? [
          ...all,
          ['finder', html`Crew finder${waiting().length > 0 && html` <span class="n">${waiting().length}</span>`}`],
        ]
      : [...all.filter(tab => tab[0] !== 'enter'), ['register', 'Register']];
  // These pages can be linked to from the website's own menu: they are offered on the race office's page Website links.
  PLUG.pages = [
    ['Register', 'register'],
    ['Crew finder', 'finder'],
  ];
  // A visitor's button at the top of the schedule.
  PLUG.hero = () => !me() && html`<p>${link('register', 'Register to race', 'cta')}</p>`;

  // ---------- Registering ----------
  // Whether the Joomla site does not let people make their own accounts. RACEDESK exists only inside Joomla.
  const closed = () => globalThis.RACEDESK && !RACEDESK.register;
  // The "Sign in" link: Joomla's own page, or this app's.
  const signin = () => (globalThis.RACEDESK ? html`<a href="${RACEDESK.login}">Sign in</a>` : link('enter', 'Sign in'));
  // Starts registering, as 'skipper' (an owner) or 'crew'. The choice is kept in the browser until the person is
  // back with an account, and only decides which page they land on: an account is the same for both.
  ACT.join = data => {
    localStorage.setItem(ACCOUNT_KEY, data.as);
    globalThis.RACEDESK ? location.assign(RACEDESK.register) : Host.join();
  };
  // Back with a new account: crew go to the crew finder, unless they came to answer an invitation.
  const start = Host.start;
  Host.start = async sign => {
    await start(sign);
    const role = me() && localStorage.getItem(ACCOUNT_KEY);
    if (!role) return;
    localStorage.removeItem(ACCOUNT_KEY);
    if (role === 'crew' && !localStorage.getItem('rd-invite')) location.hash = '#finder';
  };
  // Page #register: what to do as an owner, and what to do as crew.
  VIEW.register = () => {
    // The button for one of the two: to that person's page when signed in, otherwise to registering.
    const joinButton = (role, label) =>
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
          ${PLUG.notice && html`<p>${PLUG.notice()}</p>`}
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
            <div class="act">${joinButton('skipper', 'Register as a boat owner')}</div>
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
            <div class="act">${joinButton('crew', 'Register as crew')}</div>
            <p>${PLUG.guide?.('crew')}</p>
          </article>
        </div>
      </section>
    `;
  };

  // ---------- The crew finder ----------
  const raceOf = id => site().races.find(race => race.id === id);
  // Races as list items with their dates, in date order.
  const when = ids => {
    const races = ids.map(raceOf).filter(Boolean).sort(byDate);
    return races.length
      ? races.map(race => html`<li>${link('race-' + race.id, raceName(race))}, ${Rules.fDay(race.date)}</li>`)
      : '';
  };
  // The races of a listing. None ticked means any race.
  const racesText = x =>
    x.races.length ? html`<ul class="log">${when(x.races)}</ul>` : html`<p>Any race this season.</p>`;
  // The request about one listing, if there is one. With `mine`, only a request this person made.
  const openAsk = (ref, mine) => finder.asks.find(ask => ask.ref === ref && (!mine || ask.mine));
  // How a request stands, shown on the listing it is about.
  const askState = ask =>
    ask.state === 'yes'
      ? chip('ok', 'In touch, see above')
      : ask.state === 'no'
        ? chip('', 'No thanks')
        : chip('warn', ask.mine ? 'You have asked' : 'Has asked you, see above');
  // The race office may take any listing down.
  const office = x => State.admin && btn('fremove', 'Remove listing', { ref: x.ref }, 'text bad');
  // Whether a listing fits the race chosen in the filter.
  const inRace = x => !State.filters.frace || !x.races.length || x.races.includes(State.filters.frace);
  // Whether my own listing still shows. It stops when its races have passed, or after 90 days when it names none.
  const live = x => (x.live ? chip('ok', 'Showing') : chip('warn', 'Not showing'));

  // One request under "Getting in touch". ask.skipper means that this person is the owner in it, and ask.contact is
  // there only after a yes.
  const askCard = ask => {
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
  // "Looking for a boat?": my own listing as crew.
  const myListing = () => {
    const seeking = finder.seek;
    return html`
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
    `;
  };
  // One of my boats, and the places it offers.
  const boatPlace = boat =>
    html`
      <p><b>${boat.name}</b> ${boat.place ? live(boat.place) : ''}</p>
      ${boat.place && html`<p>${boat.place.n} ${boat.place.n === 1 ? 'place' : 'places'}</p>${racesText(boat.place)}`}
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
    `;
  // "Places on your boat?": what my boats offer.
  const myPlaces = () => html`
    <article>
      <h2>Places on your boat?</h2>
      ${
        finder.boats.length
          ? finder.boats.map(boatPlace)
          : html`
            <p>
              You can offer places, and see who is looking, once the race office has accepted an entry for your boat.
            </p>
          `
      }
    </article>
  `;
  // A boat with a place, as crew see it.
  const placeCard = place => {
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
              ? askState(ask)
              : finder.ready && btn('open', 'Ask about this place', { dialog: 'fask', ref: place.ref }, 'primary')
          }
          ${office(place)}
        </footer>
      </article>
    `;
  };
  // Somebody looking for a boat, as owners see them. An owner of several boats can ask once for each, so the button
  // stays.
  const crewCard = person => {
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
              ? askState(ask)
              : finder.boats.length > 0 &&
                finder.ready &&
                btn('open', 'Ask to get in touch', { dialog: 'fask', ref: person.ref }, 'primary')
          }
          ${office(person)}
        </footer>
      </article>
    `;
  };
  // Page #finder. A visitor is only told what it is: listings are for people with an account.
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
        ${asks.length > 0 && html`<h2>Getting in touch</h2>${asks.map(askCard)}`}
        <div class="cards two-up">${myListing()}${myPlaces()}</div>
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
        ${places.map(placeCard)}
        ${!places.length && html`<p class="none">No boat is offering a place just now.</p>`}
        ${
          finder.sees &&
          html`
            <h2>Crew looking for a boat</h2>
            ${crew.map(crewCard)}
            ${!crew.length && html`<p class="none">Nobody is looking just now.</p>`}
          `
        }
      </section>
    `;
  };

  // Tick boxes for choosing races. ids: the races to choose from, on: those ticked already.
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
  // List myself as crew, or change my listing.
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
      // The server checks it all again: details complete, 18 or over, and which races can be named.
      save: (values, formData) =>
        sent({ do: 'seek', ...values, races: formData.getAll('races') }, 'Owners can now see your listing'),
    };
  };
  // Offer places on one of my boats (args.bid), for races it has an accepted entry in.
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
  // Ask to get in touch about a listing (args.ref). Asking about a boat's place comes from crew; asking a person
  // comes from an owner, who also says for which boat.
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
  // Says yes: both can now see how to reach each other.
  ACT.fyes = data => told(() => act({ do: 'yes', id: data.id }, 'You can now see how to reach each other'));
  // Says no. That is final, and they cannot ask again.
  ACT.fno = data => told(() => act({ do: 'no', id: data.id }));
  // Takes back my own request, or stops sharing after a yes.
  ACT.fdrop = (data, element) =>
    twice(element, 'Press again to confirm') && told(() => act({ do: 'drop', id: data.id }, 'Done'));
  // After a yes, invites the person to the boat's crew.
  ACT.finvite = data =>
    told(() => act({ do: 'invite', id: data.id }, 'Invited. They accept on their My entries page.'));
  // Takes my own listing as crew down.
  ACT.funseek = () => told(() => act({ do: 'unseek' }, 'Your listing is down'));
  // Takes down the places one of my boats offers.
  ACT.funoffer = data => told(() => act({ do: 'unoffer', bid: data.bid }, 'The listing is down'));
  // The race office takes somebody's listing down.
  ACT.fremove = (data, element) =>
    twice(element, 'Press again to remove') && told(() => act({ do: 'remove', ref: data.ref }, 'Listing removed'));
}
