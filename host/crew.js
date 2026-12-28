/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* Crew accounts and the crew list for each race. Only on ISORA's own hosting, where every person can have an account. */
{
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    KEY = 'rd-invite';
  const NONE = { ready: true, boats: {}, lists: {}, aboard: [], invites: [] };
  let mine = NONE,
    asked = null;
  S.all.crewlists = new Map();
  const people = (l, sep = ', ') => l.map(p => p.name).join(sep);
  Host.part('crew', c => {
    mine = { ...NONE, ...c };
    changed();
  });
  const act = async (body, said) => {
    const r = await Host.api('crew', body);
    if (said) toast(said);
    return r;
  };
  const told = async f => {
    try {
      return await f();
    } catch (e) {
      toast(e.text || why(e), true);
    }
  }; // the server's own words
  const token = () => localStorage.getItem(KEY) || '';

  Host.start = async sign => {
    // runs once, before the first drawing
    if (token()) {
      try {
        asked = await Host.api('invited', { token: token() });
      } catch (e) {
        if (e.code === 'link') {
          localStorage.removeItem(KEY);
          if (Host.me().id) setTimeout(() => toast(e.text, true), 900);
          else sign('login', e.text);
        }
      }
      if (asked && !Host.me().id)
        sign(
          'register',
          `${asked.skipper} has invited you to join the crew of ${asked.boat}. Create an account, or sign in if you have one, then accept.`,
        );
    }
    if (S.me || Host.me().role === 'admin')
      claude.use('db').then(
        db =>
          Host.me().role === 'admin' &&
          db.collection('crewlists').onSnapshot(q => {
            S.all.crewlists = new Map(q.docs.map(d => [d.id, { ...d.data(), id: d.id }]));
            changed();
          }),
      );
  };

  /* ---------- the person's own side ---------- */
  const seasonOf = r => pubSeasons().find(s => s.id === r.seasonId) || get('seasons', r.seasonId);
  const due = r => L.crewBy(seasonOf(r), r);
  const off = r => !!seasonOf(r)?.crew?.off;
  // Hook "steps": the pages call it if it is there.
  PLUG.steps = r => (due(r) ? [['Crew lists due', due(r)]] : []);
  // Hook "privacy": the pages call it if it is there.
  PLUG.privacy = ' If you sail as crew, the owner sees your name and whether your details are complete, nothing else.';
  // Hook "person": the pages call it if it is there.
  PLUG.person = p =>
    html`${field('age', 'Age', p.age, {
      req: 1,
      options: [
        ['', 'Choose'],
        ['over', '25 or over'],
        ['under', 'Under 25'],
      ],
    })}${field('dob', 'Date of birth, if under 25', p.dob, { type: 'date', hint: 'ISORA asks for this only from people under 25' })}`;
  const profile = DLG.profile;
  // Dialog "profile": returns its title, body and what Save does.
  DLG.profile = a => {
    const d = profile(a),
      save = d.save;
    return {
      ...d,
      save: async v => {
        if (v.age === 'under' && !v.dob) return 'Give your date of birth.';
        if (v.age === 'over') v.dob = '';
        await save(v);
      },
    };
  };
  // Hook "crewOnly": the pages call it if it is there.
  PLUG.crewOnly = () => mine.aboard.length || mine.invites.length || !!asked;

  const listState = (l, r, t) => {
    // l: { confirmed, people: [{ ready }] } or nothing
    const shut = t >= L.crewShut(r);
    if (l?.confirmed) return l.people.every(p => p.ready) ? ['ok', 'Confirmed'] : ['warn', 'Some details missing'];
    if (shut) return ['bad', 'Not confirmed'];
    return l ? ['bad', 'Changed, confirm again'] : L.toMs(due(r)) <= t ? ['bad', 'Overdue'] : ['warn', 'Not confirmed'];
  };
  // Hook "need": the pages call it if it is there.
  PLUG.need = (e, r) =>
    off(r)
      ? []
      : [
          [
            'Crew list',
            (st => (mine.lists[e.id]?.two ? [st[0], st[1] + ', double-handed'] : st))(
              listState(mine.lists[e.id], r, now()),
            ),
            due(r),
          ],
        ];
  // Hook "act": the pages call it if it is there.
  PLUG.act = e => !off(e.race) && btn('open', 'Crew list', { d: 'crewlist', eid: e.id });
  // Hook "boat": the pages call it if it is there.
  PLUG.boat = b => btn('open', 'Crew', { d: 'crew', bid: b.id });
  // Hook "picName": the pages call it if it is there.
  PLUG.picName = eid => {
    const l = mine.lists[eid];
    return l?.people.find(p => p.id === l.pic)?.name;
  };
  // Hook "picOther": the pages call it if it is there.
  PLUG.picOther = eid => {
    const l = mine.lists[eid];
    return l?.pic && l.pic !== 'me' ? l.people.find(p => p.id === l.pic)?.name : '';
  };
  // Hook "mine": the pages call it if it is there.
  PLUG.mine = () => {
    const inv = [
        ...(asked && !mine.invites.some(i => i.id === asked.id) ? [{ ...asked, token: 1 }] : []),
        ...mine.invites,
      ],
      races = site().races;
    if (!inv.length && !mine.aboard.length) return '';
    return html`<h2>Sailing as crew</h2>${!mine.ready && html`<p class="note">Your own details are not complete, so owners see them as missing. ${btn('open', S.mine.profile ? 'Complete your details' : 'Add your details', { d: 'profile' }, 'text')}</p>`}
    ${inv.map(
      i => html`<article class="entry">
          <header>
            <div>
              <h3>${i.boat}</h3>
              <p>${i.skipper} has invited you to join the crew.</p>
            </div>
            ${chip('warn', 'Invitation')}
          </header>
          <footer>
            ${btn('crewjoin', 'Join the crew', i.token ? {} : { id: i.id }, 'primary')}${i.token && btn('crewnot', 'Not me')}
          </footer>
        </article>`,
    )}
    ${mine.aboard.map(b => {
      const rs = b.races
          .map(x => ({ ...x, r: races.find(r => r.id === x.raceId) }))
          .filter(x => x.r)
          .sort((x, y) => byDate(x.r, y.r)),
        up = rs.filter(x => L.crewShut(x.r) > now());
      return html`<article class="entry">
            <header>
              <div>
                <h3>${b.boat} <span class="sub">${b.sail}</span></h3>
                <p>Owner ${b.skipper}</p>
              </div>
              ${btn('crewleave', 'Leave this crew', { id: b.id }, 'text')}
            </header>
      ${
        up.length
          ? html`<ul class="log">
              ${up.map(x => html`<li><b>${link('race-' + x.r.id, raceName(x.r))}</b> ${L.fDay(x.r.date)}. You are on the crew list${x.pic ? html`, as <b>Person In Charge</b>` : ''}. ${btn('crewoff', 'I am not sailing', { id: b.id, eid: x.eid }, 'text')}</li>`)}
            </ul>`
          : html`<p>You are not on a crew list for a race ahead. The owner chooses who sails in each race.</p>`
      }
          </article>`;
    })}`;
  };
  // Button action "crewjoin" (data-act="crewjoin").
  ACT.crewjoin = d =>
    told(async () => {
      await act({ do: 'join', ...(d.id ? { id: d.id } : { token: token() }) }, 'You have joined the crew');
      if (!d.id) {
        localStorage.removeItem(KEY);
        asked = null;
      }
      render();
      if (!mine.ready) openDlg('profile');
    });
  // Button action "crewnot" (data-act="crewnot").
  ACT.crewnot = () => {
    localStorage.removeItem(KEY);
    asked = null;
    render();
  };
  // Button action "crewleave" (data-act="crewleave").
  ACT.crewleave = (d, el) =>
    twice(el, 'Press again to leave') && told(() => act({ do: 'leave', id: d.id }, 'You have left the crew'));
  // Button action "crewoff" (data-act="crewoff").
  ACT.crewoff = (d, el) =>
    twice(el, 'Press again to come off the list') &&
    told(() => act({ do: 'off', id: d.id, eid: d.eid }, 'You are off the list. Tell the owner too.'));

  /* ---------- the owner ---------- */
  DLG.crew = a => {
    const b = S.mine.boats[a.bid],
      l = mine.boats[a.bid] || [];
    return {
      title: `Crew of ${b.name}`,
      body: html`<p>Everyone who may sail with you this season. Each person has their own account and looks after their own contact details. You see their name, whether the details are complete, and any PLB or AIS MOB device they have listed.</p>
      ${
        a.link &&
        html`<div class="notes">
            <p><b>${a.mailed ? `An invitation has been emailed to ${a.who}.` : `Send this link to ${a.who}.`}</b> It works once, for 60 days.</p>
            <div class="lead"><input id="d-invlink" aria-label="Invitation link" readonly value="${a.link}">${btn('crewcopy', 'Copy')}
            </div>
          </div>`
      }
      ${
        l.length
          ? html`<ul class="crew">
            ${l.map(p => html`<li><span><b>${p.name}</b> ${p.joined ? (p.ready ? chip('ok', 'Details complete') : chip('warn', 'Details missing')) : chip('', p.expired ? 'Invitation ran out' : 'Invited, not joined yet')}${PLUG.crewDevices?.(p)}</span><span>${!p.joined && btn('crewlink', 'New link', { id: p.id, bid: a.bid, who: p.name }, 'text')} ${btn('crewdrop', 'Remove', { id: p.id, bid: a.bid }, 'text bad')}</span></li>`)}
          </ul>`
          : html`<p class="none">No crew yet.</p>`
      }
      <h3>Invite someone</h3>
        <div class="grid">
          ${field('cname', 'Name', '')}${field('cemail', 'Email', '', { type: 'email', hint: 'Leave empty to send the link yourself' })}
        </div>
        ${btn('crewinvite', 'Invite', { bid: a.bid }, 'primary')}`,
    };
  };
  const say = e => {
    $('#dlg-err').textContent = e.text || why(e);
  };
  // Button action "crewinvite" (data-act="crewinvite").
  ACT.crewinvite = async (d, el) => {
    const who = $('#d-cname').value.trim(),
      email = $('#d-cemail').value.trim();
    el.disabled = true;
    $('#dlg-err').textContent = '';
    try {
      const r = await act({ do: 'invite', bid: d.bid, name: who, email });
      openDlg('crew', { bid: d.bid, link: r.link, mailed: r.mailed, who });
    } catch (e) {
      say(e);
      el.disabled = false;
    }
  };
  // Button action "crewlink" (data-act="crewlink").
  ACT.crewlink = async d => {
    try {
      const r = await act({ do: 'link', id: d.id });
      openDlg('crew', { bid: d.bid, link: r.link, who: d.who });
      $('#d-invlink').scrollIntoView({ block: 'nearest' });
    } catch (e) {
      say(e);
    }
  };
  // Button action "crewcopy" (data-act="crewcopy").
  ACT.crewcopy = async () => {
    const i = $('#d-invlink');
    i.select();
    try {
      await navigator.clipboard.writeText(i.value);
      toast('Link copied');
    } catch {
      document.execCommand('copy') ? toast('Link copied') : toast('Copy the selected link');
    }
  };
  // Button action "crewdrop" (data-act="crewdrop").
  ACT.crewdrop = async (d, el) => {
    if (!twice(el, 'Press again to remove')) return;
    try {
      await act({ do: 'leave', id: d.id });
      openDlg('crew', { bid: d.bid });
    } catch (e) {
      say(e);
    }
  };

  const pick = (all, on, waiting = [], pic = '', two = false) =>
    html`${check('two', html`<b>Sailing double-handed</b> in this race: two people aboard`, two)}
      <fieldset>
        <legend>Who is sailing</legend>${all.map(p => check('who', html`<b>${p.name}</b>${p.id === 'me' && p.me ? ' (you)' : ''} ${p.ready === false && chip('warn', 'Details missing')}`, on.includes(p.id), p.id))}
      </fieldset>
      ${field('pic', 'Person In Charge', all.some(p => p.id === pic) ? pic : all.some(p => p.id === 'me') ? 'me' : all[0]?.id, { options: all.map(p => [p.id, p.name + (p.id === 'me' && p.me ? ' (you)' : '')]), wide: 1, hint: 'The one person responsible for the boat and crew in this race. Usually the owner. They must be on the list above, and can sign the declaration, say whether the boat will start, and declare the finish from their own account.' })}${waiting.length > 0 && html`<p class="sub">Invited but not joined, so they cannot be chosen yet: ${people(waiting)}.</p>`}`;
  // Dialog "crewlist": returns its title, body and what Save does.
  DLG.crewlist = a => {
    const e = S.mine.entries[a.eid],
      r = site().races.find(x => x.id === e.raceId),
      b = S.mine.boats[e.bid],
      l = mine.lists[a.eid],
      crew = mine.boats[e.bid] || [],
      d = due(r),
      t = now();
    const all = [
        { id: 'me', me: 1, name: S.mine.profile?.name || 'You', ready: mine.ready },
        ...crew.filter(p => p.joined),
      ],
      on = l ? l.people.map(p => p.id) : ['me'];
    if (t >= L.crewShut(r))
      return {
        title: 'Crew list',
        body: html`<p>${raceName(r)} has started, so only the race office can change this list. Contact them now if it is wrong.</p>${
          l
            ? html`<ul class="log">
              ${l.people.map(p => html`<li>${p.name}${p.id === l.pic && ' (Person In Charge)'}</li>`)}
            </ul>`
            : html`<p>No list was confirmed.</p>`
        }`,
      };
    return {
      title: 'Crew list',
      cta: 'Confirm crew list',
      extra: btn('open', 'Invite crew', { d: 'crew', bid: e.bid }),
      body: html`<p><b>${b.name}</b>, ${raceName(r)}, ${L.fFull(r.date)}.</p>
        <p>${d ? `Due by ${L.fDT(d)}. ` : ''}You can change it until the start, and the race office sees each change.</p>${d && L.toMs(d) <= t && html`<p class="note">The deadline has passed. You can still confirm or change the list, and it will be marked as late.</p>`}${pick(
          all,
          on,
          crew.filter(p => !p.joined),
          l?.pic,
          l?.two,
        )}${check('agree', 'These are all the people who will be aboard.')}`,
      save: async (v, fd) => {
        if (!v.agree) return 'Tick to say that these are all the people who will be aboard.';
        try {
          if (v.two && fd.getAll('who').length > 2)
            return 'A boat sailing double-handed has two people aboard. Untick it, or choose the two who are sailing.';
          if (!fd.getAll('who').includes(v.pic)) return 'The Person In Charge has to be one of the people sailing.';
          await act(
            { do: 'list', eid: a.eid, people: fd.getAll('who'), pic: v.pic, two: !!v.two },
            'Crew list confirmed',
          );
        } catch (x) {
          return x.text || why(x);
        }
      },
    };
  };

  /* ---------- the race office ---------- */
  const person = uid => get('portal', uid)?.profile;
  const listOf = e => {
    const l = e.portal && S.all.crewlists.get(e.portal.uid + '~' + e.portal.eid);
    return l && { ...l, people: l.people.map(p => ({ ...p, p: person(p.uid), ready: L.crewReady(person(p.uid)) })) };
  };
  // Hook "officeTwo": the pages call it if it is there.
  PLUG.officeTwo = e => !!listOf(e)?.two;
  // Hook "officePic": the pages call it if it is there.
  PLUG.officePic = e => {
    const l = listOf(e);
    if (!e.portal) return '';
    const uid = l?.pic || e.portal.uid;
    return person(uid)?.name || l?.people.find(p => p.uid === uid)?.name || '';
  };
  const wasLate = (l, r) => {
    const ms = L.toMs(due(r));
    return l && l.at > ms;
  };
  // Hook "officeNeed": the pages call it if it is there.
  PLUG.officeNeed = (e, r) => (off(r) ? null : e.portal ? listState(listOf(e), r, now()) : ['', 'Not collected here']);
  // Hook "todo": the pages call it if it is there.
  PLUG.todo = s =>
    aRaces(s.id)
      .filter(r => r.status !== 'cancelled' && L.toMs(due(r)) <= now() && now() < L.start(r) + 864e5)
      .map(r => {
        const n = Admin.entries(e => e.raceId === r.id).filter(
          e => L.active(e) && ['bad', 'warn'].includes(PLUG.officeNeed(e, r)?.[0]),
        ).length;
        return n && [`${r.code}: ${n} ${n === 1 ? 'boat has' : 'boats have'} no complete crew list`, 'admin-crew'];
      });
  // Hook "seasonForm": the pages call it if it is there.
  PLUG.seasonForm = s => {
    const c = s.crew || L.CREW_DUE;
    return html`<h3>Crew lists</h3>
      <p class="sub">Owners also say by this time whether they will start.</p>
      <div class="grid">
        ${field('crewDay', 'Due', c.off ? 'off' : c.day, { options: [...[1, 2, 3, 4, 5, 6, 0].map(d => [d, DAYS[d] + ' before the race']), ['off', 'Not collected here']] })}${field('crewTime', 'Time', c.time || L.CREW_DUE.time, { type: 'time' })}
      </div>`;
  };
  // Hook "seasonSave": the pages call it if it is there.
  PLUG.seasonSave = v => ({
    crew: v.crewDay === 'off' ? { off: true } : { day: +v.crewDay, time: v.crewTime || L.CREW_DUE.time },
  });
  // Hook "raceForm": the pages call it if it is there.
  PLUG.raceForm = (r, s) =>
    !s.crew?.off &&
    field('crewBy', 'Crew lists due', r.crewBy, {
      type: 'datetime-local',
      hint: r.crewBy || !r.date ? '' : `Season default: ${L.fDT(L.crewBy(s, r))}`,
    });
  entryCols.splice(-2, 0, [
    'crew',
    'Crew list',
    e => {
      const c = Admin.need(e).crew;
      return c && chip(...c);
    },
  ]);

  DESK.splice(4, 0, ['crew', 'Crew lists']);
  // Page #admin-crew.
  VIEW['admin-crew'] = () => {
    const s = season();
    if (!s) return desk('Crew lists', noSeason());
    if (s.crew?.off)
      return desk(
        'Crew lists',
        html`<p class="none">Crew lists are not collected here for ${s.name}. To change that, edit the season.</p>`,
      );
    const races = aRaces(s.id),
      r =
        races.find(x => x.id === S.f.crace) ||
        races.find(x => x.status !== 'cancelled' && L.start(x) + 1728e5 > now()) ||
        races.at(-1);
    if (!r) return desk('Crew lists', html`<p class="none">${s.name} has no races yet.</p>`);
    S.f.crace = r.id;
    const es = Admin.entries(e => e.raceId === r.id)
        .filter(L.active)
        .map(e => ({ ...e, l: listOf(e) })),
      rows = es.filter(e =>
        hit(
          S.f.cq,
          boatName(e.boatId),
          get('boats', e.boatId)?.sail,
          skipperOf(e).name,
          ...(e.l?.people || []).map(p => p.name),
        ),
      );
    return desk(
      'Crew lists',
      html`<p>Lists for ${raceName(r)} are due by ${L.fDT(due(r))}. Owners can still change them until the start, and changes after the deadline are marked.</p>
        <div class="bar">
          ${filter(
            'crace',
            'Race',
            races.map(x => [x.id, `${x.code} ${L.fDay(x.date)}`]),
          )}${search('cq', 'Search boat, owner or crew')}
        </div>
    ${table(
      'crew',
      [
        [
          'b',
          'Boat',
          e =>
            btn(
              'open',
              html`<b>${boatName(e.boatId)}</b> ${get('boats', e.boatId)?.sail}`,
              { d: 'crewoffice', id: e.id },
              'text',
            ),
        ],
        ['s', 'Owner', e => skipperOf(e).name],
        [
          'st',
          'Crew list',
          e => html`${chip(...PLUG.officeNeed(e, r))}${e.l?.two && html` ${chip('', 'Double-handed')}`}`,
        ],
        [
          'w',
          'Aboard',
          e =>
            e.l
              ? people(e.l.people)
              : e.portal
                ? ''
                : 'Entered by the race office. Collect the crew details from the owner.',
        ],
        [
          'at',
          'Last change',
          e => (e.l ? html`${L.fDT(e.l.at)} ${wasLate(e.l, r) && chip('warn', 'After the deadline')}` : ''),
          e => e.l?.at || 0,
        ],
      ],
      rows,
      es.length ? 'No boat matches.' : 'No boats have entered this race yet.',
    )}`,
      es.some(e => e.l) && link('admin-crewsheet-' + r.id, 'Emergency sheets', 'cta'),
    );
  };
  // Dialog "crewoffice": returns its title, body and what Save does.
  DLG.crewoffice = a => {
    const e = Admin.full(get('entries', a.id)),
      r = get('races', e.raceId),
      l = listOf(e);
    if (!e.portal)
      return {
        title: `${boatName(e.boatId)}, ${raceName(r)}`,
        body: html`<p>The race office entered this boat, so no owner account is linked to it and it has no crew list here. Collect the crew details from the owner.</p>`,
      };
    return {
      title: `${boatName(e.boatId)}, ${raceName(r)}`,
      extra: l && btn('crewsheet', 'Emergency sheet', { id: e.id }),
      cta: 'Save crew list',
      body: html`<p>${chip(...PLUG.officeNeed(e, r))} ${l ? 'Last change ' + L.fDT(l.at) : 'The owner has not confirmed a list.'}</p>${
        l &&
        html`<ul class="log">
            ${l.people.map(p => html`<li><b>${p.p?.name || p.name}</b>${p.uid === (l.pic || e.portal.uid) && html` ${chip('', 'Person In Charge')}`} ${p.ready ? '' : chip('warn', 'Details missing')} ${p.p?.mobile}</li>`)}
          </ul>`
      }<h3>Change the list for the owner</h3>
        <p>Only people in this boat's crew can be chosen.</p>
        <div id="d-who">
          <p class="sub">Loading the crew.</p>
        </div>
        ${
          l &&
          html`<details>
            <summary>History</summary>
            <ul class="log">
              ${[...l.log].reverse().map(x => html`<li>${L.fDT(x.at)}, ${x.who}: ${x.msg}</li>`)}
            </ul>
          </details>`
        }`,
      after: async () => {
        try {
          const c = await Host.api(
              'crewof&' + new URLSearchParams({ owner: e.portal.uid, bid: e.portal.eid.slice(e.raceId.length + 2) }),
            ),
            on = (l?.people || []).map(p => p.uid),
            w = $('#d-who');
          if (w)
            w.innerHTML = esc(
              pick(
                c.map(p => ({ id: p.id, name: p.name, ready: L.crewReady(person(p.uid)) })),
                c.filter(p => on.includes(p.uid)).map(p => p.id),
                [],
                c.find(p => p.uid === (l?.pic || e.portal.uid))?.id,
                !!l?.two,
              ),
            );
        } catch (x) {
          say(x);
        }
      },
      save: async (v, fd) => {
        try {
          await act(
            {
              do: 'list',
              owner: e.portal.uid,
              eid: e.portal.eid,
              people: fd.getAll('who'),
              pic: fd.get('pic') || '',
              two: !!fd.get('two'),
            },
            'Crew list saved',
          );
        } catch (x) {
          return x.text || why(x);
        }
      },
    };
  };

  // Page #admin-crewsheet.
  VIEW['admin-crewsheet'] = () => {
    if (!S.admin) return VIEW['admin-crew']();
    const one = get('entries', S.arg),
      r = get('races', one ? one.raceId : S.arg);
    if (!r) return desk('Emergency sheets', html`<p class="none">That race is not on file.</p>`);
    const es = Admin.entries(e => e.raceId === r.id && (!one || e.id === one.id))
      .filter(L.active)
      .sort((x, y) => boatName(x.boatId).localeCompare(boatName(y.boatId)));
    const missing = html`<i>missing</i>`,
      born = d =>
        new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    return html`<section class="wrap sec sheets">
        <div class="top noprint">
          <h1>Emergency sheets</h1>
          <div class="tools">
            ${link('admin-crew', 'Back to crew lists')}${btn('print', 'Print', {}, 'primary')}
          </div>
        </div>
        <p class="noprint">Personal contact details. Print only what you need and destroy it after the race.</p>
    ${es.map(e => {
      const b = get('boats', e.boatId) || {},
        l = listOf(e),
        sk = skipperOf(e),
        st = PLUG.officeNeed(e, r) || ['', 'Not collected here'];
      return html`<article class="sheet">
            <h2>${b.name} <span>${b.sail}</span></h2>
            <p>${raceName(r)}, ${L.fFull(r.date)}. Owner ${sk.name}${sk.mobile ? `, ${sk.mobile}` : ''}.</p>
            <p>${[b.design, b.colour && 'hull ' + b.colour, b.callsign && 'call sign ' + b.callsign, b.mmsi && 'MMSI ' + b.mmsi].filter(Boolean).join(', ')}</p>
      <p><b>Crew list: ${st[1]}</b>${l?.two ? ', sailing double-handed' : ''}${l ? `, last changed ${L.fDT(l.at)}` : ''}</p>${
        l &&
        html`<div class="scroll" id="sh-${e.id}">
              <table class="stack">
                <thead>
                  <tr>
                    ${['Name', 'Mobile', 'Date of birth, if under 25', 'Shore contact', 'Shore contact phone'].map(h => html`<th scope="col">${h}</th>`)}
                  </tr>
                </thead>
                <tbody>
                  ${l.people.map(
                    ({ name, p, uid }) => html`<tr>
                <td data-l="Name"><b>${p?.name || name}</b>${uid === (l.pic || e.portal?.uid) && html`<br>Person In Charge`}
                </td>
                <td data-l="Mobile">${p?.mobile || missing}
                </td>
                <td data-l="Date of birth, if under 25">${p?.age === 'under' ? (p.dob ? born(p.dob) : missing) : p?.age ? '' : missing}
                </td>
                <td data-l="Shore contact">${p?.shoreName || missing}${p?.shoreRel ? `, ${p.shoreRel.toLowerCase()}` : ''}
                </td>
                <td data-l="Shore contact phone">${p?.shorePhone || missing}${p?.shoreEmail ? html`<br>${p.shoreEmail}` : ''}
                </td>
              </tr>`,
                  )}
                </tbody>
              </table>
            </div>`
      }
          </article>`;
    })}${!es.length && html`<p class="none">No boats have entered this race yet.</p>`}<p class="sub">Printed from the ISORA Race Desk, ${L.fDT(now())}.</p>
      </section>`;
  };
  // Button action "print" (data-act="print").
  ACT.print = () => print();
  // Button action "crewsheet" (data-act="crewsheet").
  ACT.crewsheet = d => {
    $('#dlg').close();
    location.hash = '#admin-crewsheet-' + d.id;
  };
}
