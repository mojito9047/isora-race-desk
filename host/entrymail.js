/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// Who else hears of a new entry. After races are entered, the server emails the owner what was entered
// (host/inc/entrymail.php). The race office can have copies sent to volunteers. Their addresses are kept in
// settings/entrymail as { to: [address, ...] }, and are shown and changed below the list on the page Submissions.
{
  // How many addresses can get a copy. The same as COPIES_MAX on the server.
  const MOST = 10;
  const addresses = () => get('settings', 'entrymail')?.to || [];
  const inbox = VIEW['admin-inbox'];
  VIEW['admin-inbox'] = () => html`
    ${inbox()}
    ${
      State.admin &&
      State.ready &&
      html`
        <section class="wrap sec" id="entrycopies">
          <h2>Copies of entry emails</h2>
          <p>
            Owners get an email with the details each time they enter races. ${
              addresses().length
                ? html`A copy goes to <b>${addresses().join(', ')}</b>.`
                : 'No copies are sent to anyone else.'
            }
          </p>
          <p>
            ${btn('open', addresses().length ? 'Change who gets a copy' : 'Send copies', { dialog: 'entrycopies' })}
          </p>
        </section>
      `
    }
  `;
  // Asks for the addresses, one on each line. Commas and semicolons do as well.
  DLG.entrycopies = () => ({
    title: 'Copies of entry emails',
    body: html`
      <p>
        Everyone listed here gets a copy each time a boat is entered. It says the boat, the owner’s name, the races and the fee. It holds no phone numbers, addresses or shore contacts.
      </p>
      ${field('to', 'Email addresses, one on each line', addresses().join('\n'), {
        area: 5,
        wide: 1,
        hint: 'Leave this empty to send no copies.',
      })}
    `,
    save: values => {
      const to = [...new Set(values.to.split(/[\s,;]+/).filter(Boolean))],
        wrong = to.find(address => !/^[^@<>"]+@[^@<>"]+\.[^@<>".]+$/.test(address));
      if (wrong) return `Check this address: ${wrong}`;
      if (to.length > MOST) return `Give at most ${MOST} addresses.`;
      return Store.set('settings', 'entrymail', { to }).then(() => {
        toast(to.length ? 'Copies will be sent' : 'No copies will be sent');
      });
    },
  });
}
