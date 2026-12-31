<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */

namespace Isora\Component\Racedesk\Administrator\View\Dashboard;

\defined('_JEXEC') or die();

use Isora\Component\Racedesk\Administrator\Desk\JoomlaApp;
use Joomla\CMS\Component\ComponentHelper;
use Joomla\CMS\Factory;
use Joomla\CMS\Language\Text;
use Joomla\CMS\MVC\View\HtmlView as BaseHtmlView;
use Joomla\CMS\Toolbar\ToolbarHelper;

/**
 * The extension's page in Joomla's administrator (tmpl/dashboard/default.php): a link to the race desk, and what is
 * still to be set up. The race office itself works on the website, not here.
 */
class HtmlView extends BaseHtmlView
{
    /**
     * What has to be set up: done, title, what to do.
     *
     * @var array<int, array{0: bool, 1: string, 2: string}>
     */
    public array $steps = [];

    /** Where the race office is on the website. */
    public string $address = '';

    /** Works out which steps are done, and draws the page. */
    public function display($tpl = null)
    {
        $app = Factory::getApplication();
        $params = ComponentHelper::getParams('com_racedesk');
        $menu = (bool) $app->getMenu('site')->getItems('component', 'com_racedesk');
        $keys = $params->get('paypal_client_id') && $params->get('paypal_secret');
        $paypal = !$keys
            ? 'COM_RACEDESK_STEP_PAYPAL'
            : ($params->get('paypal_mode') === 'live'
                ? 'COM_RACEDESK_STEP_PAYPAL_LIVE'
                : 'COM_RACEDESK_STEP_PAYPAL_TEST');

        $this->address = JoomlaApp::address('admin') . '#admin';
        $this->steps = [
            [$menu, Text::_('COM_RACEDESK_STEP_MENU'), Text::_('COM_RACEDESK_STEP_MENU_DESC')],
            [
                (bool) ComponentHelper::getParams('com_users')->get('allowUserRegistration'),
                Text::_('COM_RACEDESK_STEP_USERS'),
                Text::_('COM_RACEDESK_STEP_USERS_DESC'),
            ],
            [JoomlaApp::ownAddress() !== '', Text::_('COM_RACEDESK_STEP_SITE'), Text::_('COM_RACEDESK_STEP_SITE_DESC')],
            [
                (bool) $app->get('mailonline', 1),
                Text::_('COM_RACEDESK_STEP_MAIL'),
                Text::_('COM_RACEDESK_STEP_MAIL_DESC'),
            ],
            [(bool) $keys, Text::_($paypal), Text::_('COM_RACEDESK_STEP_PAYPAL_DESC')],
        ];

        ToolbarHelper::title(Text::_('COM_RACEDESK'), 'flag');

        if (
            $app->getIdentity()->authorise('core.admin', 'com_racedesk') ||
            $app->getIdentity()->authorise('core.options', 'com_racedesk')
        ) {
            ToolbarHelper::preferences('com_racedesk');
        }

        parent::display($tpl);
    }
}
