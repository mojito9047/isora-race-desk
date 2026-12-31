<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use stdClass;

/**
 * What visitors see: the seasons and races (public/site) and each race's entry list (public/e_<race>). They hold no
 * contact details.
 *
 * Nothing has to ask for them to be rewritten. store() in app.php notes every record that is saved or deleted
 * (noteChange), whoever did it, and at the end of each change workAndPublish() rewrites what the change touches, as part
 * of the same change. Owners are told what concerns them in the same go (answers.php). Only the server writes these
 * records: what a page sends for them is left aside (isServersOwn).
 */
trait Publish
{
    /**
     * Raise this when the records written here or in answers.php gain or change a field, so that every site rewrites
     * them after the update. Raise LISTS in host/sync.js with it: a page that was open during the update has the lower number, and
     * asks the person to reload.
     */
    private const LISTS_FORMAT = 9;

    /** The collections an entry list is made from. Those of owners and crew are noted by the owner's account. */
    private const LISTED_FROM = ['seasons', 'races', 'boats', 'skippers', 'entries', 'portal', 'crewlists'];

    /** The other collections that visitors see something of, or that owners are told about. */
    private const TOLD_FROM = ['clubs', 'accounts', 'payments'];

    /** What visitors see of a season. A race is public whole. */
    private const PUBLIC_SEASON = [
        'name',
        'year',
        'status',
        'fees',
        'currency',
        'declaration',
        'declVer',
        'norUrl',
        'crew',
        'auto',
        'bands',
    ];

    /** What the present change has saved or deleted, as "<collection>/<id>" => true. */
    private array $changed = [];

    /** Owners whose boat, entry or payment the present change has changed or deleted, as account id => true. */
    private array $ownersBefore = [];

    /** Races that an account the present change has changed or deleted had sent entries for, as race id => true. */
    private array $sentBefore = [];

    /** Whether a record is one that only the server writes. Pages of before 0.26 still send some of them. */
    private static function isServersOwn(string $path): bool
    {
        return $path === 'public/site' || str_starts_with($path, 'public/e_') || str_starts_with($path, 'feedback/');
    }

    /**
     * Notes a record that is being saved or deleted, while the old one is still there: a boat or an entry may be about
     * to lose its owner. A crew list, <owner>~<entry id>, counts as its owner's.
     */
    private function noteChange(string $collection, string $id): void
    {
        if ($collection === 'crewlists') {
            $collection = 'portal';
            $id = (string) strstr($id, '~', true);
        }
        if (in_array($collection, [...self::LISTED_FROM, ...self::TOLD_FROM], true)) {
            $this->changed["$collection/$id"] = true;
        }
        if (in_array($collection, ['boats', 'entries'], true)) {
            $owner = $this->doc($collection, $id)->portal->uid ?? '';
            $this->ownersBefore[$owner] = true;
        }
        if ($collection === 'portal') {
            foreach ((array) ($this->doc('portal', $id)->entries ?? []) as $sent) {
                $this->sentBefore[$sent->raceId ?? ''] = true;
            }
        }
    }

    /** Whether the present change has saved or deleted a record. */
    private function isChanged(string $collection, string $id): bool
    {
        return isset($this->changed["$collection/$id"]);
    }

    /** Whether the present change has saved or deleted any record of these collections. */
    private function anyChanged(string ...$collections): bool
    {
        foreach (array_keys($this->changed) as $path) {
            if (in_array(strstr($path, '/', true), $collections, true)) {
                return true;
            }
        }
        return false;
    }

    /** Runs $work, a whole change, and then rewrites what it touches. change() calls it, in its transaction. */
    protected function workAndPublish(callable $work, int $rev): mixed
    {
        // an earlier change may have been refused halfway
        $this->changed = [];
        $this->ownersBefore = [];
        $this->sentBefore = [];
        $out = $work($rev);
        if ($this->changed) {
            $records = $this->officeRecords();
            if ($this->anyChanged('seasons', 'races', 'clubs')) {
                $this->publishSite($rev, $records);
            }
            $this->publishRaces($rev, $this->racesTouched($records), $records);
            $this->tellOwners($rev, $this->ownersTouched($records), $records);
        }
        return $out;
    }

    /** All the records that the public pages and the owners' answers are made from, by collection. */
    private function officeRecords(): stdClass
    {
        $records = new stdClass();
        foreach ([...array_diff(self::LISTED_FROM, ['crewlists']), ...self::TOLD_FROM] as $collection) {
            $records->$collection = $this->all($collection);
        }
        return $records;
    }

    /** The ids of the races whose entry list may be different after the present change. */
    private function racesTouched(stdClass $records): array
    {
        $touched = $this->sentBefore;
        unset($touched['']);
        foreach (array_keys($this->changed) as $path) {
            [$collection, $id] = explode('/', $path, 2);
            // named here, so that a race or an entry that was deleted counts too. An entry's id is <race>__<boat>
            if ($collection === 'races') {
                $touched[$id] = true;
            } elseif ($collection === 'entries') {
                $touched[(string) strstr($id, '__', true)] = true;
            } elseif ($collection === 'portal') {
                foreach ((array) ($records->portal[$id]->entries ?? []) as $sent) {
                    $touched[$sent->raceId] = true;
                }
            }
        }
        foreach ($records->races as $id => $race) {
            if ($this->isChanged('seasons', $race->seasonId ?? '')) {
                $touched[$id] = true;
            }
        }
        foreach ($records->entries as $entry) {
            if (
                $this->isChanged('boats', $entry->boatId ?? '') ||
                $this->isChanged('skippers', $entry->skipperId ?? '') ||
                $this->isChanged('portal', $entry->portal->uid ?? '')
            ) {
                $touched[$entry->raceId] = true;
            }
        }
        return array_map('strval', array_keys($touched));
    }

    /** The account ids of the owners whose answers may be different after the present change. */
    private function ownersTouched(stdClass $records): array
    {
        // a season or a race has to do with everyone's fees
        if ($this->anyChanged('seasons', 'races')) {
            return array_map('strval', array_keys($records->portal));
        }
        $touched = $this->ownersBefore;
        foreach (array_keys($this->changed) as $path) {
            [$collection, $id] = explode('/', $path, 2);
            // an account's id is <season>__<the race office's id of the boat>
            $boatId = $collection === 'accounts' ? substr((string) strstr($id, '__'), 2) : $id;
            $owner = match ($collection) {
                'portal' => $id,
                'payments' => $records->payments[$id]->uid ?? '',
                'entries' => $records->entries[$id]->portal->uid ?? '',
                'boats', 'accounts' => $records->boats[$boatId]->portal->uid ?? '',
                default => '',
            };
            $touched[$owner] = true;
        }
        unset($touched['']);
        return array_map('strval', array_keys($touched));
    }

    /**
     * Does one part of the publishing. If a damaged record makes that impossible, the part ($what) is left as it was and
     * goes in the error log: it must not stop the others, or the save that led to it.
     */
    private function unlessBroken(string $what, callable $part): void
    {
        try {
            $part();
        } catch (\Error $error) {
            $place = basename($error->getFile()) . ':' . $error->getLine();
            error_log("ISORA Race Desk: $what could not be rewritten: {$error->getMessage()} at $place");
        }
    }

    /** Rewrites the seasons, races and clubs that everyone may see, if they differ. */
    private function publishSite(int $rev, stdClass $records): void
    {
        $this->unlessBroken('the public schedule', function () use ($rev, $records) {
            $site = $this->publicSite($records);
            $published = $this->doc('public', 'site');
            if (!$published && !array_filter($site)) {
                return; // a new site stays empty, because it still waits for its starting data
            }
            if (json_encode($published) !== json_encode($site)) {
                $this->keep($rev, 'public', 'site', $site);
            }
        });
    }

    /**
     * The seasons that are not drafts, their published races in date order, and the names of the clubs. A season's
     * fields are named one by one (PUBLIC_SEASON), so that a new private field cannot slip out by itself.
     */
    private function publicSite(stdClass $records): array
    {
        $seasons = $races = [];
        foreach ($records->seasons as $id => $season) {
            if (($season->status ?? 'draft') !== 'draft') {
                $shown = array_intersect_key((array) $season, array_flip(self::PUBLIC_SEASON));
                $seasons[$id] = [...$shown, 'id' => (string) $id];
            }
        }
        foreach ($records->races as $id => $race) {
            if (($race->published ?? false) && isset($seasons[$race->seasonId ?? ''])) {
                $shown = [...(array) $race, 'id' => (string) $id];
                unset($shown['published']); // as every race here is
                $races[] = $shown;
            }
        }
        $order = fn(array $race): array => [$race['date'] ?? '', $race['time'] ?? '', $race['code'] ?? ''];
        usort($races, fn(array $one, array $other) => $order($one) <=> $order($other));
        $clubs = array_map(fn($club) => $club->name ?? '', array_values($records->clubs));
        sort($clubs, SORT_STRING);
        return ['seasons' => array_values($seasons), 'races' => $races, 'clubs' => $clubs];
    }

    /** Rewrites the entry lists of the races whose ids are given, where they differ. */
    private function publishRaces(int $rev, array $raceIds, stdClass $records): void
    {
        foreach ($raceIds as $raceId) {
            $this->unlessBroken("the entry list of race $raceId", fn() => $this->publishRace($rev, $raceId, $records));
        }
    }

    /** Rewrites one race's entry list if it differs, or takes it down when there is nothing to show. */
    private function publishRace(int $rev, string $raceId, stdClass $records): void
    {
        $race = $records->races[$raceId] ?? null;
        $season = $race ? $records->seasons[$race->seasonId] ?? null : null;
        // nothing is published about a draft season, or a race that is not published yet
        $isPublic = ($race->published ?? false) && ($season->status ?? 'draft') !== 'draft';
        $items = [];
        foreach ($isPublic ? $records->entries : [] as $id => $entry) {
            if ($entry->raceId === $raceId && $entry->status !== 'rejected') {
                $items[] = $this->listItem((string) $id, $entry, $race, $season, $records);
            }
        }
        if ($isPublic && !($season->hideWaiting ?? false)) {
            array_push($items, ...$this->unacceptedItems($raceId, $records));
        }
        // by the boat's name, and boats of the same name by the entry's id
        usort($items, fn($a, $b) => strcasecmp($a['boat'], $b['boat']) ?: strcmp($a['id'], $b['id']));
        $list = ['raceId' => $raceId, 'items' => $items];
        $published = $this->doc('public', "e_$raceId");
        if ($items && json_encode($published) !== json_encode($list)) {
            $this->keep($rev, 'public', "e_$raceId", $list);
        } elseif (!$items && $published) {
            $this->store($rev, 'public', "e_$raceId", null); // a list is never empty
        }
    }

    /**
     * The boats whose entry in a race still waits for the race office, for its entry list. Nobody has checked them yet,
     * so only what describes the boat is shown: not the owner's name or a photo. Left out are entries the race office
     * has dealt with, also those it declined, and a boat that is in the race already by its sail number. A season can
     * leave all of them out (hideWaiting).
     */
    private function unacceptedItems(string $raceId, stdClass $records): array
    {
        $dealtWith = $sailsIn = [];
        foreach ($records->entries as $entry) {
            if ($entry->raceId === $raceId) {
                $dealtWith[($entry->portal->uid ?? '') . '/' . ($entry->portal->eid ?? '')] = true;
                $sailsIn[self::plainSail($records->boats[$entry->boatId]->sail ?? null)] = true;
            }
        }
        $items = [];
        foreach ($records->portal as $uid => $portal) {
            foreach ((array) ($portal->entries ?? []) as $eid => $sent) {
                $bid = (string) ($sent->bid ?? '');
                $boat = self::sentBoat($portal, $bid);
                if (
                    $boat &&
                    ($sent->raceId ?? '') === $raceId &&
                    !($sent->withdrawn ?? false) &&
                    !isset($portal->hidden->$bid) &&
                    !isset($dealtWith["$uid/$eid"]) &&
                    !isset($sailsIn[self::plainSail($boat->sail ?? null)])
                ) {
                    $items[] = self::unacceptedItem("$uid/$eid", $boat);
                }
            }
        }
        return $items;
    }

    /** One boat that still waits, with the fields of listItem(). $ref is its owner's account and entry id. */
    private static function unacceptedItem(string $ref, stdClass $boat): array
    {
        return [
            'id' => 'waiting-' . substr(hash('sha256', $ref), 0, 16),
            'boat' => self::word($boat->name ?? null),
            'sail' => self::word($boat->sail ?? null),
            'design' => self::word($boat->design ?? null),
            'club' => self::word($boat->club ?? null),
            'cls' => self::word($boat->cls ?? null) ?: 'IRC',
            'skipper' => '',
            'rating' => null,
            'cert' => null,
            'band' => '',
            'decl' => false,
            'status' => 'waiting',
            'ref' => $ref,
        ];
    }

    /**
     * One boat in an entry list. docs/RECORDS.md says what the fields mean. They are named one by one, so that a new
     * private field cannot slip out by itself.
     */
    private function listItem(string $id, stdClass $entry, stdClass $race, stdClass $season, stdClass $records): array
    {
        $boat = $records->boats[$entry->boatId] ?? new stdClass();
        $sent = self::sentEntry($entry, $records->portal);
        $rating = $this->raceRating($entry, $boat, $race, $sent, $this->now());
        $item = [
            'id' => $id,
            'boat' => $boat->name ?? '',
            'sail' => $boat->sail ?? '',
            'design' => $boat->design ?? '',
            'club' => $boat->club ?? '',
            'cls' => $entry->cls,
            'skipper' => $records->skippers[$entry->skipperId ?? '']->name ?? '',
            'rating' => $rating->tcc,
            'cert' => $rating->cert,
            'band' => $this->ircClass(
                $season,
                (string) $entry->cls,
                $rating->tcc === null ? null : (float) $rating->tcc,
            ),
            'decl' => isset($entry->decl) || isset($sent->decl),
            'status' => $sent->withdrawn ?? false ? 'withdrawn' : $entry->status,
            'ref' => isset($entry->portal->uid) ? "{$entry->portal->uid}/{$entry->portal->eid}" : '',
        ];
        // Old results say what rating was used, but not from which certificate.
        if (isset($entry->lock) && !isset($entry->lock->cert)) {
            unset($item['cert']);
        }
        if (($boat->photo ?? '') !== '') {
            $item['photo'] = $boat->photo;
        }
        if ($this->isDoubleHanded($entry)) {
            $item['two'] = true;
        }
        if (($entry->src ?? '') === 'results') {
            $item['old'] = true; // worked out from past results, so nothing is chased
        }
        return $item;
    }

    /**
     * Writes everything again once after an update that changed what these records hold, and takes down the entry lists
     * of races that are gone. In the same go it clears the race office's copies of people whose account is gone. Once that is done, it
     * costs one small query each time it is called.
     */
    public function republish(): void
    {
        $format = $this->q("SELECT v FROM {meta} WHERE k = 'listsfmt'")->fetchColumn();
        if ($format !== false && (int) $format >= self::LISTS_FORMAT) {
            return;
        }
        $this->change(function (int $rev) use ($format): void {
            $this->clearOfficeCopies($rev);
            $records = $this->officeRecords();
            $raceIds = array_keys($records->races);
            foreach (array_keys($this->all('public')) as $id) {
                if (str_starts_with((string) $id, 'e_')) {
                    $raceIds[] = substr($id, 2);
                }
            }
            $this->publishSite($rev, $records);
            $this->publishRaces($rev, array_unique(array_map('strval', $raceIds)), $records);
            $this->tellOwners($rev, array_map('strval', array_keys($records->portal)), $records);
            $this->q(
                $format === false
                    ? "INSERT INTO {meta} (k, v) VALUES ('listsfmt', ?)"
                    : "UPDATE {meta} SET v = ? WHERE k = 'listsfmt'",
                [self::LISTS_FORMAT],
            );
        });
    }
}
