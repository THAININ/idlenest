// Histórico das contas: eventos recentes, tempo ligado e quedas por dia.
const fs = require('node:fs');
const path = require('node:path');
const { writeJson } = require('./store');

const MAX_EVENTS = 500;
const KEEP_DAYS = 7;
const REPEAT_MS = 60_000;

function dayKey(time) {
  const d = new Date(time);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function duration(ms) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const min = Math.floor(s / 60);
  if (min < 60) return `${min} min`;
  return min % 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min / 60} h`;
}

class History {
  constructor(dir) {
    this.file = path.join(dir, 'historico.json');
    this.events = [];
    this.days = {};
    this.dirty = false;
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (Array.isArray(saved.events)) this.events = saved.events;
      if (saved.days && typeof saved.days === 'object') this.days = saved.days;
    } catch { /* primeira vez ou arquivo ilegível: começa vazio */ }
    this.prune();
  }

  day(id, time = Date.now()) {
    const accounts = this.days[dayKey(time)] ||= {};
    return accounts[id] ||= { online: 0, drops: 0 };
  }

  // Tipos: down, up, alert, blocked, on, off e info.
  add(id, name, type, text, time = Date.now()) {
    // Uma página que insiste em abrir pop-ups não pode encher o histórico.
    if (type === 'blocked' && this.events.some((e) => e.id === id && e.text === text && time - e.at < REPEAT_MS)) return false;
    this.events.push({ at: time, id, name, type, text });
    if (type === 'down') this.day(id, time).drops += 1;
    this.prune(time);
    this.dirty = true;
    return true;
  }

  addOnline(id, ms, time = Date.now()) {
    this.day(id, time).online += ms;
    this.dirty = true;
  }

  today(id, time = Date.now()) {
    return this.days[dayKey(time)]?.[id] || { online: 0, drops: 0 };
  }

  recent(count) { return this.events.slice(-count).reverse(); }

  // Resumo da ausência, ou null se nada aconteceu.
  summary(since, now = Date.now()) {
    const events = this.events.filter((e) => e.at >= since);
    const count = (type) => events.filter((e) => e.type === type).length;
    const result = { away: duration(now - since), drops: count('down'), returned: count('up'), alerts: count('alert') };
    return result.drops || result.returned || result.alerts ? result : null;
  }

  forget(id) {
    this.events = this.events.filter((e) => e.id !== id);
    for (const accounts of Object.values(this.days)) delete accounts[id];
    this.dirty = true;
  }

  prune(time = Date.now()) {
    const oldest = time - KEEP_DAYS * 86_400_000;
    this.events = this.events.filter((e) => e.at >= oldest).slice(-MAX_EVENTS);
    for (const key of Object.keys(this.days)) if (key < dayKey(oldest)) delete this.days[key];
  }

  save() {
    if (!this.dirty) return;
    writeJson(this.file, { events: this.events, days: this.days });
    this.dirty = false;
  }
}

module.exports = { History, duration };
