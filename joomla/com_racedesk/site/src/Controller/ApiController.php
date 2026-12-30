<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */

namespace Isora\Component\Racedesk\Site\Controller;

\defined('_JEXEC') or die();

use Isora\Component\Racedesk\Administrator\Desk\JoomlaApp;
use Isora\RaceDesk\App;
use Isora\RaceDesk\Refused;
use Joomla\CMS\MVC\Controller\BaseController;

/**
 * Every request to the server from the race desk's pages, and the feed for other race software. In the version
 * without Joomla, host/api.php does this. Each address starts with index.php?option=com_racedesk&format=json and
 * then:
 *
 * - &task=api.call&a=<action>: the app itself, for the person who is signed in to Joomla;
 * - &task=api.call&a=paypal: PayPal's notices about payments, which come from PayPal's servers and not from a page;
 * - &task=api.races: every published race (add &entries=1 for the boats);
 * - &task=api.entries&race=<id>: one race and its boats.
 *
 * The feed needs the key made in the race office, in an "X-Api-Key" header or as "Authorization: Bearer <key>".
 */
class ApiController extends BaseController
{
    /**
     * A request from the pages. Photos, papers and the fleet sheet are files and are sent here; everything else
     * goes to App::serve().
     */
    public function call()
    {
        $this->answer(function (JoomlaApp $desk) {
            $user = JoomlaApp::person($this->app->getIdentity());
            $action = $this->input->get->getCmd('a', '');

            if ($action === 'paypal' && strtoupper($this->input->getMethod()) === 'POST') {
                // PayPal says that something happened to a payment. It does not come from the race desk's own page,
                // so it must not go through App::body().
                return $desk->payNotice((string) file_get_contents('php://input', false, null, 0, 70000));
            }

            $input = strtoupper($this->input->getMethod()) === 'POST' ? App::body() : null;

            if ($action === 'photo' && !$input) {
                // a boat's photo, for anyone, as YB Tracking has to fetch it
                $desk->photoSend($this->input->get->getString('id', ''));
            }

            if ($action === 'paper' && !$input) {
                // a race's sailing instructions or risk assessment, published with the race
                $desk->paperSend($this->input->get->getString('id', ''));
            }

            if ($action === 'me' && !$input) {
                return [
                    'id' => $user['id'] ?? null,
                    'name' => $user['name'] ?? null,
                    'email' => $user['email'] ?? null,
                    'role' => $user['role'] ?? null,
                    'setup' => false,
                    'now' => $desk->now(),
                ];
            }

            if ($action === 'fleetsheet' && !$input && ($user['role'] ?? '') === 'admin') {
                // a file, not JSON
                [$name, $bytes] = $desk->fleetSheet($this->input->get->getString('race', ''));
                header('Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
                header('Content-Disposition: attachment; filename="' . $name . '"');
                header('Content-Length: ' . \strlen($bytes));
                header('Cache-Control: no-store');
                header('X-Content-Type-Options: nosniff');
                echo $bytes;
                $this->app->close();
            }

            if (\in_array($action, ['all', 'sync'], true) && ($user['role'] ?? '') === 'admin') {
                $desk->seed();
            }

            return $desk->serve($user, $action, $_GET, $input);
        }, false);
    }

    /** The entries feed's list of races, for another race office's software. */
    public function races()
    {
        $this->answer(function (JoomlaApp $desk) {
            $desk->feedAllowed($this->key());

            return $desk->raceFeed(null, $this->input->get->getInt('entries') === 1);
        }, true);
    }

    /** The entries feed's boats for one race. */
    public function entries()
    {
        $this->answer(function (JoomlaApp $desk) {
            $desk->feedAllowed($this->key());

            return $desk->raceFeed($this->input->get->getString('race', ''), true);
        }, true);
    }

    /** The feed's key from the request. */
    private function key(): string
    {
        $server = $this->input->server;
        $bearer = $server->getString('HTTP_AUTHORIZATION', '') ?: $server->getString('REDIRECT_HTTP_AUTHORIZATION', '');

        // some web hosts keep the Authorization header back from PHP
        return trim($server->getString('HTTP_X_API_KEY', '') ?: preg_replace('/^Bearer\s+/i', '', $bearer));
    }

    /**
     * Runs $work and sends what it gives as JSON, then stops Joomla before it adds a page around it. A refusal is
     * sent with its own status and words; anything else that goes wrong is written to the error log. $feed: the
     * feed's errors have only the message.
     */
    private function answer(callable $work, bool $feed): void
    {
        ini_set('display_errors', '0'); // a warning in the middle would spoil the answer
        $status = 200;

        try {
            $out = $work(new JoomlaApp());
        } catch (\Throwable $error) {
            if ($error instanceof Refused) {
                $status = $error->status;
                $out = $feed
                    ? ['error' => $error->getMessage()]
                    : ['error' => $error->reason, 'text' => $error->getMessage()];
            } else {
                error_log(
                    'ISORA Race Desk: ' . $error->getMessage() . ' at ' . $error->getFile() . ':' . $error->getLine(),
                );
                $status = 500;
                $out = ['error' => 'unavailable', 'text' => 'The server had a problem. Its error log has the details.'];
            }
        }

        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        header('X-Content-Type-Options: nosniff');
        header('Cache-Control: no-store');
        header('X-Robots-Tag: noindex');

        echo \is_string($out) ? $out : json_encode($out, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        $this->app->close();
    }
}
