'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { servidor } = require('./helpers');

// Envio automático das planilhas de lançamento, com servidor de e-mail simulado
async function cenario(t) {
  const emails = [];
  const transporteEmail = { sendMail: async (m) => { emails.push(m); } };
  const s = await servidor(undefined, { transporteEmail });
  t.after(s.fechar);
  const { req } = s;
  const dep = (await req('POST', '/departamentos', { nome: 'Operações' })).body;
  const eu = (await req('GET', '/eu')).body;
  await req('POST', '/usuarios', { nome: 'Silvio Santos', email: 'silvio@x.com', senha: 'senha-silvio', perfil: 'gestor', departamento_id: dep.id });
  await req('POST', '/usuarios', { nome: 'Ana Lima', email: 'ana@x.com', senha: 'senha-ana-12', perfil: 'colaborador', departamento_id: dep.id });
  const novo = (d) => req('POST', '/indicadores', { departamento_id: dep.id, polaridade: 'maior_melhor', meta: 90, ...d }).then((r) => r.body);
  const i1 = await novo({ codigo: 'OPE-001', nome: 'Reclamações no prazo', responsavel: 'SILVIO', forma_lancamento: 'razao', rotulo_realizado: 'Respostas no prazo', rotulo_base: 'Reclamações' });
  await novo({ codigo: 'OPE-002', nome: 'Despacho no CCO', responsavel: 'Silvio' });
  await novo({ codigo: 'OPE-003', nome: 'Frota disponível', responsavel: 'Ana Lima' });
  await novo({ codigo: 'OPE-004', nome: 'Sem dono', responsavel: 'Fulano Inexistente' });
  await novo({ codigo: 'OPE-005', nome: 'Sem responsável' });
  return { ...s, emails, dep, eu, i1 };
}

test('envio das planilhas: um e-mail por responsável com a planilha dele, sem repetir', async (t) => {
  const { req, emails } = await cenario(t);
  const per = '2026-11';
  const prev = (await req('GET', `/indicadores/envios?periodo=${per}`)).body;
  const porResp = Object.fromEntries(prev.destinatarios.map((d) => [d.responsavel.toUpperCase() === 'SILVIO' ? 'SILVIO' : d.responsavel, d]));
  assert.deepEqual([porResp.SILVIO.email, porResp.SILVIO.indicadores], ['silvio@x.com', 2], '"SILVIO" e "Silvio" são a mesma pessoa (Silvio Santos)');
  assert.equal(porResp['Fulano Inexistente'].email, null);
  assert.equal(prev.sem_responsavel, 1);

  let r = (await req('POST', '/indicadores/envios/executar', { tipo: 'planilha', periodo: per })).body;
  assert.deepEqual([r.enviados, r.sem_email, r.ja_enviados], [2, 1, 0]);
  const paraSilvio = emails.find((m) => m.to === 'silvio@x.com');
  assert.match(paraSilvio.subject, /novembro\/2026 — 2 indicador/);
  assert.match(paraSilvio.text, /OPE-001 — Reclamações no prazo \(informe Respostas no prazo e Reclamações; o % é calculado: Respostas no prazo ÷ Reclamações × 100\)/);
  assert.equal(paraSilvio.attachments[0].filename, 'modelo-medicoes-2026-11-silvio.xlsx');
  // A planilha anexa contém exatamente os indicadores do Silvio
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(paraSilvio.attachments[0].content);
  const cods = []; wb.getWorksheet('Medições').eachRow((row, n) => { if (n > 1) cods.push(row.getCell(1).value); });
  assert.deepEqual(cods, ['OPE-001', 'OPE-002']);

  // Rodar de novo não reenvia (a não ser com "forcar")
  r = (await req('POST', '/indicadores/envios/executar', { tipo: 'planilha', periodo: per })).body;
  assert.deepEqual([r.enviados, r.ja_enviados], [0, 2]);
  assert.equal(emails.length, 2);
  r = (await req('POST', '/indicadores/envios/executar', { tipo: 'planilha', periodo: per, forcar: true })).body;
  assert.equal(r.enviados, 2);

  // Lembrete: só quem tem pendência, só os indicadores pendentes
  await req('POST', `/indicadores/${(await req('GET', '/indicadores')).body.find((i) => i.codigo === 'OPE-003').id}/medicoes`, { periodo: per, valor: 95 });
  emails.length = 0;
  r = (await req('POST', '/indicadores/envios/executar', { tipo: 'lembrete', periodo: per })).body;
  assert.equal(r.enviados, 1, 'Ana já lançou; só o Silvio recebe lembrete');
  assert.match(emails[0].subject, /Lembrete: 2 indicador/);

  // Histórico na prévia
  const depois = (await req('GET', `/indicadores/envios?periodo=${per}`)).body.destinatarios.find((d) => d.responsavel.toUpperCase() === 'SILVIO');
  assert.deepEqual([depois.planilha.status, depois.lembrete.status], ['enviado', 'enviado']);
});

test('envio: teste para mim, permissões, agendamento e e-mail não configurado', async (t) => {
  const { req, emails, entrarComo, ctx } = await cenario(t);
  // Teste vai para o e-mail de quem pediu, com a planilha do responsável escolhido
  const tst = (await req('POST', '/indicadores/envios/teste', { responsavel: 'Ana Lima', periodo: '2026-11' })).body;
  assert.deepEqual([tst.status, tst.para, tst.responsavel, tst.indicadores], ['enviado', 'admin@empresa.com', 'Ana Lima', 1]);
  assert.match(emails[0].subject, /TESTE/);
  // Somente diretoria/admin
  const ana = await entrarComo('ana@x.com', 'senha-ana-12');
  assert.equal((await ana('POST', '/indicadores/envios/executar', { tipo: 'planilha' })).status, 403);
  assert.equal((await ana('GET', '/indicadores/envios')).status, 403);

  // Agendamento: desligado não envia; ligado envia a partir do dia configurado, e o lembrete entre o dia do lembrete e o prazo
  const envio = ctx.modulos.indicadores.envio;
  emails.length = 0;
  assert.deepEqual(await envio.verificarAgendados(new Date(2026, 11, 3)), { ativo: false });
  await req('PUT', '/configuracoes', { envio_planilhas_ativo: '1', envio_planilhas_dia: '2', envio_lembrete_dia: '8', dia_limite_lancamento: '10' });
  let out = await envio.verificarAgendados(new Date(2026, 11, 1));
  assert.deepEqual(out, {}, 'antes do dia do envio, nada');
  out = await envio.verificarAgendados(new Date(2026, 11, 2, 9));
  assert.deepEqual([out.planilha.periodo, out.planilha.enviados, out.lembrete], ['2026-11', 2, undefined]);
  out = await envio.verificarAgendados(new Date(2026, 11, 2, 10));
  assert.equal(out.planilha.enviados, 0, 'execução seguinte não repete');
  out = await envio.verificarAgendados(new Date(2026, 11, 8, 9));
  assert.equal(out.lembrete.enviados, 2);
  out = await envio.verificarAgendados(new Date(2026, 11, 11, 9));
  assert.equal(out.lembrete, undefined, 'depois do prazo não há lembrete');
  assert.equal(emails.length, 4);
});

test('envio: resumo publicado no canal do Teams só quando há envio novo', async (t) => {
  const http = require('node:http');
  const recebidos = [];
  const canal = http.createServer((rq, rs) => { let b = ''; rq.on('data', (c) => { b += c; }); rq.on('end', () => { recebidos.push(JSON.parse(b)); rs.end('1'); }); });
  await new Promise((ok) => canal.listen(0, '127.0.0.1', ok));
  t.after(() => canal.close());
  const { req } = await cenario(t);
  await req('PUT', '/configuracoes', { teams_webhook: `http://127.0.0.1:${canal.address().port}/hook`, app_url: 'http://RM-NOTE-26:3000' });
  let r = (await req('POST', '/indicadores/envios/executar', { tipo: 'planilha', periodo: '2026-11' })).body;
  assert.equal(r.canais.teams, 'enviado');
  assert.match(recebidos[0].text, /planilhas de novembro\/2026 enviadas por e-mail a 2 responsável/);
  assert.match(recebidos[0].text, /Operações \(\d+\)/);
  assert.match(recebidos[0].text, /http:\/\/RM-NOTE-26:3000\/#\/lancar\?periodo=2026-11/);
  r = (await req('POST', '/indicadores/envios/executar', { tipo: 'planilha', periodo: '2026-11' })).body;
  assert.equal(r.canais, undefined, 'sem envio novo, sem nova mensagem no canal');
  await req('PUT', '/configuracoes', { envio_teams_resumo: '0' });
  r = (await req('POST', '/indicadores/envios/executar', { tipo: 'lembrete', periodo: '2026-11' })).body;
  assert.deepEqual([r.enviados > 0, r.canais, recebidos.length], [true, undefined, 1], 'resumo desligado');
});

test('envio sem SMTP: fica pendente e o agendador não gera planilhas à toa', async (t) => {
  const s = await servidor();
  t.after(s.fechar);
  const { req, ctx } = s;
  const dep = (await req('POST', '/departamentos', { nome: 'X' })).body;
  await req('POST', '/usuarios', { nome: 'Bia', email: 'bia@x.com', senha: 'senha-bia-12', perfil: 'gestor', departamento_id: dep.id });
  await req('POST', '/indicadores', { codigo: 'X-1', nome: 'I', departamento_id: dep.id, polaridade: 'maior_melhor', meta: 1, responsavel: 'Bia' });
  const r = (await req('POST', '/indicadores/envios/executar', { tipo: 'planilha', periodo: '2026-11' })).body;
  assert.deepEqual([r.enviados, r.nao_configurado], [0, 1]);
  await req('PUT', '/configuracoes', { envio_planilhas_ativo: '1' });
  assert.deepEqual(await ctx.modulos.indicadores.envio.verificarAgendados(new Date(2026, 11, 5)), { ativo: true, email: 'nao_configurado' });
  const prev = (await req('GET', '/indicadores/envios?periodo=2026-11')).body;
  assert.equal(prev.smtp_configurado, false);
  assert.equal(prev.destinatarios[0].planilha.status, 'nao_configurado');
});
