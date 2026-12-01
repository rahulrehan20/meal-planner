<?php
declare(strict_types=1);
require_once '/var/lib/rahul-security/bootstrap.php';

header('Content-Type: application/json');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('Pragma: no-cache');
header('Expires: 0');

$dataDir = __DIR__ . DIRECTORY_SEPARATOR . 'data';
$dataFile = $dataDir . DIRECTORY_SEPARATOR . 'meal-planner.json';

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

if ($method === 'GET') {
    try {
        $data = readData($dataFile);
        $etag = '"' . $data['revision'] . '"';
        header('ETag: ' . $etag);
        if (($_SERVER['HTTP_IF_NONE_MATCH'] ?? '') === $etag) {
            http_response_code(304);
            exit;
        }
        echo json_encode($data, JSON_THROW_ON_ERROR);
    } catch (RuntimeException | JsonException $error) {
        plannerFail(500, 'Unable to load saved planner data. Refresh to try again.');
    }
    exit;
}

if ($method === 'POST') {
    home_same_origin();
    $rawInput = file_get_contents('php://input');
    $payload = json_decode($rawInput ?: '', true);

    if (!is_array($payload)) {
        http_response_code(400);
        echo json_encode(['error' => 'Invalid JSON payload.']);
        exit;
    }

    $revision = $payload['revision'] ?? null;
    if (!is_string($revision) || preg_match('/^[a-f0-9]{64}$/D', $revision) !== 1) {
        plannerFail(428, 'This tab needs the latest planner. Copy any unsaved text before refreshing.');
    }

    if (!isset($payload['meals'], $payload['assignments']) || !is_array($payload['meals']) || !is_array($payload['assignments'])) plannerFail(400,'Invalid planner data.');
    foreach ($payload['meals'] as $meal) {
        if (!is_array($meal)) plannerFail(400,'Invalid meal.');
        foreach (['id','name','notes','createdAt'] as $key) if (isset($meal[$key]) && !is_scalar($meal[$key])) plannerFail(400,'Invalid meal field.');
    }
    foreach ($payload['assignments'] as $value) {
        if (is_string($value)) {
            continue;
        }
        if (!is_array($value) || count($value) > 2) {
            plannerFail(400, 'Invalid assignment.');
        }
        foreach ($value as $mealId) {
            if (!is_string($mealId)) {
                plannerFail(400, 'Invalid assignment.');
            }
        }
    }
    if (count($payload['meals'] ?? [])>500 || count($payload['assignments'] ?? [])>10000) plannerFail(400,'Planner is too large.');
    $meals = normalizeMeals($payload['meals'] ?? []);
    if (hasDuplicateMealNames($meals)) {
        plannerFail(409, 'This meal is already saved.');
    }
    $data = [
        'meals' => $meals,
        'assignments' => normalizeAssignments($payload['assignments'] ?? []),
        'updatedAt' => gmdate('c'),
    ];

    try {
        saveData($dataDir, $dataFile, $revision, $data);
    } catch (RuntimeException | JsonException $error) {
        plannerFail(500, 'Unable to save meal planner data. Please try again.');
    }
    exit;
}

plannerFail(405, 'Method not allowed.');

function plannerFail(int $status, string $message): never
{
    http_response_code($status);
    echo json_encode(['error' => $message]);
    exit;
}

function readData(string $dataFile): array
{
    if (file_exists($dataFile)) {
        $json = file_get_contents($dataFile);
        if ($json === false) {
            throw new RuntimeException('Cannot read planner data');
        }
    } else {
        $json = '{"meals":[],"assignments":{}}';
    }

    $data = json_decode($json, false, 512, JSON_THROW_ON_ERROR);
    if (!is_object($data) || !is_array($data->meals ?? null)
        || !(is_object($data->assignments ?? null) || ($data->assignments ?? null) === [])) {
        throw new RuntimeException('Invalid saved planner data');
    }
    $result = (array)$data;
    $result['assignments'] = (object)$data->assignments;
    $result['revision'] = hash('sha256', $json);
    return $result;
}

function saveData(string $dataDir, string $dataFile, string $revision, array $data): void
{
    if (!is_dir($dataDir) && !@mkdir($dataDir, 0775, true) && !is_dir($dataDir)) {
        throw new RuntimeException('Cannot create planner data directory');
    }
    // Keep the lock separate so it remains valid when the data file is replaced.
    $lock = fopen($dataDir . '/.planner.lock', 'c');
    if ($lock === false) {
        throw new RuntimeException('Cannot open planner lock');
    }
    $temporary = null;

    try {
        if (!flock($lock, LOCK_EX)) {
            throw new RuntimeException('Cannot lock planner data');
        }
        $current = readData($dataFile);
        if ($revision !== $current['revision']) {
            http_response_code(409);
            echo json_encode([
                'error' => 'The planner changed in another tab or device. Review the latest entries and try again.',
                'current' => $current,
            ], JSON_THROW_ON_ERROR);
            return;
        }

        $json = json_encode($data, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
        $temporary = tempnam($dataDir, '.planner-');
        if ($temporary === false || dirname($temporary) !== $dataDir
            || file_put_contents($temporary, $json) !== strlen($json)) {
            throw new RuntimeException('Cannot write planner data');
        }
        $mode = file_exists($dataFile) ? fileperms($dataFile) & 0777 : 0664;
        if (!chmod($temporary, $mode) || !rename($temporary, $dataFile)) {
            throw new RuntimeException('Cannot replace planner data');
        }
        $temporary = null;
        $data['revision'] = hash('sha256', $json);
        echo json_encode($data, JSON_THROW_ON_ERROR);
    } finally {
        if (is_string($temporary)) {
            unlink($temporary);
        }
        fclose($lock);
    }
}

function normalizeMeals(mixed $meals): array
{
    if (!is_array($meals)) {
        return [];
    }

    $cleanMeals = [];
    foreach ($meals as $meal) {
        if (!is_array($meal)) {
            continue;
        }

        $id = trim((string)($meal['id'] ?? ''));
        $name = trim((string)($meal['name'] ?? ''));
        if ($id === '' || $name === '') {
            continue;
        }

        $cleanMeals[] = [
            'id' => truncateText($id, 80),
            'name' => truncateText($name, 80),
            'notes' => truncateText(trim((string)($meal['notes'] ?? '')), 500),
            'createdAt' => truncateText((string)($meal['createdAt'] ?? gmdate('c')), 40),
        ];
    }

    return $cleanMeals;
}

function hasDuplicateMealNames(array $meals): bool
{
    $seen = [];
    foreach ($meals as $meal) {
        $name = preg_replace('/\s+/u', ' ', trim($meal['name'])) ?? trim($meal['name']);
        $key = function_exists('mb_strtolower') ? mb_strtolower($name, 'UTF-8') : strtolower($name);
        if (isset($seen[$key])) {
            return true;
        }
        $seen[$key] = true;
    }
    return false;
}

function normalizeAssignments(mixed $assignments): object
{
    if (!is_array($assignments)) {
        return new stdClass();
    }

    $cleanAssignments = [];
    foreach ($assignments as $slot => $value) {
        $slotKey = trim((string)$slot);
        if (preg_match('/^\d{4}-\d{2}-\d{2}:(breakfast|lunch|dinner)$/', $slotKey) !== 1) {
            continue;
        }

        $ids = is_array($value) ? $value : [$value];
        $cleanIds = [];
        foreach (array_slice($ids, 0, 2) as $id) {
            $mealId = truncateText(trim((string)$id), 80);
            if ($mealId !== '' && !in_array($mealId, $cleanIds, true)) {
                $cleanIds[] = $mealId;
            }
        }

        if (count($cleanIds) === 1) {
            $cleanAssignments[$slotKey] = $cleanIds[0];
        } elseif (count($cleanIds) === 2) {
            $cleanAssignments[$slotKey] = $cleanIds;
        }
    }

    return (object)$cleanAssignments;
}

function truncateText(string $value, int $length): string
{
    if (function_exists('mb_substr')) {
        return mb_substr($value, 0, $length);
    }

    return substr($value, 0, $length);
}
