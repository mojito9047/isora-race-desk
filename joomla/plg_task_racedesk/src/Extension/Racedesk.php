<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */

namespace Isora\Plugin\Task\Racedesk\Extension;

\defined('_JEXEC') or die();

use Isora\Component\Racedesk\Administrator\Desk\JoomlaApp;
use Joomla\CMS\Plugin\CMSPlugin;
use Joomla\Component\Scheduler\Administrator\Event\ExecuteTaskEvent;
use Joomla\Component\Scheduler\Administrator\Task\Status;
use Joomla\Component\Scheduler\Administrator\Traits\TaskPluginTrait;
use Joomla\Event\SubscriberInterface;

/** Scheduled task: look up the ratings of races whose deadline has passed. It does nothing when nothing is due. */
final class Racedesk extends CMSPlugin implements SubscriberInterface
{
    use TaskPluginTrait;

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

    /** The scheduled task: read the rating lists if they are due. */
    private function ratings(ExecuteTaskEvent $event): int
    {
        if (!class_exists(JoomlaApp::class)) {
            $this->logTask('The ISORA Race Desk component is not installed or is disabled.', 'error');

            return Status::KNOCKOUT;
        }

        $done = (new JoomlaApp())->ratingsRun();

        if (isset($done['wrong'])) {
            $this->logTask('A rating list could not be read, and is tried again later. ' . $done['wrong'], 'warning');
        } elseif ($done['ran']) {
            $this->logTask('Ratings are up to date. ' . $done['ratings'] . ' new.');
        }

        return Status::OK;
    }
}
