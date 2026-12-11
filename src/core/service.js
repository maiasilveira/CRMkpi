'use strict';
const { EventEmitter } = require('node:events');
const E = require('./erros');
const { usuarioAtual } = require('./contexto');
const { hashSenha, conferirSenha, tokenAleatorio, sha256 } = require('./senhas');

const { PERMISSOES, CODIGOS, EDICAO } = require('./permissoes');
const { criarPessoasService } = require('./pessoas');

const PERFIS = ['admin', 'diretoria', 'gestor', 'colaborador']; // perfis de sistema (os demais são criados em Administração → Perfis)
// Níveis da estrutura: empresa → diretoria → gerência → coordenação ("departamento" = área genérica, compatível com cadastros antigos)
const TIPOS_DEPTO = ['empresa', 'diretoria', 'gerencia', 'coordenacao', 'departamento'];
const SEGREDOS = ['smtp_senha'];
const SESSAO_HORAS = Number(process.env.SESSAO_HORAS) || 12;

function criarCoreService(db) {
  const eventos = new EventEmitter();
  eventos.setMaxListeners(50);

  // ================= Auditoria =================
  function auditar(modulo, entidade, entidadeId, acao, dados, usuario) {
    const u = usuario || usuarioAtual()?.email || 'sistema';
    db.prepare(`INSERT INTO auditoria (modulo, entidade, entidade_id, acao, usuario, dados) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(modulo, entidade, entidadeId ?? null, acao, u, dados ? JSON.stringify(dados) : null);
  }

  // ================= Controle de acesso =================
  // Perfis configuráveis (tabela perfis): alcance ("tudo" ou "area") + lista de permissões (src/core/permissoes.js).
  // Sem usuário no contexto = processo interno (agendador, scripts): tudo liberado.
  let cachePerfis = null;
  function perfisMapa() {
    if (!cachePerfis) {
      cachePerfis = new Map(db.prepare('SELECT * FROM perfis').all()
        .map((p) => [p.codigo, { ...p, permissoes: new Set(JSON.parse(p.permissoes || '[]')) }]));
    }
    return cachePerfis;
  }
  const NENHUM = { codigo: null, nome: '—', escopo: 'area', permissoes: new Set() };
  const perfilDe = (u) => perfisMapa().get(u?.perfil) || NENHUM;
  /** O usuário tem a permissão? (admin tem todas; "metas.remuneracao" também vem da marcação individual do usuário) */
  function tem(permissao, u = usuarioAtual()) {
    if (!u || u.perfil === 'admin') return true;
    if (permissao === 'metas.remuneracao' && u.ver_remuneracao) return true;
    return perfilDe(u).permissoes.has(permissao);
  }
  const temAlguma = (lista, u = usuarioAtual()) => lista.some((p) => tem(p, u));
  const NOMES_PERM = Object.fromEntries(PERMISSOES.map((p) => [p.codigo, p.nome]));
  function exigir(...permissoes) {
    if (temAlguma(permissoes)) return;
    throw new E.ErroValidacao(`Sem permissão: ${permissoes.map((p) => NOMES_PERM[p] || p).join(' ou ')}`, 403);
  }
  const veTudo = (u = usuarioAtual()) => !u || u.perfil === 'admin' || perfilDe(u).escopo === 'tudo';
  function descendentes(id) {
    return db.prepare(`WITH RECURSIVE arv(id) AS (SELECT ? UNION ALL SELECT d.id FROM departamentos d JOIN arv ON d.pai_id = arv.id)
                       SELECT id FROM arv`).all(id).map((r) => r.id);
  }
  /** Departamentos visíveis ao usuário atual (null = todos). */
  function deptosVisiveis(usuario = usuarioAtual()) {
    if (veTudo(usuario)) return null;
    return usuario.departamento_id ? descendentes(usuario.departamento_id) : [];
  }
  const podeVer = (deptoId, u = usuarioAtual()) => { const v = deptosVisiveis(u); return v === null || v.includes(Number(deptoId)); };
  /** Pode alterar dados da área? Exige a permissão (ou, sem ela informada, qualquer permissão de edição) e a área no alcance. */
  function podeEditar(deptoId, permissao, u = usuarioAtual()) {
    if (!u) return true;
    const ok = permissao ? tem(permissao, u) : temAlguma(EDICAO, u);
    return ok && podeVer(deptoId, u);
  }
  function garantirVer(deptoId) { if (!podeVer(deptoId)) throw new E.ErroValidacao('Sem permissão para acessar dados deste departamento', 403); }
  function garantirEditar(deptoId, permissao) {
    if (!podeEditar(deptoId, permissao)) {
      throw new E.ErroValidacao(permissao && !tem(permissao) ? `Sem permissão: ${NOMES_PERM[permissao] || permissao}` : 'Sem permissão para alterar dados deste departamento', 403);
    }
  }
  /** Ação de alcance corporativo: exige a permissão e alcance "todas as áreas". */
  function exigirCorporativo(permissao) {
    exigir(permissao);
    E.exigir(veTudo(), 'Ação restrita a perfis com acesso a todas as áreas', 403);
  }
  /** Compatibilidade: exigirPerfil() sem argumentos = somente administrador. */
  function exigirPerfil(...perfis) {
    const u = usuarioAtual();
    if (!u || u.perfil === 'admin' || perfis.includes(u.perfil)) return;
    throw new E.ErroValidacao(`Ação restrita ao(s) perfil(is): ${['admin', ...perfis].join(', ')}`, 403);
  }

  // ================= Perfis de acesso =================
  function listarPerfis() {
    const usos = Object.fromEntries(db.prepare('SELECT perfil, COUNT(*) n FROM usuarios GROUP BY perfil').all().map((r) => [r.perfil, r.n]));
    return db.prepare(`SELECT * FROM perfis ORDER BY sistema DESC,
        CASE codigo WHEN 'admin' THEN 0 WHEN 'diretoria' THEN 1 WHEN 'gestor' THEN 2 WHEN 'colaborador' THEN 3 ELSE 4 END, nome`).all()
      .map((p) => ({ ...p, sistema: !!p.sistema, editavel: p.codigo !== 'admin', permissoes: JSON.parse(p.permissoes || '[]'), usuarios: usos[p.codigo] || 0 }));
  }
  function salvarPerfil(d, codigo) {
    exigirPerfil(); // somente administrador: quem edita perfis define o próprio acesso
    const nome = E.texto(d.nome, 'nome', { obrigatorio: true });
    const descricao = E.texto(d.descricao, 'descricao');
    const escopo = E.umDe(d.escopo, 'escopo', ['tudo', 'area'], 'area');
    const lista = Array.isArray(d.permissoes) ? d.permissoes : [];
    const invalidas = lista.filter((p) => !CODIGOS.includes(p));
    E.exigir(!invalidas.length, `Permissão desconhecida: ${invalidas.join(', ')}`);
    const permissoes = CODIGOS.filter((p) => lista.includes(p)); // ordem do catálogo, sem repetição
    const dupNome = db.prepare('SELECT codigo FROM perfis WHERE nome=? AND codigo IS NOT ?').get(nome, codigo ?? null);
    E.exigir(!dupNome, 'Já existe um perfil com esse nome');
    if (codigo) {
      const atual = db.prepare('SELECT * FROM perfis WHERE codigo=?').get(codigo);
      if (!atual) throw new E.NaoEncontrado('Perfil');
      E.exigir(codigo !== 'admin', 'O perfil Administrador não pode ser alterado', 403);
      db.prepare('UPDATE perfis SET nome=?, descricao=?, escopo=?, permissoes=? WHERE codigo=?').run(nome, descricao, escopo, JSON.stringify(permissoes), codigo);
      auditar('core', 'perfil', null, 'atualizar', { codigo, nome, escopo, permissoes, antes: { escopo: atual.escopo, permissoes: JSON.parse(atual.permissoes) } });
    } else {
      const base = nome.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'perfil';
      codigo = base; let i = 2;
      while (db.prepare('SELECT 1 FROM perfis WHERE codigo=?').get(codigo)) codigo = `${base}_${i++}`;
      db.prepare('INSERT INTO perfis (codigo, nome, descricao, escopo, permissoes, sistema) VALUES (?,?,?,?,?,0)').run(codigo, nome, descricao, escopo, JSON.stringify(permissoes));
      auditar('core', 'perfil', null, 'criar', { codigo, nome, escopo, permissoes });
    }
    cachePerfis = null;
    return listarPerfis().find((p) => p.codigo === codigo);
  }
  function excluirPerfil(codigo) {
    exigirPerfil();
    const p = db.prepare('SELECT * FROM perfis WHERE codigo=?').get(codigo);
    if (!p) throw new E.NaoEncontrado('Perfil');
    E.exigir(!p.sistema, 'Perfis padrão do sistema não podem ser excluídos (podem ser ajustados)');
    const n = db.prepare('SELECT COUNT(*) n FROM usuarios WHERE perfil=?').get(codigo).n;
    E.exigir(!n, `Há ${n} usuário(s) com este perfil. Troque o perfil deles antes de excluir.`);
    db.prepare('DELETE FROM perfis WHERE codigo=?').run(codigo);
    cachePerfis = null;
    auditar('core', 'perfil', null, 'excluir', { codigo, nome: p.nome });
  }
  /** Resumo de acesso do usuário para a interface (/eu). */
  function acessoDe(u) {
    const p = perfilDe(u);
    return { perfil_nome: u.perfil === 'admin' ? 'Administrador' : p.nome, escopo: veTudo(u) ? 'tudo' : 'area',
      permissoes: CODIGOS.filter((c) => tem(c, u)), departamentos_visiveis: deptosVisiveis(u) };
  }
  /** Filtro SQL de escopo: retorna { sql, args } para "coluna IN (...)" ou vazio se vê tudo. */
  function filtroEscopo(coluna) {
    const v = deptosVisiveis();
    if (v === null) return { sql: '', args: [] };
    if (!v.length) return { sql: ' AND 0', args: [] };
    return { sql: ` AND ${coluna} IN (${v.map(() => '?').join(',')})`, args: v };
  }

  // Registro de entidades: permite que comentários/anexos descubram o departamento de qualquer entidade
  const entidades = new Map();
  const registrarEntidade = (modulo, entidade, resolver) => entidades.set(`${modulo}.${entidade}`, resolver);
  function departamentoDaEntidade(modulo, entidade, id) {
    const r = entidades.get(`${modulo}.${entidade}`);
    E.exigir(r, `Entidade desconhecida: ${modulo}.${entidade}`);
    const depto = r(Number(id));
    if (depto === undefined || depto === null) throw new E.NaoEncontrado('Registro');
    return depto;
  }

  // ================= Departamentos =================
  function listarDepartamentos({ incluirInativos = false } = {}) {
    const f = filtroEscopo('d.id');
    return db.prepare(`SELECT d.*, p.nome AS pai, g.nome AS gestor_nome, g.email AS gestor_email, g.perfil AS gestor_perfil,
          g.departamento_id AS gestor_departamento_id, g.ativo AS gestor_ativo
        FROM departamentos d LEFT JOIN departamentos p ON p.id = d.pai_id LEFT JOIN usuarios g ON g.id = d.gestor_usuario_id
        WHERE 1=1 ${incluirInativos ? '' : 'AND d.ativo = 1'} ${f.sql} ORDER BY d.nome`).all(...f.args)
      .map(({ gestor_perfil: perfil, gestor_departamento_id: depUsuario, gestor_ativo: ativoUsuario, ...d }) => ({
        ...d,
        // O gestor vinculado só consegue ver/editar a área se estiver nela ou acima dela (ou for admin/diretoria)
        gestor_sem_acesso: d.gestor_usuario_id ? (!ativoUsuario || !podeVer(d.id, { perfil, departamento_id: depUsuario })) : false,
      }));
  }
  function obterDepartamento(id) {
    const d = db.prepare('SELECT * FROM departamentos WHERE id = ?').get(id);
    if (!d) throw new E.NaoEncontrado('Departamento');
    return d;
  }
  function salvarDepartamento(dados, id) {
    exigir('admin.estrutura');
    const nome = E.texto(dados.nome, 'nome', { obrigatorio: true });
    const sigla = E.texto(dados.sigla, 'sigla');
    const gestor = E.texto(dados.gestor, 'gestor');
    const tipo = E.umDe(dados.tipo, 'tipo', TIPOS_DEPTO, 'departamento');
    const paiId = E.numero(dados.pai_id, 'pai_id');
    const ativo = dados.ativo === undefined ? 1 : (dados.ativo ? 1 : 0);
    // Gestor vinculado a usuário: ausente = mantém o atual; vazio = remove o vínculo
    let gestorUsuarioId = dados.gestor_usuario_id === undefined ? (id ? obterDepartamento(id).gestor_usuario_id : null) : E.numero(dados.gestor_usuario_id, 'gestor_usuario_id');
    if (gestorUsuarioId) {
      const u = db.prepare('SELECT id, nome FROM usuarios WHERE id=?').get(gestorUsuarioId);
      E.exigir(u, 'Usuário gestor não encontrado');
      gestorUsuarioId = u.id;
    }
    const gestorFinal = gestorUsuarioId ? db.prepare('SELECT nome FROM usuarios WHERE id=?').get(gestorUsuarioId).nome : gestor;
    const dup = db.prepare('SELECT id FROM departamentos WHERE nome = ? AND id IS NOT ?').get(nome, id ?? null);
    E.exigir(!dup, 'Já existe um departamento com esse nome');
    if (paiId) {
      obterDepartamento(paiId);
      if (id) E.exigir(!descendentes(id).includes(paiId), 'Hierarquia inválida: um departamento não pode ficar abaixo de si mesmo');
    }
    if (id) {
      obterDepartamento(id);
      db.prepare('UPDATE departamentos SET nome=?, sigla=?, gestor=?, ativo=?, tipo=?, pai_id=?, gestor_usuario_id=? WHERE id=?').run(nome, sigla, gestorFinal, ativo, tipo, paiId, gestorUsuarioId, id);
      auditar('core', 'departamento', id, 'atualizar', dados);
      return obterDepartamento(id);
    }
    const r = db.prepare('INSERT INTO departamentos (nome, sigla, gestor, ativo, tipo, pai_id, gestor_usuario_id) VALUES (?,?,?,?,?,?,?)').run(nome, sigla, gestorFinal, ativo, tipo, paiId, gestorUsuarioId);
    auditar('core', 'departamento', Number(r.lastInsertRowid), 'criar', dados);
    return obterDepartamento(Number(r.lastInsertRowid));
  }

  // ================= Usuários =================
  const publico = (u) => u && ({ id: u.id, nome: u.nome, email: u.email, login: u.login, perfil: u.perfil, departamento_id: u.departamento_id,
    ativo: u.ativo, notificar_email: u.notificar_email, ver_remuneracao: !!u.ver_remuneracao, sso: !!u.sso_sub, ultimo_acesso: u.ultimo_acesso, criado_em: u.criado_em });
  /** Salários e bônus individuais: permissão "metas.remuneracao" do perfil ou marcação individual do usuário. Sem usuário = processo interno. */
  const podeVerRemuneracao = (u = usuarioAtual()) => tem('metas.remuneracao', u);
  function exigirRemuneracao() {
    E.exigir(podeVerRemuneracao(), 'Ação restrita a quem tem acesso à remuneração (salários e bônus individuais)', 403);
  }
  const totalUsuarios = () => db.prepare('SELECT COUNT(*) n FROM usuarios').get().n;
  function obterUsuario(id) {
    const u = db.prepare('SELECT * FROM usuarios WHERE id=?').get(id);
    if (!u) throw new E.NaoEncontrado('Usuário');
    return u;
  }
  function listarUsuarios() {
    return db.prepare(`SELECT u.*, d.nome AS departamento FROM usuarios u LEFT JOIN departamentos d ON d.id=u.departamento_id ORDER BY u.nome`).all()
      .map((u) => ({ ...publico(u), departamento: u.departamento }));
  }
  /** Lista resumida (id, nome, login) para @menções — qualquer usuário autenticado. */
  const diretorio = () => db.prepare('SELECT id, nome, login FROM usuarios WHERE ativo=1 ORDER BY nome').all();

  function loginLivre(base) {
    const limpo = base.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9._-]/g, '') || 'usuario';
    let l = limpo; let i = 2;
    while (db.prepare('SELECT 1 FROM usuarios WHERE login=?').get(l)) l = `${limpo}${i++}`;
    return l;
  }
  function validarSenha(s) {
    E.exigir(typeof s === 'string' && s.length >= 8, 'A senha deve ter pelo menos 8 caracteres');
    return s;
  }
  function salvarUsuario(d, id, { bootstrap = false } = {}) {
    if (!bootstrap) exigir('admin.usuarios');
    const u = {
      nome: E.texto(d.nome, 'nome', { obrigatorio: true }),
      email: E.texto(d.email, 'email', { obrigatorio: true }),
      perfil: E.umDe(d.perfil, 'perfil', [...perfisMapa().keys()], 'colaborador'),
      departamento_id: E.numero(d.departamento_id, 'departamento_id'),
      ativo: d.ativo === undefined ? 1 : (d.ativo ? 1 : 0),
      notificar_email: d.notificar_email === undefined ? 1 : (d.notificar_email ? 1 : 0),
      // ausente = mantém o valor atual (ou 0 em usuário novo)
      ver_remuneracao: d.ver_remuneracao === undefined ? (id ? obterUsuario(id).ver_remuneracao : 0) : (d.ver_remuneracao ? 1 : 0),
    };
    E.exigir(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(u.email), 'E-mail inválido');
    if (u.departamento_id) obterDepartamento(u.departamento_id);
    // Usuários criados automaticamente via SSO ficam sem departamento (sem acesso a dados) até o admin definir
    E.exigir(bootstrap || u.perfil === 'admin' || perfisMapa().get(u.perfil).escopo === 'tudo' || u.departamento_id,
      'Perfis com alcance na própria área (ex.: gestores e colaboradores) precisam de um departamento');
    if (!bootstrap) {
      // Só um administrador concede ou retira o perfil Administrador e o acesso individual à remuneração
      const eAdmin = !usuarioAtual() || usuarioAtual().perfil === 'admin';
      const antes = id ? obterUsuario(id) : null;
      E.exigir(eAdmin || (u.perfil !== 'admin' && antes?.perfil !== 'admin'), 'Somente um administrador pode conceder ou alterar o perfil Administrador', 403);
      E.exigir(eAdmin || u.ver_remuneracao === (antes?.ver_remuneracao || 0), 'Somente um administrador pode conceder o acesso individual à remuneração', 403);
    }
    const dup = db.prepare('SELECT id FROM usuarios WHERE email=? AND id IS NOT ?').get(u.email, id ?? null);
    E.exigir(!dup, 'Já existe um usuário com esse e-mail');
    if (id) {
      const atual = obterUsuario(id);
      if (atual.perfil === 'admin' && (u.perfil !== 'admin' || !u.ativo)) {
        const admins = db.prepare(`SELECT COUNT(*) n FROM usuarios WHERE perfil='admin' AND ativo=1 AND id<>?`).get(id).n;
        E.exigir(admins > 0, 'É necessário manter pelo menos um administrador ativo');
      }
      db.prepare('UPDATE usuarios SET nome=?, email=?, perfil=?, departamento_id=?, ativo=?, notificar_email=?, ver_remuneracao=? WHERE id=?')
        .run(u.nome, u.email, u.perfil, u.departamento_id, u.ativo, u.notificar_email, u.ver_remuneracao, id);
      if (d.senha) db.prepare('UPDATE usuarios SET senha_hash=? WHERE id=?').run(hashSenha(validarSenha(d.senha)), id);
      if (!u.ativo) db.prepare('DELETE FROM sessoes WHERE usuario_id=?').run(id);
      auditar('core', 'usuario', id, 'atualizar', { ...u, senha: d.senha ? '***' : undefined });
      return publico(obterUsuario(id));
    }
    const senha = d.senha ? hashSenha(validarSenha(d.senha)) : null;
    const login = d.login ? loginLivre(d.login) : loginLivre(u.email.split('@')[0]);
    // Usuário criado automaticamente (SSO) nunca nasce com acesso à remuneração
    if (bootstrap && d.sso_sub) u.ver_remuneracao = 0;
    const r = db.prepare(`INSERT INTO usuarios (nome, email, login, senha_hash, perfil, departamento_id, ativo, notificar_email, ver_remuneracao, sso_sub)
                          VALUES (?,?,?,?,?,?,?,?,?,?)`).run(u.nome, u.email, login, senha, u.perfil, u.departamento_id, u.ativo, u.notificar_email, u.ver_remuneracao, d.sso_sub || null);
    auditar('core', 'usuario', Number(r.lastInsertRowid), 'criar', { ...u, login });
    return publico(obterUsuario(Number(r.lastInsertRowid)));
  }
  function alterarPropriaSenha(atual, nova) {
    const u = usuarioAtual();
    E.exigir(u, 'Não autenticado');
    const reg = obterUsuario(u.id);
    E.exigir(!reg.senha_hash || conferirSenha(atual || '', reg.senha_hash), 'Senha atual incorreta');
    db.prepare('UPDATE usuarios SET senha_hash=? WHERE id=?').run(hashSenha(validarSenha(nova)), u.id);
    auditar('core', 'usuario', u.id, 'alterar_senha');
  }
  function preferencias(d) {
    const u = usuarioAtual();
    db.prepare('UPDATE usuarios SET notificar_email=? WHERE id=?').run(d.notificar_email ? 1 : 0, u.id);
    return publico(obterUsuario(u.id));
  }

  // ================= Autenticação =================
  const falhas = new Map(); // limita tentativas de login por e-mail
  function autenticar(email, senha) {
    const chave = String(email || '').toLowerCase();
    const f = falhas.get(chave);
    if (f && f.n >= 5 && Date.now() - f.t < 15 * 60e3) throw new E.ErroValidacao('Muitas tentativas. Aguarde 15 minutos.', 429);
    const u = db.prepare('SELECT * FROM usuarios WHERE email=? AND ativo=1').get(chave);
    const ok = u && u.senha_hash && conferirSenha(senha || '', u.senha_hash);
    if (!ok) {
      falhas.set(chave, { n: (f && Date.now() - f.t < 15 * 60e3 ? f.n : 0) + 1, t: Date.now() });
      auditar('core', 'sessao', u?.id, 'login_falhou', { email: chave }, chave);
      throw new E.ErroValidacao('E-mail ou senha inválidos', 401);
    }
    falhas.delete(chave);
    return u;
  }
  function criarSessao(usuarioId) {
    const token = tokenAleatorio();
    const expira = new Date(Date.now() + SESSAO_HORAS * 3600e3).toISOString();
    db.prepare('INSERT INTO sessoes (token_hash, usuario_id, expira_em) VALUES (?,?,?)').run(sha256(token), usuarioId, expira);
    db.prepare(`UPDATE usuarios SET ultimo_acesso=datetime('now') WHERE id=?`).run(usuarioId);
    db.prepare(`DELETE FROM sessoes WHERE expira_em < ?`).run(new Date().toISOString());
    const u = obterUsuario(usuarioId);
    auditar('core', 'sessao', usuarioId, 'login', null, u.email);
    return { token, expira };
  }
  function usuarioPorSessao(token) {
    if (!token) return null;
    return db.prepare(`SELECT u.* FROM sessoes s JOIN usuarios u ON u.id=s.usuario_id
        WHERE s.token_hash=? AND s.expira_em > ? AND u.ativo=1`).get(sha256(token), new Date().toISOString()) || null;
  }
  const encerrarSessao = (token) => db.prepare('DELETE FROM sessoes WHERE token_hash=?').run(sha256(token));

  // Tokens de API (integrações): agem com as permissões do usuário dono
  function criarTokenApi(nome, usuarioId) {
    exigir('admin.config');
    const n = E.texto(nome, 'nome', { obrigatorio: true });
    const dono = obterUsuario(E.numero(usuarioId, 'usuario_id') || usuarioAtual()?.id);
    const token = `kpi_${tokenAleatorio(24)}`;
    const r = db.prepare('INSERT INTO api_tokens (nome, token_hash, prefixo, usuario_id) VALUES (?,?,?,?)').run(n, sha256(token), token.slice(0, 10), dono.id);
    auditar('core', 'api_token', Number(r.lastInsertRowid), 'criar', { nome: n, usuario: dono.email });
    return { id: Number(r.lastInsertRowid), nome: n, token, aviso: 'Guarde este token: ele não será exibido novamente.' };
  }
  const listarTokensApi = () => { exigir('admin.config'); return db.prepare(`SELECT t.id, t.nome, t.prefixo, t.ultimo_uso, t.revogado, t.criado_em, u.email AS usuario
    FROM api_tokens t JOIN usuarios u ON u.id=t.usuario_id ORDER BY t.id DESC`).all(); };
  function revogarTokenApi(id) { exigir('admin.config'); db.prepare('UPDATE api_tokens SET revogado=1 WHERE id=?').run(id); auditar('core', 'api_token', id, 'revogar'); }
  function usuarioPorTokenApi(token) {
    const t = db.prepare(`SELECT t.id tid, u.* FROM api_tokens t JOIN usuarios u ON u.id=t.usuario_id WHERE t.token_hash=? AND t.revogado=0 AND u.ativo=1`).get(sha256(token));
    if (!t) return null;
    db.prepare(`UPDATE api_tokens SET ultimo_uso=datetime('now') WHERE id=?`).run(t.tid);
    return t;
  }

  // ================= Configurações =================
  function obterConfig(chave, padrao = null) {
    const r = db.prepare('SELECT valor FROM configuracoes WHERE chave=?').get(chave);
    return r ? r.valor : (process.env[chave.toUpperCase()] ?? padrao);
  }
  function listarConfig() {
    exigir('admin.config');
    const o = Object.fromEntries(db.prepare('SELECT chave, valor FROM configuracoes').all().map((r) => [r.chave, r.valor]));
    for (const s of SEGREDOS) if (o[s]) o[s] = '********';
    return o;
  }
  function salvarConfig(dados) {
    exigir('admin.config');
    const st = db.prepare('INSERT INTO configuracoes (chave, valor) VALUES (?,?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor');
    for (const [k, v] of Object.entries(dados || {})) {
      E.exigir(/^[a-z0-9_]+$/.test(k), `Chave inválida: ${k}`);
      if (SEGREDOS.includes(k) && v === '********') continue;
      st.run(k, v === null || v === undefined ? null : String(v));
    }
    auditar('core', 'configuracao', null, 'atualizar', Object.keys(dados || {}));
    return listarConfig();
  }

  function listarAuditoria({ modulo, entidade, entidadeId, limite = 100 } = {}) {
    exigir('admin.auditoria');
    const cond = []; const args = [];
    if (modulo) { cond.push('modulo = ?'); args.push(modulo); }
    if (entidade) { cond.push('entidade = ?'); args.push(entidade); }
    if (entidadeId) { cond.push('entidade_id = ?'); args.push(Number(entidadeId)); }
    args.push(Math.min(Number(limite) || 100, 500));
    return db.prepare(`SELECT * FROM auditoria ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`).all(...args)
      .map((a) => ({ ...a, dados: a.dados ? JSON.parse(a.dados) : null }));
  }

  const pessoas = criarPessoasService(db, { auditar, exigir });

  return {
    db, eventos, auditar, ...pessoas,
    descendentes, deptosVisiveis, podeVer, podeEditar, garantirVer, garantirEditar, exigirPerfil, filtroEscopo,
    tem, temAlguma, exigir, exigirCorporativo, veTudo, perfilDe, listarPerfis, salvarPerfil, excluirPerfil, acessoDe,
    podeVerRemuneracao, exigirRemuneracao,
    registrarEntidade, departamentoDaEntidade,
    listarDepartamentos, obterDepartamento, salvarDepartamento,
    publico, totalUsuarios, obterUsuario, listarUsuarios, diretorio, salvarUsuario, alterarPropriaSenha, preferencias,
    autenticar, criarSessao, usuarioPorSessao, encerrarSessao,
    criarTokenApi, listarTokensApi, revogarTokenApi, usuarioPorTokenApi,
    obterConfig, listarConfig, salvarConfig, listarAuditoria,
  };
}
module.exports = { criarCoreService, PERFIS };
