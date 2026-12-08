'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { servidor } = require('./helpers');

async function cenario(t) {
  const s = await servidor();
  t.after(s.fechar);
  const { req } = s;
  const dir = (await req('POST', '/departamentos', { nome: 'Diretoria Operacional', tipo: 'diretoria' })).body;
  const ope = (await req('POST', '/departamentos', { nome: 'Operações', tipo: 'gerencia', pai_id: dir.id })).body;
  const fin = (await req('POST', '/departamentos', { nome: 'Financeiro', tipo: 'gerencia' })).body;
  const novo = (d) => req('POST', '/indicadores', { polaridade: 'maior_melhor', meta: 90, ...d }).then((r) => r.body);
  const iOpe = await novo({ codigo: 'OPE-001', nome: 'Pontualidade', departamento_id: ope.id });
  const iOpe2 = await novo({ codigo: 'OPE-002', nome: 'Frota disponível', departamento_id: ope.id });
  const iFin = await novo({ codigo: 'FIN-001', nome: 'Margem', departamento_id: fin.id });
  return { ...s, dir, ope, fin, iOpe, iOpe2, iFin };
}
const usuario = (req, d) => req('POST', '/usuarios', { senha: 'senha-teste-12', ...d });

test('perfis padrão reproduzem o acesso de antes e o /eu informa permissões e alcance', async (t) => {
  const { req, entrarComo, ope, iOpe, iFin } = await cenario(t);
  const { perfis, permissoes } = (await req('GET', '/perfis')).body;
  assert.deepEqual(perfis.map((p) => p.codigo).sort(), ['admin', 'colaborador', 'diretoria', 'gestor']);
  assert.ok(permissoes.some((p) => p.codigo === 'metas.remuneracao'));
  const gestorPerfil = perfis.find((p) => p.codigo === 'gestor');
  assert.deepEqual([gestorPerfil.escopo, gestorPerfil.permissoes.includes('kpi.lancar'), gestorPerfil.permissoes.includes('metas.gerir')], ['area', true, false]);

  await usuario(req, { nome: 'Gil', email: 'gil@x.com', perfil: 'gestor', departamento_id: ope.id });
  await usuario(req, { nome: 'Cleo', email: 'cleo@x.com', perfil: 'colaborador', departamento_id: ope.id });
  const gil = await entrarComo('gil@x.com', 'senha-teste-12');
  const cleo = await entrarComo('cleo@x.com', 'senha-teste-12');
  const eu = (await gil('GET', '/eu')).body;
  assert.deepEqual([eu.perfil_nome, eu.escopo, eu.permissoes.includes('kpi.editar'), eu.permissoes.includes('admin.usuarios')], ['Gestor', 'area', true, false]);
  // Gestor: vê e lança só na própria área; colaborador só consulta
  assert.equal((await gil('POST', `/indicadores/${iOpe.id}/medicoes`, { periodo: '2026-10', valor: 95 })).status, 201);
  assert.equal((await gil('GET', `/indicadores/${iFin.id}`)).status, 403);
  assert.equal((await cleo('GET', `/indicadores/${iOpe.id}`)).status, 200);
  assert.equal((await cleo('POST', `/indicadores/${iOpe.id}/medicoes`, { periodo: '2026-11', valor: 95 })).status, 403);
  assert.equal((await gil('GET', '/perfis')).status, 403);
  assert.equal((await gil('GET', '/auditoria')).status, 403);
});

test('perfil personalizado: permissões separadas, alcance e menus de KPIs e Metas', async (t) => {
  const { req, entrarComo, dir, ope, fin, iOpe, iFin } = await cenario(t);
  // Analista: lança medições em todas as áreas, mas não edita fichas nem vê metas
  const analista = (await req('POST', '/perfis', { nome: 'Analista de KPIs', escopo: 'tudo', permissoes: ['kpi.ver', 'kpi.lancar'] })).body;
  assert.equal(analista.codigo, 'analista_de_kpis');
  await usuario(req, { nome: 'Ana', email: 'ana@x.com', perfil: analista.codigo });
  const ana = await entrarComo('ana@x.com', 'senha-teste-12');
  assert.equal((await ana('POST', `/indicadores/${iFin.id}/medicoes`, { periodo: '2026-10', valor: 80 })).status, 201, 'lança em qualquer área');
  const editar = await ana('PUT', `/indicadores/${iFin.id}`, { ...iFin, meta: 50 });
  assert.equal(editar.status, 403);
  assert.match(editar.body.erro, /Criar e editar indicadores/);
  assert.equal((await ana('POST', '/planos', { indicador_id: iFin.id, titulo: 'X' })).status, 403);
  assert.equal((await ana('GET', '/metas/ciclos/1/apuracao')).status, 403, 'sem "ver metas" o módulo Metas fica fechado');
  assert.equal((await ana('GET', '/metas/ciclos')).status, 200, 'a lista de ciclos continua (para o "meu bônus" no Painel)');

  // Consulta de metas sem KPIs, só na diretoria operacional (e abaixo dela)
  const so = (await req('POST', '/perfis', { nome: 'Consulta de metas', escopo: 'area', permissoes: ['metas.ver'] })).body;
  await usuario(req, { nome: 'Rui', email: 'rui@x.com', perfil: so.codigo, departamento_id: dir.id });
  const rui = await entrarComo('rui@x.com', 'senha-teste-12');
  assert.equal((await rui('GET', '/indicadores')).status, 403);
  assert.equal((await rui('GET', '/indicadores/painel')).status, 403);
  assert.equal((await rui('GET', '/governanca/benchmark')).status, 403);
  assert.deepEqual((await rui('GET', '/eu')).body.departamentos_visiveis.sort(), [dir.id, ope.id].sort());

  // Ajustar o perfil muda o acesso de quem já o tem (sem novo login)
  await req('PUT', `/perfis/${so.codigo}`, { nome: 'Consulta de metas', escopo: 'area', permissoes: ['metas.ver', 'kpi.ver'] });
  const lista = (await rui('GET', '/indicadores')).body;
  assert.deepEqual(lista.map((i) => i.codigo).sort(), ['OPE-001', 'OPE-002'], 'só a área dele');
  assert.equal(lista.find((i) => i.id === iOpe.id).id, iOpe.id);
  assert.ok(fin.id);
});

test('perfis: regras de segurança (Administrador, exclusão, remuneração, cadastro de usuários)', async (t) => {
  const { req, entrarComo, ope } = await cenario(t);
  assert.equal((await req('PUT', '/perfis/admin', { nome: 'Administrador', escopo: 'tudo', permissoes: [] })).status, 403);
  assert.equal((await req('DELETE', '/perfis/gestor')).status, 400, 'perfis padrão não são excluídos');
  assert.equal((await req('POST', '/perfis', { nome: 'X', permissoes: ['nao.existe'] })).status, 400);
  assert.equal((await req('POST', '/perfis', { nome: 'Gestor', permissoes: [] })).status, 400, 'nome repetido');

  // RH: cadastra usuários, mas não concede Administrador nem acesso individual à remuneração, e não edita perfis
  const rh = (await req('POST', '/perfis', { nome: 'RH', escopo: 'tudo', permissoes: ['admin.usuarios', 'metas.ver', 'metas.remuneracao'] })).body;
  await usuario(req, { nome: 'Rita', email: 'rita@x.com', perfil: rh.codigo });
  const rita = await entrarComo('rita@x.com', 'senha-teste-12');
  assert.equal((await rita('GET', '/eu')).body.permissoes.includes('metas.remuneracao'), true);
  const novo = await rita('POST', '/usuarios', { nome: 'Leo', email: 'leo@x.com', perfil: 'colaborador', departamento_id: ope.id, senha: 'senha-teste-12' });
  assert.equal(novo.status, 201);
  assert.equal((await rita('POST', '/usuarios', { nome: 'Max', email: 'max@x.com', perfil: 'admin', senha: 'senha-teste-12' })).status, 403);
  assert.equal((await rita('PUT', `/usuarios/${novo.body.id}`, { ...novo.body, ver_remuneracao: true })).status, 403);
  assert.equal((await rita('POST', '/perfis', { nome: 'Y', permissoes: [] })).status, 403);
  assert.equal((await rita('GET', '/perfis')).status, 200);
  // Perfil com alcance na área exige departamento
  assert.equal((await req('POST', '/usuarios', { nome: 'Sem', email: 'sem@x.com', perfil: 'gestor', senha: 'senha-teste-12' })).status, 400);

  // Excluir: só sem usuários
  assert.equal((await req('DELETE', `/perfis/${rh.codigo}`)).status, 400);
  const vazio = (await req('POST', '/perfis', { nome: 'Temporário', permissoes: ['kpi.ver'] })).body;
  assert.equal((await req('DELETE', `/perfis/${vazio.codigo}`)).status, 204);
  const aud = (await req('GET', '/auditoria?entidade=perfil')).body;
  assert.deepEqual(aud.map((a) => a.acao).slice(0, 2), ['excluir', 'criar']);
});

test('visões KPIs × Metas: filtro e selo dos indicadores ligados a metas bonificáveis', async (t) => {
  const { req, entrarComo, ope, iOpe } = await cenario(t);
  const ciclo = (await req('POST', '/metas/ciclos', { nome: 'PLR 2026', inicio: '2026-01', fim: '2026-12', status: 'ativo' })).body;
  const meta = await req('POST', '/metas', { ciclo_id: ciclo.id, departamento_id: ope.id, nome: 'Pontualidade média', polaridade: 'maior_melhor', peso: 100,
    gatilho: 80, alvo: 95, fonte: 'indicador', indicador_id: iOpe.id, agregacao: 'media' });
  assert.equal(meta.status, 201);
  const todos = (await req('GET', '/indicadores')).body;
  assert.deepEqual(todos.find((i) => i.id === iOpe.id).metas.map((m) => [m.nome, m.ciclo, m.peso]), [['Pontualidade média', 'PLR 2026', 100]]);
  assert.deepEqual((await req('GET', '/indicadores?grupo=meta')).body.map((i) => i.codigo), ['OPE-001']);
  assert.deepEqual((await req('GET', '/indicadores?grupo=kpi')).body.map((i) => i.codigo).sort(), ['FIN-001', 'OPE-002']);
  assert.equal((await req('GET', `/indicadores/${iOpe.id}`)).body.metas.length, 1);
  assert.equal((await req('GET', '/indicadores/painel')).body.ligados_metas, 1);

  // Quem não vê metas não recebe o vínculo (nem o filtro tem efeito)
  const p = (await req('POST', '/perfis', { nome: 'Só KPIs', escopo: 'tudo', permissoes: ['kpi.ver'] })).body;
  await usuario(req, { nome: 'Kai', email: 'kai@x.com', perfil: p.codigo });
  const kai = await entrarComo('kai@x.com', 'senha-teste-12');
  const visto = (await kai('GET', '/indicadores?grupo=meta')).body;
  assert.equal(visto.length, 3);
  assert.equal(visto[0].metas, undefined);
  assert.equal((await kai('GET', '/indicadores/painel')).body.ligados_metas, null);
});
