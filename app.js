import { firebaseConfig, isFirebaseConfigured } from './firebase-config.js';

const STORAGE_STATE_PREFIX = 'tmt_flashcards_state_v2_';
const STORAGE_BANK = 'tmt_flashcards_custom_bank_v2';
const STORAGE_THEME = 'tmt_flashcards_theme_v1';

let bank = [];
let currentUser = null;
let state = createEmptyState();
let currentCardId = null;
let answeredCurrent = false;
let selectedOption = null;
let currentView = 'study';
let lastShownIds = [];
let deferredInstallPrompt = null;

// Firebase handles (loaded dynamically only if configured)
let fbAuth = null;
let fbDb = null;
let fbModules = null;
let cloudSyncTimer = null;

function stateStorageKey() {
  return STORAGE_STATE_PREFIX + (currentUser ? currentUser.uid : 'local');
}

function createEmptyState() {
  return {
    history: {},
    flags: {},
    segment: 'Todos',
    mode: 'all',
    search: '',
    streak: 0,
    bestStreak: 0,
    updatedAt: 0
  };
}

function seedLocalHistoryIfEmpty(st) {
  if (Object.keys(st.history).length > 0 || currentUser) return st;
  bank.forEach(item => {
    if (item.h === 'CORRECTO' || item.h === 'INCORRECTO') {
      st.history[item.id] = {
        status: item.h === 'CORRECTO' ? 'ok' : 'err',
        attempts: 1,
        ts: Date.now()
      };
    }
  });
  return st;
}

function loadLocalState() {
  try {
    const raw = localStorage.getItem(stateStorageKey());
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return Object.assign(createEmptyState(), parsed);
      }
    }
  } catch (e) {}
  return seedLocalHistoryIfEmpty(createEmptyState());
}

function saveLocalState() {
  try {
    localStorage.setItem(stateStorageKey(), JSON.stringify(state));
  } catch (e) {}
}

function persistState() {
  state.updatedAt = Date.now();
  saveLocalState();
  scheduleCloudSync();
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function applyTheme(t) {
  document.documentElement.setAttribute('data-theme', t);
  document.getElementById('btnTheme').textContent = t === 'dark' ? '☀️' : '🌙';
  try { localStorage.setItem(STORAGE_THEME, t); } catch (e) {}
}

function updateSyncUI(statusText, dotClass) {
  const dot = document.getElementById('syncDot');
  const label = document.getElementById('syncLabel');
  const quickBtn = document.getElementById('btnGoogleQuick');
  const accBtn = document.getElementById('btnAccount');
  const syncNowBtn = document.getElementById('btnSyncNow');

  dot.className = 'dot ' + (dotClass || '');
  label.textContent = statusText;

  if (currentUser) {
    quickBtn.textContent = 'Mi cuenta';
    quickBtn.classList.remove('primary');
    syncNowBtn.classList.remove('hidden');
    if (currentUser.photoURL) {
      accBtn.innerHTML = `<img src="${escapeHtml(currentUser.photoURL)}" alt="Avatar" referrerpolicy="no-referrer">`;
    } else {
      accBtn.textContent = (currentUser.displayName || 'U').slice(0, 1).toUpperCase();
    }
  } else {
    quickBtn.textContent = 'Entrar con Google';
    quickBtn.classList.add('primary');
    syncNowBtn.classList.add('hidden');
    accBtn.textContent = '👤';
  }
  renderAuthAreaModal();
}

function renderAuthAreaModal() {
  const area = document.getElementById('authArea');
  if (!area) return;

  if (!isFirebaseConfigured()) {
    area.innerHTML = `<div class="user-card">
      <div class="user-card-meta">
        <strong>Firebase no configurado aún</strong>
        <small>Completa firebase-config.js en GitHub para habilitar Google Sign-In.</small>
      </div>
    </div>`;
    return;
  }

  if (currentUser) {
    const avatar = currentUser.photoURL
      ? `<img src="${escapeHtml(currentUser.photoURL)}" alt="Avatar" referrerpolicy="no-referrer">`
      : `<div class="logo" style="width:40px;height:40px;border-radius:999px;">${escapeHtml((currentUser.displayName || 'U').slice(0, 1).toUpperCase())}</div>`;
    area.innerHTML = `<div class="user-card">
      ${avatar}
      <div class="user-card-meta">
        <strong>${escapeHtml(currentUser.displayName || 'Usuario Google')}</strong>
        <small>${escapeHtml(currentUser.email || '')}</small>
      </div>
      <button class="auth-btn" id="btnSignOutModal">Salir</button>
    </div>`;
    document.getElementById('btnSignOutModal').addEventListener('click', signOutUser);
  } else {
    area.innerHTML = `<div class="user-card">
      <div class="user-card-meta">
        <strong>Sin sesión iniciada</strong>
        <small>Inicia sesión para sincronizar tu cuenta personal entre dispositivos.</small>
      </div>
      <button class="auth-btn primary" id="btnSignInModal">Google</button>
    </div>`;
    document.getElementById('btnSignInModal').addEventListener('click', signInWithGoogle);
  }
}

async function initFirebase() {
  if (!isFirebaseConfigured()) {
    updateSyncUI('Modo local (configura firebase-config.js)', 'warn');
    return;
  }
  try {
    const appMod = await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js');
    const authMod = await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js');
    const fsMod = await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js');
    fbModules = { appMod, authMod, fsMod };

    const app = appMod.initializeApp(firebaseConfig);
    fbAuth = authMod.getAuth(app);
    fbDb = fsMod.getFirestore(app);

    // Capturar resultado si volvió de signInWithRedirect en móviles
    authMod.getRedirectResult(fbAuth).catch(() => {});

    authMod.onAuthStateChanged(fbAuth, async user => {
      currentUser = user || null;
      state = loadLocalState();
      if (currentUser) {
        updateSyncUI(`Sincronizando (${user.email.split('@')[0]})…`, 'warn');
        await pullCloudState();
        updateSyncUI(`Nube activa · ${user.email.split('@')[0]}`, 'ok');
      } else {
        updateSyncUI('Modo local · Inicia sesión', '');
      }
      populateSegmentSelect();
      pickRandomCard();
      if (currentView === 'stats') renderStats();
    });
  } catch (err) {
    console.warn('Firebase init error:', err);
    updateSyncUI('Sin conexión a nube (modo local)', 'warn');
  }
}

async function signInWithGoogle() {
  if (!isFirebaseConfigured()) {
    document.getElementById('modalBg').classList.add('show');
    showToast('Configura firebase-config.js primero');
    return;
  }
  if (!fbAuth || !fbModules) {
    showToast('Conectando con Google…');
    await initFirebase();
    if (!fbAuth) return;
  }
  const provider = new fbModules.authMod.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    await fbModules.authMod.signInWithPopup(fbAuth, provider);
    showToast('Sesión iniciada con Google');
    document.getElementById('modalBg').classList.remove('show');
  } catch (err) {
    // Fallback automático para navegadores Android que bloquean popups
    if (err && (err.code === 'auth/popup-blocked' || err.code === 'auth/operation-not-supported-in-this-environment')) {
      try {
        await fbModules.authMod.signInWithRedirect(fbAuth, provider);
      } catch (e2) {
        showToast('No se pudo abrir el inicio de sesión');
      }
    } else if (err && err.code !== 'auth/popup-closed-by-user') {
      showToast('Error de autenticación: ' + (err.code || 'desconocido'));
    }
  }
}

async function signOutUser() {
  if (!fbAuth || !fbModules) return;
  try {
    await fbModules.authMod.signOut(fbAuth);
    showToast('Sesión cerrada');
  } catch (err) {
    showToast('Error al cerrar sesión');
  }
}

function mergeStates(localSt, cloudSt) {
  const merged = createEmptyState();
  const keys = new Set([...Object.keys(localSt.history || {}), ...Object.keys(cloudSt.history || {})]);
  keys.forEach(k => {
    const a = localSt.history?.[k];
    const b = cloudSt.history?.[k];
    if (a && !b) merged.history[k] = a;
    else if (!a && b) merged.history[k] = b;
    else merged.history[k] = (b.ts || 0) >= (a.ts || 0) ? b : a;
  });
  merged.flags = Object.assign({}, localSt.flags || {}, cloudSt.flags || {});
  const newer = (cloudSt.updatedAt || 0) >= (localSt.updatedAt || 0) ? cloudSt : localSt;
  merged.segment = newer.segment || 'Todos';
  merged.mode = newer.mode || 'all';
  merged.streak = newer.streak || 0;
  merged.bestStreak = Math.max(localSt.bestStreak || 0, cloudSt.bestStreak || 0);
  merged.updatedAt = Math.max(localSt.updatedAt || 0, cloudSt.updatedAt || 0);
  return merged;
}

async function pullCloudState() {
  if (!currentUser || !fbDb || !fbModules) return;
  const { doc, getDoc, setDoc } = fbModules.fsMod;
  const ref = doc(fbDb, 'users', currentUser.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const cloudData = snap.data();
      state = mergeStates(state, cloudData);
      saveLocalState();
    } else {
      await setDoc(ref, {
        ...state,
        email: currentUser.email || '',
        displayName: currentUser.displayName || '',
        updatedAt: Date.now()
      });
    }
  } catch (err) {
    console.warn('Firestore pull error:', err);
    updateSyncUI('Error de nube (guardado local)', 'warn');
  }
}

function scheduleCloudSync() {
  if (!currentUser || !fbDb || !fbModules) return;
  clearTimeout(cloudSyncTimer);
  cloudSyncTimer = setTimeout(() => { pushCloudState(); }, 900);
}

async function pushCloudState(manual = false) {
  if (!currentUser || !fbDb || !fbModules) return;
  const { doc, setDoc } = fbModules.fsMod;
  const ref = doc(fbDb, 'users', currentUser.uid);
  try {
    await setDoc(ref, {
      history: state.history,
      flags: state.flags,
      segment: state.segment,
      mode: state.mode,
      streak: state.streak || 0,
      bestStreak: state.bestStreak || 0,
      email: currentUser.email || '',
      displayName: currentUser.displayName || '',
      updatedAt: state.updatedAt || Date.now()
    }, { merge: true });
    updateSyncUI(`Nube activa · ${currentUser.email.split('@')[0]}`, 'ok');
    if (manual) showToast('Progreso sincronizado');
  } catch (err) {
    console.warn('Firestore push error:', err);
    updateSyncUI('Sin red (guardado local)', 'warn');
    if (manual) showToast('No se pudo sincronizar ahora');
  }
}

async function loadBankData() {
  try {
    const saved = localStorage.getItem(STORAGE_BANK);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch (e) {}
  const res = await fetch('./questions.json');
  if (!res.ok) throw new Error('No se pudo cargar questions.json');
  return await res.json();
}

function getSegments() {
  const counts = {};
  bank.forEach(x => { counts[x.s] = (counts[x.s] || 0) + 1; });
  return Object.entries(counts).sort((a, b) => b[1] - a[1]);
}

function populateSegmentSelect() {
  const sel = document.getElementById('selSegment');
  const segs = getSegments();
  sel.innerHTML = '';
  const optAll = document.createElement('option');
  optAll.value = 'Todos';
  optAll.textContent = `Todos los segmentos (${bank.length})`;
  sel.appendChild(optAll);
  segs.forEach(([name, cnt]) => {
    const o = document.createElement('option');
    o.value = name;
    o.textContent = `${name} (${cnt})`;
    sel.appendChild(o);
  });
  if (state.segment !== 'Todos' && !segs.some(([n]) => n === state.segment)) {
    state.segment = 'Todos';
  }
  sel.value = state.segment;
}

function getSegmentPool() {
  const q = (state.search || '').trim().toLowerCase();
  return bank.filter(item => {
    if (state.segment !== 'Todos' && item.s !== state.segment) return false;
    if (q) {
      const hay = (item.t + ' ' + item.q + ' ' + item.a + ' ' + item.b + ' ' + item.c + ' ' + item.d + ' ' + item.s + ' ' + item.id).toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function getFilteredPool() {
  return getSegmentPool().filter(item => {
    const h = state.history[item.id];
    const flagged = !!state.flags[item.id];
    if (state.mode === 'all') return true;
    if (state.mode === 'err') return h && h.status === 'err';
    if (state.mode === 'ok') return h && h.status === 'ok';
    if (state.mode === 'pending') return !h;
    if (state.mode === 'flag') return flagged;
    return true;
  });
}

function updateCounts() {
  const segPool = getSegmentPool();
  let ok = 0, err = 0, pend = 0, flag = 0;
  segPool.forEach(item => {
    const h = state.history[item.id];
    if (!h) pend++;
    else if (h.status === 'ok') ok++;
    else if (h.status === 'err') err++;
    if (state.flags[item.id]) flag++;
  });
  document.getElementById('cntAll').textContent = segPool.length;
  document.getElementById('cntErr').textContent = err;
  document.getElementById('cntPend').textContent = pend;
  document.getElementById('cntOk').textContent = ok;
  document.getElementById('cntFlag').textContent = flag;

  const pct = segPool.length ? Math.round(((ok + err) / segPool.length) * 100) : 0;
  document.getElementById('segProgressBar').style.width = pct + '%';
  document.getElementById('poolInfo').textContent = `${getFilteredPool().length} en vista · ${pct}% respondido`;
  document.getElementById('streakInfo').textContent = `Racha: ${state.streak || 0}`;

  const totalAns = Object.keys(state.history).length;
  const totalOk = Object.values(state.history).filter(x => x.status === 'ok').length;
  const acc = totalAns ? Math.round((totalOk / totalAns) * 100) : 0;
  document.getElementById('headerSub').textContent = `${bank.length} preguntas · ${totalAns} resp. (${acc}%)`;

  document.querySelectorAll('#modePills .pill').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.mode === state.mode);
  });
}

function pickRandomCard() {
  const pool = getFilteredPool();
  if (pool.length === 0) {
    currentCardId = null;
    answeredCurrent = false;
    selectedOption = null;
    renderCard();
    return;
  }
  let candidates = pool;
  if (pool.length > 1) {
    const recent = new Set(lastShownIds.slice(-Math.min(10, pool.length - 1)));
    const fresh = pool.filter(x => !recent.has(x.id));
    if (fresh.length > 0) candidates = fresh;
  }
  const chosen = candidates[Math.floor(Math.random() * candidates.length)];
  currentCardId = chosen.id;
  lastShownIds.push(chosen.id);
  if (lastShownIds.length > 40) lastShownIds.shift();
  answeredCurrent = false;
  selectedOption = null;
  renderCard();
}

function renderCard() {
  updateCounts();
  const container = document.getElementById('cardContent');
  const flagBtn = document.getElementById('btnFlag');
  const revBtn = document.getElementById('btnReveal');

  if (!currentCardId) {
    flagBtn.disabled = true;
    revBtn.disabled = true;
    const modeLabel = { all: 'este filtro', err: 'erradas', pending: 'pendientes', ok: 'correctas', flag: 'marcadas' }[state.mode] || 'este filtro';
    container.innerHTML = `<div class="empty">
      <strong>Sin preguntas en ${escapeHtml(modeLabel)}</strong>
      Cambia el filtro de segmento, el modo o el texto de búsqueda para seguir estudiando.
    </div>`;
    return;
  }

  const item = bank.find(x => x.id === currentCardId);
  if (!item) return;
  flagBtn.disabled = false;
  revBtn.disabled = answeredCurrent;

  const isFlagged = !!state.flags[item.id];
  flagBtn.textContent = isFlagged ? '★ Marcada' : '☆ Marcar';
  flagBtn.style.borderColor = isFlagged ? 'var(--warn)' : '';
  flagBtn.style.color = isFlagged ? 'var(--warn)' : '';

  const h = state.history[item.id];
  let statusBadge = '<span class="badge new">Nueva</span>';
  if (h && h.status === 'ok') statusBadge = '<span class="badge ok">Acertada previa</span>';
  else if (h && h.status === 'err') statusBadge = '<span class="badge err">Errada previa</span>';

  const opts = [['A', item.a], ['B', item.b], ['C', item.c], ['D', item.d]];
  const optsHtml = opts.map(([letter, text]) => {
    let cls = 'opt';
    if (answeredCurrent) {
      if (letter === item.k) cls += ' correct';
      else if (selectedOption === letter && letter !== item.k) cls += ' wrong';
      else cls += ' dim';
    }
    return `<button class="${cls}" data-opt="${letter}" ${answeredCurrent ? 'disabled' : ''}>
      <span class="opt-letter">${letter}</span>
      <span class="opt-text">${escapeHtml(text)}</span>
    </button>`;
  }).join('');

  let fbHtml = '';
  if (answeredCurrent) {
    const isCorrect = selectedOption === item.k;
    const isReveal = selectedOption === null;
    const fbCls = isReveal ? 'feedback' : (isCorrect ? 'feedback ok' : 'feedback err');
    const fbTitle = isReveal
      ? `Clave correcta: ${item.k}`
      : (isCorrect ? `¡Correcto! (${item.k})` : `Incorrecto · Clave correcta: ${item.k}`);
    fbHtml = `<div class="${fbCls}">
      <div class="feedback-title">${escapeHtml(fbTitle)}</div>
      <div class="feedback-body">${escapeHtml(item.e || 'Sin justificación adicional registrada.')}</div>
    </div>`;
  }

  container.innerHTML = `
    <div class="card-meta">
      <span class="badge">${escapeHtml(item.s)}</span>
      <span class="badge id">#${escapeHtml(item.id)}</span>
      ${statusBadge}
    </div>
    ${item.t ? `<div class="tema">${escapeHtml(item.t)}</div>` : ''}
    <h2 class="question">${escapeHtml(item.q)}</h2>
    <div class="options">${optsHtml}</div>
    ${fbHtml}
  `;

  container.querySelectorAll('.opt').forEach(btn => {
    btn.addEventListener('click', () => handleAnswer(btn.dataset.opt));
  });
}

function handleAnswer(letter) {
  if (answeredCurrent || !currentCardId) return;
  const item = bank.find(x => x.id === currentCardId);
  if (!item) return;
  answeredCurrent = true;
  selectedOption = letter;
  const isCorrect = letter === item.k;
  const prev = state.history[item.id];
  state.history[item.id] = {
    status: isCorrect ? 'ok' : 'err',
    attempts: (prev ? prev.attempts : 0) + 1,
    ts: Date.now()
  };
  if (isCorrect) {
    state.streak = (state.streak || 0) + 1;
    state.bestStreak = Math.max(state.bestStreak || 0, state.streak);
  } else {
    state.streak = 0;
  }
  persistState();
  renderCard();
}

function handleReveal() {
  if (answeredCurrent || !currentCardId) return;
  answeredCurrent = true;
  selectedOption = null;
  renderCard();
}

function renderStats() {
  const total = bank.length;
  const histEntries = Object.entries(state.history);
  const answered = histEntries.length;
  const correct = histEntries.filter(([, v]) => v.status === 'ok').length;
  const wrongEntries = histEntries.filter(([, v]) => v.status === 'err').sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0));
  const acc = answered ? Math.round((correct / answered) * 100) : 0;

  document.getElementById('kpiTotal').textContent = total;
  document.getElementById('kpiAns').textContent = answered;
  document.getElementById('kpiAcc').textContent = acc + '%';
  document.getElementById('kpiErr').textContent = wrongEntries.length;

  const segs = getSegments();
  document.getElementById('subBreakdown').innerHTML = segs.map(([name, cnt]) => {
    const items = bank.filter(x => x.s === name);
    const ans = items.filter(x => state.history[x.id]).length;
    const ok = items.filter(x => state.history[x.id] && state.history[x.id].status === 'ok').length;
    const pct = cnt ? Math.round((ans / cnt) * 100) : 0;
    const sAcc = ans ? Math.round((ok / ans) * 100) : 0;
    return `<div class="sub-row">
      <div class="sub-row-head">
        <span>${escapeHtml(name)}</span>
        <span>${ans}/${cnt} (${pct}%)${ans ? ` · ${sAcc}% OK` : ''}</span>
      </div>
      <div class="bar"><span style="width:${pct}%"></span></div>
    </div>`;
  }).join('');

  const errBox = document.getElementById('errList');
  if (wrongEntries.length === 0) {
    errBox.innerHTML = `<p style="color:var(--muted);font-size:0.88rem;margin:0;">No tienes preguntas erradas pendientes.</p>`;
    return;
  }
  const byId = Object.fromEntries(bank.map(x => [x.id, x]));
  errBox.innerHTML = wrongEntries.slice(0, 40).map(([id]) => {
    const item = byId[id];
    if (!item) return '';
    return `<button class="err-item" data-jump="${escapeHtml(id)}">
      <small>${escapeHtml(item.s)} · #${escapeHtml(item.id)}${item.t ? ' · ' + escapeHtml(item.t) : ''}</small>
      <span>${escapeHtml(item.q)}</span>
    </button>`;
  }).join('');
  errBox.querySelectorAll('.err-item').forEach(btn => {
    btn.addEventListener('click', () => {
      currentCardId = btn.dataset.jump;
      answeredCurrent = false;
      selectedOption = null;
      switchView('study');
      renderCard();
    });
  });
}

function switchView(v) {
  currentView = v;
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.view === v));
  document.getElementById('viewStudy').classList.toggle('hidden', v !== 'study');
  document.getElementById('viewStats').classList.toggle('hidden', v !== 'stats');
  document.getElementById('bottomBar').classList.toggle('hidden', v !== 'study');
  if (v === 'stats') renderStats();
  else renderCard();
}

function parseCSV(text) {
  const rows = [];
  let row = [], cell = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i], next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') { cell += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else cell += ch;
    } else {
      if (ch === '"') inQuotes = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && next === '\n') i++;
        row.push(cell);
        if (row.some(x => x.trim() !== '')) rows.push(row);
        row = []; cell = '';
      } else cell += ch;
    }
  }
  row.push(cell);
  if (row.some(x => x.trim() !== '')) rows.push(row);
  if (rows.length < 2) return [];
  return rows.slice(1).map((r, idx) => ({
    id: String(r[0] || idx + 1).trim(),
    s: String(r[1] || 'General').trim(),
    t: String(r[2] || '').trim(),
    q: String(r[3] || '').trim(),
    a: String(r[4] || '').trim(),
    b: String(r[5] || '').trim(),
    c: String(r[6] || '').trim(),
    d: String(r[7] || '').trim(),
    k: String(r[8] || '').trim().toUpperCase().slice(0, 1),
    e: String(r[9] || '').trim(),
    h: ''
  })).filter(x => x.q && ['A', 'B', 'C', 'D'].includes(x.k));
}

// Install prompt for Chrome Android
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  deferredInstallPrompt = e;
  document.getElementById('btnInstall').classList.remove('hidden');
  document.getElementById('btnInstallModal').classList.remove('hidden');
});

async function triggerInstall() {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  const { outcome } = await deferredInstallPrompt.userChoice;
  if (outcome === 'accepted') {
    showToast('App instalada');
    document.getElementById('btnInstall').classList.add('hidden');
    document.getElementById('btnInstallModal').classList.add('hidden');
  }
  deferredInstallPrompt = null;
}

// Event bindings
document.getElementById('btnInstall').addEventListener('click', triggerInstall);
document.getElementById('btnInstallModal').addEventListener('click', triggerInstall);
document.getElementById('btnSyncNow').addEventListener('click', async () => {
  await pullCloudState();
  await pushCloudState(true);
  renderCard();
  if (currentView === 'stats') renderStats();
});

document.getElementById('btnGoogleQuick').addEventListener('click', () => {
  if (currentUser) {
    renderAuthAreaModal();
    document.getElementById('modalBg').classList.add('show');
  } else {
    signInWithGoogle();
  }
});

document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => switchView(t.dataset.view)));
document.getElementById('selSegment').addEventListener('change', e => {
  state.segment = e.target.value;
  persistState();
  pickRandomCard();
});
document.querySelectorAll('#modePills .pill').forEach(btn => {
  btn.addEventListener('click', () => {
    state.mode = btn.dataset.mode;
    persistState();
    pickRandomCard();
  });
});
document.getElementById('btnSearchToggle').addEventListener('click', () => {
  const inp = document.getElementById('searchInput');
  const hidden = inp.classList.toggle('hidden');
  document.getElementById('btnSearchToggle').classList.toggle('active', !hidden);
  if (!hidden) inp.focus();
  else {
    inp.value = '';
    state.search = '';
    saveLocalState();
    pickRandomCard();
  }
});
let searchTimer;
document.getElementById('searchInput').addEventListener('input', e => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.search = e.target.value;
    saveLocalState();
    pickRandomCard();
  }, 180);
});
document.getElementById('btnFlag').addEventListener('click', () => {
  if (!currentCardId) return;
  if (state.flags[currentCardId]) delete state.flags[currentCardId];
  else state.flags[currentCardId] = true;
  persistState();
  renderCard();
});
document.getElementById('btnReveal').addEventListener('click', handleReveal);
document.getElementById('btnNext').addEventListener('click', pickRandomCard);
document.getElementById('btnTheme').addEventListener('click', () => {
  const cur = document.documentElement.getAttribute('data-theme') || 'light';
  applyTheme(cur === 'dark' ? 'light' : 'dark');
});

const modalBg = document.getElementById('modalBg');
document.getElementById('btnAccount').addEventListener('click', () => {
  renderAuthAreaModal();
  document.getElementById('resetConfirmBox').classList.add('hidden');
  modalBg.classList.add('show');
});
document.getElementById('btnModalClose').addEventListener('click', () => modalBg.classList.remove('show'));
modalBg.addEventListener('click', e => { if (e.target === modalBg) modalBg.classList.remove('show'); });

document.getElementById('btnExportProgress').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `progreso_flashcards_tmt_${currentUser ? currentUser.uid.slice(0, 6) : 'local'}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Progreso exportado');
});
document.getElementById('btnImportProgress').addEventListener('click', () => document.getElementById('fileImportProgress').click());
document.getElementById('fileImportProgress').addEventListener('change', e => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(reader.result);
      if (!parsed.history || typeof parsed.history !== 'object') throw new Error('Inválido');
      state = Object.assign(createEmptyState(), parsed);
      persistState();
      populateSegmentSelect();
      pickRandomCard();
      if (currentView === 'stats') renderStats();
      showToast('Progreso restaurado');
      modalBg.classList.remove('show');
    } catch (err) {
      showToast('Error al leer el archivo JSON');
    }
  };
  reader.readAsText(file);
  e.target.value = '';
});
document.getElementById('btnImportBank').addEventListener('click', () => document.getElementById('fileImportBank').click());
document.getElementById('fileImportBank').addEventListener('change', e => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      let parsed = [];
      if (file.name.toLowerCase().endsWith('.csv')) parsed = parseCSV(reader.result);
      else {
        parsed = JSON.parse(reader.result).map((x, idx) => ({
          id: String(x.id || idx + 1),
          s: x.s || x.sub || 'General',
          t: x.t || x.tema || '',
          q: x.q || '',
          a: x.a || '', b: x.b || '', c: x.c || '', d: x.d || '',
          k: String(x.k || x.ans || '').toUpperCase().slice(0, 1),
          e: x.e || x.exp || '',
          h: x.h || x.init_status || ''
        })).filter(x => x.q && ['A', 'B', 'C', 'D'].includes(x.k));
      }
      if (!parsed.length) throw new Error('Vacío');
      bank = parsed;
      try { localStorage.setItem(STORAGE_BANK, JSON.stringify(bank)); } catch (e2) {}
      populateSegmentSelect();
      pickRandomCard();
      showToast(`Banco cargado (${bank.length} preguntas)`);
      modalBg.classList.remove('show');
    } catch (err) {
      showToast('No se pudo importar el banco');
    }
  };
  reader.readAsText(file);
  e.target.value = '';
});
document.getElementById('btnResetAsk').addEventListener('click', () => document.getElementById('resetConfirmBox').classList.remove('hidden'));
document.getElementById('btnResetCancel').addEventListener('click', () => document.getElementById('resetConfirmBox').classList.add('hidden'));
document.getElementById('btnResetConfirm').addEventListener('click', () => {
  state.history = {};
  state.flags = {};
  state.streak = 0;
  persistState();
  document.getElementById('resetConfirmBox').classList.add('hidden');
  modalBg.classList.remove('show');
  pickRandomCard();
  if (currentView === 'stats') renderStats();
  showToast('Historial reiniciado');
});

document.addEventListener('keydown', e => {
  if (currentView !== 'study' || document.activeElement.tagName === 'INPUT') return;
  const k = e.key.toUpperCase();
  if (['A', 'B', 'C', 'D'].includes(k) && !answeredCurrent) handleAnswer(k);
  else if (k === ' ' || e.key === 'Enter') {
    e.preventDefault();
    pickRandomCard();
  }
});

// Register Service Worker
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

// Init
(async function init() {
  let savedTheme = 'light';
  try { savedTheme = localStorage.getItem(STORAGE_THEME) || 'light'; } catch (e) {}
  applyTheme(savedTheme);
  try {
    bank = await loadBankData();
  } catch (err) {
    document.getElementById('cardContent').innerHTML = `<div class="empty"><strong>Error cargando questions.json</strong>Verifica que el archivo esté en la misma carpeta del repositorio.</div>`;
    return;
  }
  state = loadLocalState();
  populateSegmentSelect();
  pickRandomCard();
  initFirebase();
})();
