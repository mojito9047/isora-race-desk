/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// Crew, the emergency sheets: one for each boat in a race, with everybody aboard and whom to call ashore, for the race
// office to print. See host/crew.js for how the crew files fit together.
{
  // One person's row on an emergency sheet. pic is the Person In Charge's account. What is missing is written out,
  // so that nobody takes a gap for "none".
  const emergencyRow = ({ name, details, uid }, pic) => {
    const missing = html`<i>missing</i>`;
    const bornOn = value =>
      new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    // the date of birth is asked for only from people under 25
    const born = !details?.age ? missing : details.age !== 'under' ? '' : details.dob ? bornOn(details.dob) : missing;
    return html`
      <tr>
        <td data-label="Name"><b>${details?.name || name}</b>${uid === pic && html`<br>Person In Charge`}</td>
        <td data-label="Mobile">${details?.mobile || missing}</td>
        <td data-label="Date of birth, if under 25">${born}</td>
        <td data-label="Shore contact">
          ${details?.shoreName || missing}
          ${details?.shoreRel ? `, ${details.shoreRel.toLowerCase()}` : ''}
        </td>
        <td data-label="Shore contact phone">
          ${details?.shorePhone || missing}
          ${details?.shoreEmail ? html`<br>${details.shoreEmail}` : ''}
        </td>
      </tr>
    `;
  };
  // One boat's emergency sheet: the boat, its owner and the crew's contacts.
  const emergencySheet = (entry, race) => {
    const boat = get('boats', entry.boatId) || {},
      crewList = Crew.listOf(entry),
      owner = skipperOf(entry),
      state = PLUG.officeNeed(entry, race) || ['', 'Not collected here'];
    return html`
      <article class="sheet">
        <h2>${boat.name} <span>${boat.sail}</span></h2>
        <p>
          ${raceName(race)}, ${Rules.fFull(race.date)}. Owner ${owner.name}
          ${owner.mobile ? `, ${owner.mobile}` : ''}.
        </p>
        <p>
          ${[
            boat.design,
            boat.colour && 'hull ' + boat.colour,
            boat.callsign && 'call sign ' + boat.callsign,
            boat.mmsi && 'MMSI ' + boat.mmsi,
          ]
            .filter(Boolean)
            .join(', ')}
        </p>
        <p>
          <b>Crew list: ${state[1]}</b>
          ${crewList?.two ? ', sailing double-handed' : ''}
          ${crewList ? `, last changed ${Rules.fDT(crewList.at)}` : ''}
        </p>
        ${
          crewList &&
          html`
            <div class="scroll" id="sh-${entry.id}">
              <table class="stack">
                <thead>
                  <tr>
                    ${['Name', 'Mobile', 'Date of birth, if under 25', 'Shore contact', 'Shore contact phone'].map(
                      heading => html`<th scope="col">${heading}</th>`,
                    )}
                  </tr>
                </thead>
                <tbody>${crewList.people.map(person => emergencyRow(person, crewList.pic || entry.portal?.uid))}</tbody>
              </table>
            </div>
          `
        }
      </article>
    `;
  };
  // Page #admin-crewsheet-<race id> or -<entry id>: the emergency sheets to print, for a whole race or for one
  // boat.
  VIEW['admin-crewsheet'] = () => {
    if (!State.admin) return VIEW['admin-crew']();
    const one = get('entries', State.arg),
      race = get('races', one ? one.raceId : State.arg);
    if (!race) return desk('Emergency sheets', html`<p class="none">That race is not on file.</p>`);
    const entries = Admin.entries(entry => entry.raceId === race.id && (!one || entry.id === one.id))
      .filter(Rules.active)
      .sort((x, y) => boatName(x.boatId).localeCompare(boatName(y.boatId)));
    return html`
      <section class="wrap sec sheets">
        <div class="top noprint">
          <h1>Emergency sheets</h1>
          <div class="tools">${link('admin-crew', 'Back to crew lists')}${btn('print', 'Print', {}, 'primary')}</div>
        </div>
        <p class="noprint">Personal contact details. Print only what you need and destroy it after the race.</p>
        ${entries.map(entry => emergencySheet(entry, race))}
        ${!entries.length && html`<p class="none">No boats have entered this race yet.</p>`}
        <p class="sub">Printed from the ISORA Race Desk, ${Rules.fDT(now())}.</p>
      </section>
    `;
  };
  // Prints the page.
  ACT.print = () => print();
  // Opens one boat's emergency sheet from its dialog.
  ACT.crewsheet = data => {
    $('#dlg').close();
    location.hash = '#admin-crewsheet-' + data.id;
  };
}
