<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use Exception;
use PDO;
use PDOException;
use PDOStatement;
use stdClass;
use Throwable;

require_once __DIR__ . '/rows.php';
require_once __DIR__ . '/crew.php';
require_once __DIR__ . '/manager.php';
require_once __DIR__ . '/pay.php';
require_once __DIR__ . '/raceday.php';
require_once __DIR__ . '/accept.php';
require_once __DIR__ . '/decide.php';
require_once __DIR__ . '/publish.php';
require_once __DIR__ . '/answers.php';
require_once __DIR__ . '/ratings.php';
require_once __DIR__ . '/finder.php';
require_once __DIR__ . '/fleetsheet.php';
require_once __DIR__ . '/photo.php';
require_once __DIR__ . '/papers.php';
require_once __DIR__ . '/safety.php';
require_once __DIR__ . '/details.php';
require_once __DIR__ . '/entrymail.php';
require_once __DIR__ . '/crewmail.php';
require_once __DIR__ . '/crewdraft.php';
require_once __DIR__ . '/guard.php';
require_once __DIR__ . '/merge.php';
require_once __DIR__ . '/results.php';
require_once __DIR__ . '/boats.php';
require_once __DIR__ . '/sent.php';

/**
 * A refusal the person is told about, such as a race that has closed. Anything else that goes wrong is a fault: it
 * goes to the server's error log, and the person only learns that something failed.
 */
final class Refused extends Exception
{
    /**
     * reason: a short word for the page's script, such as 'closed'. status: the HTTP status. text: the sentence to
     * show.
     */
    public function __construct(public string $reason, public int $status = 400, string $text = '')
    {
        parent::__construct($text ?: $reason);
    }
}

/**
 * The race desk's server: records, accounts, and who may see or change what.
 *
 * Requests come in through host/api.php, or in Joomla through ApiController.php. Those deal with signing in and
 * then call serve(). In Joomla this class is extended by JoomlaApp, which uses Joomla's database, users and mail
 * instead.
 *
 * Records ("documents") are pieces of JSON in one table, {docs}: a collection such as 'races', an id, and the body.
 * docs/RECORDS.md describes every collection. Each change gets the next number from one counter, the revision, and
 * marks its records with it. A browser says which revision it has, and is sent everything newer.
 *
 * Who may read and write what:
 * - the race office (role 'admin'): the collections in OFFICE, and also 'public', which holds what others see, but for
 *   the parts that the server writes itself (publish.php, results.php). It also reads every portal record, crew list, race day and payment. What its saves may not do is in
 *   guard.php, and what happens when two people change the same record in merge.php;
 * - everybody signed in: their own portal/<id>, checked by stamp(), and reading their own feedback/<id>;
 * - visitors: reading 'public', the published copy without contact details.
 * Crew lists, race day, payments and Crew Match are not written that way: each has methods of its own that
 * check every change.
 *
 * The rest of the server's work is in the traits, one file each in this folder. Small helpers that several of
 * them use stand in the trait that needed them first: doc(), word(), started() in crew.php, all() in pay.php,
 * keep() in accept.php, irish(), startOf(), latest(),
 * raceDayKey() and sentEntry() in raceday.php. Times are in milliseconds since 1970, and
 * a time as typed on a page is Irish time.
 */
class App
{
    use Crew;
    use Manager;
    use Pay;
    use RaceDay;
    use Accept;
    use Decide;
    use Publish;
    use Answers;
    use Ratings;
    use Finder;
    use Fleet;
    use Photo;
    use Papers;
    use Safety;
    use Details;
    use EntryMail;
    use CrewMail;
    use CrewDraft;
    use Guard;
    use Merge;
    use Results;
    use Boats;
    use Sent;

    /**
     * The largest record that can be saved, in bytes. A whole request may be hardly larger (body()), so
     * host/sync.js splits a big save into parts of 200,000.
     */
    public const MAX_DOC = 262144;
    public const COLUMN = 7; // the value of PDO::FETCH_COLUMN: under Joomla PDO may be missing, see rows.php
    /** Collections the race office works in. Nobody else can read or write them. */
    private const OFFICE = [
        'seasons',
        'races',
        'clubs',
        'boats',
        'skippers',
        'entries',
        'accounts',
        'results',
        'standings',
        'settings',
    ];

    /** How every table is made. utf8mb4_bin tells capitals and accents apart, so ids have to agree exactly. */
    private const TABLE_OPTIONS = ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin';

    /** Not set under Joomla, whose version of this class opens no connection of its own. Use q() and change(). */
    public PDO $db;
    /** What the names of this site's tables start with. */
    private string $prefix;

    /** Opens the database named in the settings. The table prefix lets several sites share one database. */
    public function __construct(public array $config)
    {
        $this->db = new PDO($config['dsn'], $config['user'] ?? null, $config['password'] ?? null, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ]);
        $this->prefix = preg_replace('/\W/', '', $config['prefix'] ?? 'racedesk_');
    }

    /** Runs one query. {name} in the SQL becomes that table's real name, with this site's prefix. */
    public function q(string $sql, array $args = []): PDOStatement|Rows
    {
        $statement = $this->db->prepare(preg_replace('/\{(\w+)\}/', $this->prefix . '$1', $sql));
        $statement->execute($args);
        return $statement;
    }

    /** The time in milliseconds, as the pages count it. */
    public function now(): int
    {
        return (int) floor(microtime(true) * 1000);
    }

    /* ---------- set-up ---------- */
    /**
     * Makes the tables:
     * - docs: every record. A deleted one stays as a row with gone = 1, so that browsers hear of it;
     * - users: accounts. epoch goes up when the password or role changes, which ends older sign-ins;
     * - tokens: links sent by email. Only a fingerprint of each token is kept;
     * - tries: when somebody tried something that is limited, see limit();
     * - meta: single numbers. rev is the newest revision. ratenext is when ratings have to be looked at next
     *   (ratings.php), and detailsnext when people may have to be reminded of their details (details.php). listsfmt is
     *   the LISTS_FORMAT the published records were last written in (publish.php). crew and pay say that those
     *   tables were made, and seeded, in Joomla only, that the starting data was loaded.
     * Crew, payments and rating lists add their own tables the first time they are needed.
     */
    public function install(): void
    {
        $this->q(
            "CREATE TABLE IF NOT EXISTS {docs} (
                col VARCHAR(20) NOT NULL,
                id VARCHAR(120) NOT NULL,
                rev BIGINT NOT NULL,
                gone SMALLINT NOT NULL DEFAULT 0,
                body MEDIUMTEXT,
                PRIMARY KEY (col, id)
            )" . App::TABLE_OPTIONS,
        );
        $this->q(
            "CREATE TABLE IF NOT EXISTS {users} (
                id VARCHAR(24) NOT NULL PRIMARY KEY,
                email VARCHAR(190) NOT NULL UNIQUE,
                name VARCHAR(190) NOT NULL,
                pass VARCHAR(255) NOT NULL,
                role VARCHAR(12) NOT NULL,
                verified SMALLINT NOT NULL DEFAULT 0,
                epoch INT NOT NULL DEFAULT 1,
                created BIGINT NOT NULL,
                seen BIGINT NOT NULL DEFAULT 0
            )" . App::TABLE_OPTIONS,
        );
        $this->q(
            "CREATE TABLE IF NOT EXISTS {tokens} (
                hash CHAR(64) NOT NULL PRIMARY KEY,
                user_id VARCHAR(24) NOT NULL,
                kind VARCHAR(8) NOT NULL,
                expires BIGINT NOT NULL
            )" . App::TABLE_OPTIONS,
        );
        $this->q('CREATE TABLE IF NOT EXISTS {tries} (k CHAR(64) NOT NULL, at BIGINT NOT NULL)' . App::TABLE_OPTIONS);
        $this->q(
            'CREATE TABLE IF NOT EXISTS {meta} (k VARCHAR(20) NOT NULL PRIMARY KEY, v BIGINT NOT NULL)' .
                App::TABLE_OPTIONS,
        );
        if (!$this->q("SELECT v FROM {meta} WHERE k = 'rev'")->fetch()) {
            $this->q("INSERT INTO {meta} (k, v) VALUES ('rev', 0)");
        }
    }

    /** True on a new site: no tables yet, or nobody with the race office role. */
    public function needsSetup(): bool
    {
        try {
            return !$this->q("SELECT id FROM {users} WHERE role = 'admin' LIMIT 1")->fetch();
        } catch (PDOException $error) {
            // Only a missing table means a new site. Anything else is a real fault.
            if (
                in_array((string) $error->getCode(), ['42S02', 'HY000'], true) &&
                preg_match("/doesn't exist|no such table/i", $error->getMessage())
            ) {
                return true;
            }
            throw $error;
        }
    }

    /**
     * First run of the version without Joomla: makes the tables, the first race office account and the starting
     * data. Needs the set-up phrase from config.php, so a stranger who finds a new site cannot claim it.
     */
    public function setup(string $key, string $name, string $email, string $pass, string $seed): array
    {
        $want = (string) ($this->config['setup_key'] ?? '');
        if (strlen($want) < 12) {
            throw new Refused(
                'setup_key',
                400,
                'Set setup_key in inc/config.php to a phrase of at least 12 characters first.',
            );
        }
        if (!$this->needsSetup()) {
            throw new Refused('done', 403, 'This site has already been set up.');
        }
        $this->install();
        $this->limit('setup', 10, 900);
        if (!hash_equals($want, $key)) {
            throw new Refused('setup_key', 403, 'That is not the set-up phrase in inc/config.php.');
        }
        $user = $this->addUser($name, $email, $pass, 'admin', 1);
        if (is_file($seed) && !$this->q('SELECT id FROM {docs} LIMIT 1')->fetch()) {
            $records = json_decode(file_get_contents($seed));
            $this->change(function (int $rev) use ($records): void {
                foreach ($records as $path => $doc) {
                    [$collection, $id] = self::split($path);
                    $this->keep($rev, $collection, $id, $doc);
                }
            });
        }
        return $user;
    }

    /* ---------- documents ---------- */
    /** A path such as "races/r12" as its collection and id, or a refusal if it is not a proper path. */
    private static function split(string $path): array
    {
        if (!preg_match('#^([a-z]{1,20})/([A-Za-z0-9_\-.~:@+]{1,120})$#', $path, $parts)) {
            throw new Refused('invalid_argument');
        }
        return [$parts[1], $parts[2]];
    }

    /**
     * Runs $work in a database transaction and hands it the next revision number. Every change to records goes
     * through here. The counter stays locked until the change is finished, so changes happen one after another, and
     * a reader can never miss one that finishes late. If anything is thrown, nothing at all is saved. What
     * visitors and owners see is brought up to date in the same transaction (publish.php).
     */
    protected function change(callable $work): mixed
    {
        $this->db->beginTransaction();
        try {
            $this->q("UPDATE {meta} SET v = v + 1 WHERE k = 'rev'");
            $rev = (int) $this->q("SELECT v FROM {meta} WHERE k = 'rev'")->fetchColumn();
            $out = $this->workAndPublish($work, $rev);
            $this->db->commit();
            return $out;
        } catch (Throwable $error) {
            $this->db->rollBack();
            throw $error;
        }
    }

    /** Writes one document at this revision. A null body marks it deleted, so other browsers learn that it went. */
    protected function store(int $rev, string $col, string $id, ?string $body): void
    {
        $this->noteChange($col, $id);
        $has = $this->q('SELECT id FROM {docs} WHERE col = ? AND id = ?', [$col, $id])->fetch();
        $gone = $body === null ? 1 : 0;
        if ($has) {
            $this->q('UPDATE {docs} SET rev = ?, gone = ?, body = ? WHERE col = ? AND id = ?', [
                $rev,
                $gone,
                $body,
                $col,
                $id,
            ]);
        } elseif (!$gone) {
            $this->q('INSERT INTO {docs} (col, id, rev, gone, body) VALUES (?, ?, ?, 0, ?)', [$col, $id, $rev, $body]);
        }
    }

    /** Writes one document in a change of its own. */
    public function put(string $path, ?string $body): void
    {
        [$collection, $id] = self::split($path);
        $this->change(fn(int $rev) => $this->store($rev, $collection, $id, $body));
    }

    /**
     * Saves the records a signed-in person sent, each with a path and either data or delete. All are saved, or
     * none. Afterwards follow() does what the change leads to, such as accepting entries.
     */
    public function write(array $user, array $list): void
    {
        $this->change(function (int $rev) use ($user, $list) {
            foreach ($list as $write) {
                if (!($write instanceof stdClass) || !is_string($write->path ?? null)) {
                    throw new Refused('invalid_argument');
                }
                $this->writeOne($rev, $user, $write);
            }
            $this->follow($rev, array_map(fn($write) => $write->path, $list));
        });
        $this->mailEntered();
    }

    /**
     * One record sent by a browser. This is where it is decided whether the person may write it. What the page
     * shows or hides is only for convenience.
     */
    private function writeOne(int $rev, array $user, stdClass $write): void
    {
        [$path, $doc, $delete] = [$write->path, $write->data ?? null, ($write->delete ?? false) === true];
        [$collection, $id] = self::split($path);
        $office = in_array($collection, [...self::OFFICE, 'public', 'feedback'], true);
        // Nobody else writes a competitor's record, but for a Person In Charge's signature (signForOwner in raceday.php)
        // and a crew manager's entries and certificate choices (saveForOwner in manager.php).
        $own = $collection === 'portal' && $id === $user['id'] && !$delete;
        if (!($office && $user['role'] === 'admin') && !$own) {
            throw new Refused('invalid_argument', 403);
        }
        if (!$delete && !($doc instanceof stdClass)) {
            throw new Refused('invalid_argument');
        }
        if (self::isServersOwn($path)) {
            return;
        }
        if (preg_match('#^public/[rs]_#', $path)) {
            // a page from before 0.27.1: results are published by resultsDo()
            throw new Refused('dealt', 409, 'The race desk has been updated. Load this page again, then try again.');
        }
        // an owner's own record is not taken as sent: see stamp()
        if ($own) {
            $was = $this->q("SELECT body FROM {docs} WHERE col = 'portal' AND id = ? AND gone = 0", [
                $id,
            ])->fetchColumn();
            $was = $was ? json_decode($was) : new stdClass();
            $doc = self::stamp($was, $doc, $this->now());
            $this->refuseHiddenRaces($was, $doc);
            $this->noteEntered($id, $was, $doc);
            // a declaration signed just now, for a race whose declarations have closed
            foreach ($doc->entries as $eid => $entry) {
                if (isset($entry->decl) && !isset($was->entries->$eid->decl)) {
                    $race = $this->doc('races', $entry->raceId);
                    if ($race && $this->signingClosed($race)) {
                        throw new Refused('closed', 400, self::SIGNING_CLOSED);
                    }
                }
            }
        } else {
            // `was` is the record as the person opened it, see merge.php
            if (!$delete && property_exists($write, 'was')) {
                $was = $write->was instanceof stdClass ? $write->was : null;
                $doc = $this->mergedWithOthers($collection, $id, $doc, $was);
            }
            $doc = $this->officeMaySave($collection, $id, $delete ? null : $doc);
        }
        $body = $delete
            ? null
            : json_encode(
                $doc,
                JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION | JSON_THROW_ON_ERROR,
            );
        if ($body !== null && strlen($body) > self::MAX_DOC) {
            throw new Refused('quota_exceeded', 413);
        }
        $this->store($rev, $collection, $id, $body);
    }

    /** The value if it is an object, otherwise an empty one: saved JSON may lack a part. */
    private static function obj(mixed $value): stdClass
    {
        return $value instanceof stdClass ? $value : new stdClass();
    }

    /** A record as text without its time stamps, to tell whether anything really changed. */
    private static function plain(stdClass $object, array $drop = ['at']): string
    {
        $fields = (array) $object;
        foreach ($drop as $name) {
            unset($fields[$name]);
        }
        ksort($fields);
        return json_encode($fields);
    }

    /**
     * Makes an owner's record from what is on file ($was) and what their browser sent ($new). A browser can send
     * anything, so:
     * - only the fields of the forms are kept, each of the right kind: see sent.php;
     * - `profile.ok`, when the details were last confirmed, is set only when the page asks for it with `true`; details
     *   that were deleted (see details.php) are not brought back by a page that still had them;
     * - every time is set by this server's clock. Certificate choices and declarations count by when they were
     *   made;
     * - a certificate choice can be added, never changed or taken away: see withNewChoices(). The rating deadline
     *   decides which one counts;
     * - a signed declaration stays as it was signed;
     * - boats and entries sent earlier do not disappear when they are left out;
     * - `hidden` and `removed`, the boats taken out of the account, are not the browser's to say (see boats.php). A
     *   removed boat is not brought back by a page that still had it, and a hidden one shows again once it is entered;
     * - an entry cannot be withdrawn, because its fee stays due. An owner who will not race says "not starting"
     *   instead.
     */
    public static function stamp(stdClass $was, stdClass $new, int $now): stdClass
    {
        $out = new stdClass();
        // their own contact details
        $sent = ($new->profile ?? null) instanceof stdClass ? $new->profile : null;
        $confirmed = ($sent->ok ?? null) === true;
        if ($sent && ($confirmed || !isset($was->cleared))) {
            $out->profile = self::cleanOwner($sent);
            $out->profile->at = $now;
            $out->profile->ok = !$confirmed && isset($was->profile) ? self::confirmedAt($was->profile) : $now;
        } elseif (isset($was->profile)) {
            $out->profile = $was->profile;
        } elseif (isset($was->cleared)) {
            $out->cleared = $was->cleared;
        }
        // the boats taken out of the account
        foreach (['hidden', 'removed'] as $field) {
            if (isset($was->$field)) {
                $out->$field = clone $was->$field;
            }
        }
        // boats: the time changes only when something on the boat did, so the race office is not asked to look at
        // it again
        $out->boats = clone self::obj($was->boats ?? null);
        foreach (self::obj($new->boats ?? null) as $key => $boat) {
            $old = $out->boats->$key ?? null;
            if (
                !($boat instanceof stdClass) ||
                isset($was->removed->$key) ||
                (!$old && !self::mayAddBoat((string) $key, $out->boats))
            ) {
                continue;
            }
            $boat = self::cleanBoat($boat);
            $boat->at = $old && self::plain(self::cleanBoat($old)) === self::plain($boat) ? $old->at : $now;
            $out->boats->$key = $boat;
        }
        // the kind of entry for each boat and season: pay per race, block entry or sponsor
        $out->cats = new stdClass();
        foreach ([$was, $new] as $src) {
            foreach (self::obj($src->cats ?? null) as $key => $value) {
                $bid = substr((string) $key, (int) strrpos((string) $key, '_') + 1); // the key is <season>_<boat>
                if (in_array($value, ['single', 'block', 'sponsor'], true) && isset($out->boats->$bid)) {
                    $out->cats->$key = $value;
                }
            }
        }
        // entries: the key always is <race>__<boat>, so a boat cannot enter a race twice
        $out->entries = clone self::obj($was->entries ?? null);
        foreach (self::obj($new->entries ?? null) as $key => $entry) {
            if (
                !($entry instanceof stdClass) ||
                !is_string($entry->raceId ?? null) ||
                !is_string($entry->bid ?? null) ||
                !isset($out->boats->{$entry->bid}) ||
                $key !== $entry->raceId . '__' . $entry->bid
            ) {
                continue;
            }
            $old = $out->entries->$key ?? null;
            if (!$old && isset($out->hidden)) {
                unset($out->hidden->{$entry->bid});
            }
            $sent = $entry;
            $entry = self::cleanEntry($sent);
            // An entry stands once made, and so does its fee: an owner who will not race says so as "not
            // starting". Only an old withdrawal is kept.
            $entry->withdrawn = $entry->withdrawn && ($old->withdrawn ?? false);
            $entry->at = $old && self::plain(self::cleanEntry($old)) === self::plain($entry) ? $old->at : $now;
            $entry->certs = self::withNewChoices($old->certs ?? null, $sent->certs ?? null, $now);
            $signature = self::line($sent->decl->name ?? null);
            if (isset($old->decl)) {
                $entry->decl = $old->decl;
            } elseif ($signature !== '') {
                $version = $sent->decl->ver ?? 1;
                $entry->decl = (object) ['name' => $signature, 'at' => $now, 'ver' => is_int($version) ? $version : 1];
            }
            // who entered the boat, if that was a crew manager, is the server's to say (managerEnter)
            if (isset($old->by)) {
                $entry->by = $old->by;
            }
            $out->entries->$key = $entry;
        }
        return $out;
    }

    /**
     * An entry's certificate choices: those on file, and after them the new ones among what the page sent, with this
     * server's time. A choice is new when it comes after as many as there are on file. It is also new when the page made
     * it later than the newest on file: the crew manager may have chosen while the owner's form was open, so that the
     * owner's page knew of fewer choices than there are.
     */
    private static function withNewChoices(mixed $onFile, mixed $sent, int $now): array
    {
        $choices = is_array($onFile) ? $onFile : [];
        $known = count($choices);
        $newest = max([0, ...array_map(fn($choice) => $choice->at ?? 0, $choices)]);
        foreach (is_array($sent) ? array_values($sent) : [] as $place => $choice) {
            $isNew = $place >= $known || ($choice->at ?? 0) > $newest;
            if ($isNew && in_array($choice->v ?? null, ['primary', 'secondary'], true)) {
                $choices[] = (object) ['v' => $choice->v, 'at' => $now];
            }
        }
        return array_slice($choices, 0, 200);
    }

    /**
     * An update of the race desk may have changed what a published entry list holds, so the lists are rewritten when
     * somebody next asks for data. If that fails, the fault goes in the error log and the person still gets an answer.
     */
    private function republishQuietly(): void
    {
        try {
            $this->republish();
        } catch (\Throwable $error) {
            error_log(
                'ISORA Race Desk: the entry lists could not be rewritten: ' .
                    $error->getMessage() .
                    ' at ' .
                    basename($error->getFile()) .
                    ':' .
                    $error->getLine(),
            );
        }
    }

    /**
     * Everything this person may read that has changed after revision $since, as JSON text: { rev, since, now,
     * lists, docs: [[collection, id, body or null]] }, lists being LISTS_FORMAT. The bodies go out as they are stored,
     * without decoding them, because this is by far the most frequent request.
     */
    public function changes(?array $user, int $since): string
    {
        $this->republishQuietly();
        $top = (int) $this->q("SELECT v FROM {meta} WHERE k = 'rev'")->fetchColumn();
        if ($since > $top) {
            $since = 0; // the database was restored from an older copy
        }
        // What this person may read, as part of the query. Crew Match messages are private, so the race office
        // does not get them here. Photos and files have addresses of their own.
        [$who, $args] = match (true) {
            ($user['role'] ?? '') === 'admin' => [
                "col NOT IN ('asks', 'seekers', 'places', 'photos', 'files', 'reminders', 'leftboats', 'crewdrafts')",
                [],
            ],
            $user !== null => ["(col = 'public' OR (col IN ('portal', 'feedback') AND id = ?))", [$user['id']]],
            default => ["col = 'public'", []],
        };
        $rows = [];
        foreach (
            $this->q("SELECT col, id, gone, body FROM {docs} WHERE rev > ? AND rev <= ? AND $who ORDER BY rev", [
                $since,
                $top,
                ...$args,
            ])
            as $row
        ) {
            if ($row['gone'] && !$since) {
                continue;
            }
            $rows[] =
                '[' .
                json_encode($row['col']) .
                ',' .
                json_encode($row['id']) .
                ',' .
                ($row['gone'] ? 'null' : $row['body']) .
                ']';
        }
        return '{"rev":' .
            $top .
            ',"since":' .
            $since .
            ',"now":' .
            $this->now() .
            ',"lists":' .
            self::LISTS_FORMAT .
            ',"docs":[' .
            implode(',', $rows) .
            ']}';
    }

    /**
     * The public records as one JSON file, for other websites and scripts. Leaves out `ref`, which says whose entry
     * it is, and entries that are not accepted yet.
     */
    public function feed(): array
    {
        $out = [
            'version' => 1,
            'generated' => gmdate('c'),
            'seasons' => [],
            'races' => [],
            'entries' => [],
            'results' => [],
            'standings' => [],
        ];
        foreach ($this->q("SELECT id, body FROM {docs} WHERE col = 'public' AND gone = 0 ORDER BY id") as $row) {
            $doc = json_decode($row['body']);
            if ($row['id'] === 'site') {
                $out['seasons'] = $doc->seasons ?? [];
                $out['races'] = $doc->races ?? [];
            } elseif (
                $kind = ['e_' => 'entries', 'r_' => 'results', 's_' => 'standings'][substr($row['id'], 0, 2)] ?? null
            ) {
                if ($kind === 'entries') {
                    // other websites get only what the race office has on file
                    $doc->items = array_values(array_filter($doc->items, fn($item) => $item->status !== 'waiting'));
                    foreach ($doc->items as $item) {
                        unset($item->ref);
                    }
                }
                $out[$kind][] = $doc;
            }
        }
        return $out;
    }

    /**
     * All that a page needs in one answer: who this is, what has changed after $since, and their crew, fees, race
     * days and Crew Match. Many web servers refuse a browser that asks several times in a second, so the app asks
     * once.
     */
    public function everything(?array $user, int $since): string
    {
        $this->republishQuietly();
        $out = [
            'me' => [
                'id' => $user['id'] ?? null,
                'name' => $user['name'] ?? null,
                'email' => $user['email'] ?? null,
                'role' => $user['role'] ?? null,
            ],
        ];
        if ($user) {
            $out += [
                'crew' => $this->crewView($user),
                'fees' => $this->payView($user),
                'day' => $this->dayView($user),
                'managed' => $this->managerView($user),
                'finder' => $this->finderView($user),
                'details' => $this->detailsView($user),
            ];
        }
        if ($this->ratingsDue() || $this->detailsDue()) {
            $out['due'] = $this->now(); // the page then asks for the work to be done, so nobody waits for it here
        }
        return substr(json_encode($out, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR), 0, -1) .
            ',"sync":' .
            $this->changes($user, $since) .
            '}';
    }

    /**
     * Everything a browser may ask for apart from signing in. $input is the body of a POST, or null for a GET.
     * A POST that says which revision the page has ("since") is answered with everything newer as well.
     */
    public function serve(?array $user, string $action, array $get, ?stdClass $input): string|array
    {
        $out = $this->reply($user, $action, $get, $input);
        if ($input && $user && is_int($input->since ?? null)) {
            return '{"all":' .
                $this->everything($user, max(0, $input->since)) .
                ',' .
                substr(json_encode($out, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR), 1);
        }
        return $out;
    }

    /**
     * Finds the method that answers an action. Without a body ($input) it is a request to read. $office guards what
     * is only for the race office.
     */
    private function reply(?array $user, string $action, array $get, ?stdClass $input): string|array
    {
        $office = ($user['role'] ?? '') === 'admin';
        if (!$input) {
            return match (true) {
                $action === 'all' => $this->everything($user, max(0, (int) ($get['since'] ?? 0))),
                $action === 'sync' => $this->changes($user, max(0, (int) ($get['since'] ?? 0))),
                $action === 'crew' && $user !== null => $this->crewView($user),
                $action === 'fees' && $user !== null => $this->payView($user),
                $action === 'pictures' => $this->photosSmall((string) ($get['ids'] ?? '')),
                $action === 'day' && $user !== null => $this->dayView($user),
                $action === 'managed' && $user !== null => $this->managerView($user),
                $action === 'finder' && $user !== null => $this->finderView($user),
                $action === 'guide' && $office => [
                    'text' => is_file(__DIR__ . '/organizer.php') ? require __DIR__ . '/organizer.php' : '',
                ],
                $action === 'safety' && $office => $this->safetyList((string) ($get['race'] ?? '')),
                $action === 'crewof' && $office => $this->crewOf(
                    (string) ($get['owner'] ?? ''),
                    (string) ($get['bid'] ?? ''),
                ),
                default => throw new Refused('not_found', 404),
            };
        }
        $text = fn(string $name): string => is_string($input->$name ?? null) ? $input->$name : '';
        if ($action === 'invited') {
            return $this->crewPeek($text('token'));
        }
        if ($action === 'uninvite') {
            // somebody who declines an invitation needs no account for that
            return $this->crewDeclineLink($text('token')) + ['ok' => true];
        }
        if ($action === 'ratings') {
            // from any page that is open when something is due
            $this->detailsQuietly();
            return $this->ratingsRun($office && ($input->now ?? false) === true) + ['ok' => true];
        }
        if (!$user) {
            throw new Refused('signed_out', 401, 'You have been signed out. Sign in again.');
        }
        if ($action === 'write') {
            $this->write($user, is_array($input->many ?? null) ? $input->many : [$input]);
            return ['ok' => true];
        }
        return match (true) {
            $action === 'crew' => $this->crewDo($user, $input) + ['ok' => true],
            $action === 'pay' => $this->payStart($user, $text('sid'), $text('bid')),
            $action === 'paid' => $this->payFinish($user, $text('order')),
            $action === 'import' && $office => $this->importResults($input) + ['ok' => true],
            $action === 'results' && $office => $this->resultsDo($input) + ['ok' => true],
            $action === 'decide' && $office => $this->decide($input) + ['ok' => true],
            $action === 'paytell' && $office => $this->payTell(($input->secure ?? false) === true) + ['ok' => true],
            $action === 'day' => $this->dayDo($user, $input) + ['ok' => true],
            $action === 'boat' => $this->boatDo($user, $input) + ['ok' => true],
            $action === 'finder' => $this->finderDo($user, $input) + ['ok' => true],
            $action === 'photo' => $this->photoPut($user, $input) + ['ok' => true],
            $action === 'paper' && $office => $this->paperPut($user, $input) + ['ok' => true],
            $action === 'paperdrop' && $office => $this->paperDrop($input) + ['ok' => true],
            $action === 'feedkey' && $office => $this->feedKey(($input->on ?? false) === true) + ['ok' => true],
            default => throw new Refused('not_found', 404),
        };
    }

    /**
     * What the app's own page sent with a POST, or a refusal. The X-Race-Desk header protects against another
     * website making a signed-in person's browser send something: a browser lets no other site add such a header
     * without this server's permission, which it never gives.
     */
    public static function body(): stdClass
    {
        if (
            ($_SERVER['HTTP_X_RACE_DESK'] ?? '') !== '1' ||
            in_array($_SERVER['HTTP_SEC_FETCH_SITE'] ?? 'same-origin', ['cross-site', 'same-site'], true)
        ) {
            throw new Refused('origin', 403);
        }
        $raw = (string) file_get_contents('php://input', false, null, 0, self::MAX_DOC + 4096);
        if (strlen($raw) > self::MAX_DOC + 2048) {
            throw new Refused('quota_exceeded', 413);
        }
        $input = json_decode($raw, false, 40);
        return $input instanceof stdClass ? $input : throw new Refused('invalid_argument');
    }

    /**
     * The address of the app's page, with something for it to act on, such as an invitation. For emails, so it is the
     * address in the settings and not the one this request came to.
     */
    protected function page(string $query): string
    {
        return "{$this->config['url']}/?$query";
    }

    /** The same page at the address this person's browser is using now, where they are signed in. */
    protected function pageHere(string $query): string
    {
        return $this->page($query);
    }

    /* ---------- accounts ---------- */
    /**
     * Counts a try, and refuses when there were more than $max within $seconds. $key says what is counted and for
     * whom.
     */
    private function limit(string $key, int $max, int $seconds): void
    {
        $hash = hash('sha256', $key);
        $now = $this->now();
        $this->q('DELETE FROM {tries} WHERE at < ?', [$now - 86400000]);
        $count = (int) $this->q('SELECT COUNT(*) FROM {tries} WHERE k = ? AND at > ?', [
            $hash,
            $now - $seconds * 1000,
        ])->fetchColumn();
        if ($count >= $max) {
            throw new Refused('slow_down', 429, 'Too many tries. Wait a few minutes, then try again.');
        }
        $this->q('INSERT INTO {tries} (k, at) VALUES (?, ?)', [$hash, $now]);
    }

    /** A tidy, valid email address, or a refusal. */
    private static function email(string $email): string
    {
        $email = mb_strtolower(trim($email));
        if (strlen($email) > 190 || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            throw new Refused('email', 400, 'Check the email address.');
        }
        return $email;
    }

    /** The stored form of a password, after checking its length. */
    private static function hash(string $pass): string
    {
        if (mb_strlen($pass) < 10) {
            throw new Refused('password', 400, 'Use a password of at least 10 characters.');
        }
        if (strlen($pass) > 72) {
            throw new Refused('password', 400, 'Use a password of at most 72 characters.');
        }
        return password_hash($pass, PASSWORD_BCRYPT, ['cost' => 11]);
    }

    /** One account by id, or null. */
    public function userById(string $id): ?array
    {
        return $this->q('SELECT * FROM {users} WHERE id = ?', [$id])->fetch() ?: null;
    }

    /** One account by email address, or null. */
    private function byEmail(string $email): ?array
    {
        return $this->q('SELECT * FROM {users} WHERE email = ?', [$email])->fetch() ?: null;
    }

    /** Creates an account. The caller has already decided that this is allowed. */
    public function addUser(string $name, string $email, string $pass, string $role, int $verified): array
    {
        $name = trim($name);
        if ($name === '' || mb_strlen($name) > 120) {
            throw new Refused('name', 400, 'Give your full name.');
        }
        $id = 'u' . bin2hex(random_bytes(8));
        $this->q('INSERT INTO {users} (id, email, name, pass, role, verified, created) VALUES (?, ?, ?, ?, ?, ?, ?)', [
            $id,
            self::email($email),
            $name,
            self::hash($pass),
            $role,
            $verified,
            $this->now(),
        ]);
        return $this->userById($id);
    }

    /** Signs in by email and password. Tries are limited by address and by email, to slow guessing. */
    public function login(string $email, string $pass, string $ip): array
    {
        $email = mb_strtolower(trim($email));
        $this->limit("login-ip $ip", 40, 900);
        $this->limit("login $email $ip", 10, 900);
        $user = $this->byEmail($email);
        // The same work is done for an unknown address, so the time taken does not give it away.
        $ok = password_verify($pass, $user['pass'] ?? '$2y$11$qwoJ5om/mtjNPJy75zeUdOnOns.7N3Lba1GEePvnPR8MoiB7PrU2C');
        if (!$user || !$ok) {
            throw new Refused('login', 401, 'That email and password do not match an account.');
        }
        if (!$user['verified']) {
            $this->sendLink($user, 'verify');
            throw new Refused('verify', 403, 'Confirm your email address first. A new link has been sent to it.');
        }
        return $user;
    }

    /**
     * Someone creates their own account. The answer is the same whether or not the address has one already, so
     * the page never reveals who is registered.
     */
    public function register(string $name, string $email, string $pass, string $ip): void
    {
        $this->limit("register $ip", 10, 3600);
        $email = self::email($email);
        $hash = self::hash($pass);
        if ($user = $this->byEmail($email)) {
            // say the same thing on screen either way
            if (!$user['verified']) {
                $this->sendLink($user, 'verify');
                return;
            }
            try {
                $this->limit("mail $email", 5, 3600);
            } catch (Refused) {
                return;
            }
            $this->mail(
                $email,
                'Your ISORA Race Desk account',
                "Someone asked to open an account with this email address, which already has one.\n\nSign in at {$this->config['url']}/#enter. If you have forgotten the password, use \"Forgotten password\" there.\n",
            );
            return;
        }
        $id = 'u' . bin2hex(random_bytes(8));
        // unlike addUser(), which the race office uses, a long name is cut and not refused
        $name = mb_substr(trim($name), 0, 120);
        if ($name === '') {
            throw new Refused('name', 400, 'Give your full name.');
        }
        $this->q('INSERT INTO {users} (id, email, name, pass, role, verified, created) VALUES (?, ?, ?, ?, ?, 0, ?)', [
            $id,
            $email,
            $name,
            $hash,
            'competitor',
            $this->now(),
        ]);
        $this->sendLink($this->userById($id), 'verify');
    }

    /**
     * Makes a link that works once, for an account: 'verify' confirms the email address and lasts three days,
     * 'reset' lets them choose a new password and lasts two hours. An older link of the same kind stops working.
     */
    public function link(array $user, string $kind): string
    {
        $token = bin2hex(random_bytes(32));
        $this->q('DELETE FROM {tokens} WHERE expires < ? OR (user_id = ? AND kind = ?)', [
            $this->now(),
            $user['id'],
            $kind,
        ]);
        $this->q('INSERT INTO {tokens} (hash, user_id, kind, expires) VALUES (?, ?, ?, ?)', [
            hash('sha256', $token),
            $user['id'],
            $kind,
            $this->now() + ($kind === 'reset' ? 2 : 72) * 3600000,
        ]);
        return $this->page("$kind=$token");
    }

    /** Emails such a link, at most five an hour to one address. */
    private function sendLink(array $user, string $kind): void
    {
        try {
            $this->limit("mail {$user['email']}", 5, 3600);
        } catch (Refused) {
            return; // quietly, so that repeated tries do not show which addresses have an account
        }
        $url = $this->link($user, $kind);
        $kind === 'verify'
            ? $this->mail(
                $user['email'],
                'Confirm your ISORA Race Desk account',
                "Hello,\n\nOpen this link to confirm your email address. It works for three days.\n\n$url\n\nIf you did not ask for an account, ignore this email.\n",
            )
            : $this->mail(
                $user['email'],
                'Reset your ISORA Race Desk password',
                "Hello,\n\nOpen this link to choose a new password. It works once, for two hours.\n\n$url\n\nIf you did not ask for this, ignore this email and your password stays as it is.\n",
            );
    }

    /** Sends a password link if the address has an account, and says nothing either way. */
    public function forgot(string $email, string $ip): void
    {
        $this->limit("forgot $ip", 10, 3600);
        if ($user = $this->byEmail(self::email($email))) {
            $this->sendLink($user, 'reset');
        }
    }

    /** Uses up a link. A reset link also confirms the address, since it was read there. */
    public function redeem(string $token, string $kind, ?string $pass = null): array
    {
        $tokenHash = hash('sha256', $token);
        $found = $this->q('SELECT * FROM {tokens} WHERE hash = ? AND kind = ? AND expires > ?', [
            $tokenHash,
            $kind,
            $this->now(),
        ])->fetch();
        if (!$found) {
            throw new Refused('link', 400, 'That link has been used or has run out. Ask for a new one.');
        }
        $hash = $kind === 'reset' ? self::hash((string) $pass) : null;
        if ($this->q('DELETE FROM {tokens} WHERE hash = ?', [$tokenHash])->rowCount() !== 1) {
            throw new Refused('link', 400, 'That link has already been used.');
        }
        $hash
            ? $this->q('UPDATE {users} SET pass = ?, verified = 1, epoch = epoch + 1 WHERE id = ?', [
                $hash,
                $found['user_id'],
            ])
            : $this->q('UPDATE {users} SET verified = 1 WHERE id = ?', [$found['user_id']]);
        return $this->userById($found['user_id']);
    }

    /** Every account, for the race office's Accounts page. */
    public function users(): array
    {
        return $this->q('SELECT id, email, name, role, verified, created, seen FROM {users} ORDER BY name')->fetchAll();
    }

    /**
     * What the race office does with an account: give or take away race office access, make a password link, or
     * delete it. An administrator cannot do it to themselves, so there is always one left.
     */
    public function manage(array $by, string $id, string $do): array
    {
        $user = $this->userById($id) ?? throw new Refused('invalid_argument', 404);
        if ($id === $by['id'] && $do !== 'link') {
            throw new Refused('self', 400, 'Ask another administrator to change your own account.');
        }
        switch ($do) {
            case 'admin':
            case 'competitor':
                $this->q('UPDATE {users} SET role = ?, epoch = epoch + 1 WHERE id = ?', [$do, $id]);
                break;
            case 'link':
                return ['link' => $this->link($user, 'reset')];
            case 'delete':
                $this->q('DELETE FROM {tokens} WHERE user_id = ?', [$id]);
                $this->q('DELETE FROM {users} WHERE id = ?', [$id]);
                $this->forgetPerson($id);
                break;
            default:
                throw new Refused('invalid_argument');
        }
        return [];
    }

    /**
     * Everything that has to go once an account is deleted: crew places, Crew Match listings and photos (see
     * crewForget), the person's own record and what they were told, and the contact details in the race office's copy.
     * What stays: accepted entries with their boat, certificate choices and signed declaration, payments, and names on
     * past lists. Crew lists, race day records and boats that still wait to be accepted (keepWaitingBoats) stay until two
     * weeks after the race, see clearLeftRecords().
     */
    protected function forgetPerson(string $uid): void
    {
        $this->crewForget($uid);
        $this->change(function (int $rev) use ($uid) {
            // these two first, because what they copy is in the record that goes next
            $this->keepWithEntries($rev, $uid);
            $this->keepWaitingBoats($rev, $uid);
            $this->store($rev, 'portal', $uid, null);
            $this->store($rev, 'feedback', $uid, null);
            $this->store($rev, 'reminders', $uid, null);
            $this->clearOfficeCopies($rev);
        });
    }

    /**
     * An owner's certificate choices and signed declaration are kept in the owner's own record. Before that goes, this
     * copies them to the race office's record of each entry: the choices, so that the race still uses the certificate
     * the owner chose, and the declaration, so that ISORA can show who signed, when, and which wording. Nothing else
     * about the person is copied. A declined entry needs neither, and a declaration the race office recorded itself is
     * left alone.
     */
    private function keepWithEntries(int $rev, string $uid): void
    {
        $sent = $this->doc('portal', $uid)->entries ?? null;
        foreach ($this->all('entries') as $id => $entry) {
            if (($entry->portal->uid ?? '') !== $uid || $entry->status === 'rejected') {
                continue;
            }
            $own = $sent->{$entry->portal->eid} ?? null;
            $choices = $own->certs ?? [];
            $signed = isset($entry->decl) ? null : $own->decl ?? null;
            if (!$choices && !$signed) {
                continue;
            }
            foreach ($choices as $choice) {
                $entry->certs[] = ['v' => $choice->v, 'at' => $choice->at, 'by' => 'portal'];
            }
            if ($signed) {
                $entry->decl = [
                    'name' => $signed->name,
                    'at' => $signed->at,
                    'ver' => $signed->ver ?? null,
                    'by' => 'portal',
                ];
            }
            $this->keep($rev, 'entries', (string) $id, (array) $entry);
        }
    }

    /**
     * Accepting an entry copies the owner's details into the race office's record of them (skippers). Once the
     * account is gone only the name may stay, because past entries show it. Looks at every such record, not at one
     * person's, so that none is missed. An account is taken as gone when it has no record of its own any more and
     * cannot be found either.
     */
    private function clearOfficeCopies(int $rev): void
    {
        $portals = $this->all('portal');
        foreach ($this->all('skippers') as $id => $person) {
            $uid = (string) ($person->uid ?? '');
            if ($uid !== '' && !isset($portals[$uid]) && $this->userById($uid) === null) {
                $this->keep($rev, 'skippers', (string) $id, ['name' => $person->name ?? '']);
            }
        }
    }

    /**
     * Sends one plain-text email. The Joomla version replaces this with Joomla's mailer. The tests catch these emails
     * with PHP's sendmail_path setting. Gives whether the email could be handed over; most callers need not know.
     */
    protected function mail(string $to, string $subject, string $text): bool
    {
        $from = filter_var($this->config['mail_from'] ?? '', FILTER_VALIDATE_EMAIL);
        $sent =
            $from &&
            @mail(
                $to,
                $subject,
                $text,
                ['From' => "ISORA Race Desk <$from>", 'Content-Type' => 'text/plain; charset=utf-8'],
                '-f' . $from,
            );
        if (!$sent) {
            error_log('ISORA Race Desk: an email could not be sent. Check mail_from and the hosting mail settings.');
        }
        return $sent;
    }
}
