<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use DateTimeImmutable;
use DateTimeZone;
use PDOException;
use stdClass;

/**
 * Crew: people with their own accounts, invited to a boat by its skipper, then named for each race.
 * A crew member's details live only in their own portal record. The skipper is told whether they are
 * complete, never what they are. The race office reads them there.
 */
trait Crew
{
    private const INVITE_DAYS = 60;

    /**
     * Makes the crew table the first time it is needed, so an older install gains it without a separate update
     * step.
     */
    private function crewTable(): void
    {
        if ($this->q("SELECT v FROM {meta} WHERE k = 'crew'")->fetch()) {
            return;
        }
        $table = str_starts_with($this->config['dsn'], 'mysql')
            ? ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin'
            : '';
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
            )$table",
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

    /** The same rule as Rules.crewReady in lib.js. */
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

    /** From the start only the race office may change a list. A race with no time set stays open all day. */
    private function started(?stdClass $race): bool
    {
        if (!$race || !preg_match('/^\d{4}-\d\d-\d\d$/', (string) ($race->date ?? ''))) {
            return true;
        }
        $time = preg_match('/^\d\d:\d\d$/', (string) ($race->time ?? '')) ? $race->time : '23:59';
        return $this->now() >=
            (new DateTimeImmutable("{$race->date} $time", new DateTimeZone('Europe/Dublin')))->getTimestamp() * 1000;
    }

    /** One row of a boat's crew, or a refusal if it has gone. */
    private function crewRow(string $id): array
    {
        return $this->q('SELECT * FROM {crew} WHERE id = ?', [$id])->fetch() ?:
            throw new Refused('crew', 404, 'That person is no longer on this list.');
    }

    /** Lists as this skipper's boats have them: id => document. */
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

    /** Stores a crew list with a line in its history saying who changed what. The history keeps its last 60 lines. */
    private function saveList(int $rev, string $id, stdClass $crewList, string $who, string $msg): void
    {
        $crewList->at = $this->now();
        $crewList->log = array_slice(
            [...$crewList->log ?? [], (object) ['at' => $crewList->at, 'who' => $who, 'msg' => $msg]],
            -60,
        );
        $this->store(
            $rev,
            'crewlists',
            $id,
            json_encode($crewList, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR),
        );
    }

    /** Takes someone off lists for races that have not started. The skipper then has to confirm those again. */
    private function takeOff(
        int $rev,
        string $owner,
        string $uid,
        string $who,
        string $msg,
        ?string $bid = null,
        ?string $eid = null,
    ): void {
        foreach ($this->lists($owner) as $id => $crewList) {
            $left = array_values(array_filter($crewList->people, fn($person) => $person->uid !== $uid));
            if (
                count($left) === count($crewList->people) ||
                ($bid !== null && $crewList->bid !== $bid) ||
                ($eid !== null && $crewList->eid !== $eid) ||
                $this->started($this->doc('races', $crewList->raceId))
            ) {
                continue;
            }
            $crewList->people = $left;
            $crewList->confirmed = false;
            if (($crewList->pic ?? '') === $uid) {
                // the owner has to name someone else
                unset($crewList->pic);
            }
            $this->saveList($rev, $id, $crewList, $who, $msg);
        }
    }

    /** What one person may know: their own boats' crew and lists, and the boats they sail on. */
    public function crewView(array $user): array
    {
        $this->crewTable();
        $myId = $user['id'];
        $mine = $this->doc('portal', $myId);
        $out = [
            'ready' => self::ready($this->profile($myId)),
            'boats' => new stdClass(),
            'lists' => new stdClass(),
            'aboard' => [],
            'invites' => [],
        ];
        $row = []; // user id => the id the skipper knows them by, for each boat
        foreach ($this->q('SELECT * FROM {crew} WHERE owner = ? ORDER BY name', [$myId]) as $member) {
            $bid = $member['bid'];
            $row[$bid][$member['user_id']] = $member['id'];
            $out['boats']->$bid[] = $member['joined']
                ? [
                        'id' => $member['id'],
                        'name' => $this->personName($member['user_id']),
                        'joined' => true,
                        'ready' => self::ready($this->profile($member['user_id'])),
                    ] + $this->devices($member['user_id'])
                : [
                    'id' => $member['id'],
                    'name' => $member['name'],
                    'email' => $member['email'],
                    'joined' => false,
                    'expired' => $member['expires'] < $this->now(),
                ];
        }
        foreach ($this->lists($myId) as $crewList) {
            $out['lists']->{$crewList->eid} = [
                'at' => $crewList->at,
                'confirmed' => $crewList->confirmed,
                'two' => (bool) ($crewList->two ?? false),
                'pic' => !isset($crewList->pic)
                    ? ''
                    : ($crewList->pic === $myId
                        ? 'me'
                        : $row[$crewList->bid][$crewList->pic] ?? ''),
                'people' => array_map(
                    fn($person) => [
                        'id' => $person->uid === $myId ? 'me' : $row[$crewList->bid][$person->uid] ?? '',
                        'name' => $person->name,
                        'ready' => self::ready($this->profile($person->uid)),
                    ],
                    $crewList->people,
                ),
            ];
        }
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
                'races' => $races,
            ];
        }
        foreach (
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
        return $member ?:
            throw new Refused(
                'link',
                400,
                'That invitation has been used, removed or has run out. Ask the boat’s owner for a new one.',
            );
    }

    /** Who is inviting, for someone who holds the link and may not have an account yet. */
    public function crewPeek(string $token): array
    {
        $this->crewTable();
        return $this->inviteText($this->byToken($token));
    }

    /** The people a list can be made from, for the race office. */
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

    /** Everything that changes crew. $input is what the browser sent. */
    public function crewDo(array $user, stdClass $input): array
    {
        $this->crewTable();
        $myId = $user['id'];
        $text = fn(string $name): string => self::word($input->$name ?? null);
        switch ($text('do')) {
            case 'invite':
                $bid = $text('bid');
                $boat = $this->boatOf($myId, $bid);
                $name = mb_substr(preg_replace('/\s+/u', ' ', $text('name')), 0, 120);
                $email = $text('email') === '' ? '' : self::email($text('email'));
                if ($name === '') {
                    throw new Refused('name', 400, 'Give their name.');
                }
                $this->limit("invite $myId", 60, 86400);
                if (
                    $this->q('SELECT COUNT(*) FROM {crew} WHERE owner = ? AND bid = ?', [$myId, $bid])->fetchColumn() >=
                    100
                ) {
                    throw new Refused('crew', 400, 'This boat has too many people. Remove some first.');
                }
                if (
                    $email !== '' &&
                    $this->q("SELECT id FROM {crew} WHERE owner = ? AND bid = ? AND email = ? AND user_id = ''", [
                        $myId,
                        $bid,
                        $email,
                    ])->fetch()
                ) {
                    throw new Refused(
                        'crew',
                        400,
                        'That address already has an invitation. Copy a new link for it instead.',
                    );
                }
                $id = 'c' . bin2hex(random_bytes(8));
                $this->q('INSERT INTO {crew} (id, owner, bid, name, email) VALUES (?, ?, ?, ?, ?)', [
                    $id,
                    $myId,
                    $bid,
                    $name,
                    $email,
                ]);
                return $this->invite($id, $user, (string) ($boat->name ?? ''), true);
            case 'link':
                $member = $this->crewRow($text('id'));
                if ($member['owner'] !== $myId || $member['user_id'] !== '') {
                    throw new Refused('crew', 404, 'That invitation has already been used.');
                }
                return $this->invite(
                    $member['id'],
                    $user,
                    (string) ($this->boatOf($myId, $member['bid'])->name ?? ''),
                    false,
                );
            case 'join':
                return $this->change(function () use ($text, $user, $myId) {
                    $member = $text('token') !== '' ? $this->byToken($text('token')) : $this->crewRow($text('id'));
                    if (
                        $member['user_id'] !== '' ||
                        $member['expires'] < $this->now() ||
                        ($text('token') === '' && $member['email'] !== $user['email'])
                    ) {
                        throw new Refused(
                            'link',
                            400,
                            'That invitation has been used, removed or has run out. Ask the boat’s owner for a new one.',
                        );
                    }
                    if ($member['owner'] === $myId) {
                        throw new Refused(
                            'crew',
                            400,
                            'This is your own boat. Send the link to the person you invited.',
                        );
                    }
                    if (
                        $this->q('SELECT id FROM {crew} WHERE owner = ? AND bid = ? AND user_id = ?', [
                            $member['owner'],
                            $member['bid'],
                            $myId,
                        ])->fetch()
                    ) {
                        throw new Refused('crew', 400, "You are already in this boat's crew.");
                    }
                    $this->q(
                        "UPDATE {crew} SET user_id = ?, name = ?, email = '', hash = '', expires = 0, joined = ? WHERE id = ?",
                        [$myId, $user['name'], $this->now(), $member['id']],
                    );
                    return [];
                });
            case 'leave': // by the crew member, or by the skipper removing someone
                return $this->change(function (int $rev) use ($text, $myId) {
                    $member = $this->crewRow($text('id'));
                    if ($member['owner'] !== $myId && $member['user_id'] !== $myId) {
                        throw new Refused('crew', 404, 'That person is no longer on this list.');
                    }
                    if ($member['user_id'] !== '') {
                        $name = $this->personName($member['user_id']);
                        $this->takeOff(
                            $rev,
                            $member['owner'],
                            $member['user_id'],
                            $this->personName($myId),
                            $member['user_id'] === $myId
                                ? "$name left the boat's crew"
                                : "$name removed from the boat's crew",
                            $member['bid'],
                        );
                    }
                    $this->q('DELETE FROM {crew} WHERE id = ?', [$member['id']]);
                    return [];
                });
            case 'off':
                return $this->change(function (int $rev) use ($text, $myId) {
                    $member = $this->crewRow($text('id'));
                    if ($member['user_id'] !== $myId) {
                        throw new Refused('crew', 404, 'That person is no longer on this list.');
                    }
                    $crewList = $this->doc('crewlists', $member['owner'] . '~' . $text('eid'));
                    if (!$crewList || $this->started($this->doc('races', $crewList->raceId))) {
                        throw new Refused('closed', 400, 'The race has started. Contact the race office.');
                    }
                    $name = $this->personName($myId);
                    $this->takeOff(
                        $rev,
                        $member['owner'],
                        $myId,
                        $name,
                        "$name said they are not sailing",
                        $member['bid'],
                        $text('eid'),
                    );
                    return [];
                });
            case 'list':
                return $this->change(
                    fn(int $rev) => $this->putList(
                        $rev,
                        $user,
                        $text('owner'),
                        $text('eid'),
                        $input->people ?? null,
                        $text('pic'),
                        isset($input->two) ? (bool) $input->two : null,
                    ),
                );
        }
        throw new Refused('invalid_argument');
    }

    /** Gives a crew row a fresh single-use invitation link, and emails it when asked to. */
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
                $this->limit("mail {$member['email']}", 5, 3600);
                $by = preg_replace('/\s+/u', ' ', $this->personName($user['id']));
                $boat = preg_replace('/\s+/u', ' ', $boat);
                $this->mail(
                    $member['email'],
                    'Invitation to join a crew for ISORA racing',
                    "Hello {$member['name']},\n\n$by has invited you to join the crew of $boat.\n\nOpen this link to accept. You sign in with your own account, or create one, and keep your own contact details there.\n\n$url\n\nIf you do not know this person, ignore this email.\n",
                );
            } catch (Refused) {
                $can = false;
            }
        }
        return ['link' => $url, 'mailed' => (bool) $can];
    }

    /** Whether a boat's crew list for one race says it sails double-handed. */
    protected function twoUp(?stdClass $entry): bool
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
     * Saves who is sailing in one race: the people, the Person In Charge and whether the boat sails double-
     * handed. Used by the owner, and by the race office for any boat.
     */
    private function putList(
        int $rev,
        array $user,
        string $owner,
        string $eid,
        mixed $ids,
        string $pic = '',
        ?bool $two = null,
    ): array {
        $office = $user['role'] === 'admin' && $owner !== '';
        $owner = $office ? $owner : $user['id'];
        $portal = $this->doc('portal', $owner);
        $entry = $portal->entries->$eid ?? null;
        if (!($entry instanceof stdClass) || ($entry->withdrawn ?? false)) {
            throw new Refused('entry', 404, 'That entry has been withdrawn.');
        }
        if (!$office && $this->started($this->doc('races', $entry->raceId))) {
            throw new Refused(
                'closed',
                400,
                'The race has started, so only the race office can change this list. Contact them now if it is wrong.',
            );
        }
        $known = array_column($this->crewOf($owner, $entry->bid), null, 'id');
        $key = "$owner~$eid";
        $was = $this->doc('crewlists', $key);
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
        // Sailing double-handed is said for each race, and then two people is the most the list can hold. Nobody is dropped for the owner.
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
        // One person aboard is in charge for the race: the owner unless someone else is named.
        $picUid =
            $pic !== ''
                ? $known[$pic]['uid'] ?? ''
                : (isset($people[$crewList->pic ?? ''])
                    ? $crewList->pic
                    : (isset($people[$owner])
                        ? $owner
                        : (count($people) === 1
                            ? array_key_first($people)
                            : '')));
        if ($picUid === '' || !isset($people[$picUid])) {
            throw new Refused('pic', 400, 'Choose the Person In Charge from the people on the list.');
        }
        if (($crewList->pic ?? $owner) !== $picUid) {
            $diff[] = 'Person In Charge: ' . $people[$picUid]->name;
        }
        $crewList->pic = (string) $picUid;
        $this->saveList(
            $rev,
            $key,
            $crewList,
            $this->personName($user['id']) . ($office ? ' (race office)' : ''),
            $diff ? ucfirst(implode('; ', $diff)) : 'Confirmed again, no change',
        );
        return [];
    }

    /** Someone's account is going: their invitations, places and lists go with it. */
    protected function crewForget(string $uid): void
    {
        $this->crewTable();
        $name = $this->personName($uid);
        $owners = $this->q('SELECT DISTINCT owner FROM {crew} WHERE user_id = ?', [$uid])->fetchAll(App::COLUMN);
        $this->change(function (int $rev) use ($uid, $owners, $name) {
            foreach ($owners as $owner) {
                $this->takeOff($rev, $owner, $uid, 'Race office', "$name's account was deleted");
            }
            foreach (array_keys($this->lists($uid)) as $id) {
                $this->store($rev, 'crewlists', $id, null);
            }
            foreach (
                $this->q("SELECT id FROM {docs} WHERE col = 'raceday' AND gone = 0 AND id LIKE ?", [
                    $uid . '~%',
                ])->fetchAll(App::COLUMN)
                as $id
            ) {
                $this->store($rev, 'raceday', (string) $id, null); // what they said about starting and finishing
            }
            $this->q('DELETE FROM {crew} WHERE owner = ? OR user_id = ?', [$uid, $uid]);
            $this->finderForget($rev, $uid);
            $this->photoForget($rev, $uid);
        });
    }
}
