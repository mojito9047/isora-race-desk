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
 * JSON for the race desk's own pages, and a read-only feed for other race software.
 *
 *   index.php?option=com_racedesk&task=api.call&format=json&a=…          the app itself, for the signed-in person
 *   index.php?option=com_racedesk&task=api.races&format=json             every published race (add &entries=1 for the boats)
 *   index.php?option=com_racedesk&task=api.entries&race=ID&format=json   one race and its boats
 *
 * The feed needs the key made in the race office, in an "X-Api-Key" header or as "Authorization: Bearer <key>".
 */
class ApiController extends BaseController
{
    /** Every request from the pages: task=api.call&a=<what>. */
    public function call()
    {
        $this->answer(function (JoomlaApp $desk) {
            $user = JoomlaApp::person($this->app->getIdentity());
            $action = $this->input->get->getCmd('a', '');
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

    /** The feed key from the request: the X-API-Key header, or "Authorization: Bearer ...". */
    private function key(): string
    {
        $server = $this->input->server;
        $bearer = $server->getString('HTTP_AUTHORIZATION', '') ?: $server->getString('REDIRECT_HTTP_AUTHORIZATION', '');

        // some web hosts keep the Authorization header back from PHP
        return trim($server->getString('HTTP_X_API_KEY', '') ?: preg_replace('/^Bearer\s+/i', '', $bearer));
    }

    /** Runs the work and sends its result as JSON, turning a refusal into its status and message. */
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
