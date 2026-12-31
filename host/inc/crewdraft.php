<?php
/**
 * Draft crew lists: who may sail in a race, saved before the owner or crew manager is ready to confirm it.
 *
 * A draft is kept apart from the crew list, as crewdrafts/<owner>~<entry id>: { owner, eid, raceId, bid, people:
 * [{uid, name}], pic, two, off, told, at }. pic is '' until somebody is chosen, off are the names of those who dropped out
 * of it, and told are the accounts of those who were emailed that they are down to sail. So a draft changes nothing that
 * counts: the race office, the safety list and the public entry list go by the crew list alone, and the Person In Charge
 * has no rights until it is confirmed. Confirming the list deletes the draft.
 *
 * Crew see a draft only once they were emailed about it. They can then say that they are not sailing.
 *
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use stdClass;

trait CrewDraft
{
    /**
     * The owner or crew manager saves a draft, and with $mail emails the crew about it: those who are new on it, and those
     * who were told before and are not on it now. Gives how many were emailed and how many could not be. $input is all that
     * the page sent, for refuseOldForm() in crew.php.
     */
    private function draftSave(
        stdClass $input,
        array $user,
        string $owner,
        string $eid,
        mixed $ids,
        string $pic,
        bool $two,
        bool $mail,
    ): array {
        $owner = $owner ?: $user['id'];
        $key = "$owner~$eid";
        $draft = $this->change(function (int $rev) use ($input, $user, $owner, $eid, $key, $ids, $pic, $two) {
            $this->refuseOldForm($key, $input);
            $entry = $this->listEntry($user, $owner, $eid, false);
            $people = $this->listPeople($owner, $entry->bid, $ids);
            $known = array_column($this->crewOf($owner, $entry->bid), 'uid', 'id');
            $picUid = $known[$pic] ?? '';
            $draft = (object) [
                'owner' => $owner,
                'eid' => $eid,
                'raceId' => $entry->raceId,
                'bid' => $entry->bid,
                'people' => array_values($people),
                'pic' => isset($people[$picUid]) ? $picUid : '',
                'two' => $two,
                'off' => [],
                'told' => $this->doc('crewdrafts', $key)->told ?? [],
                'at' => $this->now(),
            ];
            $this->keep($rev, 'crewdrafts', $key, $draft);
            return $draft;
        });
        if (!$mail) {
            return ['mailed' => 0, 'missed' => 0];
        }
        $on = array_column($draft->people, 'uid');
        $listed = array_column($this->doc('crewlists', $key)->people ?? [], 'uid');
        $news =
            array_fill_keys(array_diff($on, $draft->told, $listed), 'draft') +
            array_fill_keys(array_diff($draft->told, $on), 'off');
        $sent = $this->mailCrew($user, $draft, $news);
        $this->draftTold($key, $on, $sent);
        return ['mailed' => count($sent), 'missed' => $this->missed($news, $user, $owner, $sent)];
    }

    /** Remembers who has been told that they are on a draft: those told before and just now, less those told they are off. */
    private function draftTold(string $key, array $on, array $sent): void
    {
        $this->change(function (int $rev) use ($key, $on, $sent) {
            $draft = $this->doc('crewdrafts', $key);
            if ($draft && $sent) {
                $toldOff = array_diff($sent, $on);
                $draft->told = array_values(array_unique([...array_diff($draft->told, $toldOff), ...array_intersect($sent, $on)]));
                $this->keep($rev, 'crewdrafts', $key, $draft);
            }
        });
    }

    /** All the drafts of one owner: record id => draft. */
    private function drafts(string $owner): array
    {
        return array_filter($this->all('crewdrafts'), fn($draft) => $draft->owner === $owner);
    }

    /**
     * The drafts of one owner's entries, by entry id, as the owner's and the crew manager's pages get them. told is how
     * many of its people were emailed.
     */
    private function draftsFor(string $owner): array
    {
        $out = [];
        foreach ($this->drafts($owner) as $draft) {
            $ids = array_column($this->crewOf($owner, $draft->bid), 'id', 'uid');
            $out[$draft->eid] = [
                'at' => $draft->at,
                'two' => $draft->two,
                'off' => $draft->off,
                'pic' => $ids[$draft->pic] ?? '',
                'told' => count(array_intersect($draft->told, array_column($draft->people, 'uid'))),
                'people' => array_map(
                    fn($person) => ['id' => $ids[$person->uid] ?? '', 'name' => $person->name],
                    $draft->people,
                ),
            ];
        }
        return $out;
    }

    /** The races for which somebody was told that they are down to sail on a boat, where the crew list does not have them. */
    private function draftRaces(string $owner, string $bid, string $uid): array
    {
        $out = [];
        foreach ($this->drafts($owner) as $id => $draft) {
            $entry = $this->doc('portal', $owner)->entries->{$draft->eid} ?? null;
            $listed = array_column($this->doc('crewlists', $id)->people ?? [], 'uid');
            if (
                $draft->bid === $bid &&
                !($entry->withdrawn ?? true) &&
                in_array($uid, $draft->told, true) &&
                in_array($uid, array_column($draft->people, 'uid'), true) &&
                !in_array($uid, $listed, true)
            ) {
                $out[] = [
                    'eid' => $draft->eid,
                    'raceId' => $draft->raceId,
                    'draft' => true,
                    'pic' => $draft->pic === $uid,
                ];
            }
        }
        return $out;
    }

    /**
     * Takes somebody off an owner's drafts for races that have not started. $bid and $eid narrow it down as in takeOff().
     * Gives entry id => the race, and whether they were to be its Person In Charge.
     */
    private function takeOffDrafts(int $rev, string $owner, string $uid, ?string $bid, ?string $eid): array
    {
        $out = [];
        foreach ($this->drafts($owner) as $id => $draft) {
            $names = array_column($draft->people, 'name', 'uid');
            $race = $this->doc('races', $draft->raceId);
            if (
                !isset($names[$uid]) ||
                ($bid !== null && $draft->bid !== $bid) ||
                ($eid !== null && $draft->eid !== $eid) ||
                $this->started($race)
            ) {
                continue;
            }
            $out[$draft->eid] = ['race' => $race, 'pic' => $draft->pic === $uid, 'draft' => true];
            $draft->people = array_values(array_filter($draft->people, fn($person) => $person->uid !== $uid));
            $draft->told = array_values(array_diff($draft->told, [$uid]));
            $draft->off[] = $names[$uid];
            $draft->pic = $draft->pic === $uid ? '' : $draft->pic;
            $draft->at = $this->now(); // a form that still shows them is out of date now, see refuseOldForm()
            $this->keep($rev, 'crewdrafts', (string) $id, $draft);
        }
        return $out;
    }

    /** An owner's account is going, and their drafts with it. */
    private function draftForget(int $rev, string $owner): void
    {
        foreach (array_keys($this->drafts($owner)) as $id) {
            $this->store($rev, 'crewdrafts', (string) $id, null);
        }
    }
}
