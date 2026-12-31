<?php
// Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE.
// For harness.js: reads and saves records as the server itself does, so that whatever follows from a save happens too.
// Reads one job as JSON: { set: { path: record, or null to delete }, person: [id, email, name, role] } or {} to only read.
// Gives { rev, records: { path: record } }.
declare(strict_types=1);

use Isora\RaceDesk\App;

$dist = __DIR__ . '/../dist/racedesk/inc';
require "$dist/app.php";
$app = new App(require "$dist/config.php");
$job = json_decode(stream_get_contents(STDIN));
if (isset($job->person)) {
    [$id, $email, $name, $role, $password] = $job->person;
    $app->q('INSERT INTO {users} (id, email, name, pass, role, verified, created) VALUES (?, ?, ?, ?, ?, 1, 0)', [
        $id,
        $email,
        $name,
        password_hash($password, PASSWORD_DEFAULT),
        $role,
    ]);
}
foreach ($job->set ?? [] as $path => $record) {
    $app->put(
        $path,
        $record === null
            ? null
            : json_encode($record, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION),
    );
}
$records = [];
foreach ($app->q('SELECT col, id, body FROM {docs} WHERE gone = 0 ORDER BY col, id') as $row) {
    $records[] = json_encode("{$row['col']}/{$row['id']}") . ':' . $row['body'];
}
$rev = $app->q("SELECT v FROM {meta} WHERE k = 'rev'")->fetchColumn();
echo "{\"rev\":$rev,\"records\":{" . implode(',', $records) . '}}';
