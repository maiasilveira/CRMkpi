'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { servidor } = require('./helpers');
const migrarCore = require('../src/core/schema');
const { PASSOS } = require('../src/modules/indicadores/schema');
const { aplicarMigracoes } = require('../src/core/migracoes');

test('responsável e gestor imediato vêm do cadastro de pessoas, com gestor preenchido pelo cadastro', async (t) => {
  const s = await servidor();
  t.after(s.fechar);
  const { req } = s;
  const area = (await req('POST', '/departamentos', { nome: 'Operações', tipo: 'gerencia' })).body;
  const chefe = (await req('POST', '/pessoas', { nome: 'MATHEUS DANTAS' })).body;
  assert.equal(chefe.nome, 'Matheus Dantas'); // nome todo em maiúsculas vira nome próprio
  const silvio = (await req('POST', '/pessoas', { nome: 'Silvio Souza', gestor_id: chefe.id, departamento_id: area.id })).body;
  assert.equal((await req('POST', '/pessoas', { nome: 'silvio  souza' })).status, 400); // mesma grafia sem maiúsculas/espaços
  // Gestor não pode ser a própria pessoa nem alguém abaixo dela
  assert.equal((await req('PUT', `/pessoas/${chefe.id}`, { nome: 'Matheus Dantas', gestor_id: silvio.id })).status, 400);

  // Escolhendo só o responsável, o gestor imediato vem do cadastro
  const ind = (await req('POST', '/indicadores', { codigo: 'OPE-001', nome: 'Despacho', departamento_id: area.id, polaridade: 'menor_melhor', meta: 10, responsavel_id: silvio.id })).body;
  assert.deepEqual([ind.responsavel_id, ind.responsavel, ind.gestor_id, ind.gestor], [silvio.id, 'Silvio Souza', chefe.id, 'Matheus Dantas']);
  // Gestor apagado de propósito continua vazio
  const semGestor = (await req('PUT', `/indicadores/${ind.id}`, { ...ind, gestor_id: '' })).body;
  assert.equal(semGestor.gestor_id, null);

  // Planilha/API com nome: liga à pessoa existente (sem acento/maiúsculas) ou cria uma nova
  const porNome = (await req('POST', '/indicadores', { codigo: 'OPE-002', nome: 'Ocorrências', departamento_id: area.id, polaridade: 'maior_melhor', meta: 90, responsavel: 'SILVIO SOUZA' })).body;
  assert.deepEqual([porNome.responsavel_id, porNome.responsavel, porNome.gestor_id], [silvio.id, 'Silvio Souza', chefe.id]);
  const nova = (await req('POST', '/indicadores', { codigo: 'OPE-003', nome: 'Guincho', departamento_id: area.id, polaridade: 'maior_melhor', meta: 90, responsavel: 'Alexandre' })).body;
  assert.ok(nova.responsavel_id && nova.responsavel_id !== silvio.id);

  // Renomear a pessoa atualiza o nome gravado nos indicadores
  await req('PUT', `/pessoas/${silvio.id}`, { nome: 'Silvio de Souza', gestor_id: chefe.id, departamento_id: area.id });
  assert.equal((await req('GET', `/indicadores/${porNome.id}`)).body.responsavel, 'Silvio de Souza');

  // Unificar: vínculos passam para quem fica; a grafia antiga some
  const dup = (await req('POST', '/pessoas', { nome: 'Silvio' })).body;
  await req('PUT', `/indicadores/${nova.id}`, { ...nova, responsavel_id: dup.id, gestor_id: '' });
  assert.equal((await req('DELETE', `/pessoas/${dup.id}`)).status, 400); // ainda vinculada
  const fica = (await req('POST', `/pessoas/${dup.id}/unificar`, { destino_id: silvio.id })).body;
  assert.equal(fica.id, silvio.id);
  const depois = (await req('GET', `/indicadores/${nova.id}`)).body;
  assert.deepEqual([depois.responsavel_id, depois.responsavel], [silvio.id, 'Silvio de Souza']);
  const lista = (await req('GET', '/pessoas')).body;
  assert.ok(!lista.some((p) => p.id === dup.id));
  assert.equal(lista.find((p) => p.id === silvio.id).uso.kpis_responsavel, 3);
});

test('migração: cada grafia já digitada vira uma pessoa ligada aos seus indicadores', () => {
  const db = new DatabaseSync(':memory:');
  migrarCore(db);
  aplicarMigracoes(db, 'indicadores', PASSOS.slice(0, 4));
  db.exec("INSERT INTO departamentos (nome, tipo) VALUES ('Arrecadação', 'coordenacao')");
  const ins = db.prepare("INSERT INTO ind_indicadores (codigo, nome, departamento_id, responsavel, polaridade, meta) VALUES (?, ?, 1, ?, 'maior_melhor', 1)");
  ins.run('ARR-1', 'A', 'LUIGI'); ins.run('ARR-2', 'B', 'Luigi '); ins.run('ARR-3', 'C', 'luigi'); ins.run('ARR-4', 'D', 'Américo Caccere'); ins.run('ARR-5', 'E', null);
  aplicarMigracoes(db, 'indicadores', PASSOS);
  const pessoas = db.prepare('SELECT id, nome, departamento_id FROM pessoas ORDER BY nome').all();
  assert.deepEqual(pessoas.map((p) => p.nome), ['Américo Caccere', 'Luigi']);
  assert.equal(pessoas[1].departamento_id, 1);
  const inds = db.prepare('SELECT codigo, responsavel, responsavel_id FROM ind_indicadores ORDER BY codigo').all();
  assert.deepEqual(inds.map((i) => i.responsavel), ['Luigi', 'Luigi', 'Luigi', 'Américo Caccere', null]);
  assert.equal(new Set(inds.slice(0, 3).map((i) => i.responsavel_id)).size, 1);
});
