<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */

/**
 * Adds what the starting data has and this race desk has never had: entries, and the boats and skippers they need.
 * For a race desk that was first opened before the 2026 entries were in the starting data. Nothing already there is
 * changed, and anything deleted by the race office stays deleted.
 *
 *   php add-missing-entries.php /path/to/joomla         shows what it would do
 *   php add-missing-entries.php /path/to/joomla --go    does it
 */

if (PHP_SAPI !== 'cli') {
    exit();
}

// Reach the same database as the website.
$root = rtrim($argv[1] ?? '', '/');

if (!is_file($root . '/configuration.php')) {
    exit("Give the folder Joomla is in.\n");
}

define('_JEXEC', 1);
require $root . '/configuration.php';
$config = new JConfig();
$seed = json_decode(require $root . '/administrator/components/com_racedesk/lib/seed.php');
$docs = $config->dbprefix . 'racedesk_docs';
$meta = $config->dbprefix . 'racedesk_meta';

[$host, $port] = explode(':', $config->host, 2) + [1 => '3306'];
$at = $port[0] === '/' ? "unix_socket=$port" : "host=$host;port=$port";
$db = new PDO("mysql:$at;dbname=$config->db;charset=utf8mb4", $config->user, $config->password, [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
]);
// Read everything there is, deleted records too, inside a transaction that is only finished with --go.
$db->beginTransaction();
$db->exec("UPDATE $meta SET v = v + 1 WHERE k = 'rev'"); // also holds back anyone saving at the same moment
$rev = (int) $db->query("SELECT v FROM $meta WHERE k = 'rev'")->fetchColumn();
$have = $count = $races = $taken = [];

if (!$rev || !$db->query("SELECT v FROM $meta WHERE k = 'seeded'")->fetchColumn()) {
    exit("This race desk has not been opened yet. It will load everything by itself when it is.\n");
}

foreach ($db->query("SELECT col, id, gone, body FROM $docs") as $row) {
    $have[$row['col'] . '/' . $row['id']] = $row['gone'] ? null : json_decode($row['body']);
}

// Which boats already have an entry in which race?
$live = array_filter($have);

foreach ($live as $path => $doc) {
    if (str_starts_with($path, 'races/')) {
        $races[$doc->seasonId] = ($races[$doc->seasonId] ?? 0) + 1;
    } elseif (str_starts_with($path, 'entries/')) {
        $taken[$doc->raceId . ' ' . $doc->boatId] = true;
    }
}

echo 'Races now, by season: ', json_encode($races), "\n";
$add = $skip = [];

// Choose what to add: boats and owners first, because entries need them.
foreach (['boats', 'skippers', 'entries'] as $col) {
    $names = [];

    foreach ($live as $path => $doc) {
        str_starts_with($path, "$col/") && ($names[mb_strtolower($doc->name ?? '')] = $path);
    }

    foreach ($seed as $path => $doc) {
        if (!str_starts_with($path, "$col/") || array_key_exists($path, $have)) {
            continue;
        }

        // why this one is left out, or ''
        $why = match (true) {
            $col !== 'entries' => isset($names[mb_strtolower($doc->name)])
                ? 'same name as ' . $names[mb_strtolower($doc->name)]
                : '',
            isset($taken[$doc->raceId . ' ' . $doc->boatId]) => 'already entered',
            !isset($live["races/$doc->raceId"]) => 'no such race',
            !isset($live["boats/$doc->boatId"]) && !isset($add["boats/$doc->boatId"]) => 'no such boat',
            !empty($doc->skipperId) &&
                !isset($live["skippers/$doc->skipperId"]) &&
                !isset($add["skippers/$doc->skipperId"])
                => 'no such skipper',
            default => '',
        };

        if ($why !== '') {
            $skip[] = "$path: $why";
            continue;
        }

        $add[$path] = $doc;
        $count[$col] = ($count[$col] ?? 0) + 1;
    }
}

echo 'To add: ',
    json_encode($count),
    "\n",
    $skip ? "Left out:\n  " . implode("\n  ", $skip) . "\n" : "Nothing left out.\n";

if (($argv[2] ?? '') !== '--go') {
    $db->rollBack();
    exit("Nothing has been changed. Add --go to do it.\n");
}

// Add it.
$put = $db->prepare("INSERT INTO $docs (col, id, rev, gone, body) VALUES (?, ?, ?, 0, ?)");

foreach ($add as $path => $doc) {
    [$col, $id] = explode('/', $path, 2);
    $put->execute([
        $col,
        $id,
        $rev,
        json_encode($doc, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION),
    ]);
}

$db->commit();
echo "Added.\n";
