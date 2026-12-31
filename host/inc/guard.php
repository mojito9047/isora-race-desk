<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use stdClass;

/**
 * What the race office's own saves may not do. The race office can write any of its records, and a page always sends a
 * whole record, as it was when the page or dialog was opened. Two people at work at once could therefore undo each
 * other's work without noticing. Where that would lose money, entries or a payment, the server steps in here:
 *
 * - a race that boats have entered, or that has results, cannot be deleted;
 * - payments recorded by hand can be added, but not changed or taken away;
 * - how a boat pays changes only when the page says so, and not with a payment;
 * - a season's currency stays once anybody has paid;
 * - a boat or entry that an owner sent is accepted once, also when two people press Accept at the same moment;
 * - a boat with money recorded for it cannot be deleted.
 *
 * writeOne() in app.php calls officeMaySave() for every record the race office saves or deletes.
 */
trait Guard
{
    /** Checks one save by the race office. Gives the record to store, or refuses. $doc is null when deleting. */
    private function officeMaySave(string $collection, string $id, ?stdClass $doc): ?stdClass
    {
        if ($collection === 'races' && !$doc) {
            $this->refuseIfRaceUsed($id);
        }
        if ($collection === 'seasons' && $doc) {
            $this->refuseNewCurrency($id, $doc);
        }
        if (($collection === 'boats' || $collection === 'entries') && $doc) {
            $this->refuseSecondCopy($collection, $id, $doc);
        }
        if ($collection === 'boats' && !$doc) {
            $this->refuseIfBoatPaid($id);
        }
        return $collection === 'accounts' ? $this->withAllPayments($id, $this->withEntryType($id, $doc)) : $doc;
    }

    /**
     * A race stays as long as something belongs to it. Entries that still wait under Submissions count as well: they
     * exist only in the owners' records, and their fees and crew lists would be lost from sight with the race.
     */
    private function refuseIfRaceUsed(string $raceId): void
    {
        $entered = array_filter($this->all('entries'), fn($entry) => $entry->raceId === $raceId);
        foreach ($this->all('portal') as $portal) {
            foreach ((array) ($portal->entries ?? []) as $sent) {
                if ($sent->raceId === $raceId && !($sent->withdrawn ?? false)) {
                    $entered[] = $sent;
                }
            }
        }
        if ($entered || $this->doc('results', $raceId)) {
            throw new Refused(
                'used',
                409,
                'Boats have entered this race, or it has results, so it cannot be deleted. Set its status to Cancelled instead.',
            );
        }
    }

    /**
     * Each page gives a boat it accepts for the first time a new id of its own. Two pages that accept the same one before
     * they have heard of each other would therefore make two boats and two entries out of it. The first one counts.
     * `portal` in a record says which of an owner's boats or entries it was made from. A record that has its link already
     * can still be saved, so that copies made before 0.20.2 can be put right.
     */
    private function refuseSecondCopy(string $collection, string $id, stdClass $doc): void
    {
        $link = self::portalLink($collection, $doc);
        if ($link === '' || $link === self::portalLink($collection, $this->doc($collection, $id))) {
            return;
        }
        foreach ($this->all($collection) as $otherId => $other) {
            if ((string) $otherId !== $id && self::portalLink($collection, $other) === $link) {
                throw new Refused(
                    'dealt',
                    409,
                    'Somebody else has just dealt with one of these, so nothing was saved. The page is up to date again: check what is left.',
                );
            }
        }
    }

    /** Which of an owner's boats or entries a race office record was made from, as text. Empty when from none. */
    private static function portalLink(string $collection, ?stdClass $doc): string
    {
        $part = $collection === 'boats' ? 'bid' : 'eid';
        $uid = self::word($doc->portal->uid ?? null);
        return $uid === '' ? '' : "$uid~" . self::word($doc->portal->$part ?? null);
    }

    /** Payments recorded by hand hang on the race office's boat, so they would go out of sight with it. */
    private function refuseIfBoatPaid(string $boatId): void
    {
        foreach ($this->all('accounts') as $id => $account) {
            $paid = array_sum(array_map(fn($payment) => (float) $payment->amt, $account->payments ?? []));
            if (str_ends_with((string) $id, "__$boatId") && abs($paid) > 0.001) {
                throw new Refused(
                    'used',
                    409,
                    'Payments are recorded for this boat. Take them off under Fees first, with a minus figure.',
                );
            }
        }
    }

    /** The amounts on file are only numbers in the season's currency, so another one would change what they mean. */
    private function refuseNewCurrency(string $seasonId, stdClass $season): void
    {
        $was = $this->doc('seasons', $seasonId);
        if ($was && ($was->currency ?? 'EUR') !== ($season->currency ?? 'EUR') && $this->seasonPaid($seasonId)) {
            throw new Refused(
                'currency',
                409,
                'Payments have been recorded for this season, so its currency cannot be changed.',
            );
        }
    }

    /** Whether anybody has paid for a season, by hand or through PayPal. */
    private function seasonPaid(string $seasonId): bool
    {
        foreach ($this->all('accounts') as $id => $account) {
            if (str_starts_with((string) $id, $seasonId . '__') && !empty($account->payments)) {
                return true;
            }
        }
        foreach ($this->all('payments') as $payment) {
            if ($payment->sid === $seasonId && $this->counts($payment)) {
                return true;
            }
        }
        return false;
    }

    /**
     * A boat's account with how the boat pays. A page sends that only when it was changed there, so that recording a payment
     * cannot undo a colleague's change. Otherwise what is on file stays.
     */
    private function withEntryType(string $accountId, ?stdClass $account): ?stdClass
    {
        if ($account && !isset($account->cat)) {
            $onFile = $this->doc('accounts', $accountId);
            $account->cat = $onFile->cat ?? 'single';
            if (isset($onFile->asked)) {
                $account->asked = $onFile->asked;
            }
        }
        return $account;
    }

    /**
     * A boat's account with every payment on file, and after them the new ones the page sent. A page that did not know
     * of a payment yet cannot remove it. A payment is on file already when its id is. Those recorded before 0.18.2 have
     * no id, and are recognised by being the same in everything.
     */
    private function withAllPayments(string $accountId, ?stdClass $account): ?stdClass
    {
        $payments = $this->doc('accounts', $accountId)->payments ?? [];
        if (!$account) {
            return $payments ? throw new Refused('used', 409, 'Payments have been recorded for this boat.') : null;
        }
        $ids = array_filter(array_map(fn($payment) => $payment->id ?? null, $payments));
        // Each payment without an id can stand for one the page sent, so two equal ones both count.
        $unmatched = array_map(fn($payment) => self::plain($payment, []), $payments);
        foreach (is_array($account->payments ?? null) ? $account->payments : [] as $sent) {
            if (!($sent instanceof stdClass) || !is_numeric($sent->amt ?? null)) {
                throw new Refused('invalid_argument');
            }
            $same = isset($sent->id) ? false : array_search(self::plain($sent, []), $unmatched, true);
            if ($same !== false) {
                unset($unmatched[$same]);
            } elseif (!isset($sent->id) || !in_array($sent->id, $ids, true)) {
                $payments[] = $sent;
                $ids[] = $sent->id ?? null;
            }
        }
        $account->payments = $payments;
        return $account;
    }
}
