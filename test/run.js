// Roda os cenários em paralelo, cada um com seu próprio perfil temporário.
const { spawn } = require('node:child_process');
const path = require('node:path');

for (const name of ['fundo', 'alerta', 'recuperacao', 'protecao']) {
  const p = spawn('electron43', [path.join(__dirname, 'smoke.js'), name], { timeout: 60_000 });
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { out += d; });
  p.on('error', (e) => { out += e.message; });
  p.on('close', (code) => {
    const ok = code === 0 && out.includes('TUDO OK');
    if (!ok) process.exitCode = 1;
    console.log(`== ${name}: ${ok ? 'ok' : `FALHOU (${code})`}\n${out}`);
  });
}
