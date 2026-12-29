// Instala, abre, atualiza e desinstala de verdade, dentro de uma home temporária.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert');

const version = require('../package.json').version;
const run = path.join(__dirname, `../dist/IdleNest-${version}-x86_64.run`);
const home = fs.mkdtempSync(path.join(os.homedir(), '.cache/idlenest-test-'));
const env = { ...process.env, HOME: home, XDG_DATA_HOME: `${home}/data dir`, XDG_CONFIG_HOME: `${home}/config`, XDG_CACHE_HOME: `${home}/cache` };
const dest = `${home}/data dir/idlenest`;
const menu = `${home}/data dir/applications/idlenest.desktop`;
const autostart = `${home}/config/autostart/idlenest.desktop`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let port = 9400 + Math.floor(Math.random() * 400);

async function until(what, fn, ms = 20_000) {
  const end = Date.now() + ms;
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch { /* ainda não */ }
    if (Date.now() > end) throw new Error(`tempo esgotado: ${what}`);
    await sleep(150);
  }
}
async function open(cmd, args) {
  const p = ++port;
  const child = spawn(cmd, [...args, `--remote-debugging-port=${p}`], { env, stdio: 'pipe' });
  let log = '';
  child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  const exited = new Promise((r) => child.on('close', r));
  const page = await until(`janela de ${path.basename(cmd)}`, async () => (await (await fetch(`http://127.0.0.1:${p}/json`)).json()).find((t) => t.url.endsWith('index.html')))
    .catch((e) => { child.kill(); throw new Error(`${e.message}\n${log}`); });
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const wait = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); wait.get(d.id)?.(d); wait.delete(d.id); };
  const send = (method, params) => new Promise((r) => { wait.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const js = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
    return r.result.result.value;
  };
  const shot = async (n) => process.env.SHOTS && fs.writeFileSync(path.join(process.env.SHOTS, n), Buffer.from((await send('Page.captureScreenshot', {})).result.data, 'base64'));
  const at = (name) => until(`etapa ${name}`, async () => (await js('page')) === name, 40_000);
  return { js, shot, at, exited, child, next: () => js(`document.getElementById('next').click()`) };
}

(async () => {
  let w;
  try {
    w = await open(run, []);
    await w.at('welcome'); await w.shot('setup1.png'); await w.next(); await w.at('options');
    fs.mkdirSync(`${home}/ocupada`); fs.writeFileSync(`${home}/ocupada/meu.txt`, 'x');
    await w.js(`$('dest').value='${home}/ocupada'`); await w.next();
    await until('recusa de pasta ocupada', () => w.js(`$('error').textContent.includes('outros arquivos')`));
    await w.js(`$('dest').value='${dest}'; $('autostart').checked=true; $('error').textContent=''`);
    await w.shot('setup2.png'); await w.next(); await w.at('done'); await w.shot('setup3.png');
    await w.js(`$('launch').checked=false`); w.next(); await w.exited;
    assert.ok(fs.existsSync(`${dest}/idlenest`) && fs.existsSync(menu));
    assert.match(fs.readFileSync(autostart, 'utf8'), /--hidden/);
    assert.deepEqual(fs.readdirSync(`${home}/cache`).filter((n) => n.startsWith('idlenest-setup')), [], 'temporários limpos');
    console.log('ok instalação');

    // Início oculto: o jogo precisa rodar mesmo sem a janela ter aparecido.
    const cfg = `${home}/config/IdleNest`;
    fs.mkdirSync(cfg, { recursive: true });
    fs.writeFileSync(`${home}/jogo.html`, '');
    const server = require('node:http').createServer((_q, s) => { s.setHeader('content-type', 'text/html'); s.end('<script>t=0;f=0;setInterval(()=>t++,100);(function l(){f++;requestAnimationFrame(l)})()</script>'); }).listen(0, '127.0.0.1');
    await sleep(100);
    const base = `http://127.0.0.1:${server.address().port}/`;
    fs.writeFileSync(`${cfg}/config.json`, JSON.stringify({ accounts: [{ id: 'x', name: 'Jogo', url: base, group: '', keywords: '', zoom: 1, enabled: true }] }));
    w = await open(`${dest}/idlenest`, ['--hidden']);
    const game = await until('jogo', async () => (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.url === base));
    const gws = new WebSocket(game.webSocketDebuggerUrl);
    await new Promise((r) => { gws.onopen = r; });
    const read = () => new Promise((r) => { gws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id === 1) r(d.result.result.value); }; gws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: '[t,f]', returnByValue: true } })); });
    await sleep(1500); const a = await read(); await sleep(3000); const b = await read();
    console.log('oculto em 3 s: timers', b[0] - a[0], 'quadros', b[1] - a[1]);
    gws.close();
    assert.ok(b[0] - a[0] >= 24, 'timers no início oculto');
    assert.ok(b[1] - a[1] > 30, 'animação no início oculto');

    // Atualização: recusa com o app aberto, funciona com ele fechado.
    const app = w;
    w = await open(run, []); await w.at('welcome'); await w.next(); await w.next();
    await until('recusa com app aberto', () => w.js(`$('error').textContent.includes('está aberto')`));
    app.child.kill(); await app.exited; server.close();
    fs.writeFileSync(`${dest}/resources/velho.txt`, 'x');
    await w.next(); await w.at('done');
    assert.equal(await w.js(`$('doneTitle').textContent`), 'IdleNest atualizado');
    await w.js(`$('launch').checked=false`); w.next(); await w.exited;
    assert.ok(!fs.existsSync(`${dest}/resources/velho.txt`) && !fs.existsSync(autostart));
    console.log('ok atualização');

    fs.writeFileSync(`${dest}/anotacao.txt`, 'do usuário');
    w = await open(`${dest}/idlenest`, ['--uninstall']);
    await w.at('confirm'); await w.shot('setup4.png'); await w.next(); await w.at('done'); w.next(); await w.exited;
    assert.deepEqual(fs.readdirSync(dest), ['anotacao.txt'], 'preserva arquivo alheio');
    assert.ok(!fs.existsSync(menu) && fs.existsSync(`${cfg}/config.json`));
    console.log('ok desinstalação\nTUDO OK');
  } catch (e) { console.error('FALHOU', e); w?.child.kill(); process.exitCode = 1; await sleep(1000); }
  fs.rmSync(home, { recursive: true, force: true });
  process.exit();
})();
