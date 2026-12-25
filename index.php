<?php
/**
 * Ponto de entrada raiz para servidores Apache/LiteSpeed/Hostinger.
 * Serve a API (/api/*), arquivos estáticos de public/ e o app SPA (public/index.html).
 */
$uri = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';

if (strpos($uri, '/api/') === 0 || $uri === '/api') {
    require __DIR__ . '/api/index.php';
    exit;
}

// Fallback para arquivos estáticos dentro de public/ caso mod_rewrite não esteja ativo
$cleanUri = ltrim($uri, '/');
if ($cleanUri !== '' && strpos($cleanUri, '..') === false) {
    $staticPath = __DIR__ . '/public/' . $cleanUri;
    if (is_file($staticPath)) {
        $ext = strtolower(pathinfo($staticPath, PATHINFO_EXTENSION));
        $mimeTypes = [
            'html' => 'text/html; charset=utf-8',
            'css' => 'text/css; charset=utf-8',
            'js' => 'application/javascript; charset=utf-8',
            'json' => 'application/json; charset=utf-8',
            'webmanifest' => 'application/manifest+json; charset=utf-8',
            'jpg' => 'image/jpeg',
            'jpeg' => 'image/jpeg',
            'png' => 'image/png',
            'webp' => 'image/webp',
            'svg' => 'image/svg+xml',
            'pdf' => 'application/pdf',
        ];
        if (isset($mimeTypes[$ext])) {
            header('Content-Type: ' . $mimeTypes[$ext]);
        }
        readfile($staticPath);
        exit;
    }
}

$publicFile = __DIR__ . '/public/index.html';
if (is_file($publicFile)) {
    header('Content-Type: text/html; charset=utf-8');
    readfile($publicFile);
    exit;
}

http_response_code(404);
echo 'Aplicação não encontrada.';
