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
 * The race desk inside Joomla. The rules are all in App (host/inc, copied to lib/ in the package), shared with the
 * version that runs without Joomla. This class only replaces what Joomla does itself: the database, the accounts,
 * the mail and the addresses of pages.
 *
 * A person's id is 'j' and their Joomla user number, such as 'j42'. Race office access is a Joomla permission,
 * racedesk.office.
 */
class JoomlaApp extends App
{
    /** Joomla's database connection. */
    private DatabaseInterface $joomla;

    /**
     * Accounts looked up during this request: id => person, or null for one that does not exist or is blocked.
     *
     * @var array<string, ?array>
     */
    private array $people = [];

    /**
     * Takes the settings from Joomla and from the extension's Options, where the other version reads config.php.
     * The parent's constructor is not called, because it would open a database connection of its own.
     */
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
            // Empty while the site's outgoing mail is switched off, or nobody has said what the website's address is
            // (see ownAddress()). The app then offers a link to copy instead.
            'mail_from' => $site->get('mailonline', 1) && self::ownAddress() ? (string) $site->get('mailfrom') : '',
            'paypal' => $paypal,
            'ratings' => $ratings,
        ];
    }

    /**
     * Runs one query through Joomla's database driver: {name} becomes the table #__racedesk_name, and each ? a
     * named value. A SELECT gives its rows, anything else how many rows it changed.
     */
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
            $rev = (int) $this->q("SELECT v FROM {meta} WHERE k = 'rev'")->fetchColumn();
            $out = $this->workAndPublish($work, $rev);
            $this->joomla->transactionCommit();

            return $out;
        } catch (\Throwable $error) {
            $this->joomla->transactionRollback();

            throw $error;
        }
    }

    /**
     * Puts in the starting data (lib/seed.php): the clubs, the 2026 season and the draft 2027 season. It happens
     * once, when the race office first opens a new installation, and only if nothing has been saved yet. {meta}
     * 'seeded' remembers it.
     */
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

            // The scheduled task may have run before there were any boats, and then waits a day. Look again now.
            $this->q("UPDATE {meta} SET v = 0 WHERE k = 'ratenext'");
            $this->q("INSERT INTO {meta} (k, v) VALUES ('seeded', 1)");
        });
    }

    /* ---------- people are the site's own users ---------- */
    /** A Joomla user as the race desk sees people, or null for a visitor or a blocked account. */
    public static function person(?User $user): ?array
    {
        if (!$user || !$user->id || $user->block) {
            return null;
        }

        return [
            'id' => 'j' . $user->id,
            'name' => $user->name,
            'email' => mb_strtolower($user->email),
            'created' => (int) strtotime($user->registerDate . ' UTC') * 1000,
            'role' => $user->authorise('racedesk.office', 'com_racedesk') ? 'admin' : 'competitor',
        ];
    }

    /** The same, by race desk id. */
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

    /**
     * A Joomla user has been deleted: their details go too, see forgetPerson. The user plugin calls this.
     */
    public function forget(int $userId): void
    {
        $this->forgetPerson('j' . $userId);
    }

    /** Sends through Joomla's mailer, so the site's own mail settings (and its off switch) apply. */
    protected function mail(string $to, string $subject, string $text): bool
    {
        if ($this->config['mail_from'] === '') {
            return false;
        }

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
        return $sent;
    }

    /** The public address of a boat photo on this site, for the YB fleet sheet. */
    protected function photoUrl(string $id): string
    {
        return preg_match('/^[0-9a-f]{32}$/', $id) && $this->doc('photos', $id)
            ? \Joomla\CMS\Uri\Uri::root() . 'index.php?option=com_racedesk&format=json&task=api.call&a=photo&id=' . $id
            : '';
    }

    /** Where PayPal sends its notices on this site. */
    protected function noticeUrl(): string
    {
        return \Joomla\CMS\Uri\Uri::root() . 'index.php?option=com_racedesk&format=json&task=api.call&a=paypal';
    }

    /* ---------- where the app is on this site ---------- */
    /**
     * This website's own address, as an administrator gave it in the race desk's Options or as `live_site` in
     * Joomla's configuration.php, or '' when neither is filled in. The links in emails begin with it.
     */
    public static function ownAddress(): string
    {
        $given = trim((string) ComponentHelper::getParams('com_racedesk')->get('site_url', ''));
        $address = rtrim($given ?: trim((string) Factory::getApplication()->get('live_site', '')), '/');

        return preg_match('~^https?://[^/?#\s]+(/[^?#\s]*)?$~i', $address) ? $address : '';
    }

    /**
     * The address of My entries, with something for it to act on, such as an invitation. It goes into emails, so it
     * begins with the website's own address. Without one nothing is emailed, and it is only shown to the person who
     * asked for it.
     */
    protected function page(string $query): string
    {
        $own = self::ownAddress();

        if ($own === '') {
            return $this->pageHere($query);
        }

        $path = self::address('enter', $query, false);

        return $own . substr($path, \strlen(\Joomla\CMS\Uri\Uri::root(true)));
    }

    /** The same page at the address the person's browser is using now. */
    protected function pageHere(string $query): string
    {
        return self::address('enter', $query);
    }

    /** The menu item that opens this page of the app if there is one, else any menu item for the app, else null. */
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

    /** Whether an address on this website is the race desk's, under any of its menu items. */
    public static function isDesk(string $address): bool
    {
        foreach (Factory::getApplication()->getMenu('site')->getItems('component', 'com_racedesk') ?: [] as $item) {
            $desk = Route::link('site', 'index.php?Itemid=' . $item->id, false, Route::TLS_IGNORE, true);

            if (
                $address === $desk ||
                str_starts_with($address, $desk . '#') ||
                str_starts_with($address, $desk . '?')
            ) {
                return true;
            }
        }

        return $address !== '' && str_starts_with($address, self::address('enter'));
    }

    /**
     * The address of one of the app's pages, through its menu item so that the website shows it in the right place.
     * With $whole false it begins at the website's folder, without the website's name.
     */
    public static function address(string $page, string $query = '', bool $whole = true): string
    {
        $best = self::item($page);
        $url =
            'index.php?option=com_racedesk&view=desk' .
            ($best ? '&Itemid=' . $best->id : '') .
            ($query === '' ? '' : '&' . $query);

        return Route::link('site', $url, false, Route::TLS_IGNORE, $whole);
    }
}
