<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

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

    /** What a skipper or the race office sees of one person's devices. */
    private function devices(string $uid): array
    {
        $profile = $this->profile($uid);
        return ['plb' => self::hexId($profile->plb ?? null), 'mob' => self::mobId($profile->aisMob ?? null)];
    }

    /**
     * The safety list of one race: every boat with its beacon, and the people aboard with theirs. For the race
     * office only. A boat with no crew list is still on it, and so is one that said it will not start, marked as
     * such: somebody checking who is at sea needs both.
     */
    public function safetyList(string $raceId): array
    {
        $this->crewTable();
        $race = $this->doc('races', $raceId) ?? throw new Refused('race', 404, 'That race is not on file.');
        $boats = $this->all('boats');
        $skippers = $this->all('skippers');
        $portals = $this->all('portal');
        $rows = [];
        $days = $this->all('raceday');
        foreach ($this->all('entries') as $key => $entry) {
            $boat = $boats[$entry->boatId] ?? null;
            $uid = is_string($entry->portal->uid ?? null) ? $entry->portal->uid : '';
            $eid = is_string($entry->portal->eid ?? null) ? $entry->portal->eid : '';
            $mine = $uid !== '' ? $portals[$uid]->entries->$eid ?? null : null;
            if (
                $entry->raceId !== $raceId ||
                !$boat ||
                !in_array($entry->status, ['accepted', 'pending'], true) ||
                ($mine->withdrawn ?? false)
            ) {
                continue;
            }
            // who is aboard, with their numbers as they are in their own details today
            $list = $uid !== '' ? $this->lists($uid)["$uid~$eid"] ?? null : null;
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
                        'pic' => $person->uid === ($list->pic ?? $uid),
                    ] + $this->devices($person->uid);
            }
            $rows[] = [
                'boat' => self::word($boat->name ?? null),
                'sail' => self::word($boat->sail ?? null),
                'design' => self::word($boat->design ?? null),
                'colour' => self::word($boat->colour ?? null),
                'callsign' => self::word($boat->callsign ?? null),
                'mmsi' => self::word($boat->mmsi ?? null),
                'epirb' => self::hexId($boat->epirb ?? null),
                'skipper' => self::word($skippers[$entry->skipperId ?? '']->name ?? null),
                'list' => $list ? ($list->confirmed ?? false ? 'confirmed' : 'draft') : 'none',
                'people' => $people,
                'two' => (bool) ($list->two ?? false),
                'starting' => ($days[$uid !== '' ? "$uid~$eid" : "office~$key"]->start->v ?? '') === 'no' ? 'no' : '',
            ];
        }
        usort($rows, fn($a, $b) => strcasecmp($a['boat'], $b['boat']) ?: strcasecmp($a['sail'], $b['sail']));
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
}
