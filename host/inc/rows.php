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

/** The answer to a query, with the few PDOStatement methods the app uses, for hosts with their own database layer. */
final class Rows implements IteratorAggregate
{
    public function __construct(private array $rows, private int $changed)
    {
    }

    public function fetch(): array|false
    {
        return array_shift($this->rows) ?? false;
    }

    public function fetchAll(int $mode = 0): array
    {
        return $mode === App::COLUMN ? array_map(fn (array $r) => reset($r), $this->rows) : $this->rows;
    }

    public function fetchColumn(): mixed
    {
        $r = $this->fetch();
        return $r === false ? false : reset($r);
    }

    public function rowCount(): int
    {
        return $this->changed;
    }

    public function getIterator(): Traversable
    {
        return new ArrayIterator($this->rows);
    }
}
