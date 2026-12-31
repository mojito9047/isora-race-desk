<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use stdClass;

/**
 * Two people in the race office who have the same season, race, boat, owner or entry open. A page saves a whole record,
 * and sends with it the record as it was when the person opened it (`was`). Comparing the two with what is on file now
 * tells who changed what, field by field:
 *
 * - only this person changed a field: their value is saved;
 * - only somebody else did, or the server itself, such as a rating it looked up: that value stays;
 * - both did, and not to the same: nothing is saved, and the person is told what the other one changed.
 *
 * A new record comes with `was` as null, and is refused when somebody else has just added it. writeOne() in app.php asks
 * mergedWithOthers() before anything else is checked. A script that sends no `was` at all replaces the whole record.
 */
trait Merge
{
    /** What each kind of record that is compared is called in a message. */
    private const MERGED = [
        'seasons' => 'season',
        'races' => 'race',
        'boats' => 'boat',
        'skippers' => 'owner',
        'entries' => 'entry',
    ];

    /** What the fields are called in a message. The names in the records are in docs/RECORDS.md. */
    private const FIELD_NAMES = [
        'name' => 'name',
        'status' => 'status',
        // seasons
        'year' => 'year',
        'currency' => 'currency',
        'fees' => 'fees',
        'hours' => 'default deadlines',
        'crew' => 'crew list rule',
        'bands' => 'IRC classes',
        'norUrl' => 'Notice of Race link',
        'hideWaiting' => 'boats not yet accepted on the entry lists',
        'declaration' => 'start declaration',
        'declVer' => 'start declaration',
        'wordings' => 'start declaration',
        'auto' => 'accepting entries',
        'payNote' => 'how to pay',
        // races
        'code' => 'race code',
        'series' => 'series',
        'date' => 'date',
        'time' => 'first warning',
        'from' => 'from',
        'to' => 'to',
        'miles' => 'distance',
        'weight' => 'points weighting',
        'fee' => 'fee',
        'entryBy' => 'entry deadline',
        'ratingBy' => 'rating deadline',
        'declBy' => 'start declaration deadline',
        'crewBy' => 'crew list deadline',
        'declClosed' => 'start declarations closed',
        'published' => 'shown to competitors',
        'notes' => 'notes',
        'siUrl' => 'Sailing Instructions',
        'siFile' => 'Sailing Instructions',
        'siName' => 'Sailing Instructions',
        'raUrl' => 'risk assessment',
        'raFile' => 'risk assessment',
        'raName' => 'risk assessment',
        'trackUrl' => 'race tracker link',
        // boats and entries
        'sail' => 'sail number',
        'design' => 'manufacturer and model',
        'cls' => 'class',
        'club' => 'club',
        'colour' => 'hull colour',
        'age' => 'age',
        'skipperId' => 'owner',
        'ratings' => 'ratings',
        'certDate' => 'primary certificate date',
        'certDate2' => 'secondary certificate date',
        'sssn' => 'SSS base number',
        'callsign' => 'call sign',
        'mmsi' => 'MMSI',
        'epirb' => 'EPIRB',
        'tracker' => 'tracker',
        'trackerNo' => 'tracker number',
        'certs' => 'certificate',
        'decl' => 'start declaration',
        'lock' => 'rating',
        'look' => 'rating',
        'note' => 'note to the competitor',
        // owners
        'email' => 'email',
        'mobile' => 'mobile',
        'address' => 'postal address',
        'shoreName' => 'shore contact',
        'shoreRel' => 'shore contact',
        'shorePhone' => 'shore contact',
        'shoreEmail' => 'shore contact',
    ];

    /** Fields whose value says nothing to a reader, so a message only names the field. */
    private const UNREADABLE = ['siFile', 'siName', 'raFile', 'raName', 'declaration', 'declVer', 'auto', 'crew'];

    /** An entry's status in the words of the screens (Rules.entryStatus in app/lib.js), where the record has another. */
    private const STATUS_WORDS = ['rejected' => 'declined', 'pending' => 'awaiting review'];

    /**
     * The record to save for the race office. $doc is what the page sent, and $was the record the person started from, or
     * null when it is a new one. Refuses when somebody else has changed the same thing since.
     */
    private function mergedWithOthers(string $collection, string $id, stdClass $doc, ?stdClass $was): stdClass
    {
        if (!isset(self::MERGED[$collection])) {
            return $doc;
        }
        $now = $this->doc($collection, $id);
        if (!$was) {
            // The same save may arrive twice, when the answer to the first was lost on its way.
            return !$now || self::sameValue($doc, $now) ? $doc : $this->refuseAddedMeanwhile($collection);
        }
        if (!$now) {
            $this->refuseDeletedMeanwhile($collection, $was);
        }
        $merged = clone $doc;
        $clashes = [];
        foreach (array_keys((array) $doc + (array) $was + (array) $now) as $field) {
            [$mine, $before, $theirs] = [$doc->$field ?? null, $was->$field ?? null, $now->$field ?? null];
            if ($field === 'log') {
                $merged->log = self::withNewLines($mine, $before, $theirs);
            } elseif (self::sameValue($before, $theirs) || self::sameValue($mine, $theirs)) {
                continue; // nobody else changed it, or they changed it to the same
            } elseif (self::sameValue($mine, $before)) {
                $merged->$field = $theirs;
            } else {
                $clashes[] = $field;
            }
        }
        return $clashes ? $this->refuseChangedMeanwhile($collection, $now, $clashes) : $merged;
    }

    /**
     * An entry's history: the lines on file, and after them those the page added. As on the page (note() in app/admin.js),
     * the last thirty are kept.
     */
    private static function withNewLines(mixed $mine, mixed $before, mixed $theirs): array
    {
        $lines = is_array($theirs) ? $theirs : [];
        $known = array_map(self::comparable(...), [...$lines, ...is_array($before) ? $before : []]);
        foreach (is_array($mine) ? $mine : [] as $line) {
            if (!in_array(self::comparable($line), $known, true)) {
                $lines[] = $line;
            }
        }
        return array_slice($lines, -30);
    }

    /** Whether two values from records are the same. A form saves '' for a field that the record did not have. */
    private static function sameValue(mixed $one, mixed $other): bool
    {
        return self::comparable($one) === self::comparable($other);
    }

    /**
     * A value as text to compare: fields in the order of their names, without the empty ones, and 1 the same as 1.0,
     * because a browser does not tell those apart.
     */
    private static function comparable(mixed $value): string
    {
        return json_encode(self::tidied($value), JSON_PRESERVE_ZERO_FRACTION | JSON_THROW_ON_ERROR);
    }

    /** The value that comparable() turns into text. Everything empty is null; 0 is not empty. */
    private static function tidied(mixed $value): mixed
    {
        if ($value instanceof stdClass) {
            $fields = array_filter(array_map(self::tidied(...), (array) $value), fn($field) => $field !== null);
            ksort($fields, SORT_STRING);
            return $fields ? (object) $fields : null;
        }
        if (is_array($value)) {
            return $value ? array_map(self::tidied(...), $value) : null;
        }
        if (is_int($value)) {
            return (float) $value;
        }
        return $value === '' || $value === false ? null : $value;
    }

    /** Refuses a new record when there is one with its id by now, such as a race with the same code. */
    private function refuseAddedMeanwhile(string $collection): never
    {
        throw new Refused(
            'dealt',
            409,
            'Somebody else has just added the same ' .
                self::MERGED[$collection] .
                ', so nothing was saved. The page is up to date again: check what is there.',
        );
    }

    /** Refuses changes to a record that is no longer there. */
    private function refuseDeletedMeanwhile(string $collection, stdClass $was): never
    {
        $what = $this->calledInMessage($collection, $was);
        throw new Refused(
            'dealt',
            409,
            "Somebody else has deleted $what in the meantime, so nothing was saved. The page is up to date again.",
        );
    }

    /** Refuses changes to fields that somebody else has changed as well, and says what those are now. */
    private function refuseChangedMeanwhile(string $collection, stdClass $now, array $fields): never
    {
        $changes = array_map(fn($field) => $this->changeInMessage($field, $now->$field ?? null), $fields);
        throw new Refused(
            'dealt',
            409,
            'Somebody else has changed ' .
                $this->calledInMessage($collection, $now) .
                ' since you opened it, so nothing was saved. What they changed: ' .
                implode('; ', array_unique($changes)) .
                '. Close it and open it again to see their changes, then make yours.',
        );
    }

    /** A record as a message calls it: the race “Dun Laoghaire to Pwllheli”, or the entry of “Mojito”. */
    private function calledInMessage(string $collection, stdClass $record): string
    {
        $isEntry = $collection === 'entries';
        $named = $isEntry ? $this->doc('boats', self::word($record->boatId ?? null)) : $record;
        $name = $named->name ?? '';
        $what = 'the ' . self::MERGED[$collection];
        return is_string($name) && $name !== '' ? $what . ($isEntry ? ' of ' : ' ') . "“{$name}”" : $what;
    }

    /** One changed field in words, with its value now when that is short enough to read: sail number, now “IRL 1”. */
    private function changeInMessage(string $field, mixed $value): string
    {
        $label = self::FIELD_NAMES[$field] ?? 'other details';
        if ($field === 'skipperId') {
            $value = $this->doc('skippers', self::word($value))->name ?? '';
        }
        $isReadable = isset(self::FIELD_NAMES[$field]) && !in_array($field, self::UNREADABLE, true);
        if (!$isReadable || is_array($value) || is_object($value) || mb_strlen((string) $value) > 60) {
            return $label;
        }
        if (is_bool($value) || $value === null || $value === '') {
            return "$label, now " . ($value ? 'yes' : (is_bool($value) ? 'no' : 'empty'));
        }
        // a deadline is kept as 2027-05-01T08:00
        $text = preg_replace('/^(\d{4}-\d\d-\d\d)T(?=\d\d:\d\d$)/', '$1 ', (string) $value);
        return "$label, now “" . (self::STATUS_WORDS[$text] ?? $text) . '”';
    }
}
