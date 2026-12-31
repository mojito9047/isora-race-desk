<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use stdClass;

/**
 * Accepting what owners send. An owner's boats and entries lie in the owner's own record, portal/<account>, until they are
 * accepted. Then the race office gets records of its own: the boat, the owner, the entry and the boat's account for the
 * season (docs/RECORDS.md, "An entry exists twice").
 *
 * There are two ways in: a person in the race office decides on the page Submissions (decide), or the season accepts
 * entries by itself (accept.php). Both make the records here, with recordEntry() and the functions after it, so that an
 * accepted entry is the same whichever way it came in.
 */
trait Decide
{
    /* ---------- what the race office decides ---------- */
    /**
     * Accepts submissions for the race office. $input->keys names them as the page Submissions does (inboxKey in
     * app/admin.js). All are accepted or none: if one of them is no longer waiting as the person saw it, nothing is saved
     * and the page is told.
     */
    private function decide(stdClass $input): array
    {
        $keys = is_array($input->keys ?? null) ? $input->keys : [];
        if (!$keys || ($input->answer ?? null) !== 'accept') {
            throw new Refused('invalid_argument');
        }
        $this->change(function (int $rev) use ($keys) {
            foreach ($keys as $key) {
                [$kind, $uid, $id] = $this->waitingItem(self::word($key));
                match ($kind) {
                    'boat' => $this->recordBoat($rev, $uid, $id),
                    'entry' => $this->acceptEntry($rev, $uid, $id),
                    'cat' => $this->acceptEntryType($rev, $uid, $id),
                };
                $ownerId = $this->officeOwner($uid);
                if ($ownerId !== null) {
                    $this->copyDetails($rev, $uid, $ownerId);
                }
            }
            $this->follow($rev, array_keys($this->changed));
        });
        return [];
    }

    /**
     * What a key stands for: [kind, the owner's account, the id]. A key is "<kind>~<account>~<id>~<version>", and the
     * version changes with every change by the owner. So nobody accepts something they have not seen.
     */
    private function waitingItem(string $key): array
    {
        [$kind, $uid, $id, $version] = explode('~', $key, 4) + ['', '', '', ''];
        $portal = $this->doc('portal', $uid);
        $waiting = match ($portal ? $kind : '') {
            'boat' => $this->waitingBoat($uid, $portal, $id),
            'entry' => $this->waitingEntry($uid, $portal, $id),
            'cat' => $this->waitingEntryType($uid, $portal, $id),
            default => null,
        };
        if ($waiting === null || $waiting !== $version) {
            throw new Refused(
                'dealt',
                409,
                'One of these has changed or was dealt with already, so nothing was saved. The page is up to date again: check what is left.',
            );
        }
        return [$kind, $uid, $id];
    }

    /** The version of a boat that waits to be accepted, new or with changed details, or null when it does not wait. */
    private function waitingBoat(string $uid, stdClass $portal, string $bid): ?string
    {
        $sent = self::sentBoat($portal, $bid);
        $onFile = $sent ? $this->officeBoat($uid, $bid) : null;
        $isAccepted = $onFile !== null && ($this->doc('boats', $onFile)->portalAt ?? 0) >= $sent->at;
        return $sent && !$isAccepted ? (string) $sent->at : null;
    }

    /** The version of an entry that waits, or null. The boat's version is part of it: a new boat is accepted with it. */
    private function waitingEntry(string $uid, stdClass $portal, string $eid): ?string
    {
        $sent = ((array) ($portal->entries ?? []))[$eid] ?? null;
        $boat = $sent ? self::sentBoat($portal, (string) $sent->bid) : null;
        if (
            !$boat ||
            ($sent->withdrawn ?? false) ||
            !$this->doc('races', (string) $sent->raceId) ||
            $this->officeEntry($uid, $eid) !== null
        ) {
            return null;
        }
        return "{$sent->at}-{$boat->at}";
    }

    /** The version of another way of paying that an owner asked for, or null when it was dealt with. */
    private function waitingEntryType(string $uid, stdClass $portal, string $seasonAndBoat): ?string
    {
        [$sid, $bid] = self::seasonAndBoat($seasonAndBoat);
        $wants = $portal->cats->$seasonAndBoat ?? null;
        $boat = self::sentBoat($portal, $bid);
        if (!$wants || !$boat || !$this->doc('seasons', $sid)) {
            return null;
        }
        $account = $this->doc('accounts', $sid . '__' . $this->officeBoat($uid, $bid));
        return $wants === ($account->asked ?? ($account->cat ?? 'single')) ? null : "$wants-{$boat->at}";
    }

    /** A boat as its owner sent it, or null. */
    private static function sentBoat(stdClass $portal, string $bid): ?stdClass
    {
        $boat = ((array) ($portal->boats ?? []))[$bid] ?? null;
        return $boat instanceof stdClass ? $boat : null;
    }

    /** The two ids in "<season>_<the owner's boat id>". */
    private static function seasonAndBoat(string $key): array
    {
        $cut = (int) strrpos($key, '_');
        return [substr($key, 0, $cut), substr($key, $cut + 1)];
    }

    /** The race office's id of an entry that an owner sent, or null when it has none. */
    private function officeEntry(string $uid, string $eid): ?string
    {
        foreach ($this->all('entries') as $id => $entry) {
            if (($entry->portal->uid ?? '') === $uid && ($entry->portal->eid ?? '') === $eid) {
                return (string) $id;
            }
        }
        return null;
    }

    /** Accepts one entry. It also brings how the owner wants to pay, if that is new. */
    private function acceptEntry(int $rev, string $uid, string $eid): void
    {
        $id = $this->recordEntry($rev, $uid, $eid, 'accepted', 'Entry accepted from the portal');
        $entry = $this->doc('entries', $id);
        $sent = $this->doc('portal', $uid);
        $wants = $sent->cats->{$entry->seasonId . '_' . $sent->entries->$eid->bid} ?? null;
        if ($wants && ($this->doc('accounts', "{$entry->seasonId}__{$entry->boatId}")->asked ?? null) !== $wants) {
            $this->recordEntryType($rev, $entry->seasonId, $entry->boatId, $wants);
        }
    }

    /** Agrees to another way of paying. */
    private function acceptEntryType(int $rev, string $uid, string $seasonAndBoat): void
    {
        [$sid, $bid] = self::seasonAndBoat($seasonAndBoat);
        $boatId = $this->officeBoat($uid, $bid) ?? $this->recordBoat($rev, $uid, $bid);
        $this->recordEntryType($rev, $sid, $boatId, $this->doc('portal', $uid)->cats->$seasonAndBoat);
    }

    /* ---------- the race office's records of what was sent ---------- */
    /**
     * The race office's record of an owner's entry, made new, or renewed when the boat was in this race already: then its
     * certificate choices, declaration, rating and history stay. The boat is recorded first if it is not on file. $msg
     * goes in the entry's history. Gives the entry's id.
     */
    private function recordEntry(int $rev, string $uid, string $eid, string $status, string $msg): string
    {
        $portal = $this->doc('portal', $uid);
        $sent = $portal->entries->$eid;
        $boatId = $this->officeBoat($uid, (string) $sent->bid) ?? $this->recordBoat($rev, $uid, (string) $sent->bid);
        $id = "{$sent->raceId}__$boatId";
        $entry = $this->doc('entries', $id) ?? (object) ['certs' => [], 'decl' => null];
        $entry->raceId = $sent->raceId;
        $entry->boatId = $boatId;
        $entry->seasonId = (string) $this->doc('races', $sent->raceId)->seasonId;
        $entry->cls = self::word($this->doc('boats', $boatId)->cls ?? null) ?: 'IRC';
        $entry->skipperId = $this->recordOwner($rev, self::word($sent->skipper ?? null), $uid);
        $entry->status = $status;
        $entry->portal = ['uid' => $uid, 'eid' => $eid];
        $this->noted($rev, $id, $entry, $this->now(), $msg);
        return $id;
    }

    /**
     * The race office's record of an owner's boat, with everything as the owner sent it: the one linked to it, else one on
     * file with the same sail number that no account is linked to yet, else a new one. The ratings the owner typed go into
     * the boat's list of ratings. Gives the boat's id.
     */
    private function recordBoat(int $rev, string $uid, string $bid): string
    {
        $portal = $this->doc('portal', $uid);
        $sent = $portal->boats->$bid;
        $id =
            $this->officeBoat($uid, $bid) ??
            ($this->unlinkedBoat(self::word($sent->sail ?? null)) ?? bin2hex(random_bytes(6)));
        $was = $this->doc('boats', $id);
        $ownerId = $this->recordOwner($rev, self::word($portal->profile->name ?? null), $uid);
        $boat = (array) self::cleanBoat($sent);
        $ratings = self::withRating($was->ratings ?? [], $boat['tcc'], $boat['tcc2'], $sent->at);
        unset($boat['tcc'], $boat['tcc2']);
        $this->keep($rev, 'boats', $id, [
            ...(array) $was,
            ...$boat,
            'skipperId' => ($was->skipperId ?? '') ?: $ownerId,
            'ratings' => $ratings,
            'portal' => ['uid' => $uid, 'bid' => $bid],
            'portalAt' => $sent->at,
        ]);
        return $id;
    }

    /**
     * A boat on file with this sail number that belongs to no account yet, or null. If there are several, the one with the
     * lowest id, as on the page (Admin.boatFor in app/admin.js).
     */
    private function unlinkedBoat(string $sail): ?string
    {
        $found = [];
        foreach ($sail === '' ? [] : $this->all('boats') as $id => $boat) {
            if (!isset($boat->portal) && self::plainSail($boat->sail ?? null) === self::plainSail($sail)) {
                $found[] = (string) $id;
            }
        }
        sort($found, SORT_STRING);
        return $found[0] ?? null;
    }

    /** A sail number to compare by: capitals and digits only. The same rule as Rules.normSail in app/lib.js. */
    private static function plainSail(mixed $sail): string
    {
        return preg_replace('/[^A-Z0-9]/', '', strtoupper(self::word($sail)));
    }

    /** A boat's list of typed ratings with a new pair added, unless the newest pair is the same already. */
    private static function withRating(array $ratings, ?float $primary, ?float $secondary, int $at): array
    {
        $newest = self::latest($ratings, PHP_INT_MAX);
        if (($newest->p ?? null) != $primary || ($newest->s ?? null) != $secondary) {
            $ratings[] = ['p' => $primary, 's' => $secondary, 'at' => $at, 'src' => 'portal'];
        }
        return $ratings;
    }

    /**
     * The race office's record of the owner named with a boat or an entry (the collection is still called skippers). If the
     * name is that of the account's own person, it is the record linked to the account, else one of the same name without an
     * account, else a new one. Linking a record gives it the person's details. Another name is looked up by name or added,
     * without details. Gives the owner's id, or '' without a name.
     */
    private function recordOwner(int $rev, string $name, string $uid): string
    {
        if ($name === '') {
            return '';
        }
        $isSelf = $this->sameName($name, self::word($this->profile($uid)->name ?? null));
        $id = $isSelf ? $this->officeOwner($uid) ?? $this->ownerNamed($name, true) : $this->ownerNamed($name);
        if ($id === null) {
            $id = bin2hex(random_bytes(6));
            $this->keep($rev, 'skippers', $id, ['name' => mb_substr($name, 0, 190)]);
        }
        if ($isSelf && $this->officeOwner($uid) === null) {
            $this->copyDetails($rev, $uid, $id);
        }
        return $id;
    }

    /** Copies a person's own name and details to the race office's record of them, and links the two. */
    private function copyDetails(int $rev, string $uid, string $ownerId): void
    {
        $profile = $this->profile($uid) ?? new stdClass();
        $was = (array) $this->doc('skippers', $ownerId);
        $owner = [...$was, ...(array) self::cleanOwner($profile), 'uid' => $uid];
        if (isset($profile->ok)) {
            $owner['ok'] = $profile->ok;
        }
        if (json_encode($was) !== json_encode($owner)) {
            $this->keep($rev, 'skippers', $ownerId, $owner);
        }
    }

    /** The race office's record of the person an account belongs to, or null. */
    private function officeOwner(string $uid): ?string
    {
        foreach ($this->all('skippers') as $id => $owner) {
            if (($owner->uid ?? '') === $uid) {
                return (string) $id;
            }
        }
        return null;
    }

    /**
     * An owner on file with this name, or null. With $isUnlinked only one without an account, because two people can have
     * the same name.
     */
    private function ownerNamed(string $name, bool $isUnlinked = false): ?string
    {
        foreach ($this->all('skippers') as $id => $owner) {
            if ($this->sameName($owner->name ?? '', $name) && !($isUnlinked && ($owner->uid ?? '') !== '')) {
                return (string) $id;
            }
        }
        return null;
    }

    /**
     * Records how a boat pays for a season, as the owner wants. What was asked for is kept as well, so that the same
     * request does not come up again, and a later change by the race office is not undone by it.
     */
    private function recordEntryType(int $rev, string $sid, string $boatId, string $wants): void
    {
        $account = $this->doc('accounts', "{$sid}__$boatId") ?? (object) ['payments' => []];
        $account->cat = $wants;
        $account->asked = $wants;
        $this->keep($rev, 'accounts', "{$sid}__$boatId", $account);
    }
}
