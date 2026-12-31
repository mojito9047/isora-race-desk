<?php
/**
 * People's own details, confirmed once a year. ISORA asks everyone with an account to look at their saved details each
 * year instead of typing them again, and can delete the details nobody confirmed.
 *
 * A round runs from 1 November to 31 October and has the year of the season in it. Details count as confirmed in a round
 * when they were saved or confirmed since it began: `profile.ok` in the person's own record. host/details.js asks for it.
 *
 * What happens to people who do not confirm is the race office's choice, in settings/details:
 * - mode `ask` (the default): the page asks, and nothing else happens;
 * - `remind`: two emails as well, the first on the day in `remind` (1 November unless changed, around the time of ISORA's
 *   annual general meeting) and the second two weeks later;
 * - `delete`: the emails say when the details will be deleted, which is the day in `by`, and after it they are.
 * Nobody's details are deleted without two such emails that could be sent, the second at least two weeks before, or
 * while the person is in a race that is not over.
 *
 * The same daily look also clears what was kept for a while of accounts that were deleted, see clearLeftRecords(), and
 * the photos no boat uses any more, see clearUnusedPhotos() in photo.php.
 *
 * What was sent is kept in reminders/<account>. {meta} 'detailsnext' holds when there may be something to do next.
 *
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use PDOException;
use stdClass;

trait Details
{
    private const DETAILS_DAY = 86400000;
    /** The day a round begins, as month and day. */
    private const DETAILS_FROM = '11-01';
    /** The day by which people have to confirm, unless the race office sets another. */
    private const DETAILS_BY = '10-31';
    /** The day of the first email, unless the race office sets another. */
    private const REMIND_FROM = '11-01';
    /** How many emails somebody gets in a round. */
    private const REMIND_TIMES = 2;
    /** The number of days between the emails, and the least number between the second and deleting. */
    private const REMIND_GAP = 14;
    /** How many emails one request sends at most. The rest follow ten minutes later. */
    private const REMIND_AT_ONCE = 20;

    /** Whether to look for people to remind. Asked on every request, so it only reads one number. */
    public function detailsDue(): bool
    {
        $next = $this->q("SELECT v FROM {meta} WHERE k = 'detailsnext'")->fetchColumn();
        return $next === false || (int) $next <= $this->now();
    }

    /**
     * What a page may know: for everyone `ask` (whether to ask them now), `year` and `until` (the day their details
     * are deleted if they do not confirm, or 0). The race office also gets `from` (when the round began), `first` (when
     * the first email goes out), `end` (the day to confirm by) and `reminded`, how many emails each person got in the
     * round and when the last one went.
     */
    private function detailsView(array $user): array
    {
        $now = $this->now();
        $year = self::roundOf($now);
        $settings = $this->doc('settings', 'details') ?? new stdClass();
        $deleting = ($settings->mode ?? 'ask') === 'delete';
        $since = $this->roundStart($year);
        $profile = $this->profile($user['id']);
        $end = $this->roundEnd($year, $settings);
        $warned = $this->remindersOf($user['id'], $year, true);
        $until = max($end, $warned ? end($warned)->until : 0);
        $until = $deleting && !$this->warnedLastRound($user['id'], $year) ? $until : 0;
        $out = [
            'ask' => $profile && self::confirmedAt($profile) < $since,
            'year' => $year,
            'until' => $until > $now ? $until : 0,
        ];
        if ($user['role'] === 'admin') {
            $reminded = new stdClass();
            foreach ($this->all('reminders') as $uid => $record) {
                if ($record->year === $year) {
                    $reminded->$uid = ['count' => count($record->sent), 'at' => end($record->sent)->at];
                }
            }
            $out += [
                'from' => $since,
                'first' => $this->remindFrom($year, $settings),
                'end' => $end,
                'reminded' => $reminded,
            ];
        }
        return $out;
    }

    /** The work, for a page that also asked for something else: a fault goes to the error log and no further. */
    public function detailsQuietly(): void
    {
        try {
            $this->detailsRun();
        } catch (\Throwable $error) {
            error_log('ISORA Race Desk: reminders about details could not be sent: ' . $error->getMessage());
        }
    }

    /** Looks again at the next request: the race office changed the settings. */
    private function detailsSoon(): void
    {
        $this->q("UPDATE {meta} SET v = 0 WHERE k = 'detailsnext'");
    }

    /**
     * Sends the reminders and deletes the details that are due. It can be called at any time and by anybody: nothing
     * happens unless something is due, and when two requests come at once only one does the work.
     */
    public function detailsRun(): void
    {
        $now = $this->now();
        if (!$this->detailsClaim($now)) {
            return;
        }
        $this->clearLeftRecords();
        $this->clearUnusedPhotos();
        $settings = $this->doc('settings', 'details') ?? new stdClass();
        $mode = $settings->mode ?? 'ask';
        $next = $now + self::DETAILS_DAY;
        if (in_array($mode, ['remind', 'delete'], true)) {
            if ($mode === 'delete') {
                $this->deleteUnconfirmed($settings, $now);
            }
            $left = $this->remindPeople($settings, $now);
            $next = $left ? $now + 600000 : $next;
        }
        $this->q("UPDATE {meta} SET v = ? WHERE k = 'detailsnext'", [$next]);
    }

    /** Whoever moves the time on first does the work. If that request dies, another may try after ten minutes. */
    private function detailsClaim(int $now): bool
    {
        if (!$this->q("SELECT v FROM {meta} WHERE k = 'detailsnext'")->fetch()) {
            try {
                $this->q("INSERT INTO {meta} (k, v) VALUES ('detailsnext', 0)");
            } catch (PDOException) {
                // another request got there first
            }
        }
        return $this->q("UPDATE {meta} SET v = ? WHERE k = 'detailsnext' AND v <= ?", [
            $now + 600000,
            $now,
        ])->rowCount() > 0;
    }

    /** The year of the round that a moment falls in. */
    private static function roundOf(int $now): int
    {
        $day = new \DateTime('@' . intdiv($now, 1000));
        $day->setTimezone(new \DateTimeZone('Europe/Dublin'));
        return (int) $day->format('Y') + ($day->format('m-d') >= self::DETAILS_FROM ? 1 : 0);
    }

    /**
     * The moment of a day and time in a round. $day is month and day as saved in the settings, or null or nonsense for
     * the usual day. The months before the round's first day belong to the season's year, the others to the year before.
     */
    private function inRound(int $year, ?string $day, string $usual, string $time): int
    {
        $day = preg_match('/^\d\d-\d\d$/', $day ?? '') ? $day : $usual;
        return $this->irish(($day >= self::DETAILS_FROM ? $year - 1 : $year) . "-$day $time");
    }

    /** When a round began: details confirmed before that no longer count in it. */
    private function roundStart(int $year): int
    {
        return $this->inRound($year, self::DETAILS_FROM, self::DETAILS_FROM, '00:00');
    }

    /** By when people have to confirm in a round: the end of the day the race office set. */
    private function roundEnd(int $year, stdClass $settings): int
    {
        return $this->inRound($year, $settings->by ?? null, self::DETAILS_BY, '23:59');
    }

    /** When the first email of a round goes out: the morning of the day the race office set. */
    private function remindFrom(int $year, stdClass $settings): int
    {
        return $this->inRound($year, $settings->remind ?? null, self::REMIND_FROM, '09:00');
    }

    /** When somebody last saved or confirmed their details. Records from before 0.17.0 only say when they were saved. */
    private static function confirmedAt(stdClass $profile): int
    {
        return (int) ($profile->ok ?? ($profile->at ?? 0));
    }

    /** The people with details they have not confirmed in a round: account => their own record. */
    private function unconfirmed(int $year): array
    {
        $since = $this->roundStart($year);
        return array_filter(
            $this->all('portal'),
            fn($portal) => ($portal->profile ?? null) instanceof stdClass &&
                self::confirmedAt($portal->profile) < $since,
        );
    }

    /**
     * Sends each person who has not confirmed the email that is due, if any. Stops when an email cannot be sent, and
     * tells the race office so in settings/details. Gives whether there are more to send.
     */
    private function remindPeople(stdClass $settings, int $now): bool
    {
        $year = self::roundOf($now);
        $deleting = $settings->mode === 'delete';
        $from = $this->remindFrom($year, $settings);
        $end = $this->roundEnd($year, $settings);
        $gap = self::REMIND_GAP * self::DETAILS_DAY;
        $sent = 0;
        foreach (array_keys($this->unconfirmed($year)) as $uid) {
            $uid = (string) $uid;
            $before = $this->remindersOf($uid, $year, $deleting);
            $done = count($before) >= self::REMIND_TIMES || ($deleting && $this->warnedLastRound($uid, $year));
            if ($done || $now < ($before ? end($before)->at + $gap : $from)) {
                continue;
            }
            $user = $this->userById($uid);
            if (!$user) {
                continue;
            }
            if ($sent >= self::REMIND_AT_ONCE) {
                return true;
            }
            // A date once given is kept. After a late start it is moved on, so that there are two weeks after each email.
            $gaps = self::REMIND_TIMES - count($before);
            $until = max($end, $now + $gaps * $gap, $before ? end($before)->until : 0);
            if (!$this->sendReminder($user, $year, $deleting ? $until : 0)) {
                $this->mailTrouble($now);
                return false;
            }
            $before[] = (object) ['at' => $now, 'until' => $deleting ? $until : 0];
            $this->change(fn(int $rev) => $this->keep($rev, 'reminders', $uid, ['year' => $year, 'sent' => $before]));
            $sent++;
        }
        $this->mailTrouble(null);
        return false;
    }

    /**
     * The emails somebody got in a round. When details will be deleted, only those that said so count: the others
     * are no warning.
     */
    private function remindersOf(string $uid, int $year, bool $deleting): array
    {
        $record = $this->doc('reminders', $uid);
        return ($record->year ?? 0) === $year
            ? array_values(array_filter($record->sent, fn($email) => !$deleting || $email->until > 0))
            : [];
    }

    /**
     * Whether somebody got all the warnings of the round before, and only still has their details because of a race.
     * They are not warned again: the details go two weeks after that race, unless they confirm.
     */
    private function warnedLastRound(string $uid, int $year): bool
    {
        return count($this->remindersOf($uid, $year - 1, true)) >= self::REMIND_TIMES;
    }

    /** One reminder. $until is when the details will be deleted, or 0 when they will not be. */
    private function sendReminder(array $user, int $year, int $until): bool
    {
        $day = (new \DateTime('@' . intdiv($until, 1000)))->setTimezone(new \DateTimeZone('Europe/Dublin'));
        return $this->mail(
            $user['email'],
            "Are your details for ISORA $year still right?",
            'Hello ' . self::nameInEmail($user['name']) . ",\n\n" .
                "ISORA asks everyone once a year to check the details they gave: how to reach you, and who to call ashore.\n\n" .
                "Sign in here, look at them, and press one button if they are still right:\n{$this->page(
                    'details=1',
                )}\n\n" .
                ($until
                    ? "If you do not confirm them by {$day->format(
                        'j F Y',
                    )}, we delete them. You can still sign in after that, and enter them again if you want to race.\n\n"
                    : '') .
                "Irish Sea Offshore Racing Association\n",
        );
    }

    /** Notes for the race office since when emails cannot be sent, or with null that they can. */
    private function mailTrouble(?int $since): void
    {
        $settings = $this->doc('settings', 'details');
        if (!$settings || isset($settings->failed) === ($since !== null)) {
            return;
        }
        if ($since === null) {
            unset($settings->failed);
        } else {
            $settings->failed = $since;
        }
        $this->change(fn(int $rev) => $this->keep($rev, 'settings', 'details', $settings));
    }

    /**
     * Deletes the details of everyone who was warned twice and still did not confirm. The round before counts too,
     * because nobody may have opened the race desk on its last day. Invitations nobody accepted go in the same round.
     */
    private function deleteUnconfirmed(stdClass $settings, int $now): void
    {
        $this->crewTable();
        $busy = null;
        foreach ([self::roundOf($now) - 1, self::roundOf($now)] as $year) {
            if ($now <= $this->roundEnd($year, $settings)) {
                continue;
            }
            $this->q("DELETE FROM {crew} WHERE user_id = '' AND expires < ?", [
                $now - self::REMIND_GAP * self::DETAILS_DAY,
            ]);
            foreach (array_keys($this->unconfirmed($year)) as $uid) {
                $uid = (string) $uid;
                $warned = $this->remindersOf($uid, $year, true);
                $busy ??= $this->peopleRacing($now);
                if (count($warned) >= self::REMIND_TIMES && $now > end($warned)->until && !isset($busy[$uid])) {
                    $this->clearDetails($uid, $this->roundStart($year));
                }
            }
        }
    }

    /** Whether a race is still ahead or started less than two weeks ago. Not when it was cancelled or is not on file. */
    private function raceNotLongOver(?stdClass $race, int $now): bool
    {
        return $race &&
            ($race->status ?? '') !== 'cancelled' &&
            $this->startOrDayEnd($race) > $now - self::REMIND_GAP * self::DETAILS_DAY;
    }

    /**
     * Deletes the crew lists, race day records and waiting boats of owners whose accounts were deleted, once two weeks
     * have passed since the race. forgetPerson() in app.php leaves them until then. An owner is gone when they have no
     * record of their own and no account.
     */
    private function clearLeftRecords(): void
    {
        $portals = $this->all('portal');
        $isGone = fn(string $owner): bool => !isset($portals[$owner]) && $this->userById($owner) === null;
        $this->change(fn(int $rev) => $this->clearRaceRecords($rev, $isGone));
    }

    /**
     * Deletes the crew lists, race day records and waiting boats (leftboats) of every owner for whom $isWanted($owner) is
     * true, apart from those of races that are not long over. Records of entries the race office made itself (office~...)
     * have no owner, and stay.
     */
    private function clearRaceRecords(int $rev, callable $isWanted): void
    {
        $now = $this->now();
        $races = $this->all('races');
        foreach (['crewlists', 'raceday', 'leftboats'] as $collection) {
            foreach ($this->all($collection) as $id => $record) {
                $owner = strstr((string) $id, '~', true);
                if (
                    $owner !== 'office' &&
                    !$this->raceNotLongOver($races[$record->raceId ?? ''] ?? null, $now) &&
                    $isWanted($owner)
                ) {
                    $this->store($rev, $collection, (string) $id, null);
                }
            }
        }
    }

    /**
     * Everyone in a race that starts later or started less than two weeks ago: owners with an entry and people on a crew
     * list or a draft of one, as account => true. Their shore contacts may still be needed.
     */
    private function peopleRacing(int $now): array
    {
        $ahead = array_filter($this->all('races'), fn($race) => $this->raceNotLongOver($race, $now));
        $out = [];
        foreach ($this->all('portal') as $uid => $portal) {
            foreach ((array) ($portal->entries ?? []) as $entry) {
                if (isset($ahead[$entry->raceId]) && !($entry->withdrawn ?? false)) {
                    $out[$uid] = true;
                }
            }
        }
        foreach ([...array_values($this->all('crewlists')), ...array_values($this->all('crewdrafts'))] as $crewList) {
            foreach (isset($ahead[$crewList->raceId]) ? $crewList->people : [] as $person) {
                $out[$person->uid] = true;
            }
        }
        return $out;
    }

    /**
     * Deletes one person's own details, here and in the race office's copy, where only the name stays. Their account,
     * boats, entries, signed declarations and payments stay as they are. `cleared` tells their page why the details are
     * gone. Looks again inside the change, because they may have confirmed a moment ago.
     */
    private function clearDetails(string $uid, int $since): void
    {
        $this->change(function (int $rev) use ($uid, $since) {
            $portal = $this->doc('portal', $uid);
            if (!isset($portal->profile) || self::confirmedAt($portal->profile) >= $since) {
                return;
            }
            unset($portal->profile);
            $portal->cleared = $this->now();
            $this->keep($rev, 'portal', $uid, $portal);
            foreach ($this->all('skippers') as $id => $person) {
                if (($person->uid ?? '') === $uid) {
                    $this->keep($rev, 'skippers', (string) $id, ['name' => $person->name ?? '', 'uid' => $uid]);
                }
            }
            $this->store($rev, 'reminders', $uid, null);
        });
    }

    /**
     * An owner saved or confirmed their details: the race office's copy gets them at once, not only when the next boat or
     * entry is accepted. The name on file stays, because entries and results go by it.
     */
    private function renewOfficeCopy(int $rev, string $uid): void
    {
        $profile = $this->profile($uid);
        if (!$profile || !isset($profile->ok)) {
            return;
        }
        foreach ($this->all('skippers') as $id => $person) {
            if (($person->uid ?? '') !== $uid || ($person->ok ?? 0) >= $profile->ok) {
                continue;
            }
            $details = (array) self::cleanOwner($profile);
            unset($details['name']);
            $this->keep($rev, 'skippers', (string) $id, ['ok' => $profile->ok] + $details + (array) $person);
        }
    }
}
