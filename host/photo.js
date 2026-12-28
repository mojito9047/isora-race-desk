/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* A photo of the boat, for the race tracker. The browser makes it a small JPEG, so a phone's large picture uploads quickly. */
{
  const src = id => Host.url('photo') + '&id=' + encodeURIComponent(id);
  const shrink = async file => {
    // the longest side at most 1200 px, and small enough for one request
    const img = await createImageBitmap(file).catch(() => null);
    if (!img) throw { text: 'That file is not a picture this browser can read. Choose a JPEG or PNG photo.' };
    for (const [side, q] of [
      [1200, 0.82],
      [1000, 0.78],
      [800, 0.74],
      [640, 0.7],
    ]) {
      const k = Math.min(1, side / Math.max(img.width, img.height)),
        c = Object.assign(document.createElement('canvas'), {
          width: Math.round(img.width * k),
          height: Math.round(img.height * k),
        });
      const g = c.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      const data = c.toDataURL('image/jpeg', q).split(',')[1];
      if (data.length < 240000) return data;
    }
    throw { text: 'That picture is too detailed to send. Try another photo.' };
  };
  PLUG.boatForm = b => html`<h3>Photo</h3>
      <p>A picture of the boat for the race tracker. Anyone following the race can see it.</p><input type="hidden" id="d-photo" name="photo" value="${b.photo || ''}"><div class="photo" id="d-photobox">
        ${b.photo && html`<img src="${src(b.photo)}" alt="Photo of the boat">`}
      </div>
    <div class="act">
        <label class="cta ghost filebtn"><input type="file" id="d-photofile" accept="image/jpeg,image/png,image/webp" data-act-change="photopick">${b.photo ? 'Change the photo' : 'Choose a photo'}
        </label>
        ${btn('photodrop', 'Remove the photo', {}, 'text')}
      </div>`;
  // Button action "photopick" (data-act="photopick").
  ACT.photopick = async (d, el) => {
    const f = el.files[0],
      err = $('#dlg-err'),
      hid = $('#d-photo');
    if (!f) return;
    err.textContent = '';
    el.disabled = true;
    try {
      const data = await shrink(f),
        r = await Host.api('photo', { data, was: hid.dataset.new || '' });
      hid.value = r.photo;
      hid.dataset.new = r.photo;
      $('#d-photobox').innerHTML = esc(html`<img src="data:image/jpeg;base64,${data}" alt="Photo of the boat">`);
      toast('Photo added. Save to keep it.');
    } catch (e) {
      err.textContent = e.text || why(e);
    }
    el.disabled = false;
    el.value = '';
  };
  // Button action "photodrop" (data-act="photodrop").
  ACT.photodrop = () => {
    $('#d-photo').value = '';
    $('#d-photobox').innerHTML = '';
  };
  // Hook "boatPhoto": the pages call it if it is there.
  PLUG.boatPhoto = b => b?.photo && html`<img class="thumb" src="${src(b.photo)}" alt="" loading="lazy">`;
}
