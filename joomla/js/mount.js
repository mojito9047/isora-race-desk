/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// Puts the race desk into a Joomla page. This runs before all the other scripts.
//
// The app draws in its own shadow root, a closed-off part of the page, so the website's template and the app cannot
// restyle or break each other. RACEDESK.root is that part, and the app looks for its elements there instead of in
// the document (ROOT in app/core.js). The parts put in here are the same as in app/index.html, plus a heading for
// the full screen on phones and the version, which joomla/build.py fills in.
const RACEDESK = (globalThis.RACEDESK = { ...Joomla.getOptions('com_racedesk') });
{
  // host: the element the extension's page left for the app. at(): an address made safe for an attribute.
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
      <p class="version">Version @VERSION@</p>
      <p class="homehint">Tip: for quick access, add the race desk to your phone’s home screen. Open your browser’s menu (on an iPhone, the Share button) and choose “Add to Home Screen”.</p>
      <div id="toast" role="status"></div>
    </div>
  `.replace(/\n\s*/g, '');
  // On a phone the website's header, menus and side columns leave the race desk little room, so it takes the whole
  // screen there: it moves to the end of the page's body, and css hides the rest. `mark` keeps its old place, for
  // when the screen gets wider again, for instance when a tablet is turned.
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
