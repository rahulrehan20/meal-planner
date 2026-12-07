<?php
declare(strict_types=1);
require_once '/var/lib/rahul-security/bootstrap.php';
require_once '/var/lib/rahul-security/meal-planner-auth.php';
meal_auth_headers();
header('Content-Type: application/json');
$auth = meal_auth();
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$ip = $_SERVER['REMOTE_ADDR'] ?? '';
$now = time();

if ($method === 'GET') {
    echo json_encode(['authenticated' => $auth->valid(meal_auth_token(), $now)] + $auth->status($ip, $now));
    exit;
}
if ($method !== 'POST') {
    header('Allow: GET, POST');
    http_response_code(405);
    echo json_encode(['error' => 'Method not allowed.']);
    exit;
}
home_same_origin();
if (strtolower(trim(explode(';', $_SERVER['CONTENT_TYPE'] ?? '')[0])) !== 'application/json') {
    http_response_code(415);
    echo json_encode(['error' => 'JSON is required.']);
    exit;
}
$raw = file_get_contents('php://input', false, null, 0, 1025);
if ($raw === false || strlen($raw) > 1024) {
    http_response_code(413);
    echo json_encode(['error' => 'Request too large.']);
    exit;
}
$payload = json_decode($raw, true);
if (!is_array($payload)) {
    http_response_code(400);
    echo json_encode(['error' => 'Invalid request.']);
    exit;
}
if (($payload['action'] ?? '') === 'logout') {
    $auth->logout(meal_auth_token());
    meal_auth_cookie('', $now - 3600);
    echo json_encode(['authenticated' => false]);
    exit;
}
if (($payload['action'] ?? '') !== 'login') {
    http_response_code(400);
    echo json_encode(['error' => 'Invalid action.']);
    exit;
}
$pin = $payload['pin'] ?? '';
$result = $auth->login($ip, is_string($pin) ? $pin : '', $now);
http_response_code($result['status']);
if ($result['status'] === 200) {
    // Revoke a previous token for this browser when explicitly signing in again.
    $auth->logout(meal_auth_token());
    meal_auth_cookie($result['token'], $result['expiresAt']);
    echo json_encode(['authenticated' => true]);
} else {
    if ($result['retryAfter'] > 0) {
        header('Retry-After: ' . $result['retryAfter']);
    }
    echo json_encode([
        'authenticated' => false,
        'error' => $result['status'] === 429 ? 'Too many attempts. Please wait five minutes before trying again.' : 'Incorrect PIN.',
        'attemptsRemaining' => $result['attemptsRemaining'],
        'retryAfter' => $result['retryAfter'],
    ]);
}
