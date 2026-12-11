'use strict';
const { aplicarMigracoes, addColuna } = require('../../core/migracoes');
// Tabelas exclusivas do módulo Indicadores (prefixo ind_).
const V1 = `
    CREATE TABLE IF NOT EXISTS ind_indicadores (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      codigo TEXT UNIQUE,
      nome TEXT NOT NULL,
      descricao TEXT,
      departamento_id INTEGER NOT NULL REFERENCES departamentos(id),
      responsavel TEXT,
      unidade TEXT,
      formula TEXT,
      fonte_dados TEXT,
      perspectiva TEXT,                       -- BSC: financeira, clientes, processos, aprendizado
      frequencia TEXT NOT NULL DEFAULT 'mensal',
      polaridade TEXT NOT NULL,               -- maior_melhor | menor_melhor | faixa
      meta REAL NOT NULL,
      limite_inferior REAL,
      limite_superior REAL,
      ativo INTEGER NOT NULL DEFAULT 1,
      criado_em TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS ind_medicoes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      indicador_id INTEGER NOT NULL REFERENCES ind_indicadores(id) ON DELETE CASCADE,
      periodo TEXT NOT NULL,                  -- AAAA-MM
      valor REAL NOT NULL,
      meta REAL NOT NULL,                     -- snapshot da meta vigente
      limite_inferior REAL,
      limite_superior REAL,
      status TEXT NOT NULL,                   -- atingido | atencao | desvio
      comentario TEXT,
      registrado_por TEXT,
      criado_em TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (indicador_id, periodo)
    );
    CREATE TABLE IF NOT EXISTS ind_analises (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      medicao_id INTEGER NOT NULL REFERENCES ind_medicoes(id) ON DELETE CASCADE,
      tecnica TEXT NOT NULL,                  -- 5w2h | 5porques | ishikawa
      conteudo TEXT NOT NULL,                 -- JSON com os campos da técnica
      causa_raiz TEXT,
      responsavel TEXT,
      criado_em TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS ind_planos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      indicador_id INTEGER NOT NULL REFERENCES ind_indicadores(id) ON DELETE CASCADE,
      analise_id INTEGER REFERENCES ind_analises(id) ON DELETE SET NULL,
      titulo TEXT NOT NULL,
      objetivo TEXT,
      responsavel TEXT,
      status TEXT NOT NULL DEFAULT 'aberto',  -- aberto | em_andamento | concluido | cancelado
      eficacia TEXT,                          -- pendente | eficaz | nao_eficaz
      verificacao_data TEXT,
      verificacao_obs TEXT,
      criado_em TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS ind_acoes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      plano_id INTEGER NOT NULL REFERENCES ind_planos(id) ON DELETE CASCADE,
      o_que TEXT NOT NULL,      -- What
      por_que TEXT,             -- Why
      onde TEXT,                -- Where
      quando TEXT NOT NULL,     -- When (prazo AAAA-MM-DD)
      quem TEXT NOT NULL,       -- Who
      como TEXT,                -- How
      quanto REAL,              -- How much
      status TEXT NOT NULL DEFAULT 'pendente', -- pendente | em_andamento | concluida | cancelada
      concluida_em TEXT,
      criado_em TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS ix_ind_med ON ind_medicoes(indicador_id, periodo);
    CREATE INDEX IF NOT EXISTS ix_ind_acao_plano ON ind_acoes(plano_id);
  `;

const PASSOS = [
  V1,
  // v2 — indicadores calculados, mapa estratégico, metas por período, versões, integrações, GUT
  (db) => {
    addColuna(db, 'ind_indicadores', 'tipo', "TEXT NOT NULL DEFAULT 'manual'");  // manual | calculado
    addColuna(db, 'ind_indicadores', 'formula_calculo', 'TEXT');                  // ex.: {COM-01} / {COM-02} * 100
    addColuna(db, 'ind_indicadores', 'objetivo_id', 'INTEGER REFERENCES ind_objetivos(id) ON DELETE SET NULL');
    addColuna(db, 'ind_planos', 'gravidade', 'INTEGER');
    addColuna(db, 'ind_planos', 'urgencia', 'INTEGER');
    addColuna(db, 'ind_planos', 'tendencia_gut', 'INTEGER');
    db.exec(`
      CREATE TABLE ind_objetivos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        perspectiva TEXT NOT NULL,            -- financeira | clientes | processos | aprendizado
        nome TEXT NOT NULL,
        descricao TEXT,
        ordem INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE ind_objetivos_relacoes (   -- relações de causa e efeito do mapa estratégico
        origem_id INTEGER NOT NULL REFERENCES ind_objetivos(id) ON DELETE CASCADE,
        destino_id INTEGER NOT NULL REFERENCES ind_objetivos(id) ON DELETE CASCADE,
        PRIMARY KEY (origem_id, destino_id)
      );
      CREATE TABLE ind_metas_periodo (        -- sazonalidade: meta/range específicos de um período
        indicador_id INTEGER NOT NULL REFERENCES ind_indicadores(id) ON DELETE CASCADE,
        periodo TEXT NOT NULL,
        meta REAL NOT NULL,
        limite_inferior REAL,
        limite_superior REAL,
        PRIMARY KEY (indicador_id, periodo)
      );
      CREATE TABLE ind_versoes (              -- histórico de alterações da ficha do indicador
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        indicador_id INTEGER NOT NULL REFERENCES ind_indicadores(id) ON DELETE CASCADE,
        dados_anteriores TEXT NOT NULL,
        dados_novos TEXT NOT NULL,
        justificativa TEXT,
        usuario TEXT,
        criado_em TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE ind_integracoes (          -- coleta automática de valores via HTTP/JSON
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        indicador_id INTEGER NOT NULL UNIQUE REFERENCES ind_indicadores(id) ON DELETE CASCADE,
        url TEXT NOT NULL,
        cabecalhos TEXT,                      -- JSON
        caminho TEXT NOT NULL,                -- caminho no JSON, ex.: data.total
        periodo_ref TEXT NOT NULL DEFAULT 'anterior', -- anterior | atual
        ativo INTEGER NOT NULL DEFAULT 1,
        ultima_execucao TEXT,
        ultimo_status TEXT
      );
    `);
  },
  // v3 — lançamento por Realizado ÷ Base (percentual calculado automaticamente)
  (db) => {
    addColuna(db, 'ind_indicadores', 'forma_lancamento', "TEXT NOT NULL DEFAULT 'direto'"); // direto | razao
    addColuna(db, 'ind_indicadores', 'rotulo_realizado', 'TEXT');                       // ex.: Entregas no prazo
    addColuna(db, 'ind_indicadores', 'rotulo_base', 'TEXT');                            // ex.: Entregas previstas
    addColuna(db, 'ind_medicoes', 'realizado', 'REAL');
    addColuna(db, 'ind_medicoes', 'base', 'REAL');
  },
  // v4 — registro do envio automático das planilhas de lançamento (um registro por período, tipo e responsável)
  `CREATE TABLE ind_envios (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    periodo TEXT NOT NULL,                  -- AAAA-MM das medições
    tipo TEXT NOT NULL,                     -- planilha | lembrete
    responsavel TEXT NOT NULL,
    usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    email TEXT,
    indicadores INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,                   -- enviado | sem_email | nao_configurado | erro: ...
    detalhe TEXT,
    enviado_em TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (periodo, tipo, responsavel)
  );`,
  // v5 — responsável e gestor imediato vinculados ao cadastro de pessoas. Cada grafia já digitada vira uma pessoa
  // (grafias iguais sem acento/maiúsculas viram uma só); as demais duplicidades são unificadas na tela de Pessoas.
  (d) => {
    addColuna(d, 'ind_indicadores', 'responsavel_id', 'INTEGER REFERENCES pessoas(id)');
    addColuna(d, 'ind_indicadores', 'gestor_id', 'INTEGER REFERENCES pessoas(id)');
    const { chaveNome, nomeApresentavel } = require('../../core/pessoas');
    const grupos = new Map();
    for (const i of d.prepare("SELECT id, responsavel, departamento_id FROM ind_indicadores WHERE TRIM(COALESCE(responsavel,'')) <> ''").all()) {
      const k = chaveNome(i.responsavel);
      if (!grupos.has(k)) grupos.set(k, []);
      grupos.get(k).push(i);
    }
    const existentes = new Map(d.prepare('SELECT id, nome FROM pessoas').all().map((p) => [chaveNome(p.nome), p.id]));
    const maisComum = (valores) => { const c = new Map(); for (const v of valores) c.set(v, (c.get(v) || 0) + 1); return [...c.entries()].sort((a, b) => b[1] - a[1])[0][0]; };
    const ins = d.prepare('INSERT INTO pessoas (nome, departamento_id) VALUES (?,?)');
    const upd = d.prepare('UPDATE ind_indicadores SET responsavel_id=?, responsavel=? WHERE id=?');
    for (const [k, inds] of grupos) {
      const nome = nomeApresentavel(maisComum(inds.map((i) => i.responsavel.replace(/\s+/g, ' ').trim())));
      const id = existentes.get(k) ?? Number(ins.run(nome, maisComum(inds.map((i) => i.departamento_id))).lastInsertRowid);
      existentes.set(k, id);
      const final = d.prepare('SELECT nome FROM pessoas WHERE id=?').get(id).nome;
      for (const i of inds) upd.run(id, final, i.id);
    }
  },
];

module.exports = function migrarIndicadores(db) {
  aplicarMigracoes(db, 'indicadores', PASSOS);
};
module.exports.PASSOS = PASSOS;
void addColuna;
