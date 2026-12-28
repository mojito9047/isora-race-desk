/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* Registering, and the crew finder: crew looking for a boat, and boats with places to offer. Who may see what is decided in inc/finder.php. */
{
  const NONE = { ready: false, sees: false, races: [], boats: [], seek: null, crew: [], places: [], asks: [] },
    AS = 'rd-as';
  const LEVEL = {
    new: 'New to sailing',
    some: 'Some experience',
    regular: 'Regular racing crew',
    offshore: 'Experienced offshore',
  };
  let f = NONE;
  Host.part('finder', x => {
    f = { ...NONE, ...x };
    changed();
  });
  const me = () => Host.me().id,
    act = async (body, said) => {
      await Host.api('finder', body);
      if (said) toast(said);
    };
  const told = async w => {
    try {
      return await w();
    } catch (e) {
      toast(e.text || why(e), true);
    }
  };
  const sent = (body, said) =>
    act(body, said).then(
      () => '',
      e => e.text || why(e),
    ); // for a dialog: '' or what is wrong
  const waiting = () => f.asks.filter(a => !a.mine && a.state === 'asked');

  /* ---------- the menu: what a visitor needs, or what someone signed in needs ---------- */
  PLUG.tabs = all =>
    me()
      ? [
          ...all,
          ['finder', html`Crew finder${waiting().length > 0 && html` <span class="n">${waiting().length}</span>`}`],
        ]
      : [...all.filter(t => t[0] !== 'enter'), ['register', 'Register']];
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
  ACT.join = d => {
    localStorage.setItem(AS, d.as);
    globalThis.RACEDESK ? location.assign(RACEDESK.register) : Host.join();
  };
  const start = Host.start;
  Host.start = async sign => {
    await start(sign);
    const as = me() && localStorage.getItem(AS);
    if (!as) return;
    localStorage.removeItem(AS);
    if (as === 'crew' && !localStorage.getItem('rd-invite')) location.hash = '#finder';
  };
  // Page #register.
  VIEW.register = () => {
    const go = (as, label) =>
      me()
        ? link(as === 'crew' ? 'finder' : 'enter', as === 'crew' ? 'Go to the crew finder' : 'Go to my entries', 'cta')
        : !closed() && btn('join', label, { as }, 'primary');
    return html`<section class="band hero slim">
        <div class="wrap">
          <h1>Register</h1>
          <p>${me() ? 'You are signed in, so you are registered already.' : html`One account covers everything, as boat owner, as crew or both. Registered already? ${signin()}.`}</p>
        </div>
      </section>
    <section class="wrap sec">
        ${closed() && !me() && html`<p class="note">New accounts are set up by the race office just now. Contact them to register.</p>`}
        <div class="cards two-up">
      <article>
            <h2>I own or manage a boat and want to enter it</h2>
            <ol>
              <li>Create your account.</li>
              <li>Add your contact details and your boat.</li>
              <li>Choose your races. The race office accepts each entry.</li>
            </ol>
            <p class="sub">For the owner, or whoever manages the boat’s entries. The owner is the Person In Charge in each race unless they name someone else on the crew list.</p>
            <div class="act">
              ${go('skipper', 'Register as a boat owner')}
            </div>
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
            <div class="act">
              ${go('crew', 'Register as crew')}
            </div>
            <p>${PLUG.guide?.('crew')}</p>
          </article>
        </div>
      </section>`;
  };

  /* ---------- the crew finder ---------- */
  const raceOf = id => site().races.find(r => r.id === id);
  const when = l => {
    const rs = l.map(raceOf).filter(Boolean).sort(byDate);
    return rs.length ? rs.map(r => html`<li>${link('race-' + r.id, raceName(r))}, ${L.fDay(r.date)}</li>`) : '';
  };
  const races = x =>
    x.races.length ? html`<ul class="log">${when(x.races)}</ul>` : html`<p>Any race this season.</p>`;
  const openAsk = (ref, mine) => f.asks.find(a => a.ref === ref && (!mine || a.mine));
  const asked = a =>
    a.state === 'yes'
      ? chip('ok', 'In touch, see above')
      : a.state === 'no'
        ? chip('', 'No thanks')
        : chip('warn', a.mine ? 'You have asked' : 'Has asked you, see above');
  const office = x => S.admin && btn('fremove', 'Remove listing', { ref: x.ref }, 'text bad');
  const inRace = x => !S.f.frace || !x.races.length || x.races.includes(S.f.frace);
  const live = x => (x.live ? chip('ok', 'Showing') : chip('warn', 'Not showing'));

  const ask = a => {
    const who = a.skipper ? a.name : `${a.name}, owner of ${a.boat}`,
      c = a.contact;
    const text =
      a.state === 'yes'
        ? ''
        : a.mine
          ? a.state === 'no'
            ? 'Said no thanks.'
            : 'You asked. They have not answered yet.'
          : a.state === 'no'
            ? 'You said no thanks.'
            : a.skipper
              ? `Would like to sail on ${a.boat}.`
              : `Would like you to crew on ${a.boat}.`;
    return html`<article class="entry">
        <header>
          <div>
            <h3>${who}</h3>
            <p>${text || (a.skipper ? `For ${a.boat}.` : '')}</p>
          </div>
          ${a.state === 'asked' && !a.mine ? chip('warn', 'Answer') : a.state === 'yes' ? chip('ok', 'In touch') : ''}
        </header>
      ${a.msg && html`<p class="notes">${a.mine ? 'You wrote' : 'They wrote'}: ${a.msg}</p>`}${c && html`<p><a href="tel:${c.mobile.replace(/[^+\d]/g, '')}">${c.mobile}</a><br><a href="mailto:${c.email}">${c.email}</a></p>`}
      <footer>
          ${a.state === 'asked' && !a.mine ? html`${btn('fyes', 'Yes, share my number and email', { id: a.id }, 'primary')}${btn('fno', 'No thanks', { id: a.id })}` : ''}${a.state === 'yes' && a.skipper && (a.aboard ? chip('', 'Invited to the crew') : btn('finvite', `Invite to ${a.boat}'s crew`, { id: a.id }, 'primary'))}${a.state !== 'no' && (a.mine || a.state === 'yes') && btn('fdrop', a.state === 'yes' ? 'Stop sharing my details' : 'Take back', { id: a.id }, 'text')}
        </footer>
      </article>`;
  };
  // Page #finder.
  VIEW.finder = () => {
    const head = html`<section class="band hero slim">
        <div class="wrap">
          <h1>Crew finder</h1>
          <p>For crew looking for a boat, and owners with a place to fill.</p>
        </div>
      </section>`;
    if (!me())
      return html`${head}
        <section class="wrap sec">
          <p>Boats and crew are shown to people with an account. No phone number or email is shown until both people agree.</p>
          <div class="act">
            ${link('register', 'Register', 'cta')}
          </div>
          <p>Registered already? ${signin()}.</p>
        </section>`;
    const asks = f.asks.filter(a => a.state !== 'no' || a.mine),
      s = f.seek,
      rs = f.races.map(raceOf).filter(Boolean).sort(byDate),
      places = f.places.filter(inRace),
      crew = f.crew.filter(inRace);
    return html`${head}
      <section class="wrap sec">
    ${!f.ready && html`<p class="note">Add your own details before you list yourself or get in touch with anyone. ${btn('open', S.mine.profile ? 'Complete your details' : 'Add your details', { d: 'profile' }, 'text')}</p>`}
    ${asks.length > 0 && html`<h2>Getting in touch</h2>${asks.map(ask)}`}
    <div class="cards two-up">
          <article>
            <h2>Looking for a boat?</h2>${
              s
                ? html`<p>${live(s)} ${LEVEL[s.level]}</p>${races(s)}${!s.live && html`<p>Your races have passed or your listing has run out. Edit it to show it again.</p>`}
        <div class="act">
          ${btn('open', 'Edit my listing', { d: 'seek' })}${btn('funseek', 'Take it down', {}, 'text')}
        </div>`
                : html`<p>List yourself, and owners with an accepted entry can ask to get in touch.</p>${f.ready && html`<div class="act">${btn('open', 'List myself as crew', { d: 'seek' }, 'primary')}</div>`}`
            }
          </article>
    <article>
            <h2>Places on your boat?</h2>${
              f.boats.length
                ? f.boats.map(
                    b =>
                      html`<p><b>${b.name}</b> ${b.place ? live(b.place) : ''}</p>${b.place && html`<p>${b.place.n} ${b.place.n === 1 ? 'place' : 'places'}</p>${races(b.place)}`}${
                        b.races.length
                          ? html`<div class="act">
            ${f.ready && btn('open', b.place ? 'Edit' : 'Offer a place', { d: 'offer', bid: b.bid }, b.place ? '' : 'primary')}${b.place && btn('funoffer', 'Take it down', { bid: b.bid }, 'text')}
          </div>`
                          : html`<p>No accepted race ahead.</p>`
                      }`,
                  )
                : html`<p>You can offer places, and see who is looking, once the race office has accepted an entry for your boat.</p>`
            }
          </article>
        </div>
    ${
      rs.length > 0 &&
      (f.places.length > 0 || f.crew.length > 0) &&
      html`<div class="bar">
          ${filter('frace', 'Race', [['', 'All races'], ...rs.map(r => [r.id, `${raceName(r)}, ${L.fDay(r.date)}`])])}
        </div>`
    }
    <h2>Boats with a place</h2>${places.map(p => {
      const a = openAsk(p.ref, true);
      return html`<article class="entry">
            <header>
              <div>
                <h3>${p.boat} <span class="sub">${p.sail}</span></h3>
                <p>${[p.design, p.club, 'owner ' + p.skipper].filter(Boolean).join(', ')}</p>
              </div>
              ${chip('', `${p.n} ${p.n === 1 ? 'place' : 'places'}`)}
            </header>
            ${races(p)}${p.note && html`<p class="notes">${p.note}</p>`}
            <footer>
              ${a ? asked(a) : f.ready && btn('open', 'Ask about this place', { d: 'fask', ref: p.ref }, 'primary')}${office(p)}
            </footer>
          </article>`;
    })}${!places.length && html`<p class="none">No boat is offering a place just now.</p>`}
    ${
      f.sees &&
      html`<h2>Crew looking for a boat</h2>${crew.map(c => {
        const a = f.boats.length < 2 ? openAsk(c.ref, true) : null;
        return html`<article class="entry">
                <header>
                  <div>
                    <h3>${c.name}</h3>
                    <p>${LEVEL[c.level]}${c.where ? `. Can join at ${c.where}` : ''}</p>
                  </div>
                </header>
                ${races(c)}${c.note && html`<p class="notes">${c.note}</p>`}
                <footer>
                  ${a ? asked(a) : f.boats.length > 0 && f.ready && btn('open', 'Ask to get in touch', { d: 'fask', ref: c.ref }, 'primary')}${office(c)}
                </footer>
              </article>`;
      })}${!crew.length && html`<p class="none">Nobody is looking just now.</p>`}`
    }
      </section>`;
  };

  const ticks = (ids, on, legend) =>
    html`<fieldset>
        <legend>${legend}</legend>${ids
          .map(raceOf)
          .filter(Boolean)
          .sort(byDate)
          .map(r => check('races', html`<b>${raceName(r)}</b> ${L.fDay(r.date)}`, on.includes(r.id), r.id))}
      </fieldset>`;
  // Dialog "seek": returns its title, body and what Save does.
  DLG.seek = () => {
    const s = f.seek || { races: [] };
    return {
      title: 'Looking for a boat',
      cta: 'Show my listing',
      body: html`<p>Owners with an accepted entry, and the race office, see this and your name. They do not see your phone number or email unless you say yes to them.</p>
        <div class="grid">
          ${field('level', 'Your sailing', s.level, { req: 1, options: [['', 'Choose'], ...Object.entries(LEVEL)] })}${field('where', 'Where you can join a boat', s.where, { hint: 'For example Pwllheli or Dun Laoghaire' })}${field('note', 'About you', s.note, { area: 4, wide: 1, hint: 'What you do on board, courses and longer passages. Leave out phone numbers and emails.' })}
        </div>
        ${f.races.length ? html`${ticks(f.races, s.races, 'Races you can do')}<p class="sub">Tick none if you could do any of them. The listing comes down by itself after your last race, or after 90 days if you tick none.</p>` : html`<p class="sub">No race is open yet, so this says any race. It comes down by itself after 90 days.</p>`}`,
      save: (v, fd) => sent({ do: 'seek', ...v, races: fd.getAll('races') }, 'Owners can now see your listing'),
    };
  };
  // Dialog "offer": returns its title, body and what Save does.
  DLG.offer = a => {
    const b = f.boats.find(x => x.bid === a.bid),
      p = b.place || { races: [], n: 1 };
    return {
      title: `Places on ${b.name}`,
      cta: 'Show this',
      body: html`<p>Everyone with an account sees the boat, your name and what you write here. They do not see your phone number or email unless you say yes to them.</p>
        <div class="grid">
          ${field('n', 'Places', p.n, { type: 'number', min: 1, max: 20, req: 1 })}${field('note', 'What you are looking for', p.note, { area: 3, wide: 1, hint: 'Experience, positions, where the boat is kept, what crew share in costs' })}
        </div>
        ${ticks(b.races, p.races, 'Races with a place')}`,
      save: (v, fd) => sent({ do: 'offer', bid: a.bid, ...v, races: fd.getAll('races') }, 'Crew can now see the place'),
    };
  };
  // Dialog "fask": returns its title, body and what Save does.
  DLG.fask = a => {
    const p = f.places.find(x => x.ref === a.ref),
      c = f.crew.find(x => x.ref === a.ref);
    if (!p && !c) return null;
    return {
      title: p ? `Ask about ${p.boat}` : `Ask ${c.name}`,
      cta: 'Send',
      body: html`<p>${p ? p.skipper : c.name} sees your name and message. If they say yes, you see each other's mobile number and email.</p>${c && (f.boats.length > 1 ? field('bid', 'Boat', f.boats[0].bid, { options: f.boats.map(b => [b.bid, b.name]) }) : html`<input type="hidden" name="bid" value="${f.boats[0].bid}">`)}${field('msg', 'Message', '', { area: 4, hint: p ? 'What you have sailed, and which race you are asking about' : 'About the boat and the races' })}`,
      save: v => sent({ do: 'ask', ref: a.ref, ...v }, 'Sent'),
    };
  };
  // Button action "fyes" (data-act="fyes").
  ACT.fyes = d => told(() => act({ do: 'yes', id: d.id }, 'You can now see how to reach each other'));
  // Button action "fno" (data-act="fno").
  ACT.fno = d => told(() => act({ do: 'no', id: d.id }));
  // Button action "fdrop" (data-act="fdrop").
  ACT.fdrop = (d, el) => twice(el, 'Press again to confirm') && told(() => act({ do: 'drop', id: d.id }, 'Done'));
  // Button action "finvite" (data-act="finvite").
  ACT.finvite = d => told(() => act({ do: 'invite', id: d.id }, 'Invited. They accept on their My entries page.'));
  // Button action "funseek" (data-act="funseek").
  ACT.funseek = () => told(() => act({ do: 'unseek' }, 'Your listing is down'));
  // Button action "funoffer" (data-act="funoffer").
  ACT.funoffer = d => told(() => act({ do: 'unoffer', bid: d.bid }, 'The listing is down'));
  // Button action "fremove" (data-act="fremove").
  ACT.fremove = (d, el) =>
    twice(el, 'Press again to remove') && told(() => act({ do: 'remove', ref: d.ref }, 'Listing removed'));
}
