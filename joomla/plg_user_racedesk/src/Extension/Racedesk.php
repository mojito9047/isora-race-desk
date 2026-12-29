<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */

namespace Isora\Plugin\User\Racedesk\Extension;

\defined('_JEXEC') or die();

use Isora\Component\Racedesk\Administrator\Desk\JoomlaApp;
use Isora\Component\Racedesk\Site\View\Desk\HtmlView;
use Joomla\CMS\Document\HtmlDocument;
use Joomla\CMS\Factory;
use Joomla\CMS\Plugin\CMSPlugin;
use Joomla\CMS\Uri\Uri;
use Joomla\Event\Event;
use Joomla\Event\SubscriberInterface;

/**
 * What the race desk does when Joomla works on accounts: it makes the sign-in and registration pages fit a phone,
 * and removes a deleted person's details.
 */
final class Racedesk extends CMSPlugin implements SubscriberInterface
{
    /** Joomla events this plugin answers: an account deleted, and a sign-in or registration form being built. */
    public static function getSubscribedEvents(): array
    {
        return ['onUserAfterDelete' => 'forget', 'onContentPrepareForm' => 'frame'];
    }

    /**
     * Joomla is making one of its account forms. If the person came from the race desk, the page gets a script
     * (media/users.js) that fills a phone's screen as the race desk does.
     */
    public function frame(Event $event): void
    {
        try {
            $app = Factory::getApplication();
            $form = method_exists($event, 'getForm') ? $event->getForm() : $event->getArguments()[0] ?? null;
            $name = \is_object($form) && method_exists($form, 'getName') ? (string) $form->getName() : '';

            if (!$app->isClient('site') || !str_starts_with($name, 'com_users.') || !class_exists(HtmlView::class)) {
                return;
            }

            $active = $app->getMenu()->getActive();
            $doc = $app->getDocument();

            // after a wrong password or a form with a mistake, Joomla shows its page again away from the race desk's menu item
            $back = (string) (((array) $app->getUserState('users.login.form.data', []))['return'] ?? '');
            $desk = JoomlaApp::address('enter');
            $ours =
                ($active && $active->component === 'com_racedesk') ||
                ($back !== '' &&
                    (str_starts_with($back, $desk) || str_starts_with((string) base64_decode($back, true), $desk)));

            if (!$ours || !($doc instanceof HtmlDocument)) {
                return;
            }

            // what the script needs to know
            $doc->addScriptOptions('com_racedesk.users', [
                'desk' => $desk,
                'site' => Uri::root(),
                'base' => Uri::root(true),
                'item' => (int) (JoomlaApp::item('enter')->id ?? 0),
            ]);
            HtmlView::phone($doc);
            $doc->getWebAssetManager()
                ->registerAndUseStyle('com_racedesk.page', 'media/com_racedesk/page.css', ['version' => 'auto'])
                ->registerAndUseScript(
                    'com_racedesk.users',
                    'media/com_racedesk/users.js',
                    ['version' => 'auto'],
                    ['defer' => true],
                    ['core'],
                );
        } catch (\Throwable $error) {
            // never stop Joomla showing its form
            error_log('ISORA Race Desk: ' . $error->getMessage());
        }
    }

    /** When Joomla deletes an account, remove that person's race desk details too. */
    public function forget(Event $event): void
    {
        $id = (int) ($event->getArgument('subject')['id'] ?? 0);

        if (!$id || !$event->getArgument('deletingResult') || !class_exists(JoomlaApp::class)) {
            return;
        }

        try {
            (new JoomlaApp())->forget($id);
        } catch (\Throwable $error) {
            // never stop Joomla deleting the user
            error_log('ISORA Race Desk: the details of a deleted user could not be removed. ' . $error->getMessage());
        }
    }
}
