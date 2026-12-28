<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use DateTimeImmutable;
use DateTimeZone;
use stdClass;

/** Race day: intent to start, retirement and finish, and the read-only entries feed for other race software. */
trait RaceDay
{
    /** A local date and time as typed on the pages (Irish time) in milliseconds. */
    private function irish(string $local): int
    {
        return (new DateTimeImmutable($local, new DateTimeZone('Europe/Dublin')))->getTimestamp() * 1000;
    }

    /** Milliseconds as a UTC time for the entries feed. */
    private static function utc(int $ms): string
    {
        return gmdate('Y-m-d\TH:i:s\Z', intdiv($ms, 1000));
    }

    /** The first warning, or null when no time has been set. */
    private function startOf(stdClass $r): ?int
    {
        return preg_match('/^\d\d:\d\d$/', (string) ($r->time ?? '')) ? $this->irish("{$r->date} {$r->time}") : null;
    }

    /** The races in which this person is the Person In Charge of someone else's boat, with what they need to act for it. */
    private function inCharge(string $me): array
    {
        $out = [];
        foreach ($this->q("SELECT id, body FROM {docs} WHERE col = 'crewlists' AND gone = 0 AND body LIKE ?", ['%"pic":"' . $me . '"%']) as $row) {
            $l = json_decode($row['body']);
            if (($l->pic ?? '') !== $me || ($l->owner ?? $me) === $me) {
                continue;
            }
            $portal = $this->doc('portal', $l->owner);
            $e = $portal->entries->{$l->eid} ?? null;
            $entry = null;
            foreach ($this->all('entries') as $x) {
                if (($x->portal->uid ?? '') === $l->owner && ($x->portal->eid ?? '') === $l->eid) {
                    $entry = $x;
                }
            }
            if (!$e instanceof stdClass || ($e->withdrawn ?? false) || ($entry->status ?? '') === 'rejected') {
                continue;
            }
            $d = $this->doc('raceday', "{$l->owner}~{$l->eid}") ?? new stdClass();
            unset($d->log);
            $boat = $portal->boats->{$l->bid} ?? null;
            $out[] = ['owner' => $l->owner, 'eid' => $l->eid, 'raceId' => $l->raceId, 'boat' => self::word($boat->name ?? null), 'sail' => self::word($boat->sail ?? null),
                'ownerName' => $this->personName($l->owner), 'signed' => isset($e->decl), 'day' => $d];
        }
        return $out;
    }

    /** The signed-in person's race day records, and the boats they are Person In Charge of. */
    public function dayView(array $user): array
    {
        $out = [];
        foreach ($this->q("SELECT id, body FROM {docs} WHERE col = 'raceday' AND gone = 0 AND id LIKE ?", [$user['id'] . '~%']) as $r) {
            $d = json_decode($r['body']);
            unset($d->log);
            $out[substr($r['id'], strlen($user['id']) + 1)] = $d;
        }
        return ['days' => (object) $out, 'charge' => $this->inCharge($user['id'])];
    }

    /** A skipper's declaration for their own entry, or the race office's on their behalf (entry is then the office's id). */
    public function dayDo(array $user, stdClass $in): array
    {
        $s = fn (string $k): string => self::word($in->$k ?? null);
        return $this->change(function (int $rev) use ($user, $s, $in) {
            $office = $user['role'] === 'admin' && $s('entry') !== '';
            if ($office) {
                $e = $this->doc('entries', $s('entry')) ?? throw new Refused('entry', 404, 'That entry is not on file.');
                $key = isset($e->portal->uid) ? "{$e->portal->uid}~{$e->portal->eid}" : 'office~' . $s('entry');
                $raceId = $e->raceId;
            } else {
                // the owner, or the Person In Charge the owner named on this race's crew list
                $owner = $s('owner') !== '' && $s('owner') !== $user['id'] ? $s('owner') : $user['id'];
                if ($owner !== $user['id'] && $this->picOf($owner, $s('eid')) !== $user['id']) {
                    throw new Refused('entry', 404, 'You are not the Person In Charge of that boat for this race.');
                }
                $e = $this->doc('portal', $owner)->entries->{$s('eid')} ?? null;
                if (!$e instanceof stdClass || ($e->withdrawn ?? false)) {
                    throw new Refused('entry', 404, 'That entry has been withdrawn.');
                }
                $key = $owner . '~' . $s('eid');
                $raceId = $e->raceId;
            }
            $race = $this->doc('races', $raceId) ?? throw new Refused('entry', 404, 'That race is not on file.');
            $now = $this->now();
            $who = $this->personName($user['id']) . ($office ? ' (race office)' : (($owner ?? $user['id']) !== $user['id'] ? ' (Person In Charge)' : ''));
            $start = $this->startOf($race) ?? $this->irish("{$race->date} 00:00");
            $d = $this->doc('raceday', $key) ?? new stdClass();
            $note = mb_substr($s('note'), 0, 500);
            switch ($s('do')) {
                case 'start':
                    if (!$office && $this->started($race)) {
                        throw new Refused('closed', 400, 'The race has started. Contact the race office.');
                    }
                    if (!in_array($s('v'), ['yes', 'no'], true)) {
                        throw new Refused('invalid_argument', 400, 'Say whether you will start.');
                    }
                    $d->start = (object) ['v' => $s('v'), 'at' => $now, 'by' => $who];
                    $msg = $s('v') === 'yes' ? 'Will start' : 'Will not start';
                    break;
                case 'sign': // the declaration before the race, signed by the Person In Charge for the owner
                    if ($office || $owner === $user['id']) {
                        throw new Refused('invalid_argument');
                    }
                    if (($in->agree ?? false) !== true || ($in->privacy ?? false) !== true || $s('name') === '') {
                        throw new Refused('invalid_argument', 400, 'Tick both statements and type your full name.');
                    }
                    $closed = ($race->declClosed ?? false) || (($race->declBy ?? '') !== '' && $this->irish(str_replace('T', ' ', $race->declBy)) <= $now);
                    $portal = $this->doc('portal', $owner);
                    if ($closed || isset($portal->entries->{$s('eid')}->decl)) {
                        throw new Refused('closed', 400, $closed ? 'Declarations for this race have closed. Contact the race office.' : 'The declaration for this race is already signed.');
                    }
                    $portal->entries->{$s('eid')}->decl = (object) ['name' => mb_substr($s('name'), 0, 190), 'at' => $now, 'ver' => (int) ($in->ver ?? 1), 'pic' => $user['id']];
                    $this->store($rev, 'portal', $owner, json_encode($portal, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION | JSON_THROW_ON_ERROR));
                    $msg = 'Declaration signed by ' . mb_substr($s('name'), 0, 190) . ', Person In Charge';
                    break;
                case 'retire':
                    if ($now < $start) {
                        throw new Refused('early', 400, 'The race has not started. Say that you will not start instead.');
                    }
                    $t = $this->clock($s('time'), $start, $now, 'retirement');
                    $d->retired = (object) ['time' => $t, 'note' => $note, 'at' => $now, 'by' => $who];
                    unset($d->finish);
                    $msg = 'Retired at ' . str_replace('T', ' ', $t) . ($note !== '' ? ": $note" : '');
                    break;
                case 'finish':
                    if ($now < $start) {
                        throw new Refused('early', 400, 'The race has not started.');
                    }
                    $t = $this->clock($s('time'), $start, $now, 'finish');
                    if (($in->correct ?? false) !== true || $s('name') === '') {
                        throw new Refused('invalid_argument', 400, 'Tick the declaration and type your full name.');
                    }
                    // penalties taken while racing: a plain "none", or what they were
                    $pen = mb_substr($s('penalties'), 0, 1000);
                    if (!in_array($s('pen'), ['none', 'yes'], true) || ($s('pen') === 'yes' && $pen === '')) {
                        throw new Refused('invalid_argument', 400, 'Say whether you took any penalties, and if so what they were.');
                    }
                    // instructions from the Coastguard, a harbour authority or similar, and any use of the engine that followed
                    $told = null;
                    if ($s('told') === 'yes') {
                        $a = $in->authority ?? null;
                        $w = fn (string $k, int $max = 500): string => mb_substr(self::word($a->$k ?? null), 0, $max);
                        if (!$a instanceof stdClass || $w('who') === '' || $w('what') === '') {
                            throw new Refused('invalid_argument', 400, 'Say who gave the instructions and what they were.');
                        }
                        $told = (object) array_filter(['who' => $w('who', 190), 'what' => $w('what', 1000), 'engineOn' => $w('engineOn'), 'engineOff' => $w('engineOff'), 'conditions' => $w('conditions'), 'other' => $w('other', 1000)], fn ($v) => $v !== '');
                    } elseif ($s('told') !== 'no') {
                        throw new Refused('invalid_argument', 400, 'Say whether you were given instructions by the Coastguard, a harbour authority or similar.');
                    }
                    $d->finish = (object) (['time' => $t, 'name' => mb_substr($s('name'), 0, 190), 'note' => $note, 'penalties' => $s('pen') === 'yes' ? $pen : 'none', 'at' => $now, 'by' => $who] + ($told ? ['authority' => $told] : []));
                    unset($d->retired);
                    $msg = 'Finished at ' . str_replace('T', ' ', $t) . ', declared by ' . $d->finish->name . '. Penalties: ' . $d->finish->penalties . ($told ? ". Instructions from {$told->who}" : '') . ($note !== '' ? ". Note: $note" : '');
                    break;
                case 'clear':
                    if (!$office) {
                        throw new Refused('invalid_argument', 403);
                    }
                    unset($d->finish, $d->retired);
                    $msg = 'Finish and retirement cleared';
                    break;
                default:
                    throw new Refused('invalid_argument');
            }
            $d->raceId = $raceId;
            $d->log = array_slice([...($d->log ?? []), (object) ['at' => $now, 'who' => $who, 'msg' => $msg]], -60);
            $this->store($rev, 'raceday', $key, json_encode($d, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR));
            return [];
        });
    }

    /** A time as typed, Irish and UK time, checked against the start and the clock. */
    private function clock(string $t, int $start, int $now, string $what): string
    {
        if (!preg_match('/^(\d{4}-\d\d-\d\d)T(\d\d:\d\d)(:\d\d)?$/', $t, $m) || date_create("{$m[1]} {$m[2]}") === false) {
            throw new Refused('time', 400, "Give the date and time of your $what.");
        }
        $t = $m[1] . 'T' . $m[2] . (($m[3] ?? '') ?: ':00');
        $ms = $this->irish($t);
        if ($ms < $start || $ms > $now + 300000) {
            throw new Refused('time', 400, $ms < $start ? 'That is before the start of the race.' : 'That time is in the future.');
        }
        return $t;
    }

    /* ---------- the feed for other race software ---------- */
    /** Makes a new key, shown once, or switches the feed off. Only its fingerprint is kept. */
    public function feedKey(bool $on): array
    {
        $key = $on ? 'isora_' . bin2hex(random_bytes(20)) : '';
        $this->put('settings/feedkey', $on ? json_encode(['hash' => hash('sha256', $key), 'made' => $this->now()]) : null);
        return $on ? ['key' => $key] : [];
    }

    /** Refuses the entries feed unless it is switched on and the key matches. */
    public function feedAllowed(string $key): void
    {
        $k = $this->doc('settings', 'feedkey');
        if (!$k) {
            throw new Refused('off', 404, 'The entries feed is switched off.');
        }
        if ($key === '' || !hash_equals((string) $k->hash, hash('sha256', $key))) {
            throw new Refused('key', 401, 'A valid API key is required.');
        }
    }

    /** The newest item of a dated list that is not after the given time. */
    private static function latest(array $list, int $at): ?stdClass
    {
        $best = null;
        foreach ($list as $x) {
            if ($x->at <= $at && (!$best || $x->at >= $best->at)) {
                $best = $x;
            }
        }
        return $best;
    }

    /** Published races, with or without their boats, or one race. No contact or crew details. */
    public function raceFeed(?string $id, bool $boats): array
    {
        if ($boats || $id !== null) {
            try {
                $this->ratingsDue() && $this->ratingsRun(); // so the other race office never reads a rating that is about to change
            } catch (\Throwable $e) {
                error_log('ISORA Race Desk: ratings could not be looked up: ' . $e->getMessage());
            }
        }
        $seasons = array_filter($this->all('seasons'), fn ($s) => ($s->status ?? '') !== 'draft');
        $races = array_filter($this->all('races'), fn ($r) => ($r->published ?? false) && isset($seasons[$r->seasonId]));
        if ($id !== null) {
            $races = isset($races[$id]) ? [$id => $races[$id]] : throw new Refused('race', 404, 'Race not found.');
            $boats = true;
        }
        uasort($races, fn ($a, $b) => [$a->date, $a->time ?? '', $a->code] <=> [$b->date, $b->time ?? '', $b->code]);
        $by = $boats ? $this->feedEntries($races) : [];
        $out = [];
        foreach ($races as $rid => $r) {
            $start = $this->startOf($r);
            $x = ['id' => (string) $rid, 'code' => $r->code, 'name' => "{$r->code} - {$r->name}", 'date' => $r->date, 'start' => $start === null ? null : self::utc($start), 'status' => $r->status,
                'from' => ($r->from ?? '') ?: null, 'to' => ($r->to ?? '') ?: null, 'miles' => $r->miles ?? null, 'rating_deadline' => empty($r->ratingBy) ? null : self::utc($this->irish($r->ratingBy))];
            $out[] = $id === null && $boats ? $x + ['entries' => $by[$rid] ?? []] : $x;
        }
        return ['generated' => self::utc($this->now())] + ($id === null ? ['races' => $out] : ['race' => $out[0], 'entries' => $by[$id] ?? []]);
    }

    /** The rating and certificate are worked out here and now by the rule in lib.js, so no office page has to be open. */
    private function feedEntries(array $races): array
    {
        $boats = $this->all('boats');
        $people = $this->all('skippers');
        $portals = $this->all('portal');
        $days = $this->all('raceday');
        $now = $this->now();
        $out = [];
        foreach ($this->all('entries') as $eid => $e) {
            $r = $races[$e->raceId] ?? null;
            $b = $boats[$e->boatId] ?? null;
            $p = isset($e->portal->uid) ? ($portals[$e->portal->uid]->entries->{$e->portal->eid} ?? null) : null;
            if (!$r || !$b || $e->status !== 'accepted' || ($p->withdrawn ?? false)) {
                continue;
            }
            $rate = $this->raceRating($e, $b, $r, $p, $now);
            $said = $rate->said;
            $d = $days[isset($e->portal->uid) ? "{$e->portal->uid}~{$e->portal->eid}" : "office~$eid"] ?? null;
            $out[$e->raceId][] = [
                'id' => (string) $eid, 'boat' => $b->name, 'sail_number' => $b->sail, 'type' => $b->design ?? '', 'class' => $e->cls, 'club' => $b->club ?? '', 'skipper' => $people[$e->skipperId ?? '']->name ?? '',
                'rating_system' => str_starts_with($e->cls ?? '', 'YTC') ? 'YTC' : 'IRC',
                'rating' => $rate->tcc === null ? null : (float) $rate->tcc,
                // list: looked up. office: set by the race office. entered: typed in, before ratings were looked up
                'rating_source' => $rate->source === 'deadline' ? 'entered' : $rate->source,
                'rating_final' => $rate->final,
                'certificate' => $rate->cert,
                // office: set by the race office after the deadline, whatever the skipper said
                'certificate_source' => $rate->source === 'office' ? 'office' : ($said ? 'declared' : 'assumed'),
                'certificate_declared_at' => $said && $said->v === $rate->cert ? self::utc($said->at) : null,
                'certificate_issued' => $rate->issued,
                'certificate_number' => $rate->no,
                'secondary_available' => ($b->list->st ?? '') === 'ok' ? $b->list->s !== null : (self::latest($b->ratings ?? [], $now)->s ?? null) !== null,
                // "IRC Class 0", 1 or 2 from the season's rating bands; null while the boat has no rating or is not rated under IRC
                'irc_class' => $this->ircClass($this->doc('seasons', (string) ($r->seasonId ?? '')), (string) $e->cls, $rate->tcc === null ? null : (float) $rate->tcc) ?: null,
                'double_handed' => $this->twoUp($e) || (bool) preg_match('/2[\s-]*hand/i', (string) $e->cls),
                'starting' => $d->start->v ?? null,
                'retired_at' => isset($d->retired) ? self::utc($this->irish($d->retired->time)) : null,
                'finished_at' => isset($d->finish) ? self::utc($this->irish($d->finish->time)) : null,
            ];
        }
        foreach ($out as &$l) {
            usort($l, fn ($a, $b) => strcasecmp($a['boat'], $b['boat']));
        }
        return $out;
    }
}
