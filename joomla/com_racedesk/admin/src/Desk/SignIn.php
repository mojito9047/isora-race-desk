<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */

namespace Isora\Component\Racedesk\Administrator\Desk;

\defined('_JEXEC') or die();

use Joomla\CMS\Factory;
use Joomla\CMS\String\PunycodeHelper;
use Joomla\Database\DatabaseInterface;

/**
 * Lets people use their email address where Joomla wants a username.
 *
 * Joomla cannot do without usernames, so each account still has one. Accounts made before keep theirs, and it goes on
 * working. New accounts get one made from their email address, and nobody has to know it. The authentication plugin
 * (joomla/plg_authentication_racedesk) uses this at sign-in, and the user plugin (joomla/plg_user_racedesk) uses it for
 * registration and for a forgotten password.
 */
final class SignIn
{
    /** Characters that Joomla does not allow in a username. An email address may have some, as in o'brien@example.com. */
    private const NOT_IN_USERNAMES = '/[<>"\'%;()&\\\\\/\s]/';

    /**
     * The one account with this email address: { id, username, email, password }, the last as Joomla keeps it. Null if
     * there is none, or more than one, because then nobody can say whose it is.
     */
    public static function accountFor(string $email): ?object
    {
        $email = self::asKept($email);

        if (!str_contains($email, '@')) {
            return null;
        }

        $db = Factory::getContainer()->get(DatabaseInterface::class);
        $query = $db
            ->getQuery(true)
            ->select($db->quoteName(['id', 'username', 'email', 'password']))
            ->from($db->quoteName('#__users'))
            ->where($db->quoteName('email') . ' = :email')
            ->bind(':email', $email);
        // the database takes é and e for the same letter, which two people's addresses are not
        $found = array_filter(
            $db->setQuery($query)->loadObjectList(),
            fn(object $account): bool => self::asKept($account->email) === $email,
        );

        return \count($found) === 1 ? reset($found) : null;
    }

    /**
     * The username to use for what somebody typed: the account's own if they typed its email address, and otherwise what
     * they typed, cleaned as Joomla cleans usernames. Joomla's password reset calls this as the filter of its box.
     */
    public static function usernameFor($typed): string
    {
        $typed = \is_string($typed) ? $typed : '';

        return self::accountFor($typed)->username ?? trim(preg_replace('/[\x00-\x1F\x7F<>"\'%&]/', '', $typed));
    }

    /**
     * A username for a new account: its email address, with a dash for each character that usernames cannot have, and a
     * number after it if somebody has that username already.
     */
    public static function newUsername(string $email): string
    {
        // Joomla keeps at most 150 characters: 140 leaves room for a number
        $wanted = substr(preg_replace(self::NOT_IN_USERNAMES, '-', self::asKept($email)), 0, 140);
        $username = $wanted;

        for ($number = 2; self::taken($username); $number++) {
            $username = $wanted . '-' . $number;
        }

        return $username;
    }

    /** Whether an account has this username. */
    private static function taken(string $username): bool
    {
        $db = Factory::getContainer()->get(DatabaseInterface::class);
        $query = $db
            ->getQuery(true)
            ->select('COUNT(*)')
            ->from($db->quoteName('#__users'))
            ->where($db->quoteName('username') . ' = :username')
            ->bind(':username', $username);

        return (bool) $db->setQuery($query)->loadResult();
    }

    /** An email address as Joomla keeps it, in small letters so that two can be compared. */
    private static function asKept(string $email): string
    {
        return strtolower(PunycodeHelper::emailToPunycode(trim($email)));
    }
}
