<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

/**
 * Distress beacons: the boat's EPIRB, and each person's PLB and AIS man overboard device. People give their own;
 * a skipper sees those of the crew of their own boat; the race office gets one list for each race.
 */
trait Safety
{
    /** A beacon's hex ID as printed on it: 15 characters, or 23 on newer beacons. Empty when it is not one. */
    public static function hexId(mixed $v): string
    {
        $s = strtoupper((string) preg_replace('/[\s-]+/', '', is_string($v) ? $v : ''));
        return preg_match('/^(?:[0-9A-F]{15}|[0-9A-F]{23})$/', $s) ? $s : '';
    }

    /** The number of an AIS man overboard device: nine digits that start 972. Empty when it is not one. */
    public static function mobId(mixed $v): string
    {
        $s = (string) preg_replace('/\s+/', '', is_string($v) ? $v : '');
        return preg_match('/^972\d{6}$/', $s) ? $s : '';
    }

    /** What a skipper or the race office sees of one person's devices. */
    private function devices(string $uid): array
    {
        $p = $this->profile($uid);
        return ['plb' => self::hexId($p->plb ?? null), 'mob' => self::mobId($p->aisMob ?? null)];
    }

    /** Every boat in a race with its beacon and the people aboard with theirs, for the race office. */
    public function safetyList(string $raceId): array
    {
        $this->crewTable();
        $r = $this->doc('races', $raceId) ?? throw new Refused('race', 404, 'That race is not on file.');
        $boats = $this->all('boats');
        $skippers = $this->all('skippers');
        $portals = $this->all('portal');
        $rows = [];
        $days = $this->all('raceday');
        foreach ($this->all('entries') as $key => $e) {
            $b = $boats[$e->boatId] ?? null;
            $uid = is_string($e->portal->uid ?? null) ? $e->portal->uid : '';
            $eid = is_string($e->portal->eid ?? null) ? $e->portal->eid : '';
            $mine = $uid !== '' ? ($portals[$uid]->entries->$eid ?? null) : null;
            if ($e->raceId !== $raceId || !$b || !in_array($e->status, ['accepted', 'pending'], true) || ($mine->withdrawn ?? false)) {
                continue;
            }
            $list = $uid !== '' ? ($this->lists($uid)["$uid~$eid"] ?? null) : null;
            $people = [];
            foreach ($list->people ?? [] as $p) {
                $d = $portals[$p->uid]->profile ?? null;
                $people[] = ['name' => self::word($d->name ?? null) ?: self::word($p->name ?? null), 'mobile' => self::word($d->mobile ?? null),
                    'shore' => trim(self::word($d->shoreName ?? null) . ' ' . self::word($d->shorePhone ?? null)), 'pic' => $p->uid === ($list->pic ?? $uid)] + $this->devices($p->uid);
            }
            $rows[] = ['boat' => self::word($b->name ?? null), 'sail' => self::word($b->sail ?? null), 'design' => self::word($b->design ?? null), 'colour' => self::word($b->colour ?? null),
                'callsign' => self::word($b->callsign ?? null), 'mmsi' => self::word($b->mmsi ?? null), 'epirb' => self::hexId($b->epirb ?? null),
                'skipper' => self::word($skippers[$e->skipperId ?? '']->name ?? null), 'list' => $list ? (($list->confirmed ?? false) ? 'confirmed' : 'draft') : 'none', 'people' => $people, 'two' => (bool) ($list->two ?? false),
                'starting' => (($days[$uid !== '' ? "$uid~$eid" : "office~$key"]->start->v ?? '') === 'no') ? 'no' : ''];
        }
        usort($rows, fn ($x, $y) => strcasecmp($x['boat'], $y['boat']) ?: strcasecmp($x['sail'], $y['sail']));
        return ['race' => ['id' => $raceId, 'code' => self::word($r->code ?? null), 'name' => self::word($r->name ?? null), 'date' => self::word($r->date ?? null), 'time' => self::word($r->time ?? null)], 'at' => $this->now(), 'boats' => $rows];
    }
}
