<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */

namespace Isora\Component\Racedesk\Site\Controller;

\defined('_JEXEC') or die();

use Joomla\CMS\MVC\Controller\BaseController;

/** Shows a page of the extension when the address names no task. There is only one: the race desk. */
class DisplayController extends BaseController
{
    protected $default_view = 'desk';
}
