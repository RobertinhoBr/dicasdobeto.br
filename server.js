require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const multer = require('multer');

const {
  initDb,
  getDbMode,
  getDashboardData,
  reserveParticipation,
  confirmPixPayment,
  getPixStatus,
  updateGroupAdmin,
  createGroupAdmin,
  getDossier,
  deletePendingParticipant
} = require('./src/db');
const { generatePixQrDataUrl } = require('./src/pix');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const ADMIN_PIN = process.env.ADMIN_PIN || '667301';

const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadsDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '.jpg').toLowerCase() || '.jpg';
    cb(null, `comprovante-g${req.params.id}-${Date.now()}${ext}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['.jpg', '.jpeg', '.png', '.webp', '.pdf'];
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (allowed.includes(ext)) cb(null, true);
    else cb(new Error('Formato inválido. Envie JPG, PNG, WEBP ou PDF.'));
  }
});

app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use('/css', express.static(path.join(__dirname, 'css')));
app.use('/js', express.static(path.join(__dirname, 'js')));
app.use('/img', express.static(path.join(__dirname, 'img')));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
app.get('/manifest.webmanifest', (req, res) => res.sendFile(path.join(__dirname, 'manifest.webmanifest')));
app.get('/sw.js', (req, res) => res.sendFile(path.join(__dirname, 'sw.js')));

function requireAdmin(req, res, next) {
  const pin = req.headers['x-admin-pin'] || req.query.pin;
  if (!pin || String(pin) !== String(ADMIN_PIN)) {
    return res.status(401).json({ error: 'PIN de administrador inválido.' });
  }
  next();
}

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    appName: process.env.APP_NAME || 'Bolão Mega Sena dos amigos do Robertinho 2027',
    dbMode: getDbMode(),
    pixProvider: process.env.PIX_PROVIDER || 'sandbox'
  });
});

app.get('/api/dashboard', async (req, res) => {
  try {
    const data = await getDashboardData();
    res.json(data);
  } catch (err) {
    console.error('Erro em /api/dashboard:', err);
    res.status(500).json({ error: 'Erro ao carregar dados do bolão.' });
  }
});

app.post('/api/participar', async (req, res) => {
  try {
    const { nome, whatsapp, cpfParcial, quantidadeCotas, termoAceito, grupoId } = req.body || {};

    if (!nome || String(nome).trim().length < 2) {
      return res.status(400).json({ error: 'Informe seu nome completo ou apelido.' });
    }
    const phoneDigits = String(whatsapp || '').replace(/\D/g, '');
    if (phoneDigits.length < 10) {
      return res.status(400).json({ error: 'Informe um WhatsApp válido com DDD.' });
    }
    if (!termoAceito) {
      return res.status(400).json({ error: 'É necessário aceitar as regras e ciência tributária do bolão.' });
    }

    const reserva = await reserveParticipation({
      nome: String(nome).trim().slice(0, 120),
      whatsapp: phoneDigits.slice(0, 20),
      cpfParcial: cpfParcial ? String(cpfParcial).trim().slice(0, 20) : null,
      quantidadeCotas: Number(quantidadeCotas || 1),
      grupoId: grupoId ? Number(grupoId) : null
    });

    const qrCodeDataUrl = await generatePixQrDataUrl(reserva.brCode);

    res.status(201).json({
      ...reserva,
      qrCodeDataUrl
    });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('Erro em /api/participar:', err);
    res.status(500).json({ error: 'Não foi possível reservar sua cota. Tente novamente.' });
  }
});

app.get('/api/pix/status/:txid', async (req, res) => {
  try {
    const status = await getPixStatus(req.params.txid);
    if (!status) {
      return res.status(404).json({ error: 'Transação Pix não encontrada.' });
    }
    res.json(status);
  } catch (err) {
    console.error('Erro em /api/pix/status:', err);
    res.status(500).json({ error: 'Erro ao consultar status do Pix.' });
  }
});

/**
 * Webhook automático de confirmação Pix (compatível com Efí, Mercado Pago, OpenPix, Asaas ou payload padrão).
 */
app.post('/api/pix/webhook', async (req, res) => {
  try {
    const expectedSecret = process.env.PIX_WEBHOOK_SECRET;
    const provider = process.env.PIX_PROVIDER || 'sandbox';
    const providedSecret = req.headers['x-webhook-secret'] || req.query.secret;

    if (provider !== 'sandbox' && expectedSecret && providedSecret !== expectedSecret) {
      return res.status(403).json({ error: 'Assinatura de webhook inválida.' });
    }

    const body = req.body || {};
    const eventos = Array.isArray(body.pix) ? body.pix : [body];
    const confirmados = [];

    for (const ev of eventos) {
      const txid = ev.txid || ev.correlationID || (ev.data && ev.data.txid);
      if (!txid) continue;
      const e2e = ev.endToEndId || ev.e2eId || null;
      const result = await confirmPixPayment(txid, e2e, ev);
      if (result) confirmados.push(result);
    }

    if (confirmados.length === 0) {
      return res.status(404).json({ error: 'Nenhum txid válido encontrado no webhook.' });
    }

    res.json({ ok: true, confirmados });
  } catch (err) {
    console.error('Erro em /api/pix/webhook:', err);
    res.status(500).json({ error: 'Erro ao processar webhook Pix.' });
  }
});

/**
 * Endpoint de simulação para testes em ambiente sandbox.
 */
app.post('/api/pix/simular/:txid', requireAdmin, async (req, res) => {
  if ((process.env.PIX_PROVIDER || 'sandbox') !== 'sandbox') {
    return res.status(403).json({ error: 'Simulação desabilitada em produção.' });
  }
  try {
    const result = await confirmPixPayment(req.params.txid, null, { simulated: true });
    if (!result) {
      return res.status(404).json({ error: 'TXID não encontrado.' });
    }
    res.json({ ok: true, ...result });
  } catch (err) {
    console.error('Erro em /api/pix/simular:', err);
    res.status(500).json({ error: 'Erro ao simular confirmação Pix.' });
  }
});

app.post('/api/admin/grupos', requireAdmin, async (req, res) => {
  try {
    const { nome, valorCota, maxParticipantes } = req.body || {};
    const grupo = await createGroupAdmin({ nome, valorCota, maxParticipantes });
    res.status(201).json({ ok: true, grupo });
  } catch (err) {
    console.error('Erro em POST /api/admin/grupos:', err);
    res.status(500).json({ error: 'Erro ao criar grupo.' });
  }
});

app.post('/api/admin/grupo/:id', requireAdmin, upload.single('comprovante'), async (req, res) => {
  try {
    const grupoId = req.params.id;
    const nome = req.body.nome !== undefined ? req.body.nome : undefined;
    const concurso = req.body.concurso !== undefined ? req.body.concurso : undefined;
    const valorCota = req.body.valorCota !== undefined ? req.body.valorCota : undefined;
    const maxParticipantes = req.body.maxParticipantes !== undefined ? req.body.maxParticipantes : undefined;
    let dezenas;
    if (req.body.dezenas) {
      try {
        dezenas = typeof req.body.dezenas === 'string' ? JSON.parse(req.body.dezenas) : req.body.dezenas;
      } catch {
        return res.status(400).json({ error: 'Formato inválido de dezenas.' });
      }
    }
    const comprovanteUrl = req.file ? `/uploads/${req.file.filename}` : undefined;
    const status = req.body.status || undefined;

    const updated = await updateGroupAdmin(grupoId, { nome, concurso, valorCota, maxParticipantes, dezenas, comprovanteUrl, status });
    if (!updated) {
      return res.status(404).json({ error: 'Grupo não encontrado.' });
    }
    res.json({ ok: true, comprovanteUrl, status });
  } catch (err) {
    console.error('Erro em /api/admin/grupo:', err);
    res.status(500).json({ error: err.message || 'Erro ao atualizar grupo.' });
  }
});

app.delete('/api/admin/participante/:id', requireAdmin, async (req, res) => {
  try {
    const result = await deletePendingParticipant(req.params.id);
    if (!result.ok) {
      return res.status(result.statusCode || 400).json({ error: result.error });
    }
    res.json(result);
  } catch (err) {
    console.error('Erro em DELETE /api/admin/participante:', err);
    res.status(500).json({ error: 'Erro ao apagar cota pendente.' });
  }
});

app.get('/api/admin/dossie/:id', requireAdmin, async (req, res) => {
  try {
    const dossier = await getDossier(req.params.id);
    if (!dossier) {
      return res.status(404).json({ error: 'Grupo não encontrado.' });
    }

    if (req.query.format === 'csv') {
      const header = 'Cota,Nome,WhatsApp,CPF_Parcial,Qtd_Cotas,Valor_Total,Status,TXID,Criado_Em,Pago_Em';
      const lines = dossier.participantes.map((p) =>
        [
          p.numero_cota,
          `"${String(p.nome).replace(/"/g, '""')}"`,
          p.whatsapp,
          p.cpf_parcial || '',
          p.quantidade_cotas,
          Number(p.valor_total).toFixed(2),
          p.status_pagamento,
          p.txid,
          p.criado_em,
          p.pago_em || ''
        ].join(',')
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="dossie-grupo-${dossier.grupo.numero_grupo}.csv"`);
      return res.send('\uFEFF' + [header, ...lines].join('\n'));
    }

    res.json(dossier);
  } catch (err) {
    console.error('Erro em /api/admin/dossie:', err);
    res.status(500).json({ error: 'Erro ao gerar dossiê.' });
  }
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

async function startServer() {
  await initDb();
  return app.listen(PORT, () => {
    console.log(`Bolão Mega Sena dos amigos do Robertinho 2027 rodando em http://localhost:${PORT}`);
  });
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('Falha ao iniciar servidor:', err);
    process.exit(1);
  });
}

module.exports = { app, startServer };
