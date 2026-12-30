<?php
/**
 * A stand-in for PayPal, for t6.js, t7.js and t14.js: enough of its Orders API to pay, refuse and lose a payment, and
 * of its Webhooks API to be asked for notices. It sends none: t14.js does that itself.
 *
 * Everything it knows is in /tmp/fakepp.json: `o`, the orders by id; `caps`, how many payments were taken; `hooks`, where
 * notices should go; and `mode`,
 * how it should behave: '' (normal), 'pending' (the payment is not cleared yet), 'decline' (the card is refused),
 * 'lost' (the payment is taken but the answer never arrives, and then PayPal is down), 'down' or 'locked' (the race desk
 * cannot sign in). A test changes these
 * with /set and reads them with /dump, which the real PayPal does not have.
 *
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
// The file stays locked while a request is dealt with, so that two at once do not mix.
$file = '/tmp/fakepp.json';
$handle = fopen($file, 'c+');
flock($handle, LOCK_EX);
$state = json_decode(stream_get_contents($handle) ?: '{}', true) ?: ['o' => [], 'mode' => '', 'caps' => 0];
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
$input = json_decode(file_get_contents('php://input'), true);
// Saves the state, sends an answer and stops.
$answer = function ($reply, $code = 200) use (&$state, $handle) {
    ftruncate($handle, 0);
    rewind($handle);
    fwrite($handle, json_encode($state));
    fclose($handle);
    http_response_code($code);
    header('Content-Type: application/json');
    echo json_encode($reply);
    exit();
};
if ($path === '/set') {
    $state = array_merge($state, $input);
    $answer($state);
}
if ($path === '/dump') {
    $answer($state);
}
// The page on which a person would agree to pay: agrees at once, and sends them back to the race desk.
if ($path === '/approve') {
    $order = &$state['o'][$_GET['token']];
    $order['status'] = 'APPROVED';
    $back = $order['ret'] . '&token=' . $_GET['token'] . '&PayerID=X';
    ftruncate($handle, 0);
    rewind($handle);
    fwrite($handle, json_encode($state));
    header('Location: ' . $back, true, 302);
    exit();
}
// The race desk's server signs in with its keys and gets a token, which every other request has to carry.
if ($path === '/v1/oauth2/token') {
    ($state['mode'] ?? '') !== 'locked' &&
    ($_SERVER['HTTP_AUTHORIZATION'] ?? '') === 'Basic ' . base64_encode('id:secret')
        ? $answer(['access_token' => 'T'])
        : $answer(['name' => 'x'], 401);
}
if (($_SERVER['HTTP_AUTHORIZATION'] ?? '') !== 'Bearer T') {
    $answer([], 401);
}
// Notices (webhooks): which there are, and a new one.
if ($path === '/v1/notifications/webhooks') {
    $state['hooks'] ??= [];
    if ($_SERVER['REQUEST_METHOD'] === 'GET') {
        $answer(['webhooks' => $state['hooks']]);
    }
    $hook = ['id' => 'HOOK' . (count($state['hooks']) + 1)] + $input;
    $state['hooks'][] = $hook;
    $answer($hook, 201);
}
// A new order. The answer holds the address where the person goes to pay.
if ($path === '/v2/checkout/orders') {
    $id = 'ORDER' . (count($state['o']) + 1);
    $context = $input['payment_source']['paypal']['experience_context'];
    $state['o'][$id] = [
        'id' => $id,
        'status' => 'PAYER_ACTION_REQUIRED',
        'purchase_units' => $input['purchase_units'],
        'ret' => $context['return_url'],
        'cancel' => $context['cancel_url'],
    ];
    $answer([
        'id' => $id,
        'links' => [
            ['rel' => 'self', 'href' => 'x'],
            ['rel' => 'payer-action', 'href' => "http://localhost:8098/approve?token=$id"],
        ],
    ]);
}
// An order: with /capture the money is taken, once however often it is asked; without it, how the order stands.
if (preg_match('#^/v2/checkout/orders/(\w+)(/capture)?$#', $path, $match) && isset($state['o'][$match[1]])) {
    $order = &$state['o'][$match[1]];
    if (isset($match[2])) {
        if ($state['mode'] === 'decline') {
            $answer(['details' => [['issue' => 'INSTRUMENT_DECLINED']]], 422);
        }
        if ($order['status'] !== 'COMPLETED') {
            $order['status'] = 'COMPLETED';
            $state['caps']++;
            $order['purchase_units'][0]['payments'] = [
                'captures' => [
                    [
                        'id' => 'CAP' . $match[1],
                        'status' => $state['mode'] === 'pending' ? 'PENDING' : 'COMPLETED',
                        'amount' => $order['purchase_units'][0]['amount'],
                        'create_time' => gmdate('c'),
                    ] +
                    ($state['mode'] === 'pending'
                        ? ['status_details' => ['reason' => 'RECEIVING_PREFERENCE_MANDATES_MANUAL_ACTION']]
                        : []),
                ],
            ];
        }
        if ($state['mode'] === 'lost') {
            $state['mode'] = 'down';
            $answer([], 500);
        }
        $answer($order, 201);
    }
    if ($state['mode'] === 'down') {
        $answer([], 503);
    }
    $answer($order);
}
$answer(['name' => 'NOT_FOUND'], 404);
