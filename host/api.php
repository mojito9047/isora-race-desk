<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

use Isora\RaceDesk\{App, Refused};

ini_set('display_errors', '0');
require __DIR__ . '/inc/app.php';

function out(mixed $data, int $status = 200): never
{
    http_response_code($status);
    echo is_string($data) ? $data : json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store');

try {
    if (!is_file(__DIR__ . '/inc/config.php')) {
        out(['error' => 'config', 'text' => 'Copy inc/config.sample.php to inc/config.php and fill it in.'], 503);
    }
    $app = new App(require __DIR__ . '/inc/config.php');
    $a = $_GET['a'] ?? '';
    $post = $_SERVER['REQUEST_METHOD'] === 'POST';

    if ($a === 'photo' && !$post) { // a boat's photo, for anyone, as YB Tracking has to fetch it
        $app->photoSend((string) ($_GET['id'] ?? ''));
    }

    if ($a === 'paper' && !$post) { // a race's sailing instructions or risk assessment, published with the race
        $app->paperSend((string) ($_GET['id'] ?? ''));
    }

    if ($a === 'feed' && !$post) {
        header('Access-Control-Allow-Origin: *');
        header('Cache-Control: public, max-age=60');
        out($app->feed());
    }

    if (($a === 'races' || $a === 'race') && !$post) { // for other race software, with its own key
        try {
            // some hosts keep Authorization back from PHP, so X-Api-Key works too
            $app->feedAllowed(trim($_SERVER['HTTP_X_API_KEY'] ?? preg_replace('/^Bearer\s+/i', '', $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '')));
            out($app->raceFeed($a === 'race' ? (string) ($_GET['id'] ?? '') : null, ($_GET['entries'] ?? '') === '1'));
        } catch (Refused $e) {
            out(['error' => $e->getMessage()], $e->status);
        }
    }

    $base = rtrim((string) $app->config['url'], '/');
    $app->config['url'] = $base;
    $https = str_starts_with($base, 'https://');
    session_name('racedesk');
    session_set_cookie_params(['lifetime' => 0, 'path' => (parse_url($base, PHP_URL_PATH) ?: '') . '/', 'secure' => $https, 'httponly' => true, 'samesite' => 'Lax']);
    ini_set('session.use_strict_mode', '1');
    session_start();
    $user = isset($_SESSION['uid']) ? $app->userById($_SESSION['uid']) : null;
    if ($user && (int) $user['epoch'] !== ($_SESSION['epoch'] ?? 0)) {
        $user = null; // the password or role changed since this sign-in
    }
    $enter = function (array $u) use ($app): never {
        $app->q('UPDATE {users} SET seen = ? WHERE id = ?', [$app->now(), $u['id']]);
        session_regenerate_id(true);
        $_SESSION['uid'] = $u['id'];
        $_SESSION['epoch'] = (int) $u['epoch'];
        out(['ok' => true]);
    };
    $ip = $_SERVER['REMOTE_ADDR'] ?? '';

    if (!$post) {
        if ($a === 'me') {
            out(['id' => $user['id'] ?? null, 'name' => $user['name'] ?? null, 'email' => $user['email'] ?? null, 'role' => $user['role'] ?? null, 'setup' => $app->needsSetup(), 'now' => $app->now()]);
        }
        session_write_close();
        if ($a === 'all' && $app->needsSetup()) {
            out(['me' => ['id' => null, 'setup' => true]]);
        }
        if ($a === 'fleetsheet' && ($user['role'] ?? '') === 'admin') { // a file, not JSON
            [$name, $bytes] = $app->fleetSheet((string) ($_GET['race'] ?? ''));
            header('Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
            header('Content-Disposition: attachment; filename="' . $name . '"');
            header('Content-Length: ' . strlen($bytes));
            out($bytes);
        }
        if ($a === 'users' && ($user['role'] ?? '') === 'admin') {
            out($app->users());
        }
        out($app->serve($user, $a, $_GET, null));
    }

    $in = App::body();
    $s = fn (string $k): string => is_string($in->$k ?? null) ? $in->$k : '';

    switch ($a) {
        case 'setup':
            $enter($app->setup($s('key'), $s('name'), $s('email'), $s('pass'), __DIR__ . '/inc/seed.json'));
        case 'login':
            $enter($app->login($s('email'), $s('pass'), $ip));
        case 'register':
            $app->register($s('name'), $s('email'), $s('pass'), $ip);
            out(['ok' => true]);
        case 'forgot':
            $app->forgot($s('email'), $ip);
            out(['ok' => true]);
        case 'verify':
            $enter($app->redeem($s('token'), 'verify'));
        case 'reset':
            $enter($app->redeem($s('token'), 'reset', $s('pass')));
        case 'logout':
            $_SESSION = [];
            session_destroy();
            out(['ok' => true]);
    }
    session_write_close();
    if ($a === 'manage' && ($user['role'] ?? '') === 'admin') {
        out($app->manage($user, $s('id'), $s('do')) + ['ok' => true]);
    }
    out($app->serve($user, $a, $_GET, $in));
} catch (Refused $e) {
    out(['error' => $e->reason, 'text' => $e->getMessage()], $e->status);
} catch (Throwable $e) {
    error_log('ISORA Race Desk: ' . $e->getMessage() . ' at ' . $e->getFile() . ':' . $e->getLine());
    out(['error' => 'unavailable', 'text' => 'The server had a problem. Its error log has the details.'], 500);
}
