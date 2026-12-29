<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */

\defined('_JEXEC') or die();

use Isora\Plugin\Authentication\Racedesk\Extension\Racedesk;
use Joomla\CMS\Extension\PluginInterface;
use Joomla\CMS\Plugin\PluginHelper;
use Joomla\DI\Container;
use Joomla\DI\ServiceProviderInterface;
use Joomla\Event\DispatcherInterface;

// Tells Joomla how to make the sign-in plugin. Joomla reads this file by itself.
return new class implements ServiceProviderInterface {
    public function register(Container $container)
    {
        $container->set(
            PluginInterface::class,
            fn(Container $container) => new Racedesk(
                $container->get(DispatcherInterface::class),
                (array) PluginHelper::getPlugin('authentication', 'racedesk'),
            ),
        );
    }
};
