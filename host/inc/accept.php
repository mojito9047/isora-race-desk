<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use stdClass;

/**
 * Two things the server does by itself, so that no race office page has to be open:
 *
 * 1. Accepting entries, when a season asks for it. Its `auto` is 'now', or 'paid' for once nothing is owed.
 * 2. Keeping the published entry lists (public/e_<race>) up to date after an owner's or crew manager's save, a payment,
 *    a rating look-up or an update of the race desk. What the race office itself changes is published by its own browser
 *    (Admin.background in app/admin.js), which also takes down a list that has become empty.
 *
 * Anybody can make an account, so whatever would touch a record the race office already has is left to the race
 * office: a new boat whose sail number is on file but not linked to this person, or whose owner has the name of
 * somebody on file. Such entries wait under Submissions, and so do late ones. If the owner typed on the entry is
 * somebody other than the account's own person, a person of that name on file is used.
 *
 * The race office accepts entries by hand in app/admin.js (accept), which makes the same records.
 */
trait Accept
{
    /** The fields of a boat that are copied as they are from the owner's record. */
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
    /**
     * The classes a boat can race in. 'IRC 2-Handed' can no longer be chosen, but boats saved with it still have
     * it.
     */
    private const CLASSES = ['IRC', 'IRC 2-Handed', 'IRC Non-Spinnaker', 'YTC'];

    /**
     * Runs after every save, inside the same transaction, and does what the change leads to. $paths are the records
     * that were saved. A changed boat, entry or race may mean a rating to look up; a changed season, race or
     * account may let entries in that were waiting; an owner's own record may do both and changes the entry lists.
     */
    private function follow(int $rev, array $paths): void
    {
        $uids = [];
        $decided = []; // races in which the race office saved or deleted an entry
        foreach ($paths as $path) {
            [$collection, $id] = explode('/', $path, 2);
            if ($collection === 'entries') {
                $decided[strstr($id, '__', true)] = true; // an entry's id is <race>__<boat>
            }
            if (in_array($collection, ['boats', 'entries', 'races'], true)) {
                $this->ratingsSoon();
            }
            if ($path === 'settings/details') {
                $this->detailsSoon();
            }
            if ($collection === 'portal') {
                $uids[$id] = true;
                $this->renewOfficeCopy($rev, $id);
            } elseif (in_array($collection, ['seasons', 'races', 'accounts'], true)) {
                // may let waiting entries in
                foreach ($this->all('seasons') as $season) {
                    if (in_array($season->auto ?? '', ['now', 'paid'], true) && ($season->status ?? '') === 'open') {
                        $uids += array_fill_keys(array_keys($this->all('portal')), true);
                    }
                }
            }
        }
        // The race office's page rewrites these lists as well. If it is closed straight after a decision, that never happens,
        // and a declined boat would stay on the public list.
        if ($decided) {
            $this->publishRaces($rev, array_map('strval', array_keys($decided)), $this->all('entries'));
        }
        // for each person whose entries may be affected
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

    /** Accepts what may be accepted for one person, and gives the ids of those entries. */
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
        // entries the race office already has a record of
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
            // Sent in time, and complete in time: anything later is for the race office. With no deadline the
            // race's start counts.
            $shut = empty($race->entryBy) ? $this->startOrMidnight($race) : $this->irish($race->entryBy);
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
            // the boat's account for the season, with the kind of entry the owner chose
            $cat = $portal->cats->{"{$sid}_{$entry->bid}"} ?? null;
            if ($cat && !$this->doc('accounts', "{$sid}__$boatId")) {
                $this->keep($rev, 'accounts', "{$sid}__$boatId", ['payments' => [], 'cat' => $cat, 'asked' => $cat]);
            }
            // the entry itself, as app/admin.js would make it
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

    /**
     * The race office's record of this person's boat: the one linked to it, or a new one. Null when the race office
     * has to look at it, because the boat is incomplete or its sail number is already on file.
     */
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
        // a new boat, with the ratings the owner typed as the first in its list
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

    /**
     * The race office's record of a person, in the collection that is still called skippers: the one on file, or a
     * new one. '' when there is no name. For the account's own person it is null when somebody of the same name is on file without this
     * account, because it may be somebody else.
     */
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

    /** Stores a record, encoded in the one way every part of the system expects. */
    private function keep(int $rev, string $col, string $id, array|stdClass $doc): void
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
    /**
     * Rewrites the published entry lists of the races one person is in, and tells them which of their entries were
     * accepted ($done) and what they owe.
     */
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
            $this->keep($rev, 'feedback', $uid, $feedback);
        }
    }

    /**
     * Raise this when the published entry lists gain or change a field, so that every site rewrites them after the
     * update. Version 3 is for clearOfficeCopies, which runs in the same go. Version 4 leaves out a
     * certificate that nobody recorded. Version 5 is a new order, which the race office's page arrives at as well.
     * Version 6 adds the boat's photo.
     *
     * Raise LISTS in host/sync.js with it. A race office page that was open during the update still writes the lists in
     * the old form, and these are ignored (see write in app.php) until that page is loaded again.
     */
    private const LISTS_FORMAT = 6;

    /**
     * Rewrites every published entry list once after an update that changed what a list holds, so nobody has to open
     * the race office first. In the same go it clears the race office's copies of people whose account is gone. Once
     * that is done, it costs one small query each time it is called.
     */
    public function republish(): void
    {
        $format = $this->q("SELECT v FROM {meta} WHERE k = 'listsfmt'")->fetchColumn();
        if ($format !== false && (int) $format >= self::LISTS_FORMAT) {
            return;
        }
        $this->change(function (int $rev) use ($format): void {
            $this->clearOfficeCopies($rev);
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
     * details. $entries are all entries. The race office's page writes the same list in Admin.projection
     * (app/admin.js); keep the two in step.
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
            // nothing is published about a draft season, or a race that is not published yet
            if (!$race || !($race->published ?? false) || ($seasons[$race->seasonId]->status ?? 'draft') === 'draft') {
                continue;
            }
            $items = [];
            foreach ($entries as $id => $entry) {
                if ($entry->raceId !== $rid || $entry->status === 'rejected') {
                    continue;
                }
                $boat = $boats[$entry->boatId] ?? new stdClass();
                $sent = self::sentEntry($entry, $portals);
                $rate = $this->raceRating($entry, $boat, $race, $sent, $now);
                $item =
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
                    (($boat->photo ?? '') !== '' ? ['photo' => $boat->photo] : []) +
                    ($this->isDoubleHanded($entry) ? ['two' => true] : []) +
                    (($entry->src ?? '') === 'results' ? ['old' => true] : []); // old: worked out from past results, so nothing is chased
                // Old results say what rating was used, but not from which certificate. The race office's page leaves
                // the field out as well, and the two must match or they keep replacing each other's list.
                if (isset($entry->lock) && !isset($entry->lock->cert)) {
                    unset($item['cert']);
                }
                $items[] = $item;
            }
            // the same order as listOrder in app/admin.js
            usort($items, fn($a, $b) => strcasecmp($a['boat'], $b['boat']) ?: strcmp($a['id'], $b['id']));
            $doc = ['raceId' => $rid, 'items' => $items];
            $was = $this->doc('public', "e_$rid");
            if ($items && json_encode($was) !== json_encode($doc)) {
                $this->keep($rev, 'public', "e_$rid", $doc);
            } elseif (!$items && $was) {
                $this->store($rev, 'public', "e_$rid", null); // the last boat went, and a list is never empty
            }
        }
    }
}
