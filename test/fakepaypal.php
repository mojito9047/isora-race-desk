<?php // A stand-in for PayPal's Orders API, for t6.js. State is in /tmp/fakepp.json.
/**
 * @copyright  Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).
 * @license    GPL-2.0-or-later, see LICENSE.
 */
$f = '/tmp/fakepp.json'; $h = fopen($f, 'c+'); flock($h, LOCK_EX); $d = json_decode(stream_get_contents($h) ?: '{}', true) ?: ['o' => [], 'mode' => '', 'caps' => 0];
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH); $in = json_decode(file_get_contents('php://input'), true);
$end = function ($x, $code = 200) use (&$d, $h) { ftruncate($h, 0); rewind($h); fwrite($h, json_encode($d)); fclose($h); http_response_code($code); header('Content-Type: application/json'); echo json_encode($x); exit; };
if ($path === '/set') { $d = array_merge($d, $in); $end($d); }
if ($path === '/dump') { $end($d); }
if ($path === '/approve') { $o = &$d['o'][$_GET['token']]; $o['status'] = 'APPROVED'; $u = $o['ret'] . '&token=' . $_GET['token'] . '&PayerID=X'; ftruncate($h, 0); rewind($h); fwrite($h, json_encode($d)); header('Location: ' . $u, true, 302); exit; }
if ($path === '/v1/oauth2/token') { ($_SERVER['HTTP_AUTHORIZATION'] ?? '') === 'Basic ' . base64_encode('id:secret') ? $end(['access_token' => 'T']) : $end(['name' => 'x'], 401); }
if (($_SERVER['HTTP_AUTHORIZATION'] ?? '') !== 'Bearer T') { $end([], 401); }
if ($path === '/v2/checkout/orders') { $id = 'ORDER' . (count($d['o']) + 1); $c = $in['payment_source']['paypal']['experience_context']; $d['o'][$id] = ['id' => $id, 'status' => 'PAYER_ACTION_REQUIRED', 'purchase_units' => $in['purchase_units'], 'ret' => $c['return_url'], 'cancel' => $c['cancel_url']]; $end(['id' => $id, 'links' => [['rel' => 'self', 'href' => 'x'], ['rel' => 'payer-action', 'href' => "http://localhost:8098/approve?token=$id"]]]); }
if (preg_match('#^/v2/checkout/orders/(\w+)(/capture)?$#', $path, $m) && isset($d['o'][$m[1]])) { $o = &$d['o'][$m[1]];
  if (isset($m[2])) { if ($d['mode'] === 'decline') $end(['details' => [['issue' => 'INSTRUMENT_DECLINED']]], 422);
    if ($o['status'] !== 'COMPLETED') { $o['status'] = 'COMPLETED'; $d['caps']++; $o['purchase_units'][0]['payments'] = ['captures' => [['id' => 'CAP' . $m[1], 'status' => $d['mode'] === 'pending' ? 'PENDING' : 'COMPLETED', 'amount' => $o['purchase_units'][0]['amount'], 'create_time' => gmdate('c')]]]; }
    if ($d['mode'] === 'lost') { $d['mode'] = 'down'; $end([], 500); } $end($o, 201); }
  if ($d['mode'] === 'down') $end([], 503); $end($o); }
$end(['name' => 'NOT_FOUND'], 404);
