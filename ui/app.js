const $ = (s) => document.querySelector(s);
const STATUS = { on: 'Rodando', loading: 'Carregando', down: 'Fora do ar', off: 'Desligada' };
let state = { accounts: [], settings: {}, history: [] };
let mode = localStorage.mode || 'focus';
let group = localStorage.group || '';
let current = localStorage.current || '';
let editing = null;
let stageKey = '';

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
const ICONS = {
  minimize: 'M6 12h12', maximize: 'M6 6h12v12H6z', restore: 'M5 9h10v10H5zM9 9V5h10v10h-4', close: 'M6 6l12 12M18 6L6 18',
  sidebar: 'M4 5h16v14H4zM9 5v14', focus: 'M4 5h16v14H4z', grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  panel: 'M5 20V11M12 20V4M19 20v-6', plus: 'M12 5v14M5 12h14',
  settings: 'M4 8h9M17 8h3M4 16h3M11 16h9M13 8a2 2 0 1 0 4 0 2 2 0 1 0-4 0M7 16a2 2 0 1 0 4 0 2 2 0 1 0-4 0', back: 'M19 12H5M11 6l-6 6 6 6', forward: 'M5 12h14M13 6l6 6-6 6',
  reload: 'M20 11a8 8 0 1 0-2 6M20 5v6h-6', home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z',
  sound: 'M4 9v6h4l5 4V5L8 9zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11', muted: 'M4 9v6h4l5 4V5L8 9zM17 10l4 4M21 10l-4 4',
  power: 'M12 3v9M6.5 7a8 8 0 1 0 11 0', edit: 'M4 20h4L19 9l-4-4L4 16z',
};
function icon(name) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  const p = document.createElementNS(NS, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  p.setAttribute('d', ICONS[name]);
  svg.append(p);
  return svg;
}
function iconButton(name, label, onclick) {
  const b = el('button', { type: 'button', className: 'icon', title: label, onclick }, icon(name));
  b.setAttribute('aria-label', label);
  return b;
}
function setIcon(button, name, label) {
  if (button.dataset.now === name) return;
  button.dataset.now = name;
  button.title = label;
  button.setAttribute('aria-label', label);
  button.replaceChildren(icon(name));
}
const muteButton = (a) => iconButton(a.muted ? 'muted' : 'sound', a.muted ? 'Ativar som' : 'Silenciar', () => nest.call('toggle', a.id, 'muted'));
const powerButton = (a) => iconButton('power', a.enabled ? 'Desligar' : 'Ligar', () => nest.call('toggle', a.id, 'enabled'));

function avatar(a) {
  const box = el('span', { className: 'avatar' });
  if (a.icon) box.append(el('img', { src: a.icon, alt: '' }));
  else {
    const hue = [...a.name].reduce((h, c) => (h * 31 + c.codePointAt(0)) % 360, 7);
    box.style.setProperty('--hue', hue);
    box.classList.add('letter');
    box.append([...a.name][0].toUpperCase());
  }
  box.append(el('span', { className: `dot ${a.status}`, title: STATUS[a.status] }));
  return box;
}
const host = (a) => { try { return new URL(a.url).hostname.replace(/^www\./, ''); } catch { return ''; } };
// Contas com grupo primeiro, em ordem alfabética; Ctrl+1..9 segue esta mesma ordem.
const visible = () => state.accounts.filter((a) => !group || a.group === group)
  .sort((a, b) => (!a.group - !b.group) || a.group.localeCompare(b.group));
const currentAccount = () => visible().find((a) => a.id === current) || visible()[0];

function select(id) {
  current = localStorage.current = id;
  const a = state.accounts.find((x) => x.id === id);
  if (a && group && a.group !== group) group = localStorage.group = '';
  setMode('focus');
}
function setMode(m) { mode = localStorage.mode = m; render(); }

function render() {
  const groups = [...new Set(state.accounts.map((a) => a.group).filter(Boolean))].sort();
  if (group && !groups.includes(group)) group = localStorage.group = '';
  const list = visible();
  const cur = currentAccount();

  document.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
  const sel = $('#group');
  if (sel.dataset.key !== JSON.stringify(groups)) {
    sel.dataset.key = JSON.stringify(groups);
    sel.replaceChildren(new Option('Todos os grupos', ''), ...groups.map((g) => new Option(g, g)));
    $('#groups').replaceChildren(...groups.map((g) => new Option(g)));
  }
  sel.value = group;
  sel.hidden = !groups.length;

  // Só recria a lista quando algo mudou, para não perder o foco do teclado.
  const listKey = JSON.stringify([mode, group, cur?.id, list.map((a) => [a.id, a.name, a.url, a.group, a.status, a.attention, a.muted, a.icon.length])]);
  if ($('#list').dataset.key !== listKey) {
    $('#list').dataset.key = listKey;
    const nodes = [];
    let heading = null;
    for (const a of list) {
      if (!group && groups.length && a.group !== heading) {
        heading = a.group;
        nodes.push(el('h3', { textContent: heading || 'Sem grupo' }));
      }
      const b = el('button', { title: a.attention ? `${a.name}: ${a.attention}` : a.name, onclick: () => select(a.id) },
        avatar(a), el('span', { className: 'text' }, el('b', { textContent: a.name }),
          el('small', { textContent: a.attention || (a.status === 'on' ? host(a) : STATUS[a.status]) })));
      if (a.muted) b.append(icon('muted'));
      b.classList.toggle('active', mode === 'focus' && a.id === cur?.id);
      b.classList.toggle('attention', !!a.attention);
      nodes.push(b);
    }
    $('#list').replaceChildren(...nodes);
  }

  $('#nav').hidden = mode !== 'focus' || !cur;
  $('#title').hidden = !$('#nav').hidden;
  $('#title').textContent = !cur ? '' : `${mode === 'grid' ? 'Grade' : 'Painel'}${group ? `: ${group}` : ''}`;
  setIcon($('#maximize'), state.maximized ? 'restore' : 'maximize', state.maximized ? 'Restaurar' : 'Maximizar');
  if (cur) {
    if (document.activeElement !== $('#url')) $('#url').value = cur.currentUrl;
    setIcon($('#mute'), cur.muted ? 'muted' : 'sound', cur.muted ? 'Ativar som' : 'Silenciar');
    $('#power').title = cur.enabled ? 'Desligar conta' : 'Ligar conta';
    $('#power').setAttribute('aria-label', $('#power').title);
    $('#power').classList.toggle('off', !cur.enabled);
    document.querySelectorAll('[data-nav]').forEach((b) => { b.disabled = cur.status === 'off'; });
  }
  renderStage(list, cur);
  layout();
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
function hours(ms) {
  const min = Math.floor(ms / 60_000);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
}
function when(at) {
  const d = new Date(at);
  const time = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} ${time}`;
}
function historyList(list) {
  const ids = new Set(list.map((a) => a.id));
  const events = state.history.filter((e) => !e.id || ids.has(e.id));
  return el('section', { className: 'history' }, el('h2', { textContent: 'Histórico' }),
    events.length ? el('ol', {}, ...events.map((e) => el('li', { className: e.type },
      el('time', { textContent: when(e.at) }), el('b', { textContent: e.name }), el('span', { textContent: e.text }))))
      : el('p', { className: 'dim', textContent: 'Quedas, retornos e avisos dos últimos 7 dias aparecem aqui.' }));
}

function renderStage(list, cur) {
  const shown = mode === 'focus' ? [cur].filter(Boolean) : list;
  const key = JSON.stringify([mode, shown.map((a) => (mode === 'panel' ? a : [a.id, a.name, a.status, a.attention, a.muted, a.blank, a.icon.length])), mode === 'panel' && state.history]);
  if (key === stageKey) return;
  stageKey = key;
  const stage = $('#stage');

  if (!list.length) {
    stage.replaceChildren(el('div', { className: 'empty' },
      el('h2', { textContent: 'Nenhuma conta ainda' }),
      el('p', { textContent: 'Cada conta tem login e cookies próprios, então o mesmo jogo pode ficar aberto várias vezes.' }),
      el('button', { className: 'primary', textContent: 'Adicionar conta', onclick: () => openAccount() })));
    return;
  }
  const slot = (a) => {
    const s = el('div', { className: 'slot' });
    if (a.status === 'off') {
      s.append(el('p', { textContent: 'Conta desligada' }), el('button', { textContent: 'Ligar conta', onclick: () => nest.call('toggle', a.id, 'enabled') }));
    } else if (a.blank) {
      s.append(el('p', { textContent: 'O jogo saiu do ar. Uma nova tentativa será feita em instantes.' }),
        el('button', { textContent: 'Tentar agora', onclick: () => nest.call('navigate', a.id, 'reload') }));
    } else s.dataset.slot = a.id;
    return s;
  };
  if (mode === 'focus') return stage.replaceChildren(slot(cur));
  if (mode === 'grid') {
    const grid = el('div', { className: 'grid' }, ...list.map((a) => el('div', { className: `tile${a.attention ? ' attention' : ''}` },
      el('header', {}, el('button', { className: 'open', title: 'Abrir em foco', onclick: () => select(a.id) }, avatar(a),
        el('b', { textContent: a.name }), el('small', { textContent: a.attention })),
      muteButton(a), iconButton('reload', 'Recarregar', () => nest.call('navigate', a.id, 'reload'))),
      slot(a))));
    grid.style.gridTemplateColumns = `repeat(${Math.ceil(Math.sqrt(list.length))}, minmax(0,1fr))`;
    return stage.replaceChildren(grid);
  }
  const sum = (k) => list.reduce((n, a) => n + a[k], 0);
  const mem = (mb) => (mb >= 1024 ? `${(mb / 1024).toFixed(1).replace('.', ',')} GB` : `${mb} MB`);
  const stat = (label, value) => el('div', {}, el('dt', { textContent: label }), el('dd', { textContent: value }));
  const th = (t, cls = '') => el('th', { textContent: t, className: cls });
  const rows = list.map((a) => el('tr', {},
    el('td', {}, el('button', { className: 'open', title: 'Abrir em foco', onclick: () => select(a.id) }, avatar(a),
      el('span', { className: 'text' }, el('b', { textContent: a.name }), el('small', { textContent: a.group || host(a) })))),
    el('td', { textContent: STATUS[a.status], className: `status ${a.status}` }),
    el('td', { textContent: a.attention || 'Nenhum', className: a.attention ? 'warn' : 'dim' }),
    el('td', { className: 'num' }, hours(a.today.online), el('small', { textContent: plural(a.today.drops, 'queda', 'quedas') })),
    el('td', { className: 'num', textContent: a.status === 'off' ? '–' : `${a.cpu}%` }),
    el('td', { className: 'num', textContent: a.memMB ? mem(a.memMB) : '–' }),
    el('td', { className: 'actions' }, muteButton(a), powerButton(a), iconButton('edit', 'Editar', () => openAccount(a)))));
  stage.replaceChildren(el('div', { className: 'panel' },
    el('dl', {}, stat('Contas rodando', `${list.filter((a) => a.status === 'on').length} de ${list.length}`),
      stat('Memória dos jogos', mem(sum('memMB'))), stat('CPU dos jogos', `${sum('cpu')}%`)),
    el('table', {}, el('thead', {}, el('tr', {}, th('Conta'), th('Estado'), th('Último aviso'), th('Hoje', 'num'), th('CPU', 'num'), th('Memória', 'num'), th(''))),
      el('tbody', {}, ...rows)), historyList(list)));
}

// Os jogos são camadas nativas por cima do HTML; com um diálogo aberto, saem da frente.
function layout() {
  const rects = {};
  if (!document.querySelector('dialog[open]')) {
    document.querySelectorAll('[data-slot]').forEach((s) => {
      const { x, y, width, height } = s.getBoundingClientRect();
      rects[s.dataset.slot] = { x, y, width, height };
    });
  }
  nest.call('layout', rects, mode === 'focus' ? currentAccount()?.id : null);
}

function toggleSidebar() {
  localStorage.collapsed = document.body.classList.toggle('collapsed') ? '1' : '';
}

function openDialog(d) { d.querySelector('.error').textContent = ''; d.showModal(); layout(); }

function openAccount(a) {
  editing = a?.id || null;
  const f = $('#accountForm');
  f.reset();
  f.querySelector('h2').textContent = a ? 'Editar conta' : 'Adicionar conta';
  if (a) {
    for (const k of ['name', 'url', 'group', 'keywords']) f.elements[k].value = a[k];
    f.elements.zoom.value = Math.round(a.zoom * 100);
    f.elements.eco.checked = a.eco;
  } else f.elements.group.value = group;
  $('#remove').hidden = !a;
  $('#remove').textContent = 'Excluir';
  openDialog($('#accountDialog'));
}

async function attempt(form, fn) {
  try { return await fn(); } catch (e) { form.querySelector('.error').textContent = e.message; }
}

$('#accountForm').onsubmit = (e) => {
  e.preventDefault();
  const f = e.target;
  attempt(f, async () => {
    const v = (k) => f.elements[k].value;
    const id = await nest.call('saveAccount', { id: editing, name: v('name'), url: v('url'), group: v('group'), keywords: v('keywords'), zoom: v('zoom') / 100, eco: f.elements.eco.checked });
    $('#accountDialog').close();
    state = await nest.call('state');
    if (!editing) select(id); else render();
  });
};
$('#remove').onclick = (e) => {
  if (e.target.textContent === 'Excluir') { e.target.textContent = 'Apagar conta e login?'; return; }
  attempt($('#accountForm'), async () => { await nest.call('removeAccount', editing); $('#accountDialog').close(); });
};

$('#settings').onclick = () => {
  const f = $('#settingsForm');
  for (const k of ['desktopAlerts', 'keepAwake']) f.elements[k].checked = state.settings[k];
  for (const k of ['discordWebhook', 'telegramToken', 'telegramChat']) f.elements[k].value = state.settings[k];
  openDialog($('#settingsDialog'));
};
const saveSettings = () => {
  const f = $('#settingsForm').elements;
  return nest.call('saveSettings', { desktopAlerts: f.desktopAlerts.checked, keepAwake: f.keepAwake.checked, discordWebhook: f.discordWebhook.value, telegramToken: f.telegramToken.value, telegramChat: f.telegramChat.value });
};
$('#settingsForm').onsubmit = (e) => { e.preventDefault(); attempt(e.target, async () => { await saveSettings(); $('#settingsDialog').close(); }); };
$('#testAlerts').onclick = () => attempt($('#settingsForm'), async () => {
  await saveSettings();
  const { sent, errors } = await nest.call('testAlerts');
  $('#settingsForm .error').textContent = errors.join('; ') || (sent ? `Teste enviado (${sent}).` : 'Preencha o Discord ou o Telegram para testar.');
});

document.body.classList.toggle('collapsed', !!localStorage.collapsed);
document.querySelectorAll('[data-icon]').forEach((b) => b.prepend(icon(b.dataset.icon)));
$('#power').append(icon('power'));
$('#collapse').onclick = toggleSidebar;
document.querySelectorAll('[data-close]').forEach((b) => { b.onclick = () => b.closest('dialog').close(); });
document.querySelectorAll('dialog').forEach((d) => d.addEventListener('close', layout));
document.querySelectorAll('[data-mode]').forEach((b) => { b.onclick = () => setMode(b.dataset.mode); });
document.querySelectorAll('[data-nav]').forEach((b) => { b.onclick = () => nest.call('navigate', currentAccount().id, b.dataset.nav); });
$('#group').onchange = (e) => { group = localStorage.group = e.target.value; render(); };
$('#add').onclick = () => openAccount();
$('#edit').onclick = () => openAccount(currentAccount());
$('#mute').onclick = () => nest.call('toggle', currentAccount().id, 'muted');
$('#power').onclick = () => nest.call('toggle', currentAccount().id, 'enabled');
document.querySelectorAll('[data-window]').forEach((b) => { b.onclick = () => nest.call('window', b.dataset.window); });
$('#nav').onsubmit = (e) => {
  e.preventDefault();
  const url = $('#url').value;
  $('#url').blur();
  nest.call('navigate', currentAccount().id, 'go', url).catch(() => render());
};

nest.on('state', (s) => { state = s; render(); });
nest.on('focus-account', select);
nest.on('welcome', (s) => {
  const parts = [];
  if (s.drops) parts.push(plural(s.drops, 'queda', 'quedas'));
  if (s.returned) parts.push(plural(s.returned, 'retorno', 'retornos'));
  if (s.alerts) parts.push(plural(s.alerts, 'aviso', 'avisos'));
  if (s.stillDown) parts.push(`${plural(s.stillDown, 'conta', 'contas')} fora do ar agora`);
  $('#welcome span').textContent = `Enquanto você estava fora (${s.away}): ${parts.join(', ')}.`;
  $('#welcome').hidden = false;
});
$('#closeWelcome').onclick = () => { $('#welcome').hidden = true; };
$('#seeHistory').onclick = () => { $('#welcome').hidden = true; setMode('panel'); $('.history')?.scrollIntoView(); };
nest.on('shortcut', (k) => {
  if (document.querySelector('dialog[open]')) return;
  if (k === 'b') toggleSidebar();
  else if (k === 'g') setMode('grid');
  else if (k === 'd') setMode('panel');
  else if (k === 'l') { setMode('focus'); $('#url').select(); }
  else if (k === 'r') { if (mode === 'focus' && currentAccount()) nest.call('navigate', currentAccount().id, 'reload'); }
  else { const a = visible()[k - 1]; if (a) select(a.id); }
});
new ResizeObserver(layout).observe($('#stage'));
window.addEventListener('focus', layout);
$('#stage').addEventListener('scroll', layout);
nest.call('state').then((s) => { state = s; render(); });

// Avisa o processo principal enquanto a janela está sendo desenhada na tela.
(function beat() {
  requestAnimationFrame(() => { nest.call('drawn'); setTimeout(beat, 1000); });
})();
