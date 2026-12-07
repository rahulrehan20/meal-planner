<?php
declare(strict_types=1);
require_once '/var/lib/rahul-security/bootstrap.php';
require_once '/var/lib/rahul-security/meal-planner-auth.php';
meal_auth_headers();
header('Content-Type: text/html; charset=UTF-8');
if (meal_auth()->valid(meal_auth_token(), time())) {
    readfile(__DIR__ . '/index.html');
} else {
    readfile(__DIR__ . '/login.html');
}
