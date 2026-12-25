const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

function log(msg) {
  console.log(`[BUILD] ${msg}`);
}

function copyRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      if (entry === 'uploads') {
        const upDir = path.join(dest, 'uploads');
        fs.mkdirSync(upDir, { recursive: true });
        continue;
      }
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

function main() {
  log('Iniciando construção automatizada — Bolão Mega Sena dos amigos do Robertinho 2027');

  // 1. Verificar .env
  const envPath = path.join(ROOT, '.env');
  const envExamplePath = path.join(ROOT, '.env.example');
  if (!fs.existsSync(envPath) && fs.existsSync(envExamplePath)) {
    fs.copyFileSync(envExamplePath, envPath);
    log('Arquivo .env criado a partir de .env.example.');
  }

  // 2. Validar arquivos essenciais
  const required = [
    'server.js',
    'package.json',
    'database/schema.sql',
    'src/db.js',
    'src/pix.js',
    'index.html',
    'css/app.css',
    'js/app.js'
  ];
  for (const rel of required) {
    if (!fs.existsSync(path.join(ROOT, rel))) {
      throw new Error(`Arquivo obrigatório ausente: ${rel}`);
    }
  }
  log('Todos os arquivos essenciais verificados.');

  // 3. Rodar testes automatizados
  log('Executando suíte de testes automatizados...');
  execSync('node tests/api.test.js', { cwd: ROOT, stdio: 'inherit' });

  // 4. Montar diretório dist/ limpo para deploy
  if (fs.existsSync(DIST)) {
    fs.rmSync(DIST, { recursive: true, force: true });
  }
  fs.mkdirSync(DIST, { recursive: true });

  const itemsToCopy = [
    '.htaccess',
    'index.php',
    'index.html',
    'manifest.webmanifest',
    'sw.js',
    'composer.json',
    'server.js',
    'package.json',
    'package-lock.json',
    '.env.example',
    'README.md',
    'api',
    'app',
    'routes',
    'database',
    'src',
    'css',
    'js',
    'img',
    'uploads'
  ];
  for (const item of itemsToCopy) {
    copyRecursive(path.join(ROOT, item), path.join(DIST, item));
  }

  const buildInfo = {
    app: 'Bolão Mega Sena dos amigos do Robertinho 2027',
    builtAt: new Date().toISOString(),
    nodeVersion: process.version
  };
  fs.writeFileSync(path.join(DIST, 'build-info.json'), JSON.stringify(buildInfo, null, 2), 'utf8');

  log(`Build concluído com sucesso em: ${DIST}`);
  log('Para subir em produção: copie a pasta dist/ + seu .env, rode "npm install --omit=dev" e "npm start".');
}

try {
  main();
} catch (err) {
  console.error('[BUILD] Falha na construção:', err.message);
  process.exit(1);
}
