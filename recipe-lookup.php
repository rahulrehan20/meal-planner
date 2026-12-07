<?php
declare(strict_types=1);
require_once '/var/lib/rahul-security/bootstrap.php';
require_once '/var/lib/rahul-security/meal-planner-auth.php';
meal_auth_require();
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    header('Allow: POST');
    exit;
}
home_same_origin();
$raw = file_get_contents('php://input', false, null, 0, 2049);
$input = json_decode($raw ?: '', true);
if (!is_array($input) || strlen($raw ?: '') > 2048 || !in_array($input['action'] ?? null, ['search','import','video','auto'], true)) {
    http_response_code(400);
    echo json_encode(['error' => 'Invalid recipe lookup.']);
    exit;
}
$pipes = [];
$proc = proc_open(['/usr/bin/python3','-I',__DIR__ . '/recipe_lookup.py'],
    [0 => ['pipe','r'], 1 => ['pipe','w'], 2 => ['file','/dev/null','a']], $pipes);
if (is_resource($proc)) {
    fwrite($pipes[0], json_encode($input));
    fclose($pipes[0]);
    $output = stream_get_contents($pipes[1]);
    fclose($pipes[1]);
    if (proc_close($proc) === 0 && is_array(json_decode($output, true))) {
        echo $output;
        exit;
    }
}
http_response_code(503);
echo json_encode(['error' => 'Recipe lookup timed out or is unavailable. Please try again.']);
