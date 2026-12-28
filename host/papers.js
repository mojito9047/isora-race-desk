/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* A race's papers: sailing instructions and the race officer's risk assessment, each a web link or an uploaded PDF. */
{
  const PAPERS = [
      ['si', 'Sailing instructions'],
      ['ra', 'Risk assessment'],
    ],
    PART = 135000; // bytes in one request
  const src = id => Host.url('paper') + '&id=' + encodeURIComponent(id);
  const b64 = bytes => {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(binary);
  };
  const paperLinks = race =>
    PAPERS.map(([kind, label]) => {
      const href = race[kind + 'File'] ? src(race[kind + 'File']) : web(race[kind + 'Url']);
      return (
        href &&
        html`
          <a class="cta ghost" href="${href}" target="_blank" rel="noopener">
            ${label}
            ${race[kind + 'File'] && ' (PDF)'}
          </a>
        `
      );
    }).filter(Boolean);
  // Hook "racePapers": the pages call it if it is there.
  PLUG.racePapers = race => {
    const links = paperLinks(race);
    return links.length > 0 && html`<h2>Race documents</h2><div class="act papers">${links}</div>`;
  };
  const formerTools = PLUG.raceTools;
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
  // Hook "raceDocs": the pages call it if it is there.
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
  // Button action "paperpick" (data-act="paperpick").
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
          data: b64(bytes.subarray(part * PART, (part + 1) * PART)),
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
  // Button action "paperdrop" (data-act="paperdrop").
  ACT.paperdrop = data => {
    $(`#d-${data.kind}File`).value = '';
    $(`#d-${data.kind}Name`).value = '';
    $(`#d-${data.kind}box`).textContent = 'No file';
  };
  // files that a saved race no longer uses are taken away
  PLUG.raceSaved = (was, values) => {
    for (const [kind] of PAPERS)
      if (was[kind + 'File'] && was[kind + 'File'] !== values[kind + 'File'])
        Host.api('paperdrop', { id: was[kind + 'File'] }).catch(() => {});
  };
  // Hook "raceTools": the pages call it if it is there.
  PLUG.raceTools = rid => {
    const race = get('races', rid);
    return html`${formerTools?.(rid)}${race && paperLinks(race)}`;
  };
}
