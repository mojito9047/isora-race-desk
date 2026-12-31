<?php
/**
 * The email an owner gets after races were entered: what was entered, how each entry stands, the deadlines and the fee.
 *
 * One email for everything sent in one go, for each boat. The owner gets it also when the crew manager entered the boat.
 * The race office can have copies sent to volunteers: their addresses are in settings/entrymail (host/entrymail.js). The
 * email holds no phone number, address or shore contact.
 * It is only a confirmation: if it cannot be sent, the entry stands all the same, and My entries shows everything in it.
 *
 * While the entries are saved, noteEntered() writes down which are new. Once they are safely on file, mailEntered() sends
 * the emails. By then the server may have accepted the entries (accept.php), so the email can say so.
 *
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use DateTimeImmutable;
use DateTimeZone;
use stdClass;

trait EntryMail
{
    /** When crew lists are due unless the season says otherwise (4 is Thursday). The same as Rules.CREW_DUE. */
    private const CREW_DUE = ['day' => 4, 'time' => '12:00'];
    /** How many addresses can get a copy. The same as MOST in host/entrymail.js. */
    private const COPIES_MAX = 10;
    /** How a boat pays, in words. The same as CAT in app/admin.js. */
    private const PAYS = ['single' => 'per race', 'block' => 'block entry', 'sponsor' => 'sponsor entry'];

    /** The number of characters of a name that go into an email. */
    private const NAME_MAX = 60;

    /** The entries made in this request: owner's account => ids of the entries. */
    private array $entered = [];

    /** Remembers which entries in an owner's record are new, or back after a withdrawal. $was is the record on file. */
    private function noteEntered(string $owner, ?stdClass $was, stdClass $new): void
    {
        $isIn = fn($entry) => $entry instanceof stdClass && !($entry->withdrawn ?? false);
        foreach ((array) ($new->entries ?? []) as $eid => $entry) {
            if ($isIn($entry) && !$isIn($was->entries->$eid ?? null)) {
                $this->entered[$owner][] = (string) $eid;
            }
        }
    }

    /** Sends the emails for the entries made in this request. A fault goes to the error log: the entries are saved. */
    private function mailEntered(): void
    {
        $entered = $this->entered;
        $this->entered = [];
        foreach ($entered as $owner => $eids) {
            try {
                $this->mailOwner((string) $owner, $eids);
            } catch (\Throwable $error) {
                error_log('ISORA Race Desk: an entry could not be confirmed by email: ' . $error->getMessage());
            }
        }
    }

    /** One email for each boat and season among an owner's new entries, and the copies of it. */
    private function mailOwner(string $owner, array $eids): void
    {
        if (!filter_var($this->config['mail_from'] ?? '', FILTER_VALIDATE_EMAIL)) {
            return;
        }
        $portal = $this->doc('portal', $owner);
        $groups = [];
        foreach ($eids as $eid) {
            $entry = $portal->entries->$eid;
            $race = $this->doc('races', $entry->raceId);
            if ($race && isset($portal->boats->{$entry->bid})) {
                $groups["{$race->seasonId}_{$entry->bid}"][] = ['eid' => $eid, 'entry' => $entry, 'race' => $race];
            }
        }
        $fees = $this->feesOf($owner);
        foreach ($groups as $key => $rows) {
            usort(
                $rows,
                fn($one, $other) => $this->startOrDayEnd($one['race']) <=> $this->startOrDayEnd($other['race']),
            );
            $this->limit("entry mail $owner", 20, 3600);
            $boat = clone $portal->boats->{$rows[0]['entry']->bid};
            foreach (['name', 'sail', 'design'] as $field) {
                $boat->$field = self::nameInEmail(self::word($boat->$field ?? null));
            }
            $count = count($rows) === 1 ? self::raceName($rows[0]['race']) : count($rows) . ' races';
            $this->sendEntry(
                $owner,
                self::oneLine("ISORA entry: {$boat->name}, $count"),
                $this->entryText($owner, $boat, $rows, $fees[$key] ?? null),
            );
        }
    }

    /** Sends the email to the owner, and a separate copy to each address in the setting, so that nobody sees another's. */
    private function sendEntry(string $owner, string $subject, string $text): void
    {
        $to = $this->userById($owner)['email'] ?? '';
        if ($to !== '') {
            $this->mail($to, $subject, $text);
        }
        $copies = $this->doc('settings', 'entrymail')->to ?? [];
        foreach (array_slice(is_array($copies) ? $copies : [], 0, self::COPIES_MAX) as $address) {
            if (is_string($address) && filter_var($address, FILTER_VALIDATE_EMAIL)) {
                $this->mail(
                    $address,
                    "Copy: $subject",
                    "This is a copy for the ISORA race office. The owner's email says:\n\n----------\n\n$text",
                );
            }
        }
    }

    /** The email's text. $rows are the new entries of one boat in one season, in date order; $fee is from feesOf(). */
    private function entryText(string $owner, stdClass $boat, array $rows, ?array $fee): string
    {
        $season = $this->doc('seasons', $rows[0]['race']->seasonId);
        $about = implode(', ', array_filter([$boat->sail ?? '', $boat->design ?? '', $boat->cls ?? '']));
        $by = self::nameInEmail(self::word($rows[0]['entry']->by ?? null));
        $parts = [
            "Hello {$this->emailName($owner)},",
            self::oneLine("This is what we have for {$boat->name} ($about) in {$season->name}.") .
            ($by === '' ? '' : ' ' . self::oneLine("$by entered the boat for you, as its crew manager.")),
            ...array_map(fn($row) => $this->raceText($owner, $season, $row), $rows),
            $this->feeText($season, $fee),
            "See your entries, pay, name your crew and sign the start declaration here:\n{$this->page('details=1')}",
            "All times are Irish and UK time. If something is wrong, contact the race office.\n\n" .
            'Irish Sea Offshore Racing Association',
        ];
        return implode("\n\n", $parts) . "\n";
    }

    /** One race: when and where, how the entry stands, and what has to be done by when. */
    private function raceText(string $owner, stdClass $season, array $row): string
    {
        ['eid' => $eid, 'entry' => $entry, 'race' => $race] = $row;
        $from = self::word($race->from ?? null);
        $to = self::word($race->to ?? null);
        $start =
            self::day($race->date) . (empty($race->time) ? ', time to be set' : ", first warning signal $race->time");
        $lines = [
            'Start' => $start,
            'Course' => $from !== '' && $to !== '' && $from !== $to ? "$from to $to" : ($from ?: $to),
            'Owner on the entry' => self::word($entry->skipper ?? null),
            'Entry' => $this->entryState($owner, $eid, ($season->auto ?? '') === 'paid'),
            'Certificate' =>
                self::latest($entry->certs ?? [], $this->now())->v ??
                'primary, unless you choose the secondary one on My entries',
            'Rating certificate issued, and certificate chosen, by' => self::moment($race->ratingBy ?? ''),
            'Crew list due' => self::moment(self::crewBy($season, $race)),
            'Start declaration due' => self::moment($race->declBy ?? '') ?: 'before the start',
        ];
        $text = self::oneLine(mb_strtoupper(self::raceName($race)));
        foreach (array_filter($lines) as $label => $value) {
            $text .= "\n" . self::oneLine("$label: $value");
        }
        return $text;
    }

    /**
     * How an entry stands, in words. The race office has no record yet of one that is still waiting. $oncePaid is
     * whether the season accepts entries by itself when the fee is paid.
     */
    private function entryState(string $owner, string $eid, bool $oncePaid): string
    {
        foreach ($this->all('entries') as $entry) {
            if (($entry->portal->uid ?? '') === $owner && ($entry->portal->eid ?? '') === $eid) {
                return $entry->status === 'accepted' ? 'accepted' : 'with the race office';
            }
        }
        return ($oncePaid ? 'waiting for the entry fee' : 'waiting for the race office to accept it') .
            '. My entries shows when it is accepted';
    }

    /** What the boat's entries cost for the whole season, what is paid, and how to pay. */
    private function feeText(stdClass $season, ?array $fee): string
    {
        if (!$fee) {
            return 'There is no entry fee to pay.';
        }
        $money = fn(float $amount) => self::money($amount, $fee['currency']);
        $left = max(0, round($fee['due'] - $fee['paid'], 2));
        $lines = [
            'ENTRY FEES FOR THE SEASON SO FAR',
            'Entry type: ' . self::PAYS[$fee['cat']],
            'Fee for all races entered: ' .
            $money($fee['due']) .
            ($fee['capped'] ? ', the most a boat pays in a season' : ''),
            'Paid: ' . $money($fee['paid']),
            'To pay: ' . $money($left),
        ];
        $how = self::word($season->payNote ?? null);
        if ($left > 0 && $how !== '') {
            $lines[] = "How to pay: $how";
        }
        $lines[] = 'The fee is not refunded if the boat does not start or a race is cancelled.';
        return implode("\n", $lines);
    }

    /**
     * When a race's crew list is due, as a clock time, or '' when the season collects none. The same rule as Rules.crewBy
     * in app/lib.js.
     */
    private static function crewBy(stdClass $season, stdClass $race): string
    {
        $rule = $season->crew ?? (object) self::CREW_DUE;
        if ($rule->off ?? false) {
            return '';
        }
        if (!empty($race->crewBy)) {
            return $race->crewBy;
        }
        if (isset($rule->hours)) {
            // worked out on the clock face, so a change of the clocks in between makes no difference
            $start = new DateTimeImmutable("{$race->date} " . ($race->time ?? '' ?: '09:00'), new DateTimeZone('UTC'));
            return $start->modify('-' . (int) round($rule->hours * 60) . ' minutes')->format('Y-m-d\TH:i');
        }
        // back from the race's weekday to the wanted one, and a whole week if they are the same
        $date = new DateTimeImmutable($race->date, new DateTimeZone('UTC'));
        $back = ((int) $date->format('w') - $rule->day + 7) % 7 ?: 7;
        return $date->modify("-$back days")->format('Y-m-d') . "T$rule->time";
    }

    /** A saved date as "Sat 10 Apr 2027". */
    private static function day(string $date): string
    {
        return (new DateTimeImmutable($date, new DateTimeZone('UTC')))->format('D j M Y');
    }

    /** A saved clock time as "Sat 10 Apr 2027, 09:00", or '' for none. */
    private static function moment(string $local): string
    {
        return $local === '' ? '' : self::day(substr($local, 0, 10)) . ', ' . substr($local, 11, 5);
    }

    /** A race's code and name, as raceName in app/core.js. */
    private static function raceName(stdClass $race): string
    {
        return "$race->code $race->name";
    }

    /** An amount such as €150 or £99.50. */
    private static function money(float $amount, string $currency): string
    {
        $sign = ['EUR' => '€', 'GBP' => '£'][$currency] ?? "$currency ";
        return $sign . number_format($amount, floor($amount) === $amount ? 0 : 2);
    }

    /** Text that people typed, without line breaks, so that nobody can add lines of their own to the email. */
    private static function oneLine(string $text): string
    {
        return trim((string) preg_replace('/\s+/u', ' ', $text));
    }

    /**
     * A name of a person or a boat as it stands in an email: one short line, without anything a mail program turns into
     * a link. That is "https://", "@", a dot straight before two letters or more, as in a website's address, and the
     * dots in an address of four numbers.
     */
    private static function nameInEmail(string $name): string
    {
        $visible = (string) preg_replace('/\p{Cf}/u', '', $name);
        $plain = (string) preg_replace('~[a-z][a-z0-9+.-]*://~i', ' ', $visible);
        // the dot, and three characters of other scripts that mail programs take for one
        $plain = (string) preg_replace('/@|(?<=\S)[.\x{3002}\x{FF0E}\x{FF61}](?=\p{L}{2})/u', ' ', $plain);
        $plain = (string) preg_replace('/(\d)\.(\d+)\.(\d+)\.(?=\d)/', '$1 $2 $3 ', $plain);
        return mb_substr(self::oneLine($plain), 0, self::NAME_MAX);
    }

    /** What to call a person in an email. */
    private function emailName(string $uid): string
    {
        return self::nameInEmail($this->personName($uid));
    }
}
