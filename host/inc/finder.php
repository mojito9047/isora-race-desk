<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use stdClass;

/**
 * Crew finder: crew looking for a boat, and boats with places to offer.
 * Anyone can make an account, so who is looking is shown only to skippers with an accepted entry and the race office,
 * and a boat can only be offered once it has one. No phone number or email is in a listing. Two people see each
 * other's when one has asked and the other has said yes.
 *
 * Documents: seekers/{user}, places/{user}~{boat}, asks/{random}. None of them can be written through write().
 */
trait Finder
{
    private const FINDER_LEVELS = ['new', 'some', 'regular', 'offshore'];
    private const FINDER_DAYS = 90; // how long a listing with no race ticked stays up

    /** Free text from a form, with runs of spaces collapsed and cut to a length. */
    private static function text(string $s, int $max): string
    {
        return mb_substr(trim((string) preg_replace('/[^\S\n]+/u', ' ', $s)), 0, $max);
    }

    /** Races a listing can name: published, in a season open for entry, not cancelled and not started. */
    private function finderRaces(): array
    {
        $open = array_filter($this->all('seasons'), fn ($s) => ($s->status ?? '') === 'open');
        return array_filter($this->all('races'), fn ($r) => isset($open[$r->seasonId ?? '']) && ($r->published ?? false) && ($r->status ?? '') !== 'cancelled' && !$this->started($r));
    }

    /** The boats of one skipper that have been accepted for a race in an open season: the boat's id => ids of its races. */
    private function finderBoats(string $uid): array
    {
        $open = array_filter($this->all('seasons'), fn ($s) => ($s->status ?? '') === 'open');
        $portal = $this->doc('portal', $uid);
        $out = [];
        foreach ($this->q("SELECT body FROM {docs} WHERE col = 'entries' AND gone = 0 AND body LIKE ?", ['%"' . $uid . '"%']) as $row) {
            $e = json_decode($row['body']);
            $mine = $portal->entries->{$e->portal->eid ?? ''} ?? null;
            if (($e->portal->uid ?? '') === $uid && ($e->status ?? '') === 'accepted' && isset($open[$e->seasonId ?? '']) && $mine && !($mine->withdrawn ?? false) && isset($portal->boats->{$mine->bid})) {
                $out[$mine->bid][] = $e->raceId;
            }
        }
        return $out;
    }

    /** A listing as others may see it, or null when it has run out. */
    private function finderShow(stdClass $d, array $races): ?array
    {
        $ahead = array_values(array_filter($d->races ?? [], fn ($r) => isset($races[$r])));
        if (!$ahead && (($d->races ?? []) || $d->at < $this->now() - self::FINDER_DAYS * 86400000)) {
            return null;
        }
        return ['ref' => $d->ref, 'races' => $ahead, 'note' => $d->note, 'at' => $d->at];
    }

    /** A crew member's listing as another person may see it, or null if it should not show. */
    private function finderSeeker(string $uid, stdClass $d, array $races): ?array
    {
        $x = $this->userById($uid) ? $this->finderShow($d, $races) : null;
        return $x ? $x + ['name' => $this->personName($uid), 'level' => $d->level, 'where' => $d->where] : null;
    }

    /** A boat's offer of places as another person may see it, or null if it should not show. */
    private function finderPlace(string $id, stdClass $d, array $races): ?array
    {
        [$uid, $bid] = explode('~', $id, 2);
        $entered = $this->userById($uid) ? ($this->finderBoats($uid)[$bid] ?? null) : null;
        if (!$entered) {
            return null;
        }
        $b = $this->doc('portal', $uid)->boats->$bid;
        $d->races = array_values(array_intersect($d->races ?? [], $entered));
        $x = $d->races ? $this->finderShow($d, $races) : null;
        return $x ? $x + ['boat' => $b->name ?? '', 'sail' => $b->sail ?? '', 'design' => $b->design ?? '', 'club' => $b->club ?? '', 'skipper' => $this->personName($uid), 'n' => $d->n] : null;
    }

    /** A person's mobile and email. Only ever returned after both sides have agreed. */
    private function finderContact(string $uid): array
    {
        $p = $this->profile($uid);
        return ['mobile' => self::word($p->mobile ?? null), 'email' => self::word($p->email ?? null) ?: (string) ($this->userById($uid)['email'] ?? '')];
    }

    /** What one person may know. */
    public function finderView(array $user): array
    {
        $me = $user['id'];
        $races = $this->finderRaces();
        $boats = $this->finderBoats($me);
        $sees = $boats || $user['role'] === 'admin';
        $mine = $this->doc('portal', $me)->boats ?? new stdClass();
        $out = ['ready' => self::ready($this->profile($me)), 'sees' => (bool) $sees, 'races' => array_map('strval', array_keys($races)), 'boats' => [], 'seek' => null, 'crew' => [], 'places' => [], 'asks' => []];
        foreach ($boats as $bid => $ids) {
            $d = $this->doc('places', "$me~$bid");
            $ahead = array_values(array_filter($ids, fn ($r) => isset($races[$r])));
            $out['boats'][] = ['bid' => (string) $bid, 'name' => $mine->$bid->name ?? '', 'races' => $ahead, 'place' => $d ? ['races' => $d->races, 'n' => $d->n, 'note' => $d->note, 'live' => (bool) $this->finderPlace("$me~$bid", clone $d, $races)] : null];
        }
        foreach ($this->all('seekers') as $uid => $d) {
            $uid = (string) $uid;
            if ($uid === $me) {
                $out['seek'] = ['level' => $d->level, 'where' => $d->where, 'note' => $d->note, 'races' => $d->races, 'live' => (bool) $this->finderShow($d, $races)];
            } elseif ($sees && ($x = $this->finderSeeker($uid, $d, $races))) {
                $out['crew'][] = $x;
            }
        }
        foreach ($this->all('places') as $id => $d) {
            if (!str_starts_with((string) $id, "$me~") && ($x = $this->finderPlace((string) $id, $d, $races))) {
                $out['places'][] = $x;
            }
        }
        foreach ($this->all('asks') as $id => $d) {
            if ($d->from !== $me && $d->to !== $me) {
                continue;
            }
            $other = $d->from === $me ? $d->to : $d->from;
            $skipper = $d->by === 'skipper' ? $d->from : $d->to;
            $out['asks'][] = ['id' => (string) $id, 'mine' => $d->from === $me, 'skipper' => $skipper === $me, 'name' => $this->personName($other), 'boat' => $this->doc('portal', $skipper)->boats->{$d->bid}->name ?? '', 'bid' => $skipper === $me ? $d->bid : '', 'msg' => $d->msg, 'at' => $d->at, 'state' => $d->state, 'ref' => $d->ref]
                + ($d->state === 'yes' ? ['contact' => $this->finderContact($other), 'aboard' => $skipper === $me && $this->finderAboard($me, $d->bid, $other)] : []);
        }
        usort($out['asks'], fn ($a, $b) => $b['at'] <=> $a['at']);
        return $out;
    }

    /** In this boat's crew already, or invited to it. */
    private function finderAboard(string $owner, string $bid, string $uid): bool
    {
        $this->crewTable();
        return (bool) $this->q('SELECT id FROM {crew} WHERE owner = ? AND bid = ? AND (user_id = ? OR (email = ? AND expires > ?))', [$owner, $bid, $uid, $this->userById($uid)['email'] ?? '?', $this->now()])->fetch();
    }

    /** Details complete, and 18 or over: this puts people who do not know each other in touch. */
    private function finderMay(string $uid): void
    {
        $p = $this->profile($uid);
        if (!self::ready($p)) {
            throw new Refused('profile', 400, 'Complete your own details first.');
        }
        if (($p->age ?? '') === 'under' && strtotime((string) $p->dob . ' +18 years') > intdiv($this->now(), 1000)) {
            throw new Refused('age', 400, 'The crew finder is for people of 18 and over. A parent or guardian can contact the race office.');
        }
    }

    /** Routes one crew finder action from the page. */
    public function finderDo(array $user, stdClass $in): array
    {
        $me = $user['id'];
        $s = fn (string $k): string => self::word($in->$k ?? null);
        return match ($s('do')) {
            'seek', 'offer' => $this->finderList($me, $s, $in),
            'unseek' => $this->change(fn (int $rev) => $this->store($rev, 'seekers', $me, null)) ?? [],
            'unoffer' => $this->change(fn (int $rev) => $this->store($rev, 'places', $me . '~' . $s('bid'), null)) ?? [],
            'ask' => $this->finderAsk($user, $s),
            'yes', 'no', 'drop' => $this->finderAnswer($user, $s('do'), $s('id')),
            'invite' => $this->finderInvite($user, $s('id')),
            'remove' => $user['role'] === 'admin' ? $this->finderRemove($s('ref')) : throw new Refused('invalid_argument', 403),
            default => throw new Refused('invalid_argument'),
        };
    }

    /** Saves or removes the person's own listing: looking for a boat, or offering places. */
    private function finderList(string $me, callable $s, stdClass $in): array
    {
        $this->finderMay($me);
        $can = $this->finderRaces();
        $seek = $s('do') === 'seek';
        if (!$seek) {
            $bid = $s('bid');
            $can = array_intersect_key($can, array_flip($this->finderBoats($me)[$bid] ?? throw new Refused('boat', 400, 'You can offer places once the race office has accepted an entry for this boat.')));
        }
        $picked = array_values(array_unique(array_filter(is_array($in->races ?? null) ? $in->races : [], fn ($r) => is_string($r) && isset($can[$r]))));
        $d = ['races' => $picked, 'note' => self::text($s('note'), 1000), 'at' => $this->now()];
        if ($seek) {
            $d += ['level' => in_array($s('level'), self::FINDER_LEVELS, true) ? $s('level') : throw new Refused('level', 400, 'Say how much you have sailed.'), 'where' => self::text($s('where'), 190)];
        } else {
            if (!$picked) {
                throw new Refused('races', 400, 'Choose at least one race.');
            }
            $d['n'] = max(1, min(20, (int) $s('n')));
        }
        [$col, $id] = $seek ? ['seekers', $me] : ['places', "$me~$bid"];
        return $this->change(function (int $rev) use ($col, $id, $d) {
            $this->keep($rev, $col, $id, $d + ['ref' => $this->doc($col, $id)->ref ?? bin2hex(random_bytes(8))]);
            return [];
        });
    }

    /** The listing with this reference: [whose it is, the boat or '', what others see]. */
    private function finderRef(string $ref): array
    {
        $races = $this->finderRaces();
        foreach ($this->all('seekers') as $uid => $d) {
            if ($d->ref === $ref && ($x = $this->finderSeeker((string) $uid, $d, $races))) {
                return [(string) $uid, '', $x];
            }
        }
        foreach ($this->all('places') as $id => $d) {
            if ($d->ref === $ref && ($x = $this->finderPlace((string) $id, $d, $races))) {
                return [...explode('~', (string) $id, 2), $x];
            }
        }
        throw new Refused('gone', 404, 'That listing has been taken down.');
    }

    /** One side asks the other to get in touch. Nothing is revealed yet. */
    private function finderAsk(array $user, callable $s): array
    {
        $me = $user['id'];
        $this->finderMay($me);
        [$to, $bid] = $this->finderRef($s('ref'));
        $by = $bid === '' ? 'skipper' : 'crew';
        if ($by === 'skipper') {
            $bid = $s('bid');
            if (!isset($this->finderBoats($me)[$bid])) {
                throw new Refused('boat', 403, 'Only owners with an accepted entry can ask crew.');
            }
        }
        if ($to === $me) {
            throw new Refused('self', 400, 'This is your own listing.');
        }
        $this->limit("ask $me", 20, 86400);
        $msg = self::text($s('msg'), 500);
        $this->change(function (int $rev) use ($me, $to, $bid, $by, $msg, $s) {
            foreach ($this->all('asks') as $a) {
                if ($a->bid === $bid && [$a->from, $a->to] === [$me, $to]) {
                    throw new Refused('again', 400, $a->state === 'no' ? 'They have already said no thanks.' : 'You have already asked.');
                }
                if ($a->bid === $bid && [$a->to, $a->from] === [$me, $to] && $a->state !== 'no') {
                    throw new Refused('again', 400, 'They have already asked you. Answer that request instead.');
                }
            }
            $this->keep($rev, 'asks', bin2hex(random_bytes(8)), ['from' => $me, 'to' => $to, 'bid' => $bid, 'by' => $by, 'ref' => $s('ref'), 'msg' => $msg, 'at' => $this->now(), 'state' => 'asked']);
        });
        $this->finderTell($to, 'Someone has asked to get in touch', "{$this->personName($me)} has asked to get in touch with you about sailing in ISORA races.\n\nSign in to say yes or no. They see your mobile number and email address only if you say yes.");
        return [];
    }

    /** The other side says yes or no. A yes lets both see each other's contact details; a no is final. */
    private function finderAnswer(array $user, string $do, string $id): array
    {
        $me = $user['id'];
        $from = $this->change(function (int $rev) use ($me, $do, $id) {
            $a = $this->doc('asks', $id);
            if (!$a || ($a->from !== $me && $a->to !== $me) || ($do !== 'drop' && $a->to !== $me)) {
                throw new Refused('gone', 404, 'That request has been taken back.');
            }
            if ($do === 'yes') {
                $this->finderMay($me);
            }
            if ($do === 'drop' && $a->from === $me && $a->state !== 'no') { // taken back. A no stays, so nobody is asked twice.
                $this->store($rev, 'asks', $id, null);
                return '';
            }
            $a->state = $do === 'yes' ? 'yes' : 'no';
            $this->keep($rev, 'asks', $id, (array) $a);
            return $a->state === 'yes' ? $a->from : '';
        });
        if ($from !== '') {
            $this->finderTell($from, 'They said yes', "{$this->personName($me)} is happy to talk about sailing in ISORA races.\n\nSign in to see how to reach them.");
        }
        return [];
    }

    /** From a yes to the boat's crew: the same invitation as from the crew page, to the account's own address. */
    private function finderInvite(array $user, string $id): array
    {
        $a = $this->doc('asks', $id);
        $skipper = $a ? ($a->by === 'skipper' ? $a->from : $a->to) : '';
        if ($skipper !== $user['id'] || $a->state !== 'yes') {
            throw new Refused('gone', 404, 'That request has been taken back.');
        }
        $crew = $a->by === 'skipper' ? $a->to : $a->from;
        $this->crewDo($user, (object) ['do' => 'invite', 'bid' => $a->bid, 'name' => $this->personName($crew), 'email' => $this->userById($crew)['email'] ?? '']);
        return [];
    }

    /** The race office takes a listing down. */
    private function finderRemove(string $ref): array
    {
        return $this->change(function (int $rev) use ($ref) {
            foreach (['seekers', 'places'] as $col) {
                foreach ($this->all($col) as $id => $d) {
                    if ($d->ref === $ref) {
                        $this->store($rev, $col, (string) $id, null);
                    }
                }
            }
            return [];
        });
    }

    /** Emails a person about a request, when the site can send mail. */
    private function finderTell(string $uid, string $subject, string $text): void
    {
        $to = $this->userById($uid)['email'] ?? '';
        if ($to === '' || !filter_var($this->config['mail_from'] ?? '', FILTER_VALIDATE_EMAIL)) {
            return;
        }
        try {
            $this->limit("mail $to", 5, 3600);
            $this->mail($to, "ISORA crew finder: $subject", "Hello {$this->personName($uid)},\n\n$text\n\n{$this->page('finder=1')}\n");
        } catch (Refused) {
            // they still see it when they sign in
        }
    }

    /** Someone's account is going. */
    private function finderForget(int $rev, string $uid): void
    {
        $this->store($rev, 'seekers', $uid, null);
        foreach (array_keys($this->all('places')) as $id) {
            if (str_starts_with((string) $id, "$uid~")) {
                $this->store($rev, 'places', (string) $id, null);
            }
        }
        foreach ($this->all('asks') as $id => $a) {
            if ($a->from === $uid || $a->to === $uid) {
                $this->store($rev, 'asks', (string) $id, null);
            }
        }
    }
}
