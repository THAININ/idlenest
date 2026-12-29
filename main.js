const { app, BrowserWindow, WebContentsView, Tray, Menu, Notification, ipcMain, nativeTheme, powerMonitor, powerSaveBlocker, session } = require('electron');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Store } = require('./store');
const { History, duration } = require('./history');

// Mantém os jogos rodando com a janela minimizada, coberta ou na bandeja.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

const ICON = path.join(__dirname, 'assets', 'icon.png');
const TRAY_ICON = path.join(__dirname, 'assets', 'tray.png');
const RETRY_SECONDS = [5, 15, 30, 60, 120, 300];
const KEYWORD_INTERVAL = 15_000;
const ALLOWED_PERMISSIONS = new Set(['fullscreen', 'pointerLock', 'clipboard-sanitized-write', 'notifications']);

// Tempo, em ms, em que um clique ou tecla autoriza a página a abrir uma janela.
const GESTURE_MS = 5000;
const AWAY_MS = 5 * 60_000;
const RESUME_WAIT_MS = 5000;
const PROGRAM = /\.(sh|bash|run|bin|appimage|desktop|deb|rpm|flatpak|flatpakref|snap|jar|py|pl|exe|msi|bat|cmd|com|scr|ps1|vbs|apk|dmg|pkg)$/i;

let win, tray, store, history, pushTimer;
let awaySince = Date.now();
let lastTick = Date.now();
let blocker = null;
let quitting = false;
let focusedId = null;
let lastLayout = {};
let lastDrawn = Date.now();
let suspended = process.argv.includes('--hidden');
const running = new Map(); // id -> { view, status, attention, attempts, timer, ... }

const accounts = () => store.data.accounts;
const findAccount = (id) => accounts().find((a) => a.id === id);
const partitionOf = (id) => `persist:conta-${id}`;

function parseUrl(input) {
  const text = String(input || '').trim();
  const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Use um endereço http ou https.');
  return url.href;
}

/* ---------- estado enviado para a interface ---------- */

function snapshot() {
  const metrics = new Map(app.getAppMetrics().map((m) => [m.pid, m]));
  return {
    maximized: win.isMaximized(),
    settings: store.data.settings,
    history: history.recent(60),
    accounts: accounts().map((a) => {
      const r = running.get(a.id);
      const wc = r?.view.webContents;
      const m = wc && metrics.get(wc.getOSProcessId());
      return {
        ...a,
        status: r ? r.status : 'off',
        attention: r?.attention || '',
        icon: r?.icon || '',
        today: history.today(a.id),
        blank: !!r?.blank,
        currentUrl: wc?.getURL() || a.url,
        memMB: m ? Math.round(m.memory.workingSetSize / 1024) : 0,
        cpu: m ? Math.round(m.cpu.percentCPUUsage) : 0,
      };
    }),
  };
}

function push() {
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    if (win && !win.isDestroyed()) win.webContents.send('state', snapshot());
  }, 50);
}

/* ---------- alertas ---------- */

async function post(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

async function sendRemote(text) {
  const s = store.data.settings;
  const jobs = [];
  if (s.discordWebhook) {
    jobs.push(['Discord', post(s.discordWebhook, { content: text, allowed_mentions: { parse: [] } })]);
  }
  if (s.telegramToken && s.telegramChat) {
    jobs.push(['Telegram', post(`https://api.telegram.org/bot${s.telegramToken}/sendMessage`, { chat_id: s.telegramChat, text })]);
  }
  const errors = [];
  for (const [name, job] of jobs) {
    // A mensagem de erro não inclui a URL, que contém o token.
    try { await job; } catch (e) { errors.push(`${name}: ${/^HTTP/.test(e.message) ? e.message : 'falha de conexão'}`); }
  }
  return { sent: jobs.length - errors.length, errors };
}

function alertAccount(account, message) {
  const r = running.get(account.id);
  if (r) r.attention = message;
  if (store.data.settings.desktopAlerts && Notification.isSupported()) {
    const n = new Notification({ title: account.name, body: message, icon: ICON });
    n.on('click', () => { showWindow(); win.webContents.send('focus-account', account.id); });
    n.show();
  }
  sendRemote(`${account.name}: ${message}`).then(({ errors }) => {
    if (errors.length) console.error('Alerta não enviado:', errors.join('; '));
  });
  push();
}

/* ---------- histórico e energia ---------- */

function record(id, type, text) {
  if (history.add(id, findAccount(id)?.name || 'IdleNest', type, text)) push();
}

function countOnline() {
  const now = Date.now();
  const elapsed = now - lastTick;
  lastTick = now;
  // Um intervalo longo significa que o computador dormiu, e esse tempo não conta.
  if (elapsed > 60_000) return;
  for (const [id, r] of running) if (r.status === 'on') history.addOnline(id, elapsed, now);
}

// Impede só a suspensão automática; a tela ainda pode apagar.
function updateBlocker() {
  const needed = store.data.settings.keepAwake && running.size > 0;
  if (needed && blocker === null) blocker = powerSaveBlocker.start('prevent-app-suspension');
  else if (!needed && blocker !== null) { powerSaveBlocker.stop(blocker); blocker = null; }
}

// Depois da suspensão as conexões dos jogos morreram, então todos são recarregados.
function onResume() {
  record('', 'info', 'O computador voltou da suspensão. Contas recarregadas.');
  [...running].forEach(([id, r], i) => setTimeout(() => {
    if (running.get(id) === r && !r.timer) r.view.webContents.reload();
  }, RESUME_WAIT_MS + i * 700));
}

/* ---------- contas ---------- */

// O ícone é baixado pela sessão da própria conta e entregue à interface como data URL.
async function loadIcon(id, r, urls) {
  const url = urls.find((u) => /^https?:/.test(u));
  if (!url || r.iconUrl === url) return;
  r.iconUrl = url;
  try {
    const res = await session.fromPartition(partitionOf(id)).fetch(url, { signal: AbortSignal.timeout(10_000) });
    const type = (res.headers.get('content-type') || '').split(';')[0];
    const data = Buffer.from(await res.arrayBuffer());
    if (!res.ok || !/^image\/[\w.+-]+$/.test(type) || data.length > 200_000) return;
    r.icon = `data:${type};base64,${data.toString('base64')}`;
    push();
  } catch { /* sem ícone, a interface mostra a inicial do nome */ }
}


const readySessions = new WeakSet();

function setupSession(id) {
  const ses = session.fromPartition(partitionOf(id));
  if (readySessions.has(ses)) return;
  readySessions.add(ses);
  // Sem o identificador do Electron, que alguns sites recusam.
  ses.setUserAgent(ses.getUserAgent().replace(/\s(Electron|IdleNest|idlenest)\/\S+/g, ''));
  ses.setPermissionRequestHandler((_wc, permission, done) => done(ALLOWED_PERMISSIONS.has(permission)));
  ses.setPermissionCheckHandler((_wc, permission) => ALLOWED_PERMISSIONS.has(permission));
  ses.on('will-download', (e, item) => {
    const name = item.getFilename().slice(0, 80);
    if (PROGRAM.test(item.getFilename())) record(id, 'blocked', `Download de programa bloqueado: ${name}`);
    else if (!item.hasUserGesture()) record(id, 'blocked', `Download sem clique bloqueado: ${name}`);
    else return;
    e.preventDefault();
  });
}

function guardContents(id, wc) {
  let gesture = 0;
  wc.on('before-mouse-event', (_e, mouse) => { if (/^mouse(Down|Up)$/.test(mouse.type)) gesture = Date.now(); });
  wc.on('before-input-event', (_e, input) => { if (input.type === 'keyDown') gesture = Date.now(); });
  wc.setWindowOpenHandler(({ url }) => {
    if (!/^(https?:|about:blank)/i.test(url)) return { action: 'deny' };
    if (Date.now() - gesture > GESTURE_MS) {
      record(id, 'blocked', 'Pop-up sem clique bloqueado');
      return { action: 'deny' };
    }
    gesture = 0; // cada clique abre uma janela só
    return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, icon: ICON } };
  });
  wc.on('did-create-window', (child) => guardContents(id, child.webContents));
  wc.on('will-navigate', (e) => { if (!/^(https?|about|blob):/i.test(e.url)) e.preventDefault(); });
}

function startAccount(id) {
  const account = findAccount(id);
  if (!account || running.has(id)) return;
  setupSession(id);
  const view = new WebContentsView({
    webPreferences: { partition: partitionOf(id), sandbox: true, contextIsolation: true, backgroundThrottling: !!account.eco },
  });
  const wc = view.webContents;
  const r = { view, status: 'loading', attention: '', attempts: 0, timer: null, icon: '', iconUrl: '', blank: false, shown: false, keywordHit: false, checking: false, downSince: 0 };
  running.set(id, r);
  updateBlocker();

  // Precisa nascer visível: uma view que nunca apareceu fica com as animações paradas.
  // layout() a esconde logo em seguida, se for o caso.
  view.setBounds({ x: 0, y: 0, width: 1280, height: 720 });
  view.setBorderRadius(8);
  if (suspended) view.setVisible(false);
  win.contentView.addChildView(view);
  wc.setAudioMuted(!!account.muted);
  guardContents(id, wc);
  bindShortcuts(wc);

  wc.on('page-favicon-updated', (_e, urls) => loadIcon(id, r, urls));
  wc.on('did-navigate', (_e, _url, code) => {
    r.blank = false;
    if (code >= 500) return recover(id, `o servidor respondeu ${code}`);
    if (r.attempts > 1) alertAccount(findAccount(id), 'voltou ao ar.');
    markUp(id, r);
    clearTimeout(r.timer);
    r.timer = null;
    r.attempts = 0;
    r.status = 'on';
    push();
  });
  wc.on('did-navigate-in-page', push);
  wc.on('did-finish-load', () => {
    const acc = findAccount(id);
    wc.setZoomFactor(acc?.zoom || 1);
    if (!acc?.eco && !r.shown) wake(wc);
  });
  wc.on('did-fail-load', (_e, code, desc, _url, isMain) => {
    if (!isMain || code === -3) return;
    r.blank = true;
    recover(id, `não carregou (${desc || code})`);
  });
  wc.on('render-process-gone', (_e, d) => { 
    if (d.reason === 'clean-exit') return;
    r.blank = true;
    recover(id, `a página travou (${d.reason})`);
  });
  wc.on('unresponsive', () => {
    r.status = 'down';
    markDown(id, r, 'a página parou de responder');
    alertAccount(findAccount(id), 'a página parou de responder.');
  });
  wc.on('responsive', () => { r.status = 'on'; markUp(id, r); push(); });

  wc.loadURL(account.url).catch(() => {}); // falhas são tratadas em did-fail-load
  push();
}

// As várias tentativas de uma mesma queda contam como uma só.
function markDown(id, r, reason) {
  if (r.downSince) return;
  r.downSince = Date.now();
  record(id, 'down', `Caiu: ${reason}`);
}

function markUp(id, r) {
  if (!r.downSince) return;
  record(id, 'up', `Voltou em ${duration(Date.now() - r.downSince)}`);
  r.downSince = 0;
}

function recover(id, reason) {
  const r = running.get(id);
  if (!r || r.timer) return;
  const wait = RETRY_SECONDS[Math.min(r.attempts, RETRY_SECONDS.length - 1)];
  r.attempts += 1;
  r.status = 'down';
  markDown(id, r, reason);
  // Só avisa se a primeira recarga automática também falhar.
  if (r.attempts === 2) alertAccount(findAccount(id), `${reason}. Continuo tentando recarregar.`);
  r.timer = setTimeout(() => {
    r.timer = null;
    if (running.get(id) !== r) return;
    r.status = 'loading';
    const url = r.view.webContents.getURL();
    r.view.webContents.loadURL(/^https?:/.test(url) ? url : findAccount(id).url).catch(() => {});
    push();
  }, wait * 1000);
  push();
}

function stopAccount(id) {
  const r = running.get(id);
  if (!r) return;
  running.delete(id);
  clearTimeout(r.timer);
  win.contentView.removeChildView(r.view);
  r.view.webContents.close();
  updateBlocker();
  push();
}

async function checkKeywords() {
  for (const account of accounts()) {
    const r = running.get(account.id);
    const words = (account.keywords || '').split(',').map((w) => w.trim().toLowerCase()).filter(Boolean);
    if (!r || r.status !== 'on' || r.checking || !words.length) continue;
    r.checking = true;
    const code = `(() => { const t = (document.body?.innerText || '').toLowerCase(); return ${JSON.stringify(words)}.find((w) => t.includes(w)) || ''; })()`;
    // Muitos jogos rodam dentro de iframes, então todos os quadros são lidos.
    Promise.all(r.view.webContents.mainFrame.framesInSubtree.map((f) => f.executeJavaScript(code).catch(() => '')))
      .then((hits) => {
        const hit = hits.find(Boolean);
        if (hit && !r.keywordHit && findAccount(account.id)) {
          record(account.id, 'alert', `Apareceu "${hit}" na tela`);
          alertAccount(account, `apareceu "${hit}" na tela.`);
        }
        r.keywordHit = !!hit;
      })
      .finally(() => { r.checking = false; });
  }
}

/* ---------- exibição dos jogos ---------- */

// No Wayland, uma janela que não está sendo desenhada (minimizada, na bandeja ou coberta) congela as
// animações do que está nela. Uma view oculta não depende da janela e continua em velocidade normal,
// então os jogos saem da janela enquanto ela não é desenhada.
function applyLayout() {
  for (const [id, r] of running) {
    const b = lastLayout[id];
    r.shown = !suspended && !!b && b.width > 0 && b.height > 0;
    if (r.shown) r.view.setBounds({ x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) });
    r.view.setVisible(r.shown);
  }
}

function setSuspended(value) {
  if (!value) lastDrawn = Date.now();
  if (suspended === value) return;
  suspended = value;
  applyLayout();
  if (value) { awaySince = Date.now(); return; }
  if (Date.now() - awaySince < AWAY_MS) return;
  const summary = history.summary(awaySince);
  if (!summary) return;
  summary.stillDown = [...running.values()].filter((r) => r.downSince).length;
  win.webContents.send('welcome', summary);
}

// Uma página carregada sem nunca ter sido exibida começa com as animações paradas.
// Emular o foco por um instante a marca como visível, e sem throttling ela permanece assim.
async function wake(wc) {
  try {
    wc.debugger.attach();
    await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    await new Promise((r) => setTimeout(r, 300));
  } catch { /* a página fechou ou navegou; o próximo carregamento tenta de novo */ }
  try { wc.debugger.detach(); } catch { /* já desconectado */ }
}

/* ---------- janela, bandeja e atalhos ---------- */

function showWindow() {
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function bindShortcuts(wc) {
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown' || !input.control || input.alt || input.shift || input.meta) return;
    const key = input.key.toLowerCase();
    if (!/^([1-9]|g|d|r|l|b)$/.test(key)) return;
    e.preventDefault();
    if (key === 'l') win.webContents.focus();
    win.webContents.send('shortcut', key);
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: store.data.window.width, height: store.data.window.height, minWidth: 760, minHeight: 480,
    frame: false, show: !process.argv.includes('--hidden'),
    title: 'IdleNest', icon: ICON, backgroundColor: nativeTheme.shouldUseDarkColors ? '#15171c' : '#f5f6f8', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  bindShortcuts(win.webContents);
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  if (store.data.window.maximized && win.isVisible()) win.maximize();
  win.on('hide', () => setSuspended(true));
  win.on('minimize', () => setSuspended(true));
  for (const event of ['show', 'restore', 'focus']) win.on(event, () => setSuspended(false));
  win.on('maximize', push);
  win.on('unmaximize', push);
  win.on('close', (e) => {
    const { width, height } = win.getNormalBounds();
    store.data.window = { width, height, maximized: win.isMaximized() };
    store.save();
    // Sem bandeja não haveria como reabrir a janela, então fechar encerra o app.
    if (!quitting && tray) { e.preventDefault(); win.hide(); }
  });
}

function createTray() {
  tray = new Tray(TRAY_ICON);
  tray.setToolTip('IdleNest');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Abrir', click: showWindow },
    { type: 'separator' },
    { label: 'Sair', click: () => app.quit() },
  ]));
  tray.on('click', () => (win.isVisible() ? win.hide() : showWindow()));
}

/* ---------- comandos da interface ---------- */

const api = {
  state: () => snapshot(),

  // A interface chama isto a cada quadro desenhado, no máximo uma vez por segundo.
  drawn() {
    lastDrawn = Date.now();
    if (win.isVisible() && !win.isMinimized()) setSuspended(false);
  },

  window(action) {
    if (action === 'minimize') { setSuspended(true); win.minimize(); }
    else if (action === 'maximize') (win.isMaximized() ? win.unmaximize() : win.maximize());
    else if (action === 'close') win.close();
  },

  saveAccount(input) {
    const name = String(input.name || '').trim();
    if (!name) throw new Error('Dê um nome para a conta.');
    const fields = {
      name,
      url: parseUrl(input.url),
      group: String(input.group || '').trim(),
      keywords: String(input.keywords || '').trim(),
      zoom: Math.min(3, Math.max(0.3, Number(input.zoom) || 1)),
      eco: !!input.eco,
    };
    let account = findAccount(input.id);
    if (!account) {
      account = { id: randomUUID(), muted: false, enabled: true, ...fields };
      accounts().push(account);
      startAccount(account.id);
    } else {
      const urlChanged = account.url !== fields.url;
      Object.assign(account, fields);
      const r = running.get(account.id);
      if (r) {
        r.keywordHit = false;
        r.view.webContents.setZoomFactor(account.zoom);
        r.view.webContents.setBackgroundThrottling(account.eco);
        if (urlChanged) r.view.webContents.loadURL(account.url).catch(() => {});
      }
    }
    store.save();
    push();
    return account.id;
  },

  async removeAccount(id) {
    if (!findAccount(id)) return;
    stopAccount(id);
    history.forget(id);
    history.save();
    store.data.accounts = accounts().filter((a) => a.id !== id);
    store.save();
    push();
    const ses = session.fromPartition(partitionOf(id));
    await ses.clearStorageData();
    await ses.clearCache();
  },

  toggle(id, field) {
    const account = findAccount(id);
    if (!account || !['muted', 'enabled'].includes(field)) return;
    account[field] = !account[field];
    if (field === 'muted') running.get(id)?.view.webContents.setAudioMuted(account.muted);
    else {
      if (account.enabled) startAccount(id); else stopAccount(id);
      record(id, account.enabled ? 'on' : 'off', account.enabled ? 'Ligada' : 'Desligada');
    }
    store.save();
    push();
  },

  navigate(id, action, url) {
    const r = running.get(id);
    if (!r) return;
    const wc = r.view.webContents;
    if (action === 'back') wc.navigationHistory.goBack();
    else if (action === 'forward') wc.navigationHistory.goForward();
    else if (action === 'reload') wc.reload();
    else if (action === 'home') wc.loadURL(findAccount(id).url).catch(() => {});
    else if (action === 'go') wc.loadURL(parseUrl(url)).catch(() => {});
  },

  // A interface calcula o layout em HTML e informa onde cada jogo deve aparecer.
  layout(rects, focused) {
    focusedId = focused;
    lastLayout = rects;
    applyLayout();
    const r = running.get(focusedId);
    if (r?.attention && win.isFocused()) { r.attention = ''; push(); }
  },

  saveSettings(input) {
    const s = {
      desktopAlerts: !!input.desktopAlerts,
      keepAwake: !!input.keepAwake,
      discordWebhook: String(input.discordWebhook || '').trim(),
      telegramToken: String(input.telegramToken || '').trim(),
      telegramChat: String(input.telegramChat || '').trim(),
    };
    if (s.discordWebhook && !/^https:\/\/(\w+\.)?discord(app)?\.com\/api\/webhooks\//.test(s.discordWebhook)) {
      throw new Error('O webhook do Discord deve começar com https://discord.com/api/webhooks/');
    }
    if (s.telegramToken && !/^\d+:[\w-]+$/.test(s.telegramToken)) throw new Error('Token do Telegram inválido.');
    store.data.settings = s;
    store.save();
    updateBlocker();
    push();
  },

  testAlerts: () => sendRemote('Teste do IdleNest: os alertas estão funcionando.'),
};

ipcMain.handle('api', async (event, method, ...args) => {
  if (event.sender !== win.webContents || !Object.hasOwn(api, method)) throw new Error('Comando recusado.');
  try { return { ok: await api[method](...args) }; } catch (e) {
    return { error: e.code === 'ERR_INVALID_URL' ? 'Endereço inválido.' : e.message };
  }
});

/* ---------- início ---------- */

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => win && showWindow());
  app.on('before-quit', () => {
    quitting = true;
    if (history) { countOnline(); history.save(); }
  });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    store = new Store(app.getPath('userData'));
    history = new History(app.getPath('userData'));
    createWindow();
    try { createTray(); } catch (e) { console.error('Bandeja indisponível:', e.message); }
    // Abre uma conta por vez para não saturar a CPU.
    accounts().filter((a) => a.enabled).forEach((a, i) => setTimeout(() => {
      if (findAccount(a.id)?.enabled) startAccount(a.id);
    }, i * 700));
    setInterval(() => { if (Date.now() - lastDrawn > 3000) setSuspended(true); }, 1000);
    powerMonitor.on('resume', onResume);
    setInterval(countOnline, 10_000);
    setInterval(() => history.save(), 60_000);
    setInterval(checkKeywords, KEYWORD_INTERVAL);
    setInterval(() => { if (win.isVisible()) push(); }, 3000);
  });
}
