<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

// Every request of the version without Joomla: api.php?a=<action>. In Joomla, ApiController.php does this instead.
//
// This file deals with what belongs to this version alone, which is accounts and the session cookie, with answers
// that are files, with the two public feeds, and with PayPal's notices. Everything else goes to App::serve() in inc/app.php. The answer is JSON, and a refusal is
// { error, text } with its HTTP status.

use Isora\RaceDesk\{App, Refused};

ini_set('display_errors', '0');
require __DIR__ . '/inc/app.php';

/** Sends the answer and stops. A string is sent as it is. */
function out(mixed $data, int $status = 200): never
{
    http_response_code($status);
    echo is_string($data) ? $data : json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit();
}

header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store');

try {
    if (!is_file(__DIR__ . '/inc/config.php')) {
        out(['error' => 'config', 'text' => 'Copy inc/config.sample.php to inc/config.php and fill it in.'], 503);
    }
    $app = new App(require __DIR__ . '/inc/config.php');
    $app->config['url'] = rtrim((string) $app->config['url'], '/');
    $action = $_GET['a'] ?? '';
    $post = $_SERVER['REQUEST_METHOD'] === 'POST';

    if ($action === 'photo' && !$post) {
        // a boat's photo, for anyone, as YB Tracking has to fetch it
        $app->photoSend((string) ($_GET['id'] ?? ''));
    }

    if ($action === 'paper' && !$post) {
        // a race's sailing instructions or risk assessment, published with the race
        $app->paperSend((string) ($_GET['id'] ?? ''));
    }

    if ($action === 'paypal' && $post) {
        // PayPal says that something happened to a payment
        out($app->payNotice((string) file_get_contents('php://input', false, null, 0, 70000)));
    }

    // the public records, for other websites and scripts
    if ($action === 'feed' && !$post) {
        header('Access-Control-Allow-Origin: *');
        header('Cache-Control: public, max-age=60');
        out($app->feed());
    }

    if (($action === 'races' || $action === 'race') && !$post) {
        // for other race software, with its own key
        try {
            // some hosts keep Authorization back from PHP, so X-Api-Key works too
            $app->feedAllowed(
                trim(
                    $_SERVER['HTTP_X_API_KEY'] ??
                        preg_replace(
                            '/^Bearer\s+/i',
                            '',
                            $_SERVER['HTTP_AUTHORIZATION'] ?? ($_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? ''),
                        ),
                ),
            );
            out(
                $app->raceFeed(
                    $action === 'race' ? (string) ($_GET['id'] ?? '') : null,
                    ($_GET['entries'] ?? '') === '1',
                ),
            );
        } catch (Refused $error) {
            out(['error' => $error->getMessage()], $error->status);
        }
    }

    // Who is this? The session holds the account's id and its epoch.
    $base = $app->config['url'];
    $https = str_starts_with($base, 'https://');
    session_name('racedesk');
    session_set_cookie_params([
        'lifetime' => 0,
        'path' => (parse_url($base, PHP_URL_PATH) ?: '') . '/',
        'secure' => $https,
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
    ini_set('session.use_strict_mode', '1');
    session_start();
    $user = isset($_SESSION['uid']) ? $app->userById($_SESSION['uid']) : null;
    if ($user && (int) $user['epoch'] !== ($_SESSION['epoch'] ?? 0)) {
        $user = null; // the password or role changed since this sign-in
    }
    // Signs somebody in. The session gets a new id, so one planted beforehand is worth nothing.
    $enter = function (array $user) use ($app): never {
        $app->q('UPDATE {users} SET seen = ? WHERE id = ?', [$app->now(), $user['id']]);
        session_regenerate_id(true);
        $_SESSION['uid'] = $user['id'];
        $_SESSION['epoch'] = (int) $user['epoch'];
        out(['ok' => true]);
    };
    $ip = $_SERVER['REMOTE_ADDR'] ?? '';

    // Requests to read.
    if (!$post) {
        if ($action === 'me') {
            out([
                'id' => $user['id'] ?? null,
                'name' => $user['name'] ?? null,
                'email' => $user['email'] ?? null,
                'role' => $user['role'] ?? null,
                'setup' => $app->needsSetup(),
                'now' => $app->now(),
            ]);
        }
        session_write_close();
        if ($action === 'all' && $app->needsSetup()) {
            out(['me' => ['id' => null, 'setup' => true]]);
        }
        if ($action === 'fleetsheet' && ($user['role'] ?? '') === 'admin') {
            // a file, not JSON
            [$name, $bytes] = $app->fleetSheet((string) ($_GET['race'] ?? ''));
            header('Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
            header('Content-Disposition: attachment; filename="' . $name . '"');
            header('Content-Length: ' . strlen($bytes));
            out($bytes);
        }
        if ($action === 'users' && ($user['role'] ?? '') === 'admin') {
            out($app->users());
        }
        out($app->serve($user, $action, $_GET, null));
    }

    // Requests that do something. $enter and out() stop, so no case falls through to the next.
    $input = App::body();
    $text = fn(string $name): string => is_string($input->$name ?? null) ? $input->$name : '';

    switch ($action) {
        case 'setup':
            $enter($app->setup($text('key'), $text('name'), $text('email'), $text('pass'), __DIR__ . '/inc/seed.json'));
        case 'login':
            $enter($app->login($text('email'), $text('pass'), $ip));
        case 'register':
            $app->register($text('name'), $text('email'), $text('pass'), $ip);
            out(['ok' => true]);
        case 'forgot':
            $app->forgot($text('email'), $ip);
            out(['ok' => true]);
        case 'verify':
            $enter($app->redeem($text('token'), 'verify'));
        case 'reset':
            $enter($app->redeem($text('token'), 'reset', $text('pass')));
        case 'logout':
            $_SESSION = [];
            session_destroy();
            out(['ok' => true]);
    }
    session_write_close();
    if ($action === 'manage' && ($user['role'] ?? '') === 'admin') {
        out($app->manage($user, $text('id'), $text('do')) + ['ok' => true]);
    }
    out($app->serve($user, $action, $_GET, $input));
} catch (Refused $error) {
    out(['error' => $error->reason, 'text' => $error->getMessage()], $error->status);
} catch (Throwable $error) {
    error_log('ISORA Race Desk: ' . $error->getMessage() . ' at ' . $error->getFile() . ':' . $error->getLine());
    out(['error' => 'unavailable', 'text' => 'The server had a problem. Its error log has the details.'], 500);
}
