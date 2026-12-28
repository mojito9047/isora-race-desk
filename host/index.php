<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
if (PHP_VERSION_ID < 80100) {
    http_response_code(500);
    exit('The race desk needs PHP 8.1 or newer. This server runs ' . PHP_VERSION . '.');
}
header(
    "Content-Security-Policy: default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'",
);
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: same-origin');
header('Cache-Control: no-cache');
readfile(__DIR__ . '/page.html');
