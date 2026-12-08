'use strict';
/* Inicialização: sessão, menu por perfil, notificações e PWA. */

function montarNav() {
  if (!estado.usuario) { $('#nav').innerHTML = ''; return; }
  // Menus suspensos por módulo: cada um reúne o painel e as telas só daquele módulo.
  // [href, texto, visível, prefixo] — prefixo: também fica destacado nas subpáginas (ex.: #/indicadores/12)
  const kpis = comKpis() ? [
    ['#/', 'Painel de KPIs', true], ['#/indicadores', 'Indicadores', true, true], ['#/planos', 'Planos de ação', true, true],
    ['#/mapa', 'Mapa estratégico', true], ['#/lancar', 'Lançamento rápido', pode('kpi.lancar')],
    ['#/importar', 'Importar planilhas', podeAlguma('kpi.lancar', 'kpi.editar')],
  ] : [];
  const metas = comMetas() ? [
    ['#/metas/painel', 'Painel de metas', true], ['#/metas', 'Scorecard do ciclo', true],
    ['#/colaboradores', 'Colaboradores', podeAlguma('metas.lancar', 'metas.gerir')],
    ['#/metas/alteracoes', 'Alterações de metas', podeAlguma('metas.lancar', 'metas.gerir')],
  ] : [];
  const link = ([h, t, , prefixo]) => `<a href="${h}"${prefixo ? ' data-prefixo' : ''}>${t}</a>`;
  const grupo = (titulo, itens) => (itens.some(([, , v]) => v) ? `<details class="menu nav-grupo"><summary>${titulo} <span class="seta" aria-hidden="true">▾</span></summary>
    <div>${itens.filter(([, , v]) => v).map(link).join('')}</div></details>` : '');
  $('#nav').innerHTML = grupo('KPIs', kpis) + grupo('Metas', metas)
    + (temModulo('governanca') ? link(['#/reunioes', 'Reuniões', true, true]) : '')
    + (!kpis.length && !metas.length ? link(['#/', 'Painel', true]) : '');
  const admin = [
    ['#/departamentos', 'Estrutura organizacional', true],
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
// Menus suspensos do topo: um aberto por vez; clicar fora fecha
document.addEventListener('click', (e) => {
  const noLink = e.target.closest('#nav details a');
  for (const g of $$('#nav details[open]')) if (!g.contains(e.target) || noLink) g.open = false;
});
$('#nav').addEventListener('toggle', (e) => { if (e.target.open) for (const g of $$('#nav details[open]')) if (g !== e.target) g.open = false; }, true);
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
