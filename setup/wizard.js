const $ = (id) => document.getElementById(id);
const STEPS = {
  install: { welcome: 'Boas-vindas', options: 'Opções', work: 'Instalação', done: 'Conclusão' },
  uninstall: { confirm: 'Confirmação', work: 'Remoção', done: 'Conclusão' },
};
let info, pages, page;

function show(name) {
  page = name;
  const names = Object.keys(pages);
  document.querySelectorAll('section').forEach((s) => { s.hidden = s.dataset.page !== name; });
  [...$('steps').children].forEach((li, i) => {
    li.className = i < names.indexOf(name) ? 'past' : i === names.indexOf(name) ? 'now' : '';
  });
  $('error').textContent = '';
  $('back').hidden = name !== 'options';
  $('cancel').hidden = name === 'done' || name === 'work';
  $('next').hidden = name === 'work';
  $('next').textContent = { welcome: 'Avançar', options: 'Instalar', confirm: 'Desinstalar', done: 'Concluir' }[name] || '';
  $('next').classList.toggle('danger', name === 'confirm');
  if (name !== 'work') $('next').focus();
}

async function work(from, title, job) {
  $('workTitle').textContent = title;
  show('work');
  try { await job(); show('done'); } catch (e) { show(from); $('error').textContent = e.message; }
}

const next = {
  welcome: () => show('options'),
  async options() {
    const dest = $('dest').value.trim();
    let current;
    try { ({ current } = await setup.call('check', dest)); } catch (e) { $('error').textContent = e.message; return; }
    $('doneTitle').textContent = current ? 'IdleNest atualizado' : 'IdleNest instalado';
    $('doneText').textContent = $('menu').checked ? 'Você encontra o IdleNest no menu de aplicativos.' : `O programa está em ${dest}.`;
    $('progress').value = 0;
    await work('options', current ? 'Atualizando' : 'Instalando', () => setup.call('install', {
      dest, menu: $('menu').checked, desktop: $('desktop').checked, autostart: $('autostart').checked,
    }));
  },
  confirm() {
    $('doneTitle').textContent = 'IdleNest removido';
    $('doneText').textContent = $('erase').checked ? 'Suas contas e logins também foram apagados.' : `Suas contas continuam salvas em ${info.userData}.`;
    $('launchRow').hidden = true;
    $('launch').checked = false;
    $('progress').removeAttribute('value');
    return work('confirm', 'Removendo', () => setup.call('uninstall', { eraseData: $('erase').checked }));
  },
  done: () => setup.call('finish', $('launch').checked),
};

$('wizard').onsubmit = async (e) => {
  e.preventDefault();
  if ($('next').disabled || !next[page]) return;
  $('next').disabled = true;
  try { await next[page](); } finally { $('next').disabled = false; }
};
$('back').onclick = () => show('welcome');
$('cancel').onclick = () => setup.call('finish', false);
$('browse').onclick = async () => { const d = await setup.call('browse'); if (d) $('dest').value = d; };
setup.onProgress((p) => { $('progress').value = p; $('percent').textContent = `${Math.round(p * 100)}%`; });

setup.call('info').then((i) => {
  info = i;
  pages = STEPS[i.uninstalling ? 'uninstall' : 'install'];
  $('steps').append(...Object.values(pages).map((t) => Object.assign(document.createElement('li'), { textContent: t })));
  $('version').textContent = `Versão ${i.version}`;
  $('dest').value = i.dest;
  show(Object.keys(pages)[0]);
});
