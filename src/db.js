const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { generatePixBrCode, generateTxid } = require('./pix');

const DATA_DIR = path.join(__dirname, '..', 'data');
const LOCAL_DB_PATH = path.join(DATA_DIR, 'bolao_local.json');

let pool = null;
let dbMode = 'local-json';
let localMutex = Promise.resolve();

function withLocalLock(fn) {
  const next = localMutex.then(() => fn());
  localMutex = next.catch(() => {});
  return next;
}

function getConfig() {
  return {
    valorCota: Number(process.env.VALOR_COTA || 30),
    maxParticipantes: Number(process.env.MAX_PARTICIPANTES_GRUPO || 100),
    pixChave: process.env.PIX_CHAVE || '+5521984445936',
    pixChaveExibicao: process.env.PIX_CHAVE_EXIBICAO || '(21) 98444-5936',
    pixNome: process.env.PIX_NOME_RECEBEDOR || 'JOAO ROBERTO CARDOSO',
    pixBanco: process.env.PIX_BANCO || 'Banco C6',
    pixCpfOrganizador: process.env.PIX_CPF_ORGANIZADOR || '247.538.978-85',
    pixCidade: process.env.PIX_CIDADE || 'RIO DE JANEIRO',
    pixProvider: process.env.PIX_PROVIDER || 'sandbox',
    whatsappLink: process.env.WHATSAPP_LINK || 'https://chat.whatsapp.com/CWW35vzECWV1gePTN0LTNm'
  };
}

function formatGroupName(num) {
  return `Grupo ${String(num).padStart(2, '0')} — Amigos do Robertinho`;
}

function maskWhatsapp(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 6) return '***';
  return `(${digits.slice(0, 2)}) *****-${digits.slice(-4)}`;
}

function readLocalStore() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(LOCAL_DB_PATH)) {
    const cfg = getConfig();
    const initial = {
      nextGroupId: 2,
      nextParticipanteId: 1,
      nextPixId: 1,
      grupos: [
        {
          id: 1,
          numero_grupo: 1,
          nome: formatGroupName(1),
          concurso: 'Mega-Sena 2027',
          valor_cota: cfg.valorCota,
          max_participantes: cfg.maxParticipantes,
          participantes_ativos: 0,
          status: 'ABERTO',
          comprovante_url: null,
          dezenas_json: null,
          criado_em: new Date().toISOString(),
          fechado_em: null
        }
      ],
      participantes: [],
      pagamentos_pix: []
    };
    fs.writeFileSync(LOCAL_DB_PATH, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
  return JSON.parse(fs.readFileSync(LOCAL_DB_PATH, 'utf8'));
}

function writeLocalStore(store) {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(LOCAL_DB_PATH, JSON.stringify(store, null, 2), 'utf8');
}

async function initDb() {
  const host = process.env.DB_HOST || 'localhost';
  const port = Number(process.env.DB_PORT || 3306);
  const database = process.env.DB_NAME || 'u879188518_bolao27';
  const user = process.env.DB_USER || 'u879188518_bolao27';
  const password = process.env.DB_PASS || '';

  try {
    const testPool = mysql.createPool({
      host,
      port,
      user,
      password,
      database,
      waitForConnections: true,
      connectionLimit: 10,
      connectTimeout: 4000
    });

    const conn = await testPool.getConnection();
    try {
      await conn.query(`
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
      `);

      await conn.query(`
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
      `);

      await conn.query(`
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
      `);

      const cfg = getConfig();
      const [rows] = await conn.query('SELECT COUNT(*) AS total FROM grupos');
      if (rows[0].total === 0) {
        await conn.query(
          `INSERT INTO grupos (numero_grupo, nome, concurso, valor_cota, max_participantes, status)
           VALUES (1, ?, 'Mega-Sena 2027', ?, ?, 'ABERTO')`,
          [formatGroupName(1), cfg.valorCota, cfg.maxParticipantes]
        );
      }

      pool = testPool;
      dbMode = 'mysql';
      console.log(`[DB] Conectado ao MySQL (${database}@${host})`);
    } finally {
      conn.release();
    }
  } catch (err) {
    console.warn(`[DB] MySQL indisponível (${err.code || err.message}). Usando armazenamento local em data/bolao_local.json.`);
    readLocalStore();
    dbMode = 'local-json';
  }
  return dbMode;
}

function getDbMode() {
  return dbMode;
}

async function getDashboardData() {
  const cfg = getConfig();
  if (dbMode === 'mysql') {
    const [grupos] = await pool.query('SELECT * FROM grupos ORDER BY numero_grupo ASC');
    const [participantes] = await pool.query(
      `SELECT id, grupo_id, numero_cota, nome, whatsapp, quantidade_cotas, valor_total, status_pagamento, txid, criado_em, pago_em
       FROM participantes
       WHERE status_pagamento IN ('PENDENTE', 'PAGO')
       ORDER BY grupo_id ASC, numero_cota ASC`
    );

    const gruposFormatados = grupos.map((g) => {
      const parts = participantes
        .filter((p) => p.grupo_id === g.id)
        .map((p) => ({
          id: p.id,
          numero_cota: p.numero_cota,
          nome: p.nome,
          whatsapp_mascarado: maskWhatsapp(p.whatsapp),
          quantidade_cotas: p.quantidade_cotas,
          valor_total: Number(p.valor_total),
          status_pagamento: p.status_pagamento,
          txid: p.txid,
          pago_em: p.pago_em
        }));
      const pagos = parts.filter((p) => p.status_pagamento === 'PAGO').length;
      const pendentes = parts.filter((p) => p.status_pagamento === 'PENDENTE').length;
      let dezenas = [];
      try {
        dezenas = g.dezenas_json ? JSON.parse(g.dezenas_json) : [];
      } catch {
        dezenas = [];
      }
      return {
        ...g,
        valor_cota: Number(g.valor_cota),
        dezenas,
        pagos_count: pagos,
        pendentes_count: pendentes,
        participantes: parts
      };
    });

    const grupoAtual =
      gruposFormatados.find((g) => g.status === 'ABERTO' && g.participantes_ativos < g.max_participantes) ||
      gruposFormatados[gruposFormatados.length - 1];

    const totalArrecadado = participantes
      .filter((p) => p.status_pagamento === 'PAGO')
      .reduce((acc, p) => acc + Number(p.valor_total), 0);

    const totalParticipantesPagos = participantes.filter((p) => p.status_pagamento === 'PAGO').length;

    return {
      dbMode,
      config: {
        valorCota: cfg.valorCota,
        maxParticipantes: cfg.maxParticipantes,
        whatsappLink: cfg.whatsappLink,
        pixProvider: cfg.pixProvider,
        pixChaveExibicao: cfg.pixChaveExibicao,
        pixNome: cfg.pixNome,
        pixBanco: cfg.pixBanco,
        pixCpfOrganizador: cfg.pixCpfOrganizador
      },
      resumo: {
        totalGrupos: gruposFormatados.length,
        totalParticipantesPagos,
        totalArrecadado
      },
      grupoAtual,
      grupos: gruposFormatados
    };
  }

  return withLocalLock(() => {
    const store = readLocalStore();
    const gruposFormatados = store.grupos
      .slice()
      .sort((a, b) => a.numero_grupo - b.numero_grupo)
      .map((g) => {
        const parts = store.participantes
          .filter((p) => p.grupo_id === g.id && (p.status_pagamento === 'PENDENTE' || p.status_pagamento === 'PAGO'))
          .sort((a, b) => a.numero_cota - b.numero_cota)
          .map((p) => ({
            id: p.id,
            numero_cota: p.numero_cota,
            nome: p.nome,
            whatsapp_mascarado: maskWhatsapp(p.whatsapp),
            quantidade_cotas: p.quantidade_cotas,
            valor_total: Number(p.valor_total),
            status_pagamento: p.status_pagamento,
            pago_em: p.pago_em
          }));
        const pagos = parts.filter((p) => p.status_pagamento === 'PAGO').length;
        const pendentes = parts.filter((p) => p.status_pagamento === 'PENDENTE').length;
        let dezenas = [];
        try {
          dezenas = g.dezenas_json ? JSON.parse(g.dezenas_json) : [];
        } catch {
          dezenas = [];
        }
        return {
          ...g,
          valor_cota: Number(g.valor_cota),
          dezenas,
          pagos_count: pagos,
          pendentes_count: pendentes,
          participantes: parts
        };
      });

    const grupoAtual =
      gruposFormatados.find((g) => g.status === 'ABERTO' && g.participantes_ativos < g.max_participantes) ||
      gruposFormatados[gruposFormatados.length - 1];

    const totalArrecadado = store.participantes
      .filter((p) => p.status_pagamento === 'PAGO')
      .reduce((acc, p) => acc + Number(p.valor_total), 0);

    const totalParticipantesPagos = store.participantes.filter((p) => p.status_pagamento === 'PAGO').length;

    return {
      dbMode,
      config: {
        valorCota: cfg.valorCota,
        maxParticipantes: cfg.maxParticipantes,
        whatsappLink: cfg.whatsappLink,
        pixProvider: cfg.pixProvider,
        pixChaveExibicao: cfg.pixChaveExibicao,
        pixNome: cfg.pixNome,
        pixBanco: cfg.pixBanco,
        pixCpfOrganizador: cfg.pixCpfOrganizador
      },
      resumo: {
        totalGrupos: gruposFormatados.length,
        totalParticipantesPagos,
        totalArrecadado
      },
      grupoAtual,
      grupos: gruposFormatados
    };
  });
}

/**
 * Reserva uma participação no grupo aberto atual (máximo 100 usuários/cotas por grupo).
 * Se o grupo atingir 100 participantes, fecha o grupo e cria automaticamente o próximo grupo.
 */
async function reserveParticipation({ nome, whatsapp, cpfParcial, quantidadeCotas = 1, grupoId = null }) {
  const cfg = getConfig();
  const cotas = Math.max(1, Math.min(10, Number(quantidadeCotas) || 1));

  if (dbMode === 'mysql') {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      let grupo;
      if (grupoId) {
        const [chosenRows] = await conn.query('SELECT * FROM grupos WHERE id = ? FOR UPDATE', [Number(grupoId)]);
        grupo = chosenRows[0];
        if (!grupo) {
          await conn.rollback();
          const err = new Error('Grupo selecionado não encontrado.');
          err.statusCode = 404;
          throw err;
        }
        if (grupo.status !== 'ABERTO' || Number(grupo.participantes_ativos) >= Number(grupo.max_participantes)) {
          await conn.rollback();
          const err = new Error('Este grupo já está lotado ou fechado. Escolha outro grupo aberto.');
          err.statusCode = 400;
          throw err;
        }
      } else {
        // Busca grupo aberto com vaga (< max_participantes) bloqueando para escrita
        const [openRows] = await conn.query(
          `SELECT * FROM grupos
           WHERE status = 'ABERTO' AND participantes_ativos < max_participantes
           ORDER BY numero_grupo ASC
           LIMIT 1
           FOR UPDATE`
        );
        grupo = openRows[0];
      }

      if (!grupo) {
        // Fecha qualquer grupo ABERTO que já esteja cheio e cria o próximo grupo automaticamente
        await conn.query(
          `UPDATE grupos SET status = 'LOTADO', fechado_em = NOW()
           WHERE status = 'ABERTO' AND participantes_ativos >= max_participantes`
        );
        const [maxRows] = await conn.query('SELECT COALESCE(MAX(numero_grupo), 0) AS maxNum FROM grupos FOR UPDATE');
        const nextNum = Number(maxRows[0].maxNum) + 1;
        const [ins] = await conn.query(
          `INSERT INTO grupos (numero_grupo, nome, concurso, valor_cota, max_participantes, participantes_ativos, status)
           VALUES (?, ?, 'Mega-Sena 2027', ?, ?, 0, 'ABERTO')`,
          [nextNum, formatGroupName(nextNum), cfg.valorCota, cfg.maxParticipantes]
        );
        const [newRows] = await conn.query('SELECT * FROM grupos WHERE id = ?', [ins.insertId]);
        grupo = newRows[0];
      }

      const [maxCotaRows] = await conn.query(
        'SELECT COALESCE(MAX(numero_cota), 0) AS maxCota FROM participantes WHERE grupo_id = ? FOR UPDATE',
        [grupo.id]
      );
      const numeroCota = Number(maxCotaRows[0].maxCota) + 1;
      const novoTotalAtivos = Number(grupo.participantes_ativos) + 1;
      const valorTotal = Number(grupo.valor_cota) * cotas;
      const txid = generateTxid(grupo.numero_grupo, numeroCota);

      const brCode = generatePixBrCode({
        chavePix: cfg.pixChave,
        nomeRecebedor: cfg.pixNome,
        cidade: cfg.pixCidade,
        valor: valorTotal,
        txid,
        descricao: `Bolao G${grupo.numero_grupo} Cota ${numeroCota}`
      });

      const [partIns] = await conn.query(
        `INSERT INTO participantes
         (grupo_id, numero_cota, nome, whatsapp, cpf_parcial, quantidade_cotas, valor_total, status_pagamento, txid, termo_aceito)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDENTE', ?, 1)`,
        [grupo.id, numeroCota, nome, whatsapp, cpfParcial || null, cotas, valorTotal, txid]
      );

      await conn.query(
        `INSERT INTO pagamentos_pix (participante_id, grupo_id, txid, valor, br_code, status, provider)
         VALUES (?, ?, ?, ?, ?, 'AGUARDANDO', ?)`,
        [partIns.insertId, grupo.id, txid, valorTotal, brCode, cfg.pixProvider]
      );

      const novoTotal = novoTotalAtivos;
      let novoGrupoCriado = null;

      if (novoTotal >= Number(grupo.max_participantes)) {
        await conn.query(
          `UPDATE grupos SET participantes_ativos = ?, status = 'LOTADO', fechado_em = NOW() WHERE id = ?`,
          [novoTotal, grupo.id]
        );
        const nextNum = Number(grupo.numero_grupo) + 1;
        const [existingNext] = await conn.query('SELECT id FROM grupos WHERE numero_grupo = ?', [nextNum]);
        if (existingNext.length === 0) {
          await conn.query(
            `INSERT INTO grupos (numero_grupo, nome, concurso, valor_cota, max_participantes, participantes_ativos, status)
             VALUES (?, ?, 'Mega-Sena 2027', ?, ?, 0, 'ABERTO')`,
            [nextNum, formatGroupName(nextNum), cfg.valorCota, cfg.maxParticipantes]
          );
          novoGrupoCriado = nextNum;
        }
      } else {
        await conn.query('UPDATE grupos SET participantes_ativos = ? WHERE id = ?', [novoTotal, grupo.id]);
      }

      await conn.commit();

      return {
        participanteId: partIns.insertId,
        grupoId: grupo.id,
        numeroGrupo: grupo.numero_grupo,
        nomeGrupo: grupo.nome,
        numeroCota,
        quantidadeCotas: cotas,
        valorTotal,
        txid,
        brCode,
        statusPagamento: 'PENDENTE',
        novoGrupoCriado
      };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  return withLocalLock(() => {
    const store = readLocalStore();
    let grupo;
    if (grupoId) {
      grupo = store.grupos.find((g) => g.id === Number(grupoId));
      if (!grupo) {
        const err = new Error('Grupo selecionado não encontrado.');
        err.statusCode = 404;
        throw err;
      }
      if (grupo.status !== 'ABERTO' || grupo.participantes_ativos >= grupo.max_participantes) {
        const err = new Error('Este grupo já está lotado ou fechado. Escolha outro grupo aberto.');
        err.statusCode = 400;
        throw err;
      }
    } else {
      grupo = store.grupos
        .slice()
        .sort((a, b) => a.numero_grupo - b.numero_grupo)
        .find((g) => g.status === 'ABERTO' && g.participantes_ativos < g.max_participantes);
    }

    if (!grupo) {
      store.grupos.forEach((g) => {
        if (g.status === 'ABERTO' && g.participantes_ativos >= g.max_participantes) {
          g.status = 'LOTADO';
          g.fechado_em = new Date().toISOString();
        }
      });
      const maxNum = store.grupos.reduce((m, g) => Math.max(m, g.numero_grupo), 0);
      const nextNum = maxNum + 1;
      grupo = {
        id: store.nextGroupId++,
        numero_grupo: nextNum,
        nome: formatGroupName(nextNum),
        concurso: 'Mega-Sena 2027',
        valor_cota: cfg.valorCota,
        max_participantes: cfg.maxParticipantes,
        participantes_ativos: 0,
        status: 'ABERTO',
        comprovante_url: null,
        dezenas_json: null,
        criado_em: new Date().toISOString(),
        fechado_em: null
      };
      store.grupos.push(grupo);
    }

    const maxCota = store.participantes
      .filter((p) => p.grupo_id === grupo.id)
      .reduce((m, p) => Math.max(m, Number(p.numero_cota || 0)), 0);
    const numeroCota = maxCota + 1;
    const novoTotalAtivos = Number(grupo.participantes_ativos) + 1;
    const valorTotal = Number(grupo.valor_cota) * cotas;
    const txid = generateTxid(grupo.numero_grupo, numeroCota);

    const brCode = generatePixBrCode({
      chavePix: cfg.pixChave,
      nomeRecebedor: cfg.pixNome,
      cidade: cfg.pixCidade,
      valor: valorTotal,
      txid,
      descricao: `Bolao G${grupo.numero_grupo} Cota ${numeroCota}`
    });

    const partId = store.nextParticipanteId++;
    const now = new Date().toISOString();
    store.participantes.push({
      id: partId,
      grupo_id: grupo.id,
      numero_cota: numeroCota,
      nome,
      whatsapp,
      cpf_parcial: cpfParcial || null,
      quantidade_cotas: cotas,
      valor_total: valorTotal,
      status_pagamento: 'PENDENTE',
      txid,
      termo_aceito: 1,
      criado_em: now,
      pago_em: null
    });

    store.pagamentos_pix.push({
      id: store.nextPixId++,
      participante_id: partId,
      grupo_id: grupo.id,
      txid,
      end_to_end_id: null,
      valor: valorTotal,
      br_code: brCode,
      status: 'AGUARDANDO',
      provider: cfg.pixProvider,
      webhook_payload: null,
      criado_em: now,
      confirmado_em: null
    });

    grupo.participantes_ativos = novoTotalAtivos;
    let novoGrupoCriado = null;

    if (grupo.participantes_ativos >= grupo.max_participantes) {
      grupo.status = 'LOTADO';
      grupo.fechado_em = now;
      const nextNum = grupo.numero_grupo + 1;
      if (!store.grupos.some((g) => g.numero_grupo === nextNum)) {
        store.grupos.push({
          id: store.nextGroupId++,
          numero_grupo: nextNum,
          nome: formatGroupName(nextNum),
          concurso: 'Mega-Sena 2027',
          valor_cota: cfg.valorCota,
          max_participantes: cfg.maxParticipantes,
          participantes_ativos: 0,
          status: 'ABERTO',
          comprovante_url: null,
          dezenas_json: null,
          criado_em: now,
          fechado_em: null
        });
        novoGrupoCriado = nextNum;
      }
    }

    writeLocalStore(store);

    return {
      participanteId: partId,
      grupoId: grupo.id,
      numeroGrupo: grupo.numero_grupo,
      nomeGrupo: grupo.nome,
      numeroCota,
      quantidadeCotas: cotas,
      valorTotal,
      txid,
      brCode,
      statusPagamento: 'PENDENTE',
      novoGrupoCriado
    };
  });
}

async function confirmPixPayment(txid, endToEndId = null, payload = null) {
  const e2e = endToEndId || `E${Date.now()}${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

  if (dbMode === 'mysql') {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query(
        `SELECT p.*, g.numero_grupo, g.nome AS nome_grupo
         FROM participantes p
         JOIN grupos g ON g.id = p.grupo_id
         WHERE p.txid = ?
         FOR UPDATE`,
        [txid]
      );
      if (rows.length === 0) {
        await conn.rollback();
        return null;
      }
      const part = rows[0];
      if (part.status_pagamento !== 'PAGO') {
        await conn.query(
          `UPDATE participantes SET status_pagamento = 'PAGO', pago_em = NOW() WHERE id = ?`,
          [part.id]
        );
        await conn.query(
          `UPDATE pagamentos_pix SET status = 'CONFIRMADO', end_to_end_id = ?, webhook_payload = ?, confirmado_em = NOW()
           WHERE txid = ?`,
          [e2e, payload ? JSON.stringify(payload) : null, txid]
        );
      }
      await conn.commit();
      return {
        txid,
        endToEndId: e2e,
        status: 'PAGO',
        grupoId: part.grupo_id,
        numeroGrupo: part.numero_grupo,
        nomeGrupo: part.nome_grupo,
        numeroCota: part.numero_cota,
        nome: part.nome,
        valorTotal: Number(part.valor_total)
      };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  return withLocalLock(() => {
    const store = readLocalStore();
    const part = store.participantes.find((p) => p.txid === txid);
    if (!part) return null;
    const pix = store.pagamentos_pix.find((px) => px.txid === txid);
    const grupo = store.grupos.find((g) => g.id === part.grupo_id);
    const now = new Date().toISOString();

    if (part.status_pagamento !== 'PAGO') {
      part.status_pagamento = 'PAGO';
      part.pago_em = now;
      if (pix) {
        pix.status = 'CONFIRMADO';
        pix.end_to_end_id = e2e;
        pix.webhook_payload = payload || null;
        pix.confirmado_em = now;
      }
      writeLocalStore(store);
    }

    return {
      txid,
      endToEndId: pix ? pix.end_to_end_id : e2e,
      status: 'PAGO',
      grupoId: part.grupo_id,
      numeroGrupo: grupo ? grupo.numero_grupo : 1,
      nomeGrupo: grupo ? grupo.nome : 'Grupo 01',
      numeroCota: part.numero_cota,
      nome: part.nome,
      valorTotal: Number(part.valor_total)
    };
  });
}

async function getPixStatus(txid) {
  if (dbMode === 'mysql') {
    const [rows] = await pool.query(
      `SELECT p.txid, p.status_pagamento, p.numero_cota, p.nome, p.valor_total, p.pago_em,
              g.numero_grupo, g.nome AS nome_grupo, px.br_code, px.end_to_end_id
       FROM participantes p
       JOIN grupos g ON g.id = p.grupo_id
       LEFT JOIN pagamentos_pix px ON px.txid = p.txid
       WHERE p.txid = ?`,
      [txid]
    );
    if (rows.length === 0) return null;
    const r = rows[0];
    return {
      txid: r.txid,
      status: r.status_pagamento,
      numeroCota: r.numero_cota,
      numeroGrupo: r.numero_grupo,
      nomeGrupo: r.nome_grupo,
      nome: r.nome,
      valorTotal: Number(r.valor_total),
      pagoEm: r.pago_em,
      endToEndId: r.end_to_end_id
    };
  }

  return withLocalLock(() => {
    const store = readLocalStore();
    const part = store.participantes.find((p) => p.txid === txid);
    if (!part) return null;
    const pix = store.pagamentos_pix.find((px) => px.txid === txid);
    const grupo = store.grupos.find((g) => g.id === part.grupo_id);
    return {
      txid: part.txid,
      status: part.status_pagamento,
      numeroCota: part.numero_cota,
      numeroGrupo: grupo ? grupo.numero_grupo : 1,
      nomeGrupo: grupo ? grupo.nome : 'Grupo 01',
      nome: part.nome,
      valorTotal: Number(part.valor_total),
      pagoEm: part.pago_em,
      endToEndId: pix ? pix.end_to_end_id : null
    };
  });
}

async function updateGroupAdmin(grupoId, { nome, concurso, valorCota, maxParticipantes, dezenas, comprovanteUrl, status }) {
  const idNum = Number(grupoId);
  if (dbMode === 'mysql') {
    const fields = [];
    const params = [];
    if (nome !== undefined && String(nome).trim() !== '') {
      fields.push('nome = ?');
      params.push(String(nome).trim().slice(0, 120));
    }
    if (concurso !== undefined && String(concurso).trim() !== '') {
      fields.push('concurso = ?');
      params.push(String(concurso).trim().slice(0, 80));
    }
    if (valorCota !== undefined && Number(valorCota) > 0) {
      fields.push('valor_cota = ?');
      params.push(Number(valorCota));
    }
    if (maxParticipantes !== undefined && Number(maxParticipantes) > 0) {
      fields.push('max_participantes = ?');
      params.push(Math.min(100, Number(maxParticipantes)));
    }
    if (dezenas !== undefined) {
      fields.push('dezenas_json = ?');
      params.push(JSON.stringify(dezenas));
    }
    if (comprovanteUrl !== undefined) {
      fields.push('comprovante_url = ?');
      params.push(comprovanteUrl);
    }
    if (status !== undefined) {
      fields.push('status = ?');
      params.push(status);
    }
    if (fields.length === 0) return false;
    params.push(idNum);
    const [res] = await pool.query(`UPDATE grupos SET ${fields.join(', ')} WHERE id = ?`, params);
    return res.affectedRows > 0;
  }

  return withLocalLock(() => {
    const store = readLocalStore();
    const g = store.grupos.find((item) => item.id === idNum);
    if (!g) return false;
    if (nome !== undefined && String(nome).trim() !== '') g.nome = String(nome).trim().slice(0, 120);
    if (concurso !== undefined && String(concurso).trim() !== '') g.concurso = String(concurso).trim().slice(0, 80);
    if (valorCota !== undefined && Number(valorCota) > 0) g.valor_cota = Number(valorCota);
    if (maxParticipantes !== undefined && Number(maxParticipantes) > 0) {
      g.max_participantes = Math.min(100, Number(maxParticipantes));
    }
    if (dezenas !== undefined) g.dezenas_json = JSON.stringify(dezenas);
    if (comprovanteUrl !== undefined) g.comprovante_url = comprovanteUrl;
    if (status !== undefined) g.status = status;
    writeLocalStore(store);
    return true;
  });
}

async function getDossier(grupoId) {
  const idNum = Number(grupoId);
  if (dbMode === 'mysql') {
    const [gRows] = await pool.query('SELECT * FROM grupos WHERE id = ?', [idNum]);
    if (gRows.length === 0) return null;
    const [pRows] = await pool.query(
      `SELECT id, numero_cota, nome, whatsapp, cpf_parcial, quantidade_cotas, valor_total, status_pagamento, txid, criado_em, pago_em
       FROM participantes WHERE grupo_id = ? ORDER BY numero_cota ASC`,
      [idNum]
    );
    return { grupo: gRows[0], participantes: pRows };
  }

  return withLocalLock(() => {
    const store = readLocalStore();
    const grupo = store.grupos.find((g) => g.id === idNum);
    if (!grupo) return null;
    const participantes = store.participantes
      .filter((p) => p.grupo_id === idNum)
      .sort((a, b) => a.numero_cota - b.numero_cota);
    return { grupo, participantes };
  });
}

async function deletePendingParticipant(participanteId) {
  const idNum = Number(participanteId);
  if (dbMode === 'mysql') {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query(
        `SELECT p.*, g.max_participantes, g.status AS grupo_status
         FROM participantes p
         JOIN grupos g ON g.id = p.grupo_id
         WHERE p.id = ?
         FOR UPDATE`,
        [idNum]
      );
      if (rows.length === 0) {
        await conn.rollback();
        return { error: 'Participante não encontrado.', statusCode: 404 };
      }
      const part = rows[0];
      if (part.status_pagamento !== 'PENDENTE') {
        await conn.rollback();
        return { error: 'Somente cotas pendentes podem ser apagadas.', statusCode: 400 };
      }

      await conn.query('DELETE FROM pagamentos_pix WHERE participante_id = ?', [idNum]);
      await conn.query('DELETE FROM participantes WHERE id = ?', [idNum]);

      const [countRows] = await conn.query(
        `SELECT COUNT(*) AS total FROM participantes WHERE grupo_id = ? AND status_pagamento IN ('PENDENTE', 'PAGO')`,
        [part.grupo_id]
      );
      const ativos = Number(countRows[0].total);
      const novoStatusGrupo =
        part.grupo_status === 'LOTADO' && ativos < Number(part.max_participantes) ? 'ABERTO' : part.grupo_status;

      await conn.query(
        'UPDATE grupos SET participantes_ativos = ?, status = ?, fechado_em = IF(? = "ABERTO", NULL, fechado_em) WHERE id = ?',
        [ativos, novoStatusGrupo, novoStatusGrupo, part.grupo_id]
      );

      await conn.commit();
      return { ok: true, id: idNum, nome: part.nome, numeroCota: part.numero_cota, grupoId: part.grupo_id };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  return withLocalLock(() => {
    const store = readLocalStore();
    const idx = store.participantes.findIndex((p) => p.id === idNum);
    if (idx === -1) return { error: 'Participante não encontrado.', statusCode: 404 };
    const part = store.participantes[idx];
    if (part.status_pagamento !== 'PENDENTE') {
      return { error: 'Somente cotas pendentes podem ser apagadas.', statusCode: 400 };
    }

    store.participantes.splice(idx, 1);
    store.pagamentos_pix = store.pagamentos_pix.filter((px) => px.participante_id !== idNum);

    const grupo = store.grupos.find((g) => g.id === part.grupo_id);
    if (grupo) {
      grupo.participantes_ativos = store.participantes.filter(
        (p) => p.grupo_id === grupo.id && (p.status_pagamento === 'PENDENTE' || p.status_pagamento === 'PAGO')
      ).length;
      if (grupo.status === 'LOTADO' && grupo.participantes_ativos < grupo.max_participantes) {
        grupo.status = 'ABERTO';
        grupo.fechado_em = null;
      }
    }

    writeLocalStore(store);
    return { ok: true, id: idNum, nome: part.nome, numeroCota: part.numero_cota, grupoId: part.grupo_id };
  });
}

async function createGroupAdmin({ nome, valorCota, maxParticipantes }) {
  const cfg = getConfig();
  const valor = Number(valorCota) > 0 ? Number(valorCota) : cfg.valorCota;
  const maxPart = Number(maxParticipantes) > 0 ? Math.min(100, Number(maxParticipantes)) : cfg.maxParticipantes;

  if (dbMode === 'mysql') {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [maxRows] = await conn.query('SELECT COALESCE(MAX(numero_grupo), 0) AS maxNum FROM grupos FOR UPDATE');
      const nextNum = Number(maxRows[0].maxNum) + 1;
      const nomeFinal = nome && String(nome).trim() ? String(nome).trim().slice(0, 120) : formatGroupName(nextNum);
      const [ins] = await conn.query(
        `INSERT INTO grupos (numero_grupo, nome, concurso, valor_cota, max_participantes, participantes_ativos, status)
         VALUES (?, ?, 'Mega-Sena 2027', ?, ?, 0, 'ABERTO')`,
        [nextNum, nomeFinal, valor, maxPart]
      );
      await conn.commit();
      return { id: ins.insertId, numero_grupo: nextNum, nome: nomeFinal, valor_cota: valor, max_participantes: maxPart, status: 'ABERTO' };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  return withLocalLock(() => {
    const store = readLocalStore();
    const nextNum = store.grupos.reduce((m, g) => Math.max(m, g.numero_grupo), 0) + 1;
    const nomeFinal = nome && String(nome).trim() ? String(nome).trim().slice(0, 120) : formatGroupName(nextNum);
    const novo = {
      id: store.nextGroupId++,
      numero_grupo: nextNum,
      nome: nomeFinal,
      concurso: 'Mega-Sena 2027',
      valor_cota: valor,
      max_participantes: maxPart,
      participantes_ativos: 0,
      status: 'ABERTO',
      comprovante_url: null,
      dezenas_json: null,
      criado_em: new Date().toISOString(),
      fechado_em: null
    };
    store.grupos.push(novo);
    writeLocalStore(store);
    return novo;
  });
}

module.exports = {
  initDb,
  getDbMode,
  getConfig,
  getDashboardData,
  reserveParticipation,
  confirmPixPayment,
  getPixStatus,
  updateGroupAdmin,
  createGroupAdmin,
  getDossier,
  deletePendingParticipant
};
