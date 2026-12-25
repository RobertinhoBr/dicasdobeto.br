<?php
/**
 * API PHP (PDO MySQL) - Bolão Mega Sena dos amigos do Robertinho 2027
 * Compatível com Hostinger/Apache compartilhado e com a estrutura Laravel.
 */
declare(strict_types=1);

require_once __DIR__ . '/../app/Services/PixService.php';

use App\Services\PixService;

header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Headers: Content-Type, x-admin-pin, x-webhook-secret');
header('Access-Control-Allow-Methods: GET, POST, DELETE, OPTIONS');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

// Carrega .env simples sem dependências externas
function loadEnvFile(string $path): void
{
    if (!file_exists($path)) return;
    $lines = file($path, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
    if (!$lines) return;
    foreach ($lines as $line) {
        $line = trim($line);
        if ($line === '' || str_starts_with($line, '#') || !str_contains($line, '=')) continue;
        [$key, $val] = explode('=', $line, 2);
        $key = trim($key);
        $val = trim($val);
        if ((str_starts_with($val, '"') && str_ends_with($val, '"')) ||
            (str_starts_with($val, "'") && str_ends_with($val, "'"))) {
            $val = substr($val, 1, -1);
        }
        if (getenv($key) === false) {
            putenv("$key=$val");
            $_ENV[$key] = $val;
        }
    }
}

loadEnvFile(__DIR__ . '/../.env');

function envVal(string $key, string $default = ''): string
{
    $v = $_ENV[$key] ?? getenv($key);
    return ($v !== false && $v !== null && $v !== '') ? (string) $v : $default;
}

function getAppConfig(): array
{
    return [
        'valorCota' => (float) envVal('VALOR_COTA', '30'),
        'maxParticipantes' => (int) envVal('MAX_PARTICIPANTES_GRUPO', '100'),
        'pixChave' => envVal('PIX_CHAVE', '+5521984445936'),
        'pixChaveExibicao' => envVal('PIX_CHAVE_EXIBICAO', '(21) 98444-5936'),
        'pixNome' => envVal('PIX_NOME_RECEBEDOR', 'JOAO ROBERTO CARDOSO'),
        'pixBanco' => envVal('PIX_BANCO', 'Banco C6'),
        'pixCpfOrganizador' => envVal('PIX_CPF_ORGANIZADOR', '247.538.978-85'),
        'pixCidade' => envVal('PIX_CIDADE', 'RIO DE JANEIRO'),
        'pixProvider' => envVal('PIX_PROVIDER', 'sandbox'),
        'whatsappLink' => envVal('WHATSAPP_LINK', 'https://chat.whatsapp.com/CWW35vzECWV1gePTN0LTNm'),
    ];
}

function getPdo(): PDO
{
    static $pdo = null;
    if ($pdo instanceof PDO) return $pdo;

    $host = envVal('DB_HOST', 'localhost');
    $port = envVal('DB_PORT', '3306');
    $db   = envVal('DB_NAME', 'u879188518_bolao27');
    $user = envVal('DB_USER', 'u879188518_bolao27');
    $pass = envVal('DB_PASS', 'Flamengo@2222');

    $dsn = "mysql:host={$host};port={$port};dbname={$db};charset=utf8mb4";
    $pdo = new PDO($dsn, $user, $pass, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ]);

    ensureSchema($pdo);
    return $pdo;
}

function ensureSchema(PDO $pdo): void
{
    $pdo->exec("
        CREATE TABLE IF NOT EXISTS grupos (
            id INT AUTO_INCREMENT PRIMARY KEY,
            numero_grupo INT NOT NULL UNIQUE,
            nome VARCHAR(120) NOT NULL,
            concurso VARCHAR(80) NOT NULL DEFAULT 'Mega-Sena 2027',
            valor_cota DECIMAL(10,2) NOT NULL DEFAULT 50.00,
            max_participantes INT NOT NULL DEFAULT 100,
            participantes_ativos INT NOT NULL DEFAULT 0,
            status ENUM('ABERTO', 'LOTADO', 'APOSTADO', 'FINALIZADO') NOT NULL DEFAULT 'ABERTO',
            comprovante_url VARCHAR(255) NULL,
            dezenas_json TEXT NULL,
            criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            fechado_em DATETIME NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS participantes (
            id INT AUTO_INCREMENT PRIMARY KEY,
            grupo_id INT NOT NULL,
            numero_cota INT NOT NULL,
            nome VARCHAR(120) NOT NULL,
            whatsapp VARCHAR(30) NOT NULL,
            cpf_parcial VARCHAR(20) NULL,
            quantidade_cotas INT NOT NULL DEFAULT 1,
            valor_total DECIMAL(10,2) NOT NULL,
            status_pagamento ENUM('PENDENTE', 'PAGO', 'EXPIRADO', 'CANCELADO') NOT NULL DEFAULT 'PENDENTE',
            txid VARCHAR(64) NOT NULL UNIQUE,
            termo_aceito TINYINT(1) NOT NULL DEFAULT 1,
            criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            pago_em DATETIME NULL,
            UNIQUE KEY uq_grupo_cota (grupo_id, numero_cota),
            CONSTRAINT fk_participantes_grupo FOREIGN KEY (grupo_id) REFERENCES grupos(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS pagamentos_pix (
            id INT AUTO_INCREMENT PRIMARY KEY,
            participante_id INT NOT NULL,
            grupo_id INT NOT NULL,
            txid VARCHAR(64) NOT NULL UNIQUE,
            end_to_end_id VARCHAR(80) NULL,
            valor DECIMAL(10,2) NOT NULL,
            br_code TEXT NOT NULL,
            status ENUM('AGUARDANDO', 'CONFIRMADO', 'EXPIRADO') NOT NULL DEFAULT 'AGUARDANDO',
            provider VARCHAR(40) NOT NULL DEFAULT 'sandbox',
            webhook_payload TEXT NULL,
            criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            confirmado_em DATETIME NULL,
            CONSTRAINT fk_pix_participante FOREIGN KEY (participante_id) REFERENCES participantes(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $count = (int) $pdo->query('SELECT COUNT(*) FROM grupos')->fetchColumn();
    if ($count === 0) {
        $cfg = getAppConfig();
        $stmt = $pdo->prepare(
            "INSERT INTO grupos (numero_grupo, nome, concurso, valor_cota, max_participantes, status)
             VALUES (1, 'Grupo 01 — Amigos do Robertinho', 'Mega-Sena 2027', ?, ?, 'ABERTO')"
        );
        $stmt->execute([$cfg['valorCota'], $cfg['maxParticipantes']]);
    }
}

function maskWhatsapp(string $phone): string
{
    $digits = preg_replace('/\D/', '', $phone) ?? '';
    if (strlen($digits) < 6) return '***';
    return '(' . substr($digits, 0, 2) . ') *****-' . substr($digits, -4);
}

function jsonOut(array $data, int $code = 200): void
{
    http_response_code($code);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function requireAdminPin(): void
{
    $pin = $_SERVER['HTTP_X_ADMIN_PIN'] ?? ($_GET['pin'] ?? '');
    if ($pin === '' || $pin !== envVal('ADMIN_PIN', '667301')) {
        jsonOut(['error' => 'PIN de administrador inválido.'], 401);
    }
}

$method = $_SERVER['REQUEST_METHOD'];
$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
$route = preg_replace('#^/api#', '', $path) ?: '/';

try {
    // GET /api/health
    if ($method === 'GET' && $route === '/health') {
        $pdo = getPdo();
        jsonOut([
            'ok' => true,
            'runtime' => 'php-' . PHP_VERSION,
            'dbMode' => 'mysql',
            'appName' => envVal('APP_NAME', 'Bolão Mega Sena dos amigos do Robertinho 2027')
        ]);
    }

    // GET /api/dashboard
    if ($method === 'GET' && $route === '/dashboard') {
        $pdo = getPdo();
        $cfg = getAppConfig();

        $grupos = $pdo->query('SELECT * FROM grupos ORDER BY numero_grupo ASC')->fetchAll();
        $participantes = $pdo->query(
            "SELECT id, grupo_id, numero_cota, nome, whatsapp, quantidade_cotas, valor_total, status_pagamento, txid, criado_em, pago_em
             FROM participantes
             WHERE status_pagamento IN ('PENDENTE', 'PAGO')
             ORDER BY grupo_id ASC, numero_cota ASC"
        )->fetchAll();

        $gruposFmt = [];
        foreach ($grupos as $g) {
            $parts = [];
            $pagos = 0;
            $pendentes = 0;
            foreach ($participantes as $p) {
                if ((int) $p['grupo_id'] !== (int) $g['id']) continue;
                if ($p['status_pagamento'] === 'PAGO') $pagos++;
                if ($p['status_pagamento'] === 'PENDENTE') $pendentes++;
                $parts[] = [
                    'id' => (int) $p['id'],
                    'numero_cota' => (int) $p['numero_cota'],
                    'nome' => $p['nome'],
                    'whatsapp_mascarado' => maskWhatsapp($p['whatsapp']),
                    'quantidade_cotas' => (int) $p['quantidade_cotas'],
                    'valor_total' => (float) $p['valor_total'],
                    'status_pagamento' => $p['status_pagamento'],
                    'txid' => $p['txid'],
                    'pago_em' => $p['pago_em']
                ];
            }
            $dezenas = [];
            if (!empty($g['dezenas_json'])) {
                $decoded = json_decode($g['dezenas_json'], true);
                if (is_array($decoded)) $dezenas = $decoded;
            }
            $g['id'] = (int) $g['id'];
            $g['numero_grupo'] = (int) $g['numero_grupo'];
            $g['valor_cota'] = (float) $g['valor_cota'];
            $g['max_participantes'] = (int) $g['max_participantes'];
            $g['participantes_ativos'] = (int) $g['participantes_ativos'];
            $g['dezenas'] = $dezenas;
            $g['pagos_count'] = $pagos;
            $g['pendentes_count'] = $pendentes;
            $g['participantes'] = $parts;
            $gruposFmt[] = $g;
        }

        $grupoAtual = null;
        foreach ($gruposFmt as $g) {
            if ($g['status'] === 'ABERTO' && $g['participantes_ativos'] < $g['max_participantes']) {
                $grupoAtual = $g;
                break;
            }
        }
        if (!$grupoAtual && count($gruposFmt) > 0) {
            $grupoAtual = $gruposFmt[count($gruposFmt) - 1];
        }

        $totalArrecadado = 0.0;
        $totalPagos = 0;
        foreach ($participantes as $p) {
            if ($p['status_pagamento'] === 'PAGO') {
                $totalPagos++;
                $totalArrecadado += (float) $p['valor_total'];
            }
        }

        jsonOut([
            'dbMode' => 'mysql',
            'config' => [
                'valorCota' => $cfg['valorCota'],
                'maxParticipantes' => $cfg['maxParticipantes'],
                'whatsappLink' => $cfg['whatsappLink'],
                'pixProvider' => $cfg['pixProvider'],
                'pixChaveExibicao' => $cfg['pixChaveExibicao'],
                'pixNome' => $cfg['pixNome'],
                'pixBanco' => $cfg['pixBanco'],
                'pixCpfOrganizador' => $cfg['pixCpfOrganizador']
            ],
            'resumo' => [
                'totalGrupos' => count($gruposFmt),
                'totalParticipantesPagos' => $totalPagos,
                'totalArrecadado' => $totalArrecadado
            ],
            'grupoAtual' => $grupoAtual,
            'grupos' => $gruposFmt
        ]);
    }

    // POST /api/participar
    if ($method === 'POST' && $route === '/participar') {
        $body = json_decode(file_get_contents('php://input') ?: '{}', true) ?: [];
        $nome = trim((string) ($body['nome'] ?? ''));
        $phoneDigits = preg_replace('/\D/', '', (string) ($body['whatsapp'] ?? '')) ?? '';
        $cpfParcial = trim((string) ($body['cpfParcial'] ?? ''));
        $cotas = max(1, min(10, (int) ($body['quantidadeCotas'] ?? 1)));
        $grupoId = isset($body['grupoId']) && (int) $body['grupoId'] > 0 ? (int) $body['grupoId'] : null;
        $termoAceito = !empty($body['termoAceito']);

        if (mb_strlen($nome) < 2) {
            jsonOut(['error' => 'Informe seu nome completo ou apelido.'], 400);
        }
        if (strlen($phoneDigits) < 10) {
            jsonOut(['error' => 'Informe um WhatsApp válido com DDD.'], 400);
        }
        if (!$termoAceito) {
            jsonOut(['error' => 'É necessário aceitar as regras e ciência tributária do bolão.'], 400);
        }

        $pdo = getPdo();
        $cfg = getAppConfig();
        $pdo->beginTransaction();

        try {
            if ($grupoId !== null) {
                $stmt = $pdo->prepare('SELECT * FROM grupos WHERE id = ? FOR UPDATE');
                $stmt->execute([$grupoId]);
                $grupo = $stmt->fetch();
                if (!$grupo) {
                    $pdo->rollBack();
                    jsonOut(['error' => 'Grupo selecionado não encontrado.'], 404);
                }
                if ($grupo['status'] !== 'ABERTO' || (int) $grupo['participantes_ativos'] >= (int) $grupo['max_participantes']) {
                    $pdo->rollBack();
                    jsonOut(['error' => 'Este grupo já está lotado ou fechado. Escolha outro grupo aberto.'], 400);
                }
            } else {
                $stmt = $pdo->query(
                    "SELECT * FROM grupos WHERE status = 'ABERTO' AND participantes_ativos < max_participantes ORDER BY numero_grupo ASC LIMIT 1 FOR UPDATE"
                );
                $grupo = $stmt->fetch();
            }

            if (!$grupo) {
                $pdo->exec("UPDATE grupos SET status = 'LOTADO', fechado_em = NOW() WHERE status = 'ABERTO' AND participantes_ativos >= max_participantes");
                $maxNum = (int) $pdo->query('SELECT COALESCE(MAX(numero_grupo), 0) FROM grupos FOR UPDATE')->fetchColumn();
                $nextNum = $maxNum + 1;
                $nomeGrupoNovo = 'Grupo ' . str_pad((string) $nextNum, 2, '0', STR_PAD_LEFT) . ' — Amigos do Robertinho';
                $ins = $pdo->prepare(
                    "INSERT INTO grupos (numero_grupo, nome, concurso, valor_cota, max_participantes, participantes_ativos, status)
                     VALUES (?, ?, 'Mega-Sena 2027', ?, ?, 0, 'ABERTO')"
                );
                $ins->execute([$nextNum, $nomeGrupoNovo, $cfg['valorCota'], $cfg['maxParticipantes']]);
                $newId = (int) $pdo->lastInsertId();
                $stmtNew = $pdo->prepare('SELECT * FROM grupos WHERE id = ?');
                $stmtNew->execute([$newId]);
                $grupo = $stmtNew->fetch();
            }

            $stmtMaxCota = $pdo->prepare('SELECT COALESCE(MAX(numero_cota), 0) FROM participantes WHERE grupo_id = ? FOR UPDATE');
            $stmtMaxCota->execute([$grupo['id']]);
            $numeroCota = ((int) $stmtMaxCota->fetchColumn()) + 1;
            $novoTotalAtivos = (int) $grupo['participantes_ativos'] + 1;
            $valorTotal = (float) $grupo['valor_cota'] * $cotas;
            $txid = PixService::generateTxid((int) $grupo['numero_grupo'], $numeroCota);

            $brCode = PixService::generateBrCode(
                $cfg['pixChave'],
                $cfg['pixNome'],
                $cfg['pixCidade'],
                $valorTotal,
                $txid,
                "Bolao G{$grupo['numero_grupo']} Cota {$numeroCota}"
            );

            $insPart = $pdo->prepare(
                "INSERT INTO participantes (grupo_id, numero_cota, nome, whatsapp, cpf_parcial, quantidade_cotas, valor_total, status_pagamento, txid, termo_aceito)
                 VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDENTE', ?, 1)"
            );
            $insPart->execute([
                $grupo['id'],
                $numeroCota,
                mb_substr($nome, 0, 120),
                substr($phoneDigits, 0, 20),
                $cpfParcial !== '' ? substr($cpfParcial, 0, 20) : null,
                $cotas,
                $valorTotal,
                $txid
            ]);
            $partId = (int) $pdo->lastInsertId();

            $insPix = $pdo->prepare(
                "INSERT INTO pagamentos_pix (participante_id, grupo_id, txid, valor, br_code, status, provider)
                 VALUES (?, ?, ?, ?, ?, 'AGUARDANDO', ?)"
            );
            $insPix->execute([$partId, $grupo['id'], $txid, $valorTotal, $brCode, $cfg['pixProvider']]);

            $novoGrupoCriado = null;
            if ($novoTotalAtivos >= (int) $grupo['max_participantes']) {
                $upd = $pdo->prepare("UPDATE grupos SET participantes_ativos = ?, status = 'LOTADO', fechado_em = NOW() WHERE id = ?");
                $upd->execute([$novoTotalAtivos, $grupo['id']]);

                $nextNum = (int) $grupo['numero_grupo'] + 1;
                $chk = $pdo->prepare('SELECT id FROM grupos WHERE numero_grupo = ?');
                $chk->execute([$nextNum]);
                if (!$chk->fetch()) {
                    $nomeGrupoNovo = 'Grupo ' . str_pad((string) $nextNum, 2, '0', STR_PAD_LEFT) . ' — Amigos do Robertinho';
                    $insN = $pdo->prepare(
                        "INSERT INTO grupos (numero_grupo, nome, concurso, valor_cota, max_participantes, participantes_ativos, status)
                         VALUES (?, ?, 'Mega-Sena 2027', ?, ?, 0, 'ABERTO')"
                    );
                    $insN->execute([$nextNum, $nomeGrupoNovo, $cfg['valorCota'], $cfg['maxParticipantes']]);
                    $novoGrupoCriado = $nextNum;
                }
            } else {
                $upd = $pdo->prepare('UPDATE grupos SET participantes_ativos = ? WHERE id = ?');
                $upd->execute([$novoTotalAtivos, $grupo['id']]);
            }

            $pdo->commit();

            jsonOut([
                'participanteId' => $partId,
                'grupoId' => (int) $grupo['id'],
                'numeroGrupo' => (int) $grupo['numero_grupo'],
                'nomeGrupo' => $grupo['nome'],
                'numeroCota' => $numeroCota,
                'quantidadeCotas' => $cotas,
                'valorTotal' => $valorTotal,
                'txid' => $txid,
                'brCode' => $brCode,
                'statusPagamento' => 'PENDENTE',
                'novoGrupoCriado' => $novoGrupoCriado
            ], 201);
        } catch (Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }
    }

    // GET /api/pix/status/{txid}
    if ($method === 'GET' && preg_match('#^/pix/status/([A-Za-z0-9]+)$#', $route, $m)) {
        $pdo = getPdo();
        $stmt = $pdo->prepare(
            "SELECT p.txid, p.status_pagamento, p.numero_cota, p.nome, p.valor_total, p.pago_em,
                    g.numero_grupo, g.nome AS nome_grupo, px.end_to_end_id
             FROM participantes p
             JOIN grupos g ON g.id = p.grupo_id
             LEFT JOIN pagamentos_pix px ON px.txid = p.txid
             WHERE p.txid = ?"
        );
        $stmt->execute([$m[1]]);
        $r = $stmt->fetch();
        if (!$r) jsonOut(['error' => 'Transação Pix não encontrada.'], 404);
        jsonOut([
            'txid' => $r['txid'],
            'status' => $r['status_pagamento'],
            'numeroCota' => (int) $r['numero_cota'],
            'numeroGrupo' => (int) $r['numero_grupo'],
            'nomeGrupo' => $r['nome_grupo'],
            'nome' => $r['nome'],
            'valorTotal' => (float) $r['valor_total'],
            'pagoEm' => $r['pago_em'],
            'endToEndId' => $r['end_to_end_id']
        ]);
    }

    // POST /api/pix/webhook ou /api/pix/simular/{txid}
    if ($method === 'POST' && ($route === '/pix/webhook' || preg_match('#^/pix/simular/([A-Za-z0-9]+)$#', $route, $mSim))) {
        $isSim = isset($mSim[1]);
        $provider = envVal('PIX_PROVIDER', 'sandbox');

        if ($isSim) {
            requireAdminPin();
            if ($provider !== 'sandbox') {
                jsonOut(['error' => 'Simulação desabilitada em produção.'], 403);
            }
        }

        if (!$isSim && $provider !== 'sandbox') {
            $secret = envVal('PIX_WEBHOOK_SECRET', '');
            $provided = $_SERVER['HTTP_X_WEBHOOK_SECRET'] ?? ($_GET['secret'] ?? '');
            if ($secret !== '' && $provided !== $secret) {
                jsonOut(['error' => 'Assinatura de webhook inválida.'], 403);
            }
        }

        $body = json_decode(file_get_contents('php://input') ?: '{}', true) ?: [];
        $eventos = $isSim ? [['txid' => $mSim[1], 'simulated' => true]] : (isset($body['pix']) && is_array($body['pix']) ? $body['pix'] : [$body]);

        $pdo = getPdo();
        $confirmados = [];

        foreach ($eventos as $ev) {
            $txid = $ev['txid'] ?? $ev['correlationID'] ?? ($ev['data']['txid'] ?? null);
            if (!$txid) continue;
            $e2e = $ev['endToEndId'] ?? $ev['e2eId'] ?? ('E' . time() . strtoupper(substr(bin2hex(random_bytes(3)), 0, 6)));

            $pdo->beginTransaction();
            $stmt = $pdo->prepare(
                "SELECT p.*, g.numero_grupo, g.nome AS nome_grupo
                 FROM participantes p
                 JOIN grupos g ON g.id = p.grupo_id
                 WHERE p.txid = ? FOR UPDATE"
            );
            $stmt->execute([$txid]);
            $part = $stmt->fetch();

            if ($part) {
                if ($part['status_pagamento'] !== 'PAGO') {
                    $pdo->prepare("UPDATE participantes SET status_pagamento = 'PAGO', pago_em = NOW() WHERE id = ?")->execute([$part['id']]);
                    $pdo->prepare("UPDATE pagamentos_pix SET status = 'CONFIRMADO', end_to_end_id = ?, webhook_payload = ?, confirmado_em = NOW() WHERE txid = ?")
                        ->execute([$e2e, json_encode($ev), $txid]);
                }
                $pdo->commit();
                $confirmados[] = [
                    'txid' => $txid,
                    'endToEndId' => $e2e,
                    'status' => 'PAGO',
                    'grupoId' => (int) $part['grupo_id'],
                    'numeroGrupo' => (int) $part['numero_grupo'],
                    'nomeGrupo' => $part['nome_grupo'],
                    'numeroCota' => (int) $part['numero_cota'],
                    'nome' => $part['nome'],
                    'valorTotal' => (float) $part['valor_total']
                ];
            } else {
                $pdo->rollBack();
            }
        }

        if (count($confirmados) === 0) {
            jsonOut(['error' => 'Nenhum txid válido encontrado.'], 404);
        }

        if ($isSim) {
            jsonOut(array_merge(['ok' => true], $confirmados[0]));
        }
        jsonOut(['ok' => true, 'confirmados' => $confirmados]);
    }

    // POST /api/admin/grupos (criar novo grupo)
    if ($method === 'POST' && $route === '/admin/grupos') {
        requireAdminPin();
        $body = json_decode(file_get_contents('php://input') ?: '{}', true) ?: [];
        $cfg = getAppConfig();
        $valor = isset($body['valorCota']) && (float) $body['valorCota'] > 0 ? (float) $body['valorCota'] : $cfg['valorCota'];
        $maxPart = isset($body['maxParticipantes']) && (int) $body['maxParticipantes'] > 0 ? min(100, (int) $body['maxParticipantes']) : $cfg['maxParticipantes'];

        $pdo = getPdo();
        $pdo->beginTransaction();
        try {
            $maxNum = (int) $pdo->query('SELECT COALESCE(MAX(numero_grupo), 0) FROM grupos FOR UPDATE')->fetchColumn();
            $nextNum = $maxNum + 1;
            $nomeInput = trim((string) ($body['nome'] ?? ''));
            $nomeFinal = $nomeInput !== '' ? mb_substr($nomeInput, 0, 120) : ('Grupo ' . str_pad((string) $nextNum, 2, '0', STR_PAD_LEFT) . ' — Amigos do Robertinho');

            $ins = $pdo->prepare(
                "INSERT INTO grupos (numero_grupo, nome, concurso, valor_cota, max_participantes, participantes_ativos, status)
                 VALUES (?, ?, 'Mega-Sena 2027', ?, ?, 0, 'ABERTO')"
            );
            $ins->execute([$nextNum, $nomeFinal, $valor, $maxPart]);
            $newId = (int) $pdo->lastInsertId();
            $pdo->commit();

            jsonOut(['ok' => true, 'grupo' => [
                'id' => $newId,
                'numero_grupo' => $nextNum,
                'nome' => $nomeFinal,
                'valor_cota' => $valor,
                'max_participantes' => $maxPart,
                'status' => 'ABERTO'
            ]], 201);
        } catch (Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }
    }

    // POST /api/admin/grupo/{id}
    if ($method === 'POST' && preg_match('#^/admin/grupo/(\d+)$#', $route, $mAdm)) {
        requireAdminPin();
        $grupoId = (int) $mAdm[1];
        $pdo = getPdo();

        $fields = [];
        $params = [];

        if (isset($_POST['nome']) && trim((string) $_POST['nome']) !== '') {
            $fields[] = 'nome = ?';
            $params[] = mb_substr(trim((string) $_POST['nome']), 0, 120);
        }

        if (isset($_POST['concurso']) && trim((string) $_POST['concurso']) !== '') {
            $fields[] = 'concurso = ?';
            $params[] = mb_substr(trim((string) $_POST['concurso']), 0, 80);
        }

        if (isset($_POST['valorCota']) && (float) $_POST['valorCota'] > 0) {
            $fields[] = 'valor_cota = ?';
            $params[] = (float) $_POST['valorCota'];
        }

        if (isset($_POST['maxParticipantes']) && (int) $_POST['maxParticipantes'] > 0) {
            $fields[] = 'max_participantes = ?';
            $params[] = min(100, (int) $_POST['maxParticipantes']);
        }

        if (isset($_POST['dezenas']) && $_POST['dezenas'] !== '') {
            $decoded = json_decode($_POST['dezenas'], true);
            if (!is_array($decoded)) jsonOut(['error' => 'Formato inválido de dezenas.'], 400);
            $fields[] = 'dezenas_json = ?';
            $params[] = json_encode($decoded);
        }

        if (isset($_POST['status']) && $_POST['status'] !== '') {
            $fields[] = 'status = ?';
            $params[] = $_POST['status'];
        }

        $comprovanteUrl = null;
        if (!empty($_FILES['comprovante']) && $_FILES['comprovante']['error'] === UPLOAD_ERR_OK) {
            $uploadsDir = __DIR__ . '/../uploads';
            if (!is_dir($uploadsDir)) mkdir($uploadsDir, 0755, true);
            $ext = strtolower(pathinfo($_FILES['comprovante']['name'], PATHINFO_EXTENSION) ?: 'jpg');
            if (!in_array($ext, ['jpg', 'jpeg', 'png', 'webp', 'pdf'], true)) {
                jsonOut(['error' => 'Formato inválido. Envie JPG, PNG, WEBP ou PDF.'], 400);
            }
            $filename = "comprovante-g{$grupoId}-" . time() . ".{$ext}";
            move_uploaded_file($_FILES['comprovante']['tmp_name'], "{$uploadsDir}/{$filename}");
            $comprovanteUrl = "/uploads/{$filename}";
            $fields[] = 'comprovante_url = ?';
            $params[] = $comprovanteUrl;
        }

        if (count($fields) > 0) {
            $params[] = $grupoId;
            $stmt = $pdo->prepare('UPDATE grupos SET ' . implode(', ', $fields) . ' WHERE id = ?');
            $stmt->execute($params);
        }

        jsonOut(['ok' => true, 'comprovanteUrl' => $comprovanteUrl]);
    }

    // DELETE /api/admin/participante/{id}
    if ($method === 'DELETE' && preg_match('#^/admin/participante/(\d+)$#', $route, $mDel)) {
        requireAdminPin();
        $partId = (int) $mDel[1];
        $pdo = getPdo();
        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare(
                "SELECT p.*, g.max_participantes, g.status AS grupo_status
                 FROM participantes p
                 JOIN grupos g ON g.id = p.grupo_id
                 WHERE p.id = ? FOR UPDATE"
            );
            $stmt->execute([$partId]);
            $part = $stmt->fetch();
            if (!$part) {
                $pdo->rollBack();
                jsonOut(['error' => 'Participante não encontrado.'], 404);
            }
            if ($part['status_pagamento'] !== 'PENDENTE') {
                $pdo->rollBack();
                jsonOut(['error' => 'Somente cotas pendentes podem ser apagadas.'], 400);
            }

            $pdo->prepare('DELETE FROM pagamentos_pix WHERE participante_id = ?')->execute([$partId]);
            $pdo->prepare('DELETE FROM participantes WHERE id = ?')->execute([$partId]);

            $cStmt = $pdo->prepare("SELECT COUNT(*) FROM participantes WHERE grupo_id = ? AND status_pagamento IN ('PENDENTE', 'PAGO')");
            $cStmt->execute([$part['grupo_id']]);
            $ativos = (int) $cStmt->fetchColumn();
            $novoStatusGrupo = ($part['grupo_status'] === 'LOTADO' && $ativos < (int) $part['max_participantes'])
                ? 'ABERTO'
                : $part['grupo_status'];

            $pdo->prepare("UPDATE grupos SET participantes_ativos = ?, status = ?, fechado_em = IF(? = 'ABERTO', NULL, fechado_em) WHERE id = ?")
                ->execute([$ativos, $novoStatusGrupo, $novoStatusGrupo, $part['grupo_id']]);

            $pdo->commit();
            jsonOut(['ok' => true, 'id' => $partId, 'nome' => $part['nome'], 'numeroCota' => (int) $part['numero_cota']]);
        } catch (Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }
    }

    // GET /api/admin/dossie/{id}
    if ($method === 'GET' && preg_match('#^/admin/dossie/(\d+)$#', $route, $mDos)) {
        requireAdminPin();
        $grupoId = (int) $mDos[1];
        $pdo = getPdo();

        $gStmt = $pdo->prepare('SELECT * FROM grupos WHERE id = ?');
        $gStmt->execute([$grupoId]);
        $grupo = $gStmt->fetch();
        if (!$grupo) jsonOut(['error' => 'Grupo não encontrado.'], 404);

        $pStmt = $pdo->prepare('SELECT * FROM participantes WHERE grupo_id = ? ORDER BY numero_cota ASC');
        $pStmt->execute([$grupoId]);
        $parts = $pStmt->fetchAll();

        if (($_GET['format'] ?? '') === 'csv') {
            header('Content-Type: text/csv; charset=utf-8');
            header("Content-Disposition: attachment; filename=\"dossie-grupo-{$grupo['numero_grupo']}.csv\"");
            echo "\xEF\xBB\xBF";
            echo "Cota,Nome,WhatsApp,CPF_Parcial,Qtd_Cotas,Valor_Total,Status,TXID,Criado_Em,Pago_Em\n";
            foreach ($parts as $p) {
                $nomeCsv = '"' . str_replace('"', '""', $p['nome']) . '"';
                echo implode(',', [
                    $p['numero_cota'],
                    $nomeCsv,
                    $p['whatsapp'],
                    $p['cpf_parcial'] ?? '',
                    $p['quantidade_cotas'],
                    number_format((float) $p['valor_total'], 2, '.', ''),
                    $p['status_pagamento'],
                    $p['txid'],
                    $p['criado_em'],
                    $p['pago_em'] ?? ''
                ]) . "\n";
            }
            exit;
        }

        jsonOut(['grupo' => $grupo, 'participantes' => $parts]);
    }

    jsonOut(['error' => 'Rota não encontrada.'], 404);
} catch (Throwable $e) {
    jsonOut(['error' => 'Erro interno no servidor: ' . $e->getMessage()], 500);
}
