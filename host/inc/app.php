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
require_once __DIR__ . '/pay.php';
require_once __DIR__ . '/raceday.php';
require_once __DIR__ . '/accept.php';
require_once __DIR__ . '/ratings.php';
require_once __DIR__ . '/finder.php';
require_once __DIR__ . '/fleetsheet.php';
require_once __DIR__ . '/photo.php';
require_once __DIR__ . '/papers.php';
require_once __DIR__ . '/safety.php';

/** The race desk server: documents, accounts and who may touch what. */
final class Refused extends Exception
{
    /** A refusal the person is told about: a short reason for the page, the HTTP status, and the sentence to show. */
    public function __construct(public string $reason, public int $status = 400, string $text = '')
    {
        parent::__construct($text ?: $reason);
    }
}

class App
{
    use Crew;
    use Pay;
    use RaceDay;
    use Accept;
    use Ratings;
    use Finder;
    use Fleet;
    use Photo;
    use Papers;
    use Safety;

    public const MAX_DOC = 262144;
    public const COLUMN = 7; // PDO::FETCH_COLUMN, for servers without PDO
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

    public PDO $db;
    private string $prefix;
    /** @var callable|null */
    public $mailer = null;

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
    public function install(): void
    {
        $table = str_starts_with($this->config['dsn'], 'mysql')
            ? ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin'
            : '';
        $this->q(
            "CREATE TABLE IF NOT EXISTS {docs} (
                col VARCHAR(20) NOT NULL,
                id VARCHAR(120) NOT NULL,
                rev BIGINT NOT NULL,
                gone SMALLINT NOT NULL DEFAULT 0,
                body MEDIUMTEXT,
                PRIMARY KEY (col, id)
            )$table",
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
            )$table",
        );
        $this->q(
            "CREATE TABLE IF NOT EXISTS {tokens} (
                hash CHAR(64) NOT NULL PRIMARY KEY,
                user_id VARCHAR(24) NOT NULL,
                kind VARCHAR(8) NOT NULL,
                expires BIGINT NOT NULL
            )$table",
        );
        $this->q("CREATE TABLE IF NOT EXISTS {tries} (k CHAR(64) NOT NULL, at BIGINT NOT NULL)$table");
        $this->q("CREATE TABLE IF NOT EXISTS {meta} (k VARCHAR(20) NOT NULL PRIMARY KEY, v BIGINT NOT NULL)$table");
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
            foreach (json_decode(file_get_contents($seed)) as $path => $doc) {
                $this->put(
                    $path,
                    json_encode($doc, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION),
                );
            }
        }
        return $user;
    }

    /* ---------- documents ---------- */
    private static function split(string $path): array
    {
        if (!preg_match('#^([a-z]{1,20})/([A-Za-z0-9_\-.~:@+]{1,120})$#', $path, $parts)) {
            throw new Refused('invalid_argument');
        }
        return [$parts[1], $parts[2]];
    }

    /** One revision counter, locked until commit, so a reader never skips a change that commits late. */
    protected function change(callable $work): mixed
    {
        $lite = $this->db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite';
        $lite ? $this->db->exec('BEGIN IMMEDIATE') : $this->db->beginTransaction();
        try {
            $this->q("UPDATE {meta} SET v = v + 1 WHERE k = 'rev'");
            $rev = (int) $this->q("SELECT v FROM {meta} WHERE k = 'rev'")->fetchColumn();
            $out = $work($rev);
            $lite ? $this->db->exec('COMMIT') : $this->db->commit();
            return $out;
        } catch (Throwable $error) {
            $lite ? $this->db->exec('ROLLBACK') : $this->db->rollBack();
            throw $error;
        }
    }

    /** Writes one document at this revision. A null body marks it deleted, so other browsers learn that it went. */
    protected function store(int $rev, string $col, string $id, ?string $body): void
    {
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

    /** Documents a signed-in person asked to save, each with a path and either data or delete. All are saved, or none. */
    public function write(array $user, array $list): void
    {
        $this->change(function (int $rev) use ($user, $list) {
            foreach ($list as $write) {
                if (!($write instanceof stdClass) || !is_string($write->path ?? null)) {
                    throw new Refused('invalid_argument');
                }
                $this->writeOne($rev, $user, $write->path, $write->data ?? null, ($write->delete ?? false) === true);
            }
            $this->follow($rev, array_map(fn($write) => $write->path, $list));
        });
    }

    /**
     * One write asked for by a browser. Decides here, never in the page, whether this person may write that
     * document.
     */
    private function writeOne(int $rev, array $user, string $path, mixed $doc, bool $delete): void
    {
        [$collection, $id] = self::split($path);
        $office = in_array($collection, [...self::OFFICE, 'public', 'feedback'], true);
        $own = $collection === 'portal' && $id === $user['id'] && !$delete; // a competitor's record is theirs alone to change
        if (!($office && $user['role'] === 'admin') && !$own) {
            throw new Refused('invalid_argument', 403);
        }
        if (!$delete && !($doc instanceof stdClass)) {
            throw new Refused('invalid_argument');
        }
        if ($own) {
            $was = $this->q("SELECT body FROM {docs} WHERE col = 'portal' AND id = ? AND gone = 0", [
                $id,
            ])->fetchColumn();
            $doc = self::stamp($was ? json_decode($was) : new stdClass(), $doc, $this->now());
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
     * What a competitor sent, with every time set by this server's clock. Certificate choices can only be
     * added to, a signed declaration stays signed, and nothing sent earlier disappears.
     */
    public static function stamp(stdClass $was, stdClass $new, int $now): stdClass
    {
        $out = new stdClass();
        $out->profile = $was->profile ?? null;
        if (($new->profile ?? null) instanceof stdClass) {
            $out->profile = $new->profile;
            $out->profile->at = $now;
        }
        if ($out->profile === null) {
            unset($out->profile);
        }
        $out->cats = new stdClass();
        foreach ([$was, $new] as $src) {
            foreach (self::obj($src->cats ?? null) as $key => $value) {
                if (in_array($value, ['single', 'block', 'sponsor'], true)) {
                    $out->cats->$key = $value;
                }
            }
        }
        $out->boats = clone self::obj($was->boats ?? null);
        foreach (self::obj($new->boats ?? null) as $key => $boat) {
            if (!($boat instanceof stdClass)) {
                continue;
            }
            $old = $out->boats->$key ?? null;
            $boat->at = $old && self::plain($old) === self::plain($boat) ? $old->at : $now;
            $out->boats->$key = $boat;
        }
        $out->entries = clone self::obj($was->entries ?? null);
        foreach (self::obj($new->entries ?? null) as $key => $entry) {
            if (
                !($entry instanceof stdClass) ||
                !is_string($entry->raceId ?? null) ||
                !is_string($entry->bid ?? null) ||
                $key !== $entry->raceId . '__' . $entry->bid
            ) {
                continue;
            }
            $old = $out->entries->$key ?? null;
            $certs = is_array($old->certs ?? null) ? $old->certs : [];
            foreach (array_slice(is_array($entry->certs ?? null) ? $entry->certs : [], count($certs)) as $cert) {
                if (in_array($cert->v ?? null, ['primary', 'secondary'], true)) {
                    $certs[] = (object) ['v' => $cert->v, 'at' => $now];
                }
            }
            $entry->certs = array_slice($certs, 0, 200);
            if (isset($old->decl)) {
                $entry->decl = $old->decl;
            } elseif (($entry->decl ?? null) instanceof stdClass && trim((string) ($entry->decl->name ?? '')) !== '') {
                $entry->decl = (object) [
                    'name' => mb_substr(trim((string) $entry->decl->name), 0, 190),
                    'at' => $now,
                    'ver' => (int) ($entry->decl->ver ?? 1),
                ];
            } else {
                unset($entry->decl);
            }
            // An entry stands once made, and so does its fee: a skipper who will not race says so as "not starting". Only an old withdrawal is kept.
            $entry->withdrawn = (bool) ($entry->withdrawn ?? false) && (bool) ($old->withdrawn ?? false);
            $entry->at =
                $old && self::plain($old, ['at', 'certs', 'decl']) === self::plain($entry, ['at', 'certs', 'decl'])
                    ? $old->at
                    : $now;
            $out->entries->$key = $entry;
        }
        return $out;
    }

    /** Everything this person may read that changed after $since, as raw JSON. */
    public function changes(?array $user, int $since): string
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
        $top = (int) $this->q("SELECT v FROM {meta} WHERE k = 'rev'")->fetchColumn();
        if ($since > $top) {
            $since = 0; // the database was restored from an older copy
        }
        [$who, $args] = match (true) {
            ($user['role'] ?? '') === 'admin' => [
                "col NOT IN ('asks', 'seekers', 'places', 'photos', 'files')",
                [],
            ], // crew finder messages are private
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
            ',"docs":[' .
            implode(',', $rows) .
            ']}';
    }

    /** Published data for other sites and scripts. */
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
                foreach ($kind === 'entries' ? $doc->items : [] as $i) {
                    unset($i->ref);
                }
                $out[$kind][] = $doc;
            }
        }
        return $out;
    }

    /**
     * All that a page needs, in one answer: who this is, what changed after $since, and their crew, fees and race days.
     * Many web servers refuse a browser that asks several times in a second, so the app asks once.
     */
    public function everything(?array $user, int $since): string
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
                'finder' => $this->finderView($user),
            ];
        }
        if ($this->ratingsDue()) {
            $out['due'] = $this->now(); // the page then asks for the look-up, so nobody waits for it here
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

    /** Routes one request of the version without Joomla to the method that answers it. */
    private function reply(?array $user, string $action, array $get, ?stdClass $input): string|array
    {
        $office = ($user['role'] ?? '') === 'admin';
        if (!$input) {
            return match (true) {
                $action === 'all' => $this->everything($user, max(0, (int) ($get['since'] ?? 0))),
                $action === 'sync' => $this->changes($user, max(0, (int) ($get['since'] ?? 0))),
                $action === 'crew' && $user !== null => $this->crewView($user),
                $action === 'fees' && $user !== null => $this->payView($user),
                $action === 'day' && $user !== null => $this->dayView($user),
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
        if ($action === 'ratings') {
            // from any page that is open when something is due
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
            $action === 'day' => $this->dayDo($user, $input) + ['ok' => true],
            $action === 'finder' => $this->finderDo($user, $input) + ['ok' => true],
            $action === 'photo' => $this->photoPut($user, $input) + ['ok' => true],
            $action === 'paper' && $office => $this->paperPut($user, $input) + ['ok' => true],
            $action === 'paperdrop' && $office => $this->paperDrop($input) + ['ok' => true],
            $action === 'feedkey' && $office => $this->feedKey(($input->on ?? false) === true) + ['ok' => true],
            default => throw new Refused('not_found', 404),
        };
    }

    /** The body of a POST from the app's own pages, or a refusal. */
    public static function body(): stdClass
    {
        // Another site cannot send this header without permission, which is never given.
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

    /** The address of the app's page, with something for it to act on. */
    protected function page(string $query): string
    {
        return "{$this->config['url']}/?$query";
    }

    /* ---------- accounts ---------- */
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
     * Makes a single-use link token of one kind (such as confirming an address or resetting a password) for an account, replacing any older
     * one.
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

    /** Emails that link, at most a few times an hour per address. */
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

    /** Race office actions on someone's account. */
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
                $this->crewForget($id);
                $this->q('DELETE FROM {tokens} WHERE user_id = ?', [$id]);
                $this->q('DELETE FROM {users} WHERE id = ?', [$id]);
                $this->change(function (int $rev) use ($id) {
                    $this->store($rev, 'portal', $id, null);
                    $this->store($rev, 'feedback', $id, null);
                });
                break;
            default:
                throw new Refused('invalid_argument');
        }
        return [];
    }

    /** Sends one plain-text email. The Joomla version replaces this with Joomla's mailer. */
    protected function mail(string $to, string $subject, string $text): void
    {
        if ($this->mailer) {
            ($this->mailer)($to, $subject, $text);
            return;
        }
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
    }
}
