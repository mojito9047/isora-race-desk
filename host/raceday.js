/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* Race day, on ISORA's own hosting: intent to start, retirement, finish time and the declaration after the race. */
{
  let days = {},
    charge = [];
  S.all.raceday = new Map();
  Host.part('day', d => {
    days = d.days;
    charge = d.charge || [];
    changed();
  });
  const send = async (body, said) => {
    try {
      await Host.api('day', body);
    } catch (e) {
      return e.text || why(e);
    }
    toast(said);
  };
  const start = Host.start,
    need = PLUG.need,
    act = PLUG.act,
    officeNeed = PLUG.officeNeed,
    todo = PLUG.todo;
  Host.start = async sign => {
    await start(sign);
    if (Host.me().role === 'admin')
      claude.use('db').then(db =>
        db.collection('raceday').onSnapshot(q => {
          S.all.raceday = new Map(q.docs.map(d => [d.id, { ...d.data(), id: d.id }]));
          changed();
        }),
      );
  };

  const seasonOf = r => pubSeasons().find(s => s.id === r.seasonId) || get('seasons', r.seasonId),
    due = r => L.dueBy(seasonOf(r), r);
  const begun = r => L.start(r) <= now(),
    hm = t => t.slice(11),
    when = (t, r) => hm(t) + (t.slice(0, 10) === r.date ? '' : ' ' + L.fDay(t.slice(0, 10)));
  const STAY = 'This does not replace calling the race office or the Coastguard as the sailing instructions ask.';
  const intent = (d, r) =>
    d?.old
      ? ['', 'Not recorded']
      : d?.finish || d?.retired
        ? ['ok', 'Started']
        : d?.start
          ? d.start.v === 'yes'
            ? ['ok', 'Starting']
            : ['', 'Not starting']
          : L.crewShut(r) <= now()
            ? ['warn', 'Not said']
            : L.toMs(due(r)) <= now()
              ? ['bad', 'Overdue']
              : ['warn', 'Not said'];
  const after = (d, r) =>
    d?.old
      ? ['', 'See results']
      : d?.finish
        ? [
            'ok',
            'Finished ' +
              when(d.finish.time, r) +
              (d.finish.penalties && d.finish.penalties !== 'none' ? ', penalty taken' : '') +
              (d.finish.authority ? ', authority instructions' : ''),
          ]
        : d?.retired
          ? ['', 'Retired ' + when(d.retired.time, r)]
          : d?.start?.v === 'no'
            ? ['', 'Did not start']
            : ['warn', 'Not declared'];

  /* ---------- the owner ---------- */
  PLUG.need = (e, r) => {
    const d = days[e.id];
    return [
      ['Going to start', intent(d, r), due(r)],
      ...(d?.start?.v === 'no' ? [] : need(e, r)),
      ['Finish declaration', begun(r) ? after(d, r) : ['', 'Due after the race']],
    ];
  };
  // Hook "act": the pages call it if it is there.
  PLUG.act = e =>
    html`${btn('open', days[e.id]?.start ? 'Change start' : 'Going to start?', { d: 'daystart', eid: e.id })}${act(e)}`;
  // Hook "head": the pages call it if it is there.
  PLUG.head = (e, past) => {
    const d = days[e.id];
    return !past
      ? d?.start?.v === 'no' && chip('', 'Not starting')
      : d?.finish || d?.retired || d?.start?.v === 'no'
        ? e.decl && chip(...after(d, e.race))
        : chip('warn', 'Finish not declared');
  };
  // Hook "after": the pages call it if it is there.
  PLUG.after = e => {
    const d = days[e.id];
    if (d?.start?.v === 'no') return '';
    return html`${btn('open', d?.finish ? 'Change finish' : 'Declare finish', { d: 'dayfinish', eid: e.id }, d?.finish || d?.retired ? '' : 'primary')}${!d?.finish && btn('open', d?.retired ? 'Change retirement' : 'We have retired', { d: 'dayretire', eid: e.id })}`;
  };
  const raceOf = e => site().races.find(x => x.id === e.raceId);
  // The race an owner is in now, or the next one, with the next thing to do: first on the screen when the race desk opens.
  const current = () => {
    if (!S.me || !S.mine?.entries) return [];
    const t = now(),
      es = Object.entries(S.mine.entries)
        .map(([id, e]) => ({ ...e, id, race: raceOf(e) }))
        .filter(
          e =>
            e.race &&
            !e.withdrawn &&
            e.race.status !== 'cancelled' &&
            S.feedback.entries?.[e.id]?.status !== 'rejected',
        );
    const open = es
      .filter(e => {
        const d = days[e.id];
        return (
          begun(e.race) &&
          t < L.start(e.race) + 14 * 864e5 &&
          !d?.old &&
          d?.start?.v !== 'no' &&
          !d?.finish &&
          !d?.retired
        );
      })
      .sort((x, y) => L.start(y.race) - L.start(x.race));
    const ahead = es
      .filter(e => !begun(e.race) && days[e.id]?.start?.v !== 'no')
      .sort((x, y) => L.start(x.race) - L.start(y.race));
    return [
      ...open,
      ...ahead.filter(e => (!open.length && e.race.id === ahead[0].race.id) || L.start(e.race) - t < 2 * 864e5),
    ].slice(0, 4);
  };
  const nowCard = () => {
    const es = current(),
      cs = chargeCards();
    if (!es.length && !cs.length) return '';
    return html`<section class="mynow" aria-label="Your race">
        <div class="wrap">
          ${cs}${es.map(
            e => html`<div class="full"><small>${begun(e.race) ? 'Your race now' : 'Your next race'}</small>${other(e.id) && html`<p class="sub">Person In Charge: <b>${other(e.id)}</b>, who can also sign and declare for this race.</p>`}${entryCard(e)}
        </div>`,
          )}
        </div>
      </section>`;
  };
  // Hook "nowIds": the pages call it if it is there.
  PLUG.nowIds = () => {
    try {
      return S.route === 'enter' ? current().map(e => e.id) : [];
    } catch {
      return [];
    }
  };
  // Someone the owner named as Person In Charge acts for that boat in that race from their own account.
  const chargeCards = () =>
    charge
      .map(c => ({ ...c, race: raceOf(c) }))
      .filter(
        c =>
          c.race &&
          c.race.status !== 'cancelled' &&
          (begun(c.race)
            ? now() < L.start(c.race) + 14 * 864e5 && !c.day?.finish && !c.day?.retired && c.day?.start?.v !== 'no'
            : true),
      )
      .sort((x, y) => L.start(x.race) - L.start(y.race))
      .slice(0, 4)
      .map(c => {
        const r = c.race,
          past = begun(r),
          d = c.day,
          sign = !c.signed && L.declOpen(r, now()),
          to = { eid: c.eid, owner: c.owner };
        return html`<article>
            <div><small>You are Person In Charge</small><h2>${link('race-' + r.id, raceName(r))}</h2>
              <p>${c.boat} ${c.sail}, for ${c.ownerName}. ${past ? 'Started ' + L.fDT(r.date + 'T' + (r.time || '00:00')) : L.fFull(r.date)}</p>${past ? chip('warn', 'Finish not declared') : html`${chip(...(c.signed ? ['ok', 'Declaration signed'] : ['warn', 'Declaration not signed']))} ${chip(...intent(d, r))}`}
            </div>
    <div class="act">
              ${past ? html`${btn('open', 'Declare finish', { d: 'dayfinish', ...to }, 'primary')}${btn('open', 'We have retired', { d: 'dayretire', ...to })}` : html`${sign && btn('open', 'Sign declaration', { d: 'picsign', ...to }, 'primary')}${btn('open', d?.start ? 'Change start' : 'Going to start?', { d: 'daystart', ...to }, !sign && !d?.start ? 'primary' : '')}`}
            </div>
          </article>`;
      });
  // Dialog "picsign": returns its title, body and what Save does.
  DLG.picsign = a => {
    const c = charge.find(x => x.owner === a.owner && x.eid === a.eid),
      r = raceOf(c),
      s = pubSeasons().find(x => x.id === r.seasonId);
    return {
      title: 'Declaration',
      cta: 'Sign',
      body: html`<p><b>${c.boat}</b>, ${raceName(r)}, ${L.fFull(r.date)}. You are signing as the Person In Charge, named by ${c.ownerName}.</p>
        <div class="terms" tabindex="0">
          ${(s?.declaration || '').split(/\n+/).map(x => html`<p>${x}</p>`)}
        </div>
        ${check('agree', 'I have read, understood and agree to be bound by this declaration.')}${check('privacy', 'I consent to ISORA holding these details for race administration and safety, and publishing entry lists and results.')}${field('signed', 'Type your full name to sign', '', { req: 1 })}`,
      save: v =>
        !v.agree || !v.privacy
          ? 'Tick both statements to sign.'
          : !s?.declaration
            ? 'The race office has not published the declaration yet.'
            : send(
                {
                  eid: a.eid,
                  owner: a.owner,
                  do: 'sign',
                  agree: true,
                  privacy: true,
                  name: v.signed,
                  ver: s.declVer || 1,
                },
                'Declaration signed',
              ),
    };
  };
  for (const v of ['schedule', 'enter']) {
    const view = VIEW[v];
    VIEW[v] = () => {
      const page = view();
      let card = '';
      try {
        card = nowCard();
      } catch (err) {
        console.error(err);
      }
      return card ? html`${card}${page}` : page;
    };
  }
  // the Person In Charge named on the crew list, when the crew page part has loaded it; otherwise the owner signs as themselves
  const other = eid => {
    try {
      return PLUG.picOther?.(eid) || '';
    } catch {
      return '';
    }
  };
  const picName = eid => {
    try {
      return PLUG.picName?.(eid) || S.mine.profile?.name || '';
    } catch {
      return '';
    }
  };
  const line = (b, r) => html`<p><b>${b}</b>, ${raceName(r)}, ${L.fFull(r.date)}.</p>`;
  const nowLocal = () => L.toLocal(now()) + ':' + String(new Date(now()).getUTCSeconds()).padStart(2, '0');
  const asked = a => {
    if (a.entry) {
      const e = get('entries', a.entry);
      return { r: get('races', e.raceId), b: boatName(e.boatId), d: dayOf(e), to: { entry: a.entry }, name: '' };
    }
    if (a.owner) {
      const c = charge.find(x => x.owner === a.owner && x.eid === a.eid);
      return {
        r: raceOf(c),
        b: c.boat,
        d: c.day,
        to: { eid: a.eid, owner: a.owner },
        name: S.mine.profile?.name || '',
      };
    }
    const e = S.mine.entries[a.eid];
    return { r: raceOf(e), b: S.mine.boats[e.bid].name, d: days[a.eid], to: { eid: a.eid }, name: picName(a.eid) };
  };
  const startForm = d =>
    html`<fieldset class="pick">
        ${[
          ['yes', 'Yes, we intend to start'],
          ['no', 'No, we will not start'],
        ].map(
          ([v, l]) =>
            html`<label class="check"><input type="radio" id="d-v-${v}" name="v" value="${v}" required ${d?.start?.v === v && raw('checked')}><span>${l}</span></label>`,
        )}
      </fieldset>`;
  // Dialog "daystart": returns its title, body and what Save does.
  DLG.daystart = a => {
    const { r, b, d, to } = asked(a),
      u = due(r);
    return {
      title: 'Going to start?',
      body: html`${line(b, r)}<p>${u ? `ISORA needs to know by ${L.fDT(u)}. ` : ''}You can change this until the start.</p>${startForm(d)}`,
      save: v => send({ ...to, do: 'start', v: v.v }, 'Recorded'),
    };
  };
  const yesNo = (k, legend, on, no, yes) =>
    html`<fieldset class="pick">
        <legend>${legend}</legend>${[
          ['no', no],
          ['yes', yes],
        ].map(
          ([v, l]) =>
            html`<label class="check"><input type="radio" id="d-${k}-${v}" name="${k}" value="${k === 'pen' && v === 'no' ? 'none' : v}" data-act-change="dayshow" data-k="${k}" ${on === v && raw('checked')}><span>${l}</span></label>`,
        )}
      </fieldset>`;
  const finishForm = f => {
    const a = f?.authority;
    return html`<p>Every boat sends this after each race, as well as the declaration signed before it.</p>
    ${yesNo('pen', 'Penalties taken while racing', f ? (f.penalties && f.penalties !== 'none' ? 'yes' : 'no') : '', 'None', 'We took one or more penalties')}
      <div id="d-pen-more" hidden>
        ${field('penalties', 'Each penalty: what it was for, what you did, where and when', f?.penalties !== 'none' ? f?.penalties : '', { area: 3, wide: 1 })}
      </div>
    ${yesNo('told', 'Instructions from the Coastguard, a harbour authority or similar', f ? (a ? 'yes' : 'no') : '', 'We were given none', 'We were given instructions')}
      <div id="d-told-more" hidden>
        ${field('who', 'Who gave them: the vessel or authority', a?.who, { wide: 1 })}${field('what', 'What you were told to do', a?.what, { area: 2, wide: 1 })}
        <div class="grid">
          ${field('engineOn', 'Engine started: position and time', a?.engineOn, { hint: 'Leave empty if the engine was not used' })}${field('engineOff', 'Engine stopped: position and time', a?.engineOff)}
        </div>
        ${field('conditions', 'Weather, tide and visibility at the time', a?.conditions, { area: 2, wide: 1 })}${field('other', 'Anything else that bears on it', a?.other, { area: 2, wide: 1 })}
      </div>`;
  };
  // Button action "dayshow" (data-act="dayshow").
  ACT.dayshow = d => {
    const on = $(`#d-${d.k}-yes`)?.checked,
      more = $(`#d-${d.k}-more`);
    if (more) more.hidden = !on;
  };
  const declared = f =>
    f &&
    html`<h3>Finish declaration</h3>
      <dl class="said">
        <div>
          <dt>Finish time</dt>
          <dd>${f.time.replace('T', ' ')}</dd>
        </div>
        <div>
          <dt>Declared by</dt>
          <dd>${f.name}</dd>
        </div>
        <div>
          <dt>Penalties taken</dt>
          <dd>${f.penalties ? (f.penalties === 'none' ? 'None' : f.penalties) : 'Not asked (declared before this was added)'}</dd>
        </div>
        ${
          f.authority
            ? html`<div>
              <dt>Instructions from</dt>
              <dd>${f.authority.who}</dd>
            </div>
            <div>
              <dt>Told to</dt>
              <dd>${f.authority.what}</dd>
            </div>
            ${[
              ['engineOn', 'Engine started'],
              ['engineOff', 'Engine stopped'],
              ['conditions', 'Weather, tide, visibility'],
              ['other', 'Other'],
            ].map(([k, l]) => f.authority[k] && html`<div><dt>${l}</dt><dd>${f.authority[k]}</dd></div>`)}`
            : f.penalties && html`<div><dt>Instructions from an authority</dt><dd>None</dd></div>`
        }${f.note && html`<div><dt>Note</dt><dd>${f.note}</dd></div>`}
      </dl>`;
  // Dialog "dayfinish": returns its title, body and what Save does.
  DLG.dayfinish = a => {
    const { r, b, d, to } = asked(a);
    return {
      title: 'Declare finish',
      cta: 'Send declaration',
      body: html`${line(b, r)}
        <div class="grid">
          ${field('time', 'Finish time, Irish and UK time', d?.finish?.time || nowLocal(), { type: 'datetime-local', step: 1, req: 1, hint: 'Hours, minutes and seconds' })}
        </div>
        ${finishForm(d?.finish)}${field('note', 'Anything else the race office should know', d?.finish?.note, { area: 2, wide: 1 })}${check('correct', 'We completed the race in line with the rules that apply and the sailing instructions.')}${field('name', 'Full name of the Person In Charge', d?.finish?.name || asked(a).name, { req: 1 })}`,
      after: () => {
        for (const k of ['pen', 'told']) ACT.dayshow({ k });
      },
      save: v =>
        !v.pen
          ? 'Say whether you took any penalties.'
          : v.pen === 'yes' && !v.penalties.trim()
            ? 'Say what penalties you took.'
            : !v.told
              ? 'Say whether you were given instructions by the Coastguard, a harbour authority or similar.'
              : v.told === 'yes' && !(v.who.trim() && v.what.trim())
                ? 'Say who gave the instructions and what they were.'
                : !v.correct
                  ? 'Tick the declaration to send it.'
                  : send(
                      {
                        ...to,
                        do: 'finish',
                        time: v.time,
                        correct: true,
                        name: v.name,
                        note: v.note,
                        pen: v.pen,
                        penalties: v.penalties,
                        told: v.told,
                        authority:
                          v.told === 'yes'
                            ? {
                                who: v.who,
                                what: v.what,
                                engineOn: v.engineOn,
                                engineOff: v.engineOff,
                                conditions: v.conditions,
                                other: v.other,
                              }
                            : null,
                      },
                      'Finish declared',
                    ),
    };
  };
  // Dialog "dayretire": returns its title, body and what Save does.
  DLG.dayretire = a => {
    const { r, b, d, to } = asked(a);
    return {
      title: 'Retirement',
      cta: 'Send',
      body: html`${line(b, r)}<p class="note">${STAY}</p>
        <div class="grid">
          ${field('time', 'Time you retired, Irish and UK time', (d?.retired?.time || nowLocal()).slice(0, 16), { type: 'datetime-local', req: 1 })}
        </div>
        ${field('note', 'Reason, and where you are heading', d?.retired?.note, { area: 2, wide: 1 })}`,
      save: v => send({ ...to, do: 'retire', time: v.time, note: v.note }, 'Retirement sent'),
    };
  };

  /* ---------- the race office ---------- */
  const dayOf = e =>
    S.all.raceday.get(e.portal ? e.portal.uid + '~' + e.portal.eid : 'office~' + e.id) ||
    (e.src === 'results' ? { old: true } : undefined);
  // Hook "officeNeed": the pages call it if it is there.
  PLUG.officeNeed = (e, r) => (dayOf(e)?.start?.v === 'no' ? null : officeNeed(e, r));
  // Hook "officeDay": the pages call it if it is there.
  PLUG.officeDay = (e, r) => {
    const d = dayOf(e),
      a = after(d, r);
    return begun(r) ? a : intent(d, r);
  };
  // Hook "todo": the pages call it if it is there.
  PLUG.todo = s => [
    ...todo(s),
    ...aRaces(s.id)
      .filter(r => r.status !== 'cancelled' && now() > L.start(r) - 1728e5 && now() < L.start(r) + 14 * 864e5)
      .flatMap(r => {
        const es = Admin.entries(e => e.raceId === r.id).filter(L.active),
          gone = es.filter(e => dayOf(e)?.retired).length,
          open = begun(r)
            ? es.filter(e => after(dayOf(e), r)[0] === 'warn').length
            : L.toMs(due(r)) <= now()
              ? es.filter(e => !dayOf(e)?.start).length
              : 0;
        return [
          gone && [`${r.code}: ${gone} ${gone === 1 ? 'boat has' : 'boats have'} retired`, 'admin-day'],
          open && [
            `${r.code}: ${open} ${open === 1 ? 'boat has' : 'boats have'} not ${begun(r) ? 'declared a finish or retirement' : 'said if they will start'}`,
            'admin-day',
          ],
        ];
      }),
  ];
  entryCols.splice(-2, 0, [
    'day',
    'Race day',
    e => {
      const r = get('races', e.raceId);
      return r && chip(...PLUG.officeDay(e, r));
    },
  ]);
  DESK.splice(5, 0, ['day', 'Race day']);
  const dayRows = r =>
    Admin.entries(e => e.raceId === r.id)
      .filter(L.active)
      .map(e => ({ ...e, d: dayOf(e) }));
  const fleetLink = r =>
    html`<a class="cta ghost" href="${Host.url('fleetsheet')}&race=${encodeURIComponent(r.id)}" download>YB fleet sheet</a>`;
  // Hook "raceTools": the pages call it if it is there.
  PLUG.raceTools = rid => {
    const r = get('races', rid);
    return r && fleetLink(r);
  };
  // Page #admin-day.
  VIEW['admin-day'] = () => {
    const s = season();
    if (!s) return desk('Race day', noSeason());
    const races = aRaces(s.id),
      r =
        races.find(x => x.id === S.f.drace) ||
        races.find(x => x.status !== 'cancelled' && L.start(x) + 1728e5 > now()) ||
        races.at(-1);
    if (!r) return desk('Race day', html`<p class="none">${s.name} has no races yet.</p>`);
    S.f.drace = r.id;
    const es = dayRows(r),
      rows = es.filter(e => hit(S.f.dq, boatName(e.boatId), get('boats', e.boatId)?.sail, skipperOf(e).name)),
      n = f => es.filter(f).length;
    return desk(
      'Race day',
      html`<p>What owners have said about ${raceName(r)}. ${due(r) ? `They say whether they will start by ${L.fDT(due(r))}. ` : ''}A missing declaration is only marked here: you decide what it means for the result.</p>
        <div class="bar">
          ${filter(
            'drace',
            'Race',
            races.map(x => [x.id, `${x.code} ${L.fDay(x.date)}`]),
          )}${search('dq', 'Search boat or owner')}
        </div>
    <div class="figs">
          ${[[n(e => e.d?.start?.v === 'yes'), 'starting'], [n(e => e.d?.start?.v === 'no'), 'not starting'], [n(e => e.d?.finish), 'finished'], [n(e => e.d?.retired), 'retired'], ...(begun(r) ? [[n(e => after(e.d, r)[0] === 'warn'), 'not accounted for']] : [])].map(([x, l]) => html`<div><b>${x}</b>${l}</div>`)}
        </div>
    ${table(
      'day',
      [
        [
          'b',
          'Boat',
          e =>
            btn(
              'open',
              html`<b>${boatName(e.boatId)}</b> ${get('boats', e.boatId)?.sail}`,
              { d: 'dayoffice', id: e.id },
              'text',
            ),
        ],
        ['s', 'Owner', e => html`${skipperOf(e).name} <span class="sub">${skipperOf(e).mobile}</span>`],
        [
          'p',
          'Person In Charge',
          e => {
            const n = PLUG.officePic?.(e);
            return n && n !== skipperOf(e).name ? n : '';
          },
        ],
        ['i', 'Going to start', e => chip(...intent(e.d, r))],
        ['f', 'Finish declaration', e => (begun(r) || e.d?.finish ? chip(...after(e.d, r)) : '')],
        ['n', 'Note', e => e.d?.retired?.note || e.d?.finish?.note],
        ['d', 'Declared by', e => e.d?.finish?.name],
      ],
      rows,
      es.length ? 'No boat matches.' : 'No boats have entered this race yet.',
    )}`,
      html`${fleetLink(r)}${es.some(e => e.d?.finish || e.d?.retired) && btn('daycsv', 'Export finish times')}`,
    );
  };
  // Button action "daycsv" (data-act="daycsv").
  ACT.daycsv = () => {
    const r = get('races', S.f.drace);
    return save(
      `isora-${L.slug(r.code)}-finishes.csv`,
      L.csv([
        [
          'SailNo',
          'Boat',
          'Class',
          'Finish date',
          'Finish time',
          'Code',
          'Declared by',
          'Note',
          'Penalties taken',
          'Authority instructions',
          'Double-handed',
          'IRC class',
        ],
        ...dayRows(r).map(e => {
          const b = get('boats', e.boatId) || {},
            f = e.d?.finish,
            q = e.d?.retired;
          return [
            b.sail,
            b.name,
            e.cls,
            f?.time.slice(0, 10),
            f && hm(f.time),
            f ? '' : q ? 'RET' : e.d?.start?.v === 'no' ? 'DNS' : '',
            f?.name,
            f?.note || q?.note,
            f?.penalties,
            f?.authority &&
              [
                f.authority.who + ': ' + f.authority.what,
                f.authority.engineOn && 'Engine started ' + f.authority.engineOn,
                f.authority.engineOff && 'Engine stopped ' + f.authority.engineOff,
                f.authority.conditions,
                f.authority.other,
              ]
                .filter(Boolean)
                .join('. '),
            PLUG.officeTwo?.(e) ? 'Yes' : '',
            L.ircClass(get('seasons', r.seasonId), e.cls, L.num(Admin.need(e).rs.tcc)) || '',
          ];
        }),
      ]),
      'Finish times',
    );
  };
  // Dialog "dayoffice": returns its title, body and what Save does.
  DLG.dayoffice = a => {
    const e = Admin.full(get('entries', a.id)),
      r = get('races', e.raceId),
      d = dayOf(e),
      b = begun(r);
    return {
      title: `${boatName(e.boatId)}, ${raceName(r)}`,
      extra: (d?.finish || d?.retired) && btn('dayclear', 'Clear finish', { id: a.id }, 'text bad'),
      body: html`<dl class="need">
          ${[
            ['Going to start', intent(d, r)],
            ['Finish declaration', b ? after(d, r) : ['', 'Due after the race']],
          ].map(([l, s]) => html`<div><dt>${l}</dt><dd>${chip(...s)}</dd></div>`)}
        </dl>
        ${PLUG.officePic?.(e) && html`<p>Person In Charge: <b>${PLUG.officePic(e)}</b></p>`}${PLUG.officeTwo?.(e) && html`<p>${chip('', 'Double-handed')}</p>`}${declared(d?.finish)}<p>Record something the owner or the Person In Charge told you:</p>
        <div class="act">
          ${btn('open', 'Going to start', { d: 'daystart', entry: a.id })}${b && btn('open', 'Finish', { d: 'dayfinish', entry: a.id })}${b && btn('open', 'Retirement', { d: 'dayretire', entry: a.id })}
        </div>
        ${
          d?.log &&
          html`<h3>History</h3>
          <ul class="log">
            ${[...d.log].reverse().map(x => html`<li>${L.fDT(x.at)}, ${x.who}: ${x.msg}</li>`)}
          </ul>`
        }`,
    };
  };
  // Button action "dayclear" (data-act="dayclear").
  ACT.dayclear = async (d, el) => {
    if (!twice(el, 'Press again to clear')) return;
    const err = await send({ entry: d.id, do: 'clear' }, 'Cleared');
    if (err) return toast(err, true);
    openDlg('dayoffice', { id: d.id });
  };

  /* ---------- the entries feed ---------- */
  PLUG.share = () => {
    const k = get('settings', 'feedkey');
    return html`<h2>Entries for other race software</h2>
      <p>A race office, such as Pwllheli's, can read each race's boats, the IRC certificate declared and its rating. It is read-only and has no contact or crew details. ${k ? `The current key was made ${L.fDT(k.made)}.` : 'It is switched off until you make a key.'}</p>
      <p><code>${new URL(Host.feed || 'api.php?a=races', S.host).href}</code></p>
      <div class="act">
        ${btn('feedkey', k ? 'Make a new key' : 'Make a key', { on: 1 })}${k && btn('feedkey', 'Switch off', {}, 'text bad')}
      </div>`;
  };
  // Button action "feedkey" (data-act="feedkey").
  ACT.feedkey = async (d, el) => {
    if (
      get('settings', 'feedkey') &&
      !twice(el, d.on ? 'Press again: the old key stops working' : 'Press again to switch off')
    )
      return;
    const r = await Host.api('feedkey', { on: !!d.on });
    if (r.key)
      openDlg('text', {
        text: r.key,
        what: 'Key for the entries feed. It is shown only once, so give it to the other race office privately',
      });
    else toast('Switched off');
  };
}
