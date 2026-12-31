<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use stdClass;

/**
 * The published entry lists: public/e_<race>, what visitors see of each race's entries. They hold no contact details.
 *
 * Nothing has to ask for a list to be rewritten. store() in app.php notes every record that is saved or deleted
 * (noteChange), whoever did it, and at the end of each change publishChanged() rewrites the lists of the races it
 * touches, as part of the same change. Only this file writes the lists: what a page sends for them is left aside
 * (write() in app.php).
 */
trait Publish
{
    /**
     * Raise this when the published entry lists gain or change a field, so that every site rewrites them after the
     * update. Raise LISTS in host/sync.js with it: a page that was open during the update has the lower number, and
     * asks the person to reload.
     */
    private const LISTS_FORMAT = 7;

    /** The collections an entry list is made from. Those of owners and crew are noted by the owner's account. */
    private const LISTED_FROM = ['seasons', 'races', 'boats', 'skippers', 'entries', 'portal', 'crewlists'];

    /** What the present change has saved or deleted, as "<collection>/<id>" => true. */
    private array $changed = [];

    /** Notes a record that is being saved or deleted. A crew list, <owner>~<entry id>, counts as its owner's. */
    private function noteChange(string $collection, string $id): void
    {
        if ($collection === 'crewlists') {
            $collection = 'portal';
            $id = (string) strstr($id, '~', true);
        }
        if (in_array($collection, self::LISTED_FROM, true)) {
            $this->changed["$collection/$id"] = true;
        }
    }

    /** Runs $work, a whole change, and then rewrites the entry lists it touches. change() calls it, in its transaction. */
    protected function workAndPublish(callable $work, int $rev): mixed
    {
        $this->changed = []; // an earlier change may have been refused halfway
        $out = $work($rev);
        if ($this->changed) {
            $records = $this->listRecords();
            $this->publishRaces($rev, $this->racesTouched($records), $records);
        }
        return $out;
    }

    /** All the records entry lists are made from, by collection. */
    private function listRecords(): stdClass
    {
        $records = new stdClass();
        foreach (['seasons', 'races', 'boats', 'skippers', 'entries', 'portal'] as $collection) {
            $records->$collection = $this->all($collection);
        }
        return $records;
    }

    /** The ids of the races whose entry list may be different after the present change. */
    private function racesTouched(stdClass $records): array
    {
        $isChanged = fn(string $collection, mixed $id): bool => isset($this->changed["$collection/$id"]);
        $touched = [];
        foreach (array_keys($this->changed) as $path) {
            [$collection, $id] = explode('/', $path, 2);
            // named here, so that a race or an entry that was deleted counts too. An entry's id is <race>__<boat>
            if ($collection === 'races') {
                $touched[$id] = true;
            } elseif ($collection === 'entries') {
                $touched[(string) strstr($id, '__', true)] = true;
            }
        }
        foreach ($records->races as $id => $race) {
            if ($isChanged('seasons', $race->seasonId ?? '')) {
                $touched[$id] = true;
            }
        }
        foreach ($records->entries as $entry) {
            if (
                $isChanged('boats', $entry->boatId ?? '') ||
                $isChanged('skippers', $entry->skipperId ?? '') ||
                $isChanged('portal', $entry->portal->uid ?? '')
            ) {
                $touched[$entry->raceId] = true;
            }
        }
        return array_map('strval', array_keys($touched));
    }

    /**
     * Rewrites the entry lists of the races whose ids are given, where they differ. A race that cannot be published is
     * left as it was and goes in the error log: it must not stop the others, or the save that led to it.
     */
    private function publishRaces(int $rev, array $raceIds, stdClass $records): void
    {
        foreach ($raceIds as $raceId) {
            try {
                $this->publishRace($rev, $raceId, $records);
            } catch (\Error $error) {
                error_log(
                    "ISORA Race Desk: the entry list of race $raceId could not be rewritten: " .
                        $error->getMessage() .
                        ' at ' .
                        basename($error->getFile()) .
                        ':' .
                        $error->getLine(),
                );
            }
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
     * Rewrites every entry list once after an update that changed what a list holds, and takes down those of races that
     * are gone. In the same go it clears the race office's copies of people whose account is gone. Once that is done, it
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
            $records = $this->listRecords();
            $raceIds = array_keys($records->races);
            foreach (array_keys($this->all('public')) as $id) {
                if (str_starts_with((string) $id, 'e_')) {
                    $raceIds[] = substr($id, 2);
                }
            }
            $this->publishRaces($rev, array_unique(array_map('strval', $raceIds)), $records);
            $this->q(
                $format === false
                    ? "INSERT INTO {meta} (k, v) VALUES ('listsfmt', ?)"
                    : "UPDATE {meta} SET v = ? WHERE k = 'listsfmt'",
                [self::LISTS_FORMAT],
            );
        });
    }
}
