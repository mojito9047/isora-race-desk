<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use stdClass;

/**
 * What each owner is told: the record feedback/<account id>, described in docs/RECORDS.md. It answers what the owner
 * sent: what became of each entry, what each boat owes, and what the rating lists say about it.
 *
 * As with the entry lists (publish.php), nothing has to ask for it: at the end of each change tellOwners() writes the
 * record of every owner the change is about, and only this file writes them.
 */
trait Answers
{
    /** Writes the answers of the owners whose account ids are given, where they differ. */
    private function tellOwners(int $rev, array $uids, stdClass $records): void
    {
        foreach ($uids as $uid) {
            // Nobody is left to tell once an account is deleted: forgetPerson() deletes the record with it.
            if (isset($records->portal[$uid])) {
                $this->unlessBroken("the answers to owner $uid", fn() => $this->tellOwner($rev, $uid, $records));
            }
        }
    }

    /** Writes one owner's answers if they differ from what the owner was told last. */
    private function tellOwner(int $rev, string $uid, stdClass $records): void
    {
        $answers = $this->answersFor($uid, $records);
        $told = $this->doc('feedback', $uid);
        $hasNews = array_filter($answers, fn(stdClass $part) => (array) $part !== []);
        if (json_encode($told) !== json_encode($answers) && ($told || $hasNews)) {
            $this->keep($rev, 'feedback', $uid, $answers);
        }
    }

    /**
     * What one owner is told, in four parts: `entries`, by the owner's entry id; `accounts`, what is due and paid, by
     * <season>_<the owner's boat id>; and by the owner's boat id `onFile`, the name and sail number the race office
     * has for a boat, and `boats`, what the rating lists say about it.
     */
    private function answersFor(string $uid, stdClass $records): array
    {
        $answers = [
            'entries' => new stdClass(),
            'accounts' => new stdClass(),
            'onFile' => new stdClass(),
            'boats' => new stdClass(),
        ];
        foreach ($records->entries as $entry) {
            if (($entry->portal->uid ?? null) === $uid) {
                $answers['entries']->{$entry->portal->eid} = self::entryAnswer($entry);
            }
        }
        foreach ($this->feesOf($uid, $records) as $key => $fee) {
            $answers['accounts']->$key = ['due' => $fee['due'], 'paid' => $fee['paid'], 'cat' => $fee['cat']];
        }
        foreach ($records->boats as $boat) {
            if (($boat->portal->uid ?? null) !== $uid) {
                continue;
            }
            $bid = $boat->portal->bid;
            $answers['onFile']->$bid = [
                'name' => $boat->name ?? '',
                'sail' => $boat->sail ?? '',
                'at' => $boat->portalAt ?? 0,
            ];
            if (isset($boat->list)) {
                $answers['boats']->$bid = self::listAnswer($boat->list);
            }
        }
        return $answers;
    }

    /** What became of one entry: its status, the race office's note, and its rating or how the look-up went. */
    private static function entryAnswer(stdClass $entry): array
    {
        $answer = ['status' => $entry->status, 'note' => $entry->note ?? ''];
        if (isset($entry->lock)) {
            $answer['lock'] = [
                'tcc' => $entry->lock->tcc ?? null,
                'cert' => $entry->lock->cert ?? null,
                'by' => $entry->lock->by ?? null,
            ];
        }
        if (isset($entry->look)) {
            $answer['look'] = $entry->look->st;
        }
        return $answer;
    }

    /** The parts of a boat's match in the rating lists that its owner may see. */
    private static function listAnswer(stdClass $list): array
    {
        return ['k' => $list->k, 'st' => $list->st, 'p' => $list->p ?? null, 's' => $list->s ?? null];
    }
}
