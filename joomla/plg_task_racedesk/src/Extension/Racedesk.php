<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */

namespace Isora\Plugin\Task\Racedesk\Extension;

\defined('_JEXEC') or die();

use Isora\Component\Racedesk\Administrator\Desk\JoomlaApp;
use Joomla\CMS\Factory;
use Joomla\CMS\Plugin\CMSPlugin;
use Joomla\Component\Scheduler\Administrator\Event\ExecuteTaskEvent;
use Joomla\Component\Scheduler\Administrator\Task\Status;
use Joomla\Component\Scheduler\Administrator\Traits\TaskPluginTrait;
use Joomla\Event\SubscriberInterface;

/**
 * A job for Joomla's Scheduled Tasks: looks up the ratings of races whose deadline has passed. When nothing is due
 * it does nothing. Without it, the first person to open the race desk after a deadline sets it off.
 */
final class Racedesk extends CMSPlugin implements SubscriberInterface
{
    use TaskPluginTrait;

    /** The jobs this plugin offers: their names, texts and methods. */
    protected const TASKS_MAP = [
        'racedesk.ratings' => ['langConstPrefix' => 'PLG_TASK_RACEDESK_RATINGS', 'method' => 'ratings'],
    ];

    protected $autoloadLanguage = true;

    /** The Joomla scheduler events this plugin answers. */
    public static function getSubscribedEvents(): array
    {
        return [
            'onTaskOptionsList' => 'advertiseRoutines',
            'onExecuteTask' => 'standardRoutineHandler',
            'onContentPrepareForm' => 'enhanceTaskItemForm',
        ];
    }

    /** Runs the job, and says in Joomla's task log how it went. */
    private function ratings(ExecuteTaskEvent $event): int
    {
        if (!class_exists(JoomlaApp::class)) {
            $this->logTask('The ISORA Race Desk component is not installed or is disabled.', 'error');

            return Status::KNOCKOUT;
        }

        $app = new JoomlaApp();
        // The emails link to the website, and only a request to the website itself is sure of its address. From the command
        // line they are left for the next page that somebody opens.
        if (Factory::getApplication()->isClient('site')) {
            $app->detailsQuietly();
        }
        $done = $app->ratingsRun();

        if (isset($done['wrong'])) {
            $this->logTask('A rating list could not be read, and is tried again later. ' . $done['wrong'], 'warning');
        } elseif ($done['ran']) {
            $this->logTask('Ratings are up to date. ' . $done['ratings'] . ' new.');
        }

        return Status::OK;
    }
}
