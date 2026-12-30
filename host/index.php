<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */

// The page of the version without Joomla: page.html with the headers that protect it. It has no declare() and no
// new syntax, so that an old PHP can still run it and say that it is too old. That includes a comma after the last
// argument of a call, which PHP before 7.3 cannot read and which the formatter adds to a long one.
if (PHP_VERSION_ID < 80200) {
    http_response_code(500);
    exit('The race desk needs PHP 8.2 or newer. This server runs ' . PHP_VERSION . '.');
}
$policy =
    "Content-Security-Policy: default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'";
header($policy);
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: same-origin');
header('Cache-Control: no-cache');
readfile(__DIR__ . '/page.html');
