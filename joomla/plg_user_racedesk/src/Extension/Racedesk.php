<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */

namespace Isora\Plugin\User\Racedesk\Extension;

\defined('_JEXEC') or die();

use Isora\Component\Racedesk\Administrator\Desk\JoomlaApp;
use Isora\Component\Racedesk\Administrator\Desk\SignIn;
use Isora\Component\Racedesk\Site\Controller\AccountController;
use Isora\Component\Racedesk\Site\View\Desk\HtmlView;
use Joomla\CMS\Document\HtmlDocument;
use Joomla\CMS\Factory;
use Joomla\CMS\Form\Form;
use Joomla\CMS\Plugin\CMSPlugin;
use Joomla\CMS\Uri\Uri;
use Joomla\Event\Event;
use Joomla\Event\SubscriberInterface;

/**
 * What the race desk does when Joomla works on accounts: it makes the sign-in and registration pages fit a phone, shows
 * Joomla's messages on them, keeps them out of the website's page cache, asks for an email address instead of a username,
 * and removes a deleted person's details.
 */
final class Racedesk extends CMSPlugin implements SubscriberInterface
{
    /** Joomla events this plugin answers: an account deleted, and one of its account forms being built or filled in. */
    public static function getSubscribedEvents(): array
    {
        return [
            'onUserAfterDelete' => 'forget',
            'onContentPrepareForm' => 'prepareForm',
            'onContentPrepareData' => 'giveUsername',
        ];
    }

    /** Joomla's messages speak of a username and password. People here have an email address and a password. */
    private static function reword($app): void
    {
        $wording = [
            'Username and password' => 'Email address and password',
            'username and password' => 'email address and password',
        ];

        foreach ($app->getMessageQueue(true) as $message) {
            $app->enqueueMessage(strtr((string) $message['message'], $wording), $message['type']);
        }
    }

    /** Asks for an email address on Joomla's sign-in and registration forms. */
    private static function askForEmail(Form $form): void
    {
        if ($form->getName() === 'com_users.login') {
            // an account from before may still use its username, so the box takes both
            $form->setFieldAttribute('username', 'label', 'Email address (or username)');
            $form->setFieldAttribute('username', 'inputmode', 'email');
            $form->setFieldAttribute('username', 'class', ''); // its check refuses o'brien@example.com
        }

        if ($form->getName() === 'com_users.registration') {
            $form->removeField('username');
            // The email address moves above the passwords, marked as what people sign in with, because browsers keep the
            // box before the password together with it.
            $form->setFieldAttribute('email1', 'autocomplete', 'username');

            foreach (['password1', 'password2'] as $name) {
                $field = new \SimpleXMLElement($form->getFieldXml($name)->asXML());
                $form->removeField($name);
                $form->setField($field, null, true, 'default');
            }
        }
    }

    /** The registration form that was sent, if it came without a username. Null for any other request. */
    private static function sentWithoutUsername($app): ?array
    {
        $sent = $app->getInput()->post->get('jform', [], 'array');

        return isset($sent['email1']) && \is_string($sent['email1']) && !isset($sent['username']) ? $sent : null;
    }

    /**
     * Joomla is putting together the details for a new account. If the form had no box for a username, the account gets
     * one made from the email address.
     */
    public function giveUsername(Event $event): void
    {
        $context = $event->getArgument('context', $event->getArgument(0)); // by number in Joomla before 5.0
        $details = $event->getArgument('data', $event->getArgument(1));
        $app = Factory::getApplication();

        if ($context !== 'com_users.registration' || !\is_object($details) || !$app->isClient('site')) {
            return;
        }

        $sent = self::sentWithoutUsername($app);

        if ($sent && class_exists(SignIn::class)) {
            $details->username = SignIn::newUsername($sent['email1']);
        }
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
     * Joomla is making one of its account forms.
     *
     * Always: the page is kept out of the cache, and the two forms that people reach from an email, or by sending
     * them, work with an email address.
     *
     * If the person came from the race desk also: they are sent back under its menu item (and then this does not
     * return), the form asks for an email address instead of a username, and the page gets media/users.js, which fills a
     * phone's screen as the race desk does and shows Joomla's messages.
     */
    public function prepareForm(Event $event): void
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

            // People come to these two from an email, or by sending the form, and then not always from the race desk.
            if ($name === 'com_users.reset_confirm') {
                $form->setFieldAttribute('username', 'label', 'Email address (or username)');
                $form->setFieldAttribute('username', 'filter', SignIn::class . '::usernameFor');
            } elseif ($name === 'com_users.registration' && self::sentWithoutUsername($app)) {
                $form->removeField('username');
            }

            $active = $app->getMenu()->getActive();
            $doc = $app->getDocument();

            // after a wrong password or a form with a mistake, Joomla shows its page again away from the race desk's menu item
            $back = (string) (((array) $app->getUserState('users.login.form.data', []))['return'] ?? '');
            $desk = JoomlaApp::address('enter');
            $ours =
                ($active && $active->component === 'com_racedesk') ||
                JoomlaApp::isDesk($back) ||
                JoomlaApp::isDesk((string) base64_decode($back, true));

            if (!$ours || !($doc instanceof HtmlDocument)) {
                return;
            }

            if (!$active || $active->component !== 'com_racedesk') {
                self::backToDesk($app);
            }

            // the form comes back here after a mistake, and the next page should still know where the person came from
            if ($back === '' && $name === 'com_users.registration') {
                $app->setUserState('users.login.form.data', ['return' => $desk . '#enter']);
            }

            self::askForEmail($form);
            self::reword($app);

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
