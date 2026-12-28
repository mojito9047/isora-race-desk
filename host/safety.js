/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* Distress beacons: the boat's EPIRB, each person's PLB and AIS man overboard device, and the race office's safety list. */
{
  const hex = v =>
      String(v || '')
        .toUpperCase()
        .replace(/[\s-]+/g, ''),
    okHex = v => /^(?:[0-9A-F]{15}|[0-9A-F]{23})$/.test(v),
    mob = v => String(v || '').replace(/\s+/g, '');
  const HEX =
    'the hex ID printed on the beacon: 15 characters (23 on the newest beacons), using only 0 to 9 and A to F';
  const fixBoat = v => {
    v.epirb = hex(v.epirb);
    if (v.epirb && !okHex(v.epirb)) return `EPIRB: give ${HEX}.`;
  };
  const fixPerson = v => {
    v.plb = hex(v.plb);
    v.aisMob = mob(v.aisMob);
    if (v.plb && !okHex(v.plb)) return `PLB: give ${HEX}.`;
    if (v.aisMob && !/^972\d{6}$/.test(v.aisMob))
      return 'AIS MOB device: give its nine-digit number, which starts 972.';
  };
  const wrap = (name, fix, more) => {
    const was = DLG[name];
    DLG[name] = a => {
      const d = was(a),
        save = d.save;
      return { ...d, body: more ? html`${d.body}${more(a)}` : d.body, save: async v => fix(v) || save(v) };
    };
  };
  // Hook "boatSafety": the pages call it if it is there.
  PLUG.boatSafety = b => field('epirb', 'EPIRB hex ID', b.epirb, { hint: 'On the beacon label, 15 characters' });
  wrap('myboat', fixBoat);
  wrap('boat', fixBoat);
  wrap('profile', fixPerson, () => {
    const p = S.mine.profile || {};
    return html`<h3>Your own safety devices</h3>
      <p>If you carry them. The boat’s owner and the race office see these, so that a signal can be matched to you. They are never on the public pages. Giving a number here does not register the beacon: register it with your national authority too.</p>
      <div class="grid">
        ${field('plb', 'PLB hex ID', p.plb, { hint: 'On the beacon label, 15 characters' })}${field('aisMob', 'AIS MOB device number', p.aisMob, { hint: 'Nine digits, starting 972', mode: 'numeric' })}
      </div>`;
  });
  // Hook "crewDevices": the pages call it if it is there.
  PLUG.crewDevices = p =>
    (p.plb || p.mob) &&
    html`<br><small>${[p.plb && 'PLB ' + p.plb, p.mob && 'AIS MOB ' + p.mob].filter(Boolean).join(', ')}</small>`;

  /* The race office's list for one race. */
  let data = null,
    asked = '';
  const formerTools = PLUG.raceTools;
  // Hook "raceTools": the pages call it if it is there.
  PLUG.raceTools = rid => html`${formerTools?.(rid)}${link('admin-safety-' + rid, 'Safety list', 'cta ghost')}`;
  const LIST = { confirmed: 'Crew list confirmed', draft: 'Crew list not confirmed', none: 'No crew list' };
  const sheet = d =>
    html`<table class="safety">
        <thead>
          <tr>
            <th>Boat</th>
            <th>Call sign</th>
            <th>MMSI</th>
            <th>EPIRB</th>
            <th>Aboard</th>
            <th>Mobile</th>
            <th>PLB</th>
            <th>AIS MOB</th>
            <th>Shore contact</th>
          </tr>
        </thead>
        <tbody>
          ${d.boats.map(b => {
            const n = Math.max(1, b.people.length),
              who = i => {
                const p = b.people[i];
                return p
                  ? html`<td>${p.name}${p.pic && html`<br><b>Person In Charge</b>`}</td>
                  <td>${p.mobile}</td>
                  <td>${p.plb}</td>
                  <td>${p.mob}</td>
                  <td>${p.shore}</td>`
                  : html`<td colspan="5">${LIST[b.list]}${b.skipper && `. Owner: ${b.skipper}`}</td>`;
              };
            return html`<tr class="first">
              <td rowspan="${n}"><b>${b.boat}</b> ${b.sail}${b.starting === 'no' && html`<br><b>NOT STARTING</b>`}${b.two && html`<br>Double-handed`}<br>${[b.design, b.colour].filter(Boolean).join(', ')}${b.people.length > 0 && b.list !== 'confirmed' && html`<br><i>${LIST[b.list]}</i>`}
              </td>
              <td rowspan="${n}">${b.callsign}
              </td>
              <td rowspan="${n}">${b.mmsi}
              </td>
              <td rowspan="${n}">${b.epirb}
              </td>
              ${who(0)}
            </tr>
            ${b.people.slice(1).map((p, i) => html`<tr>${who(i + 1)}</tr>`)}`;
          })}
        </tbody>
      </table>`;
  const title = d => `${d.race.code} ${d.race.name}, ${L.fFull(d.race.date)}`;
  // Page #admin-safety.
  VIEW['admin-safety'] = () => {
    const rid = S.arg;
    if (S.admin && asked !== rid) {
      asked = rid;
      data = null;
      Host.api('safety&race=' + encodeURIComponent(rid)).then(
        r => {
          if (asked === rid) {
            data = r;
            render();
          }
        },
        e => {
          toast(e.text || why(e), true);
        },
      );
    }
    return desk(
      'Safety list',
      !data
        ? html`<p class="none">Loading the list.</p>`
        : html`<p>${link('admin-day', 'Race day')}</p>
          <h2>${title(data)}</h2>
          <p>${data.boats.length} ${data.boats.length === 1 ? 'boat' : 'boats'}, ${data.boats.reduce((n, b) => n + b.people.length, 0)} people on crew lists. As at ${L.fDT(data.at)}. It holds personal details: keep it to the people who need it.</p>${data.boats.length ? html`<div class="scroll">${sheet(data)}</div>` : html`<p class="none">No boats are entered in this race.</p>`}`,
      html`${btn('safetyprint', 'Print')}${btn('safetyagain', 'Refresh')}`,
    );
  };
  // Button action "safetyagain" (data-act="safetyagain").
  ACT.safetyagain = () => {
    asked = '';
    render();
  };
  // Button action "safetyprint" (data-act="safetyprint").
  ACT.safetyprint = () => {
    if (!data) return;
    const w = window.open('', '_blank');
    if (!w) return toast('Allow pop-up windows to print the list.', true);
    w.document.write(
      `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc('Safety list, ' + title(data))}</title><style>body{font:11px/1.35 system-ui,sans-serif;margin:12mm}h1{font-size:16px;margin:0 0 4px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #999;padding:3px 5px;text-align:left;vertical-align:top}th{background:#eee}tr.first td{border-top:2px solid #000}@page{size:A4 landscape;margin:8mm}</style></head><body><h1>${esc('ISORA safety list: ' + title(data))}</h1>
            <p>${esc('As at ' + L.fDT(data.at) + '. Personal details: for the race office and the rescue services only.')}</p>${esc(sheet(data))}</body></html>`,
    );
    w.document.close();
    w.focus();
    w.print();
  };
}
