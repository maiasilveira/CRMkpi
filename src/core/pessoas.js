'use strict';
// Cadastro de pessoas: nomes padronizados para responsável e gestor imediato (sem login, senha ou dados de RH).
// Os módulos registram onde guardam pessoas (registrarReferenciaPessoa) para que renomear, unificar e excluir
// mantenham os vínculos e os nomes gravados em texto sempre iguais ao cadastro.
const E = require('./erros');
const { transacao } = require('../db');

/** Chave de comparação de nomes: sem acento, sem diferença de maiúsculas e espaços repetidos. */
const chaveNome = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const MINUSCULAS = new Set(['da', 'das', 'de', 'do', 'dos', 'e']);
/** "MICHELL MIRANDA BORGES COSTA" → "Michell Miranda Borges Costa" (só para nomes todos em maiúsculas). */
function nomeApresentavel(s) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  if (!t || t !== t.toUpperCase() || t === t.toLowerCase()) return t;
  return t.toLowerCase().split(' ').map((p, i) => (i && MINUSCULAS.has(p) ? p : p.charAt(0).toUpperCase() + p.slice(1))).join(' ');
}

function criarPessoasService(db, { auditar, exigir }) {
  const referencias = []; // { tabela, id, nome?, rotulo }
  const audit = (id, acao, dados) => auditar('core', 'pessoa', id, acao, dados);

  function registrarReferenciaPessoa(ref) { referencias.push(ref); }
  const usoDe = (id) => referencias.reduce((s, r) => s + db.prepare(`SELECT COUNT(*) n FROM ${r.tabela} WHERE ${r.id}=?`).get(id).n, 0)
    + db.prepare('SELECT COUNT(*) n FROM pessoas WHERE gestor_id=?').get(id).n;

  function listarPessoas({ incluirInativas = false } = {}) {
    const usos = new Map();
    for (const r of referencias) {
      for (const x of db.prepare(`SELECT ${r.id} id, COUNT(*) n FROM ${r.tabela} WHERE ${r.id} IS NOT NULL GROUP BY ${r.id}`).all()) {
        const u = usos.get(x.id) || {}; u[r.rotulo] = (u[r.rotulo] || 0) + x.n; usos.set(x.id, u);
      }
    }
    return db.prepare(`SELECT p.*, d.nome AS departamento, g.nome AS gestor, u.nome AS usuario
        FROM pessoas p LEFT JOIN departamentos d ON d.id=p.departamento_id LEFT JOIN pessoas g ON g.id=p.gestor_id
        LEFT JOIN usuarios u ON u.id=p.usuario_id
        ${incluirInativas ? '' : 'WHERE p.ativo=1'} ORDER BY p.nome COLLATE NOCASE`).all()
      .map((p) => ({ ...p, uso: usos.get(p.id) || {} }));
  }
  function obterPessoa(id) {
    const p = db.prepare('SELECT * FROM pessoas WHERE id=?').get(id);
    if (!p) throw new E.NaoEncontrado('Pessoa');
    return p;
  }
  const porNome = (nome) => {
    const k = chaveNome(nome);
    return k ? db.prepare('SELECT * FROM pessoas').all().find((p) => chaveNome(p.nome) === k) || null : null;
  };
  /** Pessoa com esse nome (comparando sem acento/maiúsculas); cria quando ainda não existe. Usado por importações. */
  function resolverPessoa(nome, { criar = true, departamento_id = null } = {}) {
    const t = String(nome || '').replace(/\s+/g, ' ').trim();
    if (!t) return null;
    const p = porNome(t);
    if (p || !criar) return p;
    const r = db.prepare('INSERT INTO pessoas (nome, departamento_id) VALUES (?,?)').run(nomeApresentavel(t), departamento_id);
    audit(Number(r.lastInsertRowid), 'criar', { nome: nomeApresentavel(t), origem: 'nome digitado' });
    return obterPessoa(Number(r.lastInsertRowid));
  }
  /** Copia o nome do cadastro para as colunas de texto que os módulos ainda mantêm (filtros, planilhas). */
  function sincronizarNome(id) {
    const { nome } = obterPessoa(id);
    for (const r of referencias) if (r.nome) db.prepare(`UPDATE ${r.tabela} SET ${r.nome}=? WHERE ${r.id}=?`).run(nome, id);
  }

  function salvarPessoa(dados, id) {
    exigir('admin.estrutura', 'kpi.editar');
    const p = {
      nome: nomeApresentavel(E.texto(dados.nome, 'nome', { obrigatorio: true })),
      email: E.texto(dados.email, 'email'),
      departamento_id: E.numero(dados.departamento_id, 'departamento_id'),
      gestor_id: E.numero(dados.gestor_id, 'gestor_id'),
      usuario_id: E.numero(dados.usuario_id, 'usuario_id'),
      ativo: dados.ativo === undefined ? 1 : (dados.ativo && dados.ativo !== '0' ? 1 : 0),
    };
    const dup = porNome(p.nome);
    E.exigir(!dup || dup.id === id, `Já existe uma pessoa cadastrada como "${dup?.nome}"`);
    if (p.departamento_id) E.exigir(db.prepare('SELECT 1 FROM departamentos WHERE id=?').get(p.departamento_id), 'Área não encontrada');
    if (p.usuario_id) E.exigir(db.prepare('SELECT 1 FROM usuarios WHERE id=?').get(p.usuario_id), 'Usuário não encontrado');
    if (p.gestor_id) {
      obterPessoa(p.gestor_id);
      // O gestor não pode ser a própria pessoa nem alguém abaixo dela
      for (let g = p.gestor_id, n = 0; g && n < 50; g = db.prepare('SELECT gestor_id FROM pessoas WHERE id=?').get(g)?.gestor_id, n++) {
        E.exigir(g !== id, 'Gestor inválido: a pessoa não pode ser gestora de si mesma (direta ou indiretamente)');
      }
    }
    const campos = Object.keys(p);
    if (id) {
      obterPessoa(id);
      db.prepare(`UPDATE pessoas SET ${campos.map((c) => c + '=?').join(',')} WHERE id=?`).run(...campos.map((c) => p[c]), id);
      sincronizarNome(id);
      audit(id, 'atualizar', p);
      return obterPessoa(id);
    }
    const r = db.prepare(`INSERT INTO pessoas (${campos.join(',')}) VALUES (${campos.map(() => '?').join(',')})`).run(...campos.map((c) => p[c]));
    audit(Number(r.lastInsertRowid), 'criar', p);
    return obterPessoa(Number(r.lastInsertRowid));
  }

  function excluirPessoa(id) {
    exigir('admin.estrutura');
    obterPessoa(id);
    E.exigir(!usoDe(id), 'Esta pessoa ainda está vinculada a indicadores ou é gestora de alguém: use "Unificar" ou desative o cadastro');
    db.prepare('DELETE FROM pessoas WHERE id=?').run(id);
    audit(id, 'excluir');
  }

  /** Junta duas grafias da mesma pessoa: os vínculos de "origem" passam para "destino" e a origem é excluída. */
  function unificarPessoas(origemId, destinoId) {
    exigir('admin.estrutura');
    return transacao(db, () => unificar(origemId, destinoId));
  }
  function unificar(origemId, destinoId) {
    E.exigir(origemId !== destinoId, 'Escolha outra pessoa para unificar');
    const origem = obterPessoa(origemId); const destino = obterPessoa(destinoId);
    for (const r of referencias) db.prepare(`UPDATE ${r.tabela} SET ${r.id}=? WHERE ${r.id}=?`).run(destinoId, origemId);
    db.prepare('UPDATE pessoas SET gestor_id=? WHERE gestor_id=? AND id<>?').run(destinoId, origemId, destinoId);
    if (destino.gestor_id === origemId) db.prepare('UPDATE pessoas SET gestor_id=NULL WHERE id=?').run(destinoId);
    // Dados que só a origem tinha completam o destino
    db.prepare(`UPDATE pessoas SET email=COALESCE(email,?), departamento_id=COALESCE(departamento_id,?), usuario_id=COALESCE(usuario_id,?),
        gestor_id=COALESCE(gestor_id, CASE WHEN ?=id THEN NULL ELSE ? END) WHERE id=?`)
      .run(origem.email, origem.departamento_id, origem.usuario_id, origem.gestor_id, origem.gestor_id, destinoId);
    db.prepare('DELETE FROM pessoas WHERE id=?').run(origemId);
    sincronizarNome(destinoId);
    audit(destinoId, 'unificar', { origem: origem.nome, destino: destino.nome });
    return obterPessoa(destinoId);
  }

  return { registrarReferenciaPessoa, listarPessoas, obterPessoa, resolverPessoa, salvarPessoa, excluirPessoa, unificarPessoas };
}

module.exports = { criarPessoasService, chaveNome, nomeApresentavel };
