<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use stdClass;

/**
 * Distress beacons: the boat's EPIRB, and each person's PLB and AIS man overboard device. People give their own; an
 * owner sees those of their own boat's crew; the race office gets one list for each race. host/safety.js shows them
 * and makes the same checks.
 */
trait Safety
{
    /** A beacon's hex ID as printed on it: 15 characters, or 23 on newer beacons. Empty when it is not one. */
    public static function hexId(mixed $value): string
    {
        $digits = strtoupper((string) preg_replace('/[\s-]+/', '', is_string($value) ? $value : ''));
        return preg_match('/^(?:[0-9A-F]{15}|[0-9A-F]{23})$/', $digits) ? $digits : '';
    }

    /** The number of an AIS man overboard device: nine digits that start 972. Empty when it is not one. */
    public static function mobId(mixed $value): string
    {
        $digits = (string) preg_replace('/\s+/', '', is_string($value) ? $value : '');
        return preg_match('/^972\d{6}$/', $digits) ? $digits : '';
    }

    /** What an owner or the race office sees of one person's devices. */
    private function devices(string $uid): array
    {
        $profile = $this->profile($uid);
        return ['plb' => self::hexId($profile->plb ?? null), 'mob' => self::mobId($profile->aisMob ?? null)];
    }

    /**
     * The safety list of one race: every boat with its beacon, and the people aboard with theirs. For the race
     * office only. Somebody checking who is at sea needs every boat that may be there, so these are on it too, marked:
     * - a boat with no crew list;
     * - a boat that said it will not start;
     * - a boat whose entry the race office has not accepted yet ("waiting"). These come last. Such a boat stays on the
     *   list when its owner's account is deleted.
     */
    public function safetyList(string $raceId): array
    {
        $race = $this->doc('races', $raceId) ?? throw new Refused('race', 404, 'That race is not on file.');
        $portals = $this->all('portal');
        $days = $this->all('raceday');
        $rows = [];
        $boats = [
            ...$this->safetyEntries($raceId, $portals),
            ...$this->safetySubmissions($raceId, $portals),
            ...$this->safetyLeft($raceId),
        ];
        foreach ($boats as $found) {
            $list = $found->uid !== '' ? $this->doc('crewlists', "$found->uid~$found->eid") : null;
            $boat = $found->boat;
            $rows[] = [
                'boat' => self::word($boat->name ?? null),
                'sail' => self::word($boat->sail ?? null),
                'design' => self::word($boat->design ?? null),
                'colour' => self::word($boat->colour ?? null),
                'callsign' => self::word($boat->callsign ?? null),
                'mmsi' => self::word($boat->mmsi ?? null),
                'epirb' => self::hexId($boat->epirb ?? null),
                'skipper' => $found->owner,
                'list' => $list ? ($list->confirmed ?? false ? 'confirmed' : 'unconfirmed') : 'none',
                'people' => $this->peopleAboard($list, $found->uid, $portals),
                'two' => (bool) ($list->two ?? false),
                'starting' => self::starting($days[$found->day] ?? null) === 'no' ? 'no' : '',
                'waiting' => $found->waiting,
            ];
        }
        usort(
            $rows,
            fn($a, $b) => $a['waiting'] <=> $b['waiting'] ?:
            strcasecmp($a['boat'], $b['boat']) ?:
            strcasecmp($a['sail'], $b['sail']),
        );
        return [
            'race' => [
                'id' => $raceId,
                'code' => self::word($race->code ?? null),
                'name' => self::word($race->name ?? null),
                'date' => self::word($race->date ?? null),
                'time' => self::word($race->time ?? null),
            ],
            'at' => $this->now(),
            'boats' => $rows,
        ];
    }

    /**
     * The race office's own entries in a race, for the safety list. Each is { boat, uid, eid, owner, day, waiting }: the
     * boat's record, the owner's account and their id of the entry (both empty when the race office made it), the owner's
     * name, the id of the race day record, and whether the entry still has to be accepted.
     */
    private function safetyEntries(string $raceId, array $portals): array
    {
        $boats = $this->all('boats');
        $owners = $this->all('skippers');
        $found = [];
        foreach ($this->all('entries') as $id => $entry) {
            $boat = $boats[$entry->boatId] ?? null;
            if (
                $entry->raceId !== $raceId ||
                !$boat ||
                !in_array($entry->status, ['accepted', 'pending'], true) ||
                (self::sentEntry($entry, $portals)->withdrawn ?? false)
            ) {
                continue;
            }
            $found[] = (object) [
                'boat' => $boat,
                'uid' => self::word($entry->portal->uid ?? null),
                'eid' => self::word($entry->portal->eid ?? null),
                'owner' => self::word($owners[$entry->skipperId ?? '']->name ?? null),
                'day' => self::raceDayKey($entry, (string) $id),
                'waiting' => $entry->status === 'pending',
            ];
        }
        return $found;
    }

    /** The entries in a race that still wait under Submissions, in the same form. Only the owners' records have them. */
    private function safetySubmissions(string $raceId, array $portals): array
    {
        $dealt = []; // the race office has a record of these, so it has decided about them
        foreach ($this->all('entries') as $entry) {
            if (isset($entry->portal->uid)) {
                $dealt["{$entry->portal->uid}~{$entry->portal->eid}"] = true;
            }
        }
        $found = [];
        foreach ($portals as $uid => $portal) {
            foreach ((array) ($portal->entries ?? []) as $eid => $sent) {
                $boat = $portal->boats->{$sent->bid} ?? null;
                if ($sent->raceId !== $raceId || !$boat || ($sent->withdrawn ?? false) || isset($dealt["$uid~$eid"])) {
                    continue;
                }
                $found[] = (object) [
                    'boat' => $boat,
                    'uid' => (string) $uid,
                    'eid' => (string) $eid,
                    'owner' => self::word($sent->skipper ?? null) ?: self::word($portal->profile->name ?? null),
                    'day' => "$uid~$eid",
                    'waiting' => true,
                ];
            }
        }
        return $found;
    }

    /**
     * The boats in a race that still waited under Submissions when their owner's account was deleted, in the same form.
     * keepWaitingBoats() kept them.
     */
    private function safetyLeft(string $raceId): array
    {
        $found = [];
        foreach ($this->all('leftboats') as $id => $left) {
            if ($left->raceId !== $raceId) {
                continue;
            }
            [$uid, $eid] = explode('~', (string) $id, 2);
            $found[] = (object) [
                'boat' => $left->boat,
                'uid' => $uid,
                'eid' => $eid,
                'owner' => $left->owner,
                'day' => (string) $id,
                'waiting' => true,
            ];
        }
        return $found;
    }

    /**
     * Somebody's account is going, and with it the only record of the entries that still wait under Submissions. The boat
     * may be at sea all the same, so what the safety list shows of it is kept in leftboats until two weeks after the race.
     * clearRaceRecords() in details.php deletes it.
     */
    private function keepWaitingBoats(int $rev, string $uid): void
    {
        $portal = $this->doc('portal', $uid);
        if (!$portal) {
            return;
        }
        foreach ($this->all('races') as $raceId => $race) {
            if (!$this->raceNotLongOver($race, $this->now())) {
                continue;
            }
            foreach ($this->safetySubmissions((string) $raceId, [$uid => $portal]) as $waiting) {
                $boat = [];
                foreach (['name', 'sail', 'design', 'colour', 'callsign', 'mmsi', 'epirb'] as $field) {
                    $boat[$field] = self::word($waiting->boat->$field ?? null);
                }
                $this->keep($rev, 'leftboats', "$uid~$waiting->eid", [
                    'raceId' => (string) $raceId,
                    'owner' => $waiting->owner,
                    'boat' => $boat,
                ]);
            }
        }
    }

    /** The people on a crew list, with their numbers as they are in their own details today. */
    private function peopleAboard(?stdClass $list, string $owner, array $portals): array
    {
        $people = [];
        foreach ($list->people ?? [] as $person) {
            $details = $portals[$person->uid]->profile ?? null;
            $people[] =
                [
                    'name' => self::word($details->name ?? null) ?: self::word($person->name ?? null),
                    'mobile' => self::word($details->mobile ?? null),
                    'shore' => trim(
                        self::word($details->shoreName ?? null) . ' ' . self::word($details->shorePhone ?? null),
                    ),
                    'pic' => $person->uid === ($list->pic ?? $owner),
                ] + $this->devices($person->uid);
        }
        return $people;
    }
}
