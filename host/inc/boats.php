<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use stdClass;

/**
 * Taking a boat out of an owner's account. The page for it is host/boats.js.
 *
 * - A boat that was never entered in a race can be removed, together with its crew and photo.
 * - A boat that was entered is hidden instead, because its entries, fees and signed declarations stay on record. The
 *   owner can show it again at any time.
 *
 * Both are kept in the owner's record, portal/<account>, by the owner's id of the boat: `hidden` and `removed`, each
 * with the time. `removed` is there because App::stamp lets no boat disappear, and because a page that was open before
 * would send the boat again with its next save. Only this file and App::stamp write them.
 */
trait Boats
{
    /** Everything a page can do here. $input->do says what, and $input->bid is the owner's id of the boat. */
    public function boatDo(array $user, stdClass $input): array
    {
        $this->crewTable();
        $bid = self::word($input->bid ?? null);
        $this->boatOf($user['id'], $bid); // refuses a boat that is not theirs
        $this->change(
            fn(int $rev) => match (self::word($input->do ?? null)) {
                'remove' => $this->boatRemove($rev, $user['id'], $bid),
                'hide' => $this->boatHide($rev, $user['id'], $bid),
                'show' => $this->boatShow($rev, $user['id'], $bid),
                default => throw new Refused('invalid_argument'),
            },
        );
        return [];
    }

    /** Removes a boat that was never entered, and all that hangs on it. */
    private function boatRemove(int $rev, string $owner, string $bid): void
    {
        $portal = $this->doc('portal', $owner);
        $officeId = $this->officeBoat($owner, $bid);
        if ($this->hasRaced($owner, $bid, $portal, $officeId)) {
            throw new Refused(
                'raced',
                400,
                'This boat has been entered in a race, so its records have to stay. You can hide it instead.',
            );
        }
        $photo = self::word($portal->boats->$bid->photo ?? null);
        unset($portal->boats->$bid, $portal->hidden->$bid);
        $portal->cats = (object) self::withoutBoat(self::obj($portal->cats ?? null), $bid);
        $portal->removed = self::obj($portal->removed ?? null);
        $portal->removed->$bid = $this->now();
        $this->keep($rev, 'portal', $owner, $portal);
        $feedback = $this->doc('feedback', $owner);
        if (isset($feedback->boats->$bid)) {
            unset($feedback->boats->$bid);
            $this->keep($rev, 'feedback', $owner, $feedback);
        }
        if ($officeId !== null) {
            $this->store($rev, 'boats', $officeId, null);
        }
        if ($photo !== '' && ($this->doc('photos', $photo)->uid ?? '') === $owner) {
            $this->store($rev, 'photos', $photo, null);
        }
        $this->q('DELETE FROM {crew} WHERE owner = ? AND bid = ?', [$owner, $bid]);
        $this->store($rev, 'managers', "$owner~$bid", null);
        $this->store($rev, 'places', "$owner~$bid", null);
        $this->follow($rev, ["portal/$owner"]);
    }

    /** Hides a boat whose races are over. What it offers in the crew finder is taken down. */
    private function boatHide(int $rev, string $owner, string $bid): void
    {
        $portal = $this->doc('portal', $owner);
        if ($this->racesAhead($owner, $bid, $portal)) {
            throw new Refused(
                'ahead',
                400,
                'This boat is entered in a race that has not started yet. Hide it after the race, or say first that it is not starting.',
            );
        }
        $portal->hidden = self::obj($portal->hidden ?? null);
        $portal->hidden->$bid = $this->now();
        $this->keep($rev, 'portal', $owner, $portal);
        $this->store($rev, 'places', "$owner~$bid", null);
    }

    /** Shows a hidden boat again. */
    private function boatShow(int $rev, string $owner, string $bid): void
    {
        $portal = $this->doc('portal', $owner);
        unset($portal->hidden->$bid);
        $this->keep($rev, 'portal', $owner, $portal);
    }

    /** Whether an owner has hidden this boat. */
    private static function isHidden(?stdClass $portal, string $bid): bool
    {
        return isset($portal->hidden->$bid);
    }

    /** The id of the race office's record of an owner's boat, or null when it has none. */
    private function officeBoat(string $owner, string $bid): ?string
    {
        foreach ($this->all('boats') as $id => $boat) {
            if (($boat->portal->uid ?? '') === $owner && ($boat->portal->bid ?? '') === $bid) {
                return (string) $id;
            }
        }
        return null;
    }

    /**
     * Whether anything about this boat has to stay on record: an entry the owner or crew manager sent, whatever became
     * of it, an entry the race office made or worked out from old results, or a payment.
     */
    private function hasRaced(string $owner, string $bid, stdClass $portal, ?string $officeId): bool
    {
        foreach (self::obj($portal->entries ?? null) as $entry) {
            if ($entry->bid === $bid) {
                return true;
            }
        }
        foreach ($this->all('payments') as $payment) {
            if ($payment->uid === $owner && $payment->bid === $bid) {
                return true;
            }
        }
        if ($officeId === null) {
            return false;
        }
        foreach ($this->all('entries') as $entry) {
            if ((string) $entry->boatId === $officeId) {
                return true;
            }
        }
        foreach ($this->all('accounts') as $id => $account) {
            if (str_ends_with((string) $id, "__$officeId") && !empty($account->payments)) {
                return true;
            }
        }
        return false;
    }

    /**
     * Whether the boat still has something to do for a race that has not started. An entry the race office declined or
     * took out does not count, nor does a cancelled race or one the boat is not starting in.
     */
    private function racesAhead(string $owner, string $bid, stdClass $portal): bool
    {
        $status = []; // the race office's word on each of the owner's entries
        foreach ($this->all('entries') as $entry) {
            if (($entry->portal->uid ?? '') === $owner) {
                $status[$entry->portal->eid ?? ''] = $entry->status;
            }
        }
        foreach (self::obj($portal->entries ?? null) as $eid => $entry) {
            if ($entry->bid !== $bid || ($entry->withdrawn ?? false)) {
                continue;
            }
            $race = $this->doc('races', $entry->raceId);
            if (
                !$race ||
                ($race->status ?? '') === 'cancelled' ||
                in_array($status[$eid] ?? '', ['rejected', 'withdrawn'], true) ||
                $this->started($race) ||
                ($this->doc('raceday', "$owner~$eid")->start->v ?? '') === 'no'
            ) {
                continue;
            }
            return true;
        }
        return false;
    }

    /** The parts of an owner's `cats` that are not about this boat. Their keys are <season>_<boat>. */
    private static function withoutBoat(stdClass $cats, string $bid): array
    {
        return array_filter((array) $cats, fn($key) => !str_ends_with((string) $key, "_$bid"), ARRAY_FILTER_USE_KEY);
    }
}
