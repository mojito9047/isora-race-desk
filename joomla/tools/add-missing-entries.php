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
    exit;
}

$root = rtrim($argv[1] ?? '', '/');

if (!is_file($root . '/configuration.php')) {
    exit("Give the folder Joomla is in.\n");
}

define('_JEXEC', 1);
require $root . '/configuration.php';
$c    = new JConfig();
$seed = json_decode(require $root . '/administrator/components/com_racedesk/lib/seed.php');
$docs = $c->dbprefix . 'racedesk_docs';
$meta = $c->dbprefix . 'racedesk_meta';

[$host, $port] = explode(':', $c->host, 2) + [1 => '3306'];
$at = $port[0] === '/' ? "unix_socket=$port" : "host=$host;port=$port";
$db = new PDO("mysql:$at;dbname=$c->db;charset=utf8mb4", $c->user, $c->password, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$db->beginTransaction();
$db->exec("UPDATE $meta SET v = v + 1 WHERE k = 'rev'"); // also holds back anyone saving at the same moment
$rev  = (int) $db->query("SELECT v FROM $meta WHERE k = 'rev'")->fetchColumn();
$have = $count = $races = $taken = [];

if (!$rev || !$db->query("SELECT v FROM $meta WHERE k = 'seeded'")->fetchColumn()) {
    exit("This race desk has not been opened yet. It will load everything by itself when it is.\n");
}

foreach ($db->query("SELECT col, id, gone, body FROM $docs") as $r) {
    $have[$r['col'] . '/' . $r['id']] = $r['gone'] ? null : json_decode($r['body']);
}

$live = array_filter($have);

foreach ($live as $path => $d) {
    if (str_starts_with($path, 'races/')) {
        $races[$d->seasonId] = ($races[$d->seasonId] ?? 0) + 1;
    } elseif (str_starts_with($path, 'entries/')) {
        $taken[$d->raceId . ' ' . $d->boatId] = true;
    }
}

echo 'Races now, by season: ', json_encode($races), "\n";
$add = $skip = [];

foreach (['boats', 'skippers', 'entries'] as $col) {
    $names = [];

    foreach ($live as $path => $d) {
        str_starts_with($path, "$col/") && $names[mb_strtolower($d->name ?? '')] = $path;
    }

    foreach ($seed as $path => $d) {
        if (!str_starts_with($path, "$col/") || array_key_exists($path, $have)) {
            continue;
        }

        $why = match (true) {
            $col !== 'entries' => isset($names[mb_strtolower($d->name)]) ? 'same name as ' . $names[mb_strtolower($d->name)] : '',
            isset($taken[$d->raceId . ' ' . $d->boatId]) => 'already entered',
            !isset($live["races/$d->raceId"]) => 'no such race',
            !isset($live["boats/$d->boatId"]) && !isset($add["boats/$d->boatId"]) => 'no such boat',
            !empty($d->skipperId) && !isset($live["skippers/$d->skipperId"]) && !isset($add["skippers/$d->skipperId"]) => 'no such skipper',
            default => '',
        };

        if ($why !== '') {
            $skip[] = "$path: $why";
            continue;
        }

        $add[$path]  = $d;
        $count[$col] = ($count[$col] ?? 0) + 1;
    }
}

echo 'To add: ', json_encode($count), "\n", $skip ? "Left out:\n  " . implode("\n  ", $skip) . "\n" : "Nothing left out.\n";

if (($argv[2] ?? '') !== '--go') {
    $db->rollBack();
    exit("Nothing has been changed. Add --go to do it.\n");
}

$put = $db->prepare("INSERT INTO $docs (col, id, rev, gone, body) VALUES (?, ?, ?, 0, ?)");

foreach ($add as $path => $d) {
    [$col, $id] = explode('/', $path, 2);
    $put->execute([$col, $id, $rev, json_encode($d, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION)]);
}

$db->commit();
echo "Added.\n";
