<?php
/**
 * The fields of an owner's own record. Their browser sends the whole record, and App::stamp() puts together what is
 * saved from the fields named here. Anything else, or of another kind, is left out without a message: the pages never
 * send it.
 *
 * The race office's pages copy these fields into the race office's own records, and list them again for that: SENT_BOAT
 * and SENT_OWNER in app/admin.js. A new field on the boat form or under "Your details" has to be added in both places.
 *
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use stdClass;

trait Sent
{
    /** The text fields of a boat. The two dates, the class, the photo and the ratings are checked in cleanBoat(). */
    private const BOAT_TEXT = [
        'name',
        'sail',
        'design',
        'club',
        'colour',
        'age',
        'sssn',
        'callsign',
        'mmsi',
        'tracker',
        'trackerNo',
        'epirb',
    ];
    /** The text fields of a person's details. The address, age and date of birth are checked in cleanOwner(). */
    private const OWNER_TEXT = [
        'name',
        'email',
        'mobile',
        'country',
        'club',
        'shoreName',
        'shoreRel',
        'shorePhone',
        'shoreEmail',
        'plb',
        'aisMob',
    ];
    private const TEXT_MAX = 190; // characters in one line of text
    private const ADDRESS_MAX = 1000;
    /** How many boats one person can have. */
    private const BOATS_MAX = 50;
    /** The classes a boat can race in. 'IRC 2-Handed' can no longer be chosen, but older boats still have it. */
    private const CLASSES = ['IRC', 'IRC 2-Handed', 'IRC Non-Spinnaker', 'YTC'];

    /** One line of text, not too long. A number becomes text, and anything else ''. */
    private static function line(mixed $value): string
    {
        $text = is_int($value) || is_float($value) ? (string) $value : self::word($value);
        return mb_substr(trim((string) preg_replace('/\s+/u', ' ', $text)), 0, self::TEXT_MAX);
    }

    /** A day as 2027-04-10 if it is one that exists, otherwise ''. */
    private static function dayOrNone(mixed $value): string
    {
        $isDay =
            is_string($value) &&
            preg_match('/^([12]\d{3})-(\d\d)-(\d\d)$/', $value, $part) &&
            checkdate((int) $part[2], (int) $part[3], (int) $part[1]);
        return $isDay ? $value : '';
    }

    /** A rating as a number, or null if it cannot be one. */
    private static function ratingOrNone(mixed $value): int|float|null
    {
        return (is_int($value) || is_float($value)) && $value >= 0.3 && $value <= 3 ? $value : null;
    }

    /** Those of the named fields that were sent, each as one line of text. */
    private static function lines(stdClass $sent, array $fields): stdClass
    {
        $out = new stdClass();
        foreach ($fields as $field) {
            if (isset($sent->$field)) {
                $out->$field = self::line($sent->$field);
            }
        }
        return $out;
    }

    /** A boat as the owner sent it, with only the fields of the boat form. `at` is not one of them. */
    private static function cleanBoat(stdClass $sent): stdClass
    {
        $boat = self::lines($sent, self::BOAT_TEXT);
        // the pages sort and compare boats by these two
        $boat->name ??= '';
        $boat->sail ??= '';
        $boat->cls = in_array($sent->cls ?? null, self::CLASSES, true) ? $sent->cls : '';
        $boat->tcc = self::ratingOrNone($sent->tcc ?? null);
        $boat->tcc2 = self::ratingOrNone($sent->tcc2 ?? null);
        $boat->certDate = self::dayOrNone($sent->certDate ?? null);
        $boat->certDate2 = self::dayOrNone($sent->certDate2 ?? null);
        $boat->photo = preg_match('/^[0-9a-f]{32}$/', self::word($sent->photo ?? null)) ? $sent->photo : '';
        return $boat;
    }

    /** Somebody's own details as they sent them, with only the fields of "Your details". */
    private static function cleanOwner(stdClass $sent): stdClass
    {
        $owner = self::lines($sent, self::OWNER_TEXT);
        $owner->address = mb_substr(self::word($sent->address ?? null), 0, self::ADDRESS_MAX);
        $owner->age = in_array($sent->age ?? null, ['over', 'under'], true) ? $sent->age : '';
        $owner->dob = self::dayOrNone($sent->dob ?? null);
        return $owner;
    }

    /**
     * An entry as the owner sent it: which race and boat, and the owner's name. App::stamp() adds the certificate
     * choices, the declaration, who made the entry and when, which have rules of their own.
     */
    private static function cleanEntry(stdClass $sent): stdClass
    {
        return (object) [
            'raceId' => $sent->raceId,
            'bid' => $sent->bid,
            'skipper' => self::line($sent->skipper ?? null),
            'withdrawn' => ($sent->withdrawn ?? false) === true,
        ];
    }

    /** Whether an owner may add a boat under this id: one like those the pages make, while there is room. */
    private static function mayAddBoat(string $bid, stdClass $boats): bool
    {
        return preg_match('/^[A-Za-z0-9-]{1,40}$/', $bid) === 1 && count((array) $boats) < self::BOATS_MAX;
    }

    /**
     * Refuses an owner's new entry in a race that cannot be entered: not shown to competitors, cancelled, or in a
     * season that is not taking entries. One sent after the entry deadline is not refused, because the race office may
     * still take it. $was is the record on file and $new what will be saved.
     */
    private function refuseHiddenRaces(stdClass $was, stdClass $new): void
    {
        foreach ($new->entries as $eid => $entry) {
            $before = $was->entries->$eid ?? null;
            if ($entry->withdrawn || ($before && !($before->withdrawn ?? false))) {
                continue;
            }
            $race = $this->doc('races', $entry->raceId);
            if (
                !($race->published ?? false) ||
                ($race->status ?? '') === 'cancelled' ||
                ($this->doc('seasons', (string) $race->seasonId)->status ?? '') !== 'open'
            ) {
                throw new Refused('closed', 400, 'One of those races is not open for entry. Close this and try again.');
            }
        }
    }
}
