/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// Taking a boat out of an owner's account, from the dialog "Edit boat" on My entries. A boat that was never entered is
// removed. One that was is hidden, because its records stay, and can be shown again from the list below the boats. The
// server (host/inc/boats.php) decides which is allowed. The ids of hidden boats are in State.mine.hidden.
{
  // Whether this boat was entered in any race, also one that was declined or cancelled.
  const wasEntered = bid => Object.values(State.mine.entries || {}).some(entry => entry.bid === bid);
  // The button in the dialog "Edit boat".
  PLUG.boatAway = bid =>
    btn(
      'open',
      wasEntered(bid) ? 'Hide boat' : 'Remove boat',
      { dialog: wasEntered(bid) ? 'hideboat' : 'dropboat', bid },
      'text bad',
    );
  // Sends one thing to the server and says so. Gives the error when the server refuses, or nothing when it went well.
  const send = async (action, bid, said) => {
    try {
      await Host.api('boat', { do: action, bid });
    } catch (error) {
      return error;
    }
    toast(said);
  };
  // Asks before removing a boat.
  DLG.dropboat = args => ({
    title: `Remove ${State.mine.boats[args.bid].name}?`,
    cta: 'Remove boat',
    body: html`
      <p>
        The boat has not been entered in any race. Its details, photo and crew go, also at the race office. This cannot be undone, but you can add the boat again.
      </p>
    `,
    save: async () => {
      const error = await send('remove', args.bid, 'Boat removed');
      // the race office has something on record that this page does not know of, such as old results
      if (error?.code === 'raced') openDlg('hideboat', args);
      return error && (error.text || why(error));
    },
  });
  // Asks before hiding a boat.
  DLG.hideboat = args => ({
    title: `Hide ${State.mine.boats[args.bid].name}?`,
    cta: 'Hide boat',
    body: html`
      <p>
        The boat and its races go from My entries, and you cannot enter it in more races. Its entries, results and signed declarations stay on record. A fee that is still due stays due.
      </p>
      <p>You can show the boat again at any time.</p>
    `,
    save: async () => {
      const error = await send('hide', args.bid, 'Boat hidden');
      return error && (error.text || why(error));
    },
  });
  // The hidden boats in one small line, below the others.
  PLUG.hiddenBoats = () => {
    const hidden = Object.keys(State.mine.hidden || {}).filter(bid => State.mine.boats?.[bid]);
    return (
      hidden.length > 0 &&
      html`
        <p class="stowed">
          Hidden:
          ${hidden.map(
            bid => html`
              <span>
                ${State.mine.boats[bid].name} ${State.mine.boats[bid].sail}
                ${btn('showboat', 'Show again', { bid }, 'text')}
              </span>
            `,
          )}
        </p>
      `
    );
  };
  // Shows a hidden boat again.
  ACT.showboat = async (data, element) => {
    element.disabled = true;
    const error = await send('show', data.bid, 'Boat shown again');
    if (!error) return;
    element.disabled = false;
    toast(error.text || why(error), true);
  };
}
