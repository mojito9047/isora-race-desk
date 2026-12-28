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
 * Entry fees and PayPal. The amount is always worked out here, never taken from the browser, and a payment
 * counts only once PayPal itself has confirmed it. The payer types card details on PayPal's page, not here.
 */
trait Pay
{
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

    /** Test payments stop counting once the site takes real ones. The same rule as in pay.js. */
    private function counts(stdClass $payment): bool
    {
        return $payment->mode === 'live' || $this->payMode() === 'sandbox';
    }

    /** Every document of one collection, decoded and keyed by id. */
    private function all(string $col): array
    {
        $out = [];
        foreach ($this->q('SELECT id, body FROM {docs} WHERE col = ? AND gone = 0', [$col]) as $row) {
            $out[$row['id']] = json_decode($row['body']);
        }
        return $out;
    }

    /** What each of this person's boats owes for each season, counting entries not accepted yet. */
    private function feesOf(string $uid): array
    {
        $portal = $this->doc('portal', $uid);
        if (!$portal) {
            return [];
        }
        $seasons = array_filter($this->all('seasons'), fn($season) => ($season->status ?? '') !== 'draft');
        $races = $this->all('races');
        $entries = $this->all('entries');
        $boats = $this->all('boats');
        $accounts = $this->all('accounts');
        $online = array_filter($this->all('payments'), fn($payment) => $payment->uid === $uid);
        $out = [];
        foreach ((array) ($portal->boats ?? []) as $bid => $boat) {
            $bid = (string) $bid;
            $office = null;
            foreach ($boats as $id => $onFile) {
                if (($onFile->portal->uid ?? '') === $uid && ($onFile->portal->bid ?? '') === $bid) {
                    $office = $id;
                }
            }
            foreach ($seasons as $sid => $season) {
                $sid = (string) $sid;
                $status = []; // race id => what became of the entry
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
                $wants = $portal->cats->{$sid . '_' . $bid} ?? null;
                $account = $office !== null ? $accounts[$sid . '__' . $office] ?? null : null;
                $cat =
                    $account && ($wants === null || ($account->asked ?? $account->cat) === $wants)
                        ? $account->cat
                        : $wants ?? 'single';
                $on = array_filter($status, fn($state) => in_array($state, ['pending', 'accepted'], true));
                $due = 0.0;
                $capped = false;
                if ($cat !== 'single') {
                    $due = !$on && in_array('rejected', $status, true) ? 0.0 : (float) ($season->fees->$cat ?? 0);
                } else {
                    foreach (array_keys($on) as $rid) {
                        $race = $races[$rid] ?? null;
                        $due += !$race
                            ? 0
                            : (float) ($race->fee ??
                                ($race->series === 'O' ? $season->fees->offshore ?? 0 : $season->fees->coastal ?? 0));
                    }
                    $block = (float) ($season->fees->block ?? 0);
                    if ($block > 0 && $due >= $block) {
                        // paying per race never costs more than the block entry for the season
                        $due = $block;
                        $capped = true;
                    }
                }
                $paid = array_sum(array_map(fn($payment) => (float) $payment->amt, $account->payments ?? []));
                $waiting = false;
                foreach ($online as $payment) {
                    if ($payment->sid === $sid && $payment->bid === $bid && $this->counts($payment)) {
                        $paid += $payment->amt - $payment->refunded;
                        $waiting = $waiting || $payment->status === 'pending';
                    }
                }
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

    /** What the signed-in person owes and has paid, and how to pay, for their pages. */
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
        $table = str_starts_with($this->config['dsn'], 'mysql')
            ? ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin'
            : '';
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
            )$table",
        );
        try {
            $this->q("INSERT INTO {meta} (k, v) VALUES ('pay', 1)");
        } catch (PDOException) {
            // another request got there first
        }
    }

    /* ---------- talking to PayPal ---------- */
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

    /** One call to PayPal's API, in test or live mode as the settings say. $once makes a repeated call harmless. */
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
            throw new Refused(
                'paypal',
                502,
                'PayPal could not be reached, so nothing has been charged. Try again later.',
            );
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

    /** Starts a payment for everything one boat still owes for a season. */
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
        $fee = $this->feesOf($user['id'])["{$sid}_$bid"] ?? null;
        $owed = $fee ? round($fee['due'] - $fee['paid'], 2) : 0.0;
        if ($owed <= 0) {
            throw new Refused('paid', 400, 'Nothing is due for this boat.');
        }
        if ($fee['waiting']) {
            throw new Refused('paid', 400, 'PayPal is still clearing an earlier payment for this boat.');
        }
        $value = number_format($owed, 2, '.', '');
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
                            'return_url' => $this->page('paid=1'),
                            'cancel_url' => $this->page('paid=0'),
                        ],
                    ],
                ],
            ],
            bin2hex(random_bytes(16)),
        );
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

    /** The payer is back from PayPal: collect the money they approved and record what PayPal says. */
    public function payFinish(array $user, string $id): array
    {
        $this->payTable();
        $payment = $this->q('SELECT * FROM {pay} WHERE id = ?', [$id])->fetch();
        if (
            !$payment ||
            ($payment['owner'] !== $user['id'] && $user['role'] !== 'admin') ||
            $payment['mode'] !== $this->payMode()
        ) {
            throw new Refused('paypal', 404, 'That payment is not on file.');
        }
        [$code, $order] = $this->paypal('GET', "/v2/checkout/orders/$id");
        if ($code !== 200) {
            throw new Refused(
                'paypal',
                502,
                $payment['status'] === 'capturing'
                    ? 'PayPal has not confirmed the payment yet. Do not pay again: look here again in a few minutes.'
                    : 'PayPal could not be reached. Nothing has been charged.',
            );
        }
        if ($order->status === 'APPROVED' && $payment['owner'] === $user['id']) {
            $fee = $this->feesOf($payment['owner'])["{$payment['sid']}_{$payment['bid']}"] ?? null;
            if (
                $payment['status'] === 'created' &&
                (!$fee || round($fee['due'] - $fee['paid'], 2) + 0.001 < (float) $payment['amount'])
            ) {
                $this->q("UPDATE {pay} SET status = 'dropped' WHERE id = ?", [$id]);
                throw new Refused(
                    'paid',
                    409,
                    'The amount due changed while you were paying, so nothing has been charged. Check the amount and pay again.',
                );
            }
            $this->q("UPDATE {pay} SET status = 'capturing' WHERE id = ?", [$id]);
            [$code, $captured] = $this->paypal('POST', "/v2/checkout/orders/$id/capture", null, "capture-$id");
            if ($code === 0 || $code >= 500) {
                throw new Refused(
                    'paypal',
                    502,
                    'PayPal has not confirmed the payment yet. Do not pay again: look here again in a few minutes.',
                );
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
                throw new Refused(
                    'paypal',
                    502,
                    'PayPal has not confirmed the payment yet. Do not pay again: look here again in a few minutes.',
                );
            }
        }
        return $this->payRecord($payment, $order);
    }

    /** Reads what PayPal says about an order into our own record: amount received, refunded, state and reference. */
    private function payRecord(array $payment, stdClass $order): array
    {
        $got = $back = 0.0;
        $state = '';
        $ref = '';
        $at = $this->now();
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
                $done = $this->autoAccept($rev, $payment['owner']);
                if ($done) {
                    $this->publishFor($rev, $payment['owner'], $done);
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
