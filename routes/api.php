<?php

use App\Http\Controllers\BolaoController;
use Illuminate\Support\Facades\Route;

Route::get('/health', [BolaoController::class, 'health']);
Route::get('/dashboard', [BolaoController::class, 'dashboard']);
Route::post('/participar', [BolaoController::class, 'participar']);
Route::get('/pix/status/{txid}', [BolaoController::class, 'pixStatus']);
Route::post('/pix/webhook', [BolaoController::class, 'pixWebhook']);
Route::post('/pix/simular/{txid}', [BolaoController::class, 'simularPix']);
Route::post('/admin/grupos', [BolaoController::class, 'adminCreateGrupo']);
Route::post('/admin/grupo/{id}', [BolaoController::class, 'adminUpdateGrupo']);
Route::delete('/admin/participante/{id}', [BolaoController::class, 'adminDeleteParticipante']);
Route::get('/admin/dossie/{id}', [BolaoController::class, 'adminDossie']);
