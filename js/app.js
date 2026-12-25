let dashboardData = null;
let currentTxid = null;
let pixPollTimer = null;
let adminPin = sessionStorage.getItem('bolao_admin_pin') || '';

function formatBRL(val) {
  return Number(val || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function navegar(viewName) {
  document.querySelectorAll('.view').forEach((v) => v.classList.remove('ativa'));
  document.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('ativo'));

  const target = document.getElementById(`view-${viewName}`);
  const navBtn = document.querySelector(`.nav-btn[data-view="${viewName}"]`);
  if (target) target.classList.add('ativa');
  if (navBtn) navBtn.classList.add('ativo');

  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (viewName === 'grupos') carregarDashboard();
}

async function carregarDashboard() {
  try {
    const res = await fetch('/api/dashboard');
    const data = await res.json();
    dashboardData = data;
    renderDashboard(data);
  } catch (err) {
    console.error('Erro ao carregar dashboard:', err);
  }
}

function renderDashboard(data) {
  const { grupoAtual, grupos, resumo, config } = data;

  const badge = document.getElementById('header-grupo-badge');
  if (grupoAtual) {
    badge.textContent = `Grupo ${String(grupoAtual.numero_grupo).padStart(2, '0')} (${grupoAtual.participantes_ativos}/${grupoAtual.max_participantes})`;
    document.getElementById('hero-grupo-nome').textContent = grupoAtual.nome;
    document.getElementById('hero-vagas-texto').textContent = `${grupoAtual.participantes_ativos} / ${grupoAtual.max_participantes} vagas`;
    const pct = Math.min(100, Math.round((grupoAtual.participantes_ativos / grupoAtual.max_participantes) * 100));
    document.getElementById('hero-progresso-barra').style.width = `${pct}%`;
    document.getElementById('form-grupo-selo').textContent = `Grupo ${String(grupoAtual.numero_grupo).padStart(2, '0')}`;
    document.getElementById('hero-cota-valor').textContent = `Cota ${formatBRL(config.valorCota)}`;
  }

  document.getElementById('stat-grupos').textContent = resumo.totalGrupos;
  document.getElementById('stat-pagos').textContent = resumo.totalParticipantesPagos;

  const container = document.getElementById('grupos-container');
  container.innerHTML = '';

  grupos.forEach((g) => {
    const pct = Math.min(100, Math.round((g.participantes_ativos / g.max_participantes) * 100));
    const statusClass =
      g.status === 'ABERTO' ? 'verde' : g.status === 'LOTADO' ? 'amarelo' : 'roxo';

    const dezenasHtml =
      g.dezenas && g.dezenas.length
        ? `<div class="pilha-p">
            <span class="pequeno"><strong>Jogos registrados:</strong></span>
            ${g.dezenas
              .map(
                (jogo) =>
                  `<div class="dezenas-linha">${jogo
                    .map((n) => `<span class="bola-mega">${String(n).padStart(2, '0')}</span>`)
                    .join('')}</div>`
              )
              .join('')}
          </div>`
        : `<p class="pequeno muted">Jogos ainda não cadastrados pelo organizador.</p>`;

    const comprovanteHtml = g.comprovante_url
      ? `<div class="pilha-p">
          <span class="pequeno"><strong>Comprovante oficial da Caixa:</strong></span>
          <img class="comprovante-img" src="${g.comprovante_url}" alt="Comprovante Grupo ${g.numero_grupo}">
        </div>`
      : '';

    const partsHtml =
      g.participantes.length > 0
        ? `<div class="lista-cotas">
            ${g.participantes
              .map(
                (p) => `
              <div class="cota-row">
                <div class="linha-flex">
                  <span class="cota-num">#${String(p.numero_cota).padStart(3, '0')}</span>
                  <div>
                    <strong style="font-size:0.9rem">${escapeHtml(p.nome)}</strong>
                    <div class="pequeno muted">${p.quantidade_cotas} cota(s) · ${escapeHtml(p.whatsapp_mascarado)}</div>
                  </div>
                </div>
                <span class="selo ${p.status_pagamento === 'PAGO' ? 'verde' : 'amarelo'}">
                  ${p.status_pagamento === 'PAGO' ? '✅ Pago' : '⏳ Pendente'}
                </span>
              </div>`
              )
              .join('')}
          </div>`
        : `<p class="pequeno muted">Nenhuma cota reservada neste grupo ainda. Seja o primeiro!</p>`;

    const card = document.createElement('div');
    card.className = 'card pilha';
    card.innerHTML = `
      <div class="linha-flex entre">
        <h3>${escapeHtml(g.nome)}</h3>
        <span class="selo ${statusClass}">${g.status}</span>
      </div>
      <div class="pilha-p">
        <div class="linha-flex entre pequeno">
          <span>${g.participantes_ativos} de ${g.max_participantes} usuários</span>
          <span>${g.pagos_count} pagos</span>
        </div>
        <div class="progresso-wrap claro">
          <div class="progresso-barra roxo" style="width:${pct}%"></div>
        </div>
      </div>
      ${dezenasHtml}
      ${comprovanteHtml}
      <div class="pilha-p">
        <span class="pequeno"><strong>Participantes do grupo:</strong></span>
        ${partsHtml}
      </div>
    `;
    container.appendChild(card);
  });

  // Atualiza select do admin
  const admSelect = document.getElementById('adm-grupo-id');
  if (admSelect) {
    const prev = admSelect.value;
    admSelect.innerHTML = grupos
      .map((g) => `<option value="${g.id}">Grupo ${String(g.numero_grupo).padStart(2, '0')} (${g.participantes_ativos}/${g.max_participantes} - ${g.status})</option>`)
      .join('');
    if (prev) admSelect.value = prev;
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

document.getElementById('form-participar').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('btn-gerar-pix');
  btn.disabled = true;
  btn.textContent = 'Gerando Pix...';

  try {
    const payload = {
      nome: document.getElementById('inp-nome').value,
      whatsapp: document.getElementById('inp-whatsapp').value,
      cpfParcial: document.getElementById('inp-cpf').value,
      quantidadeCotas: Number(document.getElementById('inp-cotas').value),
      termoAceito: document.getElementById('inp-termo').checked
    };

    const res = await fetch('/api/participar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const text = await res.text();
    let data = {};
    try {
      data = JSON.parse(text);
    } catch {
      alert(`Erro HTTP ${res.status} no servidor (/api/participar). Verifique se a pasta api/ e o .htaccess foram enviados para o servidor.`);
      return;
    }

    if (!res.ok) {
      alert(data.error || 'Erro ao gerar Pix.');
      return;
    }

    currentTxid = data.txid;
    document.getElementById('participar-form-card').style.display = 'none';
    document.getElementById('pix-pagamento-card').style.display = 'flex';
    document.getElementById('pix-sucesso-box').style.display = 'none';
    document.getElementById('pix-status-badge').className = 'selo amarelo';
    document.getElementById('pix-status-badge').textContent = '⏳ Aguardando Pix';

    document.getElementById('pix-resumo-texto').textContent =
      `Cota #${String(data.numeroCota).padStart(3, '0')} reservada no ${data.nomeGrupo} (${data.quantidadeCotas} cota(s)).`;
    const qrImg = document.getElementById('pix-qr-img');
    if (data.qrCodeDataUrl) {
      qrImg.src = data.qrCodeDataUrl;
    } else if (window.QRCode && typeof window.QRCode.toDataURL === 'function') {
      qrImg.src = await window.QRCode.toDataURL(data.brCode, {
        width: 320,
        margin: 2,
        color: { dark: '#16141F', light: '#FFFFFF' }
      });
    }
    document.getElementById('pix-valor-destaque').textContent = formatBRL(data.valorTotal);
    if (dashboardData?.config) {
      const c = dashboardData.config;
      document.getElementById('pix-favorecido-info').innerHTML =
        `<strong>${escapeHtml(c.pixNome)}</strong> · ${escapeHtml(c.pixBanco)}<br>Chave Pix: <strong>${escapeHtml(c.pixChaveExibicao)}</strong> · CPF: ${escapeHtml(c.pixCpfOrganizador)}`;
    }
    document.getElementById('pix-brcode').textContent = data.brCode;
    document.getElementById('pix-txid-label').textContent = data.txid;

    const isSandbox = dashboardData?.config?.pixProvider === 'sandbox';
    document.getElementById('btn-simular-pix').style.display = isSandbox ? 'inline-flex' : 'none';

    iniciarPollingPix(data.txid);
    carregarDashboard();
  } catch (err) {
    alert('Falha de comunicação com o servidor.');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Gerar Pix Automático';
  }
});

function iniciarPollingPix(txid) {
  if (pixPollTimer) clearInterval(pixPollTimer);
  pixPollTimer = setInterval(async () => {
    try {
      const res = await fetch(`/api/pix/status/${encodeURIComponent(txid)}`);
      if (!res.ok) return;
      const statusData = await res.json();
      if (statusData.status === 'PAGO') {
        clearInterval(pixPollTimer);
        mostrarPixConfirmado(statusData);
      }
    } catch {
      // ignora erro transitório de polling
    }
  }, 3000);
}

function mostrarPixConfirmado(statusData) {
  document.getElementById('pix-status-badge').className = 'selo verde';
  document.getElementById('pix-status-badge').textContent = '✅ Pago';
  document.getElementById('btn-simular-pix').style.display = 'none';
  document.getElementById('pix-sucesso-box').style.display = 'flex';
  document.getElementById('pix-sucesso-msg').textContent =
    `${statusData.nome}, sua Cota #${String(statusData.numeroCota).padStart(3, '0')} no ${statusData.nomeGrupo} foi confirmada automaticamente!`;
  carregarDashboard();
}

async function simularPagamentoPix() {
  if (!currentTxid) return;
  const res = await fetch(`/api/pix/simular/${encodeURIComponent(currentTxid)}`, { method: 'POST' });
  const data = await res.json();
  if (res.ok && data.ok) {
    if (pixPollTimer) clearInterval(pixPollTimer);
    mostrarPixConfirmado(data);
  } else {
    alert(data.error || 'Erro ao simular Pix.');
  }
}

async function copiarPix() {
  const code = document.getElementById('pix-brcode').textContent;
  try {
    await navigator.clipboard.writeText(code);
    const btn = document.getElementById('btn-copiar-pix');
    btn.textContent = '✅ Código Pix copiado!';
    setTimeout(() => (btn.textContent = '📋 Copiar código Pix (Copia e Cola)'), 2500);
  } catch {
    alert('Copie manualmente o código acima.');
  }
}

function resetarFormularioPix() {
  if (pixPollTimer) clearInterval(pixPollTimer);
  currentTxid = null;
  document.getElementById('form-participar').reset();
  document.getElementById('pix-pagamento-card').style.display = 'none';
  document.getElementById('participar-form-card').style.display = 'flex';
}

function calcularSimulador() {
  const premio = Number(document.getElementById('sim-premio').value || 0);
  const totalCotas = Math.max(1, Number(document.getElementById('sim-cotas-grupo').value || 100));
  const minhas = Math.max(1, Number(document.getElementById('sim-minhas-cotas').value || 1));
  const parte = (premio / totalCotas) * minhas;
  document.getElementById('sim-resultado').textContent = formatBRL(parte);
}

// Admin
function atualizarEstadoAdmin() {
  if (adminPin) {
    document.getElementById('admin-login-card').style.display = 'none';
    document.getElementById('admin-painel-card').style.display = 'flex';
  } else {
    document.getElementById('admin-login-card').style.display = 'flex';
    document.getElementById('admin-painel-card').style.display = 'none';
  }
}

function entrarAdmin() {
  const val = document.getElementById('inp-admin-pin').value.trim();
  if (!val) return alert('Informe o PIN.');
  adminPin = val;
  sessionStorage.setItem('bolao_admin_pin', adminPin);
  atualizarEstadoAdmin();
}

function sairAdmin() {
  adminPin = '';
  sessionStorage.removeItem('bolao_admin_pin');
  atualizarEstadoAdmin();
}

document.getElementById('form-admin-grupo').addEventListener('submit', async (e) => {
  e.preventDefault();
  const grupoId = document.getElementById('adm-grupo-id').value;
  const status = document.getElementById('adm-status').value;
  const dezenasRaw = document.getElementById('adm-dezenas').value.trim();
  const fileInput = document.getElementById('adm-comprovante');

  const formData = new FormData();
  formData.append('status', status);

  if (dezenasRaw) {
    const linhas = dezenasRaw
      .split('\n')
      .map((l) => l.trim().split(/[\s,;.-]+/).filter(Boolean))
      .filter((arr) => arr.length > 0);
    formData.append('dezenas', JSON.stringify(linhas));
  }
  if (fileInput.files[0]) {
    formData.append('comprovante', fileInput.files[0]);
  }

  const res = await fetch(`/api/admin/grupo/${grupoId}`, {
    method: 'POST',
    headers: { 'x-admin-pin': adminPin },
    body: formData
  });
  const data = await res.json();
  if (!res.ok) {
    if (res.status === 401) sairAdmin();
    return alert(data.error || 'Erro ao salvar.');
  }
  alert('Grupo atualizado com sucesso!');
  carregarDashboard();
});

function baixarDossieCsv() {
  const grupoId = document.getElementById('adm-grupo-id').value;
  if (!grupoId || !adminPin) return;
  window.open(`/api/admin/dossie/${grupoId}?format=csv&pin=${encodeURIComponent(adminPin)}`, '_blank');
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

atualizarEstadoAdmin();
calcularSimulador();
carregarDashboard();
