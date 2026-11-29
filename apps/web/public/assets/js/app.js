import { getCatalogPage, getSystemStatus, getOpenActionUrl, resolveApiAssetUrl, login, logout, deleteCatalogItem, deleteAllCatalogItems } from './api.js';

const ORDERS = new Set(['recent', 'oldest', 'longest', 'shortest']);

const elements = {
  themeToggle: document.querySelector('#theme-toggle'),
  apiIndicator: document.querySelector('#api-indicator'),
  apiState: document.querySelector('#api-state'),
  operationMode: document.querySelector('#operation-mode'),
  search: document.querySelector('#catalog-search'),
  order: document.querySelector('#catalog-order'),
  hideOpened: document.querySelector('#hide-opened'),
  deleteAll: document.querySelector('#delete-all'),
  resultCount: document.querySelector('#result-count'),
  lastScan: document.querySelector('#last-scan'),
  grid: document.querySelector('#catalog-grid'),
  emptyState: document.querySelector('#empty-state'),
  emptyEyebrow: document.querySelector('#empty-eyebrow'),
  emptyTitle: document.querySelector('#empty-title'),
  emptyDescription: document.querySelector('#empty-description'),
  feedback: document.querySelector('#catalog-feedback'),
  loadMore: document.querySelector('#load-more'),
  viewGrid: document.querySelector('#view-grid'),
  viewList: document.querySelector('#view-list'),
  stored: document.querySelector('#metric-stored'),
  clicked: document.querySelector('#metric-clicked'),
  unopened: document.querySelector('#metric-unopened'),
  loginPanel: document.querySelector('#login-panel'),
  loginForm: document.querySelector('#login-form'),
  loginPassword: document.querySelector('#login-password'),
  loginSubmit: document.querySelector('#login-submit'),
  loginError: document.querySelector('#login-error'),
  logoutButton: document.querySelector('#logout-button'),
  authText: document.querySelector('#authorization-text'),
  authStatus: document.querySelector('#authorization-status'),
};

const state = {
  query: '',
  cursor: null,
  hasMore: false,
  loadedCount: 0,
  loadedQuery: null,
  searchController: null,
  searchTimer: null,
  view: 'grid',
  order: 'recent',
  hideOpened: false,
};

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem('ero-scrap-theme', theme); } catch { /* Storage can be unavailable. */ }
}

function initializeTheme() {
  let savedTheme = null;
  try { savedTheme = localStorage.getItem('ero-scrap-theme'); } catch { /* Ignore unavailable storage. */ }
  const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  setTheme(savedTheme === 'dark' || savedTheme === 'light' ? savedTheme : (prefersDark ? 'dark' : 'light'));
}

function setApiState(label, status) {
  elements.apiState.textContent = label;
  elements.apiIndicator.classList.remove('is-online', 'is-error');
  if (status === 'online') elements.apiIndicator.classList.add('is-online');
  if (status === 'error') elements.apiIndicator.classList.add('is-error');
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function formatDuration(durationMs) {
  if (!Number.isSafeInteger(durationMs) || durationMs <= 0) return 'Duração indisponível';
  const totalSeconds = Math.floor(durationMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
}

function createVideoCard(item) {
  const article = document.createElement('article');
  article.className = 'video-card';
  article.dataset.id = item.id;
  // Already opened: the 24 h expiry countdown has started (gold border, CSS only).
  if (item.status === 'clicked') article.classList.add('is-opened');

  const thumbnail = document.createElement('div');
  thumbnail.className = 'video-thumbnail';
  if (typeof item.thumbnailUrl === 'string' && item.thumbnailUrl.startsWith('/api/thumbnails/')) {
    const image = document.createElement('img');
    image.src = resolveApiAssetUrl(item.thumbnailUrl) || '';
    if (!image.src) {
      thumbnail.textContent = 'Prévia indisponível';
    } else {
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      image.width = 320;
      image.height = 180;
      // Vertical video: let the card use a portrait box (the file is 180x320, not 16:9).
      image.addEventListener('load', () => {
        if (image.naturalHeight > image.naturalWidth * 1.05) thumbnail.classList.add('is-portrait');
      }, { once: true });
      image.addEventListener('error', () => {
        image.remove();
        thumbnail.textContent = 'Prévia indisponível';
      }, { once: true });
      thumbnail.append(image);
    }
  } else {
    thumbnail.setAttribute('aria-hidden', 'true');
    thumbnail.textContent = 'Prévia indisponível';
  }

  const details = document.createElement('div');
  details.className = 'video-details';

  const title = document.createElement('h3');
  title.textContent = item.title || 'Publicação sem título';

  const metadata = document.createElement('p');
  metadata.className = 'video-metadata';
  metadata.textContent = `${formatDuration(item.durationMs)} · ${formatDate(item.discoveredAt)}`;

  const expiry = document.createElement('p');
  expiry.className = 'video-expiry';
  expiry.textContent = item.status === 'clicked'
    ? `Expira: ${formatDate(item.expiresAt)}`
    : `Disponível até: ${formatDate(item.expiresAt)}`;

  const openForm = document.createElement('form');
  openForm.className = 'video-open-form';
  openForm.method = 'post';
  openForm.action = getOpenActionUrl(item.id);
  openForm.target = '_blank';
  openForm.rel = 'noopener';
  // The server starts the 24 h countdown on this POST; reflect it without a reload.
  openForm.addEventListener('submit', () => article.classList.add('is-opened'));

  const openButton = document.createElement('button');
  openButton.type = 'submit';
  openButton.className = 'open-video-button';
  openButton.textContent = 'Abrir no MEGA';
  openButton.setAttribute('aria-label', `Abrir ${title.textContent} no MEGA em nova aba`);
  openForm.append(openButton);

  const deleteButton = document.createElement('button');
  deleteButton.type = 'button';
  deleteButton.className = 'delete-video-button';
  deleteButton.textContent = 'Apagar';
  deleteButton.setAttribute('aria-label', `Apagar ${title.textContent} antes da data de expiração`);
  deleteButton.addEventListener('click', () => onDeleteItem(item, article, deleteButton));

  const actions = document.createElement('div');
  actions.className = 'video-actions';
  actions.append(openForm, deleteButton);

  details.append(title, metadata, expiry, actions);
  article.append(thumbnail, details);
  return article;
}

async function onDeleteItem(item, article, button) {
  const label = item.title || 'este vídeo';
  if (!window.confirm(`Apagar "${label}" agora? O vídeo sai do catálogo e o arquivo é removido do MEGA em poucos minutos. Isso não pode ser desfeito.`)) return;
  button.disabled = true;
  button.textContent = 'Apagando…';
  try {
    await deleteCatalogItem(item.id);
    article.remove();
    state.loadedCount = Math.max(0, state.loadedCount - 1);
    elements.resultCount.textContent = `${state.loadedCount} ${state.loadedCount === 1 ? 'item' : 'itens'}`;
    elements.feedback.textContent = 'Vídeo apagado.';
    if (elements.grid.childElementCount === 0 && !state.hasMore) {
      showEmptyState({ title: 'Sua biblioteca está vazia.', description: 'Quando houver novos vídeos armazenados, eles aparecerão aqui.', eyebrow: 'Tudo pronto para começar' });
    }
    void loadStatus();
  } catch (error) {
    if (needsLogin(error)) { showLogin(true); return; }
    button.disabled = false;
    button.textContent = 'Apagar';
    // 410 means it already expired or is being deleted: the card is stale, so remove it.
    if (error.status === 410) { article.remove(); elements.feedback.textContent = 'Este vídeo já tinha expirado.'; return; }
    elements.feedback.textContent = 'Não foi possível apagar agora. Tente novamente.';
  }
}

function renderItems(items, { append = false } = {}) {
  if (!append) elements.grid.replaceChildren();
  const fragment = document.createDocumentFragment();
  for (const item of items) fragment.append(createVideoCard(item));
  elements.grid.append(fragment);
  elements.grid.hidden = elements.grid.childElementCount === 0;
  elements.emptyState.hidden = elements.grid.childElementCount > 0;
}

function showEmptyState({ title, description, eyebrow = 'Tudo pronto para começar' }) {
  elements.emptyEyebrow.textContent = eyebrow;
  elements.emptyTitle.textContent = title;
  elements.emptyDescription.textContent = description;
  elements.emptyState.hidden = false;
  elements.grid.hidden = true;
}

function needsLogin(error) {
  return error?.status === 401 && error?.code === 'authentication_required';
}

function showLogin(visible) {
  elements.loginPanel.hidden = !visible;
  if (visible) {
    elements.grid.hidden = true;
    elements.emptyState.hidden = true;
    elements.loadMore.hidden = true;
    elements.loginPassword.focus();
  }
}

async function onLoginSubmit(event) {
  event.preventDefault();
  elements.loginSubmit.disabled = true;
  elements.loginError.hidden = true;
  try {
    await login(elements.loginPassword.value);
    elements.loginPassword.value = '';
    showLogin(false);
    void loadStatus();
    void loadCatalog();
  } catch (error) {
    elements.loginError.textContent = error.status === 429
      ? 'Muitas tentativas. Aguarde alguns minutos.'
      : error.status === 401 ? 'Senha incorreta.' : 'Não foi possível entrar agora.';
    elements.loginError.hidden = false;
  } finally {
    elements.loginSubmit.disabled = false;
  }
}

async function onLogout() {
  try { await logout(); } catch { /* The cookie also expires by itself. */ }
  window.location.reload();
}

async function loadCatalog({ append = false } = {}) {
  state.searchController?.abort();
  const controller = new AbortController();
  state.searchController = controller;

  if (!append) {
    state.cursor = null;
    state.loadedCount = 0;
    elements.grid.replaceChildren();
    elements.grid.hidden = false;
    elements.emptyState.hidden = true;
  }

  elements.grid.setAttribute('aria-busy', 'true');
  elements.feedback.textContent = 'Carregando catálogo…';
  elements.loadMore.hidden = true;

  try {
    const requestedQuery = state.query;
    const result = await getCatalogPage({
      query: state.query,
      cursor: append ? state.cursor : null,
      order: state.order,
      hideOpened: state.hideOpened,
      signal: controller.signal,
    });

    renderItems(result.data || [], { append });
    state.loadedQuery = requestedQuery;
    state.cursor = result.page?.nextCursor || null;
    state.hasMore = Boolean(result.page?.hasMore);
    state.loadedCount += (result.data || []).length;
    elements.resultCount.textContent = `${state.loadedCount} ${state.loadedCount === 1 ? 'item' : 'itens'}`;
    elements.loadMore.hidden = !state.hasMore;
    elements.feedback.textContent = state.loadedCount
      ? 'Catálogo atualizado.'
      : 'Nenhum item corresponde à busca.';

    if (state.loadedCount === 0) {
      showEmptyState({
        title: state.query ? 'Nenhum resultado encontrado.' : (state.hideOpened ? 'Nenhum vídeo novo.' : 'Sua biblioteca está vazia.'),
        description: state.query
          ? 'Tente outro título ou termo. A busca considera os metadados disponíveis no catálogo.'
          : 'Quando houver vídeos autorizados e armazenados, eles aparecerão aqui com miniaturas, duração e acesso individual.',
        eyebrow: state.query ? 'Busca' : 'Tudo pronto para começar',
      });
    }
  } catch (error) {
    if (error.name === 'AbortError') return;
    if (needsLogin(error)) { elements.resultCount.textContent = '— itens'; showLogin(true); return; }
    elements.resultCount.textContent = '— itens';
    elements.feedback.textContent = error.status === 401 || error.status === 403
      ? 'Acesso protegido. Entre pelo Cloudflare Access.'
      : 'Não foi possível carregar o catálogo.';
    showEmptyState({
      title: error.status === 401 || error.status === 403 ? 'Acesso privado.' : 'Não foi possível conectar.',
      description: error.message || 'Verifique a API e tente novamente.',
      eyebrow: 'Conexão',
    });
  } finally {
    if (state.searchController === controller) {
      elements.grid.setAttribute('aria-busy', 'false');
    }
  }
}

async function loadStatus() {
  try {
    const result = await getSystemStatus();
    setApiState('Conectado', 'online');
    // The gate lives in source control (COPY_AUTHORIZED); the page only reflects it.
    const open = result.copyAuthorized === true;
    elements.operationMode.textContent = open ? 'Catálogo e retenção' : 'Somente metadados';
    if (elements.authStatus) elements.authStatus.textContent = open ? 'Liberado' : 'Bloqueado';
    if (elements.authText) {
      elements.authText.textContent = open
        ? 'O catálogo mostra somente arquivos já armazenados. O primeiro clique inicia a retenção de 24 horas; itens não abertos expiram na data indicada em cada cartão.'
        : 'O catálogo mostra somente arquivos já armazenados. A trava de cópia (COPY_AUTHORIZED) está fechada: apenas metadados são coletados.';
    }
    if (result.monitor?.latestScan?.startedAt) {
      elements.lastScan.textContent = `Última verificação: ${formatDate(result.monitor.latestScan.startedAt)}`;
    }
    elements.logoutButton.hidden = result.authMode !== 'password';
    renderStats(result.stats);
  } catch (error) {
    if (needsLogin(error)) {
      setApiState('Aguardando login', 'error');
      elements.operationMode.textContent = '—';
      elements.lastScan.textContent = 'Entre para ver o catálogo';
      renderStats(null);
      showLogin(true);
      return;
    }
    setApiState(error.status === 401 || error.status === 403 ? 'Acesso protegido' : 'Indisponível', 'error');
    elements.operationMode.textContent = 'Indisponível';
    renderStats(null);
    if (error.status === 401 || error.status === 403) {
      elements.lastScan.textContent = 'Autenticação necessária';
    } else {
      elements.lastScan.textContent = 'API indisponível ou não configurada';
    }
  }
}

function renderStats(stats) {
  const show = (element, value) => { element.textContent = Number.isFinite(value) ? String(value) : '—'; };
  show(elements.stored, stats?.stored);
  show(elements.clicked, stats?.clicked);
  show(elements.unopened, stats?.unopened);
}

function onSearchInput() {
  window.clearTimeout(state.searchTimer);
  state.searchTimer = window.setTimeout(() => {
    const query = elements.search.value.trim();
    // Typing and deleting back to the same text must not hit the API again.
    if (query === state.loadedQuery) return;
    state.query = query;
    loadCatalog();
  }, 350);
}

function setView(view) {
  state.view = view === 'list' ? 'list' : 'grid';
  elements.grid.classList.toggle('is-list', state.view === 'list');
  elements.viewGrid.classList.toggle('is-active', state.view === 'grid');
  elements.viewList.classList.toggle('is-active', state.view === 'list');
  elements.viewGrid.setAttribute('aria-pressed', String(state.view === 'grid'));
  elements.viewList.setAttribute('aria-pressed', String(state.view === 'list'));
  try { localStorage.setItem('ero-scrap-view', state.view); } catch { /* Storage is optional. */ }
}

function initializeView() {
  let savedView = 'grid';
  try {
    const value = localStorage.getItem('ero-scrap-view');
    if (value === 'grid' || value === 'list') savedView = value;
  } catch { /* Storage is optional. */ }
  elements.viewGrid.addEventListener('click', () => setView('grid'));
  elements.viewList.addEventListener('click', () => setView('list'));
  setView(savedView);
}

function initializeOrder() {
  try {
    const saved = localStorage.getItem('ero-scrap-order');
    if (ORDERS.has(saved)) state.order = saved;
  } catch { /* Storage is optional. */ }
  elements.order.value = state.order;
  elements.order.addEventListener('change', () => {
    if (!ORDERS.has(elements.order.value)) return;
    state.order = elements.order.value;
    try { localStorage.setItem('ero-scrap-order', state.order); } catch { /* Storage is optional. */ }
    void loadCatalog();
  });
}

function initializeHideOpened() {
  try { state.hideOpened = localStorage.getItem('ero-scrap-hide-opened') === '1'; } catch { /* Storage is optional. */ }
  const sync = () => elements.hideOpened.setAttribute('aria-pressed', String(state.hideOpened));
  sync();
  elements.hideOpened.addEventListener('click', () => {
    state.hideOpened = !state.hideOpened;
    sync();
    try { localStorage.setItem('ero-scrap-hide-opened', state.hideOpened ? '1' : '0'); } catch { /* Storage is optional. */ }
    void loadCatalog();
  });
}

async function onDeleteAll() {
  const total = Number(elements.stored.textContent);
  const count = Number.isFinite(total) && total > 0 ? `os ${total} vídeos` : 'todos os vídeos';
  if (!window.confirm(`Apagar ${count} do catálogo agora? Os arquivos são removidos do MEGA em poucos minutos. Isso não pode ser desfeito.`)) return;
  if ((window.prompt('Para confirmar, digite APAGAR') || '').trim().toUpperCase() !== 'APAGAR') {
    elements.feedback.textContent = 'Nada foi apagado.';
    return;
  }
  elements.deleteAll.disabled = true;
  try {
    const result = await deleteAllCatalogItems();
    elements.grid.replaceChildren();
    state.loadedCount = 0;
    state.hasMore = false;
    state.cursor = null;
    elements.loadMore.hidden = true;
    elements.resultCount.textContent = '0 itens';
    elements.feedback.textContent = `${result?.data?.scheduled ?? 0} vídeos apagados.`;
    showEmptyState({ title: 'Sua biblioteca está vazia.', description: 'Quando houver novos vídeos armazenados, eles aparecerão aqui.', eyebrow: 'Tudo pronto para começar' });
    void loadStatus();
  } catch (error) {
    if (needsLogin(error)) { showLogin(true); return; }
    elements.feedback.textContent = 'Não foi possível apagar agora. Tente novamente.';
  } finally {
    elements.deleteAll.disabled = false;
  }
}

function initializeKeyboardShortcut() {
  const platform = navigator.userAgentData?.platform || navigator.platform || '';
  const isMac = platform.toUpperCase().includes('MAC');
  const shortcut = document.querySelector('#search-shortcut');
  if (shortcut) shortcut.textContent = isMac ? '⌘ K' : 'Ctrl K';

  document.addEventListener('keydown', (event) => {
    if ((isMac ? event.metaKey : event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      elements.search.focus();
    }
  });
}

function initialize() {
  initializeTheme();
  elements.themeToggle.addEventListener('click', () => {
    const nextTheme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
  });
  elements.search.addEventListener('input', onSearchInput);
  initializeOrder();
  initializeHideOpened();
  elements.deleteAll.addEventListener('click', () => void onDeleteAll());
  elements.loginForm.addEventListener('submit', onLoginSubmit);
  elements.logoutButton.addEventListener('click', onLogout);
  elements.loadMore.addEventListener('click', () => loadCatalog({ append: true }));
  initializeView();
  initializeKeyboardShortcut();
  void loadStatus();
  void loadCatalog();
}

initialize();
