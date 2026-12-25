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
  if (viewName === 'grupos' || viewName === 'admin') carregarDashboard();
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
    document.getElementById('hero-cota-valor').textContent = `Cota ${formatBRL(grupoAtual.valor_cota || config.valorCota)}`;
  }

  document.getElementById('stat-grupos').textContent = resumo.totalGrupos;
  document.getElementById('stat-pagos').textContent = resumo.totalParticipantesPagos;

  const partGrupoSelect = document.getElementById('inp-grupo-id');
  if (partGrupoSelect) {
    const prevGrupo = partGrupoSelect.value;
    const abertos = grupos.filter((g) => g.status === 'ABERTO' && g.participantes_ativos < g.max_participantes);
    partGrupoSelect.innerHTML = abertos.length
      ? abertos
          .map(
            (g) =>
              `<option value="${g.id}">${escapeHtml(g.nome)} — ${g.participantes_ativos}/${g.max_participantes} vagas (${formatBRL(g.valor_cota)})</option>`
          )
          .join('')
      : '<option value="">Nenhum grupo aberto no momento</option>';
    if (prevGrupo && abertos.some((g) => String(g.id) === String(prevGrupo))) {
      partGrupoSelect.value = prevGrupo;
    } else if (grupoAtual) {
      partGrupoSelect.value = String(grupoAtual.id);
    }
    atualizarValoresCotaFormulario();
  }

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
                <div class="linha-flex">
                  <span class="selo ${p.status_pagamento === 'PAGO' ? 'verde' : 'amarelo'}">
                    ${p.status_pagamento === 'PAGO' ? '✅ Pago' : '⏳ Pendente'}
                  </span>
                  ${adminPin && p.status_pagamento === 'PENDENTE'
                    ? `<button type="button" class="btn perigo peq" style="min-height:32px;padding:0 10px;" title="Apagar cota pendente" onclick="apagarCotaPendente(${p.id}, '${escapeHtml(p.nome)}')">🗑️</button>`
                    : ''}
                </div>
              </div>`
              )
              .join('')}
          </div>`
        : `<p class="pequeno muted">Nenhuma cota reservada neste grupo ainda. Seja o primeiro!</p>`;

    const temVaga = g.status === 'ABERTO' && g.participantes_ativos < g.max_participantes;
    const btnParticiparGrupo = temVaga
      ? `<button type="button" class="btn lima bloco" onclick="escolherGrupoEParticipar(${g.id})">🎟️ Garantir cota neste grupo</button>`
      : '';

    const card = document.createElement('div');
    card.className = 'card pilha';
    card.innerHTML = `
      <div class="linha-flex entre">
        <h3>${escapeHtml(g.nome)}</h3>
        <span class="selo ${statusClass}">${g.status}</span>
      </div>
      <div class="pilha-p">
        <div class="linha-flex entre pequeno">
          <span>${g.participantes_ativos} de ${g.max_participantes} usuários · Cota ${formatBRL(g.valor_cota)}</span>
          <span>${g.pagos_count} pagos</span>
        </div>
        <div class="progresso-wrap claro">
          <div class="progresso-barra roxo" style="width:${pct}%"></div>
        </div>
      </div>
      ${btnParticiparGrupo}
      ${dezenasHtml}
      ${comprovanteHtml}
      <div class="pilha-p">
        <span class="pequeno"><strong>Participantes do grupo:</strong></span>
        ${partsHtml}
      </div>
    `;
    container.appendChild(card);
  });

  // Atualiza select do admin e lista de Pix pendentes
  const admSelect = document.getElementById('adm-grupo-id');
  if (admSelect) {
    const prev = admSelect.value;
    admSelect.innerHTML = grupos
      .map((g) => `<option value="${g.id}">${escapeHtml(g.nome)} (${g.participantes_ativos}/${g.max_participantes} - ${g.status})</option>`)
      .join('');
    if (prev) admSelect.value = prev;
    preencherCamposGrupoAdmin();
  }

  const admPixSelect = document.getElementById('adm-pix-pendente');
  if (admPixSelect) {
    const pendentes = [];
    grupos.forEach((g) => {
      g.participantes.forEach((p) => {
        if (p.status_pagamento === 'PENDENTE') {
          pendentes.push({
            id: p.id,
            txid: p.txid || '',
            label: `G${String(g.numero_grupo).padStart(2, '0')} #${String(p.numero_cota).padStart(3, '0')} — ${p.nome} (${formatBRL(p.valor_total)})`
          });
        }
      });
    });
    admPixSelect.innerHTML = pendentes.length
      ? pendentes.map((item) => `<option value="${escapeHtml(item.txid)}" data-part-id="${item.id}">${escapeHtml(item.label)}</option>`).join('')
      : '<option value="">Nenhum Pix pendente no momento</option>';
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escolherGrupoEParticipar(grupoId) {
  const selectGrupo = document.getElementById('inp-grupo-id');
  if (selectGrupo) {
    selectGrupo.value = String(grupoId);
    atualizarValoresCotaFormulario();
  }
  navegar('participar');
}

function atualizarValoresCotaFormulario() {
  if (!dashboardData || !dashboardData.grupos) return;
  const selectGrupo = document.getElementById('inp-grupo-id');
  const selectCotas = document.getElementById('inp-cotas');
  const selo = document.getElementById('form-grupo-selo');
  const listaChips = document.getElementById('lista-grupos-abertos-escolha');
  if (!selectGrupo || !selectCotas) return;

  const abertos = dashboardData.grupos.filter(
    (g) => g.status === 'ABERTO' && g.participantes_ativos < g.max_participantes
  );
  const grupo = abertos.find((g) => String(g.id) === String(selectGrupo.value)) || abertos[0] || dashboardData.grupoAtual;
  if (!grupo) return;

  if (listaChips) {
    listaChips.innerHTML = abertos.length > 0
      ? abertos
          .map((g) => {
            const ativo = String(g.id) === String(grupo.id);
            return `<button type="button" class="btn peq bloco ${ativo ? 'lima' : 'sec'}" style="justify-content:space-between;" onclick="selecionarGrupoFormulario(${g.id})">
              <span>${ativo ? '✅ ' : ''}${escapeHtml(g.nome)}</span>
              <span>${g.participantes_ativos}/${g.max_participantes} · ${formatBRL(g.valor_cota)}</span>
            </button>`;
          })
          .join('')
      : '';
  }

  if (selo) selo.textContent = `Grupo ${String(grupo.numero_grupo).padStart(2, '0')}`;
  const prevCotas = selectCotas.value || '1';
  selectCotas.innerHTML = [1, 2, 3, 4, 5]
    .map((n) => `<option value="${n}">${n} ${n === 1 ? 'cota' : 'cotas'} — ${formatBRL(grupo.valor_cota * n)}</option>`)
    .join('');
  selectCotas.value = prevCotas;
}

function selecionarGrupoFormulario(grupoId) {
  const selectGrupo = document.getElementById('inp-grupo-id');
  if (selectGrupo) {
    selectGrupo.value = String(grupoId);
    atualizarValoresCotaFormulario();
  }
}

document.getElementById('form-participar').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('btn-gerar-pix');
  btn.disabled = true;
  btn.textContent = 'Gerando Pix...';

  try {
    const grupoSelect = document.getElementById('inp-grupo-id');
    const payload = {
      grupoId: grupoSelect && grupoSelect.value ? Number(grupoSelect.value) : null,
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
  document.getElementById('pix-sucesso-box').style.display = 'flex';
  document.getElementById('pix-sucesso-msg').textContent =
    `${statusData.nome}, sua Cota #${String(statusData.numeroCota).padStart(3, '0')} no ${statusData.nomeGrupo} foi confirmada automaticamente!`;
  carregarDashboard();
}

async function simularPagamentoPixAdmin() {
  const select = document.getElementById('adm-pix-pendente');
  const txid = select ? select.value : '';
  if (!txid) return alert('Nenhum Pix pendente selecionado.');

  const res = await fetch(`/api/pix/simular/${encodeURIComponent(txid)}`, {
    method: 'POST',
    headers: { 'x-admin-pin': adminPin }
  });
  const data = await res.json();
  if (res.ok && data.ok) {
    alert(`Pix confirmado para ${data.nome} (Cota #${String(data.numeroCota).padStart(3, '0')})!`);
    carregarDashboard();
  } else {
    if (res.status === 401) sairAdmin();
    alert(data.error || 'Erro ao confirmar Pix.');
  }
}

async function apagarCotaPendenteAdmin() {
  const select = document.getElementById('adm-pix-pendente');
  const opt = select && select.options[select.selectedIndex];
  const partId = opt ? opt.getAttribute('data-part-id') : '';
  if (!partId) return alert('Nenhuma cota pendente selecionada.');
  await apagarCotaPendente(partId, opt.textContent);
}

async function apagarCotaPendente(partId, label) {
  if (!adminPin) return alert('Faça login na área Admin para apagar cotas.');
  if (!confirm(`Deseja realmente apagar a cota pendente "${label}"?`)) return;

  const res = await fetch(`/api/admin/participante/${encodeURIComponent(partId)}`, {
    method: 'DELETE',
    headers: { 'x-admin-pin': adminPin }
  });
  const data = await res.json();
  if (res.ok && data.ok) {
    alert(`Cota #${String(data.numeroCota).padStart(3, '0')} (${data.nome}) apagada!`);
    carregarDashboard();
  } else {
    if (res.status === 401) sairAdmin();
    alert(data.error || 'Erro ao apagar cota.');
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
  carregarDashboard();
}

function sairAdmin() {
  adminPin = '';
  sessionStorage.removeItem('bolao_admin_pin');
  atualizarEstadoAdmin();
}

function preencherCamposGrupoAdmin() {
  if (!dashboardData || !dashboardData.grupos) return;
  const id = Number(document.getElementById('adm-grupo-id').value);
  const g = dashboardData.grupos.find((item) => item.id === id);
  if (!g) return;
  const nomeInput = document.getElementById('adm-grupo-nome');
  const concursoInput = document.getElementById('adm-grupo-concurso');
  const valorInput = document.getElementById('adm-grupo-valor');
  const maxInput = document.getElementById('adm-grupo-max');
  const statusSelect = document.getElementById('adm-status');
  const dezenasInput = document.getElementById('adm-dezenas');
  if (nomeInput) nomeInput.value = g.nome || '';
  if (concursoInput) concursoInput.value = g.concurso || '';
  if (valorInput) valorInput.value = g.valor_cota || 30;
  if (maxInput) maxInput.value = g.max_participantes || 100;
  if (statusSelect) statusSelect.value = g.status || 'ABERTO';
  if (dezenasInput && Array.isArray(g.dezenas)) {
    dezenasInput.value = g.dezenas.map((j) => j.join(' ')).join('\n');
  }
}

document.getElementById('form-admin-novo-grupo').addEventListener('submit', async (e) => {
  e.preventDefault();
  const nome = document.getElementById('adm-novo-grupo-nome').value.trim();
  const valorCota = Number(document.getElementById('adm-novo-grupo-valor').value || 30);
  const maxParticipantes = Number(document.getElementById('adm-novo-grupo-max').value || 100);

  const res = await fetch('/api/admin/grupos', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-admin-pin': adminPin
    },
    body: JSON.stringify({ nome, valorCota, maxParticipantes })
  });
  const data = await res.json();
  if (!res.ok) {
    if (res.status === 401) sairAdmin();
    return alert(data.error || 'Erro ao criar grupo.');
  }
  document.getElementById('form-admin-novo-grupo').reset();
  alert(`Grupo "${data.grupo.nome}" criado com sucesso!`);
  carregarDashboard();
});

document.getElementById('form-admin-grupo').addEventListener('submit', async (e) => {
  e.preventDefault();
  const grupoId = document.getElementById('adm-grupo-id').value;
  const nome = document.getElementById('adm-grupo-nome').value.trim();
  const concurso = document.getElementById('adm-grupo-concurso').value.trim();
  const valorCota = document.getElementById('adm-grupo-valor').value;
  const maxParticipantes = document.getElementById('adm-grupo-max').value;
  const status = document.getElementById('adm-status').value;
  const dezenasRaw = document.getElementById('adm-dezenas').value.trim();
  const fileInput = document.getElementById('adm-comprovante');

  const formData = new FormData();
  if (nome) formData.append('nome', nome);
  if (concurso) formData.append('concurso', concurso);
  if (valorCota) formData.append('valorCota', valorCota);
  if (maxParticipantes) formData.append('maxParticipantes', maxParticipantes);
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
