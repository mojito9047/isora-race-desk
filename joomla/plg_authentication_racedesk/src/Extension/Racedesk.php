<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */

namespace Isora\Plugin\Authentication\Racedesk\Extension;

\defined('_JEXEC') or die();

use Isora\Component\Racedesk\Administrator\Desk\SignIn;
use Joomla\CMS\Application\CMSApplicationInterface;
use Joomla\CMS\Authentication\Authentication;
use Joomla\CMS\Factory;
use Joomla\CMS\Filter\InputFilter;
use Joomla\CMS\Plugin\CMSPlugin;
use Joomla\CMS\User\UserFactoryInterface;
use Joomla\CMS\User\UserHelper;
use Joomla\Event\Event;
use Joomla\Event\SubscriberInterface;

/**
 * Signs people in on the website with their email address and password.
 *
 * Joomla's own plugin (Authentication - Joomla) does usernames, and this one adds email addresses beside it. It says
 * nothing when it cannot sign somebody in: the answer is then the one Joomla's own plugin gives, the same for an unknown
 * address as for a wrong password, so that nobody can find out here who has an account.
 */
final class Racedesk extends CMSPlugin implements SubscriberInterface
{
    /** The one Joomla event this plugin answers: somebody is signing in. */
    public static function getSubscribedEvents(): array
    {
        return ['onUserAuthenticate' => 'authenticate'];
    }

    /** Signs somebody in if they typed the email address and the password of an account. */
    public function authenticate(Event $event): void
    {
        try {
            $app = Factory::getApplication();

            // the administrator area keeps Joomla's own sign-in, with usernames only
            if (!$app->isClient('site') || !class_exists(SignIn::class)) {
                return;
            }

            $credentials = $event->getArgument('credentials');
            $email = self::typed($app, (string) ($credentials['username'] ?? ''));
            $password = (string) ($credentials['password'] ?? '');

            if ($password !== '' && str_contains($email, '@')) {
                $this->tryEmail($event, $app, $email, $password);
            }
        } catch (\Throwable $error) {
            // never stop Joomla's own sign-in
            error_log('ISORA Race Desk: ' . $error->getMessage());
        }
    }

    /**
     * What was typed as the username. Joomla has already taken out the characters that usernames cannot have, such as
     * the ' of o'brien@example.com, so an email address is read again from the form.
     */
    private static function typed(CMSApplicationInterface $app, string $username): string
    {
        $raw = $app->getInput()->post->get('username', '', 'RAW');
        $same = \is_string($raw) && InputFilter::getInstance()->clean($raw, 'USERNAME') === $username;

        return $same ? $raw : $username;
    }

    /** Checks the password of the account with this email address, and tells Joomla if it is right. */
    private function tryEmail(Event $event, CMSApplicationInterface $app, string $email, string $password): void
    {
        $account = SignIn::accountFor($email);

        if (!$account) {
            // as much work as checking a password, so that the time taken does not show that there is no such account
            UserHelper::hashPassword($password);

            return;
        }

        if (!UserHelper::verifyPassword($password, $account->password, $account->id)) {
            return;
        }

        $user = Factory::getContainer()->get(UserFactoryInterface::class)->loadUserById((int) $account->id);

        // while the website is offline only some people may sign in, as with Joomla's own plugin
        if ($app->get('offline') && !$user->authorise('core.login.offline')) {
            return;
        }

        $response = $event->getArgument('subject');
        // the kind of sign-in, not the name of this plugin: a password checked against Joomla's own accounts, as Joomla's
        // plugin for usernames says
        $response->type = 'Joomla';
        $response->username = $user->username;
        $response->email = $user->email;
        $response->fullname = $user->name;
        $response->language = $user->getParam('language');
        $response->status = Authentication::STATUS_SUCCESS;
        $response->error_message = '';
        $event->stopPropagation();
    }
}
