const { app, BrowserWindow, ipcMain, dialog, Menu } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const lib = require('./install');

const uninstalling = process.argv.includes('--uninstall');
const source = path.dirname(process.execPath);
const version = require('../package.json').version;

// Perfil temporário: o assistente não toca nos dados do app.
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'idlenest-setup-'));
app.setPath('userData', profile);
app.on('quit', () => fs.rmSync(profile, { recursive: true, force: true }));

let win;
let busy = false;
let installed = null;

async function exclusive(fn) {
  if (busy) throw new Error('Aguarde a operação atual terminar.');
  busy = true;
  try { return await fn(); } finally { busy = false; }
}

const api = {
  info: () => ({ uninstalling, version, dest: uninstalling ? source : lib.defaultDest(), userData: lib.USER_DATA }),
  check: (dest) => ({ current: lib.checkDest(path.resolve(String(dest))) }),
  async browse() {
    const r = await dialog.showOpenDialog(win, { title: 'Onde instalar', properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : path.join(r.filePaths[0], 'idlenest');
  },
  install: (o) => exclusive(async () => {
    let last = 0;
    await lib.install({
      source, version, dest: String(o.dest), desktopDir: app.getPath('desktop'),
      menu: !!o.menu, desktop: !!o.desktop, autostart: !!o.autostart,
    }, (p) => {
      if (p - last < 0.01 && p < 1) return;
      last = p;
      win.webContents.send('progress', p);
    });
    installed = path.resolve(String(o.dest));
  }),
  uninstall: (o) => exclusive(() => lib.uninstall({ dest: source, eraseData: !!o.eraseData })),
  finish(launch) {
    if (launch && installed) spawn(path.join(installed, 'idlenest'), [], { detached: true, stdio: 'ignore', cwd: os.homedir() }).unref();
    app.quit();
  },
};

ipcMain.handle('setup', async (event, method, ...args) => {
  if (event.sender !== win.webContents || !Object.hasOwn(api, method)) return { error: 'Comando recusado.' };
  try { return { ok: await api[method](...args) }; } catch (e) { return { error: e.message }; }
});

app.on('window-all-closed', () => app.quit());
app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    width: 720, height: 480, resizable: false, maximizable: false, frame: false,
    title: uninstalling ? 'Desinstalar IdleNest' : 'Instalar IdleNest',
    icon: path.join(__dirname, '../assets/icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.on('close', (e) => { if (busy) e.preventDefault(); }); // não interrompe a cópia no meio
  win.loadFile(path.join(__dirname, 'index.html'));
});
