<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use ArrayIterator;
use IteratorAggregate;
use Traversable;

/**
 * The answer to a query, with the few PDOStatement methods the app uses. A server whose database does not go
 * through PDO, as in Joomla, gives this back from q().
 */
final class Rows implements IteratorAggregate
{
    /** rows: what a SELECT found. changed: how many rows another query changed. */
    public function __construct(private array $rows, private int $changed) {}

    /** The next row, or false when there are no more. */
    public function fetch(): array|false
    {
        return array_shift($this->rows) ?? false;
    }

    /** All the rows, or with App::COLUMN only the first column of each. */
    public function fetchAll(int $mode = 0): array
    {
        return $mode === App::COLUMN ? array_map(fn(array $row) => reset($row), $this->rows) : $this->rows;
    }

    /** The first column of the next row. */
    public function fetchColumn(): mixed
    {
        $row = $this->fetch();
        return $row === false ? false : reset($row);
    }

    /** How many rows the query changed. */
    public function rowCount(): int
    {
        return $this->changed;
    }

    /** Lets foreach go through the rows. */
    public function getIterator(): Traversable
    {
        return new ArrayIterator($this->rows);
    }
}
