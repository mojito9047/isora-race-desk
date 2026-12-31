/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// ISORA's rules, and the readers for the files the race office brings in, as plain functions on one object, Rules.
//
// Nothing here touches the page, the saved data or the network: every function works only from what it is given.
// That is why the tests can load this file by itself, and why this is the first file to read when you want to know
// how the race desk decides something. docs/RULES.md says the same rules in plain words.
//
// The sections, in order:
// - Time: deadlines are typed as Irish/UK clock time and compared as moments.
// - Small helpers: comparing records, making ids, tidying sail numbers and race codes.
// - Entry rules: ratings, certificates, declarations, crew list deadlines and fees.
// - CSV: reading and writing spreadsheet files.
// - Sailwave: reading the results pages and files that ISORA's scoring program makes.
//
// Words used throughout: a "race", "boat", "entry" and "season" are the saved records described in docs/RECORDS.md.
// "tcc" is a rating (the number a boat's elapsed time is multiplied by). "ms" is a moment as a count of
// milliseconds since 1970, which is what JavaScript's Date.now() gives. "local" is a clock time as text,
// "2027-04-17T09:00".
//
// Some of these rules exist a second time in PHP, because the server has to apply them itself and must not trust
// the page. When one changes, change the other:
// - Rules.crewReady and ready() in host/inc/crew.php, Rules.crewShut and started() there
// - Rules.crewBy and crewBy() in host/inc/entrymail.php
// - Rules.latest and latest(), Rules.declOpen and signingClosed(), Rules.staysOut and starting(), in
//   host/inc/raceday.php
// - Rules.listed, Rules.ircClass, Rules.ratingState (raceRating() there) and the functions of the same purpose in
//   host/inc/ratings.php
// - Rules.feeDue and feesOf() in host/inc/pay.php

const Rules = {};
{
  const TIME_ZONE = 'Europe/Dublin';
  // Lengths of time in ms, the unit in which moments are compared.
  Rules.HOUR = 60 * 60 * 1000;
  Rules.DAY = 24 * Rules.HOUR;
  const MINUTE = 60 * 1000;

  // ---------- Time ----------
  // A deadline is saved as the clock time somebody typed ("2027-04-10T09:00") and always means Irish/UK time,
  // wherever the reader's own computer is. To compare deadlines they are first turned into moments (ms).
  //
  // How far Irish/UK clocks are ahead of UTC at a moment, in ms: nothing in winter, one hour in summer. JavaScript
  // has no direct way to ask, so this writes the moment out as an Irish clock time, reads that back as if it were
  // UTC, and takes the difference.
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
  // Turns a saved clock time into a moment. A date with no time means midnight. Gives NaN ("not a number") for
  // anything that is not a date, so an empty deadline is never earlier or later than now: every comparison with NaN
  // is false.
  Rules.toMs = local => {
    const match = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d))?$/.exec(local || '');
    if (!match) return NaN;
    // The offset depends on the moment, and the moment on the offset. So guess with the offset at the same UTC
    // time, then work the offset out again at the guess. The second one is right even near a clock change.
    const utc = Date.UTC(+match[1], match[2] - 1, +match[3], +(match[4] || 0), +(match[5] || 0));
    let guess = utc - offset(utc);
    return utc - offset(guess);
  };
  // The other way round: a moment as Irish/UK clock time, "2027-04-10T09:00".
  Rules.toLocal = ms => new Date(ms + offset(ms)).toISOString().slice(0, 16);
  // A clock time so many hours later (or earlier, when hoursBy is negative). Worked out on the clock face, not on
  // real time, so "168 hours before a 09:00 start" is 09:00 a week earlier even when the clocks changed in between.
  Rules.shiftHours = (local, hoursBy) => {
    const moment = new Date(local + ':00Z');
    return isNaN(moment) ? '' : new Date(+moment + hoursBy * Rules.HOUR).toISOString().slice(0, 16);
  };
  // A date ("2027-04-10") so many days later or earlier.
  Rules.shiftDays = (date, days) => {
    const day = new Date(date + 'T00:00:00Z');
    day.setUTCDate(day.getUTCDate() + days);
    return day.toISOString().slice(0, 10);
  };
  // The three ways dates are shown to people, all in Irish/UK time: "Sat 10 Apr", "Sat 10 Apr 2027" and "Sat 10 Apr
  // 09:00".
  const fmt = options => new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, ...options });
  const FORMAT = {
    day: fmt({ weekday: 'short', day: 'numeric', month: 'short' }),
    full: fmt({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }),
    dt: fmt({ weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
  };
  // A saved date as "Sat 10 Apr".
  Rules.fDay = value => {
    const ms = Rules.toMs(value);
    return isNaN(ms) ? 'Date to be set' : FORMAT.day.format(ms).replace(',', '');
  };
  // A saved date as "Sat 10 Apr 2027".
  Rules.fFull = value => {
    const ms = Rules.toMs(value);
    return isNaN(ms) ? 'Date to be set' : FORMAT.full.format(ms).replace(',', '');
  };
  // The day of a moment as "Sat 10 Apr 2027".
  Rules.fOn = ms => Rules.fFull(Rules.toLocal(ms).slice(0, 10));
  // A date and time as "Sat 10 Apr 09:00". Takes a saved clock time or a moment.
  Rules.fDT = value => {
    const ms = typeof value === 'number' ? value : Rules.toMs(value);
    return isNaN(ms) ? 'Not set' : FORMAT.dt.format(ms).replace(',', '');
  };
  // How far off a moment is, in words: "in 3 days", "in 5 h", "20 min ago". Days from two days upwards, hours from
  // one hour, otherwise minutes.
  Rules.until = (ms, now) => {
    const duration = Math.abs(ms - now);
    const amount =
      duration >= 2 * Rules.DAY
        ? Math.round(duration / Rules.DAY) + ' days'
        : duration >= Rules.HOUR
          ? Math.max(1, Math.round(duration / Rules.HOUR)) + ' h'
          : Math.max(1, Math.round(duration / MINUTE)) + ' min';
    return ms > now ? 'in ' + amount : amount + ' ago';
  };

  // ---------- Small helpers ----------
  // Writes a value as text in one fixed way: like JSON, but with an object's fields in alphabetical order and
  // missing fields left out. Two records with the same content always give the same text, whatever order their
  // fields were filled in, so canon(a) === canon(b) asks "is anything different?". Used to avoid saving or
  // publishing something that has not changed.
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
  // Makes a safe name for ids and addresses: lower case, no accents, and a dash for everything else ("Pwllheli –
  // Dún Laoghaire" becomes "pwllheli-dun-laoghaire"). Never empty.
  Rules.slug = text =>
    String(text)
      .toLowerCase()
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'x';
  // A random id of eight letters and digits for a new record.
  Rules.uid = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => (byte % 36).toString(36)).join('');
  // A sail number for comparing: capitals and digits only, so "IRL 1234" and "irl-1234" are the same boat.
  Rules.normSail = text =>
    String(text || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
  // IRC Class 0 starts at the first of these ratings, Class 1 at the second, and Class 2 is everything below. These
  // are used when the season does not set its own two numbers.
  Rules.BANDS = [1.07, 1.01];
  // The season's own two numbers if they make sense (two of them, the first higher), otherwise the usual ones.
  Rules.bands = season => {
    const bands = (season?.bands || []).map(Number);
    return bands.length === 2 && bands[0] > bands[1] && bands[1] > 0 ? bands : Rules.BANDS;
  };
  // Which IRC class a boat is in for a race, from its entry class (cls) and the rating used for that race. Gives ""
  // for a YTC boat, which has no IRC class, and null for an IRC boat whose rating is not known yet; the pages show
  // the two differently. host/inc/ratings.php holds the same rule for the server.
  Rules.ircClass = (season, cls, tcc) =>
    /^YTC/i.test(cls || '')
      ? ''
      : tcc == null
        ? null
        : 'IRC Class ' + (tcc >= Rules.bands(season)[0] ? 0 : tcc >= Rules.bands(season)[1] ? 1 : 2);
  // Reads a typed number, with a point or a comma for the decimals. Null when there is no number.
  Rules.num = value => {
    const number = parseFloat(String(value ?? '').replace(',', '.'));
    return isFinite(number) ? number : null;
  };
  // A rating as it is written on a certificate, always with three decimals: "1.012".
  Rules.tcc = number => (number == null ? '' : Number(number).toFixed(3));
  // Whether two names are the same apart from capitals, accents and punctuation.
  Rules.sameName = (one, other) => Rules.slug(one) === Rules.slug(other);

  // Race codes. ISORA writes the same race several ways: "06O1" in the schedule, "Race 6O1" in Sailwave, sometimes
  // with a zero where the letter O belongs. raceKey turns them all into one form, so an imported result finds its
  // race: '06O1' gives '6O1', 'Race 8O3' gives '8O3', '1407' gives '14O7' and '13O6 K2Q' gives '13O6'. The parts
  // are the race's number, its series (CI Irish coastal, CW Welsh coastal, O offshore) and its number within the
  // series. Gives '' when the text is not a race code.
  Rules.raceKey = text => {
    const match = /^\s*(?:race\s*)?0*(\d{1,2})\s*(CI|CW|O|0)\s*(\d+)/i.exec(String(text || ''));
    return match ? +match[1] + match[2].toUpperCase().replace('0', 'O') + +match[3] : '';
  };
  // Only the race's number, from "Race 8", "R8" or "08O3". Null when there is none.
  Rules.raceNo = text => {
    const match = /^\s*(?:race\s*|r)?0*(\d{1,2})/i.exec(String(text || ''));
    return match ? +match[1] : null;
  };

  // ---------- Entry rules ----------
  // When a race starts, as a moment. A race without a time counts from midnight. That is the earliest it can be,
  // so a finish can always be declared. Where being too early would shut people out, such as changing a crew list
  // (Rules.crewShut), it counts as 23:59 instead.
  Rules.start = race => Rules.toMs(race.date + 'T' + (race.time || '00:00'));
  // Certificate choices and typed ratings are kept as a list of everything that was ever said, each with the moment
  // it was said (at). This finds the one that counted at a given moment: the last one said by then.
  Rules.latest = (list, ms) =>
    (list || [])
      .filter(x => x.at <= ms)
      .sort((a, b) => a.at - b.at)
      .pop() || null;
  // Where a race's rating comes from. There are two ways, and byList says which one is in use:
  // - true: the server looks ratings up. A race uses what the published IRC or YTC list says at the rating
  //   deadline, and a rating the owner typed is only for information. The server's newest look-up is kept on the
  //   boat, as boat.list. host/ratings.js switches this on, so it is on in every real
  //   installation.
  // - false: nothing can look ratings up. The rating that counts is the last one typed at or before the deadline.
  Rules.byList = false;
  // Whether an entry class is YTC, which has its own rating list.
  Rules.isYtc = cls => /^\s*YTC/i.test(cls || '');
  // The boat's rating on the published list as last looked up, for its entry class and one of its two certificates
  // ('primary' or 'secondary'). Null when the boat was not found, or was looked up on the other list.
  // boat.list is { st, k, p, s }: st is 'ok' when found, k says which list ('irc' or 'ytc'), p and s are the
  // primary and secondary certificates, each with tcc and, for sailing without a spinnaker, nsp.
  Rules.listed = (boat, cls, cert) => {
    const onList = boat?.list,
      row =
        onList?.st === 'ok' && onList.k === (Rules.isYtc(cls) ? 'ytc' : 'irc')
          ? onList[cert === 'secondary' ? 's' : 'p']
          : null;
    // An IRC certificate carries two ratings. Non-Spinnaker entries use the second one.
    return row ? ((/non[\s-]*spin|white\s*sail/i.test(cls) ? row.nsp : row.tcc) ?? null) : null;
  };
  // What the race office reads when a boat could not be matched to the list. The keys are the codes the server
  // saves.
  Rules.LOOK = {
    none: 'Not on the list',
    check: 'No exact match',
    many: 'Listed more than once',
    nocert: 'Certificate not listed',
    late: 'Certificate too late',
  };
  // The rating and certificate one entry uses in one race, as things stand now. This is the centre of the rating
  // rule, and both the race office and the owner's pages use it.
  // Gives { tcc, cert, passed, locked, deadline, st }: the rating (null when not known), 'primary' or 'secondary',
  // whether the rating deadline has passed, whether the rating is fixed, the deadline, and, with byList, how the
  // look-up went ('ok' or a key of Rules.LOOK).
  Rules.ratingState = (entry, boat, race, now) => {
    const deadline = Rules.toMs(race.ratingBy),
      passed = !isNaN(deadline) && now >= deadline,
      at = passed ? deadline : now;
    // Fixed, by the server at the deadline or by the race office. The server may still look its own up again
    // until the race is sailed, if the boat or the deadline is corrected (lookUpEntry in host/inc/ratings.php).
    if (entry.lock) return { ...entry.lock, passed: true, locked: true };
    // The certificate the owner last chose by the deadline. No choice means the primary one.
    const cert = Rules.latest(entry.certs, at)?.v || 'primary',
      rating = Rules.latest(boat?.ratings, at);
    if (Rules.byList) {
      // Before the deadline: today's list, which can still change. After it, and not yet fixed: no rating is given,
      // only what the server found (entry.look), because today's list may already differ from the one that counts.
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
  // Whether an entry still needs the owner to say which certificate applies.
  // Gives { v, needed, done, passed, late }: the choice made (null for none), whether there is a choice to make,
  // whether it is settled, whether the deadline has passed, and whether a choice was made after the deadline (which
  // does not count).
  Rules.certState = (entry, boat, race, now) => {
    const deadline = Rules.toMs(race.ratingBy),
      said = Rules.latest(entry.certs, isNaN(deadline) ? now : Math.min(deadline, now));
    // Only a boat with a secondary certificate has a choice. With byList the published list says so, and a YTC boat
    // never has one; otherwise it is what the owner typed.
    const has2 =
        Rules.byList && Rules.isYtc(entry.cls)
          ? false
          : Rules.byList && boat?.list?.st === 'ok'
            ? !!boat.list.s
            : Rules.latest(boat?.ratings, now)?.s != null,
      late = (entry.certs || []).some(choice => choice.at > deadline);
    return { v: said?.v || null, needed: has2, done: !!said || !has2, passed: now >= deadline, late };
  };
  // Whether the start declaration can still be signed. It stays open, also after the start, until the race office
  // closes it or the race's own cut-off (declBy) passes. With no cut-off toMs gives NaN, and NaN <= now is false,
  // so the declaration stays open.
  Rules.declOpen = (race, now) => !race.declClosed && !(Rules.toMs(race.declBy) <= now);
  // The same, in words for the race's list of deadlines.
  Rules.declText = race => (race.declClosed ? 'Closed' : race.declBy ? Rules.fDT(race.declBy) : 'No cut-off');
  // Crew lists are due by default at 12:00 on the Thursday (day 4, counting Sunday as 0) before the race.
  Rules.CREW_DUE = { day: 4, time: '12:00' };
  // The moment a race's deadlines are counted from: its start, or 09:00 for a race with no start time yet.
  Rules.raceStart = race => race.date + 'T' + (race.time || '09:00');
  // When a race's crew list is due, as a clock time: '' when the season does not collect crew lists, the race's own
  // time if it has one, else what the season says: so many hours before the start, or a weekday and time before it.
  Rules.crewBy = (season, race) => {
    const col = season?.crew || Rules.CREW_DUE;
    if (col.off) return '';
    if (race.crewBy) return race.crewBy;
    if (col.hours != null) return Rules.shiftHours(Rules.raceStart(race), -col.hours);
    // Count back from the race's weekday to the wanted one. If the race is on that weekday itself, go back a whole
    // week.
    const dow = new Date(race.date + 'T00:00:00Z').getUTCDay();
    return isNaN(dow) ? '' : Rules.shiftDays(race.date, -((dow - col.day + 7) % 7 || 7)) + 'T' + col.time;
  };
  // When an owner should have said whether the boat is going to start. The same moment as the crew list, also in a
  // season that does not collect crew lists.
  Rules.dueBy = (season, race) => Rules.crewBy({ crew: { ...Rules.CREW_DUE, ...season?.crew, off: false } }, race);
  // From this moment only the race office can change a crew list: the start or, for a race without a time, the end
  // of the day.
  Rules.crewShut = race => Rules.toMs(race.date + 'T' + (race.time || '23:59'));
  // Whether a person's details are complete enough to sail: a name, a mobile, a contact ashore with a phone, and
  // their age group, with a date of birth for anyone under 25.
  Rules.crewReady = person =>
    !!person &&
    ['name', 'mobile', 'shoreName', 'shorePhone'].every(field => String(person[field] || '').trim()) &&
    (person.age === 'over' || (person.age === 'under' && !!person.dob));
  // The four states of an entry, and how each is shown.
  Rules.entryStatus = {
    pending: 'Awaiting review',
    accepted: 'Accepted',
    withdrawn: 'Withdrawn',
    rejected: 'Declined',
  };
  // Whether a boat stays out of a race: it was said that it would not start, and no finish or retirement shows that it
  // did after all. day is its race day record, if it has one.
  Rules.staysOut = day => day?.start?.v === 'no' && !day.finish && !day.retired;
  // Whether an entry still counts: not withdrawn and not declined.
  Rules.active = entry => entry.status === 'accepted' || entry.status === 'pending';
  // Whether an entry on a public list still waits under Submissions, so that nobody has checked it. The race office's
  // own records have no such entries.
  Rules.waiting = entry => entry.status === 'waiting';
  // What the races cost when each is paid for on its own. A race's own fee (race.fee) comes before the season's fee for
  // its series.
  const raceFees = (season, races) =>
    races.reduce(
      (total, race) =>
        total + ((race.fee ?? (race.series === 'O' ? season?.fees?.offshore : season?.fees?.coastal)) || 0),
      0,
    );
  // Whether paying race by race has reached the price of a block entry, so that further races cost nothing more.
  // cat is how the boat pays ('block', 'sponsor', or anything else for per race) and races are the ones the boat is
  // entered in that season.
  Rules.feeCapped = (season, cat, races) => {
    const blockFee = season?.fees?.block;
    return cat !== 'block' && cat !== 'sponsor' && blockFee > 0 && raceFees(season, races) >= blockFee;
  };
  // What a boat owes for a season, before anything it has paid. A block or sponsor entry is one price for every
  // race. Otherwise the races are added up and never come to more than the block entry.
  Rules.feeDue = (season, cat, races) => {
    const fees = season?.fees || {};
    if (cat === 'block') return fees.block || 0;
    if (cat === 'sponsor') return fees.sponsor || 0;
    // A cancelled race is still charged: the fee is due once entered.
    const sum = raceFees(season, races);
    return fees.block > 0 ? Math.min(sum, fees.block) : sum;
  };
  // How much of what a boat still owes belongs to one race, when it pays race by race. What was paid counts for the
  // races in the order they were entered, so a race that was paid for stays paid when the boat enters another one.
  // races are the ones the boat is in, in that order, and place is where this one stands among them.
  Rules.raceOwes = (season, races, place, paid) => {
    const before = Rules.feeDue(season, 'single', races.slice(0, place)),
      withThis = Rules.feeDue(season, 'single', races.slice(0, place + 1));
    return Math.max(0, Math.round((withThis - Math.max(before, paid)) * 100) / 100);
  };
  // An amount with its currency: "€75", or "€75.50" when there are cents.
  Rules.money = (amount, cur) =>
    new Intl.NumberFormat('en-IE', {
      style: 'currency',
      currency: cur || 'EUR',
      minimumFractionDigits: amount % 1 ? 2 : 0,
    }).format(amount || 0);

  // ---------- CSV ----------
  // Reads a CSV file into rows of cells, with spaces around each cell removed. Written out here rather than taken
  // from a library, so that the app needs none.
  Rules.parseCSV = text => {
    const rows = [];
    let row = [],
      cell = '',
      quoted = false;
    // Spreadsheets save CSV with commas, semicolons or tabs, depending on the computer's language. Whichever is
    // most common in the first line is the separator.
    const first = text.slice(0, text.indexOf('\n') + 1 || undefined);
    const sep =
      (first.match(/\t/g) || []).length > (first.match(/,/g) || []).length
        ? '\t'
        : (first.match(/;/g) || []).length > (first.match(/,/g) || []).length
          ? ';'
          : ',';
    // Go through the text one character at a time. Inside quotation marks everything belongs to the cell, also
    // separators and line breaks, and two quotation marks together mean one.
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
    // A last line without a line break at its end.
    if (cell || row.length) {
      row.push(cell.trim());
      rows.push(row);
    }
    // Leave out empty rows, and rows after the heading that start with ";", which are comments.
    return rows.filter((row, i) => row.some(Boolean) && !(i && row[0].startsWith(';')));
  };
  // Writes rows as a CSV file. A cell that starts like a formula gets a ' in front, so that a spreadsheet shows it
  // and never runs it: names and notes in an export are typed by people the race office does not know.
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

  // ---------- Sailwave ----------
  // Sailwave is the program ISORA scores with. The race office brings its results in either as the web page
  // Sailwave publishes or as a CSV file. The columns differ from file to file, so they are found by their headings:
  // for each piece of information, the headings it may have, best first, written without spaces and capitals.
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
  // A heading in that form: "Sail No." becomes "sailno".
  const key = text =>
    String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
  // Finds which column holds what. Gives, for example, { rank: 0, boat: 2, sail: 3 }: the place of each known
  // column. Anything not in the file is left out.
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
  // Finds a date in a heading such as "Race 6O1 - 17/04/2027" or "17th April 2027" and gives it as "2027-04-17", or
  // ''.
  Rules.findDate = text => {
    let match = /(\d{1,2})[\/.](\d{1,2})[\/.](\d{4})/.exec(text);
    if (match) return `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
    match = /(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3})[a-z]*\s+(\d{4})/i.exec(text);
    const i = match ? MON.indexOf(match[2].toLowerCase()) : -1;
    return i < 0 ? '' : `${match[3]}-${String(i + 1).padStart(2, '0')}-${match[1].padStart(2, '0')}`;
  };
  // Text from a web page with all kinds of space made into single ordinary ones. Sailwave uses ¬ for a space that
  // may not break.
  const clean = text =>
    String(text || '')
      .replace(/\u00a0|¬/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  // The text of each cell in a row of a web page's table. A line break inside a cell becomes a space.
  const cellsOf = tableRow =>
    [...tableRow.children].map(cell => {
      const copy = cell.cloneNode(true);
      copy.querySelectorAll('br').forEach(lineBreak => lineBreak.replaceWith(' '));
      return clean(copy.textContent);
    });
  // A web page's table as { cols, rows }: its headings, and its rows as { c: [cells] }. This is the shape in which
  // results are saved.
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
  // Reads the page Sailwave publishes: a summary table for each class with the season's standings, then for each
  // race a table per class.
  // Gives { kind: 'page', title, note, races, standings }. Each race is { label, key, date, tables } and each table
  // { title, caption, cols, rows }. Nothing is saved here: the race office first sees what was found.
  Rules.parseSailwaveHTML = text => {
    const doc = new DOMParser().parseFromString(text, 'text/html'),
      out = { kind: 'page', title: '', note: '', races: [], standings: [] };
    out.title = [...doc.querySelectorAll('h1')].map(x => clean(x.textContent)).find(Boolean) || clean(doc.title);
    out.note = clean(doc.querySelector('h3.seriestitle')?.textContent);
    const byRace = new Map();
    for (const table of doc.querySelectorAll('table.summarytable, table.racetable')) {
      let title = '',
        caption = '';
      // Sailwave puts a table's title above it rather than inside it. Walk back from the table to the nearest
      // heading, noting the caption on the way, and stop at the table before.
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
        // A race's heading is "Race 6O1 - IRC Class 1": the race before the dash, the class after it. Tables of the
        // same race are collected under one race.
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
  // Reads a CSV file saved from Sailwave. It can be one of three kinds, told apart by its columns:
  // - 'race': has a race column, so it holds results race by race.
  // - 'series': has columns R1, R2 and so on, or nett points, so it holds the season's standings.
  // - 'boats': anything else with a sail number, taken as a list of boats.
  // kind is '' when there is no sail number column, so it is not a file the race desk can use.
  Rules.parseSailwaveCSV = text => {
    const all = Rules.parseCSV(text),
      cols = all[0] || [],
      index = Rules.columns(cols),
      body = all.slice(1).map(cells => cols.map((_, i) => cells[i] || ''));
    const out = { kind: '', title: '', note: '', races: [], standings: [], rows: body, cols, ix: index };
    if (index.sail == null) return out;
    // Show the known columns under the headings used on ISORA's results, and leave out the race column, because
    // each race gets its own table.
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
    // Rows as one table per class, or as one table when there is no class column.
    const split = rows => {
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
      // Sailwave writes the race only on the first row of each race. Rows below it belong to the same race.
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
  // Reads either kind of file, going by what is in it rather than by its name.
  Rules.parseSailwave = (text, name) =>
    /<table|<html/i.test(text) ? Rules.parseSailwaveHTML(text) : Rules.parseSailwaveCSV(text);
  // Every different boat in a file that was read, told apart by sail number, so that the race office can add the
  // ones it does not have yet. A boat appears in several tables; the first value found for each detail is kept.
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
  // Turns a file's bytes into text. Sailwave's pages use the older Windows letters, other files are usually UTF-8.
  // Try UTF-8 strictly, and fall back when it does not fit.
  Rules.decode = buf => {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch {
      return new TextDecoder('windows-1252').decode(buf);
    }
  };
}
// In a browser Rules is simply there for the files that follow. The tests load this file with require().
if (typeof module !== 'undefined') module.exports = Rules;
