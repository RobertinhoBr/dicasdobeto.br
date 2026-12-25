const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const DATA_FILE = path.join(__dirname, '..', 'data', 'bolao_local.json');

function request(port, method, urlPath, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: {
          'Content-Type': 'application/json',
          ...headers
        }
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          let parsed = data;
          try {
            parsed = JSON.parse(data);
          } catch {}
          resolve({ status: res.statusCode, data: parsed, headers: res.headers });
        });
      }
    );
    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

async function runTests() {
  if (fs.existsSync(DATA_FILE)) fs.unlinkSync(DATA_FILE);

  const { app } = require('../server');
  const { initDb } = require('../src/db');
  await initDb();

  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const port = server.address().port;

  try {
    // 1. Health check
    const health = await request(port, 'GET', '/api/health');
    assert.strictEqual(health.status, 200);
    assert.strictEqual(health.data.ok, true);
    console.log('✓ /api/health OK');

    // 2. Validação de entrada
    const bad = await request(port, 'POST', '/api/participar', { nome: 'A', whatsapp: '123', termoAceito: false });
    assert.strictEqual(bad.status, 400);
    console.log('✓ Validação de formulário OK');

    // 3. Testar 100 usuários no Grupo 1 e criação automática do Grupo 2
    let firstTxid = null;
    for (let i = 1; i <= 100; i++) {
      const res = await request(port, 'POST', '/api/participar', {
        nome: `Amigo ${i}`,
        whatsapp: `1199999${String(i).padStart(4, '0')}`,
        cpfParcial: `***.111.222-${String(i % 90 + 10)}`,
        quantidadeCotas: 1,
        termoAceito: true
      });
      assert.strictEqual(res.status, 201, `Falha na reserva ${i}`);
      assert.strictEqual(res.data.numeroGrupo, 1);
      assert.strictEqual(res.data.numeroCota, i);
      assert.ok(res.data.brCode.startsWith('000201'));
      assert.ok(res.data.qrCodeDataUrl.startsWith('data:image/png;base64,'));
      if (i === 1) firstTxid = res.data.txid;
      if (i === 100) {
        assert.strictEqual(res.data.novoGrupoCriado, 2, 'Grupo 2 deveria ser criado ao atingir 100 usuários');
      }
    }
    console.log('✓ 100 participantes no Grupo 1 + criação automática do Grupo 2 OK');

    // 4. 101º usuário deve cair automaticamente no Grupo 2, cota #1
    const user101 = await request(port, 'POST', '/api/participar', {
      nome: 'Amigo 101',
      whatsapp: '11988887777',
      quantidadeCotas: 2,
      termoAceito: true
    });
    assert.strictEqual(user101.status, 201);
    assert.strictEqual(user101.data.numeroGrupo, 2);
    assert.strictEqual(user101.data.numeroCota, 1);
    assert.strictEqual(user101.data.valorTotal, 60);
    console.log('✓ 101º usuário alocado automaticamente no Grupo 2 (cota #1) OK');

    // 5. Webhook Pix automático
    const webhook = await request(port, 'POST', '/api/pix/webhook', {
      txid: firstTxid,
      endToEndId: 'E1234567890TEST'
    });
    assert.strictEqual(webhook.status, 200);
    assert.strictEqual(webhook.data.ok, true);

    const pixStatus = await request(port, 'GET', `/api/pix/status/${firstTxid}`);
    assert.strictEqual(pixStatus.status, 200);
    assert.strictEqual(pixStatus.data.status, 'PAGO');
    assert.strictEqual(pixStatus.data.endToEndId, 'E1234567890TEST');
    console.log('✓ Webhook Pix automático e consulta de status OK');

    // 6. Admin: atualizar nome/dezenas e exportar dossiê CSV
    const admUpdate = await request(
      port,
      'POST',
      '/api/admin/grupo/1',
      { nome: 'Grupo 01 — Turma VIP', concurso: 'Mega-Sena 01/01/2027', valorCota: 30, maxParticipantes: 100, status: 'APOSTADO', dezenas: [['04', '12', '23', '37', '49', '58']] },
      { 'x-admin-pin': process.env.ADMIN_PIN || '667301' }
    );
    assert.strictEqual(admUpdate.status, 200);

    const newGroup = await request(
      port,
      'POST',
      '/api/admin/grupos',
      { nome: 'Grupo Extra 2027', valorCota: 30, maxParticipantes: 100 },
      { 'x-admin-pin': process.env.ADMIN_PIN || '667301' }
    );
    assert.strictEqual(newGroup.status, 201);
    assert.strictEqual(newGroup.data.grupo.nome, 'Grupo Extra 2027');
    console.log('✓ Criação e renomeação de grupos via Admin OK');

    // 6b. Participante escolhendo grupo específico ao pagar
    const chosenGroupRes = await request(port, 'POST', '/api/participar', {
      grupoId: newGroup.data.grupo.id,
      nome: 'Amigo Escolheu Grupo',
      whatsapp: '21988887777',
      quantidadeCotas: 1,
      termoAceito: true
    });
    assert.strictEqual(chosenGroupRes.status, 201);
    assert.strictEqual(chosenGroupRes.data.grupoId, newGroup.data.grupo.id);
    assert.strictEqual(chosenGroupRes.data.nomeGrupo, 'Grupo Extra 2027');
    console.log('✓ Escolha de grupo pelo usuário ao pagar OK');

    const csv = await request(port, 'GET', '/api/admin/dossie/1?format=csv', null, {
      'x-admin-pin': process.env.ADMIN_PIN || '667301'
    });
    assert.strictEqual(csv.status, 200);
    assert.ok(csv.data.includes('Amigo 1'));
    console.log('✓ Painel Admin e Dossiê CSV OK');

    // 7. Admin: apagar cota pendente e bloquear exclusão de cota paga
    const delPaid = await request(port, 'DELETE', '/api/admin/participante/1', null, {
      'x-admin-pin': process.env.ADMIN_PIN || '667301'
    });
    assert.strictEqual(delPaid.status, 400);

    const delPending = await request(port, 'DELETE', '/api/admin/participante/2', null, {
      'x-admin-pin': process.env.ADMIN_PIN || '667301'
    });
    assert.strictEqual(delPending.status, 200);
    assert.strictEqual(delPending.data.ok, true);
    console.log('✓ Exclusão de cota pendente (e bloqueio de cota paga) OK');

    console.log('\nTodos os testes passaram com sucesso!');
  } finally {
    server.close();
    if (fs.existsSync(DATA_FILE)) fs.unlinkSync(DATA_FILE);
  }
}

runTests().catch((err) => {
  console.error('Erro nos testes:', err);
  process.exit(1);
});
