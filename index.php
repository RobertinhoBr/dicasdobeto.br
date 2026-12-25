<?php
/**
 * Ponto de entrada raiz para servidores Apache/Hostinger.
 * Evita erro 403 quando acessado diretamente sem mod_rewrite.
 */
$uri = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);

if (strpos($uri, '/api/') === 0 || $uri === '/api') {
    require __DIR__ . '/api/index.php';
    exit;
}

$publicFile = __DIR__ . '/public/index.html';
if (file_exists($publicFile)) {
    header('Content-Type: text/html; charset=utf-8');
    readfile($publicFile);
    exit;
}

http_response_code(404);
echo 'Aplicação não encontrada.';
