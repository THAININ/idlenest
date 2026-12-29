// Teste de ponta a ponta com servidor local e perfil temporário.
const { app, webContents, BrowserWindow } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert');

// Cenários independentes: fundo, alerta, recuperacao. Veja run.js.
const scenario = process.argv.at(-1);
assert.ok(['fundo', 'alerta', 'recuperacao'].includes(scenario), 'informe o cenário');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'idlenest-test-'));
app.setPath('userData', dir);
let fail = false;
const server = http.createServer((q, s) => {
  if (fail) { s.statusCode = 503; return s.end('fora'); }
  if (q.url === '/icon.png') { s.setHeader('content-type', 'image/png'); return s.end(fs.readFileSync(path.join(__dirname, '../assets/logo.png'))); }
  s.setHeader('content-type', 'text/html');
  s.end(`<link rel="icon" href="/icon.png"><body style="background:#264">jogo<script>
    window.t=0;window.f=0;setInterval(()=>t++,100);(function l(){f++;requestAnimationFrame(l)})();
    document.cookie=document.cookie||'id='+Math.random()+';max-age=9999';</script></body>`);
}).listen(0, '127.0.0.1');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
require('../main.js');

app.whenReady().then(async () => {
  try {
    await sleep(1500);
    const base = `http://127.0.0.1:${server.address().port}/`;
    const win = BrowserWindow.getAllWindows()[0];
    const ui = (c) => win.webContents.executeJavaScript(c);
    const shot = async (n) => process.env.SHOTS && fs.writeFileSync(path.join(process.env.SHOTS, n), (await win.webContents.capturePage()).toPNG());
    await shot('vazio.png');
    for (const n of ['Conta principal', 'Conta reserva']) await ui(`nest.call('saveAccount',{name:'${n}',url:'${base}',group:'G',keywords:'energia'})`);
    await sleep(1500);
    const games = webContents.getAllWebContents().filter((w) => w.getURL().startsWith(base));
    assert.equal(games.length, 2);
    const cookies = await Promise.all(games.map((g) => g.executeJavaScript('document.cookie')));
    assert.ok(cookies[0] && cookies[1] && cookies[0] !== cookies[1], 'sessões isoladas');
    console.log('ok sessões isoladas');
    assert.ok(!/electron|idlenest/i.test(games[0].getUserAgent()), games[0].getUserAgent());

    assert.ok((await ui(`nest.call('state')`)).accounts.every((a) => a.icon.startsWith('data:image/png')), 'ícones');
        const rate = async (label) => {
      const read = () => Promise.all(games.map((g) => g.executeJavaScript('[t,f,document.visibilityState]')));
      const a = await read(); await sleep(3000); const b = await read();
      const out = b.map((x, i) => ({ timer: x[0] - a[i][0], frames: x[1] - a[i][1], vis: x[2] }));
      console.log(label, JSON.stringify(out));
      out.forEach((o) => assert.ok(o.timer >= 24, `${label}: timers desacelerados`));
      out.forEach((o) => assert.ok(o.frames > 30, `${label}: animação parada`));
    };
    if (scenario === 'fundo') {
    await rate('foco');
    await ui(`nest.call('window','minimize')`); await sleep(1000); await rate('minimizada no foco');
    win.restore(); win.show(); await sleep(800); await ui(`setMode('grid')`); await sleep(500);
    win.close(); await sleep(300); await rate('bandeja na grade'); win.show(); await sleep(500);
    await ui(`setMode('grid')`); await sleep(500); await shot('grade.png'); await rate('grade');
    await ui(`setMode('panel')`); await sleep(500); await shot('painel.png'); await rate('painel');
    win.close(); await rate('bandeja');
    assert.ok(!win.isDestroyed()); win.show();
    await ui(`setMode('focus')`); await sleep(500); await shot('foco.png');
    await ui(`openAccount()`); await sleep(300); await shot('dialogo.png'); await ui(`document.querySelector('dialog[open]').close()`);
    require('electron').nativeTheme.themeSource = 'light'; await ui(`setMode('panel')`); await sleep(500); await shot('claro.png');

    }
    let st;
    if (scenario === 'alerta') {
    await assert.rejects(ui(`nest.call('saveAccount',{name:'x',url:'file:///etc/passwd'})`));
    await games[0].executeJavaScript(`document.body.append('Energia cheia')`);
    await sleep(16000);
    st = await ui(`nest.call('state')`);
    assert.ok(st.accounts.some((a) => a.attention.includes('energia')) , 'alerta de palavra');
    console.log('ok palavra-chave');

    }
    if (scenario === 'recuperacao') {
    fail = true; games[1].reload(); await sleep(1000);
    st = await ui(`nest.call('state')`);
    assert.ok(st.accounts.some((a) => a.status === 'down'), 'detecta queda');
    fail = false; await sleep(6000);
    const pids = games.map((g) => g.getOSProcessId());
    pids.forEach((pid) => process.kill(pid, 'SIGKILL')); await sleep(1500);
    st = await ui(`nest.call('state')`);
    assert.deepEqual(st.accounts.map((a) => a.status), ['down', 'down'], 'detecta o crash');
    await shot('queda.png'); await sleep(5500);
    st = await ui(`nest.call('state')`);
    assert.deepEqual(st.accounts.map((a) => a.status), ['on', 'on']);
    games.forEach((g, n) => assert.notEqual(g.getOSProcessId(), pids[n], 'processo novo'));
    await rate('depois do crash');
    console.log('ok recuperação de 503 e de crash');

    }
    st = await ui(`nest.call('state')`);
    await ui(`nest.call('removeAccount','${st.accounts[0].id}')`);
    const cfg = path.join(dir, 'config.json');
    assert.equal(JSON.parse(fs.readFileSync(cfg)).accounts.length, 1);
    assert.equal(fs.statSync(cfg).mode & 0o777, 0o600);
    console.log('TUDO OK');
  } catch (e) { console.error('FALHOU', e); process.exitCode = 1; }
  fs.rmSync(dir, { recursive: true, force: true });
  app.exit(process.exitCode || 0);
});
