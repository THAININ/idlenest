// Operações de instalação, só na pasta do usuário e sem privilégios de administrador.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const MARKER = '.idlenest-install.json';
const home = os.homedir();
const dataHome = process.env.XDG_DATA_HOME || path.join(home, '.local/share');
const configHome = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
const MENU = path.join(dataHome, 'applications/idlenest.desktop');
const AUTOSTART = path.join(configHome, 'autostart/idlenest.desktop');
const USER_DATA = path.join(configHome, 'IdleNest');

const exists = (p) => fs.lstatSync(p, { throwIfNoEntry: false });

function readMarker(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, MARKER), 'utf8')); } catch { return null; }
}

function defaultDest() {
  try {
    const found = fs.readFileSync(MENU, 'utf8').match(/^X-IdleNest-Path=(.+)$/m)?.[1];
    if (found && readMarker(found)) return found;
  } catch { /* primeira instalação */ }
  return path.join(dataHome, 'idlenest');
}

// Retorna a versão já instalada na pasta, ou null; lança erro se a pasta não serve.
function checkDest(dest) {
  if (!path.isAbsolute(dest) || /[\x00-\x1f]/.test(dest)) throw new Error('Informe o caminho completo da pasta.');
  const st = exists(dest);
  if (st && !st.isDirectory()) throw new Error('Esse caminho já existe e não é uma pasta.');
  const marker = st ? readMarker(dest) : null;
  if (st && !marker && fs.readdirSync(dest).length) throw new Error('Essa pasta já tem outros arquivos. Escolha uma pasta vazia ou nova.');
  let parent = path.dirname(dest);
  while (!fs.existsSync(parent)) parent = path.dirname(parent);
  try { fs.accessSync(parent, fs.constants.W_OK); } catch { throw new Error('Você não tem permissão para gravar nessa pasta.'); }
  const s = fs.statfsSync(parent);
  if (s.bavail * s.bsize < 600e6) throw new Error('Não há espaço suficiente. São necessários cerca de 600 MB livres.');
  return marker?.version || null;
}

// O app mantém um SingletonLock no formato "máquina-pid" enquanto está aberto.
function isRunning() {
  try {
    const pid = fs.readlinkSync(path.join(USER_DATA, 'SingletonLock')).split('-').at(-1);
    return /idlenest|electron/i.test(fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8'));
  } catch { return false; }
}
function requireClosed() {
  if (isRunning()) throw new Error('O IdleNest está aberto. Clique em "Sair" no ícone da bandeja e tente de novo.');
}

function desktopEntry(dest, { hidden = false } = {}) {
  const quote = (p) => `"${p.replace(/[\\"`$]/g, '\\$&').replace(/\\/g, '\\\\').replace(/%/g, '%%')}"`;
  const exe = quote(path.join(dest, 'idlenest'));
  return `[Desktop Entry]
Type=Application
Name=IdleNest
Comment=Navegador multi-conta para jogos idle
Exec=${exe}${hidden ? ' --hidden' : ''}
Icon=${path.join(dest, 'resources/app/assets/icon.png').replace(/\\/g, '\\\\')}
Categories=Game;
Terminal=false
StartupWMClass=idlenest
X-IdleNest-Path=${dest}
Actions=uninstall;

[Desktop Action uninstall]
Name=Desinstalar
Exec=${exe} --uninstall
`;
}

function removeShortcuts(list, dest) {
  for (const file of list || []) {
    if (path.basename(file) !== 'idlenest.desktop') continue;
    try {
      if (fs.readFileSync(file, 'utf8').includes(`X-IdleNest-Path=${dest}\n`)) fs.unlinkSync(file);
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
}

// Apaga só o que o instalador criou; arquivos de outra origem ficam onde estão.
async function removeInstalled(dir, marker) {
  for (const name of marker.entries) {
    if (path.basename(name) === name && name !== '..' && name !== '.') await fsp.rm(path.join(dir, name), { recursive: true, force: true });
  }
  await fsp.rm(path.join(dir, MARKER), { force: true });
  await fsp.rmdir(dir).catch((e) => { if (e.code !== 'ENOTEMPTY') throw e; });
}

async function listFiles(root, rel = '') {
  const out = [];
  for (const e of await fsp.readdir(path.join(root, rel), { withFileTypes: true })) {
    const r = path.join(rel, e.name);
    if (e.isDirectory()) out.push(...await listFiles(root, r));
    else out.push({ rel: r, link: e.isSymbolicLink(), size: e.isFile() ? (await fsp.stat(path.join(root, r))).size : 0 });
  }
  return out;
}

async function install({ source, dest, version, desktopDir, menu, desktop, autostart }, progress) {
  dest = path.resolve(dest);
  checkDest(dest);
  requireClosed();
  if (!fs.existsSync(path.join(source, 'idlenest'))) throw new Error('Rode o instalador pelo arquivo .run.');

  const staging = `${dest}.novo-${process.pid}`;
  const retired = `${dest}.antigo-${process.pid}`;
  const old = exists(dest) ? readMarker(dest) : null;
  const shortcuts = [menu && MENU, desktop && path.join(desktopDir, 'idlenest.desktop'), autostart && AUTOSTART].filter(Boolean);
  try {
    const files = await listFiles(source);
    const total = files.reduce((n, f) => n + f.size, 0);
    let done = 0;
    for (const f of files) {
      const from = path.join(source, f.rel);
      const to = path.join(staging, f.rel);
      await fsp.mkdir(path.dirname(to), { recursive: true });
      if (f.link) await fsp.symlink(await fsp.readlink(from), to);
      else await fsp.copyFile(from, to);
      done += f.size;
      progress(done / total);
    }
    const marker = { version, entries: await fsp.readdir(source), shortcuts };
    await fsp.writeFile(path.join(staging, MARKER), JSON.stringify(marker, null, 2));
    // A versão antiga só sai do lugar quando a nova está completa.
    if (old) await fsp.rename(dest, retired);
    else if (exists(dest)) await fsp.rmdir(dest);
    try { await fsp.rename(staging, dest); } catch (e) {
      if (old) await fsp.rename(retired, dest);
      throw e;
    }
  } catch (e) {
    await fsp.rm(staging, { recursive: true, force: true });
    throw e;
  }
  if (old) {
    removeShortcuts(old.shortcuts, dest);
    await removeInstalled(retired, old);
  }
  for (const file of shortcuts) {
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, desktopEntry(dest, { hidden: file === AUTOSTART }), { mode: 0o755 });
  }
}

async function uninstall({ dest, eraseData }) {
  const marker = readMarker(dest);
  if (!marker) throw new Error('Não encontrei uma instalação do IdleNest aqui.');
  requireClosed();
  removeShortcuts(marker.shortcuts, dest);
  if (eraseData) await fsp.rm(USER_DATA, { recursive: true, force: true });
  await removeInstalled(dest, marker);
}

module.exports = { install, uninstall, checkDest, defaultDest, isRunning, USER_DATA };
