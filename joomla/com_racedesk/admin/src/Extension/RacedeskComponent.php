<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */

namespace Isora\Component\Racedesk\Administrator\Extension;

\defined('_JEXEC') or die();

use Joomla\CMS\Component\Router\RouterServiceInterface;
use Joomla\CMS\Component\Router\RouterServiceTrait;
use Joomla\CMS\Extension\MVCComponent;

/** The extension as Joomla knows it. The trait is what makes Joomla use our Router. */
class RacedeskComponent extends MVCComponent implements RouterServiceInterface
{
    use RouterServiceTrait;
}
