<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use stdClass;

/**
 * Crew Match: crew looking for a boat, and boats with places to offer. The pages for it are in host/finder.js.
 *
 * Anybody can make an account, so:
 * - who is looking is shown only to owners with an accepted entry and to the race office, and a boat can only offer
 *   places once it has an accepted entry;
 * - no phone number or email address is in a listing. Two people see each other's when one has asked and the other
 *   has said yes;
 * - it is for people of 18 and over.
 *
 * Records: seekers/<account> is somebody looking: { level, where, races, note, at, ref }. places/<owner>~<boat> is
 * a boat's offer: { races, n, note, at, ref }. asks/<random> is one person asking another: { from, to, bid, by,
 * ref, msg, at, state }, where by is 'skipper' when the owner asked and 'crew' when the crew member did, and state
 * is 'asked', 'yes' or 'no'. `ref` is a random name for a listing, so that a page never gets account ids. None of
 * these can be written through write().
 */
trait Finder
{
    /** How much sailing somebody has done, least first. host/finder.js has the words for them. */
    private const FINDER_LEVELS = ['new', 'some', 'regular', 'offshore'];
    private const FINDER_DAYS = 90; // how long a listing with no race ticked stays up

    /** Free text from a form, with runs of spaces collapsed and cut to a length. */
    private static function text(string $text, int $max): string
    {
        return mb_substr(trim((string) preg_replace('/[^\S\n]+/u', ' ', $text)), 0, $max);
    }

    /** Races a listing can name: published, in a season open for entry, not cancelled and not started. */
    private function finderRaces(): array
    {
        $open = array_filter($this->all('seasons'), fn($season) => ($season->status ?? '') === 'open');
        return array_filter(
            $this->all('races'),
            fn($race) => isset($open[$race->seasonId ?? '']) &&
                ($race->published ?? false) &&
                ($race->status ?? '') !== 'cancelled' &&
                !$this->started($race),
        );
    }

    /** The boats of one owner that have been accepted for a race in an open season: the boat's id => ids of its races. */
    private function finderBoats(string $uid): array
    {
        $open = array_filter($this->all('seasons'), fn($season) => ($season->status ?? '') === 'open');
        $portal = $this->doc('portal', $uid);
        $out = [];
        foreach (
            $this->q("SELECT body FROM {docs} WHERE col = 'entries' AND gone = 0 AND body LIKE ?", ['%"' . $uid . '"%'])
            as $row
        ) {
            $entry = json_decode($row['body']);
            $mine = $portal->entries->{$entry->portal->eid ?? ''} ?? null;
            if (
                ($entry->portal->uid ?? '') === $uid &&
                ($entry->status ?? '') === 'accepted' &&
                isset($open[$entry->seasonId ?? '']) &&
                $mine &&
                !($mine->withdrawn ?? false) &&
                isset($portal->boats->{$mine->bid})
            ) {
                $out[$mine->bid][] = $entry->raceId;
            }
        }
        return $out;
    }

    /**
     * The parts of any listing that others may see, or null when it has run out: all its races have passed, or it
     * named none and is older than FINDER_DAYS.
     */
    private function finderShow(stdClass $listing, array $races): ?array
    {
        $ahead = array_values(array_filter($listing->races ?? [], fn($raceId) => isset($races[$raceId])));
        if (!$ahead && (($listing->races ?? []) || $listing->at < $this->now() - self::FINDER_DAYS * 86400000)) {
            return null;
        }
        return ['ref' => $listing->ref, 'races' => $ahead, 'note' => $listing->note, 'at' => $listing->at];
    }

    /** A crew member's listing as another person may see it, or null if it should not show. */
    private function finderSeeker(string $uid, stdClass $listing, array $races): ?array
    {
        $shown = $this->userById($uid) ? $this->finderShow($listing, $races) : null;
        return $shown
            ? $shown + ['name' => $this->personName($uid), 'level' => $listing->level, 'where' => $listing->where]
            : null;
    }

    /**
     * A boat's offer as others may see it, or null if it should not show. Only races the boat still has an accepted
     * entry for count. $listing itself is not changed.
     */
    private function finderPlace(string $id, stdClass $listing, array $races): ?array
    {
        [$uid, $bid] = explode('~', $id, 2);
        $entered = $this->userById($uid) ? $this->finderBoats($uid)[$bid] ?? null : null;
        if (!$entered) {
            return null;
        }
        $boat = $this->doc('portal', $uid)->boats->$bid;
        $listing = clone $listing;
        $listing->races = array_values(array_intersect($listing->races ?? [], $entered));
        $shown = $listing->races ? $this->finderShow($listing, $races) : null;
        return $shown
            ? $shown + [
                    'boat' => $boat->name ?? '',
                    'sail' => $boat->sail ?? '',
                    'design' => $boat->design ?? '',
                    'club' => $boat->club ?? '',
                    'skipper' => $this->personName($uid),
                    'n' => $listing->n,
                ]
            : null;
    }

    /** A person's mobile and email. Only ever returned after both sides have agreed. */
    private function finderContact(string $uid): array
    {
        $profile = $this->profile($uid);
        return [
            'mobile' => self::word($profile->mobile ?? null),
            'email' => self::word($profile->email ?? null) ?: (string) ($this->userById($uid)['email'] ?? ''),
        ];
    }

    /** What one person may know, for their own page. host/finder.js describes the parts. */
    public function finderView(array $user): array
    {
        $myId = $user['id'];
        $races = $this->finderRaces();
        $boats = $this->finderBoats($myId);
        $sees = $boats || $user['role'] === 'admin';
        $mine = $this->doc('portal', $myId)->boats ?? new stdClass();
        $out = [
            'ready' => self::ready($this->profile($myId)),
            'sees' => (bool) $sees,
            'races' => array_map('strval', array_keys($races)),
            'boats' => [],
            'seek' => null,
            'crew' => [],
            'places' => [],
            'asks' => [],
        ];
        // my own boats, and what they offer
        foreach ($boats as $bid => $ids) {
            $listing = $this->doc('places', "$myId~$bid");
            $ahead = array_values(array_filter($ids, fn($raceId) => isset($races[$raceId])));
            $out['boats'][] = [
                'bid' => (string) $bid,
                'name' => $mine->$bid->name ?? '',
                'races' => $ahead,
                'place' => $listing
                    ? [
                        'races' => $listing->races,
                        'n' => $listing->n,
                        'note' => $listing->note,
                        'live' => (bool) $this->finderPlace("$myId~$bid", $listing, $races),
                    ]
                    : null,
            ];
        }
        foreach ($this->all('seekers') as $uid => $listing) {
            $uid = (string) $uid;
            if ($uid === $myId) {
                $out['seek'] = [
                    'level' => $listing->level,
                    'where' => $listing->where,
                    'note' => $listing->note,
                    'races' => $listing->races,
                    'live' => (bool) $this->finderShow($listing, $races),
                ];
            } elseif ($sees && ($seeker = $this->finderSeeker($uid, $listing, $races))) {
                $out['crew'][] = $seeker;
            }
        }
        foreach ($this->all('places') as $id => $listing) {
            if (
                !str_starts_with((string) $id, "$myId~") &&
                ($place = $this->finderPlace((string) $id, $listing, $races))
            ) {
                $out['places'][] = $place;
            }
        }
        // requests to me and from me. After a yes they hold how to reach the other person
        foreach ($this->all('asks') as $id => $ask) {
            if ($ask->from !== $myId && $ask->to !== $myId) {
                continue;
            }
            $other = $ask->from === $myId ? $ask->to : $ask->from;
            $owner = $ask->by === 'skipper' ? $ask->from : $ask->to;
            $out['asks'][] =
                [
                    'id' => (string) $id,
                    'mine' => $ask->from === $myId,
                    'skipper' => $owner === $myId,
                    'name' => $this->personName($other),
                    'boat' => $this->doc('portal', $owner)->boats->{$ask->bid}->name ?? '',
                    'bid' => $owner === $myId ? $ask->bid : '',
                    'msg' => $ask->msg,
                    'at' => $ask->at,
                    'state' => $ask->state,
                    'ref' => $ask->ref,
                ] +
                ($ask->state === 'yes'
                    ? [
                        'contact' => $this->finderContact($other),
                        'aboard' => $owner === $myId && $this->finderAboard($myId, $ask->bid, $other),
                    ]
                    : []);
        }
        usort($out['asks'], fn($a, $b) => $b['at'] <=> $a['at']);
        return $out;
    }

    /** Whether somebody is in this boat's crew already, or invited to it. */
    private function finderAboard(string $owner, string $bid, string $uid): bool
    {
        $this->crewTable();
        return (bool) $this->q(
            'SELECT id FROM {crew} WHERE owner = ? AND bid = ? AND (user_id = ? OR (email = ? AND expires > ?))',
            [$owner, $bid, $uid, $this->userById($uid)['email'] ?? '?', $this->now()],
        )->fetch();
    }

    /**
     * Refuses unless a person's details are complete and they are 18 or over, because this puts people in touch who
     * do not know each other.
     */
    private function finderMay(string $uid): void
    {
        $profile = $this->profile($uid);
        if (!self::ready($profile)) {
            throw new Refused('profile', 400, 'Complete your own details first.');
        }
        // details saved before 0.25.3 may hold something other than a date
        $born = self::dayOrNone($profile->dob ?? null);
        if (
            $profile->age === 'under' &&
            ($born === '' || strtotime("$born +18 years") > intdiv($this->now(), 1000))
        ) {
            throw new Refused(
                'age',
                400,
                'Crew Match is for people of 18 and over. A parent or guardian can contact the race office.',
            );
        }
    }

    /**
     * Everything a page can do with Crew Match; $input->do says what. 'seek' and 'offer' put a listing up,
     * 'unseek' and 'unoffer' take it down, 'ask' asks to get in touch, 'yes', 'no' and 'drop' answer or end that,
     * 'invite' goes from a yes to the boat's crew, and 'remove' is the race office taking a listing down.
     */
    public function finderDo(array $user, stdClass $input): array
    {
        $myId = $user['id'];
        $text = fn(string $name): string => self::word($input->$name ?? null);
        return match ($text('do')) {
            'seek', 'offer' => $this->finderList($myId, $text, $input),
            'unseek' => $this->change(fn(int $rev) => $this->store($rev, 'seekers', $myId, null)) ?? [],
            'unoffer' => $this->change(
                fn(int $rev) => $this->store($rev, 'places', $myId . '~' . $text('bid'), null),
            ) ?? [],
            'ask' => $this->finderAsk($user, $text),
            'yes', 'no', 'drop' => $this->finderAnswer($user, $text('do'), $text('id')),
            'invite' => $this->finderInvite($user, $text('id')),
            'remove' => $user['role'] === 'admin'
                ? $this->finderRemove($text('ref'))
                : throw new Refused('invalid_argument', 403),
            default => throw new Refused('invalid_argument'),
        };
    }

    /**
     * Saves my listing: looking for a boat ('seek'), or offering places on one ('offer'). $text reads one field of
     * $input. A changed listing keeps its ref, so requests about it still belong to it.
     */
    private function finderList(string $myId, callable $text, stdClass $input): array
    {
        $this->finderMay($myId);
        $can = $this->finderRaces();
        $seek = $text('do') === 'seek';
        if (!$seek) {
            $bid = $text('bid');
            $can = array_intersect_key(
                $can,
                array_flip(
                    $this->finderBoats($myId)[$bid] ??
                        throw new Refused(
                            'boat',
                            400,
                            'You can offer places once the race office has accepted an entry for this boat.',
                        ),
                ),
            );
        }
        $picked = array_values(
            array_unique(
                array_filter(
                    is_array($input->races ?? null) ? $input->races : [],
                    fn($raceId) => is_string($raceId) && isset($can[$raceId]),
                ),
            ),
        );
        $listing = ['races' => $picked, 'note' => self::text($text('note'), 1000), 'at' => $this->now()];
        if ($seek) {
            $listing += [
                'level' => in_array($text('level'), self::FINDER_LEVELS, true)
                    ? $text('level')
                    : throw new Refused('level', 400, 'Say how much you have sailed.'),
                'where' => self::text($text('where'), 190),
            ];
        } else {
            if (!$picked) {
                throw new Refused('races', 400, 'Choose at least one race.');
            }
            $listing['n'] = max(1, min(20, (int) $text('n')));
        }
        [$col, $id] = $seek ? ['seekers', $myId] : ['places', "$myId~$bid"];
        return $this->change(function (int $rev) use ($col, $id, $listing) {
            $this->keep($rev, $col, $id, $listing + ['ref' => $this->doc($col, $id)->ref ?? bin2hex(random_bytes(8))]);
            return [];
        });
    }

    /** The listing with this reference: [whose it is, the boat or '', what others see]. */
    private function finderRef(string $ref): array
    {
        $races = $this->finderRaces();
        foreach ($this->all('seekers') as $uid => $listing) {
            if ($listing->ref === $ref && ($shown = $this->finderSeeker((string) $uid, $listing, $races))) {
                return [(string) $uid, '', $shown];
            }
        }
        foreach ($this->all('places') as $id => $listing) {
            if ($listing->ref === $ref && ($shown = $this->finderPlace((string) $id, $listing, $races))) {
                return [...explode('~', (string) $id, 2), $shown];
            }
        }
        throw new Refused('gone', 404, 'That listing has been taken down.');
    }

    /**
     * One side asks the other to get in touch. Nothing is given away yet. Asking about a person's listing makes
     * this person the owner in it, asking about a boat's listing the crew. Nobody can ask the same person about the
     * same boat twice.
     */
    private function finderAsk(array $user, callable $text): array
    {
        $myId = $user['id'];
        $this->finderMay($myId);
        [$to, $bid] = $this->finderRef($text('ref'));
        $by = $bid === '' ? 'skipper' : 'crew';
        if ($by === 'skipper') {
            $bid = $text('bid');
            if (!isset($this->finderBoats($myId)[$bid])) {
                throw new Refused('boat', 403, 'Only owners with an accepted entry can ask crew.');
            }
        }
        if ($to === $myId) {
            throw new Refused('self', 400, 'This is your own listing.');
        }
        $this->limit("ask $myId", 20, 86400);
        $msg = self::text($text('msg'), 500);
        $this->change(function (int $rev) use ($myId, $to, $bid, $by, $msg, $text) {
            foreach ($this->all('asks') as $ask) {
                if ($ask->bid === $bid && [$ask->from, $ask->to] === [$myId, $to]) {
                    throw new Refused(
                        'again',
                        400,
                        $ask->state === 'no' ? 'They have already said no thanks.' : 'You have already asked.',
                    );
                }
                if ($ask->bid === $bid && [$ask->to, $ask->from] === [$myId, $to] && $ask->state !== 'no') {
                    throw new Refused('again', 400, 'They have already asked you. Answer that request instead.');
                }
            }
            $this->keep($rev, 'asks', bin2hex(random_bytes(8)), [
                'from' => $myId,
                'to' => $to,
                'bid' => $bid,
                'by' => $by,
                'ref' => $text('ref'),
                'msg' => $msg,
                'at' => $this->now(),
                'state' => 'asked',
            ]);
        });
        $name = $this->emailName($myId);
        $this->finderTell(
            $to,
            'Someone has asked to get in touch',
            "$name has asked to get in touch with you about sailing in ISORA races.\n\nSign in to say yes or no. They see your mobile number and email address only if you say yes.",
        );
        return [];
    }

    /** The other side says yes or no. A yes lets both see each other's contact details; a no is final. */
    private function finderAnswer(array $user, string $do, string $id): array
    {
        $myId = $user['id'];
        $from = $this->change(function (int $rev) use ($myId, $do, $id) {
            $ask = $this->doc('asks', $id);
            if (!$ask || ($ask->from !== $myId && $ask->to !== $myId) || ($do !== 'drop' && $ask->to !== $myId)) {
                throw new Refused('gone', 404, 'That request has been taken back.');
            }
            if ($do === 'yes') {
                $this->finderMay($myId);
            }
            if ($do === 'drop' && $ask->from === $myId && $ask->state !== 'no') {
                // taken back. A no stays, so nobody is asked twice.
                $this->store($rev, 'asks', $id, null);
                return '';
            }
            $ask->state = $do === 'yes' ? 'yes' : 'no';
            $this->keep($rev, 'asks', $id, (array) $ask);
            return $ask->state === 'yes' ? $ask->from : '';
        });
        if ($from !== '') {
            $this->finderTell(
                $from,
                'They said yes',
                "{$this->personName(
                    $myId,
                )} is happy to talk about sailing in ISORA races.\n\nSign in to see how to reach them.",
            );
        }
        return [];
    }

    /**
     * From a yes to the boat's crew: the owner sends the same invitation as from the crew dialog, to the address of
     * the other person's own account.
     */
    private function finderInvite(array $user, string $id): array
    {
        $ask = $this->doc('asks', $id);
        $skipper = $ask ? ($ask->by === 'skipper' ? $ask->from : $ask->to) : '';
        if ($skipper !== $user['id'] || $ask->state !== 'yes') {
            throw new Refused('gone', 404, 'That request has been taken back.');
        }
        $crew = $ask->by === 'skipper' ? $ask->to : $ask->from;
        $this->crewDo(
            $user,
            (object) [
                'do' => 'invite',
                'bid' => $ask->bid,
                'name' => $this->personName($crew),
                'email' => $this->userById($crew)['email'] ?? '',
            ],
        );
        return [];
    }

    /** The race office takes a listing down. */
    private function finderRemove(string $ref): array
    {
        return $this->change(function (int $rev) use ($ref) {
            foreach (['seekers', 'places'] as $col) {
                foreach ($this->all($col) as $id => $listing) {
                    if ($listing->ref === $ref) {
                        $this->store($rev, $col, (string) $id, null);
                    }
                }
            }
            return [];
        });
    }

    /** Emails somebody about a request, when the site can send mail. Without mail they see it when they sign in. */
    private function finderTell(string $uid, string $subject, string $text): void
    {
        $to = $this->userById($uid)['email'] ?? '';
        if ($to === '' || !filter_var($this->config['mail_from'] ?? '', FILTER_VALIDATE_EMAIL)) {
            return;
        }
        try {
            $this->limit("mail $to", 5, 3600);
            $this->mail(
                $to,
                "ISORA Crew Match: $subject",
                "Hello {$this->emailName($uid)},\n\n$text\n\n{$this->page('finder=1')}\n",
            );
        } catch (Refused) {
            // they still see it when they sign in
        }
    }

    /** Somebody's account is going: their listings and requests go with it. */
    private function finderForget(int $rev, string $uid): void
    {
        $this->store($rev, 'seekers', $uid, null);
        foreach (array_keys($this->all('places')) as $id) {
            if (str_starts_with((string) $id, "$uid~")) {
                $this->store($rev, 'places', (string) $id, null);
            }
        }
        foreach ($this->all('asks') as $id => $ask) {
            if ($ask->from === $uid || $ask->to === $uid) {
                $this->store($rev, 'asks', (string) $id, null);
            }
        }
    }
}
