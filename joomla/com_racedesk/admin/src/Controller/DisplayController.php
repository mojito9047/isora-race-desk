<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */

namespace Isora\Component\Racedesk\Administrator\Controller;

\defined('_JEXEC') or die();

use Joomla\CMS\MVC\Controller\BaseController;

/** Shows the extension's only page in Joomla's administrator: Components, ISORA Race Desk. */
class DisplayController extends BaseController
{
    protected $default_view = 'dashboard';
}
