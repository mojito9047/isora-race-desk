/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* Inside a Joomla page the app draws in its own shadow root, so the site's template and the app cannot restyle or break each other. */
const RACEDESK = (globalThis.RACEDESK = { ...Joomla.getOptions('com_racedesk') });
{
  const host = document.getElementById('racedesk'),
    at = address => String(address || '/').replace(/"/g, '&quot;');
  RACEDESK.root = host.attachShadow({ mode: 'open' });
  // line breaks and indentation are taken out, so they do not add spaces to the page
  RACEDESK.root.innerHTML = `
    <link rel="stylesheet" href="${RACEDESK.css}">
    <div class="rd">
      <header>
        <div class="wrap">
          <a class="brand fullonly" href="#schedule">
            <svg viewBox="0 0 40 40" aria-hidden="true">
              <circle cx="20" cy="20" r="18" fill="none" stroke="currentColor" stroke-width="2"/>
              <path d="M20 3l3.4 13.6L37 20l-13.6 3.4L20 37l-3.4-13.6L3 20l13.6-3.4z" fill="currentColor"/>
            </svg>
            ISORA Race Desk
          </a>
          <a class="site fullonly" href="${at(RACEDESK.site)}">ISORA website</a>
          <nav id="nav" aria-label="Race desk"></nav>
        </div>
      </header>
      <div id="main"></div>
      <dialog id="dlg" aria-labelledby="dlg-title">
        <form id="dlg-form">
          <h2 id="dlg-title"></h2>
          <div id="dlg-body"></div>
          <p id="dlg-err" role="alert"></p>
          <div id="dlg-foot"></div>
        </form>
      </dialog>
      <p class="homehint">Tip: for quick access, add the race desk to your phone’s home screen. Open your browser’s menu (on an iPhone, the Share button) and choose “Add to Home Screen”.</p>
      <div id="toast" role="status"></div>
    </div>
  `.replace(/\n\s*/g, '');
  // On a phone the website's header, menus and side columns leave the race desk little room, so it takes the whole screen there.
  const phone = matchMedia('(max-width:760px)'),
    mark = document.createComment('racedesk');
  const fit = () => {
    const full = phone.matches;
    document.documentElement.classList.toggle('rd-full', full);
    RACEDESK.root.querySelector('.rd').classList.toggle('full', full);
    if (full && host.parentNode !== document.body) {
      host.before(mark);
      document.body.append(host);
    }
    if (!full && mark.parentNode) mark.replaceWith(host);
  };
  phone.addEventListener('change', fit);
  fit();
}
