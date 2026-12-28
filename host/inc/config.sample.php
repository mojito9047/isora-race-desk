<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
// Copy this file to config.php and fill it in. Never put config.php anywhere public.
return [
    // Use a database of its own, or Joomla's database with a prefix that nothing else uses.
    'dsn'      => 'mysql:host=localhost;dbname=DATABASE_NAME;charset=utf8mb4',
    'user'     => 'DATABASE_USER',
    'password' => 'DATABASE_PASSWORD',
    'prefix'   => 'racedesk_',

    // The address of this folder, starting with https:// and ending without a slash.
    'url'      => 'https://isora.org/racedesk',

    // Emails (confirm address, reset password) are sent from here. Use an address on your own domain.
    'mail_from' => 'racing@isora.org',

    // Entry fees through PayPal. Leave client_id empty to switch it off. Get the client ID and secret at
    // developer.paypal.com, Apps & Credentials. Keep mode on 'sandbox', where no real money moves, until
    // ISORA has tested it, then put in the live keys and change mode to 'live'.
    'paypal' => ['mode' => 'sandbox', 'client_id' => '', 'secret' => ''],

    // The published rating lists. Leave this out to use the usual addresses. An empty address switches that list off.
    // 'ratings' => ['irc' => 'https://…/ClubListing.csv', 'ytc' => 'https://docs.google.com/spreadsheets/d/…'],

    // A long random phrase. It is asked for once, when you create the first race office account.
    'setup_key' => '',
];
