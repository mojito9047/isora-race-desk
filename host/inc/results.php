<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use stdClass;

/**
 * Results from Sailwave. The race office's page reads the file and lets a person check it (app/admin-results.js). The rest
 * is done here, each time as one change, so that nothing is ever left half done:
 *
 * - importResults() saves a checked file: the boats that were not on file, with their owners, and the results as drafts;
 * - resultsDo() publishes drafts, takes results off the public pages, and changes or removes a draft.
 *
 * A draft is a record in `results` (a race) or `standings` (a series). Its public copy is public/r_<id> or public/s_<id>,
 * and only the server writes those.
 */
trait Results
{
    /** What the public copy's id starts with, for each collection of drafts. */
    private const RESULT_SETS = ['results' => 'r_', 'standings' => 's_'];

    /* ---------- bringing in a file ---------- */
    /**
     * Saves a file that the race office has checked. $input holds seasonId, provisional, note and source, and:
     * - boats: what to record about boats: see importBoat();
     * - races: [{ raceId, tables }], a draft for each;
     * - standings: { slug, title, tables } or nothing. The slug is the title as part of an id.
     */
    private function importResults(stdClass $input): array
    {
        $this->change(function (int $rev) use ($input): void {
            foreach (self::objects($input->boats ?? null) as $boat) {
                $this->importBoat($rev, $boat);
            }
            $seasonId = self::word($input->seasonId ?? null);
            if (!$this->doc('seasons', $seasonId)) {
                $this->refuseChangedResults('The season');
            }
            $draft = [
                'provisional' => ($input->provisional ?? false) === true,
                'note' => self::word($input->note ?? null),
                'source' => self::line($input->source ?? null),
                'at' => $this->now(),
                'seasonId' => $seasonId,
            ];
            foreach (self::objects($input->races ?? null) as $sent) {
                $raceId = self::word($sent->raceId ?? null);
                if (($this->doc('races', $raceId)->seasonId ?? null) !== $seasonId) {
                    $this->refuseChangedResults('One of the races');
                }
                $tables = self::resultTables($sent);
                $this->keep($rev, 'results', $raceId, [...$draft, 'raceId' => $raceId, 'tables' => $tables]);
            }
            if (($input->standings ?? null) instanceof stdClass) {
                $sent = $input->standings;
                [, $id] = self::split("standings/$seasonId-" . self::word($sent->slug ?? null));
                $title = self::line($sent->title ?? null);
                $tables = self::resultTables($sent);
                $this->keep($rev, 'standings', $id, [...$draft, 'title' => $title, 'tables' => $tables]);
            }
            $this->follow($rev, array_keys($this->changed));
        });
        return [];
    }

    /**
     * Records what a file says about one boat. For a boat on file ($sent->to is its id) that is a new pair of ratings. For
     * a new one ($sent->to is 'new') it is the boat itself, under the id the page made for it ($sent->id).
     */
    private function importBoat(int $rev, stdClass $sent): void
    {
        if (self::word($sent->to ?? null) !== 'new') {
            $this->importRating($rev, self::word($sent->to ?? null), $sent);
            return;
        }
        [, $id] = self::split('boats/' . self::word($sent->id ?? null));
        if ($this->doc('boats', $id)) {
            return; // the same import arrived twice, because the answer to the first was lost on its way
        }
        $boat = (array) self::cleanBoat($sent);
        $this->refuseIfAddedMeanwhile($boat['sail'], $sent->known ?? null);
        $ratings = self::withRating([], $boat['tcc'], $boat['tcc2'], $this->now(), 'import');
        unset($boat['tcc'], $boat['tcc2']);
        $ownerId = $this->importOwner($rev, self::line($sent->skipper ?? null));
        $this->keep($rev, 'boats', $id, [...$boat, 'skipperId' => $ownerId, 'ratings' => $ratings]);
    }

    /** Adds the ratings in a file to a boat on file. A list without a secondary rating leaves that one as it was. */
    private function importRating(int $rev, string $boatId, stdClass $sent): void
    {
        $boat = $this->doc('boats', $boatId);
        if (!$boat) {
            $this->refuseChangedResults('One of the boats');
        }
        $ratings = $boat->ratings ?? [];
        $primary = self::ratingOrNone($sent->tcc ?? null);
        $secondary = self::ratingOrNone($sent->tcc2 ?? null) ?? (self::latest($ratings, PHP_INT_MAX)->s ?? null);
        $boat->ratings = self::withRating($ratings, $primary, $secondary, $this->now(), 'import');
        if ($primary !== null && count($boat->ratings) > count($ratings)) {
            $this->keep($rev, 'boats', $boatId, $boat);
        }
    }

    /** The id of the owner with this name, who is added when not on file, or '' without a name. */
    private function importOwner(int $rev, string $name): string
    {
        if ($name === '') {
            return '';
        }
        $id = $this->ownerNamed($name);
        if ($id === null) {
            $id = bin2hex(random_bytes(6));
            $this->keep($rev, 'skippers', $id, ['name' => $name]);
        }
        return $id;
    }

    /**
     * Refuses a new boat when somebody else has added one with its sail number since the file was checked. $known holds the
     * ids of the boats with that number that the person knew of: two owners can have one each.
     */
    private function refuseIfAddedMeanwhile(string $sail, mixed $known): void
    {
        foreach ($this->all('boats') as $id => $boat) {
            $isSame = self::plainSail($boat->sail ?? null) === self::plainSail($sail);
            if ($isSame && !in_array((string) $id, is_array($known) ? $known : [], true)) {
                throw new Refused(
                    'dealt',
                    409,
                    "Somebody else has just added a boat with the sail number $sail, so nothing was saved. Check the boats, then save again.",
                );
            }
        }
    }

    /** The tables of one set of results, with only the parts that are kept. */
    private static function resultTables(stdClass $sent): array
    {
        $tables = [];
        foreach (self::objects($sent->tables ?? null) as $table) {
            if (!is_array($table->cols ?? null) || !is_array($table->rows ?? null)) {
                throw new Refused('invalid_argument');
            }
            $tables[] = [
                'title' => self::word($table->title ?? null),
                'caption' => self::word($table->caption ?? null),
                'cols' => $table->cols,
                'rows' => $table->rows,
            ];
        }
        return $tables;
    }

    /** A list of objects as a page sends it. Nothing is an empty list, and anything else is refused. */
    private static function objects(mixed $list): array
    {
        $list ??= [];
        if (!is_array($list) || array_filter($list, fn($item) => !($item instanceof stdClass))) {
            throw new Refused('invalid_argument');
        }
        return $list;
    }

    /* ---------- publishing ---------- */
    /**
     * Does one thing to one or more sets of results. $input->do is 'publish', 'takedown' (off the public pages), 'remove'
     * (the draft) or 'standing' (provisional or final, in $input->provisional). $input->items holds { collection, id, at }
     * for each set, `at` being when it was brought in: a file brought in since then has not been seen by this person.
     */
    private function resultsDo(stdClass $input): array
    {
        $this->change(function (int $rev) use ($input): void {
            foreach (self::objects($input->items ?? null) as $item) {
                $collection = self::word($item->collection ?? null);
                $prefix = self::RESULT_SETS[$collection] ?? throw new Refused('invalid_argument');
                [, $id] = self::split("$collection/" . self::word($item->id ?? null));
                $draft = $this->doc($collection, $id);
                if (($input->do ?? null) !== 'takedown' && ($draft->at ?? null) !== ($item->at ?? null)) {
                    $this->refuseChangedResults('One of these results');
                }
                match ($input->do ?? null) {
                    'publish' => $this->publishResults($rev, $prefix . $id, $draft),
                    'takedown' => $this->store($rev, 'public', $prefix . $id, null),
                    'remove' => $this->removeDraft($rev, $collection, $id),
                    'standing' => $this->keep($rev, $collection, $id, [
                        ...(array) $draft,
                        'provisional' => ($input->provisional ?? false) === true,
                    ]),
                    default => throw new Refused('invalid_argument'),
                };
            }
        });
        return [];
    }

    /** Copies a draft to the public pages, without the file's name and when it came in (Admin.pubDoc on the page). */
    private function publishResults(int $rev, string $publicId, stdClass $draft): void
    {
        $shown = (array) $draft;
        unset($shown['source'], $shown['at']);
        $this->keep($rev, 'public', $publicId, $shown);
    }

    /** Deletes a draft. One that is public stays, because it could no longer be taken down on the page. */
    private function removeDraft(int $rev, string $collection, string $id): void
    {
        if ($this->doc('public', self::RESULT_SETS[$collection] . $id)) {
            throw new Refused('dealt', 409, 'These results are on the public pages. Take them down first.');
        }
        $this->store($rev, $collection, $id, null);
    }

    /** Refuses when somebody else has changed what the page is about to use. $what starts the sentence. */
    private function refuseChangedResults(string $what): never
    {
        throw new Refused(
            'dealt',
            409,
            "$what has been changed or deleted by somebody else since you opened this page, so nothing was saved. The page is up to date again: check it, then try again.",
        );
    }
}
