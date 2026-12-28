/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* Pure rules and parsers: no page or storage access here, so another host can reuse this file as it is. */
const Rules = {};
{
  const TIME_ZONE = 'Europe/Dublin';

  /* ---------- time: deadlines are typed as Irish/UK local time and compared as instants ---------- */
  const offset = ms => {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-GB', {
        timeZone: TIME_ZONE,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
        .formatToParts(new Date(ms))
        .map(part => [part.type, part.value]),
    );
    return (
      Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) -
      Math.floor(ms / 1000) * 1000
    );
  };
  Rules.toMs = local => {
    // 'YYYY-MM-DDTHH:MM' in Irish/UK time -> epoch ms
    const match = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d))?$/.exec(local || '');
    if (!match) return NaN;
    const utc = Date.UTC(+match[1], match[2] - 1, +match[3], +(match[4] || 0), +(match[5] || 0));
    let guess = utc - offset(utc);
    return utc - offset(guess);
  };
  Rules.toLocal = ms => new Date(ms + offset(ms)).toISOString().slice(0, 16);
  Rules.shiftHours = (local, hoursBy) => {
    const moment = new Date(local + ':00Z');
    return isNaN(moment) ? '' : new Date(+moment + hoursBy * 36e5).toISOString().slice(0, 16);
  }; // same clock time across a clock change
  Rules.shiftDays = (date, days) => {
    const day = new Date(date + 'T00:00:00Z');
    day.setUTCDate(day.getUTCDate() + days);
    return day.toISOString().slice(0, 10);
  };
  const fmt = options => new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, ...options });
  const FORMAT = {
    day: fmt({ weekday: 'short', day: 'numeric', month: 'short' }),
    full: fmt({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }),
    dt: fmt({ weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
  };
  Rules.fDay = value => {
    const ms = Rules.toMs(value);
    return isNaN(ms) ? 'Date to be set' : FORMAT.day.format(ms).replace(',', '');
  };
  Rules.fFull = value => {
    const ms = Rules.toMs(value);
    return isNaN(ms) ? 'Date to be set' : FORMAT.full.format(ms).replace(',', '');
  };
  Rules.fDT = value => {
    const ms = typeof value === 'number' ? value : Rules.toMs(value);
    return isNaN(ms) ? 'Not set' : FORMAT.dt.format(ms).replace(',', '');
  };
  Rules.until = (ms, now) => {
    const duration = Math.abs(ms - now),
      day = 864e5;
    const amount =
      duration >= 2 * day
        ? Math.round(duration / day) + ' days'
        : duration >= 36e5
          ? Math.max(1, Math.round(duration / 36e5)) + ' h'
          : Math.max(1, Math.round(duration / 6e4)) + ' min';
    return ms > now ? 'in ' + amount : amount + ' ago';
  };

  /* ---------- small helpers ---------- */
  Rules.canon = value =>
    Array.isArray(value)
      ? '[' + value.map(Rules.canon).join(',') + ']'
      : value && typeof value === 'object'
        ? '{' +
          Object.keys(value)
            .filter(key => value[key] !== undefined)
            .sort()
            .map(key => JSON.stringify(key) + ':' + Rules.canon(value[key]))
            .join(',') +
          '}'
        : JSON.stringify(value ?? null);
  Rules.slug = text =>
    String(text)
      .toLowerCase()
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'x';
  Rules.uid = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => (byte % 36).toString(36)).join('');
  Rules.normSail = text =>
    String(text || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
  // IRC classes by rating: Class 0 from the first number, Class 1 from the second, Class 2 below. Set for each season.
  Rules.BANDS = [1.07, 1.01];
  Rules.bands = season => {
    const bands = (season?.bands || []).map(Number);
    return bands.length === 2 && bands[0] > bands[1] && bands[1] > 0 ? bands : Rules.BANDS;
  };
  Rules.ircClass = (season, cls, tcc) =>
    /^YTC/i.test(cls || '')
      ? ''
      : tcc == null
        ? null
        : 'IRC Class ' + (tcc >= Rules.bands(season)[0] ? 0 : tcc >= Rules.bands(season)[1] ? 1 : 2);
  Rules.num = value => {
    const number = parseFloat(String(value ?? '').replace(',', '.'));
    return isFinite(number) ? number : null;
  };
  Rules.tcc = number => (number == null ? '' : Number(number).toFixed(3));
  Rules.sameName = (one, other) => Rules.slug(one) === Rules.slug(other);

  /* '06O1', 'Race 8O3', '1407', '13O6 K2Q' -> '6O1', '8O3', '14O7', '13O6' */
  Rules.raceKey = text => {
    const match = /^\s*(?:race\s*)?0*(\d{1,2})\s*(CI|CW|O|0)\s*(\d+)/i.exec(String(text || ''));
    return match ? +match[1] + match[2].toUpperCase().replace('0', 'O') + +match[3] : '';
  };
  Rules.raceNo = text => {
    const match = /^\s*(?:race\s*|r)?0*(\d{1,2})/i.exec(String(text || ''));
    return match ? +match[1] : null;
  };

  /* ---------- entry rules ---------- */
  Rules.start = race => Rules.toMs(race.date + 'T' + (race.time || '00:00'));
  Rules.latest = (list, ms) =>
    (list || [])
      .filter(x => x.at <= ms)
      .sort((a, b) => a.at - b.at)
      .pop() || null;
  /* Where the host looks ratings up (Rules.byList), a race uses what the published IRC or YTC list says at the rating deadline, and
     what a skipper typed is only for information. What today's list says is on the boat, as "list". Elsewhere, the rating that
     counts is the last one typed at or before the deadline. */
  Rules.byList = false;
  Rules.isYtc = cls => /^\s*YTC/i.test(cls || '');
  Rules.listed = (boat, cls, cert) => {
    // the row's rating for this class, or null
    const onList = boat?.list,
      row =
        onList?.st === 'ok' && onList.k === (Rules.isYtc(cls) ? 'ytc' : 'irc')
          ? onList[cert === 'secondary' ? 's' : 'p']
          : null;
    return row ? ((/non[\s-]*spin|white\s*sail/i.test(cls) ? row.nsp : row.tcc) ?? null) : null;
  };
  Rules.LOOK = {
    none: 'Not on the list',
    check: 'No exact match',
    many: 'Listed more than once',
    nocert: 'Certificate not listed',
    late: 'Certificate too late',
  };
  Rules.ratingState = (entry, boat, race, now) => {
    const deadline = Rules.toMs(race.ratingBy),
      passed = !isNaN(deadline) && now >= deadline,
      at = passed ? deadline : now;
    if (entry.lock) return { ...entry.lock, passed: true, locked: true };
    const cert = Rules.latest(entry.certs, at)?.v || 'primary',
      rating = Rules.latest(boat?.ratings, at);
    if (Rules.byList) {
      const tcc = passed ? null : Rules.listed(boat, entry.cls, cert),
        status = passed ? entry.look?.st : boat?.list?.st;
      return {
        tcc,
        cert,
        passed,
        locked: false,
        deadline,
        st: tcc != null ? 'ok' : status === 'ok' ? 'nocert' : status || '',
      };
    }
    return { tcc: (cert === 'secondary' ? rating?.s : rating?.p) ?? null, cert, passed, locked: false, deadline };
  };
  Rules.certState = (entry, boat, race, now) => {
    const deadline = Rules.toMs(race.ratingBy),
      said = Rules.latest(entry.certs, isNaN(deadline) ? now : Math.min(deadline, now));
    const has2 =
        Rules.byList && Rules.isYtc(entry.cls)
          ? false
          : Rules.byList && boat?.list?.st === 'ok'
            ? !!boat.list.s
            : Rules.latest(boat?.ratings, now)?.s != null,
      late = (entry.certs || []).some(choice => choice.at > deadline);
    return { v: said?.v || null, needed: has2, done: !!said || !has2, passed: now >= deadline, late };
  };
  /* Declarations stay open, also after the start, until a set cut-off passes or the race office closes them. */
  Rules.declOpen = (race, now) => !race.declClosed && !(Rules.toMs(race.declBy) <= now);
  Rules.declText = race => (race.declClosed ? 'Closed' : race.declBy ? Rules.fDT(race.declBy) : 'No cut-off');
  /* Crew lists: due on a weekday before the start, unless the race has its own time or the season does not collect them. */
  Rules.CREW_DUE = { day: 4, time: '12:00' };
  Rules.crewBy = (season, race) => {
    const col = season?.crew || Rules.CREW_DUE;
    if (col.off) return '';
    if (race.crewBy) return race.crewBy;
    const dow = new Date(race.date + 'T00:00:00Z').getUTCDay();
    return isNaN(dow) ? '' : Rules.shiftDays(race.date, -((dow - col.day + 7) % 7 || 7)) + 'T' + col.time;
  };
  Rules.dueBy = (season, race) => Rules.crewBy({ crew: { ...Rules.CREW_DUE, ...season?.crew, off: false } }, race); // when a skipper says whether they will start
  Rules.crewShut = race => Rules.toMs(race.date + 'T' + (race.time || '23:59')); // from the start, only the race office changes a crew list
  Rules.crewReady = person =>
    !!person &&
    ['name', 'mobile', 'shoreName', 'shorePhone'].every(field => String(person[field] || '').trim()) &&
    (person.age === 'over' || (person.age === 'under' && !!person.dob));
  Rules.entryStatus = {
    pending: 'Awaiting review',
    accepted: 'Accepted',
    withdrawn: 'Withdrawn',
    rejected: 'Declined',
  };
  Rules.active = entry => entry.status === 'accepted' || entry.status === 'pending';
  Rules.feeCapped = (season, cat, races) => {
    const fees = season?.fees || {};
    return (
      cat !== 'block' &&
      cat !== 'sponsor' &&
      fees.block > 0 &&
      races.reduce(
        (total, race) => total + ((race.fee ?? (race.series === 'O' ? fees.offshore : fees.coastal)) || 0),
        0,
      ) >= fees.block
    );
  };
  Rules.feeDue = (season, cat, races) => {
    const fees = season?.fees || {};
    if (cat === 'block') return fees.block || 0;
    if (cat === 'sponsor') return fees.sponsor || 0;
    // a cancelled race is still charged: the fee is due once entered. Paying per race never costs more than the block entry for the season.
    const sum = races.reduce(
      (total, race) => total + ((race.fee ?? (race.series === 'O' ? fees.offshore : fees.coastal)) || 0),
      0,
    );
    return fees.block > 0 ? Math.min(sum, fees.block) : sum;
  };
  Rules.money = (amount, cur) =>
    new Intl.NumberFormat('en-IE', {
      style: 'currency',
      currency: cur || 'EUR',
      minimumFractionDigits: amount % 1 ? 2 : 0,
    }).format(amount || 0);

  /* ---------- CSV ---------- */
  Rules.parseCSV = text => {
    const rows = [];
    let row = [],
      cell = '',
      quoted = false;
    const first = text.slice(0, text.indexOf('\n') + 1 || undefined);
    const sep =
      (first.match(/\t/g) || []).length > (first.match(/,/g) || []).length
        ? '\t'
        : (first.match(/;/g) || []).length > (first.match(/,/g) || []).length
          ? ';'
          : ',';
    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if (quoted) {
        if (char === '"') {
          if (text[i + 1] === '"') {
            cell += '"';
            i++;
          } else quoted = false;
        } else cell += char;
      } else if (char === '"') quoted = true;
      else if (char === sep) {
        row.push(cell.trim());
        cell = '';
      } else if (char === '\n') {
        row.push(cell.trim());
        rows.push(row);
        row = [];
        cell = '';
      } else if (char !== '\r') cell += char;
    }
    if (cell || row.length) {
      row.push(cell.trim());
      rows.push(row);
    }
    return rows.filter((row, i) => row.some(Boolean) && !(i && row[0].startsWith(';')));
  };
  /* A cell that starts like a formula is quoted with ' so a spreadsheet never runs it. */
  Rules.csv = rows =>
    rows
      .map(row =>
        row
          .map(value => {
            let text = String(value ?? '');
            if (/^[=+@\t]|^-(?!\d)/.test(text)) text = "'" + text;
            return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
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
  const key = text =>
    String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
  Rules.columns = heads => {
    const headKeys = heads.map(key),
      columns = {};
    for (const field in COL) {
      for (const heading of COL[field]) {
        const i = headKeys.indexOf(heading);
        if (i >= 0) {
          columns[field] = i;
          break;
        }
      }
    }
    return columns;
  };
  const MON = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
  Rules.findDate = text => {
    let match = /(\d{1,2})[\/.](\d{1,2})[\/.](\d{4})/.exec(text);
    if (match) return `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
    match = /(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3})[a-z]*\s+(\d{4})/i.exec(text);
    const i = match ? MON.indexOf(match[2].toLowerCase()) : -1;
    return i < 0 ? '' : `${match[3]}-${String(i + 1).padStart(2, '0')}-${match[1].padStart(2, '0')}`;
  };
  const clean = text =>
    String(text || '')
      .replace(/\u00a0|¬/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const cellsOf = tableRow =>
    [...tableRow.children].map(cell => {
      const copy = cell.cloneNode(true);
      copy.querySelectorAll('br').forEach(lineBreak => lineBreak.replaceWith(' '));
      return clean(copy.textContent);
    });
  const tableOf = table => {
    const trs = [...table.querySelectorAll('tr')],
      head = trs.find(tableRow => tableRow.querySelector('th'));
    return {
      cols: head ? cellsOf(head) : [],
      rows: trs
        .filter(tableRow => tableRow !== head && tableRow.querySelector('td'))
        .map(tableRow => ({ c: cellsOf(tableRow) })),
    };
  };
  /* Published Sailwave page: a summary table per class, then a race table per class. */
  Rules.parseSailwaveHTML = text => {
    const doc = new DOMParser().parseFromString(text, 'text/html'),
      out = { kind: 'page', title: '', note: '', races: [], standings: [] };
    out.title = [...doc.querySelectorAll('h1')].map(x => clean(x.textContent)).find(Boolean) || clean(doc.title);
    out.note = clean(doc.querySelector('h3.seriestitle')?.textContent);
    const byRace = new Map();
    for (const table of doc.querySelectorAll('table.summarytable, table.racetable')) {
      let title = '',
        caption = '';
      for (let before = table.previousElementSibling; before; before = before.previousElementSibling) {
        if (before.classList.contains('caption')) caption = caption || clean(before.textContent);
        else if (/^H\d$/.test(before.tagName)) {
          title = clean(before.textContent);
          break;
        } else if (before.tagName === 'TABLE') break;
      }
      const parsedTable = { ...tableOf(table), caption };
      if (table.classList.contains('summarytable')) out.standings.push({ title, ...parsedTable });
      else {
        const label = title.split(' - ')[0].trim(),
          id = Rules.raceKey(label) || label;
        if (!byRace.has(id)) {
          byRace.set(id, { label, key: Rules.raceKey(label), date: Rules.findDate(title), tables: [] });
          out.races.push(byRace.get(id));
        }
        byRace.get(id).tables.push({ title: (title.split(' - ')[1] || 'All boats').trim(), ...parsedTable });
      }
    }
    return out;
  };
  Rules.parseSailwaveCSV = text => {
    const all = Rules.parseCSV(text),
      cols = all[0] || [],
      index = Rules.columns(cols),
      body = all.slice(1).map(cells => cols.map((_, i) => cells[i] || ''));
    const out = { kind: '', title: '', note: '', races: [], standings: [], rows: body, cols, ix: index };
    if (index.sail == null) return out;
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
    const shown = cols.map((col, i) => i).filter(i => i !== index.race),
      heads = shown.map(
        i =>
          NAMES[Object.keys(NAMES).find(key => index[key] === i)] || cols[i].charAt(0).toUpperCase() + cols[i].slice(1),
      );
    const split = rows => {
      // one table per class, or one in all
      const groups = new Map();
      for (const row of rows) {
        const groupName = (index.fleet != null && row[index.fleet]) || 'All boats';
        if (!groups.has(groupName)) groups.set(groupName, []);
        groups.get(groupName).push({ c: shown.map(i => row[i]) });
      }
      return [...groups].map(([title, rows]) => ({ title, caption: '', cols: heads, rows }));
    };
    if (index.race != null) {
      out.kind = 'race';
      let last = '';
      const groups = new Map();
      for (const cells of body) {
        last = cells[index.race] || last;
        if (!groups.has(last)) groups.set(last, []);
        groups.get(last).push(cells);
      }
      for (const [groupName, rows] of groups)
        out.races.push({
          label: 'Race ' + groupName,
          key: Rules.raceKey(groupName),
          no: Rules.raceNo(groupName),
          date: '',
          tables: split(rows),
        });
    } else if (cols.some(col => /^r\d+$/i.test(col.trim())) || cols.some(col => key(col) === 'nett')) {
      out.kind = 'series';
      out.standings = split(body);
    } else out.kind = 'boats';
    return out;
  };
  Rules.parseSailwave = (text, name) =>
    /<table|<html/i.test(text) ? Rules.parseSailwaveHTML(text) : Rules.parseSailwaveCSV(text);
  /* Every distinct boat in a parsed file, with each rating seen for it. */
  Rules.boatsIn = parsed => {
    const boats = new Map(),
      add = (cols, rows) => {
        const columns = Rules.columns(cols);
        if (columns.sail == null) return;
        for (const { c: cells } of rows) {
          const sail = cells[columns.sail],
            boatKey = Rules.normSail(sail);
          if (!boatKey) continue;
          const boat = boats.get(boatKey) || {
            key: boatKey,
            sail,
            name: '',
            design: '',
            club: '',
            skipper: '',
            fleet: '',
            rating: null,
            rating2: null,
          };
          boats.set(boatKey, boat);
          for (const [field, i] of [
            ['name', columns.boat],
            ['design', columns.design],
            ['club', columns.club],
            ['skipper', columns.skipper],
            ['fleet', columns.fleet],
          ])
            if (!boat[field] && i != null) boat[field] = cells[i] || '';
          if (boat.rating == null && columns.rating != null) boat.rating = Rules.num(cells[columns.rating]);
          if (boat.rating2 == null && columns.rating2 != null) boat.rating2 = Rules.num(cells[columns.rating2]);
        }
      };
    if (parsed.kind === 'boats')
      add(
        parsed.cols,
        parsed.rows.map(cells => ({ c: cells })),
      );
    parsed.standings.forEach(table => add(table.cols, table.rows));
    parsed.races.forEach(race => race.tables.forEach(table => add(table.cols, table.rows)));
    return [...boats.values()];
  };
  Rules.decode = buf => {
    // Sailwave pages declare ISO-8859-1; other files are usually UTF-8
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch {
      return new TextDecoder('windows-1252').decode(buf);
    }
  };
}
if (typeof module !== 'undefined') module.exports = Rules;
