<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('grupos', function (Blueprint $table) {
            $table->id();
            $table->integer('numero_grupo')->unique();
            $table->string('nome', 120);
            $table->string('concurso', 80)->default('Mega-Sena 2027');
            $table->decimal('valor_cota', 10, 2)->default(50.00);
            $table->integer('max_participantes')->default(100);
            $table->integer('participantes_ativos')->default(0);
            $table->enum('status', ['ABERTO', 'LOTADO', 'APOSTADO', 'FINALIZADO'])->default('ABERTO');
            $table->string('comprovante_url', 255)->nullable();
            $table->text('dezenas_json')->nullable();
            $table->timestamp('criado_em')->useCurrent();
            $table->timestamp('fechado_em')->nullable();
        });

        Schema::create('participantes', function (Blueprint $table) {
            $table->id();
            $table->foreignId('grupo_id')->constrained('grupos')->cascadeOnDelete();
            $table->integer('numero_cota');
            $table->string('nome', 120);
            $table->string('whatsapp', 30);
            $table->string('cpf_parcial', 20)->nullable();
            $table->integer('quantidade_cotas')->default(1);
            $table->decimal('valor_total', 10, 2);
            $table->enum('status_pagamento', ['PENDENTE', 'PAGO', 'EXPIRADO', 'CANCELADO'])->default('PENDENTE');
            $table->string('txid', 64)->unique();
            $table->boolean('termo_aceito')->default(true);
            $table->timestamp('criado_em')->useCurrent();
            $table->timestamp('pago_em')->nullable();
            $table->unique(['grupo_id', 'numero_cota']);
        });

        Schema::create('pagamentos_pix', function (Blueprint $table) {
            $table->id();
            $table->foreignId('participante_id')->constrained('participantes')->cascadeOnDelete();
            $table->unsignedBigInteger('grupo_id');
            $table->string('txid', 64)->unique();
            $table->string('end_to_end_id', 80)->nullable();
            $table->decimal('valor', 10, 2);
            $table->text('br_code');
            $table->enum('status', ['AGUARDANDO', 'CONFIRMADO', 'EXPIRADO'])->default('AGUARDANDO');
            $table->string('provider', 40)->default('sandbox');
            $table->text('webhook_payload')->nullable();
            $table->timestamp('criado_em')->useCurrent();
            $table->timestamp('confirmado_em')->nullable();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('pagamentos_pix');
        Schema::dropIfExists('participantes');
        Schema::dropIfExists('grupos');
    }
};
