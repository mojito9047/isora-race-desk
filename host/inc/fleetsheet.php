<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use DOMDocument;
use DOMElement;
use DOMXPath;
use RuntimeException;
use stdClass;
use ZipArchive;

/**
 * The YB Tracking fleet information sheet for one race: an Excel file with a row for each boat, which YB needs to
 * set up its trackers. Laid out as the ISORA Race Office extension (com_isorairc, an earlier Joomla extension, not in this repository)
 * made it.
 *
 * The workbook is YB's own sheet with the boat rows emptied (yb-fleetsheet-template.xlsx). An .xlsx file is a zip
 * of XML files, so only the one with the boat rows is rewritten, and the rest of YB's sheet stays exactly as it
 * was. Tracker ID is filled in for boats that use their own tracker; otherwise Serial and Tracker ID stay empty for
 * whoever hands out the trackers.
 */
trait Fleet
{
    /** YB's own word for the size and kind of boat. The same for every boat, as in the sheets ISORA sent before. */
    private const FLEET_TYPE = 'MEDIUM MONOHULL';
    /** The headings of the IRC classes, as ircClass() in ratings.php names them. */
    private const FLEET_CLASSES = ['IRC Class 0', 'IRC Class 1', 'IRC Class 2'];
    /** Country as people type it, in lower case, and the flag code YB uses. Any other country is left empty. */
    private const FLEET_FLAGS = [
        'ireland' => 'IE',
        'republic of ireland' => 'IE',
        'eire' => 'IE',
        'irl' => 'IE',
        'ie' => 'IE',
        'northern ireland' => 'GB',
        'england' => 'GB',
        'uk' => 'GB',
        'united kingdom' => 'GB',
        'great britain' => 'GB',
        'gb' => 'GB',
        'gbr' => 'GB',
        'wales' => 'XW',
        'cymru' => 'XW',
    ];
    /** The parts of YB's workbook this file relies on. */
    private const FLEET_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    private const FLEET_SHEET = 'xl/worksheets/sheet1.xml';
    private const FLEET_HEADER = 5; // the row of column headings
    private const FLEET_FIRST = 7; // the first boat's row
    private const FLEET_GROUP = 18; // the first leaderboard group column, R

    /**
     * The file for one race: its name, and its bytes. It has every boat entered, by name and then sail number,
     * except those declined or marked as not starting.
     */
    public function fleetSheet(string $raceId): array
    {
        $race = $this->doc('races', $raceId) ?? throw new Refused('race', 404, 'That race is not on file.');
        try {
            $this->ratingsDue() && $this->ratingsRun();
        } catch (\Throwable $error) {
            error_log('ISORA Race Desk: ratings could not be looked up: ' . $error->getMessage());
        }
        $season = $this->doc('seasons', (string) ($race->seasonId ?? ''));
        $boats = $this->all('boats');
        $people = $this->all('skippers');
        $portals = $this->all('portal');
        $now = $this->now();
        $rows = [];
        $days = $this->all('raceday');
        foreach ($this->all('entries') as $eid => $entry) {
            $boat = $boats[$entry->boatId] ?? null;
            $portal = isset($entry->portal->uid) ? $portals[$entry->portal->uid] ?? null : null;
            $sent = self::sentEntry($entry, $portals);
            if (
                $entry->raceId !== $raceId ||
                !$boat ||
                !in_array($entry->status, ['accepted', 'pending'], true) ||
                ($sent->withdrawn ?? false)
            ) {
                continue;
            }
            $day = $days[self::raceDayKey($entry, (string) $eid)] ?? null;
            if (($day->start->v ?? '') === 'no') {
                // said they are not starting: no tracker to set up; back on the sheet if they change their mind
                continue;
            }
            $skipper = $people[$entry->skipperId ?? ''] ?? null;
            $irc = ($entry->cls ?? '') !== 'YTC';
            $tcc = $irc ? $this->raceRating($entry, $boat, $race, $sent, $now)->tcc : null;
            // the leaderboards the boat is in: these become an X in the columns at the end of its row
            $groups = ['Line Honours'];
            if ($irc) {
                $groups[] = 'IRC Overall';
                $band = $this->ircClass($season, (string) $entry->cls, $tcc === null ? null : (float) $tcc);
                if ($band) {
                    $groups[] = $band;
                }
                if (
                    preg_match('/2[\s-]*hand|two[\s-]*hand|double[\s-]*hand/i', (string) $entry->cls) ||
                    $this->isDoubleHanded($entry)
                ) {
                    $groups[] = 'IRC 2-Handed';
                }
            }
            $name = self::word($skipper->name ?? null);
            // YB's skipper column takes the Person In Charge for this race, when the owner named someone else on the crew list
            $pic = $name;
            if (isset($entry->portal->uid)) {
                $who = $this->picOf($entry->portal->uid, (string) ($entry->portal->eid ?? ''));
                $pic =
                    $who !== $entry->portal->uid ? (self::word($portals[$who]->profile->name ?? null) ?: $name) : $name;
            }
            $country = self::word($skipper->country ?? null) ?: self::word($portal->profile->country ?? null);
            $rows[] = [
                'tracker' => ($boat->tracker ?? '') === 'Own YB tracker' ? self::word($boat->trackerNo ?? null) : '',
                'name' => self::word($boat->name ?? null),
                'handicap' => $tcc === null ? null : (float) $tcc,
                'owner' => $name,
                'skipper' => $pic,
                'type' => self::FLEET_TYPE,
                'model' => self::word($boat->design ?? null),
                'flag' => self::FLEET_FLAGS[mb_strtolower($country)] ?? '',
                'sail' => self::word($boat->sail ?? null),
                'groups' => $groups,
                'image' => $this->photoUrl(self::word($boat->photo ?? null)),
            ];
        }
        usort(
            $rows,
            fn($a, $b) => [mb_strtolower($a['name']), mb_strtolower($a['sail'])] <=> [
                mb_strtolower($b['name']),
                mb_strtolower($b['sail']),
            ],
        );
        $name =
            trim(
                (string) preg_replace('/[^A-Za-z0-9]+/', '_', trim(($race->code ?? '') . ' ' . ($race->name ?? ''))),
                '_',
            ) ?:
            'race';
        return [
            substr((string) ($race->date ?? ''), 0, 4) . "_ISORA_{$name}_Fleetsheet.xlsx",
            $this->fleetBuild($rows),
        ];
    }

    /** Copies YB's workbook and replaces its Fleet Info sheet with this race's rows. */
    private function fleetBuild(array $rows): string
    {
        if (!class_exists(ZipArchive::class) || !class_exists(DOMDocument::class)) {
            throw new Refused(
                'zip',
                500,
                'The web server needs the PHP zip and xml extensions to make the fleet sheet.',
            );
        }
        if (!is_file(__DIR__ . '/yb-fleetsheet-template.xlsx')) {
            throw new Refused(
                'template',
                500,
                'YB Tracking\'s fleet sheet workbook is not installed. See THIRD-PARTY.md.',
            );
        }
        $file = tempnam(sys_get_temp_dir(), 'ybfleet');
        if (!$file || !copy(__DIR__ . '/yb-fleetsheet-template.xlsx', $file)) {
            throw new RuntimeException('Could not prepare the fleet sheet template.');
        }
        try {
            $zip = new ZipArchive();
            if ($zip->open($file) !== true) {
                throw new RuntimeException('Could not open the fleet sheet template.');
            }
            $zip->addFromString(
                self::FLEET_SHEET,
                $this->fleetFill((string) $zip->getFromName(self::FLEET_SHEET), $rows),
            );
            $zip->close();
            return (string) file_get_contents($file);
        } finally {
            @unlink($file);
        }
    }

    /**
     * Writes the rows into the sheet's XML, keeping YB's own heading rows, column styles and rules. $rows are those
     * made in fleetSheet().
     */
    private function fleetFill(string $xml, array $rows): string
    {
        $dom = new DOMDocument();
        $dom->preserveWhiteSpace = true;
        if ($xml === '' || !$dom->loadXML($xml)) {
            throw new RuntimeException('The fleet sheet template is damaged.');
        }
        $xpath = new DOMXPath($dom);
        $xpath->registerNamespace('m', self::FLEET_NS);
        $sheet = $xpath->query('//m:sheetData')->item(0);
        $header = $sheet ? $xpath->query('m:row[@r="' . self::FLEET_HEADER . '"]', $sheet)->item(0) : null;
        $proto = $sheet ? $xpath->query('m:row[@r="' . self::FLEET_FIRST . '"]', $sheet)->item(0) : null;
        if (!$header || !$proto) {
            throw new RuntimeException('The fleet sheet template does not have the expected rows.');
        }
        // The leaderboard columns, from column R on.
        $groups = ['Line Honours', 'IRC Overall', ...self::FLEET_CLASSES, 'IRC 2-Handed'];
        $last = self::FLEET_GROUP + count($groups) - 1;
        // The style of each cell of a row of the template, by column number, so that new cells can look the same.
        $styles = function (DOMElement $row) use ($xpath): array {
            $out = [];
            foreach ($xpath->query('m:c', $row) as $cell) {
                if ($cell->hasAttribute('s')) {
                    $out[self::fleetColumn($cell->getAttribute('r'))] = $cell->getAttribute('s');
                }
            }
            return $out;
        };
        $head = $styles($header);
        $body = $styles($proto);
        $templateLast = max(array_keys($body));
        // The headings of the leaderboard columns: ours in place of the template's.
        foreach (iterator_to_array($xpath->query('m:c', $header)) as $cell) {
            if (self::fleetColumn($cell->getAttribute('r')) > self::FLEET_GROUP) {
                $header->removeChild($cell);
            }
        }
        foreach ($groups as $i => $label) {
            if ($i > 0) {
                // the template's own "Line Honours" heading stays
                $col = self::FLEET_GROUP + $i;
                $header->appendChild(
                    $this->fleetCell(
                        $dom,
                        $col,
                        self::FLEET_HEADER,
                        $label,
                        $col === $last
                            ? $head[$templateLast] ?? ($head[self::FLEET_GROUP + 1] ?? null)
                            : $head[self::FLEET_GROUP + 1] ?? null,
                    ),
                );
            }
        }
        // boat rows replace the template's single blank row
        $after = $proto->nextSibling;
        $sheet->removeChild($proto);
        $count = max(1, count($rows));
        for ($i = 0; $i < $count; $i++) {
            $number = self::FLEET_FIRST + $i;
            $data = $rows[$i] ?? null;
            $row = $dom->createElementNS(self::FLEET_NS, 'row');
            $row->setAttribute('r', (string) $number);
            // the row's height and the like, as in the template
            foreach (['spans', 'ht', 'customHeight'] as $attribute) {
                if ($proto->hasAttribute($attribute)) {
                    $row->setAttribute($attribute, $proto->getAttribute($attribute));
                }
            }
            if ($i === 0 && $proto->hasAttribute('thickTop')) {
                $row->setAttribute('thickTop', $proto->getAttribute('thickTop'));
            }
            // What goes in which column, with YB's own headings. A, Serial, is for whoever hands out the trackers. A sheet with no boats gets one empty row
            $values = $data
                ? [
                    2 => $data['tracker'], // B, Tracker ID
                    3 => $data['name'], // C, Yacht Name
                    4 => $data['handicap'], // D, Handicap (TCF 1). E and F, for more ratings, stay empty
                    7 => $data['owner'], // G, Owner
                    8 => $data['skipper'], // H, Skipper
                    9 => $data['type'], // I, Type
                    10 => $data['model'], // J, Model
                    11 => $data['flag'], // K, Country/Flag
                    12 => $data['sail'], // L, Sail Number
                    13 => $data['image'], // M, Image
                ]
                : [];
            foreach ($groups as $offset => $label) {
                $values[self::FLEET_GROUP + $offset] = $data && in_array($label, $data['groups'], true) ? 'X' : null;
            }
            for ($col = 1; $col <= $last; $col++) {
                $style =
                    $col >= self::FLEET_GROUP
                        ? ($col === $last
                            ? $body[$templateLast] ?? null
                            : $body[self::FLEET_GROUP] ?? null)
                        : $body[$col] ?? null;
                $row->appendChild($this->fleetCell($dom, $col, $number, $values[$col] ?? null, $style));
            }
            $sheet->insertBefore($row, $after);
        }
        // The sheet also says how far it goes.
        $dimension = $xpath->query('//m:dimension')->item(0);
        if ($dimension instanceof DOMElement) {
            $dimension->setAttribute(
                'ref',
                'A1:' .
                    self::fleetLetters(max($last, 25) /* column Y, as far as YB's own sheet goes */) .
                    (self::FLEET_FIRST + $count - 1),
            );
        }
        return (string) $dom->saveXML();
    }

    /** One cell, holding a number or text or nothing, with a style of the template. */
    private function fleetCell(DOMDocument $dom, int $col, int $row, mixed $value, ?string $style): DOMElement
    {
        $cell = $dom->createElementNS(self::FLEET_NS, 'c');
        $cell->setAttribute('r', self::fleetLetters($col) . $row);
        if ($style !== null && $style !== '') {
            $cell->setAttribute('s', $style);
        }
        if ($value === null || $value === '') {
            return $cell;
        }
        if (is_float($value) || is_int($value)) {
            $cell->appendChild($dom->createElementNS(self::FLEET_NS, 'v', (string) $value));
            return $cell;
        }
        // characters that XML does not allow are left out
        $text = (string) preg_replace(
            '/[^\x{9}\x{A}\x{D}\x{20}-\x{D7FF}\x{E000}-\x{FFFD}\x{10000}-\x{10FFFF}]/u',
            '',
            (string) $value,
        );
        $cell->setAttribute('t', 'inlineStr');
        $inline = $dom->createElementNS(self::FLEET_NS, 'is');
        $textNode = $dom->createElementNS(self::FLEET_NS, 't');
        $textNode->appendChild($dom->createTextNode($text));
        $textNode->setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
        $inline->appendChild($textNode);
        $cell->appendChild($inline);
        return $cell;
    }

    /** The column number of a cell such as "R5". */
    private static function fleetColumn(string $ref): int
    {
        $number = 0;
        foreach (str_split((string) preg_replace('/[^A-Z]/', '', strtoupper($ref))) as $letter) {
            $number = $number * 26 + ord($letter) - 64;
        }
        return $number;
    }

    /** Column letters for a column number, 1 being A. */
    private static function fleetLetters(int $number): string
    {
        $out = '';
        while ($number > 0) {
            $number--;
            $out = chr(65 + ($number % 26)) . $out;
            $number = intdiv($number, 26);
        }
        return $out;
    }
}
