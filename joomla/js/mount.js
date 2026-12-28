/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* Inside a Joomla page the app draws in its own shadow root, so the site's template and the app cannot restyle or break each other. */
const RACEDESK = globalThis.RACEDESK = { ...Joomla.getOptions('com_racedesk') };
{
  const host = document.getElementById('racedesk');
  RACEDESK.root = host.attachShadow({ mode: 'open' });
  RACEDESK.root.innerHTML = `<link rel="stylesheet" href="${RACEDESK.css}"><div class="rd"><header><div class="wrap"><nav id="nav" aria-label="Race desk"></nav></div></header><div id="main"></div>
<dialog id="dlg" aria-labelledby="dlg-title"><form id="dlg-form"><h2 id="dlg-title"></h2><div id="dlg-body"></div><p id="dlg-err" role="alert"></p><div id="dlg-foot"></div></form></dialog>
<div id="toast" role="status"></div></div>`;
}
