/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* Pure rules and parsers: no page or storage access here, so another host can reuse this file as it is. */
const L = {};
{
  const TZ = 'Europe/Dublin';

  /* ---------- time: deadlines are typed as Irish/UK local time and compared as instants ---------- */
  const offset = ms => {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-GB', {
        timeZone: TZ,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
        .formatToParts(new Date(ms))
        .map(x => [x.type, x.value]),
    );
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
  };
  L.toMs = local => {
    // 'YYYY-MM-DDTHH:MM' in Irish/UK time -> epoch ms
    const m = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d))?$/.exec(local || '');
    if (!m) return NaN;
    const utc = Date.UTC(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
    let guess = utc - offset(utc);
    return utc - offset(guess);
  };
  L.toLocal = ms => new Date(ms + offset(ms)).toISOString().slice(0, 16);
  L.shiftHours = (local, h) => {
    const d = new Date(local + ':00Z');
    return isNaN(d) ? '' : new Date(+d + h * 36e5).toISOString().slice(0, 16);
  }; // same clock time across a clock change
  L.shiftDays = (date, n) => {
    const d = new Date(date + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const fmt = o => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, ...o });
  const F = {
    day: fmt({ weekday: 'short', day: 'numeric', month: 'short' }),
    full: fmt({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }),
    dt: fmt({ weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
  };
  L.fDay = d => {
    const ms = L.toMs(d);
    return isNaN(ms) ? 'Date to be set' : F.day.format(ms).replace(',', '');
  };
  L.fFull = d => {
    const ms = L.toMs(d);
    return isNaN(ms) ? 'Date to be set' : F.full.format(ms).replace(',', '');
  };
  L.fDT = v => {
    const ms = typeof v === 'number' ? v : L.toMs(v);
    return isNaN(ms) ? 'Not set' : F.dt.format(ms).replace(',', '');
  };
  L.until = (ms, now) => {
    const d = Math.abs(ms - now),
      day = 864e5;
    const t =
      d >= 2 * day
        ? Math.round(d / day) + ' days'
        : d >= 36e5
          ? Math.max(1, Math.round(d / 36e5)) + ' h'
          : Math.max(1, Math.round(d / 6e4)) + ' min';
    return ms > now ? 'in ' + t : t + ' ago';
  };

  /* ---------- small helpers ---------- */
  L.canon = v =>
    Array.isArray(v)
      ? '[' + v.map(L.canon).join(',') + ']'
      : v && typeof v === 'object'
        ? '{' +
          Object.keys(v)
            .filter(k => v[k] !== undefined)
            .sort()
            .map(k => JSON.stringify(k) + ':' + L.canon(v[k]))
            .join(',') +
          '}'
        : JSON.stringify(v ?? null);
  L.slug = s =>
    String(s)
      .toLowerCase()
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'x';
  L.uid = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), b => (b % 36).toString(36)).join('');
  L.normSail = s =>
    String(s || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
  // IRC classes by rating: Class 0 from the first number, Class 1 from the second, Class 2 below. Set for each season.
  L.BANDS = [1.07, 1.01];
  L.bands = s => {
    const b = (s?.bands || []).map(Number);
    return b.length === 2 && b[0] > b[1] && b[1] > 0 ? b : L.BANDS;
  };
  L.ircClass = (s, cls, tcc) =>
    /^YTC/i.test(cls || '')
      ? ''
      : tcc == null
        ? null
        : 'IRC Class ' + (tcc >= L.bands(s)[0] ? 0 : tcc >= L.bands(s)[1] ? 1 : 2);
  L.num = v => {
    const n = parseFloat(String(v ?? '').replace(',', '.'));
    return isFinite(n) ? n : null;
  };
  L.tcc = n => (n == null ? '' : Number(n).toFixed(3));
  L.sameName = (a, b) => L.slug(a) === L.slug(b);

  /* '06O1', 'Race 8O3', '1407', '13O6 K2Q' -> '6O1', '8O3', '14O7', '13O6' */
  L.raceKey = s => {
    const m = /^\s*(?:race\s*)?0*(\d{1,2})\s*(CI|CW|O|0)\s*(\d+)/i.exec(String(s || ''));
    return m ? +m[1] + m[2].toUpperCase().replace('0', 'O') + +m[3] : '';
  };
  L.raceNo = s => {
    const m = /^\s*(?:race\s*|r)?0*(\d{1,2})/i.exec(String(s || ''));
    return m ? +m[1] : null;
  };

  /* ---------- entry rules ---------- */
  L.start = r => L.toMs(r.date + 'T' + (r.time || '00:00'));
  L.latest = (list, ms) =>
    (list || [])
      .filter(x => x.at <= ms)
      .sort((a, b) => a.at - b.at)
      .pop() || null;
  /* Where the host looks ratings up (L.byList), a race uses what the published IRC or YTC list says at the rating deadline, and
     what a skipper typed is only for information. What today's list says is on the boat, as "list". Elsewhere, the rating that
     counts is the last one typed at or before the deadline. */
  L.byList = false;
  L.isYtc = cls => /^\s*YTC/i.test(cls || '');
  L.listed = (boat, cls, cert) => {
    // the row's rating for this class, or null
    const l = boat?.list,
      row = l?.st === 'ok' && l.k === (L.isYtc(cls) ? 'ytc' : 'irc') ? l[cert === 'secondary' ? 's' : 'p'] : null;
    return row ? ((/non[\s-]*spin|white\s*sail/i.test(cls) ? row.nsp : row.tcc) ?? null) : null;
  };
  L.LOOK = {
    none: 'Not on the list',
    check: 'No exact match',
    many: 'Listed more than once',
    nocert: 'Certificate not listed',
    late: 'Certificate too late',
  };
  L.ratingState = (entry, boat, race, now) => {
    const deadline = L.toMs(race.ratingBy),
      passed = !isNaN(deadline) && now >= deadline,
      at = passed ? deadline : now;
    if (entry.lock) return { ...entry.lock, passed: true, locked: true };
    const cert = L.latest(entry.certs, at)?.v || 'primary',
      r = L.latest(boat?.ratings, at);
    if (L.byList) {
      const tcc = passed ? null : L.listed(boat, entry.cls, cert),
        st = passed ? entry.look?.st : boat?.list?.st;
      return { tcc, cert, passed, locked: false, deadline, st: tcc != null ? 'ok' : st === 'ok' ? 'nocert' : st || '' };
    }
    return { tcc: (cert === 'secondary' ? r?.s : r?.p) ?? null, cert, passed, locked: false, deadline };
  };
  L.certState = (entry, boat, race, now) => {
    const deadline = L.toMs(race.ratingBy),
      said = L.latest(entry.certs, isNaN(deadline) ? now : Math.min(deadline, now));
    const has2 =
        L.byList && L.isYtc(entry.cls)
          ? false
          : L.byList && boat?.list?.st === 'ok'
            ? !!boat.list.s
            : L.latest(boat?.ratings, now)?.s != null,
      late = (entry.certs || []).some(c => c.at > deadline);
    return { v: said?.v || null, needed: has2, done: !!said || !has2, passed: now >= deadline, late };
  };
  /* Declarations stay open, also after the start, until a set cut-off passes or the race office closes them. */
  L.declOpen = (race, now) => !race.declClosed && !(L.toMs(race.declBy) <= now);
  L.declText = race => (race.declClosed ? 'Closed' : race.declBy ? L.fDT(race.declBy) : 'No cut-off');
  /* Crew lists: due on a weekday before the start, unless the race has its own time or the season does not collect them. */
  L.CREW_DUE = { day: 4, time: '12:00' };
  L.crewBy = (season, race) => {
    const c = season?.crew || L.CREW_DUE;
    if (c.off) return '';
    if (race.crewBy) return race.crewBy;
    const dow = new Date(race.date + 'T00:00:00Z').getUTCDay();
    return isNaN(dow) ? '' : L.shiftDays(race.date, -((dow - c.day + 7) % 7 || 7)) + 'T' + c.time;
  };
  L.dueBy = (season, race) => L.crewBy({ crew: { ...L.CREW_DUE, ...season?.crew, off: false } }, race); // when a skipper says whether they will start
  L.crewShut = race => L.toMs(race.date + 'T' + (race.time || '23:59')); // from the start, only the race office changes a crew list
  L.crewReady = p =>
    !!p &&
    ['name', 'mobile', 'shoreName', 'shorePhone'].every(k => String(p[k] || '').trim()) &&
    (p.age === 'over' || (p.age === 'under' && !!p.dob));
  L.entryStatus = { pending: 'Awaiting review', accepted: 'Accepted', withdrawn: 'Withdrawn', rejected: 'Declined' };
  L.active = e => e.status === 'accepted' || e.status === 'pending';
  L.feeCapped = (season, cat, races) => {
    const f = season?.fees || {};
    return (
      cat !== 'block' &&
      cat !== 'sponsor' &&
      f.block > 0 &&
      races.reduce((t, r) => t + ((r.fee ?? (r.series === 'O' ? f.offshore : f.coastal)) || 0), 0) >= f.block
    );
  };
  L.feeDue = (season, cat, races) => {
    const f = season?.fees || {};
    if (cat === 'block') return f.block || 0;
    if (cat === 'sponsor') return f.sponsor || 0;
    // a cancelled race is still charged: the fee is due once entered. Paying per race never costs more than the block entry for the season.
    const sum = races.reduce((t, r) => t + ((r.fee ?? (r.series === 'O' ? f.offshore : f.coastal)) || 0), 0);
    return f.block > 0 ? Math.min(sum, f.block) : sum;
  };
  L.money = (n, cur) =>
    new Intl.NumberFormat('en-IE', {
      style: 'currency',
      currency: cur || 'EUR',
      minimumFractionDigits: n % 1 ? 2 : 0,
    }).format(n || 0);

  /* ---------- CSV ---------- */
  L.parseCSV = text => {
    const rows = [];
    let row = [],
      cell = '',
      q = false;
    const first = text.slice(0, text.indexOf('\n') + 1 || undefined);
    const sep =
      (first.match(/\t/g) || []).length > (first.match(/,/g) || []).length
        ? '\t'
        : (first.match(/;/g) || []).length > (first.match(/,/g) || []).length
          ? ';'
          : ',';
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') {
          if (text[i + 1] === '"') {
            cell += '"';
            i++;
          } else q = false;
        } else cell += c;
      } else if (c === '"') q = true;
      else if (c === sep) {
        row.push(cell.trim());
        cell = '';
      } else if (c === '\n') {
        row.push(cell.trim());
        rows.push(row);
        row = [];
        cell = '';
      } else if (c !== '\r') cell += c;
    }
    if (cell || row.length) {
      row.push(cell.trim());
      rows.push(row);
    }
    return rows.filter((r, i) => r.some(Boolean) && !(i && r[0].startsWith(';')));
  };
  /* A cell that starts like a formula is quoted with ' so a spreadsheet never runs it. */
  L.csv = rows =>
    rows
      .map(r =>
        r
          .map(v => {
            let s = String(v ?? '');
            if (/^[=+@\t]|^-(?!\d)/.test(s)) s = "'" + s;
            return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
          })
          .join(','),
      )
      .join('\r\n') + '\r\n';

  /* ---------- Sailwave ---------- */
  const COL = {
    rank: ['rank', 'place', 'pos'],
    fleet: ['fleet', 'class'],
    boat: ['boat', 'boatname', 'yacht'],
    sail: ['sailno', 'sailnumber', 'sail'],
    design: ['type', 'division', 'design', 'model'],
    club: ['club', 'clubname'],
    skipper: ['skipperowner', 'helmname', 'helm', 'skipper', 'owner', 'name'],
    rating: ['ratingatstart', 'rating', 'tcc', 'racerating', 'irc'],
    rating2: ['secondarytcc', 'secondaryrating', 'tcc2'],
    race: ['raceno', 'race', 'racenumber'],
    points: ['points', 'nett'],
  };
  const key = s =>
    String(s || '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
  L.columns = heads => {
    const k = heads.map(key),
      o = {};
    for (const f in COL) {
      for (const n of COL[f]) {
        const i = k.indexOf(n);
        if (i >= 0) {
          o[f] = i;
          break;
        }
      }
    }
    return o;
  };
  const MON = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
  L.findDate = s => {
    let m = /(\d{1,2})[\/.](\d{1,2})[\/.](\d{4})/.exec(s);
    if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    m = /(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3})[a-z]*\s+(\d{4})/i.exec(s);
    const i = m ? MON.indexOf(m[2].toLowerCase()) : -1;
    return i < 0 ? '' : `${m[3]}-${String(i + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  };
  const clean = s =>
    String(s || '')
      .replace(/\u00a0|¬/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const cellsOf = tr =>
    [...tr.children].map(td => {
      const c = td.cloneNode(true);
      c.querySelectorAll('br').forEach(b => b.replaceWith(' '));
      return clean(c.textContent);
    });
  const tableOf = t => {
    const trs = [...t.querySelectorAll('tr')],
      head = trs.find(r => r.querySelector('th'));
    return {
      cols: head ? cellsOf(head) : [],
      rows: trs.filter(r => r !== head && r.querySelector('td')).map(r => ({ c: cellsOf(r) })),
    };
  };
  /* Published Sailwave page: a summary table per class, then a race table per class. */
  L.parseSailwaveHTML = text => {
    const doc = new DOMParser().parseFromString(text, 'text/html'),
      out = { kind: 'page', title: '', note: '', races: [], standings: [] };
    out.title = [...doc.querySelectorAll('h1')].map(x => clean(x.textContent)).find(Boolean) || clean(doc.title);
    out.note = clean(doc.querySelector('h3.seriestitle')?.textContent);
    const byRace = new Map();
    for (const t of doc.querySelectorAll('table.summarytable, table.racetable')) {
      let title = '',
        caption = '';
      for (let p = t.previousElementSibling; p; p = p.previousElementSibling) {
        if (p.classList.contains('caption')) caption = caption || clean(p.textContent);
        else if (/^H\d$/.test(p.tagName)) {
          title = clean(p.textContent);
          break;
        } else if (p.tagName === 'TABLE') break;
      }
      const tb = { ...tableOf(t), caption };
      if (t.classList.contains('summarytable')) out.standings.push({ title, ...tb });
      else {
        const label = title.split(' - ')[0].trim(),
          id = L.raceKey(label) || label;
        if (!byRace.has(id)) {
          byRace.set(id, { label, key: L.raceKey(label), date: L.findDate(title), tables: [] });
          out.races.push(byRace.get(id));
        }
        byRace.get(id).tables.push({ title: (title.split(' - ')[1] || 'All boats').trim(), ...tb });
      }
    }
    return out;
  };
  L.parseSailwaveCSV = text => {
    const all = L.parseCSV(text),
      cols = all[0] || [],
      ix = L.columns(cols),
      body = all.slice(1).map(r => cols.map((_, i) => r[i] || ''));
    const out = { kind: '', title: '', note: '', races: [], standings: [], rows: body, cols, ix };
    if (ix.sail == null) return out;
    const NAMES = {
      rank: 'Rank',
      fleet: 'Fleet',
      boat: 'Boat',
      sail: 'Sail No.',
      design: 'Type',
      club: 'Club',
      skipper: 'Skipper/Owner',
      rating: 'Rating at start',
    };
    const shown = cols.map((c, i) => i).filter(i => i !== ix.race),
      heads = shown.map(
        i => NAMES[Object.keys(NAMES).find(k => ix[k] === i)] || cols[i].charAt(0).toUpperCase() + cols[i].slice(1),
      );
    const split = rows => {
      // one table per class, or one in all
      const g = new Map();
      for (const r of rows) {
        const k = (ix.fleet != null && r[ix.fleet]) || 'All boats';
        if (!g.has(k)) g.set(k, []);
        g.get(k).push({ c: shown.map(i => r[i]) });
      }
      return [...g].map(([title, rows]) => ({ title, caption: '', cols: heads, rows }));
    };
    if (ix.race != null) {
      out.kind = 'race';
      let last = '';
      const g = new Map();
      for (const r of body) {
        last = r[ix.race] || last;
        if (!g.has(last)) g.set(last, []);
        g.get(last).push(r);
      }
      for (const [k, rows] of g)
        out.races.push({ label: 'Race ' + k, key: L.raceKey(k), no: L.raceNo(k), date: '', tables: split(rows) });
    } else if (cols.some(c => /^r\d+$/i.test(c.trim())) || cols.some(c => key(c) === 'nett')) {
      out.kind = 'series';
      out.standings = split(body);
    } else out.kind = 'boats';
    return out;
  };
  L.parseSailwave = (text, name) => (/<table|<html/i.test(text) ? L.parseSailwaveHTML(text) : L.parseSailwaveCSV(text));
  /* Every distinct boat in a parsed file, with each rating seen for it. */
  L.boatsIn = parsed => {
    const m = new Map(),
      add = (cols, rows) => {
        const ix = L.columns(cols);
        if (ix.sail == null) return;
        for (const { c } of rows) {
          const sail = c[ix.sail],
            k = L.normSail(sail);
          if (!k) continue;
          const b = m.get(k) || {
            key: k,
            sail,
            name: '',
            design: '',
            club: '',
            skipper: '',
            fleet: '',
            rating: null,
            rating2: null,
          };
          m.set(k, b);
          for (const [f, i] of [
            ['name', ix.boat],
            ['design', ix.design],
            ['club', ix.club],
            ['skipper', ix.skipper],
            ['fleet', ix.fleet],
          ])
            if (!b[f] && i != null) b[f] = c[i] || '';
          if (b.rating == null && ix.rating != null) b.rating = L.num(c[ix.rating]);
          if (b.rating2 == null && ix.rating2 != null) b.rating2 = L.num(c[ix.rating2]);
        }
      };
    if (parsed.kind === 'boats')
      add(
        parsed.cols,
        parsed.rows.map(c => ({ c })),
      );
    parsed.standings.forEach(t => add(t.cols, t.rows));
    parsed.races.forEach(r => r.tables.forEach(t => add(t.cols, t.rows)));
    return [...m.values()];
  };
  L.decode = buf => {
    // Sailwave pages declare ISO-8859-1; other files are usually UTF-8
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch {
      return new TextDecoder('windows-1252').decode(buf);
    }
  };
}
if (typeof module !== 'undefined') module.exports = L;
