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
 * - a season's currency stays once anybody has paid.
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
        return $collection === 'accounts' ? $this->withAllPayments($id, $doc) : $doc;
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
