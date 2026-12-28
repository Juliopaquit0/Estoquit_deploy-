'use strict';

/* 1. CONFIGURAÇÕES, PERSONALIZAÇÃO DO MERCADO E UTILITÁRIOS */
const STORAGE_KEY = 'estoquit.v1';
const STORE_NAME_KEY = 'estoquit.storeName';
const CATEGORIES = ['Laticínios', 'Padaria', 'Bebidas', 'Limpeza', 'Mercearia'];
const DEFAULT_THRESHOLDS = {
  'Laticínios': { red: 3, amber: 15 },
  'Padaria': { red: 1, amber: 3 },
  'Bebidas': { red: 7, amber: 30 },
  'Limpeza': { red: 30, amber: 60 },
  'Mercearia': { red: 15, amber: 45 }
};

let storeName = localStorage.getItem(STORE_NAME_KEY) || 'Meu Mercadinho';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const todayISO = () => {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
};
const shiftISO = (isoDate, deltaDays) => {
  const d = new Date(`${isoDate}T12:00:00`);
  d.setDate(d.getDate() + deltaDays);
  return d.toISOString().slice(0, 10);
};
const makeId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const money = value => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

function applyStoreName() {
  $$('.store-name-display, [data-store-name]').forEach(el => {
    el.textContent = storeName;
  });
  if (document.title.includes('Mercadinho') || document.title.includes('Estoquit')) {
    document.title = `Estoquit — ${storeName}`;
  }
}

/* 2. DADOS INICIAIS E PERSISTÊNCIA */
function sampleData() {
  const plusDays = days => shiftISO(todayISO(), days);
  return {
    products: [
      { id: makeId(), name: 'Iogurte Natural 170g', category: 'Laticínios', location: 'Geladeira de laticínios', promotion: true, status: 'promotion', barcode: '', lots: [{ id: makeId(), expiry: plusDays(-1), quantity: '3 unidades' }] },
      { id: makeId(), name: 'Pão de Forma Tradicional', category: 'Padaria', location: 'Prateleira da padaria', promotion: true, status: 'ending', barcode: '', lots: [{ id: makeId(), expiry: plusDays(0), quantity: '5 unidades' }] },
      { id: makeId(), name: 'Leite Integral 1L', category: 'Laticínios', location: 'Corredor 1, Prateleira de baixo', promotion: false, status: 'normal', barcode: '', lots: [{ id: makeId(), expiry: plusDays(2), quantity: '8 unidades' }, { id: makeId(), expiry: plusDays(11), quantity: '6 unidades' }] },
      { id: makeId(), name: 'Refrigerante 2L', category: 'Bebidas', location: 'Corredor 2', promotion: false, status: 'normal', barcode: '', lots: [{ id: makeId(), expiry: plusDays(25), quantity: '12 unidades' }] },
      { id: makeId(), name: 'Arroz 5kg', category: 'Mercearia', location: 'Corredor 3', promotion: false, status: 'normal', barcode: '', lots: [{ id: makeId(), expiry: plusDays(80), quantity: '10 unidades' }] },
      { id: makeId(), name: 'Detergente 500ml', category: 'Limpeza', location: 'Corredor 4', promotion: false, status: 'normal', barcode: '', lots: [{ id: makeId(), expiry: plusDays(120), quantity: '7 unidades' }] },
      { id: makeId(), name: 'Queijo Mussarela', category: 'Laticínios', location: 'Geladeira de laticínios', promotion: false, status: 'normal', barcode: '', lots: [{ id: makeId(), expiry: plusDays(14), quantity: '2 peças' }] }
    ],
    credits: [
      { id: makeId(), customer: 'Maria Oliveira', phone: '', amount: 32.5, note: 'Compras da semana', date: todayISO(), paid: false },
      { id: makeId(), customer: 'João da Silva', phone: '', amount: 18, note: 'Pão e leite', date: todayISO(), paid: false }
    ],
    // Histórico usado pelo Relatório Diário (perdas e reposições)
    movements: [],
    // Relatórios consolidados por data (chave YYYY-MM-DD)
    dailyReports: {},
    thresholds: structuredClone(DEFAULT_THRESHOLDS)
  };
}

function loadData() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY) || localStorage.getItem('meuMercadinho.v1');
    if (!saved) return sampleData();
    const parsed = JSON.parse(saved);
    return {
      products: Array.isArray(parsed.products) ? parsed.products : [],
      credits: Array.isArray(parsed.credits) ? parsed.credits : [],
      movements: Array.isArray(parsed.movements) ? parsed.movements : [],
      dailyReports: parsed.dailyReports || {},
      thresholds: { ...structuredClone(DEFAULT_THRESHOLDS), ...(parsed.thresholds || {}) }
    };
  } catch (error) {
    console.error('Não foi possível ler os dados salvos:', error);
    return sampleData();
  }
}

let data = loadData();
let activeTab = 'validities';
let expiryFilter = 'all';
let categoryFilter = 'Todas';
let searchTerm = '';
let selectedReportDate = todayISO();
let toastTimer;
let scannerStream = null;
let scannerTimer = null;

function saveData() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch (error) {
    showToast('Não foi possível salvar. Exporte um backup e libere espaço no aparelho.');
    console.error(error);
  }
}

function registerMovement(product, type, quantity = 1, reason = '') {
  data.movements.push({
    id: makeId(),
    productId: product.id,
    productName: product.name,
    type, // 'reposicao' ou 'perda_vencido'
    quantity,
    reason,
    date: todayISO(),
    time: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  });
}

/* 3. REGRAS DO SEMÁFORO DE VALIDADES */
function dateDiff(dateString) {
  if (!dateString) return 99999;
  const today = new Date(`${todayISO()}T00:00:00`);
  const date = new Date(`${dateString}T00:00:00`);
  return Math.round((date - today) / 86400000);
}
function formatDate(dateString) {
  if (!dateString) return 'Sem data';
  return new Date(`${dateString}T12:00:00`).toLocaleDateString('pt-BR');
}
function getLots(product) {
  return [...(product.lots || [])].sort((a, b) => (a.expiry || '').localeCompare(b.expiry || ''));
}
function nearestLot(product) { return getLots(product)[0] || null; }
function daysFor(product) { const lot = nearestLot(product); return lot ? dateDiff(lot.expiry) : 99999; }
function thresholdFor(product) { return data.thresholds[product.category] || { red: 3, amber: 15 }; }
function urgency(product) {
  const days = daysFor(product);
  const threshold = thresholdFor(product);
  if (days < 0) return 'black';
  if (days <= threshold.red) return 'red';
  if (days <= threshold.amber) return 'amber';
  return 'green';
}
function expiryText(product) {
  const days = daysFor(product);
  if (days < 0) return `Venceu há ${Math.abs(days)}d`;
  if (days === 0) return 'Vence hoje';
  if (days === 1) return 'Vence amanhã';
  if (days === 99999) return 'Sem validade';
  return `Em ${days}d`;
}
function isEnding(product) { return product.status === 'ending' || product.status === 'reorder'; }

function showToast(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
}

/* 4. RENDERIZAÇÃO DAS ABAS */
function setTab(tab) {
  activeTab = tab;
  $$('.main-tab').forEach(button => button.classList.toggle('active', button.dataset.tab === tab));
  $('#validityView').hidden = tab !== 'validities';
  $('#endingView').hidden = tab !== 'ending';
  $('#creditView').hidden = tab !== 'credit';
  $('#reportsView').hidden = tab !== 'reports';
  renderAll();
}

function filteredProducts(products) {
  return products.filter(product => {
    const text = `${product.name} ${product.category} ${product.location} ${product.barcode || ''}`.toLocaleLowerCase('pt-BR');
    if (searchTerm && !text.includes(searchTerm)) return false;
    if (categoryFilter !== 'Todas' && product.category !== categoryFilter) return false;
    const days = daysFor(product);
    if (expiryFilter === 'vencidos' && days >= 0) return false;
    if (expiryFilter === '3' && (days < 0 || days > 3)) return false;
    if (expiryFilter === '15' && (days > 15 || days <= 3)) return false;
    if (expiryFilter === 'over15' && days <= 15) return false;
    return true;
  }).sort((a, b) => daysFor(a) - daysFor(b));
}

function productCard(product) {
  const urgencyClass = urgency(product);
  const lots = getLots(product);
  const lotInfo = lots.length > 1
    ? `<div class="lot-line"><span class="lot-pill">▦ ${lots.length} lotes</span>${lots.slice(0, 3).map(lot => `<span class="lot-pill">${formatDate(lot.expiry)}${lot.quantity ? ` · ${escapeHTML(lot.quantity)}` : ''}</span>`).join('')}</div>`
    : '';
  const statusActions = [
    ['promotion', 'Em promoção'],
    ['ending', 'Acabando'],
    ['reorder', 'Repor'],
    ['discard', 'Descarte']
  ];
  return `
    <article class="product-card" data-product-id="${escapeHTML(product.id)}">
      <div class="product-topline">
        <div class="product-name-wrap"><span class="status-dot ${urgencyClass}"></span><h3 class="product-name">${escapeHTML(product.name)}</h3></div>
        <span class="expiry-label ${urgencyClass}">${escapeHTML(expiryText(product))}</span>
      </div>
      <div class="product-meta">${escapeHTML(product.category)} · ${escapeHTML(product.location || 'Local não informado')}${product.promotion ? '<span class="promo-tag">Em promoção</span>' : ''}</div>
      ${lotInfo}
      <div class="product-actions">
        ${statusActions.map(([key, label]) => `<button class="action-chip ${product.status === key ? (key === 'discard' ? 'danger-selected' : 'selected') : ''}" data-action="status" data-status="${key}" type="button">${product.status === key && (key === 'promotion' || key === 'ending') ? '✓ ' : ''}${label}</button>`).join('')}
        <button class="action-chip subtle" data-action="lot" type="button">＋ Lote</button>
        <button class="action-chip subtle" data-action="edit" type="button">Editar</button>
      </div>
    </article>`;
}

function emptyState(title, message) {
  return `<div class="empty-state"><strong>${escapeHTML(title)}</strong><p>${escapeHTML(message)}</p></div>`;
}

function renderCounts() {
  const products = data.products;
  $('#endingCount').textContent = products.filter(isEnding).length;
  $('#allCount').textContent = products.length;
  if ($('#expiredCount')) $('#expiredCount').textContent = products.filter(p => daysFor(p) < 0).length;
  $('#threeCount').textContent = products.filter(p => daysFor(p) >= 0 && daysFor(p) <= 3).length;
  $('#fifteenCount').textContent = products.filter(p => daysFor(p) > 3 && daysFor(p) <= 15).length;
  $('#overCount').textContent = products.filter(p => daysFor(p) > 15).length;
}

function renderProducts() {
  const list = filteredProducts(data.products);
  $('#productList').innerHTML = list.length ? list.map(productCard).join('') : emptyState('Nenhum produto encontrado', 'Altere os filtros ou cadastre um novo produto.');
  const ending = data.products.filter(isEnding).filter(product => {
    const text = `${product.name} ${product.category} ${product.location}`.toLocaleLowerCase('pt-BR');
    return !searchTerm || text.includes(searchTerm);
  });
  $('#endingList').innerHTML = ending.length ? ending.map(productCard).join('') : emptyState('Tudo tranquilo por aqui', 'Quando algum item estiver acabando, marque essa opção no cartão do produto.');
}

function renderCredit() {
  const openCredits = data.credits.filter(entry => !entry.paid);
  const total = openCredits.reduce((sum, entry) => sum + Number(entry.amount || 0), 0);
  $('#creditSummary').innerHTML = `
    <div class="summary-tile"><span>Total em aberto</span><strong>${money(total)}</strong></div>
    <div class="summary-tile"><span>Contas pendentes</span><strong>${openCredits.length}</strong></div>`;
  const credits = data.credits.filter(entry => {
    const text = `${entry.customer} ${entry.phone || ''} ${entry.note || ''}`.toLocaleLowerCase('pt-BR');
    return !searchTerm || text.includes(searchTerm);
  }).sort((a, b) => Number(a.paid) - Number(b.paid) || b.date.localeCompare(a.date));
  $('#creditList').innerHTML = credits.length ? credits.map(entry => `
    <article class="credit-card" data-credit-id="${escapeHTML(entry.id)}">
      <div><h3>${escapeHTML(entry.customer)}</h3><p>${formatDate(entry.date)}${entry.note ? ` · ${escapeHTML(entry.note)}` : ''}</p>${entry.phone ? `<p>${escapeHTML(entry.phone)}</p>` : ''}
        <div class="credit-actions">${!entry.paid ? `<button data-credit-action="paid" type="button">Marcar como pago</button><button data-credit-action="whatsapp" type="button">Mensagem WhatsApp</button>` : '<button disabled type="button">Pagamento registrado</button>'}<button data-credit-action="receipt" type="button">Recibo</button><button data-credit-action="delete" type="button">Excluir</button></div>
      </div><div class="credit-amount"><strong>${money(entry.amount)}</strong><span>${entry.paid ? 'PAGO' : 'EM ABERTO'}</span></div>
    </article>`).join('') : emptyState('Nenhum fiado cadastrado', 'Registre uma compra para começar a acompanhar os valores em aberto.');
}

/* RELATÓRIO DIÁRIO: calcula ou exibe o consolidado da data selecionada */
function computeDailySnapshot(targetDate = todayISO()) {
  const products = data.products;
  const movs = data.movements.filter(m => m.date === targetDate);
  const perdas = movs.filter(m => m.type === 'perda_vencido').reduce((s, m) => s + Number(m.quantity || 1), 0);
  const reposicoes = movs.filter(m => m.type === 'reposicao').reduce((s, m) => s + Number(m.quantity || 1), 0);
  const red = products.filter(p => urgency(p) === 'red' || urgency(p) === 'black').length;
  const amber = products.filter(p => urgency(p) === 'amber').length;
  const green = products.filter(p => urgency(p) === 'green').length;
  return {
    data_relatorio: targetDate,
    total_cadastrados: products.length,
    total_perdas: perdas,
    total_reposicoes: reposicoes,
    total_vermelho: red,
    total_amarelo: amber,
    total_verde: green,
    atualizado_em: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  };
}

function renderReports() {
  const isToday = selectedReportDate === todayISO();
  $('#reportDateLabel').textContent = isToday
    ? `Fechamento de hoje (${formatDate(selectedReportDate)})`
    : `Relatório de ${formatDate(selectedReportDate)}`;

  const saved = data.dailyReports[selectedReportDate];
  const snap = saved || computeDailySnapshot(selectedReportDate);

  // 1. Movimentações do dia (Perdas e Reposições)
  $('#reportMovementGrid').innerHTML = `
    <div class="report-tile red"><span>Perdas / Descartados</span><strong>${snap.total_perdas}</strong><small>Itens perdidos no dia</small></div>
    <div class="report-tile green"><span>Reposições</span><strong>${snap.total_reposicoes}</strong><small>Itens repostos no dia</small></div>
    <div class="report-tile"><span>Total cadastrados</span><strong>${snap.total_cadastrados}</strong><small>No estoque</small></div>
    <div class="report-tile"><span>Itens acabando</span><strong>${data.products.filter(isEnding).length}</strong><small>Marcados para repor</small></div>`;

  // 2. Termômetro do Estoque (Semáforo)
  $('#reportTrafficGrid').innerHTML = `
    <div class="report-tile red"><span>Vermelho</span><strong>${snap.total_vermelho}</strong><small>Vencem em até 3d ou vencidos</small></div>
    <div class="report-tile amber"><span>Amarelo</span><strong>${snap.total_amarelo}</strong><small>Vencem em até 15d</small></div>
    <div class="report-tile green"><span>Verde</span><strong>${snap.total_verde}</strong><small>Validade tranquila (+15d)</small></div>
    <div class="report-tile"><span>Total</span><strong>${snap.total_cadastrados}</strong><small>Produtos no semáforo</small></div>`;

  const debt = data.credits.filter(c => !c.paid).reduce((sum, c) => sum + Number(c.amount || 0), 0);
  $('#reportDebt').innerHTML = `<h3>Total de fiado em aberto</h3><p style="font-size:24px;font-weight:700;color:#222;margin-top:8px">${money(debt)}</p>`;

  $('#reportUpdatedAt').textContent = saved
    ? `Última atualização em ${formatDate(selectedReportDate)} às ${saved.atualizado_em}.`
    : 'Clique em "Gerar Relatório de Hoje" no fechamento da loja para consolidar os números.';
}

async function generateTodayReport() {
  selectedReportDate = todayISO();
  try {
    const resp = await fetch('/api/relatorios/gerar', { method: 'POST' });
    if (resp.ok) {
      const json = await resp.json();
      if (json.relatorio) {
        data.dailyReports[selectedReportDate] = {
          ...json.relatorio,
          atualizado_em: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
        };
        saveData();
        renderReports();
        showToast('Relatorio gerado com sucesso');
        return;
      }
    }
  } catch (err) {
    // Back-end offline ou não autenticado -> salva localmente
  }
  data.dailyReports[selectedReportDate] = computeDailySnapshot(selectedReportDate);
  saveData();
  renderReports();
  showToast('Relatorio gerado com sucesso');
}

function copyDailySummary() {
  const snap = data.dailyReports[selectedReportDate] || computeDailySnapshot(selectedReportDate);
  const text = [
    `Resumo Estoquit - ${storeName} - ${formatDate(selectedReportDate)}`,
    `Perdas/Descartados: ${snap.total_perdas}`,
    `Reposições: ${snap.total_reposicoes}`,
    `Semáforo (${snap.total_cadastrados} produtos):`,
    `- Vermelho: ${snap.total_vermelho}`,
    `- Amarelo: ${snap.total_amarelo}`,
    `- Verde: ${snap.total_verde}`
  ].join('\n');
  navigator.clipboard?.writeText(text)
    .then(() => showToast('Resumo do dia copiado!'))
    .catch(() => showToast('Não foi possível copiar o resumo.'));
}

function renderAll() {
  renderCounts();
  renderProducts();
  renderCredit();
  if (activeTab === 'reports') renderReports();
}

/* 5. MODAIS (PRODUTO, LOTE, FIADO, RECIBO, CONFIRMAÇÃO E PERFIL) */
function openModal(title, eyebrow, content) {
  $('#modalTitle').textContent = title;
  $('#modalEyebrow').textContent = eyebrow;
  $('#modalContent').innerHTML = content;
  $('#modalBackdrop').hidden = false;
  document.body.style.overflow = 'hidden';
  const first = $('input,select,textarea,button', $('#modalContent'));
  if (first) setTimeout(() => first.focus(), 40);
}
function closeModal() {
  stopScanner();
  $('#modalBackdrop').hidden = true;
  document.body.style.overflow = '';
}

function editStoreName() {
  openModal('Personalizar perfil', 'NOME DO MERCADO', `
    <form id="storeNameForm">
      <div class="field">
        <label for="storeNameInput">Nome do seu mercado ou seu nome *</label>
        <input id="storeNameInput" name="storeName" required maxlength="60" value="${escapeHTML(storeName)}" placeholder="Ex.: Mercado do João">
      </div>
      <p class="field-hint">Esse nome aparecerá na página principal, nos recibos e nas mensagens do WhatsApp.</p>
      <div class="form-actions">
        <button class="cancel-button" type="button" id="cancelForm">Cancelar</button>
        <button class="submit-button" type="submit">Salvar nome</button>
      </div>
    </form>
  `);
  $('#cancelForm').addEventListener('click', closeModal);
  $('#storeNameForm').addEventListener('submit', event => {
    event.preventDefault();
    const novoNome = String(new FormData(event.currentTarget).get('storeName') || '').trim();
    if (!novoNome) return;
    storeName = novoNome;
    localStorage.setItem(STORE_NAME_KEY, storeName);
    applyStoreName();
    closeModal();
    showToast('Nome do mercado atualizado!');
  });
}

function confirmarAcao(mensagem, { titulo = 'Confirmar ação', textoConfirmar = 'Confirmar', textoCancelar = 'Cancelar', corConfirmar = '#16a34a' } = {}) {
  return new Promise(resolve => {
    const antigo = document.getElementById('estoquit-modal-confirm');
    if (antigo) antigo.remove();

    const overlay = document.createElement('div');
    overlay.id = 'estoquit-modal-confirm';
    overlay.style.cssText = `
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.55);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 9999;
      padding: 16px;
    `;

    overlay.innerHTML = `
      <div role="dialog" aria-modal="true" style="
        background: #ffffff;
        color: #1f2937;
        width: 100%;
        max-width: 380px;
        border-radius: 14px;
        padding: 20px;
        box-shadow: 0 12px 30px rgba(0, 0, 0, 0.25);
        font-family: inherit;
      ">
        <h3 style="margin: 0 0 8px; font-size: 18px; font-weight: 700;">${escapeHTML(titulo)}</h3>
        <p style="margin: 0 0 20px; font-size: 15px; line-height: 1.45; color: #4b5563;">${escapeHTML(mensagem)}</p>
        <div style="display: flex; justify-content: flex-end; gap: 10px;">
          <button id="btn-modal-cancelar" type="button" style="
            padding: 9px 16px;
            border-radius: 8px;
            border: 1px solid #d1d5db;
            background: #ffffff;
            color: #374151;
            cursor: pointer;
            font-weight: 600;
          ">${escapeHTML(textoCancelar)}</button>
          <button id="btn-modal-ok" type="button" style="
            padding: 9px 16px;
            border-radius: 8px;
            border: none;
            background: ${corConfirmar};
            color: #ffffff;
            cursor: pointer;
            font-weight: 600;
          ">${escapeHTML(textoConfirmar)}</button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    const onKeyDown = e => {
      if (e.key === 'Escape') fechar(false);
    };

    const fechar = resultado => {
      document.removeEventListener('keydown', onKeyDown);
      overlay.remove();
      resolve(resultado);
    };

    document.addEventListener('keydown', onKeyDown);
    overlay.querySelector('#btn-modal-cancelar').addEventListener('click', () => fechar(false));
    overlay.querySelector('#btn-modal-ok').addEventListener('click', () => fechar(true));
    overlay.addEventListener('click', e => {
      if (e.target === overlay) fechar(false);
    });
    overlay.querySelector('#btn-modal-ok').focus();
  });
}

function productForm(product = null, addLotOnly = false) {
  const isEdit = Boolean(product);
  const initialLots = isEdit ? getLots(product) : [];
  const lotRows = initialLots.map(lot => `<div class="lot-edit-row" data-lot-id="${escapeHTML(lot.id)}"><span>Validade: ${formatDate(lot.expiry)}${lot.quantity ? ` · ${escapeHTML(lot.quantity)}` : ''}</span><button type="button" data-remove-lot="${escapeHTML(lot.id)}">Remover</button></div>`).join('');
  const content = `
    <form id="productForm">
      <div class="form-grid">
        ${addLotOnly ? '' : `
        <div class="field full"><label for="productName">Nome do produto *</label><input id="productName" name="name" required maxlength="90" value="${escapeHTML(product?.name || '')}" placeholder="Ex.: Leite Integral 1L"></div>
        <div class="field"><label for="productCategory">Categoria *</label><select id="productCategory" name="category" required>${CATEGORIES.map(cat => `<option ${product?.category === cat ? 'selected' : ''}>${cat}</option>`).join('')}</select></div>
        <div class="field"><label for="productLocation">Localização</label><input id="productLocation" name="location" maxlength="90" value="${escapeHTML(product?.location || '')}" placeholder="Corredor, prateleira..."></div>
        <div class="field full"><label for="productBarcode">Código de barras</label><div class="scan-row"><input id="productBarcode" name="barcode" value="${escapeHTML(product?.barcode || '')}" placeholder="Digite ou leia o código"><button class="scan-button" id="scanBarcode" type="button">▦ Bipar</button></div><button class="text-button" id="lookupBarcode" type="button">Buscar nome pelo código</button><span class="field-hint" id="barcodeLookupStatus">A câmera depende de HTTPS/localhost e o preenchimento do nome consulta um catálogo online quando disponível.</span></div>
        <div class="field full"><label class="check-field"><input type="checkbox" name="promotion" ${product?.promotion ? 'checked' : ''}> Produto em promoção</label></div>
        ${isEdit ? `<div class="field"><label for="productStatus">Situação</label><select id="productStatus" name="status"><option value="normal" ${product.status === 'normal' ? 'selected' : ''}>Normal</option><option value="promotion" ${product.status === 'promotion' ? 'selected' : ''}>Em promoção</option><option value="ending" ${product.status === 'ending' ? 'selected' : ''}>Acabando</option><option value="reorder" ${product.status === 'reorder' ? 'selected' : ''}>Repor</option><option value="discard" ${product.status === 'discard' ? 'selected' : ''}>Descarte</option></select></div>` : ''}`}
        <div class="field full"><div class="lot-editor"><h4>${addLotOnly ? 'Adicionar lote ao produto' : 'Validade e lote'}</h4><div class="form-grid"><div class="field"><label for="lotExpiry">Data de validade *</label><input id="lotExpiry" name="lotExpiry" type="date" required></div><div class="field"><label for="lotQuantity">Quantidade aproximada</label><input id="lotQuantity" name="lotQuantity" maxlength="35" placeholder="Ex.: 12 unidades"></div></div><div class="lot-list-editor" id="existingLots">${lotRows}</div><span class="field-hint">Cadastre cada data separadamente quando o mesmo produto tiver lotes diferentes.</span></div></div>
      </div>
      <div class="form-actions"><button class="cancel-button" type="button" id="cancelForm">Cancelar</button><button class="submit-button" type="submit">${addLotOnly ? 'Adicionar lote' : isEdit ? 'Salvar alterações' : 'Cadastrar produto'}</button></div>
    </form>`;
  openModal(addLotOnly ? 'Adicionar lote' : isEdit ? 'Editar produto' : 'Cadastrar produto', 'ESTOQUE E VALIDADES', content);

  $('#existingLots').addEventListener('click', event => {
    const remove = event.target.closest('[data-remove-lot]');
    if (remove && product) {
      const id = remove.dataset.removeLot;
      product.lots = product.lots.filter(lot => lot.id !== id);
      remove.closest('.lot-edit-row').remove();
    }
  });
  $('#productForm').addEventListener('submit', event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const expiry = String(form.get('lotExpiry') || '');
    if (!expiry) { $('#lotExpiry').focus(); showToast('Informe a validade do lote.'); return; }
    const newLot = { id: makeId(), expiry, quantity: String(form.get('lotQuantity') || '').trim() };
    if (addLotOnly) {
      product.lots.push(newLot);
      registerMovement(product, 'reposicao', 1, 'Novo lote adicionado');
      saveData(); closeModal(); renderAll(); showToast('Lote adicionado.'); return;
    }
    if (isEdit) {
      product.name = String(form.get('name')).trim();
      product.category = String(form.get('category'));
      product.location = String(form.get('location') || '').trim();
      product.barcode = String(form.get('barcode') || '').trim();
      product.promotion = form.get('promotion') === 'on';
      product.status = String(form.get('status') || (product.promotion ? 'promotion' : 'normal'));
      product.lots.push(newLot);
    } else {
      const created = {
        id: makeId(), name: String(form.get('name')).trim(), category: String(form.get('category')),
        location: String(form.get('location') || '').trim(), barcode: String(form.get('barcode') || '').trim(),
        promotion: form.get('promotion') === 'on', status: form.get('promotion') === 'on' ? 'promotion' : 'normal', lots: [newLot]
      };
      data.products.push(created);
      registerMovement(created, 'reposicao', 1, 'Cadastro inicial');
    }
    saveData(); closeModal(); renderAll(); showToast(isEdit ? 'Produto atualizado.' : 'Produto cadastrado.');
  });
  $('#cancelForm').addEventListener('click', closeModal);
  const scanBtn = $('#scanBarcode');
  if (scanBtn) scanBtn.addEventListener('click', startScanner);
  const lookupButton = $('#lookupBarcode');
  if (lookupButton) lookupButton.addEventListener('click', lookupProductName);
}

function creditForm() {
  openModal('Registrar fiado', 'CADERNO DE FIADO', `
    <form id="creditForm"><div class="form-grid">
      <div class="field full"><label for="customerName">Nome do cliente *</label><input id="customerName" name="customer" required maxlength="90" placeholder="Nome e sobrenome"></div>
      <div class="field"><label for="customerPhone">WhatsApp (opcional)</label><input id="customerPhone" name="phone" inputmode="tel" placeholder="(00) 00000-0000"></div>
      <div class="field"><label for="creditAmount">Valor (R$) *</label><input id="creditAmount" name="amount" type="number" min="0.01" step="0.01" required placeholder="0,00"></div>
      <div class="field"><label for="creditDate">Data</label><input id="creditDate" name="date" type="date" value="${todayISO()}" required></div>
      <div class="field full"><label for="creditNote">Descrição da compra</label><textarea id="creditNote" name="note" maxlength="180" placeholder="Ex.: arroz, leite e pão"></textarea></div>
    </div><p class="field-hint">O recibo pode ser compartilhado manualmente pelo WhatsApp. Nenhuma mensagem será enviada sem sua ação.</p>
    <div class="form-actions"><button class="cancel-button" id="cancelForm" type="button">Cancelar</button><button class="submit-button" type="submit">Salvar fiado</button></div></form>`);
  $('#cancelForm').addEventListener('click', closeModal);
  $('#creditForm').addEventListener('submit', event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    data.credits.push({ id: makeId(), customer: String(form.get('customer')).trim(), phone: String(form.get('phone') || '').trim(), amount: Number(form.get('amount')), date: String(form.get('date')), note: String(form.get('note') || '').trim(), paid: false });
    saveData(); closeModal(); renderAll(); showToast('Fiado registrado.');
  });
}

function openWhatsApp(phone, message) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) { showToast('Cadastre o WhatsApp do cliente para preparar a mensagem.'); return; }
  const normalized = digits.length <= 11 ? `55${digits}` : digits;
  window.open(`https://wa.me/${normalized}?text=${encodeURIComponent(message)}`, '_blank', 'noopener,noreferrer');
}

function showReceipt(entry) {
  const message = `Olá, ${entry.customer}! Segue o registro da sua compra em ${storeName}.
Valor: ${money(entry.amount)}
Data: ${formatDate(entry.date)}
Descrição: ${entry.note || `Compra em ${storeName}`}
Obrigado pela preferência!`;
  openModal('Recibo da compra', 'COMPARTILHAMENTO MANUAL', `<div class="field"><label>Mensagem do recibo</label><textarea id="receiptText" readonly>${escapeHTML(message)}</textarea></div><div class="form-actions"><button class="cancel-button" id="cancelForm" type="button">Fechar</button><button class="submit-button" id="copyReceipt" type="button">Copiar recibo</button>${entry.phone ? '<button class="submit-button" id="sendReceipt" type="button">Abrir WhatsApp</button>' : ''}</div>`);
  $('#cancelForm').addEventListener('click', closeModal);
  $('#copyReceipt').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(message); showToast('Recibo copiado.'); }
    catch { $('#receiptText').select(); document.execCommand('copy'); showToast('Recibo copiado.'); }
  });
  if (entry.phone) $('#sendReceipt').addEventListener('click', () => openWhatsApp(entry.phone, message));
}

/* 6. LEITOR DE CÓDIGO DE BARRAS */
async function lookupProductName() {
  const barcodeInput = $('#productBarcode');
  const nameInput = $('#productName');
  const status = $('#barcodeLookupStatus');
  const code = String(barcodeInput?.value || '').trim();
  if (!code) { showToast('Leia ou digite primeiro o código de barras.'); barcodeInput?.focus(); return; }
  if (status) status.textContent = 'Consultando catálogo de produtos...';
  try {
    const response = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=product_name,brands,categories_tags`, { headers: { 'Accept': 'application/json' } });
    if (!response.ok) throw new Error('Consulta indisponível');
    const result = await response.json();
    const productName = result?.status === 1 ? String(result.product?.product_name || '').trim() : '';
    if (!productName) {
      if (status) status.textContent = 'Código não encontrado no catálogo. Preencha o nome manualmente.';
      return;
    }
    if (nameInput) nameInput.value = productName;
    if (status) status.textContent = 'Nome preenchido pelo catálogo. Confira antes de salvar.';
    showToast('Nome do produto localizado. Confira os dados.');
  } catch (error) {
    if (status) status.textContent = 'Não foi possível consultar o catálogo. Você ainda pode preencher o produto manualmente.';
    showToast('Consulta online indisponível; o código foi mantido.');
  }
}

async function startScanner() {
  const input = $('#productBarcode');
  if (!('BarcodeDetector' in window) || !navigator.mediaDevices?.getUserMedia) {
    showToast('Leitura pela câmera não disponível neste navegador. Digite o código de barras.');
    input.focus();
    return;
  }
  const scannerId = 'barcodeScanner';
  if (!$('#' + scannerId)) {
    const wrapper = document.createElement('div');
    wrapper.id = scannerId;
    wrapper.className = 'scanner-box field full';
    wrapper.innerHTML = `
      <div class="barcode-camera-wrapper">
        <video playsinline autoplay muted style="max-height:220px;"></video>
        <div class="barcode-scan-line" aria-hidden="true"></div>
      </div>
      <p class="field-hint">Aponte a câmera alinhando o código de barras na linha vermelha. <button type="button" id="stopScan" class="text-button">Cancelar leitura</button></p>
    `;
    $('#productForm .form-grid').append(wrapper);
    $('#stopScan').addEventListener('click', stopScanner);
  }
  try {
    scannerStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
    const video = $('#barcodeScanner video');
    video.srcObject = scannerStream;
    await video.play();
    const detector = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf'] });
    scannerTimer = setInterval(async () => {
      if (video.readyState < 2) return;
      try {
        const codes = await detector.detect(video);
        if (codes.length) {
          input.value = codes[0].rawValue;
          stopScanner();
          showToast('Código de barras identificado.');
          lookupProductName();
        }
      } catch (error) { console.warn('Falha ao ler código:', error); }
    }, 350);
  } catch (error) {
    stopScanner();
    showToast('Não foi possível acessar a câmera. Verifique a permissão do navegador.');
  }
}

function stopScanner() {
  clearInterval(scannerTimer);
  scannerTimer = null;
  if (scannerStream) scannerStream.getTracks().forEach(track => track.stop());
  scannerStream = null;
  const video = $('#barcodeScanner video');
  if (video) video.srcObject = null;
  const wrapper = $('#barcodeScanner');
  if (wrapper) wrapper.remove();
}

/* 7. CONFIGURAÇÃO DE ALERTAS E BACKUP */
function renderThresholds() {
  $('#thresholdTable').innerHTML = CATEGORIES.map(category => {
    const value = data.thresholds[category] || DEFAULT_THRESHOLDS[category];
    return `<div class="threshold-row"><label>${category}</label><div><label for="red-${CATEGORIES.indexOf(category)}">Vermelho (dias)</label><input type="number" min="0" max="365" id="red-${CATEGORIES.indexOf(category)}" data-threshold="${category}" data-kind="red" value="${value.red}"></div><div><label for="amber-${CATEGORIES.indexOf(category)}">Amarelo (dias)</label><input type="number" min="0" max="365" id="amber-${CATEGORIES.indexOf(category)}" data-threshold="${category}" data-kind="amber" value="${value.amber}"></div></div>`;
  }).join('');
}

function exportBackup() {
  const backup = { app: 'Estoquit', storeName, version: 1, exportedAt: new Date().toISOString(), ...data };
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `backup-estoquit-${todayISO()}.json`;
  document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
  showToast('Backup baixado. Guarde o arquivo em local seguro.');
}

function importBackup(file) {
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const imported = JSON.parse(reader.result);
      if (!Array.isArray(imported.products) || !Array.isArray(imported.credits)) throw new Error('Formato inválido');
      const confirmou = await confirmarAcao(
        'Importar este backup substituirá os dados atuais deste navegador. Deseja continuar?',
        { titulo: 'Importar backup', textoConfirmar: 'Importar', corConfirmar: '#2563eb' }
      );
      if (!confirmou) return;
      if (imported.storeName) {
        storeName = String(imported.storeName).trim();
        localStorage.setItem(STORE_NAME_KEY, storeName);
        applyStoreName();
      }
      data = {
        products: imported.products,
        credits: imported.credits,
        movements: Array.isArray(imported.movements) ? imported.movements : [],
        dailyReports: imported.dailyReports || {},
        thresholds: { ...structuredClone(DEFAULT_THRESHOLDS), ...(imported.thresholds || {}) }
      };
      saveData(); renderAll(); showToast('Backup importado com sucesso.');
    } catch (error) { showToast('Arquivo inválido. Selecione um backup do Estoquit.'); }
  };
  reader.readAsText(file);
}

/* 8. EVENTOS E INICIALIZAÇÃO */
$$('.main-tab').forEach(button => button.addEventListener('click', () => setTab(button.dataset.tab)));
$$('.expiry-filter').forEach(button => button.addEventListener('click', () => {
  expiryFilter = button.dataset.expiry;
  $$('.expiry-filter').forEach(item => item.classList.toggle('active', item === button));
  renderProducts();
}));
$$('.category-filter').forEach(button => button.addEventListener('click', () => {
  categoryFilter = button.dataset.category;
  $$('.category-filter').forEach(item => item.classList.toggle('active', item === button));
  renderProducts();
}));
$('#searchInput').addEventListener('input', event => {
  searchTerm = event.target.value.trim().toLocaleLowerCase('pt-BR');
  $('#clearSearch').hidden = !searchTerm;
  renderAll();
});
$('#clearSearch').addEventListener('click', () => { $('#searchInput').value = ''; searchTerm = ''; $('#clearSearch').hidden = true; renderAll(); });

$('#productList').addEventListener('click', handleProductAction);
$('#endingList').addEventListener('click', handleProductAction);
function handleProductAction(event) {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const card = button.closest('[data-product-id]');
  const product = data.products.find(item => item.id === card?.dataset.productId);
  if (!product) return;
  const action = button.dataset.action;
  if (action === 'status') {
    product.status = button.dataset.status;
    product.promotion = product.status === 'promotion';
    if (product.status === 'discard') {
      registerMovement(product, 'perda_vencido', 1, 'Descarte rápido');
    } else if (product.status === 'reorder') {
      registerMovement(product, 'reposicao', 1, 'Marcado para reposição');
    }
    saveData(); renderAll();
    showToast(product.status === 'discard' ? 'Produto marcado para descarte e contabilizado no Relatório Diário.' : 'Situação atualizada.');
  } else if (action === 'edit') productForm(product);
  else if (action === 'lot') productForm(product, true);
}

$('#creditList').addEventListener('click', async event => {
  const button = event.target.closest('button[data-credit-action]');
  if (!button) return;
  const card = button.closest('[data-credit-id]');
  const entry = data.credits.find(item => item.id === card?.dataset.creditId);
  if (!entry) return;
  const action = button.dataset.creditAction;
  if (action === 'paid') {
    const confirmou = await confirmarAcao(
      `Confirmar que ${entry.customer} pagou ${money(entry.amount)}?`,
      { titulo: 'Confirmar pagamento', textoConfirmar: 'Confirmar pagamento', corConfirmar: '#16a34a' }
    );
    if (confirmou) { entry.paid = true; saveData(); renderAll(); showToast('Pagamento registrado.'); }
  } else if (action === 'whatsapp') {
    openWhatsApp(entry.phone, `Olá, ${entry.customer}! Tudo bem? Estou passando para lembrar, com carinho, do valor de ${money(entry.amount)} anotado em ${storeName}. Qualquer dúvida, pode falar comigo. Obrigado!`);
  } else if (action === 'receipt') showReceipt(entry);
  else if (action === 'delete') {
    const confirmou = await confirmarAcao(
      `Deseja realmente excluir o registro de fiado de ${entry.customer} (${money(entry.amount)})?`,
      { titulo: 'Excluir fiado', textoConfirmar: 'Excluir', corConfirmar: '#dc2626' }
    );
    if (confirmou) { data.credits = data.credits.filter(item => item.id !== entry.id); saveData(); renderAll(); showToast('Registro excluído.'); }
  }
});

$('#newButton').addEventListener('click', () => activeTab === 'credit' ? creditForm() : productForm());
$('#newCreditButton').addEventListener('click', creditForm);
$('#closeModal').addEventListener('click', closeModal);
$('#modalBackdrop').addEventListener('click', event => { if (event.target === $('#modalBackdrop')) closeModal(); });
document.addEventListener('keydown', event => { if (event.key === 'Escape' && !$('#modalBackdrop').hidden) closeModal(); });

$('#alertsButton').addEventListener('click', () => { renderThresholds(); $('#settingsPanel').hidden = false; $('#settingsPanel').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); });
$('#closeSettings').addEventListener('click', () => { $('#settingsPanel').hidden = true; });
$('#saveThresholds').addEventListener('click', () => {
  CATEGORIES.forEach(category => {
    const red = Number($(`[data-threshold="${category}"][data-kind="red"]`).value);
    const amber = Number($(`[data-threshold="${category}"][data-kind="amber"]`).value);
    if (!Number.isFinite(red) || !Number.isFinite(amber) || red < 0 || amber < red) return;
    data.thresholds[category] = { red, amber };
  });
  saveData(); renderAll(); $('#settingsPanel').hidden = true; showToast('Alertas atualizados por categoria.');
});

// Controles do Relatório Diário
$('#generateReportBtn').addEventListener('click', generateTodayReport);
$('#copyReportBtn').addEventListener('click', copyDailySummary);
$('#prevReportDay').addEventListener('click', () => { selectedReportDate = shiftISO(selectedReportDate, -1); renderReports(); });
$('#nextReportDay').addEventListener('click', () => { selectedReportDate = shiftISO(selectedReportDate, 1); renderReports(); });

$('#exportButton').addEventListener('click', exportBackup);
$('#footerBackup').addEventListener('click', exportBackup);
$('#importButton').addEventListener('click', () => $('#importFile').click());
$('#importFile').addEventListener('change', event => { const file = event.target.files[0]; if (file) importBackup(file); event.target.value = ''; });

// Personalização do nome do mercado (clique para editar sem selecionar texto)
$$('.store-name-display, [data-store-name], #editStoreNameBtn').forEach(el => {
  el.style.cursor = 'pointer';
  el.style.userSelect = 'none';
  el.title = 'Clique para alterar o nome do mercado';
  el.addEventListener('click', editStoreName);
});

// Inicialização
applyStoreName();
saveData();
renderAll();

// =========================================================
// DROPDOWN DO USUÁRIO / LOGOUT
// =========================================================
document.addEventListener("DOMContentLoaded", () => {
  const userMenu = document.getElementById("user-menu");
  const userMenuBtn = document.getElementById("user-menu-btn");
  const userDropdown = document.getElementById("user-dropdown");

  if (!userMenu || !userMenuBtn || !userDropdown) return;

  function alternarMenuUsuario(abrir) {
    const deveAbrir = typeof abrir === "boolean" ? abrir : userDropdown.hidden;
    userDropdown.hidden = !deveAbrir;
    userMenuBtn.setAttribute("aria-expanded", String(deveAbrir));
  }

  userMenuBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    alternarMenuUsuario();
  });

  document.addEventListener("click", (e) => {
    if (!userMenu.contains(e.target)) {
      alternarMenuUsuario(false);
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      alternarMenuUsuario(false);
    }
  });
});