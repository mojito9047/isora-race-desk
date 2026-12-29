<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use DateTimeImmutable;
use DateTimeZone;
use stdClass;

/**
 * Race day, and the feed for other race software. The pages for it are in host/raceday.js.
 *
 * What a boat says on the day is kept as raceday/<owner>~<entry id>, or raceday/office~<entry> for an entry the
 * race office made: { raceId, start, finish, retired, log }. Missing declarations are only shown to the race
 * office; nothing is decided here about a boat's result.
 *
 * The feed (raceFeed) gives other race software, with a key, the published races and accepted boats.
 * host/ENTRIES-FEED.md describes it for whoever reads it, so its field names must not change.
 */
trait RaceDay
{
    /** What anybody is told who signs too late. */
    private const SIGNING_CLOSED = 'Start declarations for this race have closed. Contact the race office.';

    /** A local date and time as typed on the pages (Irish time) in milliseconds. */
    private function irish(string $local): int
    {
        return (new DateTimeImmutable($local, new DateTimeZone('Europe/Dublin')))->getTimestamp() * 1000;
    }

    /** Milliseconds as a UTC time for the entries feed. */
    private static function utc(int $ms): string
    {
        return gmdate('Y-m-d\TH:i:s\Z', intdiv($ms, 1000));
    }

    /** The first warning, or null when no time has been set. */
    private function startOf(stdClass $race): ?int
    {
        return preg_match('/^\d\d:\d\d$/', (string) ($race->time ?? ''))
            ? $this->irish("{$race->date} {$race->time}")
            : null;
    }

    /** The races in which this person is the Person In Charge of someone else's boat, with what they need to act for it. */
    private function inCharge(string $myId): array
    {
        $out = [];
        foreach (
            $this->q("SELECT id, body FROM {docs} WHERE col = 'crewlists' AND gone = 0 AND body LIKE ?", [
                '%"pic":"' . $myId . '"%',
            ])
            as $row
        ) {
            // the search above is only a quick first sieve through the text
            $crewList = json_decode($row['body']);
            if (($crewList->pic ?? '') !== $myId || ($crewList->owner ?? $myId) === $myId) {
                continue;
            }
            $portal = $this->doc('portal', $crewList->owner);
            $sent = $portal->entries->{$crewList->eid} ?? null;
            // the race office's record of this entry, which says whether it was declined
            $entry = null;
            foreach ($this->all('entries') as $onFile) {
                if (
                    ($onFile->portal->uid ?? '') === $crewList->owner &&
                    ($onFile->portal->eid ?? '') === $crewList->eid
                ) {
                    $entry = $onFile;
                }
            }
            if (!($sent instanceof stdClass) || ($sent->withdrawn ?? false) || ($entry->status ?? '') === 'rejected') {
                continue;
            }
            $day = $this->doc('raceday', "{$crewList->owner}~{$crewList->eid}") ?? new stdClass();
            unset($day->log);
            $boat = $portal->boats->{$crewList->bid} ?? null;
            $out[] = [
                'owner' => $crewList->owner,
                'eid' => $crewList->eid,
                'raceId' => $crewList->raceId,
                'boat' => self::word($boat->name ?? null),
                'sail' => self::word($boat->sail ?? null),
                'ownerName' => $this->personName($crewList->owner),
                'signed' => isset($sent->decl),
                'day' => $day,
            ];
        }
        return $out;
    }

    /** The signed-in person's race day records, and the boats they are Person In Charge of. */
    public function dayView(array $user): array
    {
        $out = [];
        foreach (
            $this->q("SELECT id, body FROM {docs} WHERE col = 'raceday' AND gone = 0 AND id LIKE ?", [
                $user['id'] . '~%',
            ])
            as $row
        ) {
            $day = json_decode($row['body']);
            unset($day->log);
            $out[substr($row['id'], strlen($user['id']) + 1)] = $day;
        }
        return ['days' => (object) $out, 'charge' => $this->inCharge($user['id'])];
    }

    /**
     * Everything that is said on race day; $input->do says what. Four people can do it:
     * - the owner, for their own entry ($input->eid);
     * - the Person In Charge the owner named on the crew list, for that one race ($input->owner and eid);
     * - the boat's crew manager, but only whether it will start ($input->owner and eid);
     * - the race office, for any boat ($input->entry, the id in its own records).
     */
    public function dayDo(array $user, stdClass $input): array
    {
        $text = fn(string $name): string => self::word($input->$name ?? null);
        return $this->change(function (int $rev) use ($user, $text, $input) {
            // Which entry is it, and may this person speak for it?
            $office = $user['role'] === 'admin' && $text('entry') !== '';
            if ($office) {
                $entry =
                    $this->doc('entries', $text('entry')) ??
                    throw new Refused('entry', 404, 'That entry is not on file.');
                $key = isset($entry->portal->uid)
                    ? "{$entry->portal->uid}~{$entry->portal->eid}"
                    : 'office~' . $text('entry');
                $raceId = $entry->raceId;
            } else {
                // the owner, the Person In Charge named on this race's crew list, or the boat's crew manager, who can
                // only say whether the boat starts
                $owner = $text('owner') ?: $user['id'];
                $entry = $this->doc('portal', $owner)->entries->{$text('eid')} ?? null;
                $pic = $owner !== $user['id'] && $this->picOf($owner, $text('eid')) === $user['id'];
                $manager =
                    $text('do') === 'start' &&
                    $this->managerOf($owner, self::word($entry->bid ?? null)) === $user['id'];
                if ($owner !== $user['id'] && !$pic && !$manager) {
                    throw new Refused('entry', 404, 'You are not the Person In Charge of that boat for this race.');
                }
                if (!($entry instanceof stdClass) || ($entry->withdrawn ?? false)) {
                    throw new Refused('entry', 404, 'That entry has been withdrawn.');
                }
                $key = $owner . '~' . $text('eid');
                $raceId = $entry->raceId;
            }
            // Who said it, for the history, and when the race started. A race with no start time counts as starting
            // at midnight.
            $race = $this->doc('races', $raceId) ?? throw new Refused('entry', 404, 'That race is not on file.');
            $now = $this->now();
            $who =
                $this->personName($user['id']) .
                match (true) {
                    $office => ' (race office)',
                    $pic => ' (Person In Charge)',
                    default => self::asManager($user, $owner),
                };
            $start = $this->startOf($race) ?? $this->irish("{$race->date} 00:00");
            $day = $this->doc('raceday', $key) ?? new stdClass();
            $note = mb_substr($text('note'), 0, 500);
            switch ($text('do')) {
                // whether the boat will start. The owner can change it until the start
                case 'start':
                    if (!$office && $this->started($race)) {
                        throw new Refused('closed', 400, 'The race has started. Contact the race office.');
                    }
                    if (!in_array($text('v'), ['yes', 'no'], true)) {
                        throw new Refused('invalid_argument', 400, 'Say whether you will start.');
                    }
                    $day->start = (object) ['v' => $text('v'), 'at' => $now, 'by' => $who];
                    $msg = $text('v') === 'yes' ? 'Will start' : 'Will not start';
                    break;
                case 'sign': // the declaration before the race, signed by the Person In Charge for the owner
                    if ($office || $owner === $user['id']) {
                        throw new Refused('invalid_argument');
                    }
                    $this->signForOwner($rev, $text, $input, $owner, $user['id'], $race);
                    $msg = 'Start declaration signed by ' . mb_substr($text('name'), 0, 190) . ', Person In Charge';
                    break;
                // retired. Takes the place of a finish given by mistake
                case 'retire':
                    if ($now < $start) {
                        throw new Refused(
                            'early',
                            400,
                            'The race has not started. Say that you will not start instead.',
                        );
                    }
                    $time = $this->clock($text('time'), $start, $now, 'retirement');
                    $day->retired = (object) ['time' => $time, 'note' => $note, 'at' => $now, 'by' => $who];
                    unset($day->finish);
                    $msg = 'Retired at ' . str_replace('T', ' ', $time) . ($note !== '' ? ": $note" : '');
                    break;
                // finished, with the finish declaration. Takes the place of a retirement
                case 'finish':
                    if ($now < $start) {
                        throw new Refused('early', 400, 'The race has not started.');
                    }
                    $time = $this->clock($text('time'), $start, $now, 'finish');
                    $day->finish = $this->finishDeclared($text, $input, $time, $now, $who, $note);
                    unset($day->retired);
                    $msg =
                        'Finished at ' .
                        str_replace('T', ' ', $time) .
                        ', declared by ' .
                        $day->finish->name .
                        '. Penalties: ' .
                        $day->finish->penalties .
                        (isset($day->finish->authority) ? ". Instructions from {$day->finish->authority->who}" : '') .
                        ($note !== '' ? ". Note: $note" : '');
                    break;
                // the race office takes back a finish or retirement
                case 'clear':
                    if (!$office) {
                        throw new Refused('invalid_argument', 403);
                    }
                    unset($day->finish, $day->retired);
                    $msg = 'Finish and retirement cleared';
                    break;
                default:
                    throw new Refused('invalid_argument');
            }
            $day->raceId = $raceId;
            $day->log = array_slice([...$day->log ?? [], (object) ['at' => $now, 'who' => $who, 'msg' => $msg]], -60);
            $this->store(
                $rev,
                'raceday',
                $key,
                json_encode($day, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR),
            );
            return [];
        });
    }

    /**
     * Whether the entry declaration can no longer be signed: the race office has closed the declarations, or a cut-off
     * is set for the race and has passed. The start by itself closes nothing. The same rule as Rules.declOpen in
     * app/lib.js.
     */
    private function signingClosed(stdClass $race): bool
    {
        return ($race->declClosed ?? false) ||
            (($race->declBy ?? '') !== '' && $this->irish(str_replace('T', ' ', $race->declBy)) <= $this->now());
    }

    /**
     * The declaration before the race, signed by the Person In Charge in the owner's place. It goes into the
     * owner's own record, where the owner's signature would be, and `pic` says whose account signed it. It is refused
     * when declarations have closed or it is signed already, as it is for the owner (writeOne in app.php).
     */
    private function signForOwner(
        int $rev,
        callable $text,
        stdClass $input,
        string $owner,
        string $pic,
        stdClass $race,
    ): void {
        if (($input->agree ?? false) !== true || ($input->privacy ?? false) !== true || $text('name') === '') {
            throw new Refused('invalid_argument', 400, 'Tick both statements and type your full name.');
        }
        $closed = $this->signingClosed($race);
        $portal = $this->doc('portal', $owner);
        if ($closed || isset($portal->entries->{$text('eid')}->decl)) {
            throw new Refused(
                'closed',
                400,
                $closed ? self::SIGNING_CLOSED : 'The start declaration for this race is already signed.',
            );
        }
        $portal->entries->{$text('eid')}->decl = (object) [
            'name' => mb_substr($text('name'), 0, 190),
            'at' => $this->now(),
            'ver' => (int) ($input->ver ?? 1),
            'pic' => $pic,
        ];
        $this->store(
            $rev,
            'portal',
            $owner,
            json_encode(
                $portal,
                JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION | JSON_THROW_ON_ERROR,
            ),
        );
    }

    /**
     * Checks a finish declaration and makes what is stored from it. $text reads one field of $input. The questions
     * about penalties and instructions both have to be answered, even if the answer is none.
     */
    private function finishDeclared(
        callable $text,
        stdClass $input,
        string $time,
        int $now,
        string $who,
        string $note,
    ): stdClass {
        if (($input->correct ?? false) !== true || $text('name') === '') {
            throw new Refused('invalid_argument', 400, 'Tick the finish declaration and type your full name.');
        }
        // penalties taken while racing: a plain "none", or what they were
        $pen = mb_substr($text('penalties'), 0, 1000);
        if (!in_array($text('pen'), ['none', 'yes'], true) || ($text('pen') === 'yes' && $pen === '')) {
            throw new Refused('invalid_argument', 400, 'Say whether you took any penalties, and if so what they were.');
        }
        // instructions from the Coastguard, a harbour authority or similar, and any use of the engine that followed
        $told = null;
        if ($text('told') === 'yes') {
            $authority = $input->authority ?? null;
            $words = fn(string $name, int $max = 500): string => mb_substr(
                self::word($authority->$name ?? null),
                0,
                $max,
            );
            if (!($authority instanceof stdClass) || $words('who') === '' || $words('what') === '') {
                throw new Refused('invalid_argument', 400, 'Say who gave the instructions and what they were.');
            }
            $told = (object) array_filter(
                [
                    'who' => $words('who', 190),
                    'what' => $words('what', 1000),
                    'engineOn' => $words('engineOn'),
                    'engineOff' => $words('engineOff'),
                    'conditions' => $words('conditions'),
                    'other' => $words('other', 1000),
                ],
                fn($value) => $value !== '',
            );
        } elseif ($text('told') !== 'no') {
            throw new Refused(
                'invalid_argument',
                400,
                'Say whether you were given instructions by the Coastguard, a harbour authority or similar.',
            );
        }
        return (object) ([
            'time' => $time,
            'name' => mb_substr($text('name'), 0, 190),
            'note' => $note,
            'penalties' => $text('pen') === 'yes' ? $pen : 'none',
            'at' => $now,
            'by' => $who,
        ] + ($told ? ['authority' => $told] : []));
    }

    /**
     * A time as typed (Irish and UK time) for a finish or a retirement ($what), checked against the start and
     * against now. Five minutes ahead are allowed, for a phone with a fast clock.
     */
    private function clock(string $time, int $start, int $now, string $what): string
    {
        if (
            !preg_match('/^(\d{4}-\d\d-\d\d)T(\d\d:\d\d)(:\d\d)?$/', $time, $match) ||
            date_create("{$match[1]} {$match[2]}") === false
        ) {
            throw new Refused('time', 400, "Give the date and time of your $what.");
        }
        $time = $match[1] . 'T' . $match[2] . ($match[3] ?? '' ?: ':00');
        $ms = $this->irish($time);
        if ($ms < $start || $ms > $now + 300000) {
            throw new Refused(
                'time',
                400,
                $ms < $start ? 'That is before the start of the race.' : 'That time is in the future.',
            );
        }
        return $time;
    }

    /* ---------- the feed for other race software ---------- */
    /** Switches the feed on with a new key, or off. The key is shown once; only its fingerprint is kept. */
    public function feedKey(bool $on): array
    {
        $key = $on ? 'isora_' . bin2hex(random_bytes(20)) : '';
        $this->put(
            'settings/feedkey',
            $on ? json_encode(['hash' => hash('sha256', $key), 'made' => $this->now()]) : null,
        );
        return $on ? ['key' => $key] : [];
    }

    /** Refuses the entries feed unless it is switched on and the key matches. */
    public function feedAllowed(string $key): void
    {
        $access = $this->doc('settings', 'feedkey');
        if (!$access) {
            throw new Refused('off', 404, 'The entries feed is switched off.');
        }
        if ($key === '' || !hash_equals((string) $access->hash, hash('sha256', $key))) {
            throw new Refused('key', 401, 'A valid API key is required.');
        }
    }

    /** The newest item of a dated list that is not after the given time. */
    private static function latest(array $list, int $at): ?stdClass
    {
        $best = null;
        foreach ($list as $item) {
            if ($item->at <= $at && (!$best || $item->at >= $best->at)) {
                $best = $item;
            }
        }
        return $best;
    }

    /**
     * The answer of the feed: one race by its id, or all published races, with their boats when $boats is true.
     * Never contact or crew details.
     */
    public function raceFeed(?string $id, bool $boats): array
    {
        if ($boats || $id !== null) {
            try {
                $this->ratingsDue() && $this->ratingsRun(); // so the other race office never reads a rating that is about to change
            } catch (\Throwable $error) {
                error_log('ISORA Race Desk: ratings could not be looked up: ' . $error->getMessage());
            }
        }
        $seasons = array_filter($this->all('seasons'), fn($season) => ($season->status ?? '') !== 'draft');
        $races = array_filter(
            $this->all('races'),
            fn($race) => ($race->published ?? false) && isset($seasons[$race->seasonId]),
        );
        if ($id !== null) {
            $races = isset($races[$id]) ? [$id => $races[$id]] : throw new Refused('race', 404, 'Race not found.');
            $boats = true;
        }
        uasort($races, fn($a, $b) => [$a->date, $a->time ?? '', $a->code] <=> [$b->date, $b->time ?? '', $b->code]);
        $by = $boats ? $this->feedEntries($races) : [];
        $out = [];
        foreach ($races as $rid => $race) {
            $start = $this->startOf($race);
            $item = [
                'id' => (string) $rid,
                'code' => $race->code,
                'name' => "{$race->code} - {$race->name}",
                'date' => $race->date,
                'start' => $start === null ? null : self::utc($start),
                'status' => $race->status,
                'from' => $race->from ?? '' ?: null,
                'to' => $race->to ?? '' ?: null,
                'miles' => $race->miles ?? null,
                'rating_deadline' => empty($race->ratingBy) ? null : self::utc($this->irish($race->ratingBy)),
            ];
            $out[] = $id === null && $boats ? $item + ['entries' => $by[$rid] ?? []] : $item;
        }
        return ['generated' => self::utc($this->now())] +
            ($id === null ? ['races' => $out] : ['race' => $out[0], 'entries' => $by[$id] ?? []]);
    }

    /**
     * The boats of these races for the feed: race id => boats. Only accepted entries. The rating and certificate
     * are worked out here and now, so no race office page has to be open.
     */
    private function feedEntries(array $races): array
    {
        $boats = $this->all('boats');
        $people = $this->all('skippers');
        $portals = $this->all('portal');
        $days = $this->all('raceday');
        $now = $this->now();
        $out = [];
        foreach ($this->all('entries') as $eid => $entry) {
            $race = $races[$entry->raceId] ?? null;
            $boat = $boats[$entry->boatId] ?? null;
            $sent = isset($entry->portal->uid)
                ? $portals[$entry->portal->uid]->entries->{$entry->portal->eid} ?? null
                : null;
            if (!$race || !$boat || $entry->status !== 'accepted' || ($sent->withdrawn ?? false)) {
                continue;
            }
            $rate = $this->raceRating($entry, $boat, $race, $sent, $now);
            $said = $rate->said;
            $day =
                $days[isset($entry->portal->uid) ? "{$entry->portal->uid}~{$entry->portal->eid}" : "office~$eid"] ??
                null;
            $out[$entry->raceId][] = [
                'id' => (string) $eid,
                'boat' => $boat->name,
                'sail_number' => $boat->sail,
                'type' => $boat->design ?? '',
                'class' => $entry->cls,
                'club' => $boat->club ?? '',
                'skipper' => $people[$entry->skipperId ?? '']->name ?? '',
                'rating_system' => str_starts_with($entry->cls ?? '', 'YTC') ? 'YTC' : 'IRC',
                'rating' => $rate->tcc === null ? null : (float) $rate->tcc,
                // list: looked up. office: set by the race office. entered: typed in, before ratings were looked up
                'rating_source' => $rate->source === 'deadline' ? 'entered' : $rate->source,
                'rating_final' => $rate->final,
                'certificate' => $rate->cert,
                // office: set by the race office after the deadline, whatever the skipper said
                'certificate_source' => $rate->source === 'office' ? 'office' : ($said ? 'declared' : 'assumed'),
                'certificate_declared_at' => $said && $said->v === $rate->cert ? self::utc($said->at) : null,
                'certificate_issued' => $rate->issued,
                'certificate_number' => $rate->no,
                'secondary_available' =>
                    ($boat->list->st ?? '') === 'ok'
                        ? $boat->list->s !== null
                        : (self::latest($boat->ratings ?? [], $now)->s ?? null) !== null,
                // "IRC Class 0", 1 or 2 from the season's rating bands; null while the boat has no rating or is
                // not rated under IRC
                'irc_class' =>
                    $this->ircClass(
                        $this->doc('seasons', (string) ($race->seasonId ?? '')),
                        (string) $entry->cls,
                        $rate->tcc === null ? null : (float) $rate->tcc,
                    ) ?:
                    null,
                'double_handed' => $this->twoUp($entry) || (bool) preg_match('/2[\s-]*hand/i', (string) $entry->cls),
                'starting' => $day->start->v ?? null,
                'retired_at' => isset($day->retired) ? self::utc($this->irish($day->retired->time)) : null,
                'finished_at' => isset($day->finish) ? self::utc($this->irish($day->finish->time)) : null,
            ];
        }
        foreach ($out as &$list) {
            usort($list, fn($a, $b) => strcasecmp($a['boat'], $b['boat']));
        }
        return $out;
    }
}
