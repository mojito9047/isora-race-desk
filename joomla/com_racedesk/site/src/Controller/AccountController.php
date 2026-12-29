<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */

namespace Isora\Component\Racedesk\Site\Controller;

\defined('_JEXEC') or die();

use Isora\Component\Racedesk\Administrator\Desk\JoomlaApp;
use Joomla\CMS\Component\ComponentHelper;
use Joomla\CMS\MVC\Controller\BaseController;
use Joomla\CMS\Uri\Uri;

/** Links between the race desk and Joomla's own account pages. */
class AccountController extends BaseController
{
    /**
     * task=account.create: goes to Joomla's registration page. Joomla would afterwards sign people in to their
     * profile, so it is told to bring them back to the race desk. Somebody already signed in, or a site that does
     * not let people register, goes straight back.
     */
    public function create()
    {
        $back = JoomlaApp::address('enter') . '#enter';

        if (
            !$this->app->getIdentity()->guest ||
            !ComponentHelper::getParams('com_users')->get('allowUserRegistration')
        ) {
            $this->setRedirect($back);

            return;
        }

        $this->app->setUserState('users.login.form.data', ['return' => $back]);
        $this->setRedirect(self::users('registration'));
    }

    /**
     * A page of Joomla's Users component, shown under the race desk's own menu item. Left to itself, Joomla uses the
     * first login item on the site, which may be one meant for administrators, title and all.
     */
    public static function users(string $view, string $more = ''): string
    {
        $item = JoomlaApp::item('enter');

        return Uri::root(true) .
            '/index.php?option=com_users&view=' .
            $view .
            ($item ? '&Itemid=' . $item->id : '') .
            $more;
    }
}
