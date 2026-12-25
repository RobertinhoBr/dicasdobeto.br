#!/usr/bin/env bash
set -euo pipefail

echo "=== Build Automatizado: Bolão Mega Sena dos amigos do Robertinho 2027 ==="

if ! command -v node >/dev/null 2>&1; then
  echo "Erro: Node.js não encontrado."
  exit 1
fi

if [ ! -f ".env" ] && [ -f ".env.example" ]; then
  cp .env.example .env
  echo "[OK] .env criado a partir de .env.example"
fi

echo "[1/4] Instalando dependências..."
npm ci || npm install

echo "[2/4] Importando schema MySQL (se mysql CLI estiver disponível e DB acessível)..."
if command -v mysql >/dev/null 2>&1 && [ -f ".env" ]; then
  set -a
  source .env
  set +a
  if mysql -h "${DB_HOST:-localhost}" -P "${DB_PORT:-3306}" -u "${DB_USER}" -p"${DB_PASS}" "${DB_NAME}" < database/schema.sql 2>/dev/null; then
    echo "[OK] Schema MySQL aplicado em ${DB_NAME}."
  else
    echo "[AVISO] Não foi possível conectar ao MySQL agora; o app aplicará o schema ao iniciar."
  fi
fi

echo "[3/4] Executando testes e gerando dist/..."
npm run build

echo "[4/4] Concluído! Inicie em produção com: NODE_ENV=production npm start"
