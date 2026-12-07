<?php
declare(strict_types=1);
const MAX_DISHES_PER_SLOT = 4;
require_once '/var/lib/rahul-security/bootstrap.php';
require_once '/var/lib/rahul-security/meal-planner-auth.php';
meal_auth_require();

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
        sendPlanner($data);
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

    $requestId = $payload['requestId'] ?? null;
    $undoId = $payload['undoDeletion'] ?? null;
    foreach ([$requestId, $undoId] as $id) {
        if ($id !== null && (!is_string($id) || preg_match('/^[a-zA-Z0-9-]{16,80}$/D', $id) !== 1)) {
            plannerFail(400, 'Invalid save identifier.');
        }
    }
    try {
        saveData($dataDir, $dataFile, $revision, $payload, $requestId, $undoId);
    } catch (InvalidArgumentException $error) {
        plannerFail(400, $error->getMessage());
    } catch (DomainException $error) {
        plannerFail(409, $error->getMessage());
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

function readData(string $dataFile, ?string &$raw = null): array
{
    if (file_exists($dataFile)) {
        $json = file_get_contents($dataFile);
        if ($json === false) {
            throw new RuntimeException('Cannot read planner data');
        }
    } elseif (is_file(dirname($dataFile) . '/.planner-previous.php')) {
        throw new RuntimeException('Planner data is missing but a previous version exists');
    } else {
        $json = '{"meals":[],"assignments":{}}';
    }

    $data = json_decode($json, false, 512, JSON_THROW_ON_ERROR);
    if (!is_object($data) || !is_array($data->meals ?? null)
        || !(is_object($data->assignments ?? null) || ($data->assignments ?? null) === [])) {
        throw new RuntimeException('Invalid saved planner data');
    }
    $raw = $json;
    $result = (array)$data;
    $result['assignments'] = (object)$data->assignments;
    $result['revision'] = hash('sha256', $json);
    return $result;
}

function publicPlanner(array $data): array
{
    unset($data['recentSaves']);
    $deletion = $data['lastDeletion'] ?? null;
    if ($deletion) {
        $data['lastDeletion'] = [
            'id' => $deletion->id,
            'names' => array_column($deletion->meals, 'name'),
            'slotCount' => count((array)$deletion->slots),
        ];
    }
    return $data;
}

function sendPlanner(array $data, ?object $receipt = null): void
{
    $response = publicPlanner($data);
    if ($receipt !== null) {
        $response['receipt'] = $receipt;
    }
    echo json_encode($response, JSON_THROW_ON_ERROR);
}

function saveData(
    string $dataDir, string $dataFile, string $revision, array $payload,
    ?string $requestId, ?string $undoId
): void {
    if (!is_dir($dataDir) && !@mkdir($dataDir, 0775, true) && !is_dir($dataDir)) {
        throw new RuntimeException('Cannot create planner data directory');
    }
    // Keep the lock separate so it remains valid when the data file is replaced.
    $lock = fopen($dataDir . '/.planner.lock', 'c');
    if ($lock === false) {
        throw new RuntimeException('Cannot open planner lock');
    }

    try {
        if (!flock($lock, LOCK_EX)) {
            throw new RuntimeException('Cannot lock planner data');
        }
        $current = readData($dataFile, $raw);
        $recent = (array)($current['recentSaves'] ?? []);
        $fingerprint = hash('sha256', json_encode($payload, JSON_THROW_ON_ERROR));
        if ($requestId !== null && isset($recent[$requestId])) {
            $receipt = $recent[$requestId];
            if ($receipt->fingerprint !== $fingerprint) {
                throw new DomainException('This save identifier has already been used.');
            }
            sendPlanner($current, $receipt->result);
            return;
        }
        if ($revision !== $current['revision']) {
            http_response_code(409);
            echo json_encode([
                'error' => 'The planner changed in another tab or device. Review the latest entries and try again.',
                'current' => publicPlanner($current),
            ], JSON_THROW_ON_ERROR);
            return;
        }

        $deletion = $current['lastDeletion'] ?? null;
        $result = (object)[];
        if ($undoId !== null) {
            [$data, $result] = restoreDeletion($current, $undoId);
            $deletion = null;
        } else {
            $data = validatePlanner($payload);
            // Older tabs display only two dishes and can silently drop the rest on edit.
            if (!isset($payload['slotCapacity'])) {
                foreach ($current['assignments'] as $slot => $ids) {
                    if (count((array)$ids) > 2 && ($data['assignments']->$slot ?? null) !== $ids) {
                        throw new DomainException('Refresh this tab to edit a slot with more than two dishes.');
                    }
                }
            }
            $deletion = recordDeletion($current, $data) ?? $deletion;
        }
        if ($requestId !== null) {
            $recent[$requestId] = (object)['fingerprint' => $fingerprint, 'result' => $result];
        }
        $data['recentSaves'] = (object)array_slice($recent, -64, null, true);
        $data['lastDeletion'] = $deletion;
        $data['updatedAt'] = gmdate('c');
        $json = json_encode($data, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
        if (is_file($dataFile)) {
            // The web server also blocks data files in production. The PHP guard
            // keeps this recovery file private with the local development server.
            writePlannerFile($dataDir . '/.planner-previous.php',
                "<?php http_response_code(404); __halt_compiler();\n" . $raw, 0600);
        }
        $mode = is_file($dataFile) ? fileperms($dataFile) & 0777 : 0664;
        writePlannerFile($dataFile, $json, $mode);
        $data['revision'] = hash('sha256', $json);
        sendPlanner($data, $result);
    } finally {
        fclose($lock);
    }
}

function writePlannerFile(string $destination, string $contents, int $mode): void
{
    $directory = dirname($destination);
    $temporary = tempnam($directory, '.planner-');
    try {
        if ($temporary === false || dirname($temporary) !== $directory
            || file_put_contents($temporary, $contents) !== strlen($contents)
            || !chmod($temporary, $mode) || !rename($temporary, $destination)) {
            throw new RuntimeException('Cannot write planner data');
        }
        $temporary = null;
    } finally {
        if (is_string($temporary)) {
            unlink($temporary);
        }
    }
}

function validatePlanner(array $payload): array
{
    $meals = $payload['meals'] ?? null;
    $assignments = $payload['assignments'] ?? null;
    if (!is_array($meals) || !array_is_list($meals) || !is_array($assignments)) {
        throw new InvalidArgumentException('Invalid planner data.');
    }
    if (count($meals) > 500 || count($assignments) > 10000) {
        throw new InvalidArgumentException('Planner is too large.');
    }
    $meals = normalizeMeals($meals);
    if (hasDuplicateMealNames($meals)) {
        throw new DomainException('This meal is already saved.');
    }
    $ids = array_column($meals, 'id');
    if (count($ids) !== count(array_unique($ids))) {
        throw new InvalidArgumentException('Meal IDs must be unique.');
    }
    return ['meals' => $meals, 'assignments' => normalizeAssignments($assignments, array_fill_keys($ids, true))];
}

function recordDeletion(array $current, array $next): ?object
{
    $remaining = array_fill_keys(array_column($next['meals'], 'id'), true);
    $deleted = array_values(array_filter($current['meals'], fn($meal) => !isset($remaining[$meal->id])));
    if (!$deleted) return null;
    $ids = array_fill_keys(array_column($deleted, 'id'), true);
    $slots = [];
    foreach ($current['assignments'] as $key => $value) {
        if (array_intersect_key(array_fill_keys((array)$value, true), $ids)) {
            $slots[$key] = ['before' => $value, 'after' => $next['assignments']->$key ?? null];
        }
    }
    return (object)['id' => bin2hex(random_bytes(16)), 'meals' => $deleted, 'slots' => (object)$slots];
}

function restoreDeletion(array $current, string $undoId): array
{
    $deletion = $current['lastDeletion'] ?? null;
    if (!$deletion || $deletion->id !== $undoId) {
        throw new DomainException('This deletion is no longer the latest one. Check the Meals list.');
    }
    $meals = array_map(fn($meal) => (array)$meal, [...$current['meals'], ...$deletion->meals]);
    $assignments = (array)$current['assignments'];
    $validIds = array_fill_keys(array_column($meals, 'id'), true);
    $restored = $skipped = 0;
    foreach ($deletion->slots as $key => $slot) {
        $unchanged = (array)($assignments[$key] ?? null) === (array)$slot->after;
        $allMealsExist = !array_diff_key(array_fill_keys((array)$slot->before, true), $validIds);
        if ($unchanged && $allMealsExist) {
            if (!array_key_exists($key, $assignments) && count($assignments) >= 10000) {
                $skipped++;
                continue;
            }
            $assignments[$key] = $slot->before;
            $restored++;
        } else {
            $skipped++;
        }
    }
    $data = validatePlanner(['meals' => $meals, 'assignments' => $assignments]);
    return [$data, (object)['restoredSlots' => $restored, 'skippedSlots' => $skipped]];
}

function normalizeMeals(array $meals): array
{
    $cleanMeals = [];
    foreach ($meals as $meal) {
        if (!is_array($meal)) {
            throw new InvalidArgumentException('Invalid meal.');
        }
        foreach (['id', 'name', 'notes', 'createdAt'] as $key) {
            if (isset($meal[$key]) && !is_string($meal[$key])) {
                throw new InvalidArgumentException('Invalid meal field.');
            }
        }
        $id = trim($meal['id'] ?? '');
        $name = trim($meal['name'] ?? '');
        if ($id === '' || strlen($id) > 80 || $name === '') {
            throw new InvalidArgumentException('Each meal needs a valid ID and a name.');
        }

        $cleanMeals[] = [
            'id' => $id,
            'name' => truncateText($name, 80),
            'notes' => truncateText(trim($meal['notes'] ?? ''), 500),
            'createdAt' => truncateText($meal['createdAt'] ?? gmdate('c'), 40),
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

function normalizeAssignments(array $assignments, array $mealIds): object
{
    $clean = [];
    foreach ($assignments as $slot => $value) {
        if (preg_match('/^([0-9]{4})-([0-9]{2})-([0-9]{2}):(breakfast|lunch|dinner)$/D',
            (string)$slot, $parts) !== 1 || !checkdate((int)$parts[2], (int)$parts[3], (int)$parts[1])) {
            throw new InvalidArgumentException('The planner contains an invalid meal date or slot.');
        }
        $ids = is_string($value) ? [$value] : $value;
        if (!is_array($ids) || !array_is_list($ids) || count($ids) > MAX_DISHES_PER_SLOT) {
            throw new InvalidArgumentException('A slot can hold up to ' . MAX_DISHES_PER_SLOT . ' dishes.');
        }
        foreach ($ids as $id) {
            if (!is_string($id) || !isset($mealIds[$id])) {
                throw new InvalidArgumentException('A slot refers to a meal that is no longer saved.');
            }
        }

        $ids = array_values(array_unique($ids));
        if ($ids) {
            $clean[$slot] = count($ids) === 1 ? $ids[0] : $ids;
        }
    }
    return (object)$clean;
}

function truncateText(string $value, int $length): string
{
    if (function_exists('mb_substr')) {
        return mb_substr($value, 0, $length);
    }

    return substr($value, 0, $length);
}
