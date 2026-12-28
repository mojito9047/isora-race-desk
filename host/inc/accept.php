<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use stdClass;

/**
 * Accepting entries by themselves, when a season asks for it ("auto": 'now', or 'paid' once nothing is owed), and
 * keeping the public entry lists up to date, so that neither needs a race office page to be open.
 *
 * Anyone can make an account, so whatever would touch a record the race office already has is left to the office: a
 * boat whose sail number is on file but not linked to this person, or a skipper of the same name.
 */
trait Accept
{
    private const BOAT_TEXT = ['name', 'sail', 'design', 'club', 'colour', 'age', 'sssn', 'certDate', 'certDate2', 'callsign', 'mmsi', 'tracker', 'trackerNo', 'photo', 'epirb'];
    private const CLASSES = ['IRC', 'IRC 2-Handed', 'IRC Non-Spinnaker', 'YTC'];

    /** After a save: $paths are what changed. Runs inside the same transaction. */
    private function follow(int $rev, array $paths): void
    {
        $uids = [];
        foreach ($paths as $p) {
            [$c, $id] = explode('/', $p, 2);
            if (in_array($c, ['boats', 'entries', 'races'], true)) {
                $this->ratingsSoon();
            }
            if ($c === 'portal') {
                $uids[$id] = true;
            } elseif (in_array($c, ['seasons', 'races', 'accounts'], true)) { // may let waiting entries in
                foreach ($this->all('seasons') as $s) {
                    if (in_array($s->auto ?? '', ['now', 'paid'], true) && ($s->status ?? '') === 'open') {
                        $uids += array_fill_keys(array_keys($this->all('portal')), true);
                    }
                }
            }
        }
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

    /** Accepts what may be accepted for one person. Gives the ids of their entries that were. */
    private function autoAccept(int $rev, string $uid): array
    {
        $portal = $this->doc('portal', $uid);
        $seasons = array_filter($this->all('seasons'), fn ($s) => in_array($s->auto ?? '', ['now', 'paid'], true) && ($s->status ?? '') === 'open');
        if (!$portal || !$seasons || !isset($portal->profile)) {
            return [];
        }
        $now = $this->now();
        $races = $this->all('races');
        $dealt = [];
        foreach ($this->all('entries') as $e) {
            if (($e->portal->uid ?? '') === $uid) {
                $dealt[$e->portal->eid] = true;
            }
        }
        $fees = $this->feesOf($uid);
        $done = [];
        foreach ((array) ($portal->entries ?? []) as $eid => $e) {
            $eid = (string) $eid;
            $r = $races[$e->raceId] ?? null;
            $s = $r ? ($seasons[$r->seasonId] ?? null) : null;
            $b = $portal->boats->{$e->bid} ?? null;
            if (!$s || !$b instanceof stdClass || isset($dealt[$eid]) || ($e->withdrawn ?? false) || !($r->published ?? false) || $r->status === 'cancelled') {
                continue;
            }
            // sent in time, and complete in time: anything later is for the race office
            $shut = empty($r->entryBy) ? ($this->startOf($r) ?? $this->irish("{$r->date} 00:00")) : $this->irish($r->entryBy);
            $f = $fees["{$r->seasonId}_{$e->bid}"] ?? null;
            if ($e->at > $shut || $now > $shut || ($s->auto === 'paid' && $f && ($f['waiting'] || round($f['due'] - $f['paid'], 2) > 0))) {
                continue;
            }
            $boatId = $this->autoBoat($rev, $uid, (string) $e->bid, $b, $portal->profile);
            if ($boatId === null) {
                continue;
            }
            $id = "{$e->raceId}__$boatId";
            if ($this->q("SELECT id FROM {docs} WHERE col = 'entries' AND id = ?", [$id])->fetch()) {
                continue; // the office added, declined or deleted this boat's entry itself
            }
            $sid = (string) $r->seasonId;
            $cat = $portal->cats->{"{$sid}_{$e->bid}"} ?? null;
            if ($cat && !$this->doc('accounts', "{$sid}__$boatId")) {
                $this->keep($rev, 'accounts', "{$sid}__$boatId", ['payments' => [], 'cat' => $cat, 'asked' => $cat]);
            }
            $this->keep($rev, 'entries', $id, ['raceId' => $e->raceId, 'boatId' => $boatId, 'seasonId' => $sid, 'cls' => $this->doc('boats', $boatId)->cls ?? 'IRC',
                'skipperId' => $this->autoSkipper($rev, self::word($e->skipper ?? null), $uid, $portal->profile) ?? $this->doc('boats', $boatId)->skipperId ?? '', 'status' => 'accepted', 'certs' => [], 'decl' => null, 'portal' => ['uid' => $uid, 'eid' => $eid],
                'log' => [['at' => $now, 'msg' => $s->auto === 'paid' ? 'Entry accepted automatically, with nothing left to pay' : 'Entry accepted automatically']]]);
            $done[] = $eid;
        }
        return $done;
    }

    /** This person's boat in the office records, added if it is new. Null when the office has to look at it. */
    private function autoBoat(int $rev, string $uid, string $bid, stdClass $b, stdClass $profile): ?string
    {
        $plain = fn ($s): string => preg_replace('/[^A-Z0-9]/', '', strtoupper(self::word($s)));
        $sail = $plain($b->sail ?? null);
        $known = false;
        foreach ($this->all('boats') as $id => $x) {
            if (($x->portal->uid ?? '') === $uid && ($x->portal->bid ?? '') === $bid) {
                return (string) $id;
            }
            $known = $known || $plain($x->sail ?? null) === $sail;
        }
        if ($known || $sail === '' || self::word($b->name ?? null) === '' || !in_array($b->cls ?? null, self::CLASSES, true)) {
            return null;
        }
        $sk = $this->autoSkipper($rev, self::word($profile->name ?? null), $uid, $profile);
        if ($sk === null) {
            return null;
        }
        $doc = ['cls' => $b->cls, 'skipperId' => $sk, 'ratings' => [], 'portal' => ['uid' => $uid, 'bid' => $bid], 'portalAt' => $b->at];
        foreach (self::BOAT_TEXT as $k) {
            if (is_scalar($b->$k ?? null)) {
                $doc[$k] = is_string($b->$k) ? mb_substr(trim($b->$k), 0, 190) : $b->$k;
            }
        }
        $rate = fn ($v) => (is_int($v) || is_float($v)) && $v >= 0.3 && $v <= 3 ? $v : null;
        if ($rate($b->tcc ?? null) !== null || $rate($b->tcc2 ?? null) !== null) {
            $doc['ratings'][] = ['p' => $rate($b->tcc ?? null), 's' => $rate($b->tcc2 ?? null), 'at' => $b->at, 'src' => 'portal'];
        }
        $id = bin2hex(random_bytes(6));
        $this->keep($rev, 'boats', $id, $doc);
        return $id;
    }

    /** The skipper's record. For the person themselves, null when someone of that name is on file without an account. */
    private function autoSkipper(int $rev, string $name, string $uid, stdClass $profile): ?string
    {
        $self = $this->sameName($name, self::word($profile->name ?? null));
        $found = null;
        foreach ($this->all('skippers') as $id => $s) {
            if ($self && ($s->uid ?? '') === $uid) {
                return (string) $id;
            }
            if ($this->sameName($s->name ?? '', $name)) {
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
            foreach ((array) $profile as $k => $v) {
                if ($k !== 'at' && is_string($v)) {
                    $doc[$k] = mb_substr($v, 0, 1000);
                }
            }
            $doc['uid'] = $uid;
        }
        $id = bin2hex(random_bytes(6));
        $this->keep($rev, 'skippers', $id, $doc);
        return $id;
    }

    /** Whether two names are the same once case, accents, spaces and punctuation are ignored. */
    private function sameName(string $a, string $b): bool
    {
        $slug = function (string $s): string {
            $s = class_exists(\Normalizer::class) ? (string) \Normalizer::normalize($s, \Normalizer::FORM_D) : $s;
            return trim(preg_replace('/[^\p{L}\p{N}]+/u', '-', mb_strtolower(preg_replace('/\p{M}/u', '', $s))), '-');
        };
        return $slug($a) === $slug($b);
    }

    /** Stores a document from an array, encoded the one way every part of the system expects. */
    private function keep(int $rev, string $col, string $id, array $doc): void
    {
        $this->store($rev, $col, $id, json_encode($doc, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION | JSON_THROW_ON_ERROR));
    }

    /* ---------- the public entry lists, by the same rules as Admin.projection in admin.js ---------- */
    private function publishFor(int $rev, string $uid, array $done): void
    {
        $portal = $this->doc('portal', $uid);
        $entries = $this->all('entries');
        $touched = [];
        foreach ($entries as $e) {
            if (($e->portal->uid ?? '') === $uid) {
                $touched[$e->raceId] = true;
            }
        }
        if ($touched) {
            $this->publishRaces($rev, array_map('strval', array_keys($touched)), $entries);
        }
        if ($done) {
            $f = $this->doc('feedback', $uid) ?? new stdClass();
            $f->entries = self::obj($f->entries ?? null);
            $f->accounts = self::obj($f->accounts ?? null);
            foreach ($done as $eid) {
                $f->entries->$eid = ['status' => 'accepted', 'note' => ''];
            }
            foreach ($this->feesOf($uid) as $k => $x) {
                $f->accounts->$k = ['due' => $x['due'], 'paid' => $x['paid'], 'cat' => $x['cat']];
            }
            $this->keep($rev, 'feedback', $uid, (array) $f);
        }
    }

    /** Raise this when the published entry lists gain or change a field, so that every site rewrites them after the update. */
    private const LISTS_FORMAT = 2;

    /**
     * Rewrites every published entry list once after an update that changed what a list holds, so nobody has to open
     * the race office first. Costs one small query on every other request.
     */
    public function republish(): void
    {
        $v = $this->q("SELECT v FROM {meta} WHERE k = 'listsfmt'")->fetchColumn();
        if ($v !== false && (int) $v >= self::LISTS_FORMAT) {
            return;
        }
        $this->change(function (int $rev) use ($v): void {
            $entries = $this->all('entries');
            foreach (array_keys($this->all('races')) as $rid) {
                try { // one race that cannot be rewritten must not stop the others, or be tried again on every request
                    $this->publishRaces($rev, [(string) $rid], $entries);
                } catch (\Throwable $e) {
                    error_log("ISORA Race Desk: the entry list of race $rid could not be rewritten: " . $e->getMessage() . ' at ' . basename($e->getFile()) . ':' . $e->getLine());
                }
            }
            $this->q($v === false ? "INSERT INTO {meta} (k, v) VALUES ('listsfmt', ?)" : "UPDATE {meta} SET v = ? WHERE k = 'listsfmt'", [self::LISTS_FORMAT]);
        });
    }

    /**
     * Rewrites the published entry list (public/e_<race>) of each race given: what visitors see, with no contact
     * details. The race office's page writes the same list from admin.js; keep the two in step.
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
            $r = $races[$rid] ?? null;
            if (!$r || !($r->published ?? false) || ($seasons[$r->seasonId]->status ?? 'draft') === 'draft') {
                continue;
            }
            $items = [];
            foreach ($entries as $id => $e) {
                if ($e->raceId !== $rid || $e->status === 'rejected') {
                    continue;
                }
                $b = $boats[$e->boatId] ?? new stdClass();
                $p = isset($e->portal->uid) ? ($portals[$e->portal->uid]->entries->{$e->portal->eid} ?? null) : null;
                $rate = $this->raceRating($e, $b, $r, $p, $now);
                $items[] = ['id' => (string) $id, 'boat' => $b->name ?? '', 'sail' => $b->sail ?? '', 'design' => $b->design ?? '', 'club' => $b->club ?? '', 'cls' => $e->cls, 'skipper' => $people[$e->skipperId ?? '']->name ?? '',
                    'rating' => $rate->tcc, 'cert' => $rate->cert, 'band' => $this->ircClass($seasons[$r->seasonId] ?? null, (string) $e->cls, $rate->tcc === null ? null : (float) $rate->tcc), 'decl' => isset($e->decl) || isset($p->decl),
                    'status' => ($p->withdrawn ?? false) ? 'withdrawn' : $e->status, 'ref' => isset($e->portal->uid) ? "{$e->portal->uid}/{$e->portal->eid}" : ''] + ($this->twoUp($e) ? ['two' => true] : []) + (($e->src ?? '') === 'results' ? ['old' => true] : []); // old: worked out from past results, so nothing is chased
            }
            usort($items, fn ($a, $b) => strcasecmp($a['boat'], $b['boat']));
            $doc = ['raceId' => $rid, 'items' => $items];
            $was = $this->doc('public', "e_$rid");
            if ($items && json_encode($was) !== json_encode($doc)) {
                $this->keep($rev, 'public', "e_$rid", $doc);
            }
        }
    }
}
