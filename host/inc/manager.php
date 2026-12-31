<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use stdClass;

/**
 * The crew manager: one person from a boat's crew whom the owner has asked to look after its entries. The pages for
 * it are in host/manager.js.
 *
 * Who it is, is kept as managers/<owner>~<boat>: { owner, bid, uid, name, since }. Only the server writes it, and only
 * the owner decides who it is. It holds until the owner or the crew manager ends it, or that person leaves the crew.
 *
 * What a crew manager can do, from their own account:
 * - enter the boat in more races (managerEnter). The fee stays the owner's to pay;
 * - choose the certificate for a race, until the rating deadline (managerCert);
 * - confirm the crew list and name the Person In Charge, and invite and remove crew (crew.php);
 * - say whether the boat is going to start (raceday.php).
 * The boat's own details, the kind of entry, paying, signing and declaring a finish are not theirs. The last two go
 * with being the Person In Charge.
 */
trait Manager
{
    /** The account of a boat's crew manager, or '' when the owner has none. */
    private function managerOf(string $owner, string $bid): string
    {
        return self::word($this->doc('managers', "$owner~$bid")->uid ?? null);
    }

    /**
     * Whose boat is meant when a page asks for something about a boat's crew or entries. $owner is '' or the person's
     * own id when the owner asks, and the owner's id when their crew manager does. Anybody else is refused. Gives the
     * owner's id.
     */
    private function forBoat(array $user, string $owner, string $bid): string
    {
        if ($owner === '' || $owner === $user['id']) {
            return $user['id'];
        }
        if ($this->managerOf($owner, $bid) !== $user['id']) {
            throw new Refused('crew', 404, 'You are not the crew manager of that boat.');
        }
        return $owner;
    }

    /** What is added to somebody's name in a history when they acted as crew manager and not as the owner. */
    private static function asManager(array $user, string $owner): string
    {
        return $user['id'] === $owner ? '' : ' (crew manager)';
    }

    /** The owner names a crew manager: somebody who has joined the boat's crew. Takes the place of the one before. */
    private function managerName(array $user, string $crewId): array
    {
        return $this->change(function (int $rev) use ($user, $crewId) {
            $member = $this->crewRow($crewId);
            if ($member['owner'] !== $user['id'] || $member['user_id'] === '') {
                throw new Refused('crew', 404, 'That person has not joined your crew.');
            }
            $this->keep($rev, 'managers', "{$user['id']}~{$member['bid']}", [
                'owner' => $user['id'],
                'bid' => $member['bid'],
                'uid' => $member['user_id'],
                'name' => $this->personName($member['user_id']),
                'since' => $this->now(),
            ]);
            return [];
        });
    }

    /** The owner takes it away again, or the crew manager stops. */
    private function managerEnd(array $user, string $owner, string $bid): array
    {
        $owner = $this->forBoat($user, $owner, $bid);
        return $this->change(function (int $rev) use ($owner, $bid) {
            $this->store($rev, 'managers', "$owner~$bid", null);
            return [];
        });
    }

    /** Somebody has left a boat's crew. If they were its crew manager, they no longer are. */
    private function managerLeft(int $rev, string $owner, string $bid, string $uid): void
    {
        if ($this->managerOf($owner, $bid) === $uid) {
            $this->store($rev, 'managers', "$owner~$bid", null);
        }
    }

    /** An account is going: nobody manages that person's boats any more, and they manage nobody's. */
    private function managerForget(int $rev, string $uid): void
    {
        foreach ($this->all('managers') as $id => $named) {
            if ($named->owner === $uid || $named->uid === $uid) {
                $this->store($rev, 'managers', (string) $id, null);
            }
        }
    }

    /**
     * Enters the boat in more races for its owner. The entry is the same as if the owner had sent it, with `by` saying
     * who did, and the fee is due from the owner. So $input->agree has to say that the crew manager has read that. An
     * owner's page only offers races that are open; here the server checks it, because this goes into somebody else's
     * record.
     */
    private function managerEnter(array $user, string $owner, string $bid, stdClass $input): array
    {
        if ($this->forBoat($user, $owner, $bid) === $user['id']) {
            throw new Refused('invalid_argument');
        }
        $this->boatOf($owner, $bid);
        if (self::isHidden($this->doc('portal', $owner), $bid)) {
            throw new Refused('boat', 400, 'The owner has hidden this boat, so it cannot be entered.');
        }
        $raceIds = array_unique(array_filter(is_array($input->races ?? null) ? $input->races : [], 'is_string'));
        if (!$raceIds) {
            throw new Refused('invalid_argument', 400, 'Choose at least one race.');
        }
        if (($input->agree ?? false) !== true) {
            throw new Refused('invalid_argument', 400, 'Tick to say that the owner knows the fee is due.');
        }
        $this->change(function (int $rev) use ($user, $owner, $bid, $raceIds) {
            $before = $this->doc('portal', $owner);
            $portal = $this->doc('portal', $owner);
            $portal->entries = self::obj($portal->entries ?? null);
            foreach ($raceIds as $raceId) {
                $race = $this->doc('races', $raceId);
                if (!$race || !$this->openForEntry($race)) {
                    throw new Refused(
                        'closed',
                        400,
                        'One of those races is not open for entry. Close this and try again.',
                    );
                }
                $eid = "{$raceId}__$bid";
                $was = $portal->entries->$eid ?? null;
                if ($was && !($was->withdrawn ?? false)) {
                    continue; // in this race already
                }
                $portal->entries->$eid = (object) [
                    'raceId' => $raceId,
                    'bid' => $bid,
                    'skipper' => $this->personName($owner),
                    'certs' => $was->certs ?? [],
                    'withdrawn' => false,
                    'at' => $this->now(),
                    'by' => $this->personName($user['id']),
                ];
            }
            $this->saveForOwner($rev, $owner, $portal);
            $this->noteEntered($owner, $before, $portal);
        });
        $this->mailEntered();
        return [];
    }

    /** Whether owners can enter this race now: it is shown, its season is open, and entries have not closed. */
    private function openForEntry(stdClass $race): bool
    {
        return ($race->published ?? false) &&
            ($race->status ?? '') !== 'cancelled' &&
            ($this->doc('seasons', (string) $race->seasonId)->status ?? '') === 'open' &&
            !empty($race->entryBy) &&
            $this->irish($race->entryBy) > $this->now();
    }

    /**
     * Chooses the certificate for one race. Added to the owner's own choices, because the last one before the rating
     * deadline counts, whoever made it.
     */
    private function managerCert(array $user, string $owner, string $eid, string $cert): array
    {
        return $this->change(function (int $rev) use ($user, $owner, $eid, $cert) {
            $portal = $this->doc('portal', $owner);
            $entry = $portal->entries->$eid ?? null;
            if (!($entry instanceof stdClass) || ($entry->withdrawn ?? false)) {
                throw new Refused('entry', 404, 'That entry is not on file.');
            }
            if (
                $this->forBoat($user, $owner, $entry->bid) === $user['id'] ||
                !in_array($cert, ['primary', 'secondary'], true)
            ) {
                throw new Refused('invalid_argument');
            }
            $race = $this->doc('races', $entry->raceId);
            if (!$race || (!empty($race->ratingBy) && $this->irish($race->ratingBy) <= $this->now())) {
                throw new Refused('closed', 400, 'The rating deadline has passed. Contact the race office.');
            }
            $entry->certs = [
                ...array_slice($entry->certs ?? [], 0, 199),
                (object) ['v' => $cert, 'at' => $this->now(), 'by' => 'manager'],
            ];
            $this->saveForOwner($rev, $owner, $portal);
            return [];
        });
    }

    /** Saves an owner's record after a crew manager's change, and does what a save by the owner would lead to. */
    private function saveForOwner(int $rev, string $owner, stdClass $portal): void
    {
        $this->keep($rev, 'portal', $owner, (array) $portal);
        $this->follow($rev, ["portal/$owner"]);
    }

    /**
     * The boats this person is crew manager of, with what they need to look after each: its crew, its entries and what
     * is outstanding. host/manager.js describes the parts. The owner's own details and what they have paid are not in it.
     */
    public function managerView(array $user): array
    {
        $out = [];
        $mine = array_filter($this->all('managers'), fn($named) => $named->uid === $user['id']);
        if (!$mine) {
            return $out; // most people: spare them the rest
        }
        $this->crewTable();
        $boats = $this->all('boats');
        $onFile = $this->all('entries');
        foreach ($mine as $named) {
            $portal = $this->doc('portal', $named->owner);
            $boat = $portal->boats->{$named->bid} ?? null;
            if (!($boat instanceof stdClass) || self::isHidden($portal, $named->bid)) {
                continue;
            }
            $listed = null; // what the rating lists say about the boat, once the race office has it
            foreach ($boats as $known) {
                if (($known->portal->uid ?? '') === $named->owner && ($known->portal->bid ?? '') === $named->bid) {
                    $listed = isset($known->list) ? self::listAnswer($known->list) : null;
                }
            }
            $kinds = []; // how the boat pays in each season
            foreach ($this->feesOf($named->owner) as $key => $fee) {
                if (str_ends_with((string) $key, "_{$named->bid}")) {
                    $kinds[substr((string) $key, 0, -strlen("_{$named->bid}"))] = $fee['cat'];
                }
            }
            $out[] = [
                'owner' => $named->owner,
                'ownerName' => $this->personName($named->owner),
                'ownerReady' => self::ready($this->profile($named->owner)),
                'bid' => $named->bid,
                'boat' => self::word($boat->name ?? null),
                'sail' => self::word($boat->sail ?? null),
                'cls' => self::word($boat->cls ?? null),
                'tcc' => $boat->tcc ?? null,
                'tcc2' => $boat->tcc2 ?? null,
                'listed' => $listed,
                'kinds' => (object) $kinds,
                'crew' => $this->crewMembers($named->owner, $named->bid),
                'entries' => (object) $this->managedEntries($named, $portal, $onFile),
            ];
        }
        return $out;
    }

    /** The entries of one managed boat, by the owner's entry id. $onFile are the race office's records. */
    private function managedEntries(stdClass $named, stdClass $portal, array $onFile): array
    {
        $out = [];
        $lists = $this->listsFor($named->owner);
        $drafts = $this->draftsFor($named->owner);
        foreach ((array) ($portal->entries ?? []) as $eid => $sent) {
            if ($sent->bid !== $named->bid || ($sent->withdrawn ?? false)) {
                continue;
            }
            $office = null;
            foreach ($onFile as $entry) {
                if (($entry->portal->uid ?? '') === $named->owner && ($entry->portal->eid ?? '') === $eid) {
                    $office = $entry;
                }
            }
            $day = $this->doc('raceday', "{$named->owner}~$eid") ?? new stdClass();
            unset($day->log);
            $out[$eid] = [
                'raceId' => $sent->raceId,
                'by' => $sent->by ?? '',
                'certs' => $sent->certs ?? [],
                'signed' => isset($sent->decl) || isset($office->decl),
                'status' => $office->status ?? '',
                'lock' => isset($office->lock)
                    ? ['tcc' => $office->lock->tcc, 'cert' => $office->lock->cert ?? null, 'by' => $office->lock->by]
                    : null,
                'look' => isset($office->look),
                'crewList' => $lists[$eid] ?? null,
                'draft' => $drafts[$eid] ?? null,
                'day' => $day,
            ];
        }
        return $out;
    }
}
