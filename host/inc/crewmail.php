<?php
/**
 * The email the owner and the crew manager get when somebody drops out: they said they are not sailing in a race, or
 * left the boat's crew. Without it a late change is easily missed, because the crew list only shows it on the page.
 *
 * It holds nothing but the person's name and the races. If it cannot be sent, the change stands all the same, and the
 * page asks the person to tell the owner themselves.
 *
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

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
            $name = $this->personName($uid);
            $boat = (string) ($this->boatOf($owner, $bid)->name ?? '');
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

    /** Sends one person an email that begins with their name. Gives whether it was sent. */
    private function mailPerson(string $uid, string $subject, string $text): bool
    {
        $to = $this->userById($uid)['email'] ?? '';
        return $to !== '' && $this->mail($to, $subject, self::oneLine("Hello {$this->personName($uid)},") . "\n\n$text");
    }

    /** The email's text after the greeting: who, which races, and what to do now. */
    private function dropoutText(string $name, string $boat, array $lists, bool $left): string
    {
        $parts = [
            self::oneLine(
                $left ? "$name has left the crew of $boat." : "$name has said they are not sailing on $boat in this race.",
            ),
        ];
        if ($lists) {
            $parts[] = "They have come off the crew list for:\n" . implode("\n", array_map($this->dropoutRace(...), $lists));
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
        $race = $list['race'];
        $time = empty($race->time) ? '' : ", $race->time";
        $pic = $list['pic'] ? '. They were the Person In Charge, so choose somebody else' : '';
        return self::oneLine('- ' . self::raceName($race) . ', ' . self::day($race->date) . $time . $pic);
    }
}
