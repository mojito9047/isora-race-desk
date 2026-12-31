/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// What is different inside Joomla: people sign in with the website's own accounts, and requests go to the
// extension. In the version without Joomla, host/host.js takes the place of this file. host/sync.js says what each
// Host function is for.
//
// RACEDESK is made by joomla/js/mount.js from what the page's view sends (site/src/View/Desk/HtmlView.php): the
// addresses of the api and of Joomla's sign-in, sign-out and registration pages. register is empty when the site
// does not let people make accounts.
{
  // What to tell the person above the sign-in button.
  let notice = '';
  // Where a request goes. ApiController.php answers it.
  Host.url = action => RACEDESK.api + 'call&a=' + action;
  // The address of the entries feed, shown to the race office.
  Host.feed = RACEDESK.api + 'races';
  // Shows the sign-in page with a note. Without a mode it only keeps the note.
  Host.sign = (mode, note) => {
    notice = note;
    if (mode && note) {
      location.hash = '#enter';
      go();
    }
  };
  Host.notice = () => notice;
  // Whether people can make their own account, and going to Joomla's page for that or for signing in.
  Host.mayRegister = !!RACEDESK.register;
  Host.door = mode => location.assign(RACEDESK[mode]);
  // Puts "Sign in" or "Sign out" beside the menu.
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
  // On the race office's page Website links: how to link to a page from the website's menu.
  PLUG.menuHelp =
    'In Joomla, add a menu item of type ISORA Race Desk, Race desk, and choose the page it opens. The addresses below are for links from articles and emails.';
  // Where the PayPal keys go, for the race office while online payment is off, and a link to that place.
  PLUG.payHelp = 'an administrator adds the keys in Joomla, under Components, ISORA Race Desk, Options, PayPal';
  PLUG.payLink =
    RACEDESK.api.split('index.php')[0] +
    'administrator/index.php?option=com_config&view=component&component=com_racedesk';
  const enter = VIEW.enter;
  // Page #enter: My entries for somebody signed in, otherwise a way to Joomla's sign-in and registration pages.
  VIEW.enter = () =>
    Host.me().id
      ? enter()
      : html`
        <section class="wrap sec">
          <h1>Sign in</h1>
          ${notice && html`<p class="note" role="alert">${notice}</p>`}
          <p>
            Sign in to enter races, choose your certificate and sign start declarations, or to keep your own details as crew. You use the same account as for the rest of this website.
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
  // Joomla sets a base address for the page, which would send "#results" somewhere else. So a press on such a link
  // changes only the part after the #.
  ROOT.addEventListener('click', event => {
    const anchor = event.target.closest('a[href^="#"]');
    if (!anchor || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    location.hash = anchor.getAttribute('href');
  });
}
