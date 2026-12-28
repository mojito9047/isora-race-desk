<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use stdClass;

/**
 * Accepting entries by themselves, when a season asks for it ("auto": 'now', or 'paid' once nothing is owed), and
 * keeping the public entry lists up to date, so that neither needs a race office page to be open.
 *
 * Anyone can make an account, so whatever would touch a record the race office already has is left to the office: a
 * boat whose sail number is on file but not linked to this person, or a skipper of the same name.
 */
trait Accept
{
    private const BOAT_TEXT = [
        'name',
        'sail',
        'design',
        'club',
        'colour',
        'age',
        'sssn',
        'certDate',
        'certDate2',
        'callsign',
        'mmsi',
        'tracker',
        'trackerNo',
        'photo',
        'epirb',
    ];
    private const CLASSES = ['IRC', 'IRC 2-Handed', 'IRC Non-Spinnaker', 'YTC'];

    /** After a save: $paths are what changed. Runs inside the same transaction. */
    private function follow(int $rev, array $paths): void
    {
        $uids = [];
        foreach ($paths as $path) {
            [$collection, $id] = explode('/', $path, 2);
            if (in_array($collection, ['boats', 'entries', 'races'], true)) {
                $this->ratingsSoon();
            }
            if ($collection === 'portal') {
                $uids[$id] = true;
            } elseif (in_array($collection, ['seasons', 'races', 'accounts'], true)) {
                // may let waiting entries in
                foreach ($this->all('seasons') as $season) {
                    if (in_array($season->auto ?? '', ['now', 'paid'], true) && ($season->status ?? '') === 'open') {
                        $uids += array_fill_keys(array_keys($this->all('portal')), true);
                    }
                }
            }
        }
        foreach (array_keys($uids) as $uid) {
            $uid = (string) $uid;
            $done = $this->autoAccept($rev, $uid);
            if ($done) {
                $this->ratingsSoon();
            }
            if ($done || in_array("portal/$uid", $paths, true)) {
                $this->publishFor($rev, $uid, $done);
            }
        }
    }

    /** Accepts what may be accepted for one person. Gives the ids of their entries that were. */
    private function autoAccept(int $rev, string $uid): array
    {
        $portal = $this->doc('portal', $uid);
        $seasons = array_filter(
            $this->all('seasons'),
            fn($season) => in_array($season->auto ?? '', ['now', 'paid'], true) && ($season->status ?? '') === 'open',
        );
        if (!$portal || !$seasons || !isset($portal->profile)) {
            return [];
        }
        $now = $this->now();
        $races = $this->all('races');
        $dealt = [];
        foreach ($this->all('entries') as $entry) {
            if (($entry->portal->uid ?? '') === $uid) {
                $dealt[$entry->portal->eid] = true;
            }
        }
        $fees = $this->feesOf($uid);
        $done = [];
        foreach ((array) ($portal->entries ?? []) as $eid => $entry) {
            $eid = (string) $eid;
            $race = $races[$entry->raceId] ?? null;
            $season = $race ? $seasons[$race->seasonId] ?? null : null;
            $boat = $portal->boats->{$entry->bid} ?? null;
            if (
                !$season ||
                !($boat instanceof stdClass) ||
                isset($dealt[$eid]) ||
                ($entry->withdrawn ?? false) ||
                !($race->published ?? false) ||
                $race->status === 'cancelled'
            ) {
                continue;
            }
            // sent in time, and complete in time: anything later is for the race office
            $shut = empty($race->entryBy)
                ? $this->startOf($race) ?? $this->irish("{$race->date} 00:00")
                : $this->irish($race->entryBy);
            $fee = $fees["{$race->seasonId}_{$entry->bid}"] ?? null;
            if (
                $entry->at > $shut ||
                $now > $shut ||
                ($season->auto === 'paid' && $fee && ($fee['waiting'] || round($fee['due'] - $fee['paid'], 2) > 0))
            ) {
                continue;
            }
            $boatId = $this->autoBoat($rev, $uid, (string) $entry->bid, $boat, $portal->profile);
            if ($boatId === null) {
                continue;
            }
            $id = "{$entry->raceId}__$boatId";
            if ($this->q("SELECT id FROM {docs} WHERE col = 'entries' AND id = ?", [$id])->fetch()) {
                continue; // the office added, declined or deleted this boat's entry itself
            }
            $sid = (string) $race->seasonId;
            $cat = $portal->cats->{"{$sid}_{$entry->bid}"} ?? null;
            if ($cat && !$this->doc('accounts', "{$sid}__$boatId")) {
                $this->keep($rev, 'accounts', "{$sid}__$boatId", ['payments' => [], 'cat' => $cat, 'asked' => $cat]);
            }
            $this->keep($rev, 'entries', $id, [
                'raceId' => $entry->raceId,
                'boatId' => $boatId,
                'seasonId' => $sid,
                'cls' => $this->doc('boats', $boatId)->cls ?? 'IRC',
                'skipperId' =>
                    $this->autoSkipper($rev, self::word($entry->skipper ?? null), $uid, $portal->profile) ??
                    ($this->doc('boats', $boatId)->skipperId ?? ''),
                'status' => 'accepted',
                'certs' => [],
                'decl' => null,
                'portal' => ['uid' => $uid, 'eid' => $eid],
                'log' => [
                    [
                        'at' => $now,
                        'msg' =>
                            $season->auto === 'paid'
                                ? 'Entry accepted automatically, with nothing left to pay'
                                : 'Entry accepted automatically',
                    ],
                ],
            ]);
            $done[] = $eid;
        }
        return $done;
    }

    /** This person's boat in the office records, added if it is new. Null when the office has to look at it. */
    private function autoBoat(int $rev, string $uid, string $bid, stdClass $boat, stdClass $profile): ?string
    {
        $plain = fn($text): string => preg_replace('/[^A-Z0-9]/', '', strtoupper(self::word($text)));
        $sail = $plain($boat->sail ?? null);
        $known = false;
        foreach ($this->all('boats') as $id => $onFile) {
            if (($onFile->portal->uid ?? '') === $uid && ($onFile->portal->bid ?? '') === $bid) {
                return (string) $id;
            }
            $known = $known || $plain($onFile->sail ?? null) === $sail;
        }
        if (
            $known ||
            $sail === '' ||
            self::word($boat->name ?? null) === '' ||
            !in_array($boat->cls ?? null, self::CLASSES, true)
        ) {
            return null;
        }
        $skipperId = $this->autoSkipper($rev, self::word($profile->name ?? null), $uid, $profile);
        if ($skipperId === null) {
            return null;
        }
        $doc = [
            'cls' => $boat->cls,
            'skipperId' => $skipperId,
            'ratings' => [],
            'portal' => ['uid' => $uid, 'bid' => $bid],
            'portalAt' => $boat->at,
        ];
        foreach (self::BOAT_TEXT as $field) {
            if (is_scalar($boat->$field ?? null)) {
                $doc[$field] = is_string($boat->$field) ? mb_substr(trim($boat->$field), 0, 190) : $boat->$field;
            }
        }
        $rate = fn($value) => (is_int($value) || is_float($value)) && $value >= 0.3 && $value <= 3 ? $value : null;
        if ($rate($boat->tcc ?? null) !== null || $rate($boat->tcc2 ?? null) !== null) {
            $doc['ratings'][] = [
                'p' => $rate($boat->tcc ?? null),
                's' => $rate($boat->tcc2 ?? null),
                'at' => $boat->at,
                'src' => 'portal',
            ];
        }
        $id = bin2hex(random_bytes(6));
        $this->keep($rev, 'boats', $id, $doc);
        return $id;
    }

    /** The skipper's record. For the person themselves, null when someone of that name is on file without an account. */
    private function autoSkipper(int $rev, string $name, string $uid, stdClass $profile): ?string
    {
        $self = $this->sameName($name, self::word($profile->name ?? null));
        $found = null;
        foreach ($this->all('skippers') as $id => $skipper) {
            if ($self && ($skipper->uid ?? '') === $uid) {
                return (string) $id;
            }
            if ($this->sameName($skipper->name ?? '', $name)) {
                $found = (string) $id;
            }
        }
        if ($name === '') {
            return '';
        }
        if ($found !== null) {
            return $self ? null : $found;
        }
        $doc = ['name' => mb_substr($name, 0, 190)];
        if ($self) {
            foreach ((array) $profile as $field => $value) {
                if ($field !== 'at' && is_string($value)) {
                    $doc[$field] = mb_substr($value, 0, 1000);
                }
            }
            $doc['uid'] = $uid;
        }
        $id = bin2hex(random_bytes(6));
        $this->keep($rev, 'skippers', $id, $doc);
        return $id;
    }

    /** Whether two names are the same once case, accents, spaces and punctuation are ignored. */
    private function sameName(string $one, string $other): bool
    {
        $slug = function (string $name): string {
            $name = class_exists(\Normalizer::class)
                ? (string) \Normalizer::normalize($name, \Normalizer::FORM_D)
                : $name;
            return trim(
                preg_replace('/[^\p{L}\p{N}]+/u', '-', mb_strtolower(preg_replace('/\p{M}/u', '', $name))),
                '-',
            );
        };
        return $slug($one) === $slug($other);
    }

    /** Stores a document from an array, encoded the one way every part of the system expects. */
    private function keep(int $rev, string $col, string $id, array $doc): void
    {
        $this->store(
            $rev,
            $col,
            $id,
            json_encode(
                $doc,
                JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION | JSON_THROW_ON_ERROR,
            ),
        );
    }

    /* ---------- the public entry lists, by the same rules as Admin.projection in admin.js ---------- */
    private function publishFor(int $rev, string $uid, array $done): void
    {
        $portal = $this->doc('portal', $uid);
        $entries = $this->all('entries');
        $touched = [];
        foreach ($entries as $entry) {
            if (($entry->portal->uid ?? '') === $uid) {
                $touched[$entry->raceId] = true;
            }
        }
        if ($touched) {
            $this->publishRaces($rev, array_map('strval', array_keys($touched)), $entries);
        }
        if ($done) {
            $feedback = $this->doc('feedback', $uid) ?? new stdClass();
            $feedback->entries = self::obj($feedback->entries ?? null);
            $feedback->accounts = self::obj($feedback->accounts ?? null);
            foreach ($done as $eid) {
                $feedback->entries->$eid = ['status' => 'accepted', 'note' => ''];
            }
            foreach ($this->feesOf($uid) as $key => $fee) {
                $feedback->accounts->$key = ['due' => $fee['due'], 'paid' => $fee['paid'], 'cat' => $fee['cat']];
            }
            $this->keep($rev, 'feedback', $uid, (array) $feedback);
        }
    }

    /** Raise this when the published entry lists gain or change a field, so that every site rewrites them after the update. */
    private const LISTS_FORMAT = 2;

    /**
     * Rewrites every published entry list once after an update that changed what a list holds, so nobody has to open
     * the race office first. Costs one small query on every other request.
     */
    public function republish(): void
    {
        $format = $this->q("SELECT v FROM {meta} WHERE k = 'listsfmt'")->fetchColumn();
        if ($format !== false && (int) $format >= self::LISTS_FORMAT) {
            return;
        }
        $this->change(function (int $rev) use ($format): void {
            $entries = $this->all('entries');
            foreach (array_keys($this->all('races')) as $rid) {
                try {
                    // one race that cannot be rewritten must not stop the others, or be tried again on every request
                    $this->publishRaces($rev, [(string) $rid], $entries);
                } catch (\Throwable $error) {
                    error_log(
                        "ISORA Race Desk: the entry list of race $rid could not be rewritten: " .
                            $error->getMessage() .
                            ' at ' .
                            basename($error->getFile()) .
                            ':' .
                            $error->getLine(),
                    );
                }
            }
            $this->q(
                $format === false
                    ? "INSERT INTO {meta} (k, v) VALUES ('listsfmt', ?)"
                    : "UPDATE {meta} SET v = ? WHERE k = 'listsfmt'",
                [self::LISTS_FORMAT],
            );
        });
    }

    /**
     * Rewrites the published entry list (public/e_<race>) of each race given: what visitors see, with no contact
     * details. The race office's page writes the same list from admin.js; keep the two in step.
     */
    private function publishRaces(int $rev, array $ids, array $entries): void
    {
        $now = $this->now();
        $races = $this->all('races');
        $seasons = $this->all('seasons');
        $boats = $this->all('boats');
        $people = $this->all('skippers');
        $portals = $this->all('portal');
        foreach ($ids as $rid) {
            $race = $races[$rid] ?? null;
            if (!$race || !($race->published ?? false) || ($seasons[$race->seasonId]->status ?? 'draft') === 'draft') {
                continue;
            }
            $items = [];
            foreach ($entries as $id => $entry) {
                if ($entry->raceId !== $rid || $entry->status === 'rejected') {
                    continue;
                }
                $boat = $boats[$entry->boatId] ?? new stdClass();
                $sent = isset($entry->portal->uid)
                    ? $portals[$entry->portal->uid]->entries->{$entry->portal->eid} ?? null
                    : null;
                $rate = $this->raceRating($entry, $boat, $race, $sent, $now);
                $items[] =
                    [
                        'id' => (string) $id,
                        'boat' => $boat->name ?? '',
                        'sail' => $boat->sail ?? '',
                        'design' => $boat->design ?? '',
                        'club' => $boat->club ?? '',
                        'cls' => $entry->cls,
                        'skipper' => $people[$entry->skipperId ?? '']->name ?? '',
                        'rating' => $rate->tcc,
                        'cert' => $rate->cert,
                        'band' => $this->ircClass(
                            $seasons[$race->seasonId] ?? null,
                            (string) $entry->cls,
                            $rate->tcc === null ? null : (float) $rate->tcc,
                        ),
                        'decl' => isset($entry->decl) || isset($sent->decl),
                        'status' => $sent->withdrawn ?? false ? 'withdrawn' : $entry->status,
                        'ref' => isset($entry->portal->uid) ? "{$entry->portal->uid}/{$entry->portal->eid}" : '',
                    ] +
                    ($this->twoUp($entry) ? ['two' => true] : []) +
                    (($entry->src ?? '') === 'results' ? ['old' => true] : []); // old: worked out from past results, so nothing is chased
            }
            usort($items, fn($a, $b) => strcasecmp($a['boat'], $b['boat']));
            $doc = ['raceId' => $rid, 'items' => $items];
            $was = $this->doc('public', "e_$rid");
            if ($items && json_encode($was) !== json_encode($doc)) {
                $this->keep($rev, 'public', "e_$rid", $doc);
            }
        }
    }
}
