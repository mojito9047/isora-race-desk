<?php
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
declare(strict_types=1);

namespace Isora\RaceDesk;

use PDOException;
use stdClass;

/**
 * Entry fees and PayPal. The pages for it are in host/pay.js. The amount is always worked out here, never taken
 * from the browser, and a payment counts only once PayPal itself has confirmed it. People type their card details
 * on PayPal's page, not here.
 *
 * Two things settle a payment: the payer coming back from PayPal, and PayPal telling this website about it (see
 * payNotice). Either may come first, both may come at once, and a payer who closes the page never comes back.
 *
 * The rules for fees (docs/RULES.md, "Fees"): a season has a fee for each kind of entry. A block or sponsor entry
 * costs one amount. Paying per race adds up the fees of the races entered, and never costs more than the block
 * entry. A fee is due once an entry is made, also when the boat does not start or ISORA cancels the race. An entry
 * the race office declines or takes out costs nothing.
 *
 * A payment is in two places. The table {pay} follows an order from the moment it is made, with a status:
 * - created: the person was sent to PayPal;
 * - capturing: PayPal was asked to collect the money, and has not said yet what came of it. No other payment for the
 *   same boat and season is started or collected until it has;
 * - paid or pending: collected, or PayPal is still clearing it;
 * - dropped: nothing came of it.
 * Once money was taken, or is being cleared, there is also a record payments/<order>, which the race office sees. If
 * PayPal then turns the payment down, that record says 'denied'.
 *
 * How the methods follow each other: payStart makes the order at PayPal. payFinish (the payer is back) and payNotice
 * (PayPal says that something happened) both call paySettle, which lets one request at a time through for each boat and
 * season, because an owner can have two orders open for the same fees. It calls
 * payAsk, which asks PayPal how the order stands and collects the money. That calls payRecord, which saves the outcome
 * and may accept the owner's entries. payTell switches PayPal's notices on, and payTold says whether they are.
 */
trait Pay
{
    /** What PayPal is asked to tell this website about: an order the payer approved, and what becomes of its money. */
    private const PAY_EVENTS = [
        'CHECKOUT.ORDER.APPROVED',
        'PAYMENT.CAPTURE.COMPLETED',
        'PAYMENT.CAPTURE.PENDING',
        'PAYMENT.CAPTURE.DECLINED',
        'PAYMENT.CAPTURE.DENIED',
        'PAYMENT.CAPTURE.REFUNDED',
        'PAYMENT.CAPTURE.REVERSED',
    ];

    /** '' when PayPal is not set up, 'sandbox' for PayPal's test site, or 'live'. */
    private function payMode(): string
    {
        $paypal = $this->config['paypal'] ?? [];
        return ($paypal['client_id'] ?? '') !== '' && ($paypal['secret'] ?? '') !== ''
            ? (($paypal['mode'] ?? '') === 'live'
                ? 'live'
                : 'sandbox')
            : '';
    }

    /** Test payments stop counting once the site takes real ones. The same rule as counts() in host/pay.js. */
    private function counts(stdClass $payment): bool
    {
        return $payment->mode === 'live' || $this->payMode() === 'sandbox';
    }

    /** Every record of one collection: id => record. */
    private function all(string $col): array
    {
        $out = [];
        foreach ($this->q('SELECT id, body FROM {docs} WHERE col = ? AND gone = 0', [$col]) as $row) {
            $out[$row['id']] = json_decode($row['body']);
        }
        return $out;
    }

    /**
     * What each of a person's boats owes for each season: "<season>_<boat>" => what the page shows. Entries that
     * wait to be accepted count as well, because the fee is due on entering. The race office's own page works its
     * figures out in Admin.account (app/admin.js) by the same rules, so change the two together. $records are all the
     * records (officeRecords in publish.php), when the caller has them already.
     */
    private function feesOf(string $uid, ?stdClass $records = null): array
    {
        $records ??= $this->officeRecords();
        $portal = $records->portal[$uid] ?? null;
        if (!$portal) {
            return [];
        }
        $seasons = array_filter($records->seasons, fn($season) => ($season->status ?? '') !== 'draft');
        $races = $records->races;
        $entries = $records->entries;
        $boats = $records->boats;
        $accounts = $records->accounts;
        $online = array_filter($records->payments, fn($payment) => $payment->uid === $uid);
        $out = [];
        foreach ((array) ($portal->boats ?? []) as $bid => $boat) {
            $bid = (string) $bid;
            // the race office's record of this boat, if it has one yet
            $office = null;
            foreach ($boats as $id => $onFile) {
                if (($onFile->portal->uid ?? '') === $uid && ($onFile->portal->bid ?? '') === $bid) {
                    $office = $id;
                }
            }
            foreach ($seasons as $sid => $season) {
                $sid = (string) $sid;
                $status = $this->entryStates($sid, $bid, $office, $entries, $portal, $races);
                $account = $office !== null ? $accounts[$sid . '__' . $office] ?? null : null;
                $cat = $this->paysAs($account, $portal->cats->{$sid . '_' . $bid} ?? null);
                [$due, $capped] = $this->priceOf($season, $cat, $status, $races);
                [$paid, $waiting] = $this->paidSoFar($account, $online, $sid, $bid);
                if ($due > 0 || $paid > 0 || $waiting) {
                    $out[$sid . '_' . $bid] = [
                        'sid' => $sid,
                        'bid' => $bid,
                        'season' => $season->name,
                        'boat' => $boat->name ?? '',
                        'cat' => $cat,
                        'due' => round($due, 2),
                        'paid' => round($paid, 2),
                        'waiting' => $waiting,
                        'capped' => $capped,
                        'currency' => $season->currency ?? 'EUR',
                    ];
                }
            }
        }
        return $out;
    }

    /**
     * What became of a boat's entries for a season: race id => status. It starts from the race office's entries
     * ($office is its id of the boat, null when it has none), then adds what the owner has sent. A withdrawal, from
     * before owners could no longer withdraw, still counts as one.
     */
    private function entryStates(
        string $sid,
        string $bid,
        int|string|null $office,
        array $entries,
        stdClass $portal,
        array $races,
    ): array {
        $status = [];
        foreach ($entries as $entry) {
            if ($office !== null && $entry->boatId === $office && $entry->seasonId === $sid) {
                $status[$entry->raceId] = $entry->status;
            }
        }
        foreach ((array) ($portal->entries ?? []) as $entry) {
            if ($entry->bid === $bid && ($races[$entry->raceId]->seasonId ?? '') === $sid) {
                $status[$entry->raceId] =
                    $entry->withdrawn ?? false ? 'withdrawn' : $status[$entry->raceId] ?? 'pending';
            }
        }
        return $status;
    }

    /**
     * How a boat pays for a season: 'single' (per race), 'block' or 'sponsor'. It is what the owner chose last
     * ($wants), unless the race office has changed it since: the account's `asked` is the owner's choice that the race
     * office acted on, so while the two agree, the race office's `cat` counts.
     */
    private function paysAs(?stdClass $account, ?string $wants): string
    {
        return $account && ($wants === null || ($account->asked ?? $account->cat) === $wants)
            ? $account->cat
            : $wants ?? 'single';
    }

    /**
     * What a season costs a boat: [the amount, whether paying per race has reached the price of a block entry].
     * $status is what entryStates() gives. The same rule as Rules.feeDue in app/lib.js.
     */
    private function priceOf(stdClass $season, string $cat, array $status, array $races): array
    {
        $entered = array_filter($status, fn($state) => in_array($state, ['pending', 'accepted'], true));
        if ($cat !== 'single') {
            // one amount, unless the race office declined the boat's entries or took them out and none is left
            $turned = !$entered && array_intersect($status, ['rejected', 'withdrawn']);
            return [$turned ? 0.0 : (float) ($season->fees->$cat ?? 0), false];
        }
        // a race can have a fee of its own, otherwise it is the season's fee for offshore or coastal races
        $due = 0.0;
        foreach (array_keys($entered) as $rid) {
            $race = $races[$rid] ?? null;
            $due += !$race
                ? 0
                : (float) ($race->fee ??
                    ($race->series === 'O' ? $season->fees->offshore ?? 0 : $season->fees->coastal ?? 0));
        }
        // paying per race never costs more than the block entry for the season
        $block = (float) ($season->fees->block ?? 0);
        return $block > 0 && $due >= $block ? [$block, true] : [$due, false];
    }

    /**
     * What was paid for a boat and season, written down by the race office or through PayPal: [the amount, whether
     * PayPal is still clearing some of it]. $online are the owner's PayPal payments.
     */
    private function paidSoFar(?stdClass $account, array $online, string $sid, string $bid): array
    {
        $paid = array_sum(array_map(fn($payment) => (float) $payment->amt, $account->payments ?? []));
        $waiting = false;
        foreach ($online as $payment) {
            if ($payment->sid === $sid && $payment->bid === $bid && $this->counts($payment)) {
                $paid += $payment->amt - $payment->refunded;
                $waiting = $waiting || $payment->status === 'pending';
            }
        }
        return [$paid, $waiting];
    }

    /**
     * What the signed-in person's pages need about fees: what they owe and have paid, how to pay, and orders whose
     * end is not known. host/pay.js describes the parts.
     */
    public function payView(array $user): array
    {
        $this->payTable();
        $how = array_filter(
            array_map(
                fn($season) => ($season->status ?? '') === 'draft' ? '' : self::word($season->payNote ?? null),
                $this->all('seasons'),
            ),
        );
        return [
            'mode' => $this->payMode(),
            // for the race office: whether PayPal tells this website about payments
            'told' => $user['role'] === 'admin' && $this->payTold(),
            'fees' => (object) $this->feesOf($user['id']),
            'how' => (object) $how,
            // sent to PayPal for collection, but its answer never came back: ask again
            'unsure' => $this->q("SELECT id FROM {pay} WHERE owner = ? AND status = 'capturing' AND mode = ?", [
                $user['id'],
                $this->payMode(),
            ])->fetchAll(App::COLUMN),
        ];
    }

    /** Makes the payments table the first time it is needed. */
    private function payTable(): void
    {
        if ($this->q("SELECT v FROM {meta} WHERE k = 'pay'")->fetch()) {
            return;
        }
        $this->q(
            "CREATE TABLE IF NOT EXISTS {pay} (
                id VARCHAR(40) NOT NULL PRIMARY KEY,
                owner VARCHAR(24) NOT NULL,
                sid VARCHAR(60) NOT NULL,
                bid VARCHAR(60) NOT NULL,
                amount DECIMAL(10,2) NOT NULL,
                currency CHAR(3) NOT NULL,
                mode VARCHAR(8) NOT NULL,
                status VARCHAR(12) NOT NULL,
                created BIGINT NOT NULL
            )" . App::TABLE_OPTIONS,
        );
        try {
            $this->q("INSERT INTO {meta} (k, v) VALUES ('pay', 1)");
        } catch (PDOException) {
            // another request got there first
        }
    }

    /* ---------- talking to PayPal ---------- */
    /**
     * One request to another website. Gives the HTTP status (0 when there was no answer) and the JSON it answered
     * with. Without the curl extension it uses PHP's own way.
     */
    private function http(string $method, string $url, array $headers, ?string $body): array
    {
        if (function_exists('curl_init')) {
            $curl = curl_init($url);
            curl_setopt_array(
                $curl,
                [
                    CURLOPT_CUSTOMREQUEST => $method,
                    CURLOPT_HTTPHEADER => $headers,
                    CURLOPT_RETURNTRANSFER => true,
                    CURLOPT_CONNECTTIMEOUT => 10,
                    CURLOPT_TIMEOUT => 30,
                ] + ($body === null ? [] : [CURLOPT_POSTFIELDS => $body]),
            );
            $text = curl_exec($curl);
            return [
                $text === false ? 0 : (int) curl_getinfo($curl, CURLINFO_RESPONSE_CODE),
                json_decode((string) $text),
            ];
        }
        $text = @file_get_contents(
            $url,
            false,
            stream_context_create([
                'http' => [
                    'method' => $method,
                    'header' => implode("\r\n", $headers),
                    'content' => $body ?? '',
                    'timeout' => 30,
                    'ignore_errors' => true,
                ],
            ]),
        );
        $code = preg_match('#^HTTP/\S+ (\d+)#', $http_response_header[0] ?? '', $match) ? (int) $match[1] : 0;
        return [$text === false ? 0 : $code, json_decode((string) $text)];
    }

    /**
     * One call to PayPal's API, on its test or its live site as the settings say. Every call first gets a
     * short-lived access token. $once names the request, so that PayPal carries out a repeated one only once.
     * Gives [the answer's code, the answer]. The code is 0 when PayPal could not be reached or did not let us sign in:
     * only the caller knows whether money may have been taken by then.
     */
    private function paypal(string $method, string $path, ?array $body = null, string $once = ''): array
    {
        $paypal = $this->config['paypal'];
        $base =
            $paypal['api'] ??
            ($this->payMode() === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com');
        [$code, $access] = $this->http(
            'POST',
            "$base/v1/oauth2/token",
            [
                'Authorization: Basic ' . base64_encode($paypal['client_id'] . ':' . $paypal['secret']),
                'Content-Type: application/x-www-form-urlencoded',
            ],
            'grant_type=client_credentials',
        );
        if ($code !== 200 || !isset($access->access_token)) {
            error_log("ISORA Race Desk: PayPal sign-in failed ($code). Check the paypal settings in inc/config.php.");
            return [0, null];
        }
        $headers = [
            'Authorization: Bearer ' . $access->access_token,
            'Content-Type: application/json',
            'Prefer: return=representation',
        ];
        if ($once !== '') {
            $headers[] = 'PayPal-Request-Id: ' . $once; // the same request twice is carried out once
        }
        $reply = $this->http(
            $method,
            $base . $path,
            $headers,
            $body === null ? ($method === 'POST' ? '{}' : null) : json_encode($body, JSON_UNESCAPED_SLASHES),
        );
        if ($reply[0] >= 400 || $reply[0] === 0) {
            error_log(
                "ISORA Race Desk: PayPal answered {$reply[0]} to $method " .
                    preg_replace('#/orders/[^/]+#', '/orders/…', $path) .
                    ' ' .
                    ($reply[1]->details[0]->issue ?? ($reply[1]->name ?? '')) .
                    ' ' .
                    ($reply[1]->debug_id ?? ''),
            );
        }
        return $reply;
    }

    /**
     * The owner presses Pay: makes an order at PayPal for everything this boat still owes for the season, and gives
     * the address of PayPal's page for it.
     */
    public function payStart(array $user, string $sid, string $bid): array
    {
        $this->payTable();
        if ($this->payMode() === '') {
            throw new Refused('paypal', 400, 'Online payment is not switched on. Contact ISORA about paying.');
        }
        $this->limit("pay {$user['id']}", 20, 3600);
        foreach (
            $this->q(
                "SELECT id FROM {pay} WHERE owner = ? AND sid = ? AND bid = ? AND status = 'capturing' AND mode = ?",
                [$user['id'], $sid, $bid, $this->payMode()],
            )->fetchAll(App::COLUMN)
            as $id
        ) {
            $this->payFinish($user, $id); // never take a second payment while the first is in doubt
        }
        // what is still due, worked out now
        $fee = $this->feesOf($user['id'])["{$sid}_$bid"] ?? null;
        $owed = $fee ? round($fee['due'] - $fee['paid'], 2) : 0.0;
        if ($owed <= 0) {
            throw new Refused('paid', 400, 'Nothing is due for this boat.');
        }
        if ($fee['waiting']) {
            throw new Refused('paid', 400, 'PayPal is still clearing an earlier payment for this boat.');
        }
        $value = number_format($owed, 2, '.', '');
        // the order: how much, for what, and where PayPal sends the person afterwards
        [$code, $order] = $this->paypal(
            'POST',
            '/v2/checkout/orders',
            [
                'intent' => 'CAPTURE',
                'purchase_units' => [
                    [
                        'custom_id' => substr("{$user['id']}:$sid:$bid", 0, 127),
                        'description' => mb_substr("Entry fees, {$fee['season']}, {$fee['boat']}", 0, 127),
                        'amount' => ['currency_code' => $fee['currency'], 'value' => $value],
                    ],
                ],
                'payment_source' => [
                    'paypal' => [
                        'experience_context' => [
                            'brand_name' => 'ISORA',
                            'landing_page' => 'GUEST_CHECKOUT',
                            'user_action' => 'PAY_NOW',
                            'shipping_preference' => 'NO_SHIPPING',
                            'return_url' => $this->pageHere('paid=1'),
                            'cancel_url' => $this->pageHere('paid=0'),
                        ],
                    ],
                ],
            ],
            bin2hex(random_bytes(16)),
        );
        if ($code === 0) {
            throw new Refused(
                'paypal',
                502,
                'PayPal could not be reached, so nothing has been charged. Try again later.',
            );
        }
        // PayPal's answer holds the address of the page where the person pays
        $payAt = '';
        foreach ($order->links ?? [] as $link) {
            $payAt = in_array($link->rel, ['payer-action', 'approve'], true) ? $link->href : $payAt;
        }
        if ($code >= 300 || !preg_match('/^[A-Z0-9]{5,40}$/', $order->id ?? '') || $payAt === '') {
            throw new Refused(
                'paypal',
                502,
                'PayPal did not accept the request, so nothing has been charged. Try again later, or contact ISORA about paying.',
            );
        }
        $this->q(
            "INSERT INTO {pay} (id, owner, sid, bid, amount, currency, mode, status, created) VALUES (?, ?, ?, ?, ?, ?, ?, 'created', ?)",
            [$order->id, $user['id'], $sid, $bid, $value, $fee['currency'], $this->payMode(), $this->now()],
        );
        return ['go' => $payAt];
    }

    /**
     * The person is back from PayPal: collects the money they approved, and records what PayPal says. It can be
     * asked again at any time, for example when an answer never came, and never takes the money twice. The race
     * office may ask too, for a refund, but does not collect money by asking.
     */
    public function payFinish(array $user, string $id): array
    {
        $this->payTable();
        $payment = $this->payRow($id);
        if (!$payment || ($payment['owner'] !== $user['id'] && $user['role'] !== 'admin')) {
            throw new Refused('paypal', 404, 'That payment is not on file.');
        }
        return $this->paySettle($payment, $payment['owner'] === $user['id']);
    }

    /** One order from the table {pay}, or null when it is unknown or not from the PayPal site now in use. */
    private function payRow(string $id): ?array
    {
        return $this->q('SELECT * FROM {pay} WHERE id = ? AND mode = ?', [$id, $this->payMode()])->fetch() ?: null;
    }

    /** For when nobody can know whether the money was taken: the person must not pay a second time. */
    private static function payUnconfirmed(): Refused
    {
        return new Refused(
            'paypal',
            502,
            'PayPal has not confirmed the payment yet. Do not pay again: look here again in a few minutes.',
        );
    }

    /**
     * Settles one order. $payment is its row in {pay}. $collect: also collect the money if the payer has approved it.
     *
     * One request at a time for each boat and season. The payer's return and PayPal's notice often come together, and the
     * payer may have approved two orders for the same fees, in two windows. The second request has to see what the first
     * one did, or the fees would be collected twice.
     */
    private function paySettle(array $payment, bool $collect): array
    {
        $fees = [$this->payApp(), $payment['owner'], $payment['sid'], $payment['bid']];
        $lock = 'racedesk ' . substr(hash('sha256', implode(' ', $fees)), 0, 48); // MySQL takes 64 characters at most
        if ((int) $this->q('SELECT GET_LOCK(?, 40)', [$lock])->fetchColumn() !== 1) {
            throw self::payUnconfirmed();
        }
        try {
            if ($collect) {
                $this->settleDoubtful($payment);
            }
            // the row is read only now, because the request that had the lock may have changed it
            return $this->payAsk($this->payRow($payment['id']), $collect);
        } finally {
            $this->q('SELECT RELEASE_LOCK(?)', [$lock])->fetchColumn();
        }
    }

    /**
     * Before one order is collected: settles any other for the same fees whose end is not known, because its money may
     * have been taken already. If PayPal still cannot say, this is refused and nothing more is collected.
     */
    private function settleDoubtful(array $payment): void
    {
        $doubtful = $this->q(
            "SELECT * FROM {pay} WHERE owner = ? AND sid = ? AND bid = ? AND mode = ? AND status = 'capturing' AND id <> ?",
            [$payment['owner'], $payment['sid'], $payment['bid'], $payment['mode'], $payment['id']],
        )->fetchAll();
        foreach ($doubtful as $other) {
            try {
                $this->payAsk($other, true);
            } catch (Refused $refused) {
                if ($refused->status >= 500) {
                    throw $refused;
                }
                // PayPal answered that nothing was taken for it, so it is no longer in doubt
            }
        }
    }

    /**
     * Asks PayPal how an order stands, collects the money if the payer has approved it and $collect is true, and
     * records the outcome. $payment is its row in {pay}. Only paySettle calls this.
     */
    private function payAsk(array $payment, bool $collect): array
    {
        $id = $payment['id'];
        [$code, $order] = $this->paypal('GET', "/v2/checkout/orders/$id");
        if ($code !== 200) {
            throw match ($payment['status']) {
                'capturing' => self::payUnconfirmed(),
                'created', 'dropped' => new Refused(
                    'paypal',
                    502,
                    'PayPal could not be reached. Nothing has been charged.',
                ),
                // paid already, or being cleared
                default => new Refused('paypal', 502, 'PayPal could not be reached. Try again later.'),
            };
        }
        // Approved, and not collected yet.
        if ($order->status === 'APPROVED' && $collect) {
            // The boat may have been paid for in the meantime, by hand or with another order, or the season may have
            // changed its currency: then do not take the money. An order dropped for that stays dropped, however often
            // PayPal says it was approved.
            $fee = $this->feesOf($payment['owner'])["{$payment['sid']}_{$payment['bid']}"] ?? null;
            $open = $fee && !$fee['waiting'] && $fee['currency'] === $payment['currency'];
            $owed = $open ? round($fee['due'] - $fee['paid'], 2) : 0.0;
            if ($payment['status'] === 'dropped' || $owed + 0.001 < (float) $payment['amount']) {
                $this->q("UPDATE {pay} SET status = 'dropped' WHERE id = ?", [$id]);
                throw new Refused(
                    'paid',
                    409,
                    'The amount due changed while you were paying, so nothing has been charged. Check the amount and pay again.',
                );
            }
            // from here until PayPal answers, nobody can know whether the money was taken
            $this->q("UPDATE {pay} SET status = 'capturing' WHERE id = ?", [$id]);
            [$code, $captured] = $this->paypal('POST', "/v2/checkout/orders/$id/capture", null, "capture-$id");
            if ($code === 0 || $code >= 500) {
                throw self::payUnconfirmed();
            }
            if ($code >= 400 && ($captured->details[0]->issue ?? '') !== 'ORDER_ALREADY_CAPTURED') {
                $this->q("UPDATE {pay} SET status = 'created' WHERE id = ?", [$id]);
                throw new Refused(
                    'paypal',
                    402,
                    'PayPal did not take the payment, so nothing has been charged. Try another card or account.',
                );
            }
            [$code, $order] = $this->paypal('GET', "/v2/checkout/orders/$id");
            if ($code !== 200) {
                throw self::payUnconfirmed();
            }
        }
        return $this->payRecord($payment, $order);
    }

    /* ---------- PayPal tells this website about payments ---------- */
    /** The address where PayPal sends its notices (which it calls webhooks). JoomlaApp gives its own. */
    protected function noticeUrl(): string
    {
        return "{$this->config['url']}/api.php?a=paypal";
    }

    /** Names the PayPal app in use, without giving away its keys: other keys need notices of their own. */
    private function payApp(): string
    {
        return hash('sha256', $this->payMode() . ' ' . ($this->config['paypal']['client_id'] ?? ''));
    }

    /** Whether notices were switched on for the PayPal app in use. */
    private function payTold(): bool
    {
        return $this->payMode() !== '' && ($this->doc('settings', 'paynotice')->app ?? '') === $this->payApp();
    }

    /**
     * The race office switches notices on: asks PayPal to send them to this website, unless it does already.
     * $secure: the race office's own page has an https address. Behind a proxy PHP may not know that.
     */
    public function payTell(bool $secure): array
    {
        if ($this->payMode() === '') {
            throw new Refused('paypal', 400, 'PayPal is not set up yet.');
        }
        $url = $secure ? preg_replace('#^http://#', 'https://', $this->noticeUrl()) : $this->noticeUrl();
        if (!str_starts_with($url, 'https://')) {
            throw new Refused(
                'paypal',
                400,
                'PayPal can only reach an address that starts with https://. Open the race desk at its public address and try again.',
            );
        }
        [$code, $known] = $this->paypal('GET', '/v1/notifications/webhooks');
        if ($code === 0) {
            throw new Refused('paypal', 502, 'PayPal could not be reached. Try again later.');
        }
        $same = array_filter($code === 200 ? $known->webhooks ?? [] : [], fn($hook) => ($hook->url ?? '') === $url);
        $hook = reset($same) ?: null;
        if (!$hook) {
            [$code, $hook] = $this->paypal('POST', '/v1/notifications/webhooks', [
                'url' => $url,
                'event_types' => array_map(fn($name) => ['name' => $name], self::PAY_EVENTS),
            ]);
        }
        if ($code >= 300 || !is_string($hook->id ?? null)) {
            throw new Refused(
                'paypal',
                502,
                'PayPal did not accept this website’s address. The website’s error log has PayPal’s reason.',
            );
        }
        $this->put(
            'settings/paynotice',
            json_encode(
                ['app' => $this->payApp(), 'id' => $hook->id, 'url' => $url, 'at' => $this->now()],
                JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR,
            ),
        );
        return [];
    }

    /**
     * A notice from PayPal. Anybody could send one, so nothing in it is believed: it only says which order to ask
     * PayPal about. A notice about something else is answered in the same way, and PayPal sends one again later if
     * it gets an error.
     */
    public function payNotice(string $body): array
    {
        ignore_user_abort(true); // finish even if PayPal does not wait for the answer
        $done = ['ok' => true];
        $notice = strlen($body) <= 65536 ? json_decode($body) : null;
        if ($this->payMode() === '' || !isset($notice->resource) || !($notice->resource instanceof stdClass)) {
            return $done;
        }
        $this->payTable();
        $id = $this->noticeOrder($notice->resource);
        $payment = $id === '' ? null : $this->payRow($id);
        if (!$payment) {
            return $done;
        }
        $this->limit("pay notice $id", 60, 3600);
        try {
            $this->paySettle($payment, true);
        } catch (Refused $refused) {
            if ($refused->status >= 500) {
                throw $refused; // PayPal could not be asked, so let it send the notice again
            }
            // the amount changed meanwhile, or the card was refused: nothing was taken, and asking again is no use
        }
        return $done;
    }

    /**
     * Which order a notice is about. What it describes is the order itself, the money collected for it, or a refund,
     * which only links to the money it belongs to.
     */
    private function noticeOrder(stdClass $about): string
    {
        $id = self::word($about->supplementary_data->related_ids->order_id ?? ($about->id ?? null));
        if ($this->payRow($id)) {
            return $id;
        }
        foreach (is_array($about->links ?? null) ? $about->links : [] as $link) {
            if (
                ($link->rel ?? '') === 'up' &&
                preg_match('#/captures/(\w{5,40})$#', self::word($link->href ?? null), $match)
            ) {
                foreach ($this->all('payments') as $order => $payment) {
                    if ($payment->ref === $match[1]) {
                        return (string) $order;
                    }
                }
            }
        }
        return '';
    }

    /* ---------- our own record of a payment ---------- */
    /**
     * A payment that PayPal was clearing came to nothing: the race office's record says so, and the owner can pay
     * again. Without a record there is nothing to do.
     */
    private function payDenied(string $id): void
    {
        $record = $this->doc('payments', $id);
        if (!$record || $record->status === 'denied') {
            return;
        }
        $record->status = 'denied';
        unset($record->why);
        $this->change(
            fn(int $rev) => $this->store(
                $rev,
                'payments',
                $id,
                json_encode($record, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR),
            ),
        );
    }

    /**
     * Turns what PayPal says about an order into our own record: the amount received and refunded, its state, and
     * PayPal's reference. Then accepts the owner's entries if the season does that once everything is paid.
     */
    private function payRecord(array $payment, stdClass $order): array
    {
        $got = $back = 0.0;
        $state = '';
        $why = ''; // PayPal's own word for what a pending payment waits for
        $ref = '';
        $at = $this->now();
        // add up what was collected and what was paid back
        foreach ($order->purchase_units ?? [] as $unit) {
            foreach ($unit->payments->captures ?? [] as $capture) {
                if (($capture->amount->currency_code ?? '') !== $payment['currency']) {
                    throw new Refused('paypal', 502, 'PayPal answered in another currency. Contact the race office.');
                }
                $ref = $capture->id;
                $at = strtotime($capture->create_time ?? '') * 1000 ?: $at;
                if (in_array($capture->status, ['COMPLETED', 'PARTIALLY_REFUNDED', 'REFUNDED'], true)) {
                    $got += (float) $capture->amount->value;
                    $state = 'paid';
                } elseif ($capture->status === 'PENDING') {
                    $state = $state ?: 'pending';
                    $why = self::word($capture->status_details->reason ?? null);
                }
            }
            foreach ($unit->payments->refunds ?? [] as $refund) {
                $back += in_array($refund->status, ['COMPLETED', 'PENDING'], true) ? (float) $refund->amount->value : 0;
            }
        }
        if ($state === '') {
            // nothing was taken
            if (in_array($order->status ?? '', ['VOIDED', 'COMPLETED'], true)) {
                $this->q("UPDATE {pay} SET status = 'dropped' WHERE id = ?", [$payment['id']]);
                $this->payDenied($payment['id']);
            }
            return ['status' => 'none'];
        }
        $boat = $this->doc('portal', $payment['owner'])->boats->{$payment['bid']}->name ?? '';
        $new = (object) [
            'uid' => $payment['owner'],
            'sid' => $payment['sid'],
            'bid' => $payment['bid'],
            'boat' => $boat,
            'who' => $this->personName($payment['owner']),
            'amt' => round($got, 2),
            'refunded' => round($back, 2),
            'asked' => (float) $payment['amount'],
            'currency' => $payment['currency'],
            'status' => $state,
            'mode' => $payment['mode'],
            'ref' => $ref,
            'at' => $at,
        ];
        if ($state === 'pending' && $why !== '') {
            $new->why = $why;
        }
        // the names stay as they were when it was paid
        $was = $this->doc('payments', $payment['id']);
        if ($was) {
            $new->boat = $was->boat ?: $new->boat;
            $new->who = $was->who;
        }
        if (json_encode($was) !== json_encode($new)) {
            $this->change(function (int $rev) use ($payment, $new) {
                $this->store(
                    $rev,
                    'payments',
                    $payment['id'],
                    json_encode($new, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR),
                );
                if ($this->autoAccept($rev, $payment['owner'])) {
                    $this->ratingsSoon();
                }
            });
        }
        $this->q('UPDATE {pay} SET status = ? WHERE id = ?', [$state, $payment['id']]);
        return [
            'status' => $state,
            'amount' => $new->amt,
            'refunded' => $new->refunded,
            'currency' => $payment['currency'],
        ];
    }
}
