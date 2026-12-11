'use strict';
/* Inicialização: sessão, menu por perfil, notificações e PWA. */

/** Itens do menu lateral de cada módulo: [href, texto, ícone, visível, prefixo]. Prefixo: destacado também nas subpáginas (#/indicadores/12). */
function itensModulo(m) {
  const reunioes = ['#/reunioes', 'Reuniões', '👥', temModulo('governanca'), true];
  if (m === 'kpis') {
    return [['#/kpis', 'Painel', '▦', true], ['#/indicadores', 'Indicadores', '☰', true, true], ['#/planos', 'Planos de ação', '✓', true, true],
      ['#/mapa', 'Mapa estratégico', '◈', true], ['#/lancar', 'Lançamento rápido', '⚡', pode('kpi.lancar')],
      ['#/importar', 'Importar planilhas', '⤒', podeAlguma('kpi.lancar', 'kpi.editar')], reunioes];
  }
  return [['#/metas/painel', 'Painel', '▦', true], ['#/metas', 'Scorecard do ciclo', '◎', true],
    ['#/colaboradores', 'Colaboradores', '☺', podeAlguma('metas.lancar', 'metas.gerir')],
    ['#/metas/alteracoes', 'Alterações de metas', '⇄', podeAlguma('metas.lancar', 'metas.gerir')], reunioes];
}

function montarNav() {
  if (!estado.usuario) { $('#nav').innerHTML = ''; $('#seletorModulo').innerHTML = ''; return; }
  // Um módulo por vez: o seletor no topo troca entre KPIs e Metas e o menu lateral mostra só as telas do módulo escolhido
  const disp = modulosDisponiveis();
  const atual = moduloAtual();
  $('#seletorModulo').innerHTML = disp.length > 1 ? disp.map((m) => `<a href="${PAINEL_MODULO[m]}" class="${m === atual ? 'ativo' : ''}"${m === atual ? ' aria-current="true"' : ''}>${NOME_MODULO[m]}</a>`).join('') : '';
  $('#nav').innerHTML = atual ? `<div class="lateral-titulo">${NOME_MODULO[atual]}</div>
    ${itensModulo(atual).filter(([, , , v]) => v).map(([h, t, ic, , prefixo]) => `<a href="${h}"${prefixo ? ' data-prefixo' : ''}><span class="ic" aria-hidden="true">${ic}</span>${t}</a>`).join('')}
    ${disp.length > 1 ? '<div class="lateral-sep"></div><a href="#/modulos"><span class="ic" aria-hidden="true">⇆</span>Escolher módulo</a>' : ''}` : '';
  marcarNav();
  const admin = [
    ['#/departamentos', 'Estrutura organizacional', true],
    ['#/admin/pessoas', 'Pessoas', pode('admin.estrutura') || pode('kpi.editar')],
    ['#/admin/integracoes', 'Integrações', temModulo('indicadores') && pode('kpi.ver') && pode('kpi.envio')],
    ['#/admin/usuarios', 'Usuários', pode('admin.usuarios')], ['#/admin/perfis', 'Perfis de acesso', pode('admin.usuarios')],
    ['#/admin/tokens', 'Tokens de API', pode('admin.config')], ['#/admin/config', 'Configurações', pode('admin.config')],
    ['#/auditoria', 'Auditoria', pode('admin.auditoria')],
  ].filter(([, , v]) => v);
  $('#menuUsuario').innerHTML = `<summary class="btn-icone" aria-label="Menu do usuário">${esc(estado.usuario.nome.split(' ').map((p) => p[0]).slice(0, 2).join(''))}</summary>
    <div><div class="menu-cab"><b>${esc(estado.usuario.nome)}</b><span class="muted">${esc(estado.usuario.perfil_nome || rot(estado.usuario.perfil))}</span></div>
    <a href="#/perfil">Meu perfil</a>${admin.map(([h, t]) => `<a href="${h}">${t}</a>`).join('')}<button id="sair" class="link-btn">Sair</button></div>`;
  $('#sair').onclick = tentar(async () => { await api('/auth/logout', { metodo: 'POST' }); estado.usuario = null; montarNav(); irPara('#/login'); });
  $('#menuUsuario').addEventListener('click', (e) => { if (e.target.closest('a')) $('#menuUsuario').open = false; });
}

async function iniciarSessao() {
  const st = await api('/auth/estado');
  estado.sso = st.sso;
  if (!st.usuario) { estado.usuario = null; montarNav(); document.body.classList.add('sem-sessao'); return false; }
  const [eu, modulos, deps, dir] = await Promise.all([api('/eu'), api('/modulos'), api('/departamentos'), api('/usuarios/diretorio')]);
  Object.assign(estado, { usuario: eu, modulos, departamentos: deps, diretorio: dir });
  $('#dlPessoas').innerHTML = dir.map((u) => `<option value="${esc(u.nome)}">`).join('');
  document.body.classList.remove('sem-sessao');
  montarNav();
  atualizarSino();
  return true;
}

(function tema() {
  let t = null; try { t = localStorage.getItem('tema'); } catch { /* sem storage */ }
  if (t) document.documentElement.dataset.theme = t;
  $('#temaBtn').onclick = () => {
    const escuro = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.dataset.theme = escuro ? 'light' : 'dark';
    try { localStorage.setItem('tema', document.documentElement.dataset.theme); } catch { /* ignora */ }
  };
}());
$('#menuBtn').onclick = () => $('#nav').classList.toggle('aberto');
document.addEventListener('click', (e) => { if ($('#nav').classList.contains('aberto') && !e.target.closest('#nav, #menuBtn')) $('#nav').classList.remove('aberto'); });
$('#sinoBtn').onclick = tentar(abrirNotificacoes);

(async function iniciar() {
  try {
    await iniciarSessao();
    window.addEventListener('hashchange', render);
    await render();
    setInterval(atualizarSino, 60000);
  } catch (err) { $('#app').innerHTML = `<div class="card vazio">Não foi possível conectar à API: ${esc(err.message)}</div>`; }
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('/sw.js').catch(() => {});
}());
