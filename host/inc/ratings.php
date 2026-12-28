<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use PDOException;
use RuntimeException;
use stdClass;
use Throwable;

/**
 * Ratings from the published lists, the way the ISORA Race Office extension does it: IRC from the published IRC list, YTC from
 * the YTC sheet. The lists are read once a day, and again as soon as a race's rating deadline has passed.
 *
 * A race uses the first copy of the list read at or after its deadline. A certificate issued after the deadline date
 * does not count: the boat keeps the one it had in the last copy read before the deadline.
 *
 * Only a boat whose name and sail number both agree with one certificate gets a rating. Anything else is left for the
 * race office. A rating the race office has set is never changed here.
 *
 * On a boat, "list" is what today's lists say. On an entry, "look" is what was found for its race, and "lock" is the
 * rating the race uses: "by" is 'list', or 'office' for an override. ('deadline' is from before the lists were used.)
 */
trait Ratings
{
    private const LISTS = [
        'irc' => ['name' => 'IRC', 'url' => 'https://www.topyacht.com.au/rorc/data/ClubListing.csv', 'sail' => 'Sail No', 'tcc' => 'TCC', 'nsp' => 'Non Spi TCC', 'no' => 'Cert No', 'scale' => 1],
        // YTC numbers are published as 902 where the results use 0.902
        'ytc' => ['name' => 'YTC', 'url' => 'https://docs.google.com/spreadsheets/d/1Se2j64wyx_61Ux8GB08i4gK1M2TezDe8uhZQtZhhtkQ/export?format=csv', 'sail' => 'Sail Number', 'tcc' => 'YTC', 'nsp' => 'YTC White Sail', 'no' => 'EntryID', 'scale' => 1000],
    ];
    private const LIST_MIN = 100; // fewer boats than this means the list is broken, so it is not used
    private const LIST_DAY = 86400000;
    private const LIST_KEEP = 60 * 86400000;

    /** Where to read one rating list from: the settings' own address if given, else the published one. */
    private function listUrl(string $scheme): string
    {
        $url = trim((string) ($this->config['ratings'][$scheme] ?? self::LISTS[$scheme]['url']));
        // an ordinary Google Sheets link works too
        if (!str_contains($url, '/export') && preg_match('#^https://docs\.google\.com/spreadsheets/d/([\w-]+)#', $url, $m)) {
            $url = "https://docs.google.com/spreadsheets/d/$m[1]/export?format=csv" . (preg_match('/[#&?]gid=(\d+)/', $url, $g) ? "&gid=$g[1]" : '');
        }
        return $url;
    }

    /** Which list a class is rated on: 'ytc' or 'irc'. */
    private static function schemeOf(?string $class): string
    {
        return stripos(trim((string) $class), 'YTC') === 0 ? 'ytc' : 'irc';
    }

    /** Makes the rating list tables the first time they are needed. */
    private function listTable(): void
    {
        if ($this->q("SELECT v FROM {meta} WHERE k = 'ratenext'")->fetch()) {
            return;
        }
        $t = str_starts_with($this->config['dsn'], 'mysql') ? ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin' : '';
        $this->q("CREATE TABLE IF NOT EXISTS {lists} (scheme VARCHAR(8) NOT NULL, at BIGINT NOT NULL, hash CHAR(40) NOT NULL, src BIGINT NOT NULL, body MEDIUMTEXT, PRIMARY KEY (scheme, at))$t");
        try {
            $this->q("INSERT INTO {meta} (k, v) VALUES ('ratenext', 0)");
        } catch (PDOException) {
            // another request got there first
        }
    }

    /** Whether there is something to look up. Asked on every request, so it only reads one number. */
    public function ratingsDue(): bool
    {
        $v = $this->q("SELECT v FROM {meta} WHERE k = 'ratenext'")->fetchColumn();
        return $v === false || (int) $v <= $this->now();
    }

    /** After a change to boats, entries or races, look again at the next request. */
    private function ratingsSoon(): void
    {
        $this->q("UPDATE {meta} SET v = 0 WHERE k = 'ratenext'");
    }

    /**
     * Reads the lists if they are due, then fills in every rating that can be. Safe to call at any time and by anyone:
     * nothing happens unless something is due, and only one request does the work. $force is the race office asking.
     */
    public function ratingsRun(bool $force = false): array
    {
        $this->listTable();
        $now = $this->now();
        $claim = $now + 120000; // if this request dies, another may try after two minutes
        $got = $this->q("UPDATE {meta} SET v = ? WHERE k = 'ratenext'" . ($force ? '' : ' AND v <= ?'), $force ? [$claim] : [$claim, $now])->rowCount();
        if (!$got) {
            return ['ran' => false];
        }
        if (function_exists('set_time_limit')) {
            @set_time_limit(120);
        }
        $races = $this->all('races');
        $boats = $this->all('boats');
        $state = $this->doc('settings', 'ratings') ?? new stdClass();
        $next = $now + self::LIST_DAY;
        $wants = [];
        foreach ($boats as $b) {
            $wants[self::schemeOf($b->cls ?? '')] ??= 0;
        }
        foreach ($this->all('entries') as $e) {
            $r = $races[$e->raceId] ?? null;
            $by = $r && !empty($r->ratingBy) ? $this->irish($r->ratingBy) : null;
            if ($by === null || !in_array($e->status, ['accepted', 'pending'], true) || $r->status === 'cancelled' || $this->sailed($r) < $now - 30 * self::LIST_DAY) {
                continue;
            }
            $k = self::schemeOf($e->cls ?? '');
            $wants[$k] ??= 0;
            if ($by > $now) {
                $next = min($next, $by);
            } elseif (!isset($e->lock) || ($e->lock->by === 'deadline' && $this->sailed($r) > $now)) {
                $wants[$k] = max($wants[$k], $by);
            }
        }
        $wrong = [];
        foreach ($wants as $k => $by) {
            if ($this->listUrl($k) === '') {
                continue;
            }
            $st = $state->$k ??= new stdClass();
            $last = (int) $this->q('SELECT MAX(at) FROM {lists} WHERE scheme = ?', [$k])->fetchColumn();
            $fails = (int) ($st->fails ?? 0);
            $again = ($st->tried ?? 0) + min(12, 2 ** max(0, $fails - 1)) * 900000; // after a failure: 15 minutes, 30, an hour, 2, then every 3
            if ($force ? $now - $last > 60000 : (($now - $last >= self::LIST_DAY || $last < $by) && (!$fails || $now >= $again))) {
                try {
                    $this->readList($k, $now, $st);
                    $last = $now;
                    $fails = 0;
                    unset($st->error, $st->fails, $st->tried);
                } catch (Throwable $e) {
                    $st->error = mb_substr($e->getMessage(), 0, 200);
                    $st->fails = ++$fails;
                    $st->tried = $now;
                    $again = $now + min(12, 2 ** ($fails - 1)) * 900000;
                    error_log('ISORA Race Desk: the ' . self::LISTS[$k]['name'] . ' list could not be read: ' . $e->getMessage());
                }
            }
            if (isset($st->error)) {
                $wrong[] = self::LISTS[$k]['name'] . ': ' . $st->error;
            }
            $next = min($next, $fails ? $again : $last + self::LIST_DAY);
        }
        $n = $this->change(fn (int $rev) => $this->fillRatings($rev, $state, $now));
        // left alone if someone changed a boat, an entry or a race in the meantime
        $this->q("UPDATE {meta} SET v = ? WHERE k = 'ratenext' AND v = ?", [max($next, $now + 1000), $claim]);
        return ['ran' => true, 'ratings' => $n] + ($wrong ? ['wrong' => implode('. ', $wrong)] : []);
    }

    /** When the race starts, or the end of its day if it has no start time. */
    private function sailed(stdClass $r): int
    {
        return $this->startOf($r) ?? $this->irish("{$r->date} 23:59");
    }

    /* ---------- reading and keeping the lists ---------- */
    private function readList(string $scheme, int $now, stdClass $st): void
    {
        [$text, $modified] = $this->download($this->listUrl($scheme));
        $n = count(self::parseList($text, $scheme));
        if ($n < ($this->config['ratings']['min'] ?? self::LIST_MIN)) {
            throw new RuntimeException("it looks incomplete, with only $n boats");
        }
        $hash = sha1($text);
        $was = $this->q('SELECT hash, src FROM {lists} WHERE scheme = ? ORDER BY at DESC LIMIT 1', [$scheme])->fetch();
        $same = $was && $was['hash'] === $hash;
        $this->q('INSERT INTO {lists} (scheme, at, hash, src, body) VALUES (?, ?, ?, ?, ?)', [$scheme, $now, $hash, $same ? (int) $was['src'] : $now, $same ? null : base64_encode(gzencode($text, 9))]);
        $cut = $now - self::LIST_KEEP;
        $keep = (int) $this->q('SELECT MIN(src) FROM {lists} WHERE scheme = ? AND at >= ?', [$scheme, $cut])->fetchColumn();
        $this->q('DELETE FROM {lists} WHERE scheme = ? AND at < ?', [$scheme, min($cut, $keep)]);
        $st->at = $now;
        $st->n = $n;
        $st->published = $modified ?: null;
    }

    /** The text of the list, and when it was published if the server says. */
    protected function download(string $url): array
    {
        $agent = 'Mozilla/5.0 (compatible; ratings-import/1.1)';
        $modified = 0;
        if (function_exists('curl_init')) {
            $c = curl_init($url);
            curl_setopt_array($c, [CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => true, CURLOPT_MAXREDIRS => 5, CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS, CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
                CURLOPT_CONNECTTIMEOUT => 10, CURLOPT_TIMEOUT => 45, CURLOPT_ENCODING => '', CURLOPT_USERAGENT => $agent, CURLOPT_FILETIME => true]);
            $text = curl_exec($c);
            $code = (int) curl_getinfo($c, CURLINFO_RESPONSE_CODE);
            $modified = max(0, (int) curl_getinfo($c, CURLINFO_FILETIME)) * 1000;
        } else {
            $text = @file_get_contents($url, false, stream_context_create(['http' => ['user_agent' => $agent, 'timeout' => 45, 'ignore_errors' => true]]));
            $code = 0;
            foreach ($http_response_header ?? [] as $h) { // the last one, after any redirects
                $code = preg_match('#^HTTP/\S+ (\d+)#', $h, $m) ? (int) $m[1] : $code;
            }
        }
        if ($text === false || $code === 0) {
            throw new RuntimeException('its website did not answer');
        }
        if ($code !== 200) {
            throw new RuntimeException("its website answered with error $code");
        }
        return [$text, $modified];
    }

    /** @return array<int, array{name: string, sail: string, tcc: float, nsp: ?float, sec: bool, no: string, issued: string}> */
    public static function parseList(string $csv, string $scheme): array
    {
        $x = self::LISTS[$scheme];
        $csv = preg_replace('/^\xEF\xBB\xBF/', '', $csv);
        if (!mb_check_encoding($csv, 'UTF-8')) {
            $csv = mb_convert_encoding($csv, 'UTF-8', 'Windows-1252');
        }
        $f = fopen('php://temp', 'r+');
        fwrite($f, $csv);
        rewind($f);
        $ix = array_flip(array_map(fn ($h) => trim((string) $h), fgetcsv($f, 0, ',', '"', '\\') ?: []));
        foreach (['Boat Name', $x['sail'], $x['tcc']] as $h) {
            if (!isset($ix[$h])) {
                throw new RuntimeException("its layout has changed: the column \"$h\" is missing");
            }
        }
        $out = [];
        while (($c = fgetcsv($f, 0, ',', '"', '\\')) !== false) {
            $v = fn (string $h): string => isset($ix[$h]) ? trim((string) ($c[$ix[$h]] ?? '')) : '';
            $num = fn (string $s): ?float => is_numeric($s) && (float) $s > 0 ? round((float) $s / $x['scale'], 4) : null;
            if ($v('Boat Name') === '' || ($tcc = $num($v($x['tcc']))) === null) {
                continue;
            }
            $d = $v('Issue Date');
            $out[] = ['name' => mb_substr($v('Boat Name'), 0, 100), 'sail' => mb_substr($v($x['sail']), 0, 40), 'tcc' => $tcc, 'nsp' => $num($v($x['nsp'])), 'sec' => $scheme === 'irc' && $v('Secondary') !== '', 'no' => mb_substr($v($x['no']), 0, 20),
                'issued' => preg_match('#^(\d\d)/(\d\d)/(\d{4})$#', $d, $m) ? "$m[3]-$m[2]-$m[1]" : (preg_match('/^\d{4}-\d\d-\d\d$/', $d) ? $d : '')];
        }
        return $out;
    }

    /* ---------- finding a boat ---------- */
    private static function key(?string $s): string
    {
        $s = strtr(mb_strtoupper((string) $s), ['Á' => 'A', 'À' => 'A', 'Â' => 'A', 'Ä' => 'A', 'Å' => 'A', 'Ã' => 'A', 'Ç' => 'C', 'É' => 'E', 'È' => 'E', 'Ê' => 'E', 'Ë' => 'E', 'Í' => 'I', 'Ì' => 'I', 'Î' => 'I', 'Ï' => 'I', 'Ñ' => 'N', 'Ó' => 'O', 'Ò' => 'O', 'Ô' => 'O', 'Ö' => 'O', 'Õ' => 'O', 'Ø' => 'O', 'Ú' => 'U', 'Ù' => 'U', 'Û' => 'U', 'Ü' => 'U', 'Ý' => 'Y']);
        return preg_replace('/[^A-Z0-9]/', '', $s);
    }

    /** The list writes the name on a secondary certificate as "NAME - SEC". */
    private static function nameKey(array $row): string
    {
        return self::key($row['sec'] ? preg_replace('/\s*-?\s*SEC\s*$/i', '', $row['name']) : $row['name']);
    }

    /**
     * Name and sail number both agreeing is a match; the sail number may lack its letters. One of the two agreeing
     * is only something for the race office to look at. Gives st (ok, many, check, none), rows p and s, and near.
     */
    public static function matchBoat(string $name, string $sail, array $rows): array
    {
        $name = self::key($name);
        $sail = self::key($sail);
        $digits = preg_replace('/\D/', '', $sail);
        $exact = $close = $near = [];
        foreach ($rows as $row) {
            $sameName = $name !== '' && self::nameKey($row) === $name;
            $its = self::key($row['sail']);
            $sameSail = $sail !== '' && $its === $sail;
            if ($sameName && $sameSail) {
                $exact[] = $row;
            } elseif ($sameName && strlen($digits) > 1 && preg_replace('/\D/', '', $its) === $digits) {
                $close[] = $row;
            } elseif ($sameName || $sameSail) {
                $near[] = $row;
            }
        }
        $found = $exact ?: $close;
        if (!$found) {
            return ['st' => $near ? 'check' : 'none', 'p' => null, 's' => null, 'near' => array_slice($near, 0, 6)];
        }
        $out = ['st' => 'ok', 'near' => []];
        foreach (['p' => false, 's' => true] as $k => $sec) {
            $l = array_values(array_filter($found, fn ($r) => $r['sec'] === $sec));
            // listed twice with one rating is no doubt about the rating
            if (count(array_unique(array_map(fn ($r) => "{$r['tcc']}|{$r['nsp']}", $l))) > 1) {
                return ['st' => 'many', 'p' => null, 's' => null, 'near' => array_slice($found, 0, 6)];
            }
            usort($l, fn ($a, $b) => $b['issued'] <=> $a['issued']);
            $out[$k] = $l[0] ?? null;
        }
        return $out;
    }

    /** The rating a class uses from what the lists say about a boat, or null. The same rule as L.listed in lib.js. */
    private static function listed(?stdClass $list, string $class, string $cert): ?stdClass
    {
        $row = $list && $list->st === 'ok' && $list->k === self::schemeOf($class) ? ($list->{$cert === 'secondary' ? 's' : 'p'} ?? null) : null;
        $v = $row ? (preg_match('/non[\s-]*spin|white\s*sail/i', $class) ? $row->nsp : $row->tcc) : null;
        return $v === null ? null : (object) ['tcc' => $v, 'no' => $row->no, 'issued' => $row->issued];
    }

    /** The parts of a list match that are kept with a boat: ratings, certificate numbers and dates. */
    private static function brief(array $m, string $scheme): array
    {
        $row = fn (?array $r) => $r ? ['tcc' => $r['tcc'], 'nsp' => $r['nsp'], 'no' => $r['no'], 'issued' => $r['issued']] : null;
        return ['k' => $scheme, 'st' => $m['st'], 'p' => $row($m['p']), 's' => $row($m['s']), 'near' => array_map(fn ($r) => ['name' => $r['name'], 'sail' => $r['sail'], 'tcc' => $r['tcc'], 'nsp' => $r['nsp'], 'sec' => $r['sec']], $m['near'])];
    }

    /** One copy of a list, read back from the database. */
    private function listRows(string $scheme, int $src): array
    {
        static $held = [];
        return $held["$scheme $src"] ??= self::parseList((string) gzdecode(base64_decode((string) $this->q('SELECT body FROM {lists} WHERE scheme = ? AND at = ?', [$scheme, $src])->fetchColumn())), $scheme);
    }

    /** The list as it counts for a deadline, and what was left out for being issued after it. Null when it has not been read since. */
    private function listFor(string $scheme, int $deadline): ?array
    {
        static $held = [];
        $after = $this->q('SELECT at, src FROM {lists} WHERE scheme = ? AND at >= ? ORDER BY at LIMIT 1', [$scheme, $deadline])->fetch();
        if (!$after) {
            return null;
        }
        $k = "$scheme $deadline {$after['at']}";
        if (isset($held[$k])) {
            return $held[$k];
        }
        $day = (new \DateTimeImmutable('@' . intdiv($deadline, 1000)))->setTimezone(new \DateTimeZone('Europe/Dublin'))->format('Y-m-d');
        $id = fn (array $r): string => self::key($r['sail']) . '|' . self::nameKey($r) . '|' . (int) $r['sec'];
        $rows = $late = [];
        $was = null;
        foreach ($this->listRows($scheme, (int) $after['src']) as $row) {
            if ($row['issued'] <= $day) {
                $rows[] = $row;
                continue;
            }
            if ($was === null) {
                $was = [];
                $src = $this->q('SELECT src FROM {lists} WHERE scheme = ? AND at < ? ORDER BY at DESC LIMIT 1', [$scheme, $deadline])->fetchColumn();
                foreach ($src === false ? [] : $this->listRows($scheme, (int) $src) as $old) {
                    $was[$id($old)] = $old;
                }
            }
            isset($was[$id($row)]) ? $rows[] = $was[$id($row)] : $late[] = $row;
        }
        return $held[$k] = ['at' => (int) $after['at'], 'rows' => $rows, 'late' => $late];
    }

    /* ---------- filling in ---------- */
    private function fillRatings(int $rev, stdClass $state, int $now): int
    {
        $boats = $this->all('boats');
        $races = $this->all('races');
        $entries = $this->all('entries');
        $portals = $this->all('portal');
        $newest = [];
        foreach (array_keys(self::LISTS) as $k) {
            $newest[$k] = $this->q('SELECT at, hash, src FROM {lists} WHERE scheme = ? ORDER BY at DESC LIMIT 1', [$k])->fetch() ?: null;
        }
        $n = 0;
        $people = $touched = [];
        foreach ($boats as $id => $b) {
            $k = self::schemeOf($b->cls ?? '');
            $sig = "$k|" . self::key($b->sail ?? '') . '|' . self::key($b->name ?? '');
            if (!$newest[$k] || (($b->list->sig ?? '') === $sig && ($state->$k->used ?? '') === $newest[$k]['hash'])) {
                continue;
            }
            $new = json_decode(json_encode(['sig' => $sig] + self::brief(self::matchBoat($b->name ?? '', $b->sail ?? '', $this->listRows($k, (int) $newest[$k]['src'])), $k)));
            if (json_encode($b->list ?? null) !== json_encode($new)) {
                $b->list = $new;
                $this->keep($rev, 'boats', (string) $id, (array) $b);
                $touched["b $id"] = true;
                if (isset($b->portal->uid)) {
                    $people[$b->portal->uid] = true;
                }
            }
        }
        foreach ($newest as $k => $x) {
            if ($x) {
                $state->$k ??= new stdClass();
                $state->$k->used = $x['hash'];
            }
        }
        $lists = [];
        foreach ($entries as $id => $e) {
            $r = $races[$e->raceId] ?? null;
            $b = $boats[$e->boatId] ?? null;
            if (!$r || !$b) {
                continue;
            }
            if (isset($touched["b {$e->boatId}"]) && !isset($e->lock)) {
                $lists[$e->raceId] = true;
            }
            $by = empty($r->ratingBy) ? null : $this->irish($r->ratingBy);
            $ends = $this->sailed($r);
            $lock = $e->lock ?? null;
            if (!in_array($e->status, ['accepted', 'pending'], true) || $r->status === 'cancelled' || $ends < $now - 30 * self::LIST_DAY || ($lock && $lock->by !== 'office' && $ends < $now)) {
                continue;
            }
            $p = isset($e->portal->uid) ? ($portals[$e->portal->uid]->entries->{$e->portal->eid} ?? null) : null;
            if ($by === null || $by > $now) { // the deadline was moved: what was found for the old one no longer counts
                if (isset($e->look) || ($lock && $lock->by !== 'office')) {
                    unset($e->look);
                    if ($lock && $lock->by !== 'office') {
                        unset($e->lock);
                    }
                    $this->noted($rev, (string) $id, $e, $now, 'Rating deadline moved, so the rating will be looked up again after it');
                    $lists[$e->raceId] = true;
                    $people[$e->portal->uid ?? ''] = true;
                }
                continue;
            }
            $k = self::schemeOf($e->cls ?? '');
            $cert = $k === 'ytc' ? 'primary' : (self::latest([...($e->certs ?? []), ...($p->certs ?? [])], $by)->v ?? 'primary');
            $sig = implode('|', [$k, self::key($b->sail ?? ''), self::key($b->name ?? ''), $e->cls ?? '', $cert, $by]);
            if (($e->look->sig ?? '') === $sig || $this->listUrl($k) === '' || !($list = $this->listFor($k, $by))) {
                continue;
            }
            $m = self::matchBoat($b->name ?? '', $b->sail ?? '', $list['rows']);
            $brief = json_decode(json_encode(self::brief($m, $k)));
            $hit = self::listed($brief, $e->cls ?? '', $cert);
            $st = $hit ? 'ok' : ($m['st'] === 'ok' ? 'nocert' : $m['st']);
            if (!$hit && $m['st'] !== 'many') { // was it there, but issued too late?
                $x = json_decode(json_encode(self::brief(self::matchBoat($b->name ?? '', $b->sail ?? '', $list['late']), $k)));
                $st = self::listed($x, $e->cls ?? '', $cert) ? 'late' : $st;
            }
            $e->look = (object) array_filter(['sig' => $sig, 'st' => $st, 'cert' => $cert, 'tcc' => $hit->tcc ?? null, 'no' => $hit->no ?? null, 'issued' => $hit->issued ?? null, 'at' => $list['at'], 'near' => $brief->near ?: null], fn ($v) => $v !== null && $v !== '');
            $name = self::LISTS[$k]['name'];
            $word = $cert === 'secondary' ? 'secondary' : 'primary';
            if (($lock->by ?? '') !== 'office') {
                unset($e->lock);
                if ($hit) {
                    $e->lock = (object) ['tcc' => $hit->tcc, 'cert' => $cert, 'at' => $now, 'deadline' => $by, 'by' => 'list'];
                    $n++;
                }
            }
            $this->noted($rev, (string) $id, $e, $now, $hit ? "$name list, as at the rating deadline: " . number_format($hit->tcc, 3) . " ($word)" . (($lock->by ?? '') === 'office' ? '. The race office\'s own rating stays' : '') : "No rating found for this boat in the $name list as at the rating deadline ($word)");
            $lists[$e->raceId] = true;
            $people[$e->portal->uid ?? ''] = true;
        }
        $was = $this->doc('settings', 'ratings');
        if ((array) $state && json_encode($was) !== json_encode($state)) { // nothing on an empty site, which still waits for its starting data
            $this->keep($rev, 'settings', 'ratings', (array) $state);
        }
        if ($lists) {
            $this->publishRaces($rev, array_map('strval', array_keys($lists)), $entries);
        }
        unset($people['']);
        foreach (array_keys($people) as $uid) {
            $this->tellRatings($rev, (string) $uid, $boats, $entries);
        }
        return $n;
    }

    /** Adds a line to an entry's history and stores the entry. */
    private function noted(int $rev, string $id, stdClass $e, int $now, string $msg): void
    {
        $e->log = array_slice([...($e->log ?? []), (object) ['at' => $now, 'msg' => $msg]], -30);
        $this->keep($rev, 'entries', $id, (array) $e);
    }

    /** What a competitor is told about ratings, as Admin.background in admin.js would send it. */
    private function tellRatings(int $rev, string $uid, array $boats, array $entries): void
    {
        $f = $this->doc('feedback', $uid) ?? new stdClass();
        $was = json_encode($f);
        $f->entries = self::obj($f->entries ?? null);
        $f->boats = self::obj($f->boats ?? null);
        foreach ($boats as $b) {
            if (($b->portal->uid ?? '') === $uid && isset($b->list)) {
                $f->boats->{$b->portal->bid} = self::shown($b->list);
            }
        }
        foreach ($entries as $e) {
            if (($e->portal->uid ?? '') === $uid) {
                $x = $f->entries->{$e->portal->eid} ??= (object) ['status' => $e->status, 'note' => $e->note ?? ''];
                unset($x->lock, $x->look);
                if (isset($e->lock)) {
                    $x->lock = (object) ['tcc' => $e->lock->tcc, 'cert' => $e->lock->cert, 'by' => $e->lock->by];
                }
                if (isset($e->look)) {
                    $x->look = $e->look->st;
                }
            }
        }
        if (json_encode($f) !== $was) {
            $this->keep($rev, 'feedback', $uid, (array) $f);
        }
    }

    /** The parts of a boat's list match that the owner's pages may see. */
    private static function shown(stdClass $list): stdClass
    {
        return (object) ['k' => $list->k, 'st' => $list->st, 'p' => $list->p, 's' => $list->s];
    }

    /**
     * A boat's IRC class for a race, from the season's rating bands. The same rule as L.ircClass in lib.js:
     * '' for a boat that is not rated under IRC, null while it has no rating.
     */
    protected function ircClass(?stdClass $season, string $cls, ?float $tcc): ?string
    {
        if (preg_match('/^YTC/i', $cls)) {
            return '';
        }
        if ($tcc === null) {
            return null;
        }
        $b = array_map('floatval', (array) ($season->bands ?? []));
        $b = count($b) === 2 && $b[0] > $b[1] && $b[1] > 0 ? array_values($b) : [1.07, 1.01];
        return 'IRC Class ' . ($tcc >= $b[0] ? 0 : ($tcc >= $b[1] ? 1 : 2));
    }

    /** The rating a race uses for a boat now. The same rule as L.ratingState in lib.js. */
    private function raceRating(stdClass $e, stdClass $b, stdClass $r, ?stdClass $p, int $now): stdClass
    {
        $deadline = empty($r->ratingBy) ? null : $this->irish($r->ratingBy);
        $passed = $deadline !== null && $now >= $deadline;
        $said = self::latest([...($e->certs ?? []), ...($p->certs ?? [])], $passed ? $deadline : $now);
        $lock = $e->lock ?? null;
        $cert = $lock->cert ?? $said->v ?? 'primary';
        $list = $b->list ?? null;
        $now = $lock || $passed ? null : self::listed($list, $e->cls ?? '', $cert);
        $look = $e->look ?? null;
        // the certificate's own number and date belong to one rating, so they are left out when it is not the one used
        $of = $lock ? ($look && isset($look->tcc) && $look->cert === $cert && abs($look->tcc - (float) $lock->tcc) < 0.0005 ? $look : null) : $now;
        return (object) ['tcc' => $lock ? $lock->tcc : ($now->tcc ?? null), 'cert' => $cert, 'said' => $said, 'final' => $lock !== null, 'source' => $lock ? $lock->by : ($now ? 'list' : null),
            'no' => ($of->no ?? '') ?: null, 'issued' => ($of->issued ?? '') ?: null];
    }
}
