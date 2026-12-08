'use strict';
// Envio automático das planilhas de lançamento: todo mês, cada responsável recebe por e-mail a planilha
// (Excel) só com os seus indicadores; perto do prazo, um lembrete com o que ainda falta; e um resumo no
// canal do Teams/Slack. Cada envio fica registrado em ind_envios (um por período, tipo e responsável),
// o que evita mandar o mesmo e-mail duas vezes quando a verificação roda de hora em hora.
const E = require('../../core/erros');
const { usuarioAtual } = require('../../core/contexto');
const { periodoAnterior } = require('./alertas');
const formas = require('./formas');

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const mesExtenso = (p) => { const [a, m] = p.split('-').map(Number); return `${MESES[m - 1]}/${a}`; };
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const TIPOS = ['planilha', 'lembrete'];

function criarEnvioService(db, core, ind, entrada, notificacoes) {
  const cfg = () => ({
    ativo: core.obterConfig('envio_planilhas_ativo') === '1',
    dia_envio: Number(core.obterConfig('envio_planilhas_dia', 1)) || 1,
    dia_lembrete: Number(core.obterConfig('envio_lembrete_dia', 8)) || 8,
    dia_limite: Number(core.obterConfig('dia_limite_lancamento', 10)) || 10,
    teams: core.obterConfig('envio_teams_resumo', '1') !== '0',
  });

  /** Usuário do responsável: nome igual (sem acento/maiúsculas) ou nome do usuário que começa com o do responsável. */
  function usuarioDo(responsavel) {
    const alvo = norm(responsavel);
    const usuarios = db.prepare('SELECT id, nome, email FROM usuarios WHERE ativo=1').all();
    const iguais = usuarios.filter((u) => norm(u.nome) === alvo);
    if (iguais.length === 1) return { usuario: iguais[0] };
    const candidatos = iguais.length ? iguais : usuarios.filter((u) => norm(u.nome).startsWith(alvo + ' ') || alvo.startsWith(norm(u.nome) + ' '));
    if (candidatos.length === 1) return { usuario: candidatos[0] };
    if (candidatos.length > 1) return { motivo: `nome ambíguo (${candidatos.map((u) => u.nome).join(', ')})` };
    return { motivo: 'nenhum usuário com esse nome' };
  }

  /** Indicadores de lançamento manual agrupados por responsável; no lembrete, só os sem medição no período. */
  function grupos(periodo, tipo) {
    const medidos = new Set(db.prepare('SELECT indicador_id i FROM ind_medicoes WHERE periodo=?').all(periodo).map((r) => r.i));
    const porResp = new Map(); let semResponsavel = 0;
    for (const i of ind.listar()) {
      if (!i.codigo || i.tipo === 'calculado') continue;
      if (tipo === 'lembrete' && medidos.has(i.id)) continue;
      const r = String(i.responsavel || '').trim();
      if (!r) { semResponsavel++; continue; }
      const k = norm(r);
      if (!porResp.has(k)) porResp.set(k, { responsavel: r, indicadores: [] });
      porResp.get(k).indicadores.push(i);
    }
    return { lista: [...porResp.values()].sort((a, b) => a.responsavel.localeCompare(b.responsavel, 'pt-BR')), semResponsavel };
  }

  function textoEmail(tipo, periodo, nome, inds, c) {
    const url = notificacoes.appUrl();
    const linhas = inds.map((i) => `  • ${i.codigo} — ${i.nome}${formas.comCalculo(i.forma_lancamento)
      ? ` (informe ${i.rotulo_realizado || 'Realizado'} e ${i.rotulo_base || 'Base'}; o % é calculado: ${formas.textoFormula(i.forma_lancamento, i.rotulo_realizado, i.rotulo_base)})` : ''}`);
    return [
      `Olá, ${String(nome).split(' ')[0]}.`, '',
      tipo === 'lembrete'
        ? `Lembrete: ainda faltam os resultados de ${mesExtenso(periodo)} destes ${inds.length} indicador(es). O prazo é dia ${c.dia_limite}.`
        : `Segue em anexo a planilha para lançar os resultados de ${mesExtenso(periodo)} dos seus ${inds.length} indicador(es). Prazo: dia ${c.dia_limite}.`,
      '', ...linhas, '',
      'Como lançar (escolha um):',
      `  1. Preencha a planilha anexa e importe em ${url}/#/importar (Importar planilhas → 2. Medições → Validar → Importar).`,
      `  2. Ou lance direto no sistema: ${url}/#/lancar?periodo=${periodo}`,
      '', 'Mensagem automática do KPI & Metas.',
    ].join('\n');
  }

  /**
   * Envia as planilhas (ou o lembrete) do período. Já enviado não é reenviado (salvo "forcar").
   * Sem SMTP configurado, registra "nao_configurado" e tenta de novo na próxima execução.
   */
  async function enviar({ tipo = 'planilha', periodo, forcar = false, origem = 'manual' } = {}) {
    if (origem === 'manual') core.exigirPerfil('diretoria');
    E.umDe(tipo, 'tipo', TIPOS);
    const per = periodo ? E.periodo(periodo) : periodoAnterior();
    const c = cfg();
    const { lista, semResponsavel } = grupos(per, tipo);
    const registro = db.prepare(`INSERT INTO ind_envios (periodo, tipo, responsavel, usuario_id, email, indicadores, status, detalhe, enviado_em)
        VALUES (?,?,?,?,?,?,?,?,datetime('now')) ON CONFLICT(periodo, tipo, responsavel) DO UPDATE SET usuario_id=excluded.usuario_id,
        email=excluded.email, indicadores=excluded.indicadores, status=excluded.status, detalhe=excluded.detalhe, enviado_em=excluded.enviado_em`);
    const anterior = db.prepare('SELECT status FROM ind_envios WHERE periodo=? AND tipo=? AND responsavel=?');
    const res = { periodo: per, tipo, enviados: 0, ja_enviados: 0, sem_email: 0, nao_configurado: 0, erros: 0, sem_responsavel: semResponsavel, itens: [] };
    for (const g of lista) {
      const ant = anterior.get(per, tipo, g.responsavel);
      if (ant?.status === 'enviado' && !forcar) { res.ja_enviados++; res.itens.push({ responsavel: g.responsavel, status: 'ja_enviado' }); continue; }
      const { usuario, motivo } = usuarioDo(g.responsavel);
      if (!usuario?.email) {
        registro.run(per, tipo, g.responsavel, usuario?.id ?? null, null, g.indicadores.length, 'sem_email', motivo || 'usuário sem e-mail');
        res.sem_email++; res.itens.push({ responsavel: g.responsavel, status: 'sem_email', detalhe: motivo }); continue;
      }
      let status;
      try {
        const m = await entrada.modeloImportacao({ formato: 'xlsx', periodo: per, codigos: g.indicadores.map((i) => i.codigo), responsavel: g.responsavel });
        const assunto = tipo === 'lembrete'
          ? `[KPI & Metas] Lembrete: ${g.indicadores.length} indicador(es) pendente(s) de ${mesExtenso(per)}`
          : `[KPI & Metas] Lançamento de ${mesExtenso(per)} — ${g.indicadores.length} indicador(es)`;
        status = await notificacoes.enviarEmail(usuario.email, assunto, textoEmail(tipo, per, usuario.nome, g.indicadores, c),
          { anexos: [{ filename: m.nome, content: m.conteudo, contentType: m.tipo }] });
      } catch (e) { status = 'erro: ' + e.message; }
      registro.run(per, tipo, g.responsavel, usuario.id, usuario.email, g.indicadores.length, status, origem);
      notificacoes.registrarEnvio('email', usuario.email, `${tipo} ${per}: ${status}`);
      if (status === 'enviado') res.enviados++; else if (status === 'nao_configurado') res.nao_configurado++; else res.erros++;
      res.itens.push({ responsavel: g.responsavel, email: usuario.email, status });
    }
    // Resumo no canal: só quando houve envio novo (as execuções seguintes do agendador não repetem)
    if (c.teams && res.enviados > 0) {
      const porArea = new Map();
      for (const g of lista) for (const i of g.indicadores) porArea.set(i.departamento, (porArea.get(i.departamento) || 0) + 1);
      const areas = [...porArea].sort((a, b) => b[1] - a[1]).map(([a, n]) => `${a} (${n})`).join(', ');
      const total = lista.reduce((s, g) => s + g.indicadores.length, 0);
      const texto = tipo === 'lembrete'
        ? `Lembrete KPI & Metas — ${total} indicador(es) ainda sem resultado de ${mesExtenso(per)}; prazo dia ${c.dia_limite}.\nPendentes por área: ${areas}.\nLançar: ${notificacoes.appUrl()}/#/lancar?periodo=${per}`
        : `KPI & Metas — planilhas de ${mesExtenso(per)} enviadas por e-mail a ${res.enviados} responsável(is); prazo dia ${c.dia_limite}.\nIndicadores por área: ${areas}.\nLançar: ${notificacoes.appUrl()}/#/lancar?periodo=${per}`;
      res.canais = await notificacoes.postarCanais(texto);
    }
    // Auditoria só quando houve envio/erro ou foi acionado manualmente (o agendador roda de hora em hora)
    if (origem !== 'agendado' || res.enviados || res.erros) {
      core.auditar('indicadores', 'envio_planilhas', null, tipo, { periodo: per, origem, enviados: res.enviados, sem_email: res.sem_email, erros: res.erros, nao_configurado: res.nao_configurado });
    }
    return res;
  }

  /** Envia a planilha de um responsável para o próprio usuário que pediu o teste (não registra no histórico). */
  async function enviarTeste({ responsavel, periodo } = {}) {
    core.exigirPerfil('diretoria');
    const eu = db.prepare('SELECT nome, email FROM usuarios WHERE id=?').get(usuarioAtual()?.id);
    E.exigir(eu?.email, 'Seu usuário não tem e-mail cadastrado');
    const per = periodo ? E.periodo(periodo) : periodoAnterior();
    const { lista } = grupos(per, 'planilha');
    E.exigir(lista.length, 'Nenhum indicador com responsável definido');
    const g = (responsavel && lista.find((x) => norm(x.responsavel) === norm(responsavel))) || lista[0];
    const m = await entrada.modeloImportacao({ formato: 'xlsx', periodo: per, codigos: g.indicadores.map((i) => i.codigo), responsavel: g.responsavel });
    const status = await notificacoes.enviarEmail(eu.email, `[KPI & Metas] TESTE — planilha de ${g.responsavel} (${mesExtenso(per)})`,
      `ESTE É UM TESTE: é assim que ${g.responsavel} receberia a mensagem.\n\n${textoEmail('planilha', per, g.responsavel, g.indicadores, cfg())}`,
      { anexos: [{ filename: m.nome, content: m.conteudo, contentType: m.tipo }] });
    notificacoes.registrarEnvio('email', eu.email, `teste: ${status}`);
    return { status, para: eu.email, responsavel: g.responsavel, indicadores: g.indicadores.length, arquivo: m.nome };
  }

  /** Prévia: quem recebe, com qual e-mail, quantos indicadores e o que já foi enviado no período. */
  function previa({ periodo } = {}) {
    core.exigirPerfil('diretoria');
    const per = periodo ? E.periodo(periodo) : periodoAnterior();
    const { lista, semResponsavel } = grupos(per, 'planilha');
    const pend = grupos(per, 'lembrete').lista;
    const log = db.prepare('SELECT tipo, status, enviado_em FROM ind_envios WHERE periodo=? AND responsavel=?');
    const destinatarios = lista.map((g) => {
      const { usuario, motivo } = usuarioDo(g.responsavel);
      const envios = Object.fromEntries(log.all(per, g.responsavel).map((r) => [r.tipo, { status: r.status, em: r.enviado_em }]));
      return { responsavel: g.responsavel, usuario: usuario?.nome || null, email: usuario?.email || null, motivo: usuario?.email ? null : (motivo || 'usuário sem e-mail'),
        indicadores: g.indicadores.length, pendentes: pend.find((p) => norm(p.responsavel) === norm(g.responsavel))?.indicadores.length || 0,
        planilha: envios.planilha || null, lembrete: envios.lembrete || null };
    });
    return { periodo: per, configuracao: cfg(), smtp_configurado: !!core.obterConfig('smtp_host'), destinatarios, sem_responsavel: semResponsavel };
  }

  /** Execução agendada (de hora em hora): manda as planilhas a partir do dia de envio e o lembrete a partir do dia do lembrete. */
  async function verificarAgendados(hoje = new Date()) {
    const c = cfg();
    if (!c.ativo) return { ativo: false };
    if (!notificacoes.emailConfigurado()) return { ativo: true, email: 'nao_configurado' }; // nada a fazer até configurar o SMTP
    const per = periodoAnterior(hoje);
    const dia = hoje.getDate();
    const out = {};
    if (dia >= c.dia_envio) out.planilha = await enviar({ tipo: 'planilha', periodo: per, origem: 'agendado' });
    if (dia >= c.dia_lembrete && dia <= c.dia_limite) out.lembrete = await enviar({ tipo: 'lembrete', periodo: per, origem: 'agendado' });
    return out;
  }

  return { enviar, enviarTeste, previa, verificarAgendados, usuarioDo };
}

module.exports = { criarEnvioService };
