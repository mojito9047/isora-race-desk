<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */

namespace Isora\Component\Racedesk\Site\View\Desk;

\defined('_JEXEC') or die();

use Isora\Component\Racedesk\Site\Controller\AccountController;
use Joomla\CMS\Component\ComponentHelper;
use Joomla\CMS\Factory;
use Joomla\CMS\MVC\View\HtmlView as BaseHtmlView;
use Joomla\CMS\Router\Route;
use Joomla\CMS\Session\Session;
use Joomla\CMS\Uri\Uri;
use Joomla\Event\Event;

/**
 * The page the app draws itself in: an empty element (tmpl/desk/default.php), the app's script, and the options the
 * script needs. joomla/js/mount.js takes it from there, and everything else comes through ApiController.
 */
class HtmlView extends BaseHtmlView
{
    /** Sends the page. */
    public function display($tpl = null)
    {
        $app = Factory::getApplication();
        $params = $app->getParams();
        $active = $app->getMenu()->getActive();
        $page = $params->get('page');
        // A media file's address with a few letters made from its contents, so that browsers fetch it again after
        // an update.
        $stamp = static fn(string $file): string => Uri::root(true) .
            '/media/com_racedesk/' .
            $file .
            '?' .
            substr(md5_file(JPATH_ROOT . '/media/com_racedesk/' . $file), 0, 8);
        // This page's own address, and how to come back to it from Joomla's sign-in.
        $here = Route::_(
            'index.php?option=com_racedesk&view=desk' . ($active ? '&Itemid=' . $active->id : ''),
            false,
            Route::TLS_IGNORE,
            true,
        );
        $back = static fn(string $hash): string => '&return=' . base64_encode($here . $hash);

        // RACEDESK in joomla/js/mount.js. `page` is the one the menu item opens.
        $app->allowCache(false);
        self::keepOutOfCache($app);
        $this->getDocument()->addScriptOptions('com_racedesk', [
            'page' => \in_array($page, ['schedule', 'entries', 'results', 'enter', 'register', 'finder', 'admin'], true)
                ? $page
                : 'schedule',
            'url' => $here,
            'css' => $stamp('app.css'),
            'site' => Uri::root(),
            'api' => Uri::root(true) . '/index.php?option=com_racedesk&format=json&task=api.',
            'login' => AccountController::users('login', $back('#enter')),
            'register' => ComponentHelper::getParams('com_users')->get('allowUserRegistration')
                ? Uri::root(true) . '/index.php?option=com_racedesk&task=account.create'
                : '',
            // only for the person signed in, because a site's page cache may share a visitor's page
            'logout' => $app->getIdentity()->guest
                ? ''
                : Route::_(
                    'index.php?option=com_users&task=user.logout&' . Session::getFormToken() . '=1' . $back(''),
                    false,
                ),
        ]);
        self::phone($this->getDocument());
        $this->getDocument()
            ->getWebAssetManager()
            ->registerAndUseStyle('com_racedesk.page', $stamp('page.css'))
            ->registerAndUseScript('com_racedesk.app', $stamp('app.js'), [], ['defer' => true], ['core']);

        parent::display($tpl);
    }

    /**
     * Keeps this page out of Joomla's page cache (System - Page Cache), which would give the next visitors a copy of it.
     * The race desk's own page changes with the settings and with each update. The user plugin uses this for Joomla's
     * account forms.
     */
    public static function keepOutOfCache($app): void
    {
        $app->getDispatcher()->addListener('onPageCacheIsExcluded', static function (Event $event): void {
            if (method_exists($event, 'addResult')) {
                $event->addResult(true);

                return;
            }

            $event->setArgument('result', [...(array) $event->getArgument('result', []), true]); // Joomla before 5.1
        });
    }

    /**
     * On a phone the race desk fills the screen, and can be kept on the home screen with its own icon. The class is set
     * before the page is drawn, so the website around it does not flash up first; if the race desk's script never runs, it comes off again.
     */
    public static function phone($doc): void
    {
        $media = Uri::root(true) . '/media/com_racedesk/icons/';

        $doc->getWebAssetManager()->addInlineScript(
            "if(matchMedia('(max-width:760px)').matches){document.documentElement.classList.add('rd-full');" .
                "addEventListener('load',function(){setTimeout(function(){if(!document.querySelector('body>#racedesk,body>#racedesk-users'))document.documentElement.classList.remove('rd-full')},1500)})}",
        );
        $doc->addHeadLink(Uri::root(true) . '/media/com_racedesk/manifest.webmanifest', 'manifest');
        $doc->addHeadLink($media . 'apple-touch-icon.png', 'apple-touch-icon');
        $doc->setMetaData('theme-color', '#07485a');
        $doc->setMetaData('apple-mobile-web-app-title', 'Race Desk');
        $doc->setMetaData('mobile-web-app-capable', 'yes');
    }
}
