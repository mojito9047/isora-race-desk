<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */

\defined('_JEXEC') or die();

use Isora\Component\Racedesk\Administrator\Extension\RacedeskComponent;
use Joomla\CMS\Component\Router\RouterFactoryInterface;
use Joomla\CMS\Dispatcher\ComponentDispatcherFactoryInterface;
use Joomla\CMS\Extension\ComponentInterface;
use Joomla\CMS\Extension\Service\Provider\ComponentDispatcherFactory;
use Joomla\CMS\Extension\Service\Provider\MVCFactory;
use Joomla\CMS\Extension\Service\Provider\RouterFactory;
use Joomla\CMS\MVC\Factory\MVCFactoryInterface;
use Joomla\DI\Container;
use Joomla\DI\ServiceProviderInterface;

// Tells Joomla how to make the extension. Joomla reads this file by itself; it is the usual one for a component,
// with a router.
return new class implements ServiceProviderInterface {
    public function register(Container $container)
    {
        $container->registerServiceProvider(new MVCFactory('\\Isora\\Component\\Racedesk'));
        $container->registerServiceProvider(new ComponentDispatcherFactory('\\Isora\\Component\\Racedesk'));
        $container->registerServiceProvider(new RouterFactory('\\Isora\\Component\\Racedesk'));

        $container->set(ComponentInterface::class, function (Container $container) {
            $component = new RacedeskComponent($container->get(ComponentDispatcherFactoryInterface::class));
            $component->setMVCFactory($container->get(MVCFactoryInterface::class));
            $component->setRouterFactory($container->get(RouterFactoryInterface::class));

            return $component;
        });
    }
};
