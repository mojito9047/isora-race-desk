<?php
// Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE.
// Loaded before every page of the server in harness.js. It gives the race desk another date and time: the file
// /tmp/clock holds how many milliseconds to add. The pages in the browser follow the server's clock by themselves.
declare(strict_types=1);

namespace Isora\RaceDesk;

/** Stands before PHP's own microtime() for the code of the race desk. App::now() asks it. */
function microtime(bool $asFloat = false): float
{
    return \microtime(true) + (float) @file_get_contents('/tmp/clock') / 1000;
}
