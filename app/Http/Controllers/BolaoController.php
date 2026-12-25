<?php

namespace App\Http\Controllers;

use App\Services\PixService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class BolaoController
{
    public function health()
    {
        return response()->json([
            'ok' => true,
            'runtime' => 'laravel-php-' . PHP_VERSION,
            'dbMode' => 'mysql',
            'appName' => env('APP_NAME', 'Bolão Mega Sena dos amigos do Robertinho 2027'),
        ]);
    }

    public function dashboard()
    {
        $grupos = DB::table('grupos')->orderBy('numero_grupo')->get();
        $participantes = DB::table('participantes')
            ->whereIn('status_pagamento', ['PENDENTE', 'PAGO'])
            ->orderBy('grupo_id')
            ->orderBy('numero_cota')
            ->get();

        $gruposFmt = $grupos->map(function ($g) use ($participantes) {
            $parts = $participantes->where('grupo_id', $g->id)->values()->map(function ($p) {
                $digits = preg_replace('/\D/', '', $p->whatsapp ?? '');
                $mask = strlen($digits) >= 6 ? '(' . substr($digits, 0, 2) . ') *****-' . substr($digits, -4) : '***';
                return [
                    'id' => $p->id,
                    'numero_cota' => $p->numero_cota,
                    'nome' => $p->nome,
                    'whatsapp_mascarado' => $mask,
                    'quantidade_cotas' => $p->quantidade_cotas,
                    'valor_total' => (float) $p->valor_total,
                    'status_pagamento' => $p->status_pagamento,
                    'txid' => $p->txid,
                    'pago_em' => $p->pago_em,
                ];
            });

            return [
                'id' => $g->id,
                'numero_grupo' => $g->numero_grupo,
                'nome' => $g->nome,
                'concurso' => $g->concurso,
                'valor_cota' => (float) $g->valor_cota,
                'max_participantes' => $g->max_participantes,
                'participantes_ativos' => $g->participantes_ativos,
                'status' => $g->status,
                'comprovante_url' => $g->comprovante_url,
                'dezenas' => $g->dezenas_json ? (json_decode($g->dezenas_json, true) ?: []) : [],
                'pagos_count' => $parts->where('status_pagamento', 'PAGO')->count(),
                'pendentes_count' => $parts->where('status_pagamento', 'PENDENTE')->count(),
                'participantes' => $parts,
            ];
        });

        $grupoAtual = $gruposFmt->first(fn ($g) => $g['status'] === 'ABERTO' && $g['participantes_ativos'] < $g['max_participantes'])
            ?? $gruposFmt->last();

        $pagos = $participantes->where('status_pagamento', 'PAGO');

        return response()->json([
            'dbMode' => 'mysql',
            'config' => [
                'valorCota' => (float) env('VALOR_COTA', 30),
                'maxParticipantes' => (int) env('MAX_PARTICIPANTES_GRUPO', 100),
                'whatsappLink' => env('WHATSAPP_LINK', 'https://chat.whatsapp.com/CWW35vzECWV1gePTN0LTNm'),
                'pixProvider' => env('PIX_PROVIDER', 'sandbox'),
                'pixChaveExibicao' => env('PIX_CHAVE_EXIBICAO', '(21) 98444-5936'),
                'pixNome' => env('PIX_NOME_RECEBEDOR', 'JOAO ROBERTO CARDOSO'),
                'pixBanco' => env('PIX_BANCO', 'Banco C6'),
                'pixCpfOrganizador' => env('PIX_CPF_ORGANIZADOR', '247.538.978-85'),
            ],
            'resumo' => [
                'totalGrupos' => $gruposFmt->count(),
                'totalParticipantesPagos' => $pagos->count(),
                'totalArrecadado' => (float) $pagos->sum('valor_total'),
            ],
            'grupoAtual' => $grupoAtual,
            'grupos' => $gruposFmt,
        ]);
    }

    public function participar(Request $request)
    {
        $nome = trim((string) $request->input('nome', ''));
        $phoneDigits = preg_replace('/\D/', '', (string) $request->input('whatsapp', ''));
        $cpfParcial = trim((string) $request->input('cpfParcial', ''));
        $cotas = max(1, min(10, (int) $request->input('quantidadeCotas', 1)));
        $grupoId = $request->filled('grupoId') ? (int) $request->input('grupoId') : null;

        if (mb_strlen($nome) < 2) {
            return response()->json(['error' => 'Informe seu nome completo ou apelido.'], 400);
        }
        if (strlen($phoneDigits) < 10) {
            return response()->json(['error' => 'Informe um WhatsApp válido com DDD.'], 400);
        }
        if (!$request->boolean('termoAceito')) {
            return response()->json(['error' => 'É necessário aceitar as regras e ciência tributária do bolão.'], 400);
        }

        $result = DB::transaction(function () use ($nome, $phoneDigits, $cpfParcial, $cotas, $grupoId) {
            if ($grupoId) {
                $grupo = DB::table('grupos')->where('id', $grupoId)->lockForUpdate()->first();
                if (!$grupo) return ['error' => 'Grupo selecionado não encontrado.', 'statusCode' => 404];
                if ($grupo->status !== 'ABERTO' || $grupo->participantes_ativos >= $grupo->max_participantes) {
                    return ['error' => 'Este grupo já está lotado ou fechado. Escolha outro grupo aberto.', 'statusCode' => 400];
                }
            } else {
                $grupo = DB::table('grupos')
                    ->where('status', 'ABERTO')
                    ->whereColumn('participantes_ativos', '<', 'max_participantes')
                    ->orderBy('numero_grupo')
                    ->lockForUpdate()
                    ->first();
            }

            if (!$grupo) {
                DB::table('grupos')
                    ->where('status', 'ABERTO')
                    ->whereColumn('participantes_ativos', '>=', 'max_participantes')
                    ->update(['status' => 'LOTADO', 'fechado_em' => now()]);

                $nextNum = ((int) DB::table('grupos')->lockForUpdate()->max('numero_grupo')) + 1;
                $newId = DB::table('grupos')->insertGetId([
                    'numero_grupo' => $nextNum,
                    'nome' => 'Grupo ' . str_pad((string) $nextNum, 2, '0', STR_PAD_LEFT) . ' — Amigos do Robertinho',
                    'concurso' => 'Mega-Sena 2027',
                    'valor_cota' => (float) env('VALOR_COTA', 30),
                    'max_participantes' => (int) env('MAX_PARTICIPANTES_GRUPO', 100),
                    'participantes_ativos' => 0,
                    'status' => 'ABERTO',
                    'criado_em' => now(),
                ]);
                $grupo = DB::table('grupos')->where('id', $newId)->first();
            }

            $numeroCota = $grupo->participantes_ativos + 1;
            $valorTotal = (float) $grupo->valor_cota * $cotas;
            $txid = PixService::generateTxid((int) $grupo->numero_grupo, $numeroCota);

            $brCode = PixService::generateBrCode(
                env('PIX_CHAVE', '+5521984445936'),
                env('PIX_NOME_RECEBEDOR', 'JOAO ROBERTO CARDOSO'),
                env('PIX_CIDADE', 'RIO DE JANEIRO'),
                $valorTotal,
                $txid,
                "Bolao G{$grupo->numero_grupo} Cota {$numeroCota}"
            );

            $partId = DB::table('participantes')->insertGetId([
                'grupo_id' => $grupo->id,
                'numero_cota' => $numeroCota,
                'nome' => mb_substr($nome, 0, 120),
                'whatsapp' => substr($phoneDigits, 0, 20),
                'cpf_parcial' => $cpfParcial !== '' ? substr($cpfParcial, 0, 20) : null,
                'quantidade_cotas' => $cotas,
                'valor_total' => $valorTotal,
                'status_pagamento' => 'PENDENTE',
                'txid' => $txid,
                'termo_aceito' => 1,
                'criado_em' => now(),
            ]);

            DB::table('pagamentos_pix')->insert([
                'participante_id' => $partId,
                'grupo_id' => $grupo->id,
                'txid' => $txid,
                'valor' => $valorTotal,
                'br_code' => $brCode,
                'status' => 'AGUARDANDO',
                'provider' => env('PIX_PROVIDER', 'sandbox'),
                'criado_em' => now(),
            ]);

            $novoGrupoCriado = null;
            if ($numeroCota >= $grupo->max_participantes) {
                DB::table('grupos')->where('id', $grupo->id)->update([
                    'participantes_ativos' => $numeroCota,
                    'status' => 'LOTADO',
                    'fechado_em' => now(),
                ]);
                $nextNum = $grupo->numero_grupo + 1;
                if (!DB::table('grupos')->where('numero_grupo', $nextNum)->exists()) {
                    DB::table('grupos')->insert([
                        'numero_grupo' => $nextNum,
                        'nome' => 'Grupo ' . str_pad((string) $nextNum, 2, '0', STR_PAD_LEFT) . ' — Amigos do Robertinho',
                        'concurso' => 'Mega-Sena 2027',
                        'valor_cota' => (float) env('VALOR_COTA', 30),
                        'max_participantes' => (int) env('MAX_PARTICIPANTES_GRUPO', 100),
                        'participantes_ativos' => 0,
                        'status' => 'ABERTO',
                        'criado_em' => now(),
                    ]);
                    $novoGrupoCriado = $nextNum;
                }
            } else {
                DB::table('grupos')->where('id', $grupo->id)->update(['participantes_ativos' => $numeroCota]);
            }

            return [
                'participanteId' => $partId,
                'grupoId' => $grupo->id,
                'numeroGrupo' => $grupo->numero_grupo,
                'nomeGrupo' => $grupo->nome,
                'numeroCota' => $numeroCota,
                'quantidadeCotas' => $cotas,
                'valorTotal' => $valorTotal,
                'txid' => $txid,
                'brCode' => $brCode,
                'statusPagamento' => 'PENDENTE',
                'novoGrupoCriado' => $novoGrupoCriado,
            ];
        });

        if (!empty($result['error'])) {
            return response()->json(['error' => $result['error']], $result['statusCode']);
        }
        return response()->json($result, 201);
    }

    public function pixStatus(string $txid)
    {
        $r = DB::table('participantes as p')
            ->join('grupos as g', 'g.id', '=', 'p.grupo_id')
            ->leftJoin('pagamentos_pix as px', 'px.txid', '=', 'p.txid')
            ->select('p.txid', 'p.status_pagamento', 'p.numero_cota', 'p.nome', 'p.valor_total', 'p.pago_em', 'g.numero_grupo', 'g.nome as nome_grupo', 'px.end_to_end_id')
            ->where('p.txid', $txid)
            ->first();

        if (!$r) return response()->json(['error' => 'Transação Pix não encontrada.'], 404);

        return response()->json([
            'txid' => $r->txid,
            'status' => $r->status_pagamento,
            'numeroCota' => $r->numero_cota,
            'numeroGrupo' => $r->numero_grupo,
            'nomeGrupo' => $r->nome_grupo,
            'nome' => $r->nome,
            'valorTotal' => (float) $r->valor_total,
            'pagoEm' => $r->pago_em,
            'endToEndId' => $r->end_to_end_id,
        ]);
    }

    public function pixWebhook(Request $request)
    {
        $provider = env('PIX_PROVIDER', 'sandbox');
        $secret = env('PIX_WEBHOOK_SECRET', '');
        if ($provider !== 'sandbox' && $secret !== '' && $request->header('x-webhook-secret') !== $secret) {
            return response()->json(['error' => 'Assinatura de webhook inválida.'], 403);
        }

        $eventos = $request->input('pix');
        if (!is_array($eventos)) $eventos = [$request->all()];

        $confirmados = [];
        foreach ($eventos as $ev) {
            $txid = $ev['txid'] ?? $ev['correlationID'] ?? ($ev['data']['txid'] ?? null);
            if (!$txid) continue;
            $res = $this->confirmarTxid($txid, $ev['endToEndId'] ?? null, $ev);
            if ($res) $confirmados[] = $res;
        }

        if (empty($confirmados)) return response()->json(['error' => 'Nenhum txid válido encontrado.'], 404);
        return response()->json(['ok' => true, 'confirmados' => $confirmados]);
    }

    public function simularPix(Request $request, string $txid)
    {
        $pin = $request->header('x-admin-pin') ?: $request->query('pin');
        if (!$pin || $pin !== env('ADMIN_PIN', '667301')) {
            return response()->json(['error' => 'PIN de administrador inválido.'], 401);
        }
        if (env('PIX_PROVIDER', 'sandbox') !== 'sandbox') {
            return response()->json(['error' => 'Simulação desabilitada em produção.'], 403);
        }
        $res = $this->confirmarTxid($txid, null, ['simulated' => true]);
        if (!$res) return response()->json(['error' => 'TXID não encontrado.'], 404);
        return response()->json(array_merge(['ok' => true], $res));
    }

    private function confirmarTxid(string $txid, ?string $e2e, array $payload): ?array
    {
        $e2eFinal = $e2e ?: ('E' . time() . strtoupper(substr(bin2hex(random_bytes(3)), 0, 6)));

        return DB::transaction(function () use ($txid, $e2eFinal, $payload) {
            $part = DB::table('participantes as p')
                ->join('grupos as g', 'g.id', '=', 'p.grupo_id')
                ->select('p.*', 'g.numero_grupo', 'g.nome as nome_grupo')
                ->where('p.txid', $txid)
                ->lockForUpdate()
                ->first();

            if (!$part) return null;

            if ($part->status_pagamento !== 'PAGO') {
                DB::table('participantes')->where('id', $part->id)->update(['status_pagamento' => 'PAGO', 'pago_em' => now()]);
                DB::table('pagamentos_pix')->where('txid', $txid)->update([
                    'status' => 'CONFIRMADO',
                    'end_to_end_id' => $e2eFinal,
                    'webhook_payload' => json_encode($payload),
                    'confirmado_em' => now(),
                ]);
            }

            return [
                'txid' => $txid,
                'endToEndId' => $e2eFinal,
                'status' => 'PAGO',
                'grupoId' => $part->grupo_id,
                'numeroGrupo' => $part->numero_grupo,
                'nomeGrupo' => $part->nome_grupo,
                'numeroCota' => $part->numero_cota,
                'nome' => $part->nome,
                'valorTotal' => (float) $part->valor_total,
            ];
        });
    }

    public function adminCreateGrupo(Request $request)
    {
        $pin = $request->header('x-admin-pin') ?: $request->query('pin');
        if (!$pin || $pin !== env('ADMIN_PIN', '667301')) {
            return response()->json(['error' => 'PIN de administrador inválido.'], 401);
        }

        $valor = (float) $request->input('valorCota', env('VALOR_COTA', 30));
        if ($valor <= 0) $valor = (float) env('VALOR_COTA', 30);
        $maxPart = (int) $request->input('maxParticipantes', env('MAX_PARTICIPANTES_GRUPO', 100));
        if ($maxPart <= 0) $maxPart = 100;
        $maxPart = min(100, $maxPart);

        $grupo = DB::transaction(function () use ($request, $valor, $maxPart) {
            $nextNum = ((int) DB::table('grupos')->lockForUpdate()->max('numero_grupo')) + 1;
            $nomeInput = trim((string) $request->input('nome', ''));
            $nomeFinal = $nomeInput !== '' ? mb_substr($nomeInput, 0, 120) : ('Grupo ' . str_pad((string) $nextNum, 2, '0', STR_PAD_LEFT) . ' — Amigos do Robertinho');

            $id = DB::table('grupos')->insertGetId([
                'numero_grupo' => $nextNum,
                'nome' => $nomeFinal,
                'concurso' => 'Mega-Sena 2027',
                'valor_cota' => $valor,
                'max_participantes' => $maxPart,
                'participantes_ativos' => 0,
                'status' => 'ABERTO',
                'criado_em' => now(),
            ]);

            return ['id' => $id, 'numero_grupo' => $nextNum, 'nome' => $nomeFinal, 'valor_cota' => $valor, 'max_participantes' => $maxPart, 'status' => 'ABERTO'];
        });

        return response()->json(['ok' => true, 'grupo' => $grupo], 201);
    }

    public function adminUpdateGrupo(Request $request, int $id)
    {
        $pin = $request->header('x-admin-pin') ?: $request->query('pin');
        if (!$pin || $pin !== env('ADMIN_PIN', '667301')) {
            return response()->json(['error' => 'PIN de administrador inválido.'], 401);
        }

        $update = [];
        if ($request->filled('nome')) {
            $update['nome'] = mb_substr(trim((string) $request->input('nome')), 0, 120);
        }
        if ($request->filled('concurso')) {
            $update['concurso'] = mb_substr(trim((string) $request->input('concurso')), 0, 80);
        }
        if ($request->filled('valorCota') && (float) $request->input('valorCota') > 0) {
            $update['valor_cota'] = (float) $request->input('valorCota');
        }
        if ($request->filled('maxParticipantes') && (int) $request->input('maxParticipantes') > 0) {
            $update['max_participantes'] = min(100, (int) $request->input('maxParticipantes'));
        }
        if ($request->filled('dezenas')) {
            $decoded = json_decode($request->input('dezenas'), true);
            if (!is_array($decoded)) return response()->json(['error' => 'Formato inválido de dezenas.'], 400);
            $update['dezenas_json'] = json_encode($decoded);
        }
        if ($request->filled('status')) {
            $update['status'] = $request->input('status');
        }
        $comprovanteUrl = null;
        if ($request->hasFile('comprovante')) {
            $file = $request->file('comprovante');
            $filename = "comprovante-g{$id}-" . time() . '.' . $file->getClientOriginalExtension();
            $file->move(public_path('uploads'), $filename);
            $comprovanteUrl = "/uploads/{$filename}";
            $update['comprovante_url'] = $comprovanteUrl;
        }
        if (!empty($update)) {
            DB::table('grupos')->where('id', $id)->update($update);
        }
        return response()->json(['ok' => true, 'comprovanteUrl' => $comprovanteUrl]);
    }

    public function adminDeleteParticipante(Request $request, int $id)
    {
        $pin = $request->header('x-admin-pin') ?: $request->query('pin');
        if (!$pin || $pin !== env('ADMIN_PIN', '667301')) {
            return response()->json(['error' => 'PIN de administrador inválido.'], 401);
        }

        $res = DB::transaction(function () use ($id) {
            $part = DB::table('participantes as p')
                ->join('grupos as g', 'g.id', '=', 'p.grupo_id')
                ->select('p.*', 'g.max_participantes', 'g.status as grupo_status')
                ->where('p.id', $id)
                ->lockForUpdate()
                ->first();

            if (!$part) return ['error' => 'Participante não encontrado.', 'statusCode' => 404];
            if ($part->status_pagamento !== 'PENDENTE') {
                return ['error' => 'Somente cotas pendentes podem ser apagadas.', 'statusCode' => 400];
            }

            DB::table('pagamentos_pix')->where('participante_id', $id)->delete();
            DB::table('participantes')->where('id', $id)->delete();

            $ativos = DB::table('participantes')
                ->where('grupo_id', $part->grupo_id)
                ->whereIn('status_pagamento', ['PENDENTE', 'PAGO'])
                ->count();

            $novoStatus = ($part->grupo_status === 'LOTADO' && $ativos < $part->max_participantes)
                ? 'ABERTO'
                : $part->grupo_status;

            DB::table('grupos')->where('id', $part->grupo_id)->update([
                'participantes_ativos' => $ativos,
                'status' => $novoStatus,
                'fechado_em' => $novoStatus === 'ABERTO' ? null : DB::raw('fechado_em'),
            ]);

            return ['ok' => true, 'id' => $id, 'nome' => $part->nome, 'numeroCota' => $part->numero_cota];
        });

        if (empty($res['ok'])) {
            return response()->json(['error' => $res['error']], $res['statusCode']);
        }
        return response()->json($res);
    }

    public function adminDossie(Request $request, int $id)
    {
        $pin = $request->header('x-admin-pin') ?: $request->query('pin');
        if (!$pin || $pin !== env('ADMIN_PIN', '667301')) {
            return response()->json(['error' => 'PIN de administrador inválido.'], 401);
        }

        $grupo = DB::table('grupos')->where('id', $id)->first();
        if (!$grupo) return response()->json(['error' => 'Grupo não encontrado.'], 404);
        $parts = DB::table('participantes')->where('grupo_id', $id)->orderBy('numero_cota')->get();

        if ($request->query('format') === 'csv') {
            $csv = "\xEF\xBB\xBFCota,Nome,WhatsApp,CPF_Parcial,Qtd_Cotas,Valor_Total,Status,TXID,Criado_Em,Pago_Em\n";
            foreach ($parts as $p) {
                $nomeCsv = '"' . str_replace('"', '""', $p->nome) . '"';
                $csv .= implode(',', [
                    $p->numero_cota,
                    $nomeCsv,
                    $p->whatsapp,
                    $p->cpf_parcial ?? '',
                    $p->quantidade_cotas,
                    number_format((float) $p->valor_total, 2, '.', ''),
                    $p->status_pagamento,
                    $p->txid,
                    $p->criado_em,
                    $p->pago_em ?? '',
                ]) . "\n";
            }
            return response($csv, 200, [
                'Content-Type' => 'text/csv; charset=utf-8',
                'Content-Disposition' => "attachment; filename=\"dossie-grupo-{$grupo->numero_grupo}.csv\"",
            ]);
        }

        return response()->json(['grupo' => $grupo, 'participantes' => $parts]);
    }
}
