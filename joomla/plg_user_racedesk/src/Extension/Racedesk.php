<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */

namespace Isora\Plugin\User\Racedesk\Extension;

\defined('_JEXEC') or die;

use Isora\Component\Racedesk\Administrator\Desk\JoomlaApp;
use Joomla\CMS\Plugin\CMSPlugin;
use Joomla\Event\Event;
use Joomla\Event\SubscriberInterface;

final class Racedesk extends CMSPlugin implements SubscriberInterface
{
    public static function getSubscribedEvents(): array
    {
        return ['onUserAfterDelete' => 'forget'];
    }

    public function forget(Event $event): void
    {
        $id = (int) ($event->getArgument('subject')['id'] ?? 0);

        if (!$id || !$event->getArgument('deletingResult') || !class_exists(JoomlaApp::class)) {
            return;
        }

        try {
            (new JoomlaApp())->forget($id);
        } catch (\Throwable $e) { // never stop Joomla deleting the user
            error_log('ISORA race desk: the details of a deleted user could not be removed. ' . $e->getMessage());
        }
    }
}
