<?php
/**
 * The emails about crew lists. They hold nothing but names and races. If one cannot be sent, the change stands all the
 * same, and the page asks the person who made it to pass it on themselves.
 *
 * - mailDropout: to the owner and the crew manager, when somebody says they are not sailing in a race, or leaves the
 *   boat's crew. Without it a late change is easily missed, because the crew list only shows it on the page.
 * - mailDeclined: to the same people, when somebody declines an invitation to the boat's crew.
 * - mailCrew: to the crew, when the owner or crew manager confirms a list or saves a draft with the box for it ticked.
 *
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use stdClass;

trait CrewMail
{
    /**
     * Tells the owner, and the crew manager if there is one, that somebody dropped out. $member is their row in {crew},
     * $lists the crew lists they came off (from takeOff), $left whether they left the crew altogether. Gives whether the
     * owner's email was sent.
     */
    private function mailDropout(array $member, array $lists, bool $left): bool
    {
        ['owner' => $owner, 'bid' => $bid, 'user_id' => $uid] = $member;
        if (!filter_var($this->config['mail_from'] ?? '', FILTER_VALIDATE_EMAIL)) {
            return false;
        }
        try {
            $this->limit("dropout mail $uid", 20, 3600);
            $name = $this->emailName($uid);
            $boat = self::nameInEmail(self::word($this->boatOf($owner, $bid)->name ?? null));
            $subject = self::oneLine($left ? "$name has left the crew of $boat" : "$name is not sailing on $boat");
            $text = $this->dropoutText($name, $boat, $lists, $left);
            $manager = $this->managerOf($owner, $bid);
            if ($manager !== '' && $manager !== $uid) {
                $this->mailPerson($manager, $subject, $text);
            }
            return $this->mailPerson($owner, $subject, $text);
        } catch (\Throwable $error) {
            error_log('ISORA Race Desk: an owner could not be emailed about their crew: ' . $error->getMessage());
            return false;
        }
    }

    /**
     * Tells the owner, and the crew manager if there is one, that somebody declined to join the boat's crew. $member is
     * their row in {crew}, with the name the owner gave them. Gives whether the owner's email was sent.
     */
    private function mailDeclined(array $member): bool
    {
        ['owner' => $owner, 'bid' => $bid] = $member;
        if (!filter_var($this->config['mail_from'] ?? '', FILTER_VALIDATE_EMAIL)) {
            return false;
        }
        try {
            $this->limit("declined mail $owner", 20, 3600);
            $name = self::nameInEmail($member['name']);
            $boat = self::nameInEmail(self::word($this->boatOf($owner, $bid)->name ?? null));
            $subject = self::oneLine("$name has declined to join the crew of $boat");
            $text = implode("\n\n", [
                "$subject.",
                "To ask again, press Crew beside the boat on My entries, then New link:\n{$this->page('details=1')}",
                'Irish Sea Offshore Racing Association',
            ]);
            $manager = $this->managerOf($owner, $bid);
            if ($manager !== '') {
                $this->mailPerson($manager, $subject, "$text\n");
            }
            return $this->mailPerson($owner, $subject, "$text\n");
        } catch (\Throwable $error) {
            error_log('ISORA Race Desk: an owner could not be emailed about their crew: ' . $error->getMessage());
            return false;
        }
    }

    /** Sends one person an email that begins with their name. Gives whether it was sent. */
    private function mailPerson(string $uid, string $subject, string $text): bool
    {
        $to = $this->userById($uid)['email'] ?? '';
        return $to !== '' && $this->mail($to, $subject, "Hello {$this->emailName($uid)},\n\n$text");
    }

    /** The email's text after the greeting: who, which races, and what to do now. */
    private function dropoutText(string $name, string $boat, array $lists, bool $left): string
    {
        $parts = [
            self::oneLine(
                $left
                    ? "$name has left the crew of $boat."
                    : "$name has said they are not sailing on $boat in this race.",
            ),
        ];
        if ($lists) {
            $parts[] =
                "They have come off the crew list for:\n" . implode("\n", array_map($this->dropoutRace(...), $lists));
            $parts[] = 'Please check the list and confirm it again.';
        } else {
            $parts[] = 'They were not on a crew list for a race ahead, so there is nothing to confirm.';
        }
        $parts[] = "Open My entries here:\n{$this->page('details=1')}";
        $parts[] = 'Irish Sea Offshore Racing Association';
        return implode("\n\n", $parts) . "\n";
    }

    /** One race they came off, on a line of its own. */
    private function dropoutRace(array $list): string
    {
        $draft = $list['draft'] ? ' (draft)' : '';
        $pic = $list['pic'] ? '. They were the Person In Charge, so choose somebody else' : '';
        return self::oneLine('- ' . self::raceLine($list['race']) . $draft . $pic);
    }

    /** A race's name, date and start time in one line. */
    private static function raceLine(stdClass $race): string
    {
        return self::raceName($race) . ', ' . self::day($race->date) . (empty($race->time) ? '' : ", $race->time");
    }

    /**
     * Emails the crew about one race. $crewList is the list or draft as saved, $news says what to tell whom: account =>
     * 'draft' (down to sail, not confirmed), 'on' (on the confirmed list), 'pic' (on it before, and now the Person In
     * Charge) or 'off'. Nobody is emailed about what they did themselves, and the owner sees the list on My entries.
     * Gives the accounts that were emailed.
     */
    private function mailCrew(array $user, stdClass $crewList, array $news): array
    {
        unset($news[$user['id']], $news[$crewList->owner]);
        if (!$news || !filter_var($this->config['mail_from'] ?? '', FILTER_VALIDATE_EMAIL)) {
            return [];
        }
        $race = $this->doc('races', $crewList->raceId);
        $boat = self::nameInEmail(self::word($this->boatOf($crewList->owner, $crewList->bid)->name ?? null));
        $by = $this->emailName($user['id']);
        $sent = [];
        foreach ($news as $uid => $what) {
            $uid = (string) $uid;
            try {
                $this->limit("crew list mail $uid", 10, 3600);
                $subject = match ($what) {
                    'draft' => 'Provisional crew',
                    'off' => 'Not in the crew',
                    default => 'You are in the crew',
                };
                $text = $this->crewText($uid, $what, $by, $boat, $race, $crewList);
                if ($this->mailPerson($uid, self::oneLine("$subject: $boat, " . self::raceName($race)), $text)) {
                    $sent[] = $uid;
                }
            } catch (\Throwable $error) {
                error_log('ISORA Race Desk: a crew member could not be emailed: ' . $error->getMessage());
            }
        }
        return $sent;
    }

    /** How many of those with news could not be emailed. $user made the change, and neither they nor the owner count. */
    private function missed(array $news, array $user, string $owner, array $sent): int
    {
        unset($news[$user['id']], $news[$owner]);
        return count($news) - count($sent);
    }

    /** The text of such an email after the greeting. */
    private function crewText(
        string $uid,
        string $what,
        string $by,
        string $boat,
        stdClass $race,
        stdClass $crewList,
    ): string {
        $names = array_column($crewList->people, 'name', 'uid');
        $pic = $crewList->pic ?? '';
        $line = '- ' . self::oneLine(self::raceLine($race));
        $inCharge = match (true) {
            $pic === $uid
                => 'You are the Person In Charge: the one person responsible for the boat and crew in this race.',
            isset($names[$pic]) => 'Person In Charge: ' . self::nameInEmail($names[$pic]),
            default => '',
        };
        $cannot = "If you cannot sail, open My entries and press \"I am not sailing\":\n{$this->page('details=1')}";
        $parts = match ($what) {
            'off' => [
                self::oneLine("$by has changed the crew of $boat. You are no longer down to sail in:") . "\n$line",
                "You are still in the boat's crew for other races.",
            ],
            'draft' => [
                self::oneLine("$by has put you down to sail on $boat in:") . "\n$line",
                'This is provisional: the crew list is not confirmed yet, and it can still change.',
                $inCharge,
                $cannot,
            ],
            default => [
                self::oneLine("$by has confirmed the crew list. You are sailing on $boat in:") . "\n$line",
                $inCharge,
                $cannot,
            ],
        };
        return implode("\n\n", array_filter([...$parts, 'Irish Sea Offshore Racing Association'])) . "\n";
    }
}
