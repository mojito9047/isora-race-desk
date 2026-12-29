<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */

\defined('_JEXEC') or die();

use Isora\Plugin\Task\Racedesk\Extension\Racedesk;
use Joomla\CMS\Extension\PluginInterface;
use Joomla\CMS\Factory;
use Joomla\CMS\Plugin\PluginHelper;
use Joomla\DI\Container;
use Joomla\DI\ServiceProviderInterface;
use Joomla\Event\DispatcherInterface;

// Tells Joomla how to make the task plugin. Joomla reads this file by itself.
return new class implements ServiceProviderInterface {
    public function register(Container $container): void
    {
        $container->set(PluginInterface::class, static function (Container $container) {
            $plugin = new Racedesk(
                $container->get(DispatcherInterface::class),
                (array) PluginHelper::getPlugin('task', 'racedesk'),
            );
            $plugin->setApplication(Factory::getApplication());

            return $plugin;
        });
    }
};
