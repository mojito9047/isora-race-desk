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
    /** Whether the plugin for signing in with an email address was here before. Versions before 0.13.0 did not have it. */
    private bool $hadSignIn = false;

    /** Stops the install on a PHP that is too old, and notes what was here before. */
    public function preflight($type, $parent)
    {
        if ($type !== 'uninstall' && PHP_VERSION_ID < 80200) {
            Factory::getApplication()->enqueueMessage(
                'ISORA Race Desk needs PHP 8.2 or newer. This server runs ' . PHP_VERSION . '.',
                'error',
            );

            return false;
        }

        $this->hadSignIn = $type === 'update' && $this->hasPlugin('authentication');

        return true;
    }

    /** Whether one of our plugins is installed, given the group it is in. */
    private function hasPlugin(string $group): bool
    {
        $db = Factory::getContainer()->get(DatabaseInterface::class);
        $query = $db
            ->getQuery(true)
            ->select('COUNT(*)')
            ->from('#__extensions')
            ->where("type = 'plugin' AND element = 'racedesk' AND folder = " . $db->quote($group));

        return (bool) $db->setQuery($query)->loadResult();
    }

    /** Switches on one of our plugins, given the group it is in. */
    private function switchOn(string $group): void
    {
        $db = Factory::getContainer()->get(DatabaseInterface::class);
        $query = $db
            ->getQuery(true)
            ->update('#__extensions')
            ->set('enabled = 1')
            ->where("type = 'plugin' AND element = 'racedesk' AND folder = " . $db->quote($group));
        $db->setQuery($query)->execute();
    }

    /**
     * After an installation: switches our plugins on, because Joomla installs plugins switched off, and makes the
     * scheduled task that looks up ratings every 15 minutes. Each only the first time, because afterwards switching
     * it off is the administrator's choice.
     */
    public function postflight($type, $parent)
    {
        if ($type === 'uninstall') {
            return true;
        }

        $db = Factory::getContainer()->get(DatabaseInterface::class);

        if ($type === 'install') {
            $this->switchOn('user');
            // also when the scheduled task is still there from before the race desk was uninstalled
            $this->switchOn('task');
        }

        if (!$this->hadSignIn) {
            $this->switchOn('authentication');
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
                $this->switchOn('task');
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
