/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// Distress beacons, so that a signal can be matched to a boat or a person: the boat's EPIRB, and each person's PLB
// and AIS man overboard device. Also the race office's safety list for a race.
//
// A boat keeps `epirb`. A person keeps `plb` and `aisMob` with their own details. The same checks are made by the
// server in host/inc/safety.php. None of these numbers are ever public.
{
  // A beacon's hex ID without spaces and dashes; whether it is a good one; and a device number without spaces.
  const hex = value =>
      String(value || '')
        .toUpperCase()
        .replace(/[\s-]+/g, ''),
    okHex = value => /^(?:[0-9A-F]{15}|[0-9A-F]{23})$/.test(value),
    mob = value => String(value || '').replace(/\s+/g, '');
  // How to give a hex ID, for the error messages.
  const HEX =
    'the hex ID printed on the beacon: 15 characters (23 on the newest beacons), using only 0 to 9 and A to F';
  // Tidies the numbers in a dialog's values, and gives what is wrong with them, if anything.
  const fixBoat = values => {
    values.epirb = hex(values.epirb);
    if (values.epirb && !okHex(values.epirb)) return `EPIRB: give ${HEX}.`;
  };
  const fixPerson = values => {
    values.plb = hex(values.plb);
    values.aisMob = mob(values.aisMob);
    if (values.plb && !okHex(values.plb)) return `PLB: give ${HEX}.`;
    if (values.aisMob && !/^972\d{6}$/.test(values.aisMob))
      return 'AIS MOB device: give its nine-digit number, which starts 972.';
  };
  // Adds to a dialog that another file made. fix runs before it is saved, and stops that by returning an error.
  // more, if given, adds to the end of the form.
  const wrap = (name, fix, more) => {
    const was = DLG[name];
    DLG[name] = args => {
      const dialog = was(args),
        save = dialog.save;
      return {
        ...dialog,
        body: more ? html`${dialog.body}${more(args)}` : dialog.body,
        save: async values => fix(values) || save(values),
      };
    };
  };
  // The EPIRB field in the boat dialog.
  PLUG.boatSafety = boat => field('epirb', 'EPIRB hex ID', boat.epirb, { hint: 'On the beacon label, 15 characters' });
  // The owner's boat dialog and the race office's are checked, and "Your details" gains the person's own devices.
  wrap('myboat', fixBoat);
  wrap('boat', fixBoat);
  wrap('profile', fixPerson, () => {
    const person = State.mine.profile || {};
    return html`
      <h3>Your own safety devices</h3>
      <p>
        If you carry them. The boat’s owner and the race office see these, so that a signal can be matched to you. They are never on the public pages. Giving a number here does not register the beacon: register it with your national authority too.
      </p>
      <div class="grid">
        ${field('plb', 'PLB hex ID', person.plb, { hint: 'On the beacon label, 15 characters' })}
        ${field('aisMob', 'AIS MOB device number', person.aisMob, {
          hint: 'Nine digits, starting 972',
        })}
      </div>
    `;
  });
  // A person's devices, for the owner on the boat's crew list.
  PLUG.crewDevices = person =>
    (person.plb || person.mob) &&
    html`
      <br>
      <small>
        ${[person.plb && 'PLB ' + person.plb, person.mob && 'AIS MOB ' + person.mob].filter(Boolean).join(', ')}
      </small>
    `;

  // ---------- The race office's safety list for one race ----------
  // data: the list as the server sent it (safetyList in host/inc/safety.php), askedFor: the race it was asked for, and
  // failed: why it could not be loaded.
  let data = null,
    askedFor = '',
    failed = '';
  const formerTools = PLUG.raceTools;
  // The "Safety list" button on the pages Entries and Race day.
  PLUG.raceTools = rid => html`${formerTools?.(rid)}${link('admin-safety-' + rid, 'Safety list', 'cta ghost')}`;
  const LIST = { confirmed: 'Crew list confirmed', unconfirmed: 'Crew list not confirmed', none: 'No crew list' };
  // How many boats on the list the race office has not accepted yet, in a sentence, or nothing.
  const waitingLine = sheet => {
    const count = sheet.boats.filter(boat => boat.waiting).length;
    return (
      count > 0 &&
      html`
        <p>
          <b>${count} ${count === 1 ? 'boat has' : 'boats have'} not been accepted into the race yet,</b> and ${
            count === 1 ? 'is' : 'are'
          } at the end of the list. Find out whether ${count === 1 ? 'it is' : 'they are'} sailing.
        </p>
      `
    );
  };
  // The list as a table, one row for each person. The boat's own cells span the rows of its people. who(i) gives
  // the cells of the boat's person i, or what is known when it has no crew list.
  const safetyTable = sheet =>
    html`
      <table class="safety">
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
          ${sheet.boats.map(boat => {
            const rows = Math.max(1, boat.people.length),
              who = i => {
                const person = boat.people[i];
                return person
                  ? html`
                    <td>${person.name}${person.pic && html`<br><b>Person In Charge</b>`}</td>
                    <td>${person.mobile}</td>
                    <td>${person.plb}</td>
                    <td>${person.mob}</td>
                    <td>${person.shore}</td>
                  `
                  : html`<td colspan="5">${LIST[boat.list]}${boat.skipper && `. Owner: ${boat.skipper}`}</td>`;
              };
            return html`
              <tr class="first">
                <td rowspan="${rows}">
                  <b>${boat.boat}</b> ${boat.sail}
                  ${boat.waiting && html`<br><b>NOT ACCEPTED YET</b>`}
                  ${boat.starting === 'no' && html`<br><b>NOT STARTING</b>`}
                  ${boat.two && html`<br>Double-handed`}
                  <br>
                  ${[boat.design, boat.colour].filter(Boolean).join(', ')}
                  ${boat.people.length > 0 && boat.list !== 'confirmed' && html`<br><i>${LIST[boat.list]}</i>`}
                </td>
                <td rowspan="${rows}">${boat.callsign}</td>
                <td rowspan="${rows}">${boat.mmsi}</td>
                <td rowspan="${rows}">${boat.epirb}</td>
                ${who(0)}
              </tr>
              ${boat.people.slice(1).map((person, i) => html`<tr>${who(i + 1)}</tr>`)}
            `;
          })}
        </tbody>
      </table>
    `;
  const title = sheet => `${sheet.race.code} ${sheet.race.name}, ${Rules.fFull(sheet.race.date)}`;
  // Page #admin-safety-<race>. The list is asked for each time the page is opened for another race, and is not kept
  // up to date by itself: it says when it was made.
  VIEW['admin-safety'] = () => {
    const rid = State.arg;
    if (State.admin && askedFor !== rid) {
      askedFor = rid;
      data = null;
      failed = '';
      Host.api('safety&race=' + encodeURIComponent(rid)).then(
        reply => {
          if (askedFor === rid) {
            data = reply;
            render();
          }
        },
        error => {
          if (askedFor === rid) {
            failed = error.text || why(error);
            render();
          }
        },
      );
    }
    return desk(
      'Safety list',
      !data
        ? html`
          <p class="none">
            ${failed ? `The list could not be loaded. ${failed} Press Refresh to try again.` : 'Loading the list.'}
          </p>
        `
        : html`
          <p>${link('admin-day-' + rid, 'Race day')}</p>
          <h2>${title(data)}</h2>
          <p>
            ${data.boats.length} ${data.boats.length === 1 ? 'boat' : 'boats'}, ${data.boats.reduce(
              (sum, boat) => sum + boat.people.length,
              0,
            )} people on crew lists. As at ${Rules.fDT(data.at)}
            . It holds personal details: keep it to the people who need it.
          </p>
          ${waitingLine(data)}
          ${
            data.boats.length
              ? html`<div class="scroll">${safetyTable(data)}</div>`
              : html`<p class="none">No boats are entered in this race.</p>`
          }
        `,
      html`${btn('safetyprint', 'Print')}${btn('safetyagain', 'Refresh')}`,
    );
  };
  // Asks for the list again.
  ACT.safetyagain = () => {
    askedFor = '';
    render();
  };
  // How the printed list looks: small type, ruled table, A4 landscape.
  const PRINT_STYLE = `
    body { font: 11px/1.35 system-ui, sans-serif; margin: 12mm }
    h1 { font-size: 16px; margin: 0 0 4px }
    table { border-collapse: collapse; width: 100% }
    th, td { border: 1px solid #999; padding: 3px 5px; text-align: left; vertical-align: top }
    th { background: #eee }
    tr.first td { border-top: 2px solid #000 }
    @page { size: A4 landscape; margin: 8mm }
  `;
  // Opens the list alone in a new window and prints it.
  ACT.safetyprint = () => {
    if (!data) return;
    const printWindow = window.open('', '_blank');
    if (!printWindow) return toast('Allow pop-up windows to print the list.', true);
    const heading = title(data);
    printWindow.document.write(
      esc(
        html`
          <!DOCTYPE html>
          <html lang="en">
            <head><meta charset="utf-8"><title>Safety list, ${heading}</title><style>${raw(PRINT_STYLE)}</style></head>
            <body>
              <h1>ISORA safety list: ${heading}</h1>
              <p>As at ${Rules.fDT(data.at)}. Personal details: for the race office and the rescue services only.</p>
              ${waitingLine(data)}
              ${safetyTable(data)}
            </body>
          </html>
        `,
      ),
    );
    printWindow.document.close();
    printWindow.focus();
    printWindow.print();
  };
}
