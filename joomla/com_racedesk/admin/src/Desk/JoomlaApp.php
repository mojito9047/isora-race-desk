<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */

namespace Isora\Component\Racedesk\Administrator\Desk;

\defined('_JEXEC') or die();

use Isora\RaceDesk\App;
use Isora\RaceDesk\Rows;
use Joomla\CMS\Component\ComponentHelper;
use Joomla\CMS\Factory;
use Joomla\CMS\Mail\MailerFactoryInterface;
use Joomla\CMS\Router\Route;
use Joomla\CMS\User\User;
use Joomla\CMS\User\UserFactoryInterface;
use Joomla\Database\DatabaseInterface;
use Joomla\Database\ParameterType;

require_once \dirname(__DIR__, 2) . '/lib/app.php';

/**
 * The race desk on Joomla's own database, accounts and mail. The rules themselves are in lib/, shared with the
 * version that runs outside Joomla. A person's id here is 'j' and their Joomla user number.
 */
class JoomlaApp extends App
{
    private DatabaseInterface $joomla;

    /** @var array<string, ?array> */
    private array $people = [];

    /** Uses Joomla's own database connection and site settings in place of config.php. */
    public function __construct()
    {
        $this->joomla = Factory::getContainer()->get(DatabaseInterface::class);
        $site = Factory::getApplication()->getConfig();
        $params = ComponentHelper::getParams('com_racedesk');
        $paypal = [
            'mode' => $params->get('paypal_mode', 'sandbox'),
            'client_id' => trim((string) $params->get('paypal_client_id', '')),
            'secret' => trim((string) $params->get('paypal_secret', '')),
        ];

        if ($params->get('paypal_api')) {
            // only the automated tests set this
            $paypal['api'] = $params->get('paypal_api');
        }

        $ratings = [];

        foreach (['irc', 'ytc'] as $scheme) {
            // an address saved empty switches that list off; one never saved means the usual one
            if ($params->exists('ratings_' . $scheme)) {
                $ratings[$scheme] = (string) $params->get('ratings_' . $scheme);
            }
        }

        $this->config = [
            'dsn' => 'mysql',
            'url' => '',
            // empty while the site's outgoing mail is switched off, so the app offers a link to copy instead
            'mail_from' => $site->get('mailonline', 1) ? (string) $site->get('mailfrom') : '',
            'paypal' => $paypal,
            'ratings' => $ratings,
        ];
    }

    /** Runs one query through Joomla's database driver. {name} becomes #__racedesk_name. */
    public function q(string $sql, array $args = []): Rows
    {
        $count = 0;
        $sql = preg_replace('/\{(\w+)\}/', '#__racedesk_$1', $sql);
        $sql = preg_replace_callback(
            '/\?/',
            static function () use (&$count) {
                return ':rd' . $count++;
            },
            $sql,
        );

        $query = $this->joomla->getQuery(true)->setQuery($sql);
        $args = array_values($args);

        foreach ($args as $i => $value) {
            $type = \is_int($value)
                ? ParameterType::INTEGER
                : ($value === null
                    ? ParameterType::NULL
                    : ParameterType::STRING);
            $query->bind(':rd' . $i, $args[$i], $type);
        }

        $this->joomla->setQuery($query);

        if (preg_match('/^\s*SELECT/i', $sql)) {
            return new Rows($this->joomla->loadAssocList() ?: [], 0);
        }

        $this->joomla->execute();

        return new Rows([], $this->joomla->getAffectedRows());
    }

    /** One change inside a Joomla transaction, with the next revision number, as App::change does. */
    protected function change(callable $work): mixed
    {
        $this->joomla->transactionStart();

        try {
            $this->q("UPDATE {meta} SET v = v + 1 WHERE k = 'rev'");
            $out = $work((int) $this->q("SELECT v FROM {meta} WHERE k = 'rev'")->fetchColumn());
            $this->joomla->transactionCommit();

            return $out;
        } catch (\Throwable $error) {
            $this->joomla->transactionRollback();

            throw $error;
        }
    }

    /** Clubs, the 2026 season and the draft 2027 season, once, when the race office first opens a new installation. */
    public function seed(): void
    {
        if ($this->q("SELECT v FROM {meta} WHERE k = 'seeded'")->fetch()) {
            return;
        }

        $this->change(function (int $rev) {
            if ($this->q("SELECT v FROM {meta} WHERE k = 'seeded'")->fetch()) {
                return;
            }

            if (!$this->q('SELECT id FROM {docs} LIMIT 1')->fetch()) {
                foreach (json_decode(require \dirname(__DIR__, 2) . '/lib/seed.php') as $path => $doc) {
                    [$col, $id] = explode('/', $path, 2);
                    $this->store(
                        $rev,
                        $col,
                        $id,
                        json_encode(
                            $doc,
                            JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION,
                        ),
                    );
                }
            }

            $this->q("INSERT INTO {meta} (k, v) VALUES ('seeded', 1)");
        });
    }

    /* ---------- people are the site's own users ---------- */
    public static function person(?User $user): ?array
    {
        if (!$user || !$user->id || $user->block) {
            return null;
        }

        return [
            'id' => 'j' . $user->id,
            'name' => $user->name,
            'email' => mb_strtolower($user->email),
            'role' => $user->authorise('racedesk.office', 'com_racedesk') ? 'admin' : 'competitor',
        ];
    }

    /** A Joomla account as the race desk sees it. Race desk ids are 'j' and the Joomla user id. */
    public function userById(string $id): ?array
    {
        if (!\array_key_exists($id, $this->people)) {
            $count = preg_match('/^j(\d{1,10})$/', $id, $match) ? (int) $match[1] : 0;
            // checked first, because Joomla writes a warning on the page for a user who is gone
            $known =
                $count &&
                $this->joomla
                    ->setQuery(
                        $this->joomla
                            ->getQuery(true)
                            ->select('id')
                            ->from('#__users')
                            ->where('id = ' . $count),
                    )
                    ->loadResult();

            $this->people[$id] = $known
                ? self::person(Factory::getContainer()->get(UserFactoryInterface::class)->loadUserById($count))
                : null;
        }

        return $this->people[$id];
    }

    /** A Joomla user has been deleted: their contact details, crew places and lists go too. Accepted entries and payments stay. */
    public function forget(int $userId): void
    {
        $id = 'j' . $userId;
        $this->crewForget($id);
        $this->change(function (int $rev) use ($id) {
            $this->store($rev, 'portal', $id, null);
            $this->store($rev, 'feedback', $id, null);
        });
    }

    /** Sends through Joomla's mailer, so the site's own mail settings (and its off switch) apply. */
    protected function mail(string $to, string $subject, string $text): void
    {
        try {
            $mailer = Factory::getContainer()->get(MailerFactoryInterface::class)->createMailer();
            $mailer->addRecipient($to);
            $mailer->setSubject($subject);
            $mailer->setBody($text);
            $sent = $mailer->send() === true;
        } catch (\Throwable $error) {
            $sent = false;
        }

        if (!$sent) {
            error_log('ISORA Race Desk: an email could not be sent. Check the mail settings in Joomla.');
        }
    }

    /** The public address of a boat photo on this site, for the YB fleet sheet. */
    protected function photoUrl(string $id): string
    {
        return preg_match('/^[0-9a-f]{32}$/', $id) && $this->doc('photos', $id)
            ? \Joomla\CMS\Uri\Uri::root() . 'index.php?option=com_racedesk&format=json&task=api.call&a=photo&id=' . $id
            : '';
    }

    /* ---------- where the app is on this site ---------- */
    protected function page(string $query): string
    {
        return self::address('enter', $query);
    }

    /** The menu item that opens this page of the app if there is one, else any menu item for the app. */
    public static function item(string $page): ?object
    {
        $items = Factory::getApplication()->getMenu('site')->getItems('component', 'com_racedesk') ?: [];
        $best = $items[0] ?? null;

        foreach ($items as $item) {
            if ($item->getParams()->get('page') === $page) {
                return $item;
            }
        }

        return $best;
    }

    /** The address of the app's page. */
    public static function address(string $page, string $query = ''): string
    {
        $best = self::item($page);
        $url =
            'index.php?option=com_racedesk&view=desk' .
            ($best ? '&Itemid=' . $best->id : '') .
            ($query === '' ? '' : '&' . $query);

        return Route::link('site', $url, false, Route::TLS_IGNORE, true);
    }
}
