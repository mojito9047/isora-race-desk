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
 * The records themselves are made in decide.php, as when the race office accepts an entry.
 */
trait Accept
{
    /**
     * Runs after every save, inside the same transaction, and does what the change leads to. $paths are the records
     * that were saved. A changed boat, entry or race may mean a rating to look up; a changed season, race or
     * account may let entries in that were waiting; an owner's own record may do both. What visitors
     * and owners see needs nothing here: see publish.php.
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
            if ($this->autoAccept($rev, (string) $uid)) {
                $this->ratingsSoon();
            }
        }
    }

    /** Accepts what may be accepted for one person, and says whether that was anything. */
    private function autoAccept(int $rev, string $uid): bool
    {
        $portal = $this->doc('portal', $uid);
        $seasons = array_filter(
            $this->all('seasons'),
            fn($season) => in_array($season->auto ?? '', ['now', 'paid'], true) && ($season->status ?? '') === 'open',
        );
        if (!$portal || !$seasons || !isset($portal->profile)) {
            return false;
        }
        $races = $this->all('races');
        $fees = $this->feesOf($uid);
        $isAnyAccepted = false;
        foreach ((array) ($portal->entries ?? []) as $eid => $sent) {
            $race = $races[$sent->raceId] ?? null;
            $season = $race ? $seasons[$race->seasonId] ?? null : null;
            if (
                $season &&
                $this->waitingEntry($uid, $portal, (string) $eid) !== null &&
                $this->isInTime($sent, $race) &&
                ($season->auto === 'now' || self::isPaid($fees["{$race->seasonId}_{$sent->bid}"] ?? null)) &&
                $this->needsNobody($uid, $portal, $sent)
            ) {
                $this->acceptByItself($rev, $uid, (string) $eid, $season->auto === 'paid');
                $isAnyAccepted = true;
            }
        }
        return $isAnyAccepted;
    }

    /**
     * Whether an entry was sent in time and is complete in time: anything later is for the race office. With no entry
     * deadline the race's start counts. Nothing is accepted for a race that is not published, or cancelled.
     */
    private function isInTime(stdClass $sent, stdClass $race): bool
    {
        $shut = empty($race->entryBy) ? $this->startOrMidnight($race) : $this->irish($race->entryBy);
        return ($race->published ?? false) &&
            $race->status !== 'cancelled' &&
            $sent->at <= $shut &&
            $this->now() <= $shut;
    }

    /** Whether nothing is left to pay. $fee is what feesOf() says about the boat and season, null when nothing is due. */
    private static function isPaid(?array $fee): bool
    {
        return !$fee || (!$fee['waiting'] && round($fee['due'] - $fee['paid'], 2) <= 0);
    }

    /**
     * Whether an entry can be accepted without anybody looking at it. The race office has to look when a new boat is
     * incomplete, when its sail number is on file for a boat without an account, when somebody of the owner's name is on file but not with this account, and
     * when it has added, declined or deleted this boat's entry in the race itself.
     */
    private function needsNobody(string $uid, stdClass $portal, stdClass $sent): bool
    {
        $name = self::word($portal->profile->name ?? null);
        if ($this->officeOwner($uid) === null && $name !== '' && $this->ownerNamed($name) !== null) {
            return false;
        }
        $boatId = $this->officeBoat($uid, (string) $sent->bid);
        if ($boatId === null) {
            return $this->isNewBoat(self::sentBoat($portal, (string) $sent->bid));
        }
        if ($this->unlinkedBoat(self::word($this->doc('boats', $boatId)->sail ?? null)) !== null) {
            return false; // nobody has said yet whether the two are the same boat: an earlier entry was declined
        }
        // a deleted entry still has its row, so this finds it too
        $id = "{$sent->raceId}__$boatId";
        return !$this->q("SELECT id FROM {docs} WHERE col = 'entries' AND id = ?", [$id])->fetch();
    }

    /** Whether a boat is complete, and its sail number is not on file yet. */
    private function isNewBoat(stdClass $boat): bool
    {
        $sail = self::plainSail($boat->sail ?? null);
        foreach ($this->all('boats') as $onFile) {
            if (self::plainSail($onFile->sail ?? null) === $sail) {
                return false;
            }
        }
        return $sail !== '' &&
            self::word($boat->name ?? null) !== '' &&
            in_array($boat->cls ?? null, self::CLASSES, true);
    }

    /**
     * Accepts one entry, with the way of paying the owner chose if the boat has no account for the season yet. A later
     * change of that waits for the race office.
     */
    private function acceptByItself(int $rev, string $uid, string $eid, bool $isPaid): void
    {
        $msg = 'Entry accepted automatically' . ($isPaid ? ', with nothing left to pay' : '');
        $entry = $this->doc('entries', $this->recordEntry($rev, $uid, $eid, 'accepted', $msg));
        $sent = $this->doc('portal', $uid);
        $wants = $sent->cats->{$entry->seasonId . '_' . $sent->entries->$eid->bid} ?? null;
        if ($wants && !$this->doc('accounts', "{$entry->seasonId}__{$entry->boatId}")) {
            $this->recordEntryType($rev, $entry->seasonId, $entry->boatId, $wants);
        }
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
}
