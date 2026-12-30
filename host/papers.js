/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// Race documents: the sailing instructions and the race officer's risk assessment, each a PDF or a web link. The
// race office adds them in the race's dialog, and they show on the race's page.
//
// A race keeps them in its own record, with si for the sailing instructions and ra for the risk assessment: siUrl
// (a link), siFile and siName (an uploaded PDF's id and name), and the same for ra. The PDF itself is held by the
// server (host/inc/papers.php) and is sent in parts, because one request has a limited size.
{
  const PAPERS = [
      ['si', 'Sailing instructions'],
      ['ra', 'Risk assessment'],
    ],
    PART = 135000; // bytes in one request
  // The address of an uploaded PDF.
  const src = id => Host.url('paper') + '&id=' + encodeURIComponent(id);
  // Bytes as text for a request. In pieces, because a function cannot take a whole file's bytes as arguments.
  const toBase64 = bytes => {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(binary);
  };
  // Links to a race's documents. An uploaded PDF goes before a web link. For a document the race does not have there is
  // what missing(label) gives, or nothing.
  const paperLinks = (race, missing) =>
    PAPERS.map(([kind, label]) => {
      const href = race[kind + 'File'] ? src(race[kind + 'File']) : web(race[kind + 'Url']);
      return (
        (href &&
          html`
            <a class="cta ghost" href="${href}" target="_blank" rel="noopener">
              ${label}
              ${race[kind + 'File'] && ' (PDF)'}
            </a>
          `) ||
        (missing && missing(label))
      );
    }).filter(Boolean);
  // "Race documents" on the race's page. Until the race starts, a document that is not there yet has its place kept, so
  // that people learn where to look for it.
  PLUG.racePapers = race => {
    const ahead = race.status !== 'cancelled' && Rules.start(race) > now(),
      links = paperLinks(race, ahead && (label => html`<span class="awaited">${label}: not published yet</span>`));
    return links.length > 0 && html`<h2>Race documents</h2><div class="act papers">${links}</div>`;
  };
  // What earlier files show on the race office's pages Entries and Race day. Used at the end of this file.
  const formerTools = PLUG.raceTools;
  // The name of the file a race has now, inside its dialog.
  const box = (race, kind) =>
    html`
      <span id="d-${kind}box">
        ${
          race[kind + 'File']
            ? html`
              <a href="${src(race[kind + 'File'])}" target="_blank" rel="noopener">
                ${race[kind + 'Name'] || 'PDF file'}
              </a>
            `
            : 'No file'
        }
      </span>
    `;
  // The documents' part of the race dialog. The hidden fields hold the uploaded file's id and name, and are saved
  // with the race like any other field.
  PLUG.raceDocs = race =>
    html`
      <h3>Race documents</h3>
      <p>Shown on the race's page. For each, upload a PDF or give a web link. If both are given, the PDF is used.</p>
      ${PAPERS.map(
        ([kind, label]) => html`
          <div class="paper">
            <b>${label}</b>
            <input type="hidden" id="d-${kind}File" name="${kind}File" value="${race[kind + 'File'] || ''}">
            <input type="hidden" id="d-${kind}Name" name="${kind}Name" value="${race[kind + 'Name'] || ''}">
            <p>${box(race, kind)}</p>
            <div class="act">
              <label class="cta ghost filebtn">
                <input type="file" accept="application/pdf,.pdf" data-act-change="paperpick" data-kind="${kind}">Choose a PDF
              </label>
              ${btn('paperdrop', 'Remove the file', { kind: kind }, 'text')}
            </div>
            ${field(kind + 'Url', label + ' link', race[kind + 'Url'], { type: 'url', wide: 1 })}
          </div>
        `,
      )}
    `;
  // A PDF was chosen: sends it part by part and puts its id in the hidden fields. The server gives the id with its
  // answer to the first part. The race still has to be saved.
  ACT.paperpick = async (data, element) => {
    const file = element.files[0],
      kind = data.kind,
      err = $('#dlg-err'),
      boxEl = $(`#d-${kind}box`);
    if (!file) return;
    err.textContent = '';
    element.disabled = true;
    try {
      if (file.size > 10e6) throw { text: 'That file is too large. The limit is about 10 MB.' };
      const bytes = new Uint8Array(await file.arrayBuffer()),
        parts = Math.max(1, Math.ceil(bytes.length / PART));
      let id = '',
        name = file.name;
      for (let part = 0; part < parts; part++) {
        boxEl.textContent = `Uploading, ${Math.round((part / parts) * 100)}%`;
        const reply = await Host.api('paper', {
          n: part,
          data: toBase64(bytes.subarray(part * PART, (part + 1) * PART)),
          ...(part ? { id } : { parts, name: file.name }),
        });
        if (!part) {
          id = reply.file;
          name = reply.name;
        }
      }
      $(`#d-${kind}File`).value = id;
      $(`#d-${kind}Name`).value = name;
      boxEl.innerHTML = esc(html`<a href="${src(id)}" target="_blank" rel="noopener">${name}</a>`);
      toast('File added. Save the race to keep it.');
    } catch (error) {
      boxEl.textContent = 'No file';
      $(`#d-${kind}File`).value = '';
      $(`#d-${kind}Name`).value = '';
      err.textContent = error.text || why(error);
    }
    element.disabled = false;
    element.value = '';
  };
  // Takes the file off the race. The race still has to be saved.
  ACT.paperdrop = data => {
    $(`#d-${data.kind}File`).value = '';
    $(`#d-${data.kind}Name`).value = '';
    $(`#d-${data.kind}box`).textContent = 'No file';
  };
  // Runs after a race was saved. was: the race before, values: what was saved. A file the race no longer uses is
  // deleted on the server. If that fails, a file is left over that nothing points to, which does no harm.
  PLUG.raceSaved = (was, values) => {
    for (const [kind] of PAPERS)
      if (was[kind + 'File'] && was[kind + 'File'] !== values[kind + 'File'])
        Host.api('paperdrop', { id: was[kind + 'File'] }).catch(() => {});
  };
  // The documents beside the other buttons on Race day, and on Entries when one race is chosen.
  PLUG.raceTools = rid => {
    const race = get('races', rid);
    return html`${formerTools?.(rid)}${race && paperLinks(race)}`;
  };
}
