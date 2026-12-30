/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// A photo of the boat, for the race tracker and the public entry lists. The browser makes it a small JPEG first, so that a phone's large
// picture uploads quickly and fits in one request. The server (host/inc/photo.php) keeps it and gives it an id,
// which is saved in the boat's `photo` field.
{
  // The address of a photo.
  const src = id => Host.url('photo') + '&id=' + encodeURIComponent(id);
  // Makes a picture smaller until it fits in one request: at most 1200 pixels along the longer side, then less.
  const shrink = async file => {
    const img = await createImageBitmap(file).catch(() => null);
    if (!img) throw { text: 'That file is not a picture this browser can read. Choose a JPEG or PNG photo.' };
    for (const [side, quality] of [
      [1200, 0.82],
      [1000, 0.78],
      [800, 0.74],
      [640, 0.7],
    ]) {
      const scale = Math.min(1, side / Math.max(img.width, img.height)),
        canvas = Object.assign(document.createElement('canvas'), {
          width: Math.round(img.width * scale),
          height: Math.round(img.height * scale),
        });
      const drawing = canvas.getContext('2d');
      drawing.fillStyle = '#fff';
      drawing.fillRect(0, 0, canvas.width, canvas.height);
      drawing.drawImage(img, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL('image/jpeg', quality).split(',')[1];
      // 240,000 characters are about 180 kB of picture. The server takes a little more (PHOTO_MAX in host/inc/photo.php).
      if (data.length < 240000) return data;
    }
    throw { text: 'That picture is too detailed to send. Try another photo.' };
  };
  // The photo's part of the boat dialog. The hidden field holds the photo's id and is saved with the boat.
  PLUG.boatForm = boat => html`
    <h3>Photo</h3>
    <p>A picture of the boat for the race tracker and the entry lists. Anyone can see it.</p>
    <input type="hidden" id="d-photo" name="photo" value="${boat.photo || ''}">
    <div class="photo" id="d-photobox">
      ${boat.photo && html`<img src="${src(boat.photo)}" alt="Photo of the boat">`}
    </div>
    <div class="act">
      <label class="cta ghost filebtn">
        <input type="file" id="d-photofile" accept="image/jpeg,image/png,image/webp" data-act-change="photopick">
        ${boat.photo ? 'Change the photo' : 'Choose a photo'}
      </label>
      ${btn('photodrop', 'Remove the photo', {}, 'text')}
    </div>
  `;
  // A picture was chosen: makes it smaller and sends it. `was` names a photo sent earlier from the same dialog, so
  // the server can drop it. The boat still has to be saved.
  ACT.photopick = async (data, element) => {
    const file = element.files[0],
      err = $('#dlg-err'),
      hid = $('#d-photo');
    if (!file) return;
    err.textContent = '';
    element.disabled = true;
    try {
      const data = await shrink(file),
        reply = await Host.api('photo', { data, was: hid.dataset.new || '' });
      hid.value = reply.photo;
      hid.dataset.new = reply.photo;
      $('#d-photobox').innerHTML = esc(html`<img src="data:image/jpeg;base64,${data}" alt="Photo of the boat">`);
      toast('Photo added. Save to keep it.');
    } catch (error) {
      err.textContent = error.text || why(error);
    }
    element.disabled = false;
    element.value = '';
  };
  // Takes the photo off the boat. The boat still has to be saved.
  ACT.photodrop = () => {
    $('#d-photo').value = '';
    $('#d-photobox').innerHTML = '';
  };
  // A small photo beside a boat's name.
  PLUG.boatPhoto = boat => boat?.photo && html`<img class="thumb" src="${src(boat.photo)}" alt="" loading="lazy">`;

  // The pictures in the entry lists. They are small copies that come many at a time in one request, because a web server
  // may refuse a browser that asks for forty pictures one by one (see Host.api in host/sync.js).
  // small: the pictures by photo id, '' while one is on its way or when there is none. wanted: the ids to ask for.
  const small = new Map(),
    wanted = new Set(),
    AT_ONCE = 50; // the server gives no more (PHOTO_MANY in host/inc/photo.php)
  // Asks for the wanted pictures and draws the page again. If that fails the list stays without them.
  const fetchSmall = async () => {
    while (wanted.size) {
      const ids = [...wanted].slice(0, AT_ONCE);
      ids.forEach(id => wanted.delete(id));
      const reply = await Host.api('pictures&ids=' + ids.join(',')).catch(() => ({ pictures: {} }));
      for (const id in reply.pictures) small.set(id, 'data:image/jpeg;base64,' + reply.pictures[id]);
    }
    render();
  };
  // The picture of a boat in an entry list, or nothing until it has come.
  PLUG.listPhoto = entry => {
    if (!entry.photo) return '';
    if (!small.has(entry.photo)) {
      small.set(entry.photo, '');
      if (!wanted.size) setTimeout(fetchSmall);
      wanted.add(entry.photo);
    }
    return small.get(entry.photo) && html`<img class="thumb" src="${small.get(entry.photo)}" alt="">`;
  };
}
