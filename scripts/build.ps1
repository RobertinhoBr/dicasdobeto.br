<#
.SYNOPSIS
  Script de construção automatizada (Windows PowerShell)
  Bolão Mega Sena dos amigos do Robertinho 2027
#>
$ErrorActionPreference = "Stop"

Write-Host "=== Build Automatizado: Bolão Mega Sena 2027 ===" -ForegroundColor Cyan

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js não encontrado. Instale o Node.js 20+ antes de continuar."
}

if (-not (Test-Path ".env") -and (Test-Path ".env.example")) {
  Copy-Item ".env.example" ".env"
  Write-Host "[OK] .env criado a partir de .env.example" -ForegroundColor Yellow
}

Write-Host "[1/3] Instalando dependências..." -ForegroundColor Green
& npm.cmd install

Write-Host "[2/3] Executando testes e empacotando dist/..." -ForegroundColor Green
& npm.cmd run build

Write-Host "[3/3] Build finalizado! Para iniciar o app, execute: npm.cmd start" -ForegroundColor Cyan
