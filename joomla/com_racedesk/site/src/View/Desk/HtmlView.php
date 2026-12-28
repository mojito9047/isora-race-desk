<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */

namespace Isora\Component\Racedesk\Site\View\Desk;

\defined('_JEXEC') or die;

use Isora\Component\Racedesk\Site\Controller\AccountController;
use Joomla\CMS\Component\ComponentHelper;
use Joomla\CMS\Factory;
use Joomla\CMS\MVC\View\HtmlView as BaseHtmlView;
use Joomla\CMS\Router\Route;
use Joomla\CMS\Session\Session;
use Joomla\CMS\Uri\Uri;

/** The page the app draws itself in. Everything else comes through ApiController. */
class HtmlView extends BaseHtmlView
{
    public function display($tpl = null)
    {
        $app    = Factory::getApplication();
        $params = $app->getParams();
        $active = $app->getMenu()->getActive();
        $page   = $params->get('page');
        $stamp  = static fn (string $f): string => Uri::root(true) . '/media/com_racedesk/' . $f . '?' . substr(md5_file(JPATH_ROOT . '/media/com_racedesk/' . $f), 0, 8);
        $here   = Route::_('index.php?option=com_racedesk&view=desk' . ($active ? '&Itemid=' . $active->id : ''), false, Route::TLS_IGNORE, true);
        $back   = static fn (string $hash): string => '&return=' . base64_encode($here . $hash);

        $app->allowCache(false);
        $this->getDocument()->addScriptOptions('com_racedesk', [
            'page'     => \in_array($page, ['schedule', 'entries', 'results', 'enter', 'register', 'finder', 'admin'], true) ? $page : 'schedule',
            'url'      => $here,
            'css'      => $stamp('app.css'),
            'api'      => Uri::root(true) . '/index.php?option=com_racedesk&format=json&task=api.',
            'login'    => AccountController::users('login', $back('#enter')),
            'register' => ComponentHelper::getParams('com_users')->get('allowUserRegistration') ? Uri::root(true) . '/index.php?option=com_racedesk&task=account.create' : '',
            // only for the person signed in, because a site's page cache may share a visitor's page
            'logout'   => $app->getIdentity()->guest ? '' : Route::_('index.php?option=com_users&task=user.logout&' . Session::getFormToken() . '=1' . $back(''), false),
        ]);
        $this->getDocument()->getWebAssetManager()
            ->registerAndUseStyle('com_racedesk.page', $stamp('page.css'))
            ->registerAndUseScript('com_racedesk.app', $stamp('app.js'), [], ['defer' => true], ['core']);

        parent::display($tpl);
    }
}
