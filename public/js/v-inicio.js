'use strict';
/* Login, primeiro acesso, painel, perfil e lançamento rápido. */

rota('/login', async (el, _, q) => {
  const st = await api('/auth/estado');
  if (st.usuario) { irPara('#/'); return; }
  if (st.precisa_configurar) {
    el.innerHTML = `<div class="login card"><h1>Configuração inicial</h1><p class="muted">Crie a conta do administrador do sistema.</p>
      <form><label>Nome<input name="nome" required autocomplete="name"></label><label>E-mail<input name="email" type="email" required autocomplete="email"></label>
      <label>Senha (mín. 8 caracteres)<input name="senha" type="password" minlength="8" required autocomplete="new-password"></label>
      <button class="btn pri largo">Criar administrador</button></form></div>`;
    $('form', el).addEventListener('submit', tentar(async (e) => { e.preventDefault(); await api('/auth/configurar', { metodo: 'POST', corpo: dadosForm(e.target) }); await iniciarSessao(); irPara('#/'); }));
    return;
  }
  el.innerHTML = `<div class="login card"><h1><span class="logo">◆</span> KPI &amp; Metas</h1><p class="muted">Gestão de indicadores e metas bonificáveis</p>
    ${q.erro ? `<div class="aviso erro">${esc(q.erro)}</div>` : ''}
    <form><label>E-mail<input name="email" type="email" required autocomplete="username"></label>
    <label>Senha<input name="senha" type="password" required autocomplete="current-password"></label>
    <button class="btn pri largo">Entrar</button></form>
    ${st.sso ? `<div class="ou">ou</div><a class="btn largo" href="/api/auth/sso/iniciar">Entrar com ${esc(st.sso.nome)}</a>` : ''}</div>`;
  $('form', el).addEventListener('submit', tentar(async (e) => { e.preventDefault(); await api('/auth/login', { metodo: 'POST', corpo: dadosForm(e.target) }); $('#toast').hidden = true; await iniciarSessao(); irPara('#/'); }));
}, { publica: true });

rota('/perfil', async (el) => {
  const u = estado.usuario;
  el.innerHTML = `<div class="cabecalho"><h1>Meu perfil</h1></div><div class="grid g2">
    <div class="card"><h2>${esc(u.nome)}</h2><dl class="ficha"><dt>E-mail</dt><dd>${esc(u.email)}</dd><dt>Login p/ menções</dt><dd>@${esc(u.login)}</dd>
      <dt>Perfil</dt><dd>${esc(u.perfil_nome || rot(u.perfil))}</dd><dt>Departamento</dt><dd>${esc(estado.departamentos.find((d) => d.id === u.departamento_id)?.nome || '—')}</dd></dl>
      <form id="fPref"><label class="check"><input type="checkbox" name="notificar_email" ${u.notificar_email ? 'checked' : ''}> Receber notificações por e-mail</label></form></div>
    <div class="card"><h2>Alterar senha</h2>${u.sso && !u.tem_senha ? '<p class="muted">Sua conta usa login único (SSO).</p>' : ''}
      <form id="fSenha"><label>Senha atual<input type="password" name="atual" autocomplete="current-password"></label>
      <label>Nova senha<input type="password" name="nova" minlength="8" required autocomplete="new-password"></label><div class="rodape-form"><button class="btn pri">Alterar senha</button></div></form></div></div>`;
  $('#fPref', el).addEventListener('change', tentar(async (e) => { estado.usuario = { ...estado.usuario, ...(await api('/eu/preferencias', { metodo: 'PUT', corpo: dadosForm(e.currentTarget) })) }; toast('Preferência salva'); }));
  $('#fSenha', el).addEventListener('submit', tentar(async (e) => { e.preventDefault(); await api('/eu/senha', { metodo: 'PUT', corpo: dadosForm(e.target) }); e.target.reset(); toast('Senha alterada'); }));
});

// ============ PAINÉIS ============
// Cada módulo tem o próprio painel: KPIs (#/) e Metas (#/metas/painel), acessados pelos menus do topo.
const comKpis = () => temModulo('indicadores') && pode('kpi.ver');
const comMetas = () => temModulo('metas') && pode('metas.ver');

/** Ciclo atual (ativo ou o mais recente) e "meu bônus" de quem participa dele. */
async function cicloEMeuBonus() {
  const ciclos = temModulo('metas') ? await api('/metas/ciclos') : [];
  const ciclo = ciclos.find((c) => c.status === 'ativo') || ciclos[0];
  return { ciclo, meu: ciclo ? await api(`/metas/ciclos/${ciclo.id}/meu-bonus`) : null };
}
const cardMeuBonus = (meu) => (meu?.participa ? `<a class="card destaque clicavel" href="#/metas?ciclo=${meu.ciclo.id}&aba=individuais"><div class="depto-topo"><div><h2 style="margin:0">Meu bônus — ${esc(meu.ciclo.nome)}</h2>
      <div class="muted">Nota final ${pct(meu.nota_final)} · ${meu.meses_elegiveis}/${meu.meses_ciclo} meses elegíveis${meu.redutor_pct ? ` · redutor ${pct(meu.redutor_pct)}` : ''}</div>
      ${meu.motivos.length ? `<div class="muted">⚠ ${esc(meu.motivos.join('; '))}</div>` : ''}</div>
      <div class="nota-grande">${moeda(meu.bonus)}</div></div><p class="dica">Valor ${meu.ciclo.status === 'encerrado' ? 'final' : 'parcial, calculado com os resultados lançados até agora'}. Clique para ver o detalhamento.</p></a>` : '');
const cabecalhoPainel = (titulo) => `<div class="cabecalho"><div><h1>${titulo}</h1>
  <div class="muted">Olá, ${esc(estado.usuario.nome.split(' ')[0])}${veTodasAreas() ? '' : ' — dados das suas áreas'}</div></div></div>`;

// Entrada: abre o último módulo usado neste aparelho; sem escolha anterior e com os dois módulos, mostra a tela de escolha
rota('/', async (el) => {
  const disp = modulosDisponiveis();
  let ultimo = null; try { ultimo = localStorage.getItem('modulo'); } catch { /* sem storage */ }
  if (disp.length === 1 || disp.includes(ultimo)) { irPara(PAINEL_MODULO[disp.includes(ultimo) ? ultimo : disp[0]]); return; }
  if (disp.length > 1) { irPara('#/modulos'); return; }
  // Sem acesso aos módulos: só o próprio bônus, se participar de um ciclo
  const { meu } = await cicloEMeuBonus();
  el.innerHTML = cabecalhoPainel('Painel') + (cardMeuBonus(meu) || '<div class="card vazio">Nenhum dado disponível para o seu perfil.</div>');
});

rota('/modulos', async (el) => {
  const disp = modulosDisponiveis();
  if (disp.length < 2) { irPara('#/'); return; }
  const DESC = { kpis: 'Indicadores de desempenho, planos de ação, mapa estratégico e reuniões', metas: 'Metas bonificáveis, scorecard do ciclo, bônus e colaboradores' };
  const ICONE = { kpis: '▦', metas: '◎' };
  el.innerHTML = `<div class="escolha-modulo"><h1>Olá, ${esc(estado.usuario.nome.split(' ')[0])}. Qual módulo você quer abrir?</h1>
    <p class="muted">Dá para trocar a qualquer momento pelo seletor no topo.</p>
    <div class="escolha-cards">${disp.map((m) => `<a class="card clicavel escolha-card" href="${PAINEL_MODULO[m]}"><span class="escolha-ic" aria-hidden="true">${ICONE[m]}</span>
      <b>${NOME_MODULO[m]}</b><span class="muted">${DESC[m]}</span></a>`).join('')}</div></div>`;
});

rota('/kpis', async (el) => {
  if (!comKpis()) { irPara('#/'); return; }
  const pi = await api('/indicadores/painel');
  let html = cabecalhoPainel('Painel de KPIs');
  // Quem não vê o módulo Metas ainda vê o próprio bônus aqui
  if (!comMetas()) html += cardMeuBonus((await cicloEMeuBonus()).meu);
  html += `<div class="grid resumo-painel" style="margin-bottom:16px">
      ${stat('KPIs ativos', pi.total_indicadores, '', '', '#/indicadores')}
      ${pi.ligados_metas ? stat('Ligados a metas', pi.ligados_metas, '', '', '#/indicadores?grupo=meta') : ''}
      ${stat('Atingidos', pi.status.atingido, 'ok', '', '#/indicadores?status=atingido')}
      ${stat('Em atenção', pi.status.atencao, 'at', '', '#/indicadores?status=atencao')}
      ${stat('Em desvio', pi.status.desvio, 'er', '', '#/indicadores?status=desvio')}
      ${pi.status.sem_medicao ? stat('Sem medição', pi.status.sem_medicao, '', '', '#/indicadores?status=sem_medicao') : ''}
      ${stat('Planos em aberto', pi.planos.abertos, '', '', '#/planos?status=abertos')}
      ${stat('Planos com atraso', pi.planos.com_atraso, pi.planos.com_atraso ? 'er' : '', '', '#/planos?atrasados=1')}</div>
    <div class="painel-colunas"><div class="painel-coluna">
      <div class="card"><div class="depto-topo"><h2 style="margin:0">Alertas</h2>${pi.alertas.length ? `<span class="muted" style="font-size:13px">${pi.alertas.length}</span>` : ''}</div>
        ${pi.alertas.length ? `<div class="alertas-lista">${pi.alertas.map((a) => `<div class="alerta">${selo(a.gravidade === 'alta' ? 'desvio' : a.gravidade === 'media' ? 'atencao' : 'pendente', a.gravidade)}
        <a href="${a.plano_id ? '#/planos/' + a.plano_id : '#/indicadores/' + a.indicador_id}">${esc(a.mensagem)}</a></div>`).join('')}</div>` : '<p class="muted" style="margin:8px 0 0">✓ Nenhum alerta no momento.</p>'}</div>
      ${temModulo('governanca') ? '<div class="card" id="cardRanking"></div>' : ''}
      </div><div class="painel-coluna">
      <div class="card"><h2>Indicadores por departamento</h2><div class="tabela-wrap"><table class="compacta tab-deptos"><thead><tr><th>Departamento</th><th class="num">Total</th><th class="num">Atingido</th><th class="num">Atenção</th><th class="num">Desvio</th><th>Saúde</th></tr></thead><tbody>
        ${pi.por_departamento.map((d) => {
    const lk = (n, st) => (n ? `<a href="#/indicadores?departamento_id=${d.departamento_id}${st ? '&status=' + st : ''}">${n}</a>` : n);
    return `<tr><td><a href="#/indicadores?departamento_id=${d.departamento_id}">${esc(d.departamento)}</a></td><td class="num">${lk(d.total)}</td><td class="num">${lk(d.atingido, 'atingido')}</td><td class="num">${lk(d.atencao, 'atencao')}</td><td class="num">${lk(d.desvio, 'desvio')}</td><td class="col-saude">${barra(d.total ? (d.atingido / d.total) * 100 : 0, 100)}</td></tr>`;
  }).join('') || '<tr><td colspan="6" class="vazio">Sem indicadores</td></tr>'}
      </tbody></table></div></div></div></div>`;
  el.innerHTML = html;
  if ($('#cardRanking', el)) await rankingKpis($('#cardRanking', el));
});

rota('/metas/painel', async (el) => {
  if (!comMetas()) { irPara('#/'); return; }
  const { ciclo, meu } = await cicloEMeuBonus();
  const ap = ciclo ? await api(`/metas/ciclos/${ciclo.id}/apuracao`) : null;
  let html = cabecalhoPainel('Painel de metas') + cardMeuBonus(meu);
  if (ap && ap.departamentos.length) {
    const g = ap.gatilho_corporativo;
    html += `<div class="card"><div class="depto-topo"><h2 style="margin:0">Metas bonificáveis — ${esc(ap.ciclo.nome)} ${selo(ap.ciclo.status)}</h2><a class="btn peq" href="#/metas?ciclo=${ap.ciclo.id}">Abrir scorecard</a></div>
      ${g?.definido ? `<p>${selo(g.atingido ? 'atingido' : g.apurado ? 'desvio' : 'pendente', g.atingido ? 'Gatilho corporativo atingido' : g.apurado ? 'Gatilho corporativo NÃO atingido' : 'Gatilho corporativo a apurar')} <span class="muted">${esc(g.descricao || '')} ≥ ${fmt(g.minimo)}</span></p>` : ''}
      <div class="grid g4" style="margin-bottom:12px">${stat('Nota média', pct(ap.totais.nota_media), '', '', `#/metas?ciclo=${ap.ciclo.id}`)}
        ${pode('metas.valores') ? stat('Bônus-alvo', moeda(ap.totais.valor_base), '', '', `#/metas?ciclo=${ap.ciclo.id}`) + stat('Bônus apurado', moeda(ap.totais.bonus), 'ok', '', `#/metas?ciclo=${ap.ciclo.id}&aba=individuais`) : ''}</div>
      <div class="tabela-wrap"><table><thead><tr><th>Departamento</th><th>Nota</th>${pode('metas.valores') ? '<th class="num">Bônus</th>' : ''}<th>Apuração</th></tr></thead><tbody>
      ${ap.departamentos.map((d) => `<tr><td><a href="#/metas?ciclo=${ap.ciclo.id}">${esc(d.departamento)}</a></td><td style="min-width:180px">${barra(d.nota)}</td>${pode('metas.valores') ? `<td class="num">${moeda(d.bonus)}</td>` : ''}<td>${selo(d.status_apuracao)}</td></tr>`).join('')}
      </tbody></table></div></div>`;
  } else {
    html += `<div class="card vazio">${ciclo ? `Nenhuma meta bonificável cadastrada no ciclo ${esc(ciclo.nome)}.` : 'Nenhum ciclo de metas cadastrado.'}<br><br><a class="btn" href="#/metas">Abrir o scorecard do ciclo</a></div>`;
  }
  el.innerHTML = html;
});

// ============ RANKING DE KPIs (no Painel) ============
// Desempenho dos indicadores entre áreas, num mesmo período e nível da estrutura (cálculo em /governanca/benchmark).
const filtroRanking = { periodo: '', nivel: 'gerencia' };
async function rankingKpis(card) {
  const b = await api('/governanca/benchmark?' + qs(filtroRanking));
  const medalha = (p) => (b.ranking.length >= 3 ? ['🥇', '🥈', '🥉'][p - 1] || p : p);
  const situacao = (d) => [['atingido', d.atingidos, 'atingido'], ['atencao', d.atencao, 'atenção'], ['desvio', d.desvios, 'desvio']]
    .filter(([, n]) => n).map(([s, n, t]) => selo(s, `${n} ${t}`)).join(' ') || '<span class="muted">—</span>';
  const area = (d) => `<a href="#/indicadores?departamento_id=${d.departamento_id}"><b>${esc(d.departamento)}</b></a> <span class="muted" style="font-size:12px">${rot(d.tipo)}</span>`;
  card.innerHTML = `<div class="depto-topo"><div><h2 style="margin:0">Ranking de KPIs</h2>
      <div class="muted" style="font-size:13px">Atingido = 100, atenção = 50, desvio = 0 · só áreas com ao menos ${b.cobertura_minima}% dos indicadores medidos no período</div></div>
    <form class="filtros" id="fRanking" style="margin:0" onsubmit="return false">
      <label style="min-width:150px">Período<input type="month" name="periodo" value="${esc(b.periodo)}"></label>
      <label style="min-width:150px">Comparar por<select name="nivel">${opcoes([['gerencia', 'Gerência'], ['diretoria', 'Diretoria'], ['area', 'Área do indicador']], b.nivel)}</select></label></form></div>
  ${b.ranking.length ? `<div class="tabela-wrap"><table class="compacta"><thead><tr><th>#</th><th>Área</th><th>Índice</th><th class="num">Medidos</th><th>Situação</th></tr></thead><tbody>
    ${b.ranking.map((d) => `<tr><td class="posicao">${medalha(d.posicao)}</td><td>${area(d)}</td><td style="min-width:150px">${barra(d.indice, 100)}</td>
      <td class="num">${d.medidos}/${d.indicadores}</td><td>${situacao(d)}</td></tr>`).join('')}</tbody></table></div>`
    : `<p class="muted" style="margin:8px 0">Nenhuma área com dados suficientes em ${mesBR(b.periodo)}. O ranking aparece conforme as áreas lançam os resultados do mês.</p>`}
  ${b.sem_dados.length ? `<details class="sem-dados"><summary><b>${b.sem_dados.length} área(s) sem dados suficientes</b> <span class="muted">— menos de ${b.cobertura_minima}% dos indicadores medidos em ${mesBR(b.periodo)}</span></summary>
    <div class="tabela-wrap"><table class="compacta"><tbody>${b.sem_dados.map((d) => `<tr><td>${area(d)}</td><td class="num">${d.medidos}/${d.indicadores} <span class="muted">(${pct(d.cobertura)})</span></td><td>${situacao(d)}</td></tr>`).join('')}</tbody></table></div></details>` : ''}`;
  $('#fRanking', card).addEventListener('change', tentar(async (e) => {
    Object.assign(filtroRanking, dadosForm(e.currentTarget));
    await rankingKpis(card);
  }));
}

// ============ LANÇAMENTO RÁPIDO (mobile / PWA) ============
rota('/lancar', async (el, _, q) => {
  const periodo = q.periodo || (() => { const d = new Date(); d.setMonth(d.getMonth() - 1); return d.toISOString().slice(0, 7); })();
  const lista = (await api('/indicadores')).filter((i) => i.tipo !== 'calculado' && podeEditarDepto(i.departamento_id, 'kpi.lancar'));
  const meds = await Promise.all(lista.map((i) => api(`/indicadores/${i.id}/medicoes`)));
  const deptos = [...new Map(lista.map((i) => [i.departamento_id, i.departamento])).entries()].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'));
  const resps = [...new Set(lista.map((i) => i.responsavel).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const normal = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  el.innerHTML = `<div class="cabecalho"><div><h1>Lançamento rápido</h1><div class="muted">Registre os valores do período de uma só vez</div></div>
    <label class="inline">Período <input type="month" id="per" value="${periodo}"></label></div>
    <div class="card"><form class="filtros" id="fFiltro">
      <label style="flex:1;min-width:200px">Buscar<input type="search" name="busca" value="${esc(q.busca)}" placeholder="Código ou nome do indicador"></label>
      <label>Departamento<select name="departamento_id">${opcoes(deptos, q.departamento_id, 'Todos')}</select></label>
      <label>Responsável<select name="responsavel">${opcoes(resps.map((r) => [r, r]), q.responsavel, 'Todos')}</select></label>
      <label>Situação no período<select name="situacao">${opcoes([['pendente', 'Sem valor lançado'], ['lancado', 'Já lançados'], ['desvio', 'Em desvio']], q.situacao, 'Todos')}</select></label>
      <button type="button" class="btn peq" id="limpar">Limpar filtros</button></form>
      <p class="muted" id="contagem" style="margin:0"></p></div>
    <form id="fLanc" class="card lancamentos">${lista.map((i, k) => {
    const atual = meds[k].find((m) => m.periodo === periodo);
    const situacao = !atual ? 'pendente' : atual.status === 'desvio' ? 'desvio lancado' : 'lancado';
    return `<div class="lanc-item" data-id="${i.id}" data-depto="${i.departamento_id}" data-resp="${esc(i.responsavel || '')}" data-sit="${situacao}" data-texto="${esc(normal(`${i.codigo || ''} ${i.nome}`))}">
      <div><b>${esc(i.codigo ? i.codigo + ' · ' : '')}${esc(i.nome)}</b><div class="muted" style="font-size:12px">${esc(i.departamento)}${i.responsavel ? ' · ' + esc(i.responsavel) : ''} · ${esc(faixaTexto(i))}</div>
        ${formaComCalculo(i.forma_lancamento) ? `<div class="muted" style="font-size:12px">${esc(formulaForma(i.forma_lancamento, i.rotulo_realizado, i.rotulo_base))}</div>` : ''}</div>
      <div class="lanc-campo ${formaComCalculo(i.forma_lancamento) ? 'lanc-razao' : ''}">${camposLancamento(i, atual, { compacto: true })}
      ${atual ? selo(atual.status) : selo('pendente', 'Pendente')}</div></div>`;
  }).join('') || vazio('Nenhum indicador disponível para lançamento')}
    <div class="vazio" id="semResultado" hidden>Nenhum indicador corresponde aos filtros.</div>
    ${lista.length ? '<div class="rodape-form"><button class="btn pri">Salvar lançamentos</button></div>' : ''}</form>`;
  // Filtra na própria tela (sem recarregar), preservando os valores já digitados
  const fFiltro = $('#fFiltro', el);
  const filtrar = () => {
    const f = dadosForm(fFiltro);
    const busca = normal(f.busca);
    let visiveis = 0;
    for (const item of $$('.lanc-item', el)) {
      const ok = (!busca || item.dataset.texto.includes(busca)) && (!f.departamento_id || item.dataset.depto === f.departamento_id)
        && (!f.responsavel || item.dataset.resp === f.responsavel) && (!f.situacao || item.dataset.sit.split(' ').includes(f.situacao));
      item.hidden = !ok;
      if (ok) visiveis++;
    }
    $('#contagem', el).textContent = `Mostrando ${visiveis} de ${lista.length} indicador(es)`;
    $('#semResultado', el).hidden = visiveis > 0 || !lista.length;
    history.replaceState(null, '', '#/lancar?' + qs({ periodo, ...f }));
  };
  fFiltro.addEventListener('submit', (e) => e.preventDefault());
  fFiltro.addEventListener('input', filtrar);
  fFiltro.addEventListener('change', filtrar);
  $('#limpar', el).onclick = () => { for (const c of $$('[name]', fFiltro)) c.value = ''; filtrar(); };
  filtrar();
  $('#per', el).onchange = (e) => irPara('#/lancar?' + qs({ ...dadosForm(fFiltro), periodo: e.target.value }));
  ligarCalculoRazao($('#fLanc', el));
  $('#fLanc', el).addEventListener('submit', tentar(async (e) => {
    e.preventDefault();
    let n = 0; let desvios = 0; const incompletos = [];
    for (const item of $$('.lanc-item', e.target)) {
      const k = lista.findIndex((i) => String(i.id) === item.dataset.id);
      const ind = lista[k];
      const anterior = meds[k].find((m) => m.periodo === periodo);
      let corpo;
      if (formaComCalculo(ind.forma_lancamento)) {
        const r = $('[name=realizado]', item).value; const b = $('[name=base]', item).value;
        if (r === '' && b === '') continue;
        if (r === '' || b === '') { incompletos.push(ind.codigo || ind.nome); continue; }
        if (anterior && Number(anterior.realizado) === Number(r) && Number(anterior.base) === Number(b)) continue;
        corpo = { periodo, realizado: r, base: b };
      } else {
        const v = $('[name=valor]', item).value;
        if (v === '' || (anterior && Number(anterior.valor) === Number(v))) continue;
        corpo = { periodo, valor: v };
      }
      const res = await api(`/indicadores/${ind.id}/medicoes`, { metodo: 'POST', corpo });
      n++; if (res.exige_analise) desvios++;
    }
    toast(`${n} lançamento(s) salvo(s)${desvios ? ` — ${desvios} desvio(s) exigem análise` : ''}${incompletos.length ? ` — incompletos (falta realizado ou base): ${incompletos.join(', ')}` : ''}`, desvios > 0 || incompletos.length > 0);
    render();
  }));
});
