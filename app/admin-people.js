/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// Race office pages "Boats", "Owners" and "Clubs". Each is a searched list, and a dialog to add, change or delete
// one. A record that something still uses cannot be deleted.

// A boat's rating today for one certificate: from the published list or, without Rules.byList, as last typed.
const rateOf = (boat, cert = 'primary') =>
  Rules.byList ? Rules.listed(boat, boat.cls, cert) : currentRating(boat)[cert === 'secondary' ? 'tcc2' : 'tcc'];
// Page #admin-boats. A boat without a rating shows why: not on the list, listed more than once, and so on.
// PLUG.lists shows when the lists were last read.
VIEW['admin-boats'] = () => {
  const rows = list('boats').filter(
    boat =>
      hit(State.filters.bq, boat.name, boat.sail, boat.design, boat.club, get('skippers', boat.skipperId)?.name) &&
      (!State.filters.bcls || boat.cls === State.filters.bcls) &&
      (!State.filters.brat ||
        (State.filters.brat === 'none' ? rateOf(boat) == null : rateOf(boat, 'secondary') != null)),
  );
  return desk(
    'Boats',
    html`
      <div class="bar">
        ${search('bq', 'Search boat, sail number, design, club or owner')}
        ${filter('bcls', 'Class', [['', 'All classes'], ...CLASSES])}
        ${filter('brat', 'Ratings', [
          ['', 'All'],
          ['none', Rules.byList ? 'No rating from the list' : 'No rating on file'],
          ['two', 'Has a secondary certificate'],
        ])}
      </div>
      <p class="count">${rows.length} ${rows.length === 1 ? 'boat' : 'boats'}</p>
      ${PLUG.lists?.()}
      ${table(
        'boats',
        [
          ['n', 'Boat', boat => btn('open', html`<b>${boat.name}</b>`, { dialog: 'boat', id: boat.id }, 'text')],
          ['s', 'Sail number', boat => boat.sail],
          ['d', 'Design', boat => boat.design, , 1],
          ['c', 'Class', boat => boat.cls],
          ['cl', 'Club', boat => boat.club, , 1],
          ['sk', 'Owner', boat => get('skippers', boat.skipperId)?.name],
          [
            'p',
            'Primary',
            boat =>
              Rules.tcc(rateOf(boat)) ||
              (boat.list ? chip('bad', Rules.LOOK[boat.list.st] || Rules.LOOK.nocert) : chip('warn', 'None')),
            boat => rateOf(boat) || 0,
          ],
          ['r2', 'Secondary', boat => Rules.tcc(rateOf(boat, 'secondary')), boat => rateOf(boat, 'secondary') || 0],
        ],
        [...rows].sort((a, b) => a.name.localeCompare(b.name)),
        list('boats').length
          ? 'No boat matches.'
          : 'No boats yet. Add one, or import a list on the Sailwave results page.',
      )}
    `,
    btn('open', 'Add boat', { dialog: 'boat' }, 'primary'),
  );
};
// Whether two boats on file belong to different accounts. After a sale both the old and the new owner have the boat.
const inOtherAccounts = (one, other) => !!one.portal && !!other.portal && one.portal.uid !== other.portal.uid;

// What the race office should know before it changes a boat that belongs to an owner's account: the owner has a copy that
// this form does not change.
const ownerCopyNote = boat => {
  const own = get('portal', boat.portal?.uid)?.boats?.[boat.portal?.bid];
  if (!own) return null;
  const isSame = own.name === boat.name && own.sail === boat.sail;
  return html`
    <p>
      ${!isSame && html`<b>The owner has this boat as ${own.name} ${own.sail}.</b> `}
      What you change here is used for entries, lists and ratings. The owner's own page does not change, but it tells the owner if the name or sail number is different.
    </p>
  `;
};
// Adds or changes a boat. A sail number can be given only once, apart from boats in different accounts. Two boats that
// have the same one already, such as an old record of a boat beside its owner's, can still be saved. Typed ratings are
// added to the boat's history, never replaced.
DLG.boat = args => {
  const boat = get('boats', args.id) || {},
    used = args.id && list('entries').some(entry => entry.boatId === args.id);
  return {
    title: args.id ? boat.name : 'Add boat',
    extra: args.id && !used && btn('del', 'Delete', { collection: 'boats', id: args.id }, 'text bad'),
    body: html`
      ${ownerCopyNote(boat)}
      ${boatFields(
        { ...boat, ...currentRating(boat) },
        list('clubs').map(club => club.name),
      )}
      <div class="grid">
        ${field('skipperId', 'Owner', boat.skipperId, {
          options: [
            ['', 'Not set'],
            ...list('skippers')
              .sort((x, y) => x.name.localeCompare(y.name))
              .map(person => [person.id, person.name]),
          ],
        })}
      </div>
      ${PLUG.boatRating?.(boat)}
      ${
        (boat.ratings || []).length > 0 &&
        html`
          <h3>${Rules.byList ? 'Ratings the owner gave' : 'Rating history'}</h3>
          ${!Rules.byList && html`<p>Each race uses the last rating recorded at or before its deadline.</p>`}
          <ul class="log">
            ${[...boat.ratings].reverse().map(
              rating => html`
                <li>
                  ${Rules.fFull(Rules.toLocal(rating.at))} ${Rules.toLocal(rating.at).slice(11)}: primary ${
                    Rules.tcc(rating.p) || 'none'
                  }
                  , secondary ${Rules.tcc(rating.s) || 'none'} (${rating.src})
                </li>
              `,
            )}
          </ul>
        `
      }
    `,
    save: async values => {
      const { tcc, tcc2, ...boatBody } = readBoat(values),
        isNewNumber = Rules.normSail(boat.sail) !== Rules.normSail(values.sail),
        dup = list('boats').find(
          other =>
            isNewNumber &&
            other.id !== args.id &&
            Rules.normSail(other.sail) === Rules.normSail(values.sail) &&
            !inOtherAccounts(boat, other),
        );
      if (dup) return `${dup.name} already has that sail number.`;
      const changed = { ...boat, ...boatBody, ratings: addRating(boat, tcc, tcc2, now(), 'race office') };
      await Store.set('boats', args.id || Rules.uid(), changed, args.id && boat);
      toast('Boat saved');
    },
  };
};
// Page #admin-skippers, "Owners" on the screen. The data and the addresses keep the older word "skipper".
VIEW['admin-skippers'] = () => {
  const rows = list('skippers').filter(owner =>
    hit(State.filters.kq, owner.name, owner.email, owner.club, owner.mobile),
  );
  return desk(
    'Owners',
    html`
      <div class="bar">${search('kq', 'Search name, email or phone')}</div>
      <p class="count">${rows.length} ${rows.length === 1 ? 'owner' : 'owners'}</p>
      ${table(
        'sk',
        [
          ['n', 'Owner', owner => btn('open', html`<b>${owner.name}</b>`, { dialog: 'skipper', id: owner.id }, 'text')],
          [
            'b',
            'Boats',
            owner =>
              list('boats')
                .filter(boat => boat.skipperId === owner.id)
                .map(boat => boat.name)
                .join(', '),
          ],
          ['c', 'Club', owner => owner.club, , 1],
          ['e', 'Email', owner => owner.email],
          ['m', 'Mobile', owner => owner.mobile],
          ['sh', 'Shore contact', owner => [owner.shoreName, owner.shorePhone].filter(Boolean).join(', ')],
        ],
        [...rows].sort((a, b) => a.name.localeCompare(b.name)),
        'No owners match.',
      )}
    `,
    btn('open', 'Add owner', { dialog: 'skipper' }, 'primary'),
  );
};
// Adds or changes an owner's details.
DLG.skipper = args => {
  const owner = get('skippers', args.id) || {},
    used =
      args.id &&
      (list('boats').some(boat => boat.skipperId === args.id) ||
        list('entries').some(entry => entry.skipperId === args.id));
  return {
    title: args.id ? owner.name : 'Add owner',
    extra: args.id && !used && btn('del', 'Delete', { collection: 'skippers', id: args.id }, 'text bad'),
    body: html`
      <div class="grid">
        ${field('name', 'Full name', owner.name, { req: 1 })}
        ${clubField(
          owner.club,
          list('clubs').map(club => club.name),
        )}
        ${field('email', 'Email', owner.email, { type: 'email' })}
        ${field('mobile', 'Mobile', owner.mobile, { type: 'tel' })}
        ${field('address', 'Postal address', owner.address, { area: 2, wide: 1 })}
      </div>
      <h3>Shore contact</h3>
      <div class="grid">
        ${field('shoreName', 'Name', owner.shoreName)}
        ${field('shoreRel', 'Relationship', owner.shoreRel, { options: REL })}
        ${field('shorePhone', 'Phone', owner.shorePhone, { type: 'tel' })}
        ${field('shoreEmail', 'Email', owner.shoreEmail, { type: 'email' })}
      </div>
    `,
    save: async values => {
      await Store.set('skippers', args.id || Rules.uid(), { ...owner, ...values }, args.id && owner);
      toast('Owner saved');
    },
  };
};
// Page #admin-clubs. These are the clubs offered when somebody adds a boat.
VIEW['admin-clubs'] = () => {
  const rows = list('clubs').filter(club => hit(State.filters.cq, club.name, club.short, club.place));
  return desk(
    'Clubs',
    html`
      <div class="bar">${search('cq', 'Search clubs')}</div>
      ${table(
        'clubs',
        [
          ['n', 'Club', club => btn('open', html`<b>${club.name}</b>`, { dialog: 'club', id: club.id }, 'text')],
          ['s', 'Short name', club => club.short],
          ['p', 'Country', club => club.place],
          [
            'b',
            'Boats',
            club => list('boats').filter(boat => boat.club === club.name).length,
            club => list('boats').filter(boat => boat.club === club.name).length,
          ],
          [
            'w',
            'Website',
            club => web(club.url) && html`<a href="${web(club.url)}">${club.url.replace(/^https:\/\//, '')}</a>`,
          ],
        ],
        [...rows].sort((a, b) => a.name.localeCompare(b.name)),
        'No clubs match.',
      )}
    `,
    btn('open', 'Add club', { dialog: 'club' }, 'primary'),
  );
};
// Adds or changes a club. Boats hold their club by name and not by id, so a changed name is changed on its boats
// too.
DLG.club = args => {
  const club = get('clubs', args.id) || {};
  return {
    title: args.id ? club.name : 'Add club',
    extra:
      args.id &&
      !list('boats').some(boat => boat.club === club.name) &&
      btn('del', 'Delete', { collection: 'clubs', id: args.id }, 'text bad'),
    body: html`
      <div class="grid">
        ${field('name', 'Name', club.name, { req: 1 })}
        ${field('short', 'Short name', club.short, { hint: 'As Sailwave may show it, such as CHPSC' })}
        ${field('place', 'Country', club.place, {
          options: ['', 'Ireland', 'Northern Ireland', 'Wales', 'England', 'Isle of Man', 'Scotland', 'Other'],
        })}
        ${field('url', 'Website', club.url, { type: 'url', hint: 'Starts with https://' })}
      </div>
    `,
    save: async values => {
      await Store.many([
        ['clubs', args.id || Rules.slug(values.name), { ...club, ...values }],
        ...(args.id && club.name !== values.name
          ? list('boats')
              .filter(boat => boat.club === club.name)
              .map(boat => ['boats', boat.id, { ...boat, club: values.name }, boat])
          : []),
      ]);
      toast('Club saved');
    },
  };
};
// Deletes a boat, an owner or a club, after a second press.
ACT.del = async (data, element) => {
  if (!twice(element, 'Press again to delete')) return;
  await Store.del(data.collection, data.id);
  $('#dlg').close();
  toast('Deleted');
};
