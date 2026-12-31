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
 * Ratings from the published lists, the way the ISORA Race Office extension does it (com_isorairc, an earlier Joomla extension, not in this repository): IRC from the published IRC
 * list, YTC from the YTC sheet. host/ratings.js shows them.
 *
 * The rules (docs/RULES.md, "Ratings"):
 * - the lists are read once a day, and again once a race's rating deadline has passed. Something has to set that
 *   off: a page that anyone has open (the `due` part of everything(), see host/ratings.js), Joomla's scheduled
 *   task, or a request for the entries feed;
 * - a race uses the first copy of the list read at or after its deadline;
 * - a certificate issued after the day of the deadline does not count. The boat keeps the one it had in the last
 *   copy read before the deadline;
 * - only a boat whose name and sail number both agree with one certificate gets a rating. For the sail number the
 *   digits are enough when no row has the whole number, so other country letters still match. Anything else is
 *   left to the race office;
 * - a rating the race office has set is never changed here. One from the list is looked up again if the boat's
 *   name, sail number, class, certificate choice or the deadline changes, until the race has been sailed. After
 *   that it is final.
 *
 * What is kept:
 * - on a boat, `list`: what today's lists say, as brief() makes it;
 * - on an entry, `look`: what was found for its race, and `lock`: the rating the race uses. lock.by is 'list',
 *   'office' for one set by the race office, 'results' for one taken from old race results, or 'deadline' on old
 *   entries from before the lists were used;
 * - in the table {lists}, every copy read, by list (`scheme`, irc or ytc) and time (`at`). When a list has not
 *   changed since the last time, only a row pointing to the earlier copy is added (`src`);
 * - in settings/ratings, for the race office's page: when each list was read, how many boats it has, and what went
 *   wrong.
 */
trait Ratings
{
    /**
     * Where the lists are, and what their columns are called: sail number, rating, rating without a spinnaker, and
     * certificate number. The numbers are divided by `scale`.
     */
    private const LISTS = [
        'irc' => [
            'name' => 'IRC',
            'url' => 'https://www.topyacht.com.au/rorc/data/ClubListing.csv',
            'sail' => 'Sail No',
            'tcc' => 'TCC',
            'nsp' => 'Non Spi TCC',
            'no' => 'Cert No',
            'scale' => 1,
        ],
        // YTC numbers are published as 902 where the results use 0.902
        'ytc' => [
            'name' => 'YTC',
            'url' =>
                'https://docs.google.com/spreadsheets/d/1Se2j64wyx_61Ux8GB08i4gK1M2TezDe8uhZQtZhhtkQ/export?format=csv',
            'sail' => 'Sail Number',
            'tcc' => 'YTC',
            'nsp' => 'YTC White Sail',
            'no' => 'EntryID',
            'scale' => 1000,
        ],
    ];
    private const LIST_MIN = 100; // fewer boats than this means the list is broken, so it is not used
    private const LIST_DAY = 86400000; // a day in milliseconds
    private const LIST_KEEP = 60 * self::LIST_DAY; // how long copies are kept

    /** Where to read one rating list from: the settings' own address if given, else the published one. */
    private function listUrl(string $scheme): string
    {
        $url = trim((string) ($this->config['ratings'][$scheme] ?? self::LISTS[$scheme]['url']));
        // an ordinary Google Sheets link works too
        if (
            !str_contains($url, '/export') &&
            preg_match('#^https://docs\.google\.com/spreadsheets/d/([\w-]+)#', $url, $match)
        ) {
            $url =
                "https://docs.google.com/spreadsheets/d/$match[1]/export?format=csv" .
                (preg_match('/[#&?]gid=(\d+)/', $url, $tab) ? "&gid=$tab[1]" : '');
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
        $this->q(
            "CREATE TABLE IF NOT EXISTS {lists} (
                scheme VARCHAR(8) NOT NULL,
                at BIGINT NOT NULL,
                hash CHAR(40) NOT NULL,
                src BIGINT NOT NULL,
                body MEDIUMTEXT,
                PRIMARY KEY (scheme, at)
            )" . App::TABLE_OPTIONS,
        );
        try {
            $this->q("INSERT INTO {meta} (k, v) VALUES ('ratenext', 0)");
        } catch (PDOException) {
            // another request got there first
        }
    }

    /** Whether there is something to look up. Asked on every request, so it only reads one number. */
    public function ratingsDue(): bool
    {
        $next = $this->q("SELECT v FROM {meta} WHERE k = 'ratenext'")->fetchColumn();
        return $next === false || (int) $next <= $this->now();
    }

    /** Something changed about boats, entries or races: look again at the next request. */
    private function ratingsSoon(): void
    {
        $this->q("UPDATE {meta} SET v = 0 WHERE k = 'ratenext'");
    }

    /**
     * Reads the lists if that is due, and fills in every rating that can be. It can be called at any time and by
     * anybody: nothing happens unless something is due, and when two requests come at once only one does the work.
     * $force is the race office asking for it now.
     *
     * {meta} 'ratenext' holds when there is something to do next.
     */
    public function ratingsRun(bool $force = false): array
    {
        $this->listTable();
        $now = $this->now();
        $claim = $now + 120000; // if this request dies, another may try after two minutes
        // Whoever moves the time on first does the work.
        $got = $this->q(
            "UPDATE {meta} SET v = ? WHERE k = 'ratenext'" . ($force ? '' : ' AND v <= ?'),
            $force ? [$claim] : [$claim, $now],
        )->rowCount();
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
        // Which lists are needed, and since when? $wants: list => the latest deadline of an entry still without a
        // rating, or 0. $next: when to look again.
        $wants = [];
        foreach ($boats as $boat) {
            $wants[self::schemeOf($boat->cls ?? '')] ??= 0;
        }
        foreach ($this->all('entries') as $entry) {
            $race = $races[$entry->raceId] ?? null;
            $by = $race && !empty($race->ratingBy) ? $this->irish($race->ratingBy) : null;
            if (
                $by === null ||
                !in_array($entry->status, ['accepted', 'pending'], true) ||
                $race->status === 'cancelled' ||
                $this->startOrDayEnd($race) < $now - 30 * self::LIST_DAY
            ) {
                continue;
            }
            $scheme = self::schemeOf($entry->cls ?? '');
            $wants[$scheme] ??= 0;
            if ($by > $now) {
                $next = min($next, $by);
            } elseif (!isset($entry->lock) || ($entry->lock->by === 'deadline' && $this->startOrDayEnd($race) > $now)) {
                $wants[$scheme] = max($wants[$scheme], $by);
            }
        }
        // Read each list that is needed, unless it was read less than a day ago and after that deadline.
        $wrong = [];
        foreach ($wants as $scheme => $by) {
            if ($this->listUrl($scheme) === '') {
                continue;
            }
            $listState = $state->$scheme ??= new stdClass();
            $last = (int) $this->q('SELECT MAX(at) FROM {lists} WHERE scheme = ?', [$scheme])->fetchColumn();
            $fails = (int) ($listState->fails ?? 0);
            $again = ($listState->tried ?? 0) + min(12, 2 ** max(0, $fails - 1)) * 900000; // after a failure: 15 minutes, 30, an hour, 2, then every 3
            if (
                $force
                    ? $now - $last > 60000
                    : ($now - $last >= self::LIST_DAY || $last < $by) && (!$fails || $now >= $again)
            ) {
                try {
                    $this->readList($scheme, $now, $listState);
                    $last = $now;
                    $fails = 0;
                    unset($listState->error, $listState->fails, $listState->tried);
                } catch (Throwable $error) {
                    $listState->error = mb_substr($error->getMessage(), 0, 200);
                    $listState->fails = ++$fails;
                    $listState->tried = $now;
                    $again = $now + min(12, 2 ** ($fails - 1)) * 900000;
                    error_log(
                        'ISORA Race Desk: the ' .
                            self::LISTS[$scheme]['name'] .
                            ' list could not be read: ' .
                            $error->getMessage(),
                    );
                }
            }
            if (isset($listState->error)) {
                $wrong[] = self::LISTS[$scheme]['name'] . ': ' . $listState->error;
            }
            $next = min($next, $fails ? $again : $last + self::LIST_DAY);
        }
        $count = $this->change(fn(int $rev) => $this->fillRatings($rev, $state, $now));
        // left alone if someone changed a boat, an entry or a race in the meantime
        $this->q("UPDATE {meta} SET v = ? WHERE k = 'ratenext' AND v = ?", [max($next, $now + 1000), $claim]);
        return ['ran' => true, 'ratings' => $count] + ($wrong ? ['wrong' => implode('. ', $wrong)] : []);
    }

    /* ---------- reading and keeping the lists ---------- */
    /**
     * Reads one list from its website and keeps the copy. $listState is that list's part of settings/ratings,
     * filled in here. Copies older than LIST_KEEP are deleted, except one that a newer row still points to.
     */
    private function readList(string $scheme, int $now, stdClass $listState): void
    {
        [$text, $modified] = $this->download($this->listUrl($scheme));
        $count = count(self::parseList($text, $scheme));
        if ($count < ($this->config['ratings']['min'] ?? self::LIST_MIN)) {
            throw new RuntimeException("it looks incomplete, with only $count boats");
        }
        $hash = sha1($text);
        $was = $this->q('SELECT hash, src FROM {lists} WHERE scheme = ? ORDER BY at DESC LIMIT 1', [$scheme])->fetch();
        $same = $was && $was['hash'] === $hash;
        $this->q('INSERT INTO {lists} (scheme, at, hash, src, body) VALUES (?, ?, ?, ?, ?)', [
            $scheme,
            $now,
            $hash,
            $same ? (int) $was['src'] : $now,
            $same ? null : base64_encode(gzencode($text, 9)),
        ]);
        $cut = $now - self::LIST_KEEP;
        $keep = (int) $this->q('SELECT MIN(src) FROM {lists} WHERE scheme = ? AND at >= ?', [
            $scheme,
            $cut,
        ])->fetchColumn();
        $this->q('DELETE FROM {lists} WHERE scheme = ? AND at < ?', [$scheme, min($cut, $keep)]);
        $listState->at = $now;
        $listState->n = $count;
        $listState->published = $modified ?: null;
    }

    /**
     * Gets a list from its website: its text, and when it was published if the website says (else 0). Throws in
     * words the race office can read. The tests put the address of test/lists.js in the settings instead.
     */
    protected function download(string $url): array
    {
        $agent = 'Mozilla/5.0 (compatible; ratings-import/1.1)';
        $modified = 0;
        if (function_exists('curl_init')) {
            $curl = curl_init($url);
            curl_setopt_array($curl, [
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_FOLLOWLOCATION => true,
                CURLOPT_MAXREDIRS => 5,
                CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
                CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
                CURLOPT_CONNECTTIMEOUT => 10,
                CURLOPT_TIMEOUT => 45,
                CURLOPT_ENCODING => '',
                CURLOPT_USERAGENT => $agent,
                CURLOPT_FILETIME => true,
            ]);
            $text = curl_exec($curl);
            $code = (int) curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
            $modified = max(0, (int) curl_getinfo($curl, CURLINFO_FILETIME)) * 1000;
        } else {
            $text = @file_get_contents(
                $url,
                false,
                stream_context_create(['http' => ['user_agent' => $agent, 'timeout' => 45, 'ignore_errors' => true]]),
            );
            $code = 0;
            foreach ($http_response_header ?? [] as $header) {
                // the last one, after any redirects
                $code = preg_match('#^HTTP/\S+ (\d+)#', $header, $match) ? (int) $match[1] : $code;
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

    /**
     * Reads a list's text into rows, one for each certificate: name, sail, tcc, nsp (rating without a spinnaker),
     * sec (whether it is a secondary certificate), no (certificate number) and issued (its date). Rows without a
     * name or a rating are left out. Throws when a column it needs is missing.
     *
     * @return array<int, array{name: string, sail: string, tcc: float, nsp: ?float, sec: bool, no: string, issued: string}>
     */
    public static function parseList(string $csv, string $scheme): array
    {
        $layout = self::LISTS[$scheme];
        $csv = preg_replace('/^\xEF\xBB\xBF/', '', $csv);
        if (!mb_check_encoding($csv, 'UTF-8')) {
            $csv = mb_convert_encoding($csv, 'UTF-8', 'Windows-1252');
        }
        $file = fopen('php://temp', 'r+');
        fwrite($file, $csv);
        rewind($file);
        $columns = array_flip(
            array_map(fn($heading) => trim((string) $heading), fgetcsv($file, 0, ',', '"', '\\') ?: []),
        );
        foreach (['Boat Name', $layout['sail'], $layout['tcc']] as $heading) {
            if (!isset($columns[$heading])) {
                throw new RuntimeException("its layout has changed: the column \"$heading\" is missing");
            }
        }
        $out = [];
        while (($cells = fgetcsv($file, 0, ',', '"', '\\')) !== false) {
            $cell = fn(string $heading): string => isset($columns[$heading])
                ? trim((string) ($cells[$columns[$heading]] ?? ''))
                : '';
            $num = fn(string $text): ?float => is_numeric($text) && (float) $text > 0
                ? round((float) $text / $layout['scale'], 4)
                : null;
            if ($cell('Boat Name') === '' || ($tcc = $num($cell($layout['tcc']))) === null) {
                continue;
            }
            $issued = $cell('Issue Date');
            $out[] = [
                'name' => mb_substr($cell('Boat Name'), 0, 100),
                'sail' => mb_substr($cell($layout['sail']), 0, 40),
                'tcc' => $tcc,
                'nsp' => $num($cell($layout['nsp'])),
                'sec' => $scheme === 'irc' && $cell('Secondary') !== '',
                'no' => mb_substr($cell($layout['no']), 0, 20),
                'issued' => preg_match('#^(\d\d)/(\d\d)/(\d{4})$#', $issued, $match)
                    ? "$match[3]-$match[2]-$match[1]"
                    : (preg_match('/^\d{4}-\d\d-\d\d$/', $issued)
                        ? $issued
                        : ''),
            ];
        }
        return $out;
    }

    /* ---------- finding a boat ---------- */
    /** A name or sail number to compare by: capitals without accents, and only letters and digits. */
    private static function key(?string $text): string
    {
        $text = strtr(mb_strtoupper((string) $text), [
            'Á' => 'A',
            'À' => 'A',
            'Â' => 'A',
            'Ä' => 'A',
            'Å' => 'A',
            'Ã' => 'A',
            'Ç' => 'C',
            'É' => 'E',
            'È' => 'E',
            'Ê' => 'E',
            'Ë' => 'E',
            'Í' => 'I',
            'Ì' => 'I',
            'Î' => 'I',
            'Ï' => 'I',
            'Ñ' => 'N',
            'Ó' => 'O',
            'Ò' => 'O',
            'Ô' => 'O',
            'Ö' => 'O',
            'Õ' => 'O',
            'Ø' => 'O',
            'Ú' => 'U',
            'Ù' => 'U',
            'Û' => 'U',
            'Ü' => 'U',
            'Ý' => 'Y',
        ]);
        return preg_replace('/[^A-Z0-9]/', '', $text);
    }

    /** The list writes the name on a secondary certificate as "NAME - SEC". */
    private static function nameKey(array $row): string
    {
        return self::key($row['sec'] ? preg_replace('/\s*-?\s*SEC\s*$/i', '', $row['name']) : $row['name']);
    }

    /**
     * Finds a boat in a list. Name and sail number both agreeing is a match. If no row has the whole sail number,
     * the same digits are enough, whatever the country letters: "1234" and "GBR 1234" both match "IRL 1234". When the
     * whole number is there but belongs to a boat of another name, the digits prove nothing. That, and a row where only
     * one of the two agrees, is something for the race office to look at.
     *
     * Gives st: 'ok', 'many' (several certificates with different ratings), 'check' (only near ones) or 'none'; the
     * primary certificate p and the secondary s, either of them null; and near, the rows to look at.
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
        $numberIsAnothers = array_filter($near, fn($row) => $sail !== '' && self::key($row['sail']) === $sail);
        $found = $exact ?: ($numberIsAnothers ? [] : $close);
        if (!$found) {
            $near = [...$near, ...$close];
            return ['st' => $near ? 'check' : 'none', 'p' => null, 's' => null, 'near' => array_slice($near, 0, 6)];
        }
        $out = ['st' => 'ok', 'near' => []];
        // of several certificates of one kind the newest counts, as long as they do not disagree about the rating
        foreach (['p' => false, 's' => true] as $which => $sec) {
            $certs = array_values(array_filter($found, fn($row) => $row['sec'] === $sec));
            // listed twice with one rating is no doubt about the rating
            if (count(array_unique(array_map(fn($row) => "{$row['tcc']}|{$row['nsp']}", $certs))) > 1) {
                return ['st' => 'many', 'p' => null, 's' => null, 'near' => array_slice($found, 0, 6)];
            }
            usort($certs, fn($a, $b) => $b['issued'] <=> $a['issued']);
            $out[$which] = $certs[0] ?? null;
        }
        return $out;
    }

    /**
     * The rating a class uses from what the lists say about a boat ($list), or null. $cert is 'primary' or
     * 'secondary'. A class without a spinnaker uses the rating for that. The same rule as Rules.listed in
     * app/lib.js.
     */
    private static function listed(?stdClass $list, string $class, string $cert): ?stdClass
    {
        $row =
            $list && $list->st === 'ok' && $list->k === self::schemeOf($class)
                ? $list->{$cert === 'secondary' ? 's' : 'p'} ?? null
                : null;
        $rating = $row ? (preg_match('/non[\s-]*spin|white\s*sail/i', $class) ? $row->nsp : $row->tcc) : null;
        return $rating === null ? null : (object) ['tcc' => $rating, 'no' => $row->no, 'issued' => $row->issued];
    }

    /** The parts of a match from matchBoat() that are kept with a boat. */
    private static function brief(array $match, string $scheme): array
    {
        $row = fn(?array $rating) => $rating
            ? ['tcc' => $rating['tcc'], 'nsp' => $rating['nsp'], 'no' => $rating['no'], 'issued' => $rating['issued']]
            : null;
        return [
            'k' => $scheme,
            'st' => $match['st'],
            'p' => $row($match['p']),
            's' => $row($match['s']),
            'near' => array_map(
                fn($row) => [
                    'name' => $row['name'],
                    'sail' => $row['sail'],
                    'tcc' => $row['tcc'],
                    'nsp' => $row['nsp'],
                    'sec' => $row['sec'],
                ],
                $match['near'],
            ),
        ];
    }

    /** The rows of one stored copy of a list. */
    private function listRows(string $scheme, int $src): array
    {
        static $held = [];
        return $held["$scheme $src"] ??= self::parseList(
            (string) gzdecode(
                base64_decode(
                    (string) $this->q('SELECT body FROM {lists} WHERE scheme = ? AND at = ?', [
                        $scheme,
                        $src,
                    ])->fetchColumn(),
                ),
            ),
            $scheme,
        );
    }

    /**
     * The list as it counts for a deadline: { at, rows, late }, or null when it has not been read since the
     * deadline. `late` holds certificates that were issued after the deadline and so do not count.
     */
    private function listFor(string $scheme, int $deadline): ?array
    {
        static $held = [];
        $after = $this->q('SELECT at, src FROM {lists} WHERE scheme = ? AND at >= ? ORDER BY at LIMIT 1', [
            $scheme,
            $deadline,
        ])->fetch();
        if (!$after) {
            return null;
        }
        $key = "$scheme $deadline {$after['at']}";
        if (isset($held[$key])) {
            return $held[$key];
        }
        $day = (new \DateTimeImmutable('@' . intdiv($deadline, 1000)))
            ->setTimezone(new \DateTimeZone('Europe/Dublin'))
            ->format('Y-m-d');
        $id = fn(array $row): string => self::key($row['sail']) . '|' . self::nameKey($row) . '|' . (int) $row['sec'];
        $rows = $late = [];
        $was = null;
        // a certificate issued too late is replaced by the one the same boat had in the last copy before the
        // deadline
        foreach ($this->listRows($scheme, (int) $after['src']) as $row) {
            if ($row['issued'] <= $day) {
                $rows[] = $row;
                continue;
            }
            if ($was === null) {
                $was = [];
                $src = $this->q('SELECT src FROM {lists} WHERE scheme = ? AND at < ? ORDER BY at DESC LIMIT 1', [
                    $scheme,
                    $deadline,
                ])->fetchColumn();
                foreach ($src === false ? [] : $this->listRows($scheme, (int) $src) as $old) {
                    $was[$id($old)] = $old;
                }
            }
            isset($was[$id($row)]) ? ($rows[] = $was[$id($row)]) : ($late[] = $row);
        }
        return $held[$key] = ['at' => (int) $after['at'], 'rows' => $rows, 'late' => $late];
    }

    /* ---------- filling in ---------- */
    /**
     * Fills in every rating that can be, and gives the number of entries that got one. $state is settings/ratings.
     */
    private function fillRatings(int $rev, stdClass $state, int $now): int
    {
        $boats = $this->all('boats');
        $races = $this->all('races');
        $entries = $this->all('entries');
        $portals = $this->all('portal');
        $people = []; // accounts to tell, as keys
        $count = 0;

        // 1. every boat against the newest list, for the "on the list today" ratings
        $touched = $this->refreshBoats($rev, $boats, $state);
        foreach ($touched as $id) {
            $people[$boats[$id]->portal->uid ?? ''] = true;
        }

        // 2. every entry whose deadline has passed, against the list as it was at the deadline
        foreach ($entries as $id => $entry) {
            $race = $races[$entry->raceId] ?? null;
            $boat = $boats[$entry->boatId] ?? null;
            if (!$race || !$boat) {
                continue;
            }
            // A rating of today's list no longer counts once the deadline has passed, also while the list for the
            // deadline cannot be read. So the published entry list is written again.
            $deadline = empty($race->ratingBy) ? null : $this->irish($race->ratingBy);
            if (
                $deadline !== null &&
                $deadline <= $now &&
                !isset($entry->lock) &&
                $this->startOrDayEnd($race) > $now - 30 * self::LIST_DAY
            ) {
                $this->noteChange('races', (string) $entry->raceId);
            }
            $found = $this->lookUpEntry($rev, (string) $id, $entry, $boat, $race, $portals, $now);
            if ($found !== null) {
                $count += $found;
                $people[$entry->portal->uid ?? ''] = true;
            }
        }

        // 3. store the state of the lists and tell the owners
        $was = $this->doc('settings', 'ratings');
        if ((array) $state && json_encode($was) !== json_encode($state)) {
            // nothing on an empty site, which still waits for its starting data
            $this->keep($rev, 'settings', 'ratings', $state);
        }
        unset($people['']);
        foreach (array_keys($people) as $uid) {
            $this->tellRatings($rev, (string) $uid, $boats, $entries);
        }
        return $count;
    }

    /**
     * Compares every boat with the newest lists and stores what they say in its `list`. A boat is skipped when
     * neither its name, sail number and class (`sig`) nor the list has changed. Gives the ids of boats that
     * changed.
     */
    private function refreshBoats(int $rev, array $boats, stdClass $state): array
    {
        $touched = [];
        $newest = [];
        foreach (array_keys(self::LISTS) as $scheme) {
            $newest[$scheme] =
                $this->q('SELECT at, hash, src FROM {lists} WHERE scheme = ? ORDER BY at DESC LIMIT 1', [
                    $scheme,
                ])->fetch() ?:
                null;
        }
        foreach ($boats as $id => $boat) {
            $scheme = self::schemeOf($boat->cls ?? '');
            $sig = "$scheme|" . self::key($boat->sail ?? '') . '|' . self::key($boat->name ?? '');
            if (
                !$newest[$scheme] ||
                (($boat->list->sig ?? '') === $sig && ($state->$scheme->used ?? '') === $newest[$scheme]['hash'])
            ) {
                continue;
            }
            $new = json_decode(
                json_encode(
                    ['sig' => $sig] +
                        self::brief(
                            self::matchBoat(
                                $boat->name ?? '',
                                $boat->sail ?? '',
                                $this->listRows($scheme, (int) $newest[$scheme]['src']),
                            ),
                            $scheme,
                        ),
                ),
            );
            if (json_encode($boat->list ?? null) !== json_encode($new)) {
                $boat->list = $new;
                $this->keep($rev, 'boats', (string) $id, $boat);
                $touched[] = (string) $id;
            }
        }
        foreach ($newest as $scheme => $latest) {
            if ($latest) {
                $state->$scheme ??= new stdClass();
                $state->$scheme->used = $latest['hash'];
            }
        }
        return $touched;
    }

    /**
     * Looks one entry up in the list as it was at its race's rating deadline, and stores what was found in its
     * `look` and `lock`. Gives null when there was nothing to do, otherwise 1 if the entry has a rating from the
     * list now, and 0 if not.
     */
    private function lookUpEntry(
        int $rev,
        string $id,
        stdClass $entry,
        stdClass $boat,
        stdClass $race,
        array $portals,
        int $now,
    ): ?int {
        $by = empty($race->ratingBy) ? null : $this->irish($race->ratingBy);
        $starts = $this->startOrDayEnd($race);
        $lock = $entry->lock ?? null;
        // Nothing to look up for a boat or race that is out, or from 30 days after the race. And once the race has
        // started, a rating that was found is final.
        if (
            !in_array($entry->status, ['accepted', 'pending'], true) ||
            $race->status === 'cancelled' ||
            $starts < $now - 30 * self::LIST_DAY ||
            ($lock && $lock->by !== 'office' && $starts < $now)
        ) {
            return null;
        }
        $sent = self::sentEntry($entry, $portals);
        if ($by === null || $by > $now) {
            // the deadline was moved: what was found for the old one no longer counts
            if (isset($entry->look) || ($lock && $lock->by !== 'office')) {
                unset($entry->look);
                if ($lock && $lock->by !== 'office') {
                    unset($entry->lock);
                }
                $this->noted(
                    $rev,
                    $id,
                    $entry,
                    $now,
                    'Rating deadline moved, so the rating will be looked up again after it',
                );
                return 0;
            }
            return null;
        }
        // Which certificate counts? The last one the owner chose before the deadline. For YTC there is only one.
        $scheme = self::schemeOf($entry->cls ?? '');
        $cert =
            $scheme === 'ytc'
                ? 'primary'
                : self::latest([...$entry->certs ?? [], ...$sent->certs ?? []], $by)->v ?? 'primary';
        // Everything the result depends on. If none of it has changed since the last time, there is nothing to do.
        $sig = implode('|', [
            $scheme,
            self::key($boat->sail ?? ''),
            self::key($boat->name ?? ''),
            $entry->cls ?? '',
            $cert,
            $by,
        ]);
        if (
            ($entry->look->sig ?? '') === $sig ||
            $this->listUrl($scheme) === '' ||
            !($list = $this->listFor($scheme, $by))
        ) {
            return null;
        }
        $match = self::matchBoat($boat->name ?? '', $boat->sail ?? '', $list['rows']);
        $brief = json_decode(json_encode(self::brief($match, $scheme)));
        $hit = self::listed($brief, $entry->cls ?? '', $cert);
        // 'nocert': the boat is in the list, but without the kind of certificate the owner chose
        $outcome = $hit ? 'ok' : ($match['st'] === 'ok' ? 'nocert' : $match['st']);
        if (!$hit && $match['st'] !== 'many') {
            // was it there, but issued too late?
            $latest = json_decode(
                json_encode(self::brief(self::matchBoat($boat->name ?? '', $boat->sail ?? '', $list['late']), $scheme)),
            );
            $outcome = self::listed($latest, $entry->cls ?? '', $cert) ? 'late' : $outcome;
        }
        $entry->look = (object) array_filter(
            [
                'sig' => $sig,
                'st' => $outcome,
                'cert' => $cert,
                'tcc' => $hit->tcc ?? null,
                'no' => $hit->no ?? null,
                'issued' => $hit->issued ?? null,
                'at' => $list['at'],
                'near' => $brief->near ?: null,
            ],
            fn($value) => $value !== null && $value !== '',
        );
        // The rating the race uses, unless the race office has set one.
        $name = self::LISTS[$scheme]['name'];
        $word = $cert === 'secondary' ? 'secondary' : 'primary';
        if (($lock->by ?? '') !== 'office') {
            unset($entry->lock);
            if ($hit) {
                $entry->lock = (object) [
                    'tcc' => $hit->tcc,
                    'cert' => $cert,
                    'at' => $now,
                    'deadline' => $by,
                    'by' => 'list',
                ];
            }
        }
        $this->noted(
            $rev,
            $id,
            $entry,
            $now,
            $hit
                ? "$name list, as at the rating deadline: " .
                    number_format($hit->tcc, 3) .
                    " ($word)" .
                    (($lock->by ?? '') === 'office' ? '. The race office\'s own rating stays' : '')
                : "No rating found for this boat in the $name list as at the rating deadline ($word)",
        );
        return ($entry->lock->by ?? '') === 'list' ? 1 : 0;
    }

    /** Adds a line to an entry's history, which keeps its last 30, and stores the entry. */
    private function noted(int $rev, string $id, stdClass $entry, int $now, string $msg): void
    {
        $entry->log = array_slice([...$entry->log ?? [], (object) ['at' => $now, 'msg' => $msg]], -30);
        $this->keep($rev, 'entries', $id, $entry);
    }

    /**
     * Writes to an owner's feedback record what their pages may know about ratings: today's list for each boat, and
     * the rating and the outcome of the look-up for each entry. The race office's page sends the same
     * (Admin.background in app/admin.js).
     */
    private function tellRatings(int $rev, string $uid, array $boats, array $entries): void
    {
        $feedback = $this->doc('feedback', $uid) ?? new stdClass();
        $was = json_encode($feedback);
        $feedback->entries = self::obj($feedback->entries ?? null);
        $feedback->boats = self::obj($feedback->boats ?? null);
        foreach ($boats as $boat) {
            if (($boat->portal->uid ?? '') === $uid && isset($boat->list)) {
                $feedback->boats->{$boat->portal->bid} = self::shown($boat->list);
            }
        }
        foreach ($entries as $entry) {
            if (($entry->portal->uid ?? '') === $uid) {
                $told = $feedback->entries->{$entry->portal->eid} ??= (object) [
                    'status' => $entry->status,
                    'note' => $entry->note ?? '',
                ];
                unset($told->lock, $told->look);
                if (isset($entry->lock)) {
                    $told->lock = (object) [
                        'tcc' => $entry->lock->tcc,
                        'cert' => $entry->lock->cert,
                        'by' => $entry->lock->by,
                    ];
                }
                if (isset($entry->look)) {
                    $told->look = $entry->look->st;
                }
            }
        }
        if (json_encode($feedback) !== $was) {
            $this->keep($rev, 'feedback', $uid, $feedback);
        }
    }

    /** The parts of a boat's list match that the owner's pages may see. */
    private static function shown(stdClass $list): stdClass
    {
        return (object) ['k' => $list->k, 'st' => $list->st, 'p' => $list->p, 's' => $list->s];
    }

    /**
     * A boat's IRC class for a race: 0, 1 or 2 by the season's rating bands, which are two limits, highest first.
     * '' for a boat that is not rated under IRC, null while it has no rating. The same rule as Rules.ircClass in
     * app/lib.js.
     */
    protected function ircClass(?stdClass $season, string $cls, ?float $tcc): ?string
    {
        if (preg_match('/^YTC/i', $cls)) {
            return '';
        }
        if ($tcc === null) {
            return null;
        }
        $bands = array_map('floatval', (array) ($season->bands ?? []));
        $bands = count($bands) === 2 && $bands[0] > $bands[1] && $bands[1] > 0 ? array_values($bands) : [1.07, 1.01];
        return 'IRC Class ' . ($tcc >= $bands[0] ? 0 : ($tcc >= $bands[1] ? 1 : 2));
    }

    /**
     * The rating a race uses for a boat now: { tcc, cert, said, final, source, no, issued }. $sent is the entry as
     * its owner has it. The same rule as Rules.ratingState in app/lib.js:
     * - if the entry has a `lock` it is that, also before the deadline, because the race office can set one early;
     * - else, before the deadline, it is what today's list says for the certificate the owner chose last, and can
     *   still change;
     * - else, after the deadline, there is none yet.
     * source is 'list', 'office', 'results' or 'deadline', or null when there is no rating; said is the owner's choice
     * of certificate, or null; no and issued are the certificate's number and date.
     */
    private function raceRating(stdClass $entry, stdClass $boat, stdClass $race, ?stdClass $sent, int $now): stdClass
    {
        $deadline = empty($race->ratingBy) ? null : $this->irish($race->ratingBy);
        $passed = $deadline !== null && $now >= $deadline;
        $said = self::latest([...$entry->certs ?? [], ...$sent->certs ?? []], $passed ? $deadline : $now);
        $lock = $entry->lock ?? null;
        $cert = $lock->cert ?? ($said->v ?? 'primary');
        $list = $boat->list ?? null;
        $today = $lock || $passed ? null : self::listed($list, $entry->cls ?? '', $cert);
        $look = $entry->look ?? null;
        // The row of the list whose number and date go with the rating. A lock has none of its own: they are in `look`,
        // which counts only if it found the same rating.
        $certificate = $lock
            ? ($look && isset($look->tcc) && $look->cert === $cert && abs($look->tcc - (float) $lock->tcc) < 0.0005
                ? $look
                : null)
            : $today;
        return (object) [
            'tcc' => $lock ? $lock->tcc : $today->tcc ?? null,
            'cert' => $cert,
            'said' => $said,
            'final' => $lock !== null,
            'source' => $lock ? $lock->by : ($today ? 'list' : null),
            'no' => $certificate->no ?? '' ?: null,
            'issued' => $certificate->issued ?? '' ?: null,
        ];
    }
}
