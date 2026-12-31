<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use PDOException;
use stdClass;

/**
 * Crew: people with accounts of their own, invited to a boat by its owner, and then named for each race. The pages
 * for it are in host/crew.js and the files it names.
 *
 * - The table {crew} says who belongs to which boat. A row starts as an invitation (user_id is empty, hash is the
 *   fingerprint of the link's token) and becomes a member when the person accepts (user_id and joined are set).
 * - A crew list, crewlists/<owner>~<entry id>, says who sails in one race: { owner, eid, raceId, bid, people:
 *   [{uid, name}], pic, two, confirmed, off, at, log }. pic is the Person In Charge, two means double-handed, off are
 *   the names of those who came off the list since it was last confirmed.
 *
 * A crew member's contact details are only in their own portal record. The owner is told whether they are
 * complete, never what they are, except for the numbers of a personal locator beacon or AIS device (devices() in
 * safety.php), which the boat needs to know. The race office reads them there. So an owner's page never gets
 * account ids either: people go by the id of their row in {crew}, and the owner by 'me'.
 */
trait Crew
{
    /** How long an invitation can be accepted. */
    private const INVITE_DAYS = 60;
    /** How many invitations can be emailed in a day: by one person, by one with a new account, and by everybody. */
    private const INVITE_MAILS = 40;
    private const INVITE_MAILS_NEW = 15;
    private const INVITE_MAILS_ALL = 200;
    /** For how many days an account counts as new. */
    private const NEW_ACCOUNT_DAYS = 7;
    /** What an invitation has in place of its link's fingerprint once it was declined. */
    private const DECLINED = 'declined';
    /** What somebody is told whose invitation no longer works. */
    private const INVITE_GONE = 'That invitation has been used, declined, removed or has run out. If you have joined already, there is nothing more to do. If not, ask the boat’s owner for a new one.';

    /**
     * Makes the crew table the first time it is needed, so an older install gains it without a separate update
     * step.
     */
    private function crewTable(): void
    {
        if ($this->q("SELECT v FROM {meta} WHERE k = 'crew'")->fetch()) {
            return;
        }
        $this->q(
            "CREATE TABLE IF NOT EXISTS {crew} (
                id VARCHAR(24) NOT NULL PRIMARY KEY,
                owner VARCHAR(24) NOT NULL,
                bid VARCHAR(60) NOT NULL,
                user_id VARCHAR(24) NOT NULL DEFAULT '',
                name VARCHAR(190) NOT NULL,
                email VARCHAR(190) NOT NULL DEFAULT '',
                hash CHAR(64) NOT NULL DEFAULT '',
                expires BIGINT NOT NULL DEFAULT 0,
                joined BIGINT NOT NULL DEFAULT 0
            )" . App::TABLE_OPTIONS,
        );
        try {
            $this->q("INSERT INTO {meta} (k, v) VALUES ('crew', 1)");
        } catch (PDOException) {
            // another request got there first
        }
    }

    /** One document, decoded, or null if it does not exist or was deleted. */
    protected function doc(string $col, string $id): ?stdClass
    {
        $body = $this->q('SELECT body FROM {docs} WHERE col = ? AND id = ? AND gone = 0', [$col, $id])->fetchColumn();
        return is_string($body) ? json_decode($body) : null;
    }

    /** A person's own details from their record, or null. */
    private function profile(string $uid): ?stdClass
    {
        $profile = $this->doc('portal', $uid)->profile ?? null;
        return $profile instanceof stdClass ? $profile : null;
    }

    /** A trimmed string, or '' for anything that is not a string: saved JSON can hold anything. */
    private static function word(mixed $value): string
    {
        return is_string($value) ? trim($value) : '';
    }

    /**
     * Whether somebody's own details are complete: name, mobile, a contact ashore, and a date of birth if under 25.
     * The same rule as Rules.crewReady in app/lib.js.
     */
    private static function ready(?stdClass $profile): bool
    {
        foreach (['name', 'mobile', 'shoreName', 'shorePhone'] as $field) {
            if (self::word($profile->$field ?? null) === '') {
                return false;
            }
        }
        $age = $profile->age ?? '';
        return $age === 'over' || ($age === 'under' && self::word($profile->dob ?? null) !== '');
    }

    /** The name a person gave in their details, else their account's name. */
    private function personName(string $uid): string
    {
        return self::word($this->profile($uid)->name ?? null) ?: (string) ($this->userById($uid)['name'] ?? 'Unknown');
    }

    /** One of an owner's boats, or a refusal if it is not theirs. */
    private function boatOf(string $owner, string $bid): stdClass
    {
        $boat = $this->doc('portal', $owner)->boats->$bid ?? null;
        if (!($boat instanceof stdClass)) {
            throw new Refused('boat', 404, 'That boat is not in this account.');
        }
        return $boat;
    }

    /**
     * Whether a race has started. From then on only the race office may change its crew lists. A race with no start
     * time stays open all day. One that is not on file, or has no proper date, counts as started, so that nothing can
     * be changed.
     */
    private function started(?stdClass $race): bool
    {
        if (!$race || !preg_match('/^\d{4}-\d\d-\d\d$/', (string) ($race->date ?? ''))) {
            return true;
        }
        return $this->now() >= $this->startOrDayEnd($race);
    }

    /** One row of a boat's crew, or a refusal if it has gone. */
    private function crewRow(string $id): array
    {
        return $this->q('SELECT * FROM {crew} WHERE id = ?', [$id])->fetch() ?:
            throw new Refused('crew', 404, 'That person is no longer on this list.');
    }

    /** The crew lists of one owner's entries: record id => list. */
    private function lists(string $owner): array
    {
        $out = [];
        foreach (
            $this->q("SELECT id, body FROM {docs} WHERE col = 'crewlists' AND gone = 0 AND id LIKE ?", [$owner . '~%'])
            as $row
        ) {
            $out[$row['id']] = json_decode($row['body']);
        }
        return $out;
    }

    /**
     * Stores a crew list with a line in its history saying who changed what. The history keeps its last 60 lines.
     * $id is the record's id, $who and $msg are for people to read.
     */
    private function saveList(int $rev, string $id, stdClass $crewList, string $who, string $msg): void
    {
        $crewList->at = $this->now();
        $crewList->log = array_slice(
            [...$crewList->log ?? [], (object) ['at' => $crewList->at, 'who' => $who, 'msg' => $msg]],
            -60,
        );
        $this->keep($rev, 'crewlists', $id, $crewList);
    }

    /**
     * Takes somebody ($uid) off an owner's lists for races that have not started, and so the owner has to confirm
     * those lists again. With $bid only lists of that boat, with $eid only that entry's list. Gives the lists they came
     * off that still matter, because the boat is entered and the race is on: the race of each, and whether they were its
     * Person In Charge. They come off the drafts as well, and a list with 'draft' is one that was never confirmed.
     */
    private function takeOff(
        int $rev,
        string $owner,
        string $uid,
        string $who,
        string $msg,
        ?string $bid = null,
        ?string $eid = null,
    ): array {
        $out = [];
        foreach ($this->lists($owner) as $id => $crewList) {
            $race = $this->doc('races', $crewList->raceId);
            $left = array_values(array_filter($crewList->people, fn($person) => $person->uid !== $uid));
            if (
                count($left) === count($crewList->people) ||
                ($bid !== null && $crewList->bid !== $bid) ||
                ($eid !== null && $crewList->eid !== $eid) ||
                $this->started($race)
            ) {
                continue;
            }
            $names = array_column($crewList->people, 'name', 'uid');
            $crewList->off = [...$crewList->off ?? [], $names[$uid]];
            $crewList->people = $left;
            $crewList->confirmed = false;
            $wasPic = ($crewList->pic ?? '') === $uid;
            if ($wasPic) {
                // the owner has to name someone else
                unset($crewList->pic);
            }
            $this->saveList($rev, $id, $crewList, $who, $msg);
            $entry = $this->doc('portal', $owner)->entries->{$crewList->eid} ?? null;
            if (($race->status ?? '') !== 'cancelled' && !($entry->withdrawn ?? true)) {
                $out[$crewList->eid] = ['race' => $race, 'pic' => $wasPic, 'draft' => false];
            }
        }
        return array_values($out + $this->takeOffDrafts($rev, $owner, $uid, $bid, $eid));
    }

    /**
     * The crew of one boat as its owner and crew manager see them: each person's name, whether their details are
     * complete, and the numbers of their beacons. Invitations not accepted yet are in it too.
     */
    private function crewMembers(string $owner, string $bid): array
    {
        $manager = $this->managerOf($owner, $bid);
        $out = [];
        foreach (
            $this->q('SELECT * FROM {crew} WHERE owner = ? AND bid = ? ORDER BY name', [$owner, $bid])
            as $member
        ) {
            $out[] = $member['joined']
                ? [
                        'id' => $member['id'],
                        'name' => $this->personName($member['user_id']),
                        'joined' => true,
                        'ready' => self::ready($this->profile($member['user_id'])),
                        'manager' => $member['user_id'] === $manager,
                    ] + $this->devices($member['user_id'])
                : [
                    'id' => $member['id'],
                    'name' => $member['name'],
                    'email' => $member['email'],
                    'joined' => false,
                    'declined' => $member['hash'] === self::DECLINED,
                    'expired' => $member['expires'] < $this->now(),
                ];
        }
        return $out;
    }

    /**
     * The crew lists of one owner's entries, by entry id, as the owner's and the crew manager's pages get them. People
     * go by their id in the boat's crew, and the owner by 'me'.
     */
    private function listsFor(string $owner): array
    {
        $ids = []; // for each boat: account => id in the crew
        foreach ($this->q("SELECT * FROM {crew} WHERE owner = ? AND user_id <> ''", [$owner]) as $member) {
            $ids[$member['bid']][$member['user_id']] = $member['id'];
        }
        $out = [];
        foreach ($this->lists($owner) as $crewList) {
            $idOf = fn(string $uid): string => $uid === $owner ? 'me' : $ids[$crewList->bid][$uid] ?? '';
            $out[$crewList->eid] = [
                'at' => $crewList->at,
                'confirmed' => $crewList->confirmed,
                'off' => $crewList->off ?? [],
                'two' => (bool) ($crewList->two ?? false),
                'pic' => isset($crewList->pic) ? $idOf($crewList->pic) : '',
                'people' => array_map(
                    fn($person) => [
                        'id' => $idOf($person->uid),
                        'name' => $person->name,
                        'ready' => self::ready($this->profile($person->uid)),
                    ],
                    $crewList->people,
                ),
            ];
        }
        return $out;
    }

    /**
     * What one person may know about crew, for their own pages: their boats' crews and lists, the boats they sail
     * on, and invitations waiting for them. host/crew.js describes the parts.
     */
    public function crewView(array $user): array
    {
        $this->crewTable();
        $myId = $user['id'];
        $out = [
            'ready' => self::ready($this->profile($myId)),
            'boats' => new stdClass(),
            'aboard' => [],
            'invites' => [],
        ];
        // the crews of my boats
        foreach ($this->q('SELECT DISTINCT bid FROM {crew} WHERE owner = ?', [$myId])->fetchAll(App::COLUMN) as $bid) {
            $out['boats']->$bid = $this->crewMembers($myId, (string) $bid);
        }
        // the crew lists of my entries
        $out['lists'] = (object) $this->listsFor($myId);
        $out['drafts'] = (object) $this->draftsFor($myId);
        // the boats I am crew on, and the races I am listed for
        foreach ($this->q('SELECT * FROM {crew} WHERE user_id = ?', [$myId]) as $member) {
            $boat = $this->doc('portal', $member['owner'])->boats->{$member['bid']} ?? null;
            $races = [];
            foreach ($this->lists($member['owner']) as $crewList) {
                $entry = $this->doc('portal', $member['owner'])->entries->{$crewList->eid} ?? null;
                if (
                    $crewList->bid === $member['bid'] &&
                    !($entry->withdrawn ?? true) &&
                    in_array($myId, array_column($crewList->people, 'uid'), true)
                ) {
                    $races[] = [
                        'eid' => $crewList->eid,
                        'raceId' => $crewList->raceId,
                        'confirmed' => $crewList->confirmed,
                        'two' => (bool) ($crewList->two ?? false),
                        'pic' => ($crewList->pic ?? '') === $myId,
                    ];
                }
            }
            $out['aboard'][] = [
                'id' => $member['id'],
                'boat' => $boat->name ?? '',
                'sail' => $boat->sail ?? '',
                'skipper' => $this->personName($member['owner']),
                'manager' =>
                    ($manager = $this->managerOf($member['owner'], $member['bid'])) === ''
                        ? ''
                        : $this->personName($manager),
                'races' => [...$races, ...$this->draftRaces($member['owner'], $member['bid'], $myId)],
            ];
        }
        foreach (
            // invitations to my own email address that I have not answered
            $this->q("SELECT * FROM {crew} WHERE user_id = '' AND email = ? AND expires > ? AND owner <> ?", [
                $user['email'],
                $this->now(),
                $myId,
            ])
            as $member
        ) {
            $out['invites'][] = $this->inviteText($member);
        }
        return $out;
    }

    /** What an invited person is shown before they accept: the boat and its owner, nothing more. */
    private function inviteText(array $member): array
    {
        return [
            'id' => $member['id'],
            'boat' => $this->doc('portal', $member['owner'])->boats->{$member['bid']}->name ?? '',
            'skipper' => $this->personName($member['owner']),
        ];
    }

    /** The invitation a link token belongs to, if it is unused and has not expired. */
    private function byToken(string $token): array
    {
        $member =
            $token === ''
                ? null
                : $this->q("SELECT * FROM {crew} WHERE hash = ? AND user_id = '' AND expires > ?", [
                    hash('sha256', $token),
                    $this->now(),
                ])->fetch();
        return $member ?: throw new Refused('link', 400, self::INVITE_GONE);
    }

    /** Who is inviting, for someone who holds the link and may not have an account yet. */
    public function crewPeek(string $token): array
    {
        $this->crewTable();
        return $this->inviteText($this->byToken($token));
    }

    /**
     * Who can be on a boat's crew list: the owner ('me') and everyone who has joined its crew, with their account
     * ids. putList() uses it for everybody. Only the race office's page gets it, because of the account ids.
     */
    public function crewOf(string $owner, string $bid): array
    {
        $this->crewTable();
        $out = [['id' => 'me', 'uid' => $owner, 'name' => $this->personName($owner)]];
        foreach (
            $this->q("SELECT * FROM {crew} WHERE owner = ? AND bid = ? AND user_id <> '' ORDER BY name", [$owner, $bid])
            as $member
        ) {
            $out[] = [
                'id' => $member['id'],
                'uid' => $member['user_id'],
                'name' => $this->personName($member['user_id']),
            ];
        }
        return $out;
    }

    /** Everything a page can do with crews. $input->do says what, and each has a method below. */
    public function crewDo(array $user, stdClass $input): array
    {
        $this->crewTable();
        $text = fn(string $name): string => self::word($input->$name ?? null);
        return match ($text('do')) {
            'invite' => $this->crewInvite($user, $text),
            'link' => $this->crewLink($user, $text('id')),
            'manager' => $this->managerName($user, $text('id')),
            'nomanager' => $this->managerEnd($user, $text('owner'), $text('bid')),
            'enter' => $this->managerEnter($user, $text('owner'), $text('bid'), $input),
            'cert' => $this->managerCert($user, $text('owner'), $text('eid'), $text('v')),
            'join' => $this->crewJoin($user, $text),
            'decline' => $this->crewDecline($this->invitationFor($user, $text)),
            'leave' => $this->crewLeave($user, $text('id')),
            'off' => $this->crewOff($user, $text('id'), $text('eid')),
            // two is null when the page did not say, which leaves it as it was
            'list' => $this->listConfirm(
                $input,
                $user,
                $text('owner'),
                $text('eid'),
                $input->people ?? null,
                $text('pic'),
                isset($input->two) ? (bool) $input->two : null,
                ($input->mail ?? false) === true,
            ),
            'draft' => $this->draftSave(
                $input,
                $user,
                $text('owner'),
                $text('eid'),
                $input->people ?? null,
                $text('pic'),
                ($input->two ?? false) === true,
                ($input->mail ?? false) === true,
            ),
            default => throw new Refused('invalid_argument'),
        };
    }

    /**
     * An owner or crew manager invites somebody to a boat's crew, by name and perhaps email address. Gives the link to
     * send. At most 60 invitations a day. Fewer are emailed, see limitInviteMail().
     */
    private function crewInvite(array $user, callable $text): array
    {
        $myId = $user['id'];
        $bid = $text('bid');
        $owner = $this->forBoat($user, $text('owner'), $bid);
        $boat = $this->boatOf($owner, $bid);
        $name = mb_substr(preg_replace('/\s+/u', ' ', $text('name')), 0, 120);
        $email = $text('email') === '' ? '' : self::email($text('email'));
        if ($name === '') {
            throw new Refused('name', 400, 'Give their name.');
        }
        $this->limit("invite $myId", 60, 86400);
        if ($this->q('SELECT COUNT(*) FROM {crew} WHERE owner = ? AND bid = ?', [$owner, $bid])->fetchColumn() >= 100) {
            throw new Refused('crew', 400, 'This boat has too many people. Remove some first.');
        }
        if (
            $email !== '' &&
            $this->q("SELECT id FROM {crew} WHERE owner = ? AND bid = ? AND email = ? AND user_id = ''", [
                $owner,
                $bid,
                $email,
            ])->fetch()
        ) {
            throw new Refused('crew', 400, 'That address already has an invitation. Copy a new link for it instead.');
        }
        $id = 'c' . bin2hex(random_bytes(8));
        $this->q('INSERT INTO {crew} (id, owner, bid, name, email) VALUES (?, ?, ?, ?, ?)', [
            $id,
            $owner,
            $bid,
            $name,
            $email,
        ]);
        return $this->invite($id, $user, (string) ($boat->name ?? ''), true);
    }

    /** Makes a new link for an invitation that was not used yet, for the owner or crew manager. The old one stops working. */
    private function crewLink(array $user, string $id): array
    {
        $member = $this->crewRow($id);
        $owner = $this->forBoat($user, $member['owner'], $member['bid']);
        if ($member['user_id'] !== '') {
            throw new Refused('crew', 404, 'That invitation has already been used.');
        }
        return $this->invite($member['id'], $user, (string) ($this->boatOf($owner, $member['bid'])->name ?? ''), false);
    }

    /**
     * The invitation somebody answers: by the link's token, or by its id when it was made for the email address of
     * their own account. Refuses one that was used, declined or has run out.
     */
    private function invitationFor(array $user, callable $text): array
    {
        if ($text('token') !== '') {
            return $this->byToken($text('token'));
        }
        $member = $this->crewRow($text('id'));
        if ($member['user_id'] !== '' || $member['expires'] <= $this->now() || $member['email'] !== $user['email']) {
            throw new Refused('link', 400, self::INVITE_GONE);
        }
        return $member;
    }

    /** Declines an invitation for somebody who holds its link and may have no account. */
    public function crewDeclineLink(string $token): array
    {
        $this->crewTable();
        return $this->crewDecline($this->byToken($token));
    }

    /**
     * Records that an invitation was declined: its link stops working, and the boat's crew shows it. The owner or crew
     * manager can make a new link, or remove the person. Says whether the owner was emailed.
     */
    private function crewDecline(array $member): array
    {
        $isFirst = $this->change(
            fn(): bool => $this->q(
                "UPDATE {crew} SET hash = ?, expires = ? WHERE id = ? AND user_id = '' AND hash = ?",
                [self::DECLINED, $this->now(), $member['id'], $member['hash']],
            )->rowCount() > 0,
        );
        return ['told' => $isFirst && $this->mailDeclined($member)];
    }

    /**
     * Somebody accepts an invitation, with the link's token, or by the invitation's id when it was made for the
     * email address of their own account. The row is theirs from then on. Any other invitation to the same boat
     * for their email address goes. Somebody who is in the crew already uses nothing up: a link without an address may
     * have been meant for another person.
     */
    private function crewJoin(array $user, callable $text): array
    {
        $myId = $user['id'];
        return $this->change(function () use ($text, $user, $myId) {
            $member = $this->invitationFor($user, $text);
            if ($member['owner'] === $myId) {
                throw new Refused('crew', 400, 'This is your own boat. Send the link to the person you invited.');
            }
            $boat = [$member['owner'], $member['bid']];
            $joined = $this->q('SELECT id FROM {crew} WHERE owner = ? AND bid = ? AND user_id = ?', [...$boat, $myId]);
            $already = (bool) $joined->fetch();
            if ($user['email'] !== '') {
                $this->q("DELETE FROM {crew} WHERE owner = ? AND bid = ? AND email = ? AND user_id = '' AND id <> ?", [
                    ...$boat,
                    $user['email'],
                    $already ? '' : $member['id'],
                ]);
            }
            if ($already) {
                return [];
            }
            $this->q(
                "UPDATE {crew} SET user_id = ?, name = ?, email = '', hash = '', expires = 0, joined = ? WHERE id = ?",
                [$myId, $user['name'], $this->now(), $member['id']],
            );
            return [];
        });
    }

    /**
     * Takes somebody out of a boat's crew. Either they leave, or the owner or crew manager removes them. Also takes back an
     * invitation that was not used. Somebody who leaves by themselves is told whether the owner was emailed.
     */
    private function crewLeave(array $user, string $id): array
    {
        $myId = $user['id'];
        [$member, $lists] = $this->change(function (int $rev) use ($id, $myId) {
            $member = $this->crewRow($id);
            if (
                !in_array($myId, [$member['owner'], $member['user_id']], true) &&
                $this->managerOf($member['owner'], $member['bid']) !== $myId
            ) {
                throw new Refused('crew', 404, 'That person is no longer on this list.');
            }
            $lists = [];
            if ($member['user_id'] !== '') {
                $name = $this->personName($member['user_id']);
                $lists = $this->takeOff(
                    $rev,
                    $member['owner'],
                    $member['user_id'],
                    $this->personName($myId),
                    $member['user_id'] === $myId ? "$name left the boat's crew" : "$name removed from the boat's crew",
                    $member['bid'],
                );
                $this->managerLeft($rev, $member['owner'], $member['bid'], $member['user_id']);
            }
            $this->q('DELETE FROM {crew} WHERE id = ?', [$member['id']]);
            return [$member, $lists];
        });
        return ['told' => $member['user_id'] === $myId && $this->mailDropout($member, $lists, true)];
    }

    /**
     * A crew member says they are not sailing in one race. They stay in the boat's crew. They are told whether the owner
     * was emailed.
     */
    private function crewOff(array $user, string $id, string $eid): array
    {
        $myId = $user['id'];
        [$member, $lists] = $this->change(function (int $rev) use ($id, $eid, $myId) {
            $member = $this->crewRow($id);
            if ($member['user_id'] !== $myId) {
                throw new Refused('crew', 404, 'That person is no longer on this list.');
            }
            $key = "{$member['owner']}~$eid";
            $crewList = $this->doc('crewlists', $key) ?? $this->doc('crewdrafts', $key);
            if (!$crewList || $this->started($this->doc('races', $crewList->raceId))) {
                throw new Refused('closed', 400, 'The race has started. Contact the race office.');
            }
            $name = $this->personName($myId);
            $lists = $this->takeOff(
                $rev,
                $member['owner'],
                $myId,
                $name,
                "$name said they are not sailing",
                $member['bid'],
                $eid,
            );
            return [$member, $lists];
        });
        // Nothing to tell when they were off the list already, as after a second press.
        return ['told' => $lists && $this->mailDropout($member, $lists, false)];
    }

    /**
     * Gives a row in {crew} a new link, which works once and for 60 days, and emails it when $mail is true and the
     * site can send mail. Only a fingerprint of the token is stored, so a copy of the database holds no usable
     * invitations.
     */
    private function invite(string $id, array $user, string $boat, bool $mail): array
    {
        $token = bin2hex(random_bytes(32));
        $this->q('UPDATE {crew} SET hash = ?, expires = ? WHERE id = ?', [
            hash('sha256', $token),
            $this->now() + self::INVITE_DAYS * 86400000,
            $id,
        ]);
        $url = $this->page("invite=$token");
        $member = $this->crewRow($id);
        $can = $mail && $member['email'] !== '' && filter_var($this->config['mail_from'] ?? '', FILTER_VALIDATE_EMAIL);
        if ($can) {
            try {
                $this->limitInviteMail($user['id'], $member['email']);
                $by = $this->emailName($user['id']);
                $boat = self::nameInEmail($boat);
                $name = self::nameInEmail($member['name']);
                $can = $this->mail(
                    $member['email'],
                    'Invitation to join a crew for ISORA racing',
                    "Hello $name,\n\n$by has invited you to join the crew of $boat.\n\nOpen this link to join or decline. To join, you sign in with your own account, or create one, and keep your own contact details there. To decline you need no account.\n\n$url\n\nIf you do not know this person, ignore this email.\n",
                );
            } catch (Refused) {
                $can = false;
            }
        }
        return ['link' => $url, 'mailed' => (bool) $can];
    }

    /**
     * Limits how many invitations are emailed in a day: by one person, fewer while their account is new, and by
     * everybody together. The last is counted only when the others allow the email. Over a limit the owner still gets
     * the link, to send it themselves.
     */
    private function limitInviteMail(string $uid, string $email): void
    {
        $isNew = $this->now() - ($this->userById($uid)['created'] ?? 0) < self::NEW_ACCOUNT_DAYS * 86400000;
        $this->limit("invite mail $uid", $isNew ? self::INVITE_MAILS_NEW : self::INVITE_MAILS, 86400);
        $this->limit("mail $email", 5, 3600);
        $this->limit('invite mail everybody', self::INVITE_MAILS_ALL, 86400);
    }

    /** Whether a boat's crew list for one race says it sails double-handed. */
    protected function isDoubleHanded(?stdClass $entry): bool
    {
        return isset($entry->portal->uid) &&
            ($this->doc('crewlists', "{$entry->portal->uid}~" . ($entry->portal->eid ?? ''))->two ?? false) === true;
    }

    /** Who is in charge of a boat for one race: the person named on its crew list, otherwise the owner. */
    protected function picOf(string $owner, string $eid): string
    {
        $pic = $this->doc('crewlists', "$owner~$eid")->pic ?? '';
        return is_string($pic) && $pic !== '' ? $pic : $owner;
    }

    /**
     * Refuses a crew list form that was opened before the list or its draft changed, for example because somebody dropped
     * out: saving it would put them back on. $key is the list's record id. $input->seenList and $input->seenDraft are the
     * times (`at`) of the two as the form showed them, 0 for one that was not there. One that is left out is not checked:
     * the race office does not see drafts, and a script need not send either.
     */
    private function refuseOldForm(string $key, stdClass $input): void
    {
        $crewList = $this->doc('crewlists', $key);
        $draft = $this->doc('crewdrafts', $key);
        $isListOld = isset($input->seenList) && $input->seenList !== ($crewList->at ?? 0);
        $isDraftOld = isset($input->seenDraft) && $input->seenDraft !== ($draft->at ?? 0);
        if ($isListOld || $isDraftOld) {
            $names = array_unique([...$crewList->off ?? [], ...$draft->off ?? []]);
            throw new Refused(
                'dealt',
                409,
                'This crew list has changed since you opened it, so nothing was saved. ' .
                    ($names ? 'No longer sailing: ' . implode(', ', $names) . '. ' : '') .
                    'Close this and open it again to see the list as it is now.',
            );
        }
    }

    /**
     * Confirms a crew list, and with $mail emails those whom it changes something for: people added or taken off, a new
     * Person In Charge, and people who only know the draft. Gives how many were emailed and how many could not be. $input is
     * all that the page sent, for refuseOldForm().
     */
    private function listConfirm(
        stdClass $input,
        array $user,
        string $owner,
        string $eid,
        mixed $ids,
        string $pic,
        ?bool $two,
        bool $mail,
    ): array {
        $key = ($owner ?: $user['id']) . "~$eid";
        [$was, $crewList, $told] = $this->change(function (int $rev) use (
            $input,
            $user,
            $owner,
            $eid,
            $ids,
            $pic,
            $two,
            $key,
        ) {
            $this->refuseOldForm($key, $input);
            $was = $this->doc('crewlists', $key);
            $told = $this->doc('crewdrafts', $key)->told ?? [];
            $crewList = $this->putList($rev, $user, $owner, $eid, $ids, $pic, $two);
            $this->store($rev, 'crewdrafts', $key, null);
            return [$was, $crewList, $told];
        });
        if (!$mail) {
            return ['mailed' => 0, 'missed' => 0];
        }
        $on = array_column($crewList->people, 'uid');
        $before = array_column($was->people ?? [], 'uid');
        $news =
            array_fill_keys([...array_diff($on, $before), ...array_intersect($on, $told)], 'on') +
            array_fill_keys(array_diff([...$before, ...$told], $on), 'off') +
            ($was && ($was->pic ?? '') !== $crewList->pic ? [$crewList->pic => 'pic'] : []);
        $sent = $this->mailCrew($user, $crewList, $news);
        return ['mailed' => count($sent), 'missed' => $this->missed($news, $user, $crewList->owner, $sent)];
    }

    /**
     * An owner's entry whose crew list this person may change now, or a refusal. An owner and their crew manager may until
     * the start, the race office ($office) also after it.
     */
    private function listEntry(array $user, string $owner, string $eid, bool $office): stdClass
    {
        $entry = $this->doc('portal', $owner)->entries->$eid ?? null;
        if (!($entry instanceof stdClass) || ($entry->withdrawn ?? false)) {
            throw new Refused('entry', 404, 'That entry has been withdrawn.');
        }
        if ($office) {
            return $entry;
        }
        $this->forBoat($user, $owner, $entry->bid);
        if ($this->started($this->doc('races', $entry->raceId))) {
            throw new Refused(
                'closed',
                400,
                'The race has started, so only the race office can change this list. Contact them now if it is wrong.',
            );
        }
        return $entry;
    }

    /**
     * The people whom a page chose, as account => { uid, name }. Only the owner and people who have joined this boat's crew
     * can be on a list.
     */
    private function listPeople(string $owner, string $bid, mixed $ids): array
    {
        $known = array_column($this->crewOf($owner, $bid), null, 'id');
        $people = [];
        foreach (is_array($ids) ? array_unique(array_filter($ids, 'is_string')) : [] as $id) {
            $member =
                $known[$id] ??
                throw new Refused('crew', 400, 'Someone on this list has left the crew. Close this and open it again.');
            $people[$member['uid']] = (object) ['uid' => $member['uid'], 'name' => $member['name']];
        }
        if (!$people) {
            throw new Refused('crew', 400, 'Choose who is sailing.');
        }
        return $people;
    }

    /**
     * Saves who is sailing in one race: the people, the Person In Charge and whether the boat sails double-handed.
     * Used by the owner, by their crew manager, and by the race office for any boat. The last two name the $owner.
     *
     * $ids are the people as the page knows them ('me' or a {crew} id), $pic one of those, and $two null when the
     * page did not say. Gives the list as saved.
     */
    private function putList(
        int $rev,
        array $user,
        string $owner,
        string $eid,
        mixed $ids,
        string $pic = '',
        ?bool $two = null,
    ): stdClass {
        $owner = $owner ?: $user['id'];
        $bid = $this->doc('portal', $owner)->entries->$eid->bid ?? '';
        $manager = $owner !== $user['id'] && $this->managerOf($owner, $bid) === $user['id'];
        $office = !$manager && $user['role'] === 'admin' && $owner !== $user['id'];
        $entry = $this->listEntry($user, $owner, $eid, $office);
        $people = $this->listPeople($owner, $entry->bid, $ids);
        $known = array_column($this->crewOf($owner, $entry->bid), null, 'id');
        $key = "$owner~$eid";
        $was = $this->doc('crewlists', $key);
        // What changed, for the list's history.
        $old = array_column($was->people ?? [], 'name', 'uid');
        $new = array_column($people, 'name', 'uid');
        $diff = array_filter([
            ($added = array_diff_key($new, $old)) ? 'added ' . implode(', ', $added) : '',
            ($removed = array_diff_key($old, $new)) ? 'removed ' . implode(', ', $removed) : '',
        ]);
        $crewList =
            $was ?? (object) ['owner' => $owner, 'eid' => $eid, 'raceId' => $entry->raceId, 'bid' => $entry->bid];
        $crewList->people = array_values($people);
        $crewList->confirmed = true;
        $crewList->off = [];
        // Sailing double-handed is said for each race, and then two people is the most the list can hold. Nobody
        // is dropped for the owner.
        $two = $two ?? (bool) ($crewList->two ?? false);
        if ($two && count($people) > 2) {
            throw new Refused(
                'two',
                400,
                'A boat sailing double-handed has two people aboard. Untick it, or choose the two who are sailing.',
            );
        }
        if ($two !== (bool) ($crewList->two ?? false)) {
            $diff[] = $two ? 'Sailing double-handed' : 'No longer double-handed';
        }
        $crewList->two = $two;
        $picUid = $this->choosePic($pic !== '' ? $known[$pic]['uid'] ?? '' : null, $crewList, $people, $owner);
        if (($crewList->pic ?? $owner) !== $picUid) {
            $diff[] = 'Person In Charge: ' . $people[$picUid]->name;
        }
        $crewList->pic = $picUid;
        $this->saveList(
            $rev,
            $key,
            $crewList,
            $this->personName($user['id']) . ($office ? ' (race office)' : self::asManager($user, $owner)),
            $diff ? ucfirst(implode('; ', $diff)) : 'Confirmed again, no change',
        );
        return $crewList;
    }

    /**
     * The account of the one person aboard who is in charge for the race. In this order: the one the page named
     * ($named, null when it named nobody); the one named before, if still aboard; the owner, if aboard; the only person
     * aboard. Otherwise the page has to say. $people are those aboard, by account.
     */
    private function choosePic(?string $named, stdClass $crewList, array $people, string $owner): string
    {
        $before = $crewList->pic ?? '';
        $pic = match (true) {
            $named !== null => $named,
            isset($people[$before]) => $before,
            isset($people[$owner]) => $owner,
            count($people) === 1 => (string) array_key_first($people),
            default => '',
        };
        if ($pic === '' || !isset($people[$pic])) {
            throw new Refused('pic', 400, 'Choose the Person In Charge from the people on the list.');
        }
        return $pic;
    }

    /**
     * Somebody's account is going: their invitations and places go with it, and so do their Crew Match listings and
     * photos. Their boats' crew lists and race day records go too, but not before two weeks after the race: while a race
     * is on, the race office has to know who is aboard and how it ended (clearLeftRecords in details.php).
     */
    protected function crewForget(string $uid): void
    {
        $this->crewTable();
        $name = $this->personName($uid);
        $owners = $this->q('SELECT DISTINCT owner FROM {crew} WHERE user_id = ?', [$uid])->fetchAll(App::COLUMN);
        $this->change(function (int $rev) use ($uid, $owners, $name) {
            foreach ($owners as $owner) {
                $this->takeOff($rev, $owner, $uid, 'Race office', "$name's account was deleted");
            }
            $this->clearRaceRecords($rev, fn(string $owner) => $owner === $uid);
            $this->q('DELETE FROM {crew} WHERE owner = ? OR user_id = ?', [$uid, $uid]);
            $this->managerForget($rev, $uid);
            $this->draftForget($rev, $uid);
            $this->finderForget($rev, $uid);
            $this->photoForget($rev, $uid);
        });
    }
}
