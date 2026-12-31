<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use stdClass;

/**
 * Accepting entries by itself, when a season asks for it, so that no race office page has to be open. The season's
 * `auto` is 'now', or 'paid' for once nothing is owed.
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
    /**
     * Runs after every save, inside the same transaction, and does what the change leads to. $paths are the records
     * that were saved. A changed boat, entry or race may mean a rating to look up; a changed season, race or
     * account may let entries in that were waiting; an owner's own record may do both. The published entry lists need
     * nothing here: see publish.php.
     */
    private function follow(int $rev, array $paths): void
    {
        $uids = [];
        foreach ($paths as $path) {
            [$collection, $id] = explode('/', $path, 2);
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
        // for each person whose entries may be affected
        foreach (array_keys($uids) as $uid) {
            $uid = (string) $uid;
            $done = $this->autoAccept($rev, $uid);
            if ($done) {
                $this->ratingsSoon();
                $this->tellAccepted($rev, $uid, $done);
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
        $doc = (array) self::cleanBoat($boat);
        ['tcc' => $primary, 'tcc2' => $secondary] = $doc;
        unset($doc['tcc'], $doc['tcc2']);
        $doc += [
            'skipperId' => $skipperId,
            'ratings' => [],
            'portal' => ['uid' => $uid, 'bid' => $bid],
            'portalAt' => $boat->at,
        ];
        if ($primary !== null || $secondary !== null) {
            $doc['ratings'][] = ['p' => $primary, 's' => $secondary, 'at' => $boat->at, 'src' => 'portal'];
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
            $doc += (array) self::cleanOwner($profile) + ['uid' => $uid];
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

    /** Tells an owner which of their entries were accepted ($done, by the owner's entry ids) and what they owe. */
    private function tellAccepted(int $rev, string $uid, array $done): void
    {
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
