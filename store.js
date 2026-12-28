// Configuração em JSON, gravada de forma atômica e legível só pelo usuário.
const fs = require('node:fs');
const path = require('node:path');

const DEFAULTS = {
  window: { width: 1280, height: 800, maximized: false },
  accounts: [],
  settings: { desktopAlerts: true, discordWebhook: '', telegramToken: '', telegramChat: '' },
};

class Store {
  constructor(dir) {
    this.file = path.join(dir, 'config.json');
    this.data = structuredClone(DEFAULTS);
    let raw;
    try { raw = fs.readFileSync(this.file, 'utf8'); } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      return;
    }
    try {
      const saved = JSON.parse(raw);
      this.data.accounts = saved.accounts || [];
      Object.assign(this.data.settings, saved.settings);
      Object.assign(this.data.window, saved.window);
    } catch {
      // Nunca sobrescreve um arquivo corrompido: guarda uma cópia.
      fs.renameSync(this.file, `${this.file}.corrompido-${Date.now()}`);
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
}

module.exports = { Store };
