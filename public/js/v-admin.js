'use strict';
/* Administração: departamentos (hierarquia), usuários, tokens de API, configurações e auditoria. */

rota('/departamentos', async (el) => {
  const [lista, usuarios] = await Promise.all([api('/departamentos?todos=1'), pode('admin.estrutura') ? api('/usuarios') : []]);
  const filhos = (pai) => lista.filter((d) => (d.pai_id || null) === pai);
  const gestorCel = (d) => {
    if (d.gestor_usuario_id) {
      return `${esc(d.gestor_nome || d.gestor)} <span title="Gestor vinculado a um usuário do sistema">${selo('atingido', 'usuário')}</span>${d.gestor_sem_acesso
        ? ` <span title="O usuário está cadastrado em outra área (ou inativo) e não enxerga esta. Ajuste o departamento dele em Usuários.">${selo('atencao', '⚠ sem acesso à área')}</span>` : ''}`;
    }
    return d.gestor ? `${esc(d.gestor)} <span class="muted" style="font-size:12px" title="Nome sem usuário vinculado: não recebe alertas nem tem acesso">(sem usuário)</span>` : '—';
  };
  const linha = (d, nivel) => `<tr><td style="padding-left:${10 + nivel * 22}px">${nivel ? '└ ' : ''}<b>${esc(d.nome)}</b></td><td>${selo(d.tipo === 'diretoria' || d.tipo === 'empresa' ? 'ativo' : '', rot(d.tipo))}</td><td>${esc(d.sigla || '—')}</td><td>${gestorCel(d)}</td>
    <td>${d.ativo ? selo('atingido', 'Ativo') : selo('cancelado', 'Inativo')}</td><td>${pode('admin.estrutura') ? `<button class="btn peq" data-edit="${d.id}">Editar</button>` : ''}</td></tr>${filhos(d.id).map((f) => linha(f, nivel + 1)).join('')}`;
  const raizes = lista.filter((d) => !d.pai_id || !lista.some((x) => x.id === d.pai_id));
  const semUsuario = lista.filter((d) => d.ativo && !d.gestor_usuario_id).length;
  const semAcesso = lista.filter((d) => d.gestor_sem_acesso).length;
  el.innerHTML = `<div class="cabecalho"><div><h1>Estrutura organizacional</h1><div class="muted">CEO/empresa → diretorias → gerências → coordenações. Cada gestor enxerga e edita a área a que está vinculado e tudo o que está abaixo dela.</div></div>
    ${pode('admin.estrutura') ? '<button class="btn pri" id="novo">+ Área</button>' : ''}</div>
  ${pode('admin.estrutura') && (semUsuario || semAcesso) ? `<div class="aviso ${semAcesso ? 'erro' : ''}" style="margin-top:0">${semUsuario ? `${semUsuario} área(s) sem gestor vinculado a usuário (não recebem alertas por gestor).` : ''}${semAcesso ? ` ${semAcesso} gestor(es) vinculado(s) sem acesso à área que chefiam.` : ''}</div>` : ''}
  <div class="card"><div class="tabela-wrap"><table><thead><tr><th>Nome</th><th>Nível</th><th>Sigla</th><th>Gestor</th><th>Situação</th><th></th></tr></thead><tbody>
  ${raizes.map((d) => linha(d, 0)).join('') || '<tr><td colspan="6" class="vazio">Nenhuma área</td></tr>'}</tbody></table></div></div>`;
  const form = (d = {}) => abrirModal(d.id ? 'Editar área' : 'Nova área', `<form><div class="campos">
    <label class="largo">Nome *<input name="nome" required value="${esc(d.nome)}"></label><label>Sigla<input name="sigla" value="${esc(d.sigla)}"></label>
    <label>Nível<select name="tipo">${opcoes(['empresa', 'diretoria', 'gerencia', 'coordenacao', 'departamento'].map((t) => [t, rot(t)]), d.tipo || 'coordenacao')}</select></label>
    <label>Subordinado a<select name="pai_id">${opcoes(lista.filter((x) => x.id !== d.id).map((x) => [x.id, `${x.nome} (${rot(x.tipo)})`]), d.pai_id, '— (topo)')}</select></label>
    <label>Gestor (usuário)<select name="gestor_usuario_id">${opcoes(usuarios.filter((u) => u.ativo || u.id === d.gestor_usuario_id).map((u) => [u.id, `${u.nome} — ${rot(u.perfil)}`]), d.gestor_usuario_id, '— sem usuário —')}</select></label>
    <label>Gestor (nome, se ainda não tiver usuário)<input name="gestor" value="${esc(d.gestor_usuario_id ? '' : d.gestor)}"></label>
    <label class="check"><input type="checkbox" name="ativo" ${d.ativo === 0 ? '' : 'checked'}> Ativa</label></div>
    <p class="dica">Vincular o gestor a um usuário faz com que ele receba os alertas desta área e das que estão abaixo. Para <b>ver e editar</b> a área, o usuário precisa estar
      cadastrado nela (ou numa área acima) em Usuários — ex.: o gerente fica na gerência, e assim enxerga todas as coordenações abaixo.</p>${rodape()}</form>`,
  async (x) => { await api('/departamentos' + (d.id ? '/' + d.id : ''), { metodo: d.id ? 'PUT' : 'POST', corpo: x }); estado.departamentos = await api('/departamentos'); });
  if ($('#novo', el)) $('#novo', el).onclick = () => form();
  el.addEventListener('click', (e) => { const id = e.target.dataset?.edit; if (id) form(lista.find((d) => d.id === +id)); });
});

rota('/admin/usuarios', async (el) => {
  const [lista, { perfis }] = await Promise.all([api('/usuarios'), api('/perfis')]);
  const nomePerfil = (c) => perfis.find((p) => p.codigo === c)?.nome || rot(c);
  // Só o administrador concede o perfil Administrador
  const perfisOpcoes = (sel) => opcoes(perfis.filter((p) => ehAdmin() || p.codigo !== 'admin' || sel === 'admin')
    .map((p) => [p.codigo, `${p.nome} — ${p.escopo === 'tudo' ? 'todas as áreas' : 'própria área'}`]), sel);
  el.innerHTML = `<div class="cabecalho"><div><h1>Usuários</h1><div class="muted">O perfil define o que cada pessoa pode fazer e em quais áreas. Ajuste ou crie perfis em <a href="#/admin/perfis">Perfis de acesso</a>.</div></div>
    <button class="btn pri" id="novo">+ Usuário</button></div>
  <div class="card"><div class="tabela-wrap"><table><thead><tr><th>Nome</th><th>E-mail / login</th><th>Perfil</th><th>Departamento</th><th>Último acesso</th><th>Situação</th><th></th></tr></thead><tbody>
  ${lista.map((u) => `<tr><td><b>${esc(u.nome)}</b>${u.sso ? ' ' + selo('pendente', 'SSO') : ''}${u.ver_remuneracao || perfis.find((p) => p.codigo === u.perfil)?.permissoes.includes('metas.remuneracao') ? ' <span title="Acesso à remuneração">' + selo('atencao', 'R$') + '</span>' : ''}</td><td>${esc(u.email)}<div class="muted" style="font-size:12px">@${esc(u.login)}</div></td><td>${esc(nomePerfil(u.perfil))}</td>
    <td>${esc(u.departamento || '—')}</td><td>${dataHoraBR(u.ultimo_acesso)}</td><td>${u.ativo ? selo('atingido', 'Ativo') : selo('cancelado', 'Inativo')}</td><td><button class="btn peq" data-edit="${u.id}">Editar</button></td></tr>`).join('')}</tbody></table></div></div>`;
  const form = (u = {}) => abrirModal(u.id ? 'Editar usuário' : 'Novo usuário', `<form><div class="campos">
    <label class="largo">Nome *<input name="nome" required value="${esc(u.nome)}"></label><label class="largo">E-mail *<input type="email" name="email" required value="${esc(u.email)}"></label>
    <label>Perfil *<select name="perfil" ${!ehAdmin() && u.perfil === 'admin' ? 'disabled' : ''}>${perfisOpcoes(u.perfil || 'colaborador')}</select></label>
    <label>Departamento<select name="departamento_id">${deptoOpcoes(u.departamento_id, '—')}</select></label>
    <label>${u.id ? 'Nova senha (deixe em branco para manter)' : 'Senha inicial'}<input type="password" name="senha" minlength="8" autocomplete="new-password" ${u.id ? '' : ''}></label>
    <label class="check"><input type="checkbox" name="ativo" ${u.ativo === 0 ? '' : 'checked'}> Ativo</label><label class="check"><input type="checkbox" name="notificar_email" ${u.notificar_email === 0 ? '' : 'checked'}> Notificar por e-mail</label>
    ${ehAdmin() ? `<label class="check largo"><input type="checkbox" name="ver_remuneracao" ${u.ver_remuneracao ? 'checked' : ''}> Acesso individual à remuneração (salários e bônus individuais), além do que o perfil já permite</label>` : ''}</div>
    <p class="dica">Usuários que entram por SSO podem ficar sem senha. Perfis com alcance na própria área precisam de departamento: a pessoa enxerga essa área e as que estão abaixo dela.
      O acesso à remuneração vale apenas para os departamentos que o usuário já enxerga; administradores sempre têm esse acesso. Cada colaborador sempre vê o próprio bônus.</p>${rodape()}</form>`,
  async (d) => { if (!d.senha) delete d.senha; if (!ehAdmin()) delete d.ver_remuneracao; if (!d.perfil) d.perfil = u.perfil; await api('/usuarios' + (u.id ? '/' + u.id : ''), { metodo: u.id ? 'PUT' : 'POST', corpo: d }); estado.diretorio = await api('/usuarios/diretorio'); });
  $('#novo', el).onclick = () => form();
  el.addEventListener('click', (e) => { const id = e.target.dataset?.edit; if (id) form(lista.find((u) => u.id === +id)); });
});

rota('/admin/perfis', async (el) => {
  const { perfis, permissoes } = await api('/perfis');
  const grupos = [...new Set(permissoes.map((p) => p.grupo))];
  const nomeCurto = Object.fromEntries(permissoes.map((p) => [p.codigo, p.nome]));
  const resumo = (p) => grupos.map((g) => {
    const doGrupo = permissoes.filter((x) => x.grupo === g);
    const tem = doGrupo.filter((x) => p.permissoes.includes(x.codigo));
    if (!tem.length) return '';
    return `<div><b>${esc(g)}:</b> <span class="muted">${tem.length === doGrupo.length ? 'tudo' : tem.map((x) => esc(nomeCurto[x.codigo])).join(' · ')}</span></div>`;
  }).join('') || '<span class="muted">Nenhuma permissão</span>';
  el.innerHTML = `<div class="cabecalho"><div><h1>Perfis de acesso</h1><div class="muted">Cada perfil combina um <b>alcance</b> (todas as áreas ou a própria área e as que estão abaixo dela) com as <b>permissões</b> marcadas.
      Ajustar um perfil muda o acesso de todos os usuários que o têm.</div></div>
    ${ehAdmin() ? '<button class="btn pri" id="novo">+ Perfil</button>' : ''}</div>
  <div class="card"><div class="tabela-wrap"><table><thead><tr><th>Perfil</th><th>Alcance</th><th>Permissões</th><th class="num">Usuários</th><th></th></tr></thead><tbody>
  ${perfis.map((p) => `<tr><td><b>${esc(p.nome)}</b>${p.sistema ? ` ${selo('pendente', 'padrão')}` : ''}<div class="muted" style="font-size:12px">${esc(p.descricao || '')}</div></td>
    <td>${p.escopo === 'tudo' ? 'Todas as áreas' : 'Própria área e abaixo'}</td><td style="font-size:13px">${resumo(p)}</td><td class="num">${p.usuarios}</td>
    <td class="linha-acoes">${ehAdmin() && p.editavel ? `<button class="btn peq" data-edit="${esc(p.codigo)}">Editar</button>` : ''}${ehAdmin() ? `<button class="btn peq" data-copiar="${esc(p.codigo)}">Duplicar</button>` : ''}
      ${ehAdmin() && !p.sistema ? `<button class="btn peq perigo" data-excluir="${esc(p.codigo)}">Excluir</button>` : ''}</td></tr>`).join('')}</tbody></table></div>
  ${ehAdmin() ? '' : '<p class="dica">Somente o administrador cria e altera perfis.</p>'}</div>`;
  const form = (p = {}, copia = false) => {
    const editando = p.codigo && !copia;
    const marcadas = new Set(p.permissoes || ['kpi.ver']);
    abrirModal(editando ? `Editar perfil: ${p.nome}` : 'Novo perfil', `<form><div class="campos">
      <label class="largo">Nome *<input name="nome" required value="${esc(copia ? `${p.nome} (cópia)` : p.nome)}"></label>
      <label class="largo">Descrição<input name="descricao" value="${esc(p.descricao)}"></label>
      <label class="largo">Alcance<select name="escopo">${opcoes([['area', 'Própria área e as que estão abaixo dela'], ['tudo', 'Todas as áreas']], p.escopo || 'area')}</select></label></div>
      ${grupos.map((g) => `<fieldset class="grupo-perm"><legend>${esc(g)}</legend>${permissoes.filter((x) => x.grupo === g).map((x) => `<label class="check">
        <input type="checkbox" name="perm:${x.codigo}" ${marcadas.has(x.codigo) ? 'checked' : ''}> ${esc(x.nome)}</label>`).join('')}</fieldset>`).join('')}
      <p class="dica">As permissões de lançar e editar valem só dentro do alcance. Sem "Ver KPIs", o menu KPIs some; sem "Ver metas", o menu Metas some
        (cada pessoa continua vendo o próprio bônus no Painel). ${editando && p.usuarios ? `<b>${p.usuarios} usuário(s)</b> têm este perfil e passam a ter o novo acesso ao salvar.` : ''}</p>${rodape()}</form>`,
    async (d) => {
      const corpo = { nome: d.nome, descricao: d.descricao, escopo: d.escopo, permissoes: Object.keys(d).filter((k) => k.startsWith('perm:') && d[k]).map((k) => k.slice(5)) };
      await api('/perfis' + (editando ? '/' + encodeURIComponent(p.codigo) : ''), { metodo: editando ? 'PUT' : 'POST', corpo });
      toast('Perfil salvo');
    }, { largo: true });
  };
  if ($('#novo', el)) $('#novo', el).onclick = () => form();
  el.addEventListener('click', tentar(async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const p = perfis.find((x) => x.codigo === (b.dataset.edit || b.dataset.copiar || b.dataset.excluir));
    if (!p) return;
    if (b.dataset.edit) form(p);
    else if (b.dataset.copiar) form(p, true);
    else if (b.dataset.excluir && confirmar(`Excluir o perfil "${p.nome}"?`)) { await api('/perfis/' + encodeURIComponent(p.codigo), { metodo: 'DELETE' }); toast('Perfil excluído'); render(); }
  }));
});

rota('/admin/tokens', async (el) => {
  const lista = await api('/tokens');
  el.innerHTML = `<div class="cabecalho"><div><h1>Tokens de API</h1><div class="muted">Para integrações enviarem dados (ERP, BI, scripts). O token age com as permissões do usuário dono.</div></div><button class="btn pri" id="novo">+ Token</button></div>
  <div class="card"><div class="tabela-wrap"><table><thead><tr><th>Nome</th><th>Prefixo</th><th>Usuário</th><th>Criado</th><th>Último uso</th><th>Situação</th><th></th></tr></thead><tbody>
  ${lista.map((t) => `<tr><td>${esc(t.nome)}</td><td><code>${esc(t.prefixo)}…</code></td><td>${esc(t.usuario)}</td><td>${dataBR(t.criado_em)}</td><td>${dataHoraBR(t.ultimo_uso)}</td>
    <td>${t.revogado ? selo('cancelado', 'Revogado') : selo('atingido', 'Ativo')}</td><td>${t.revogado ? '' : `<button class="btn peq perigo" data-rev="${t.id}">Revogar</button>`}</td></tr>`).join('') || '<tr><td colspan="7" class="vazio">Nenhum token</td></tr>'}</tbody></table></div>
  <p class="dica">Exemplo: <code>curl -X POST -H "Authorization: Bearer kpi_…" -H "Content-Type: application/json" -d '{"periodo":"2026-03","valor":123}' ${location.origin}/api/indicadores/ID/medicoes</code></p></div>`;
  $('#novo', el).onclick = () => abrirModal('Novo token de API', `<form><label>Nome / sistema *<input name="nome" required placeholder="Ex.: ERP Faturamento"></label>${rodape('Gerar token')}</form>`, async (d) => {
    const r = await api('/tokens', { metodo: 'POST', corpo: d });
    abrirModal('Token gerado', `<p>${esc(r.aviso)}</p><input readonly value="${esc(r.token)}" id="tk" onclick="this.select()"><div class="rodape-form"><button class="btn pri" data-fechar>Fechar</button></div>`);
    render();
    return false;
  });
  el.addEventListener('click', tentar(async (e) => { const id = e.target.dataset?.rev; if (id && confirmar('Revogar o token? Integrações que o usam deixarão de funcionar.')) { await api('/tokens/' + id, { metodo: 'DELETE' }); render(); } }));
});

rota('/admin/config', async (el) => {
  const [c, tarefas, envios] = await Promise.all([api('/configuracoes'), api('/agendador'), api('/notificacoes/envios')]);
  el.innerHTML = `<div class="cabecalho"><h1>Configurações</h1></div>
  <form id="fCfg"><div class="grid g2">
    <div class="card"><h2>Geral</h2><div class="campos"><label class="largo">Endereço do sistema (links nas notificações)<input name="app_url" value="${esc(c.app_url || location.origin)}"></label>
      <label>Dia-limite de lançamento mensal<input type="number" min="0" max="28" name="dia_limite_lancamento" value="${esc(c.dia_limite_lancamento ?? 10)}"></label></div>
      <p class="dica">Após o dia-limite, gestores recebem alerta dos indicadores mensais sem o valor do mês anterior.</p></div>
    <div class="card"><h2>Assistente de IA</h2><label class="check"><input type="checkbox" name="ia_habilitada" ${c.ia_habilitada === '1' ? 'checked' : ''}> Usar Claude (Anthropic) para sugerir causas e ações</label>
      <p class="dica">Ao ativar, os dados do indicador em desvio e o histórico de análises e planos do departamento são enviados à API da Anthropic para gerar sugestões. Requer a variável de ambiente <code>ANTHROPIC_API_KEY</code> no servidor. Desativado, as sugestões usam apenas o histórico local.</p></div>
    <div class="card"><h2>E-mail (SMTP)</h2><div class="campos"><label>Servidor<input name="smtp_host" value="${esc(c.smtp_host)}" placeholder="smtp.empresa.com"></label><label>Porta<input type="number" name="smtp_porta" value="${esc(c.smtp_porta || 587)}"></label>
      <label>Usuário<input name="smtp_usuario" value="${esc(c.smtp_usuario)}" autocomplete="off"></label><label>Senha<input type="password" name="smtp_senha" value="${esc(c.smtp_senha)}" autocomplete="new-password"></label>
      <label>Remetente<input name="smtp_remetente" value="${esc(c.smtp_remetente)}" placeholder="kpi@empresa.com"></label><label class="check"><input type="checkbox" name="smtp_seguro" ${c.smtp_seguro === '1' ? 'checked' : ''}> TLS direto (porta 465)</label></div></div>
    <div class="card"><h2>Microsoft Teams e Slack</h2><div class="campos"><label class="largo">Webhook do Teams<input name="teams_webhook" value="${esc(c.teams_webhook)}" placeholder="https://…webhook.office.com/…"></label>
      <label class="largo">Webhook do Slack<input name="slack_webhook" value="${esc(c.slack_webhook)}" placeholder="https://hooks.slack.com/services/…"></label></div>
      <p class="dica">Desvios, apurações e alertas de prazo são publicados no canal configurado.</p></div>
    ${temModulo('indicadores') ? `<div class="card"><h2>Envio automático das planilhas</h2><div class="campos">
      <label class="check largo"><input type="checkbox" name="envio_planilhas_ativo" ${c.envio_planilhas_ativo === '1' ? 'checked' : ''}> Enviar todo mês, por e-mail, a planilha de lançamento de cada responsável</label>
      <label>Dia do envio<input type="number" min="1" max="28" name="envio_planilhas_dia" value="${esc(c.envio_planilhas_dia ?? 1)}"></label>
      <label>Dia do lembrete<input type="number" min="1" max="28" name="envio_lembrete_dia" value="${esc(c.envio_lembrete_dia ?? 8)}"></label>
      <label class="check largo"><input type="checkbox" name="envio_teams_resumo" ${c.envio_teams_resumo === '0' ? '' : 'checked'}> Publicar resumo no canal do Teams/Slack</label></div>
      <p class="dica">Cada responsável recebe a planilha do mês anterior só com os seus indicadores (a partir do dia do envio). No dia do lembrete, quem ainda tem
        indicadores sem resultado recebe um lembrete. O prazo é o dia-limite de lançamento (Geral). Ninguém recebe a mesma mensagem duas vezes.</p></div>` : ''}
  </div><div class="rodape-form"><button type="button" class="btn" id="testar">Enviar teste</button><button type="button" class="btn" id="verificar">Executar verificações agora</button><button class="btn pri">Salvar</button></div></form>
  ${temModulo('indicadores') ? `<div class="card" id="cardPerspectivas" style="margin-top:16px"><h2>Perspectivas do mapa estratégico (BSC)</h2>
    <p class="dica">Renomeie, reordene, inclua ou exclua perspectivas (até 10). Renomear mantém os objetivos e indicadores vinculados.
      Uma perspectiva só pode ser excluída quando não tiver objetivos nem indicadores vinculados.</p>
    <div id="listaPersp"></div>
    <div class="rodape-form"><button type="button" class="btn" id="addPersp">+ Perspectiva</button><button type="button" class="btn pri" id="salvarPersp">Salvar perspectivas</button></div></div>` : ''}
  ${temModulo('indicadores') ? '<div class="card" id="cardEnvios" style="margin-top:16px"></div>' : ''}
  <div class="grid g2" style="margin-top:16px"><div class="card"><h2>Tarefas agendadas</h2><table><tbody>${tarefas.map((t) => `<tr><td>${esc(t.nome)}</td><td>a cada ${t.intervalo_min} min</td><td class="muted">${t.ultimo ? dataHoraBR(t.ultimo.em) + (t.ultimo.erro ? ' — erro: ' + esc(t.ultimo.erro) : '') : 'ainda não executada'}</td></tr>`).join('')}</tbody></table></div>
    <div class="card"><h2>Últimos envios</h2>${envios.length ? `<table><tbody>${envios.slice(0, 15).map((e) => `<tr><td>${esc(e.canal)}</td><td>${esc(e.destino)}</td><td class="muted">${esc(e.status)}</td><td class="muted">${dataHoraBR(e.em)}</td></tr>`).join('')}</tbody></table>` : vazio('Nenhum envio desde que o servidor iniciou')}</div></div>`;
  $('#fCfg', el).addEventListener('submit', tentar(async (e) => {
    e.preventDefault();
    const d = dadosForm(e.target);
    d.ia_habilitada = d.ia_habilitada ? '1' : '0'; d.smtp_seguro = d.smtp_seguro ? '1' : '0';
    if (temModulo('indicadores')) { d.envio_planilhas_ativo = d.envio_planilhas_ativo ? '1' : '0'; d.envio_teams_resumo = d.envio_teams_resumo ? '1' : '0'; }
    await api('/configuracoes', { metodo: 'PUT', corpo: d }); toast('Configurações salvas');
    if (temModulo('indicadores')) await painelEnvios(el);
  }));
  $('#testar', el).onclick = tentar(async () => { const r = await api('/notificacoes/teste', { metodo: 'POST' }); toast(Object.entries(r).map(([k, v]) => `${k}: ${v}`).join(' · ')); });
  $('#verificar', el).onclick = tentar(async () => { const r = await api('/notificacoes/verificar', { metodo: 'POST' }); toast(`${r.notificacoes_criadas} notificação(ões) criada(s)`); atualizarSino(); });
  if (temModulo('indicadores')) await editorPerspectivas(el);
  if (temModulo('indicadores')) await painelEnvios(el);
});

/** Prévia e controle do envio das planilhas: quem recebe, com qual e-mail, o que já foi enviado; teste e envio manual. */
async function painelEnvios(el, periodo) {
  const card = $('#cardEnvios', el); if (!card) return;
  const p = await api('/indicadores/envios?' + qs({ periodo }));
  const st = (x) => (!x ? '<span class="muted">—</span>' : x.status === 'enviado' ? selo('atingido', 'enviado ' + dataHoraBR(x.em))
    : x.status === 'sem_email' ? selo('atencao', 'sem e-mail') : x.status === 'nao_configurado' ? selo('pendente', 'e-mail não configurado') : selo('desvio', x.status));
  const semEmail = p.destinatarios.filter((d) => !d.email).length;
  card.innerHTML = `<div class="depto-topo"><h2 style="margin:0">Planilhas de lançamento — destinatários</h2>
      <label class="inline">Período <input type="month" id="perEnvio" value="${esc(p.periodo)}"></label></div>
    ${!p.smtp_configurado ? '<div class="aviso erro">O e-mail (SMTP) não está configurado: os envios ficam pendentes até a configuração.</div>' : ''}
    ${semEmail ? `<p class="dica">${semEmail} responsável(is) sem e-mail: o "responsável" do indicador precisa ter o mesmo nome de um usuário ativo com e-mail (Usuários).</p>` : ''}
    <div class="tabela-wrap"><table class="compacta"><thead><tr><th>Responsável</th><th>Usuário / e-mail</th><th class="num">Indicadores</th><th class="num">Pendentes</th><th>Planilha</th><th>Lembrete</th></tr></thead><tbody>
    ${p.destinatarios.map((d) => `<tr><td><b>${esc(d.responsavel)}</b></td><td>${d.email ? `${esc(d.usuario)} <span class="muted">${esc(d.email)}</span>` : `<span class="muted">${esc(d.motivo)}</span>`}</td>
      <td class="num">${d.indicadores}</td><td class="num">${d.pendentes || '—'}</td><td>${st(d.planilha)}</td><td>${st(d.lembrete)}</td></tr>`).join('') || '<tr><td colspan="6" class="vazio">Nenhum indicador com responsável</td></tr>'}</tbody></table></div>
    ${p.sem_responsavel ? `<p class="dica">${p.sem_responsavel} indicador(es) sem responsável não entram no envio.</p>` : ''}
    <div class="rodape-form"><select id="respTeste" aria-label="Responsável para o teste">${opcoes(p.destinatarios.map((d) => [d.responsavel, d.responsavel]), '')}</select>
      <button type="button" class="btn" id="envTeste">Enviar teste para mim</button>
      <button type="button" class="btn" id="envLembrete">Enviar lembrete agora</button>
      <button type="button" class="btn pri" id="envAgora">Enviar planilhas agora</button></div>
    <div id="resEnvio"></div>`;
  $('#perEnvio', card).onchange = (e) => painelEnvios(el, e.target.value);
  const resumo = (r) => `${r.enviados} enviada(s), ${r.ja_enviados} já enviada(s) antes, ${r.sem_email} sem e-mail${r.nao_configurado ? `, ${r.nao_configurado} aguardando configuração do e-mail` : ''}${r.erros ? `, ${r.erros} com erro` : ''}`;
  $('#envTeste', card).onclick = tentar(async () => {
    const r = await api('/indicadores/envios/teste', { metodo: 'POST', corpo: { responsavel: $('#respTeste', card).value, periodo: p.periodo } });
    toast(r.status === 'enviado' ? `Teste enviado para ${r.para} (planilha de ${r.responsavel}, ${r.indicadores} indicador(es))` : `Teste: ${r.status === 'nao_configurado' ? 'e-mail não configurado' : r.status}`, r.status !== 'enviado');
  });
  const executar = (tipo) => tentar(async () => {
    if (!confirmar(tipo === 'lembrete' ? `Enviar agora o lembrete de ${mesBR(p.periodo)} a quem tem indicadores pendentes?` : `Enviar agora as planilhas de ${mesBR(p.periodo)} a todos os responsáveis com e-mail? Quem já recebeu não recebe de novo.`)) return;
    const r = await api('/indicadores/envios/executar', { metodo: 'POST', corpo: { tipo, periodo: p.periodo } });
    toast(`${tipo === 'lembrete' ? 'Lembretes' : 'Planilhas'}: ${resumo(r)}`, !!(r.erros || r.nao_configurado));
    await painelEnvios(el, p.periodo);
  });
  $('#envAgora', card).onclick = executar('planilha');
  $('#envLembrete', card).onclick = executar('lembrete');
}

async function editorPerspectivas(el) {
  let persp = await api('/indicadores/perspectivas');
  const lista = $('#listaPersp', el);
  const desenhar = () => {
    lista.innerHTML = persp.map((p, i) => `<div style="display:flex;gap:8px;align-items:center;margin-bottom:8px">
      <input data-i="${i}" value="${esc(p.nome)}" maxlength="60" required placeholder="Nome da perspectiva" aria-label="Perspectiva ${i + 1}" style="flex:1">
      <button type="button" class="btn peq" data-sobe="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Mover para cima" title="Mover para cima">↑</button>
      <button type="button" class="btn peq" data-desce="${i}" ${i === persp.length - 1 ? 'disabled' : ''} aria-label="Mover para baixo" title="Mover para baixo">↓</button>
      <button type="button" class="btn perigo peq" data-remove="${i}" ${persp.length === 1 ? 'disabled' : ''}>Excluir</button></div>`).join('');
  };
  desenhar();
  lista.addEventListener('input', (e) => { const i = e.target.dataset?.i; if (i !== undefined) persp[+i].nome = e.target.value; });
  lista.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const troca = (a, c) => { [persp[a], persp[c]] = [persp[c], persp[a]]; };
    if (b.dataset.sobe !== undefined) troca(+b.dataset.sobe, +b.dataset.sobe - 1);
    else if (b.dataset.desce !== undefined) troca(+b.dataset.desce, +b.dataset.desce + 1);
    else if (b.dataset.remove !== undefined) persp.splice(+b.dataset.remove, 1);
    desenhar();
  });
  $('#addPersp', el).onclick = () => {
    if (persp.length >= 10) { toast('Máximo de 10 perspectivas', true); return; }
    persp.push({ nome: '' }); desenhar(); $(`[data-i="${persp.length - 1}"]`, lista).focus();
  };
  $('#salvarPersp', el).onclick = tentar(async () => {
    persp = await api('/indicadores/perspectivas', { metodo: 'PUT', corpo: { perspectivas: persp } });
    limparCachePerspectivas(); desenhar(); toast('Perspectivas salvas');
  });
}

rota('/auditoria', async (el, _, q) => {
  const lista = await api('/auditoria?' + qs({ limite: 300, ...q }));
  el.innerHTML = `<div class="cabecalho"><h1>Trilha de auditoria</h1></div><div class="card">
  <form class="filtros" id="filtros"><label>Módulo<select name="modulo">${opcoes([['core', 'Núcleo'], ['indicadores', 'Indicadores'], ['metas', 'Metas'], ['governanca', 'Governança']], q.modulo, 'Todos')}</select></label></form>
  <div class="tabela-wrap"><table><thead><tr><th>Data/hora</th><th>Usuário</th><th>Módulo</th><th>Entidade</th><th>Ação</th><th>Detalhes</th></tr></thead><tbody>
  ${lista.map((a) => `<tr><td style="white-space:nowrap">${dataHoraBR(a.criado_em)}</td><td>${esc(a.usuario || '')}</td><td>${esc(a.modulo)}</td><td>${esc(a.entidade)} #${a.entidade_id ?? ''}</td><td>${selo('pendente', a.acao)}</td><td class="muted quebra" style="font-size:12px;max-width:420px">${esc(a.dados ? JSON.stringify(a.dados) : '')}</td></tr>`).join('') || '<tr><td colspan="6" class="vazio">Sem registros</td></tr>'}
  </tbody></table></div></div>`;
  $('#filtros', el).addEventListener('change', (e) => irPara('#/auditoria?' + qs(dadosForm(e.currentTarget))));
});

// ---------- Pessoas (responsáveis e gestores imediatos) ----------
rota('/admin/pessoas', async (el, _, q) => {
  const [lista, usuarios] = await Promise.all([api('/pessoas?todas=1'), pode('admin.usuarios') || pode('admin.estrutura') ? api('/usuarios') : []]);
  const gerir = pode('admin.estrutura');
  const editar = gerir || pode('kpi.editar');
  const total = (p) => Object.values(p.uso || {}).reduce((s, n) => s + n, 0);
  const usoTxt = (p) => [p.uso.kpis_responsavel ? `${p.uso.kpis_responsavel} KPI(s) como responsável` : '', p.uso.kpis_gestor ? `${p.uso.kpis_gestor} como gestor` : '',
    lista.filter((x) => x.gestor_id === p.id).length ? `gestor de ${lista.filter((x) => x.gestor_id === p.id).length} pessoa(s)` : ''].filter(Boolean).join(' · ') || '—';
  // Possíveis duplicidades: mesmo primeiro nome (ex.: "Cleber" e "Cleber Moreno")
  const primeiro = (n) => n.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(' ')[0];
  const parecidas = (p) => lista.filter((x) => x.id !== p.id && primeiro(x.nome) === primeiro(p.nome));
  const busca = (q.busca || '').toLowerCase();
  const visiveis = lista.filter((p) => !busca || p.nome.toLowerCase().includes(busca));
  const duplic = lista.filter((p) => p.ativo && parecidas(p).length).length;
  el.innerHTML = `<div class="cabecalho"><div><h1>Pessoas</h1><div class="muted">Cadastro único de nomes para responsável e gestor imediato dos indicadores. Não dá acesso ao sistema; para isso, crie um usuário e vincule-o aqui.</div></div>
    ${editar ? '<button class="btn pri" id="novo">+ Pessoa</button>' : ''}</div>
  ${gerir && duplic ? `<div class="aviso" style="margin-top:0">${duplic} pessoa(s) com o mesmo primeiro nome de outra (marcadas com ⚠). Se forem a mesma pessoa, use <b>Unificar</b> para juntar os cadastros.</div>` : ''}
  <div class="card"><div class="tabela-wrap"><table><thead><tr><th>Nome</th><th>Área</th><th>Gestor imediato</th><th>Usuário</th><th>Vínculos</th><th>Situação</th><th></th></tr></thead><tbody>
  ${visiveis.map((p) => `<tr><td><b>${esc(p.nome)}</b>${p.ativo && parecidas(p).length ? ` <span title="Parecida com: ${esc(parecidas(p).map((x) => x.nome).join(', '))}">${selo('atencao', '⚠ parecida')}</span>` : ''}${p.email ? `<div class="muted" style="font-size:12px">${esc(p.email)}</div>` : ''}</td>
    <td>${esc(p.departamento || '—')}</td><td>${esc(p.gestor || '—')}</td><td>${esc(p.usuario || '—')}</td><td class="muted" style="font-size:13px">${usoTxt(p)}</td>
    <td>${p.ativo ? selo('atingido', 'Ativa') : selo('cancelado', 'Inativa')}</td>
    <td style="white-space:nowrap">${editar ? `<button class="btn peq" data-edit="${p.id}">Editar</button>` : ''} ${gerir ? `<button class="btn peq" data-unir="${p.id}">Unificar</button>` : ''} ${gerir && !total(p) && !lista.some((x) => x.gestor_id === p.id) ? `<button class="btn peq" data-excluir="${p.id}">Excluir</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="vazio">Nenhuma pessoa cadastrada</td></tr>'}
  </tbody></table></div></div>`;
  const recarregar = () => { cachePessoas = null; };
  const form = (p = {}) => abrirModal(p.id ? 'Editar pessoa' : 'Nova pessoa', `<form><div class="campos">
    <label class="largo">Nome completo *<input name="nome" required value="${esc(p.nome)}"></label>
    <label>E-mail<input type="email" name="email" value="${esc(p.email)}"></label>
    <label>Área<select name="departamento_id">${deptoOpcoes(p.departamento_id, '—')}</select></label>
    <label>Gestor imediato<select name="gestor_id">${opcoes(lista.filter((x) => x.id !== p.id && (x.ativo || x.id === p.gestor_id)).map((x) => [x.id, x.nome]), p.gestor_id, '—')}</select></label>
    ${usuarios.length ? `<label>Usuário do sistema<select name="usuario_id">${opcoes(usuarios.map((u) => [u.id, `${u.nome} (${u.email})`]), p.usuario_id, '— sem usuário —')}</select></label>` : ''}
    <label class="check"><input type="checkbox" name="ativo" ${p.ativo === 0 ? '' : 'checked'}> Ativa</label></div>
    <p class="dica">O gestor imediato é preenchido automaticamente nos indicadores quando esta pessoa é escolhida como responsável. Mudar o nome aqui atualiza todos os indicadores dela.</p>${rodape()}</form>`,
  async (d) => { await api('/pessoas' + (p.id ? '/' + p.id : ''), { metodo: p.id ? 'PUT' : 'POST', corpo: d }); recarregar(); toast(p.id ? 'Pessoa atualizada' : 'Pessoa cadastrada'); });
  const unificar = (p) => abrirModal('Unificar pessoa', `<form><p>Os vínculos de <b>${esc(p.nome)}</b> (${esc(usoTxt(p))}) passam para a pessoa escolhida abaixo, e o cadastro "${esc(p.nome)}" é excluído. Não dá para desfazer.</p>
    <div class="campos"><label class="largo">Manter o cadastro de *<select name="destino_id" required>${opcoes([...parecidas(p), ...lista.filter((x) => x.id !== p.id && !parecidas(p).includes(x))].map((x) => [x.id, x.nome]), '', 'Selecione…')}</select></label></div>
    ${parecidas(p).length ? `<p class="dica">Primeiro na lista: ${esc(parecidas(p).map((x) => x.nome).join(', '))}.</p>` : ''}${rodape('Unificar')}</form>`,
  async (d) => { const r = await api(`/pessoas/${p.id}/unificar`, { metodo: 'POST', corpo: d }); recarregar(); toast(`Unificado em ${r.nome}`); });
  if ($('#novo', el)) $('#novo', el).onclick = () => form();
  el.addEventListener('click', tentar(async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const p = lista.find((x) => x.id === Number(b.dataset.edit || b.dataset.unir || b.dataset.excluir)); if (!p) return;
    if (b.dataset.edit) form(p);
    if (b.dataset.unir) unificar(p);
    if (b.dataset.excluir && confirmar(`Excluir o cadastro de ${p.nome}?`)) { await api('/pessoas/' + p.id, { metodo: 'DELETE' }); recarregar(); toast('Pessoa excluída'); render(); }
  }));
});
