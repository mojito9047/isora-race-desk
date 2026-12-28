/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* Sign-in through Joomla's own accounts, and links inside a Joomla page. */
{
  let notice = '';
  Host.url = action => RACEDESK.api + 'call&a=' + action;
  Host.feed = RACEDESK.api + 'races';
  Host.sign = (mode, note) => {
    notice = note;
    if (mode && note) {
      location.hash = '#enter';
      go();
    }
  };
  Host.notice = () => notice;
  Host.known = me => {
    const slot = document.createElement('span');
    slot.id = 'acct';
    $('#nav').after(slot);
    slot.innerHTML = esc(
      me.id
        ? html`<a href="${RACEDESK.logout}" title="${me.email}">Sign out</a>`
        : html`<a href="${RACEDESK.login}">Sign in</a>`,
    );
  };
  PLUG.menuHelp =
    'In Joomla, add a menu item of type ISORA Race Desk, Race desk, and choose the page it opens. The addresses below are for links from articles and emails.';
  // Hook "payHelp": the pages call it if it is there.
  PLUG.payHelp = 'an administrator adds the keys in Joomla, under Components, ISORA Race Desk, Options, PayPal';
  PLUG.payLink =
    RACEDESK.api.split('index.php')[0] +
    'administrator/index.php?option=com_config&view=component&component=com_racedesk';
  const enter = VIEW.enter;
  // Page #enter.
  VIEW.enter = () =>
    Host.me().id
      ? enter()
      : html`
        <section class="wrap sec">
          <h1>Sign in</h1>
          ${notice && html`<p class="note" role="alert">${notice}</p>`}
          <p>
            Sign in to enter races, choose your certificate and sign declarations, or to keep your own details as crew. You use the same account as for the rest of this website.
          </p>
          <div class="act">
            <a class="cta" href="${RACEDESK.login}">Sign in</a>
            ${
              RACEDESK.register &&
              (notice
                ? html`<a class="cta" href="${RACEDESK.register}">Create an account</a>`
                : link('register', 'Register', 'cta'))
            }
          </div>
          ${
            RACEDESK.register
              ? html`
                <p>
                  New here? Register with your own email address. One account covers all your boats and races, as boat owner or crew.
                </p>
              `
              : html`<p>No account yet? Ask the race office to set one up for you.</p>`
          }
        </section>
      `;
  // Joomla sets a base address for the page, which would send "#results" somewhere else
  ROOT.addEventListener('click', event => {
    const anchor = event.target.closest('a[href^="#"]');
    if (!anchor || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    location.hash = anchor.getAttribute('href');
  });
}
