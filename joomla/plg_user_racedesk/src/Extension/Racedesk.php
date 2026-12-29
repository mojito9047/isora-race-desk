<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */

namespace Isora\Plugin\User\Racedesk\Extension;

\defined('_JEXEC') or die();

use Isora\Component\Racedesk\Administrator\Desk\JoomlaApp;
use Isora\Component\Racedesk\Site\Controller\AccountController;
use Isora\Component\Racedesk\Site\View\Desk\HtmlView;
use Joomla\CMS\Document\HtmlDocument;
use Joomla\CMS\Factory;
use Joomla\CMS\Plugin\CMSPlugin;
use Joomla\CMS\Uri\Uri;
use Joomla\Event\Event;
use Joomla\Event\SubscriberInterface;

/**
 * What the race desk does when Joomla works on accounts: it makes the sign-in and registration pages fit a phone, shows
 * Joomla's messages on them, keeps them out of the website's page cache, and removes a deleted person's details.
 */
final class Racedesk extends CMSPlugin implements SubscriberInterface
{
    /** Joomla events this plugin answers: an account deleted, and a sign-in or registration form being built. */
    public static function getSubscribedEvents(): array
    {
        return ['onUserAfterDelete' => 'forget', 'onContentPrepareForm' => 'frame'];
    }

    /**
     * What Joomla has to tell the person on this page, as plain text: that the account was made, or what was wrong with
     * the form. Each is { text, kind }, kind being 'good', 'note' or 'bad'. Good news comes first, because a note about an
     * email that could not be sent matters less than that the account was made.
     */
    private static function messages($app): array
    {
        $kinds = ['message' => 'good', 'success' => 'good', 'info' => 'note', 'notice' => 'note', 'warning' => 'note'];
        $out = ['good' => [], 'note' => [], 'bad' => []];

        foreach ($app->getMessageQueue() as $message) {
            $text = trim(html_entity_decode(strip_tags((string) $message['message']), ENT_QUOTES | ENT_HTML5, 'UTF-8'));

            if ($text !== '') {
                $kind = $kinds[$message['type']] ?? 'bad';
                $out[$kind][] = ['text' => $text, 'kind' => $kind];
            }
        }

        // With the website's email switched off, every new account would come with a warning about its email.
        if ($out['good'] && !$app->get('mailonline', 1)) {
            $out['note'] = [];
        }

        return array_merge(...array_values($out));
    }

    /**
     * After somebody registered, or made a mistake in a form, Joomla sends them to the website's own sign-in or
     * registration page, which may be one titled for administrators. This sends them on to the same page under the race
     * desk's menu item. Joomla keeps its messages and what was typed for the next page.
     */
    private static function backToDesk($app): void
    {
        $input = $app->getInput();
        $view = $input->getCmd('view', '');

        if (
            $input->getMethod() === 'GET' &&
            \in_array($view, ['login', 'registration'], true) &&
            !$input->getCmd('layout') &&
            JoomlaApp::item('enter')
        ) {
            $app->redirect(AccountController::users($view));
        }
    }

    /**
     * Joomla is making one of its account forms. If the person came from the race desk, the page gets a script
     * (media/users.js) that fills a phone's screen as the race desk does and shows Joomla's messages.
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

            // after a mistake the form holds what one person typed, so the next visitor must not get this page
            HtmlView::keepOutOfCache($app);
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

            if (!$active || $active->component !== 'com_racedesk') {
                self::backToDesk($app);
            }

            // what the script needs to know
            $doc->addScriptOptions('com_racedesk.users', [
                'desk' => $desk,
                'site' => Uri::root(),
                'base' => Uri::root(true),
                'item' => (int) (JoomlaApp::item('enter')->id ?? 0),
                'messages' => self::messages($app),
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
