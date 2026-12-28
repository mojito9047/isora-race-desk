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
    let s = '';
    for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(s);
  };
  const paperLinks = r =>
    PAPERS.map(([k, label]) => {
      const href = r[k + 'File'] ? src(r[k + 'File']) : web(r[k + 'Url']);
      return (
        href &&
        html`<a class="cta ghost" href="${href}" target="_blank" rel="noopener">${label}${r[k + 'File'] && ' (PDF)'}</a>`
      );
    }).filter(Boolean);
  // Hook "racePapers": the pages call it if it is there.
  PLUG.racePapers = r => {
    const l = paperLinks(r);
    return l.length > 0 && html`<h2>Race documents</h2><div class="act papers">${l}</div>`;
  };
  const formerTools = PLUG.raceTools;
  const box = (r, k) =>
    html`<span id="d-${k}box">${r[k + 'File'] ? html`<a href="${src(r[k + 'File'])}" target="_blank" rel="noopener">${r[k + 'Name'] || 'PDF file'}</a>` : 'No file'}</span>`;
  // Hook "raceDocs": the pages call it if it is there.
  PLUG.raceDocs = r =>
    html`<h3>Race documents</h3>
      <p>Shown on the race's page. For each, upload a PDF or give a web link. If both are given, the PDF is used.</p>${PAPERS.map(
        ([k, label]) => html`<div class="paper"><b>${label}</b>
    <input type="hidden" id="d-${k}File" name="${k}File" value="${r[k + 'File'] || ''}"><input type="hidden" id="d-${k}Name" name="${k}Name" value="${r[k + 'Name'] || ''}">
    <p>${box(r, k)}</p>
            <div class="act">
              <label class="cta ghost filebtn"><input type="file" accept="application/pdf,.pdf" data-act-change="paperpick" data-k="${k}">Choose a PDF</label>
              ${btn('paperdrop', 'Remove the file', { k }, 'text')}
            </div>
    ${field(k + 'Url', label + ' link', r[k + 'Url'], { type: 'url', wide: 1 })}
          </div>`,
      )}`;
  // Button action "paperpick" (data-act="paperpick").
  ACT.paperpick = async (d, el) => {
    const f = el.files[0],
      k = d.k,
      err = $('#dlg-err'),
      boxEl = $(`#d-${k}box`);
    if (!f) return;
    err.textContent = '';
    el.disabled = true;
    try {
      if (f.size > 10e6) throw { text: 'That file is too large. The limit is about 10 MB.' };
      const bytes = new Uint8Array(await f.arrayBuffer()),
        parts = Math.max(1, Math.ceil(bytes.length / PART));
      let id = '',
        name = f.name;
      for (let n = 0; n < parts; n++) {
        boxEl.textContent = `Uploading, ${Math.round((n / parts) * 100)}%`;
        const r = await Host.api('paper', {
          n,
          data: b64(bytes.subarray(n * PART, (n + 1) * PART)),
          ...(n ? { id } : { parts, name: f.name }),
        });
        if (!n) {
          id = r.file;
          name = r.name;
        }
      }
      $(`#d-${k}File`).value = id;
      $(`#d-${k}Name`).value = name;
      boxEl.innerHTML = esc(html`<a href="${src(id)}" target="_blank" rel="noopener">${name}</a>`);
      toast('File added. Save the race to keep it.');
    } catch (e) {
      boxEl.textContent = 'No file';
      $(`#d-${k}File`).value = '';
      $(`#d-${k}Name`).value = '';
      err.textContent = e.text || why(e);
    }
    el.disabled = false;
    el.value = '';
  };
  // Button action "paperdrop" (data-act="paperdrop").
  ACT.paperdrop = d => {
    $(`#d-${d.k}File`).value = '';
    $(`#d-${d.k}Name`).value = '';
    $(`#d-${d.k}box`).textContent = 'No file';
  };
  // files that a saved race no longer uses are taken away
  PLUG.raceSaved = (was, v) => {
    for (const [k] of PAPERS)
      if (was[k + 'File'] && was[k + 'File'] !== v[k + 'File'])
        Host.api('paperdrop', { id: was[k + 'File'] }).catch(() => {});
  };
  // Hook "raceTools": the pages call it if it is there.
  PLUG.raceTools = rid => {
    const r = get('races', rid);
    return html`${formerTools?.(rid)}${r && paperLinks(r)}`;
  };
}
