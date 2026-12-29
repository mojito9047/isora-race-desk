<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */

\defined('_JEXEC') or die();

use Joomla\CMS\Factory;
use Joomla\Database\DatabaseInterface;

/** What Joomla runs around installing or updating the package. */
class Pkg_RacedeskInstallerScript
{
    /** Stops the install on a PHP that is too old. */
    public function preflight($type, $parent)
    {
        if ($type !== 'uninstall' && PHP_VERSION_ID < 80200) {
            Factory::getApplication()->enqueueMessage(
                'ISORA Race Desk needs PHP 8.2 or newer. This server runs ' . PHP_VERSION . '.',
                'error',
            );

            return false;
        }

        return true;
    }

    /**
     * After an installation: switches our plugins on, because Joomla installs plugins switched off, and makes the
     * scheduled task that looks up ratings every 15 minutes. Both only the first time, because afterwards switching
     * them off is the administrator's choice.
     */
    public function postflight($type, $parent)
    {
        if ($type === 'uninstall') {
            return true;
        }

        $db = Factory::getContainer()->get(DatabaseInterface::class);

        if ($type === 'install') {
            $db->setQuery(
                $db
                    ->getQuery(true)
                    ->update('#__extensions')
                    ->set('enabled = 1')
                    ->where("type = 'plugin' AND folder = 'user' AND element = 'racedesk'"),
            )->execute();
        }

        // the first time only: afterwards, switching the task or its plugin off is the administrator's choice
        if (
            !$db
                ->setQuery(
                    $db
                        ->getQuery(true)
                        ->select('COUNT(*)')
                        ->from('#__scheduler_tasks')
                        ->where("type = 'racedesk.ratings'"),
                )
                ->loadResult()
        ) {
            try {
                $db->setQuery(
                    $db
                        ->getQuery(true)
                        ->update('#__extensions')
                        ->set('enabled = 1')
                        ->where("type = 'plugin' AND folder = 'task' AND element = 'racedesk'"),
                )->execute();
                $now = Factory::getDate()->toSql();
                // the task, as Joomla's own page for scheduled tasks would save it
                $row = (object) [
                    'asset_id' => 0,
                    'title' => 'ISORA Race Desk: look up ratings',
                    'type' => 'racedesk.ratings',
                    'state' => 1,
                    'execution_rules' => json_encode([
                        'rule-type' => 'interval-minutes',
                        'interval-minutes' => '15',
                        'exec-day' => gmdate('d'),
                        'exec-time' => gmdate('H:i'),
                    ]),
                    'cron_rules' => json_encode(['type' => 'interval', 'exp' => 'PT15M']),
                    'last_exit_code' => 0,
                    'next_execution' => $now,
                    'times_executed' => 0,
                    'times_failed' => 0,
                    'priority' => 0,
                    'ordering' => 0,
                    'cli_exclusive' => 0,
                    'params' => json_encode([
                        'individual_log' => false,
                        'log_file' => '',
                        'notifications' => [
                            'success_mail' => '0',
                            'failure_mail' => '0',
                            'fatal_failure_mail' => '0',
                            'orphan_mail' => '0',
                        ],
                    ]),
                    'note' => '',
                    'created' => $now,
                    'created_by' => (int) (Factory::getApplication()->getIdentity()->id ?? 0),
                ];
                $db->insertObject('#__scheduler_tasks', $row);
            } catch (\Throwable $error) {
                Factory::getApplication()->enqueueMessage(
                    'The scheduled task that looks up ratings could not be made. Add it under System, Scheduled Tasks: "ISORA Race Desk: look up ratings", every 15 minutes.',
                    'warning',
                );
            }
        }

        return true;
    }
}
