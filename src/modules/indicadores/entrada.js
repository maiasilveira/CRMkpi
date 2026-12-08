'use strict';
// Entrada automatizada de dados: importação de planilhas e integrações HTTP/JSON.
const E = require('../../core/erros');
const { lerPlanilha, periodoDe, numeroDe } = require('../../core/planilha');
const { transacao } = require('../../db');
const { periodoAnterior } = require('./alertas');
const formas = require('./formas');

function criarEntradaService(db, core, ind) {
  // ---------- Importação ----------
  /**
   * Colunas: codigo, periodo, valor, comentario (opcional).
   * Com simular=true valida tudo e não grava. Linhas inválidas não impedem as válidas.
   */
  async function importarMedicoes(nomeArquivo, conteudo, { simular = false } = {}) {
    const linhas = await lerPlanilha(nomeArquivo, conteudo);
    const cab = linhas[0].dados;
    E.exigir('codigo' in cab && 'periodo' in cab && ('valor' in cab || ('realizado' in cab && 'base' in cab)),
      'Cabeçalho deve conter as colunas: codigo, periodo e valor (ou realizado e base), e opcionalmente comentario');
    const vazio = (v) => v === null || v === undefined || String(v).trim() === '';
    const resultado = [];
    const executar = () => {
      for (const { linha, dados } of linhas) {
        // Linha do modelo deixada sem valor: ignorada (não é erro).
        if (vazio(dados.valor) && vazio(dados.realizado) && vazio(dados.base)) {
          resultado.push({ linha, ok: true, ignorada: true, codigo: String(dados.codigo ?? '').trim(), periodo: dados.periodo ? periodoDe(dados.periodo) : '' });
          continue;
        }
        try {
          const i = ind.porCodigo(String(dados.codigo ?? '').trim());
          E.exigir(i, `Indicador "${dados.codigo}" não encontrado`);
          // Realizado e Base (o % é calculado) ou o valor direto
          let valor = null; let realizado = null; let base = null;
          if (!vazio(dados.realizado) || !vazio(dados.base)) {
            realizado = numeroDe(dados.realizado); base = numeroDe(dados.base);
            E.exigir(realizado !== null && !Number.isNaN(realizado) && base !== null && !Number.isNaN(base),
              `Informe realizado e base numéricos (realizado "${dados.realizado ?? ''}", base "${dados.base ?? ''}")`);
            E.exigir(realizado >= 0, 'O Realizado não pode ser negativo');
            E.exigir(base > 0, 'A Base deve ser maior que zero');
            valor = formas.calcular(i.forma_lancamento, realizado, base);
          } else {
            valor = numeroDe(dados.valor);
            E.exigir(valor !== null && !Number.isNaN(valor), `Valor inválido: "${dados.valor}"`);
          }
          const periodo = periodoDe(dados.periodo);
          if (simular) {
            core.garantirEditar(i.departamento_id, 'kpi.lancar');
            E.periodo(periodo);
            E.exigir(i.tipo !== 'calculado', 'Indicador calculado não aceita lançamento');
            resultado.push({ linha, ok: true, codigo: i.codigo, periodo, valor, realizado, base });
          } else {
            const m = ind.registrarMedicao(i.id, realizado !== null
              ? { periodo, realizado, base, comentario: dados.comentario || 'Importado de planilha' }
              : { periodo, valor, comentario: dados.comentario || 'Importado de planilha' });
            resultado.push({ linha, ok: true, codigo: i.codigo, periodo, valor: m.valor, realizado, base, status: m.status });
          }
        } catch (e) {
          resultado.push({ linha, ok: false, erro: e.message });
        }
      }
    };
    if (simular) executar(); else transacao(db, executar);
    const ignoradas = resultado.filter((r) => r.ignorada).length;
    const ok = resultado.filter((r) => r.ok && !r.ignorada).length;
    const erros = resultado.filter((r) => !r.ok).length;
    if (!simular) core.auditar('indicadores', 'importacao', null, 'importar', { arquivo: nomeArquivo, ok, erros, ignoradas });
    return { simulacao: simular, total: resultado.length - ignoradas, importadas: ok, erros, ignoradas, linhas: resultado };
  }

  /**
   * Modelo de importação já preenchido com os indicadores que o usuário pode lançar
   * (ativos, com código, não calculados, de departamentos que ele edita). As colunas
   * indicador/departamento/unidade/meta são só para orientação e são ignoradas na importação.
   */
  async function modeloImportacao({ formato = 'xlsx', periodo, responsavel, departamento_id, codigos } = {}) {
    const per = periodo ? E.periodo(periodoDe(periodo)) : periodoAnterior();
    // Filtros opcionais: só os indicadores de um responsável e/ou de uma área (e das áreas abaixo dela);
    // "codigos" (uso interno, ex.: envio automático) restringe a uma lista exata
    const area = departamento_id ? Number(departamento_id) : null;
    const areas = area ? core.descendentes(area) : null;
    const lista = codigos ? new Set(codigos) : null;
    // Hierarquia de cada área (a própria área e as acima dela): gerência e diretoria a que pertence
    const deps = new Map(db.prepare('SELECT id, nome, tipo, pai_id FROM departamentos').all().map((d) => [d.id, d]));
    const hierarquia = (id) => {
      const h = { gerencia: '', diretoria: '' };
      for (let d = deps.get(id), n = 0; d && n < 20; d = deps.get(d.pai_id), n++) {
        if (d.tipo === 'gerencia' && !h.gerencia) h.gerencia = d.nome;
        if (d.tipo === 'diretoria' && !h.diretoria) h.diretoria = d.nome;
      }
      return h;
    };
    const cmp = (a, b) => String(a || '').localeCompare(String(b || ''), 'pt-BR', { numeric: true });
    const inds = ind.listar({ responsavel: lista ? undefined : responsavel || undefined })
      .filter((i) => i.codigo && i.tipo !== 'calculado' && core.podeEditar(i.departamento_id, 'kpi.lancar') && (!areas || areas.includes(i.departamento_id))
        && (!lista || lista.has(i.codigo)))
      .map((i) => ({ ...i, ...hierarquia(i.departamento_id) }))
      // Ordem da estrutura: diretoria → gerência → área → código
      .sort((a, b) => cmp(a.diretoria, b.diretoria) || cmp(a.gerencia, b.gerencia) || cmp(a.departamento, b.departamento) || cmp(a.codigo, b.codigo));
    // Indicadores "Realizado ÷ Base": preencher realizado e base (o % é calculado); os demais: preencher valor
    const comoLancar = (i) => (formas.comCalculo(i.forma_lancamento)
      ? `realizado = ${i.rotulo_realizado || 'Realizado'}; base = ${i.rotulo_base || 'Base'}; % = ${formas.textoFormula(i.forma_lancamento, 'realizado', 'base')} (ou o % em valor)` : 'valor');
    // Nome do arquivo indica o filtro (ex.: modelo-medicoes-2026-11-silvio.xlsx)
    const slug = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
    const sufixo = [responsavel && slug(responsavel), area && slug(db.prepare('SELECT COALESCE(sigla, nome) n FROM departamentos WHERE id=?').get(area)?.n || '')]
      .filter(Boolean).map((s) => '-' + s).join('');
    // Colunas de identificação (ignoradas na importação) + colunas a preencher
    const defs = [
      ['codigo', 12], ['indicador', 46], ['responsavel', 22], ['departamento', 30], ['gerencia', 30], ['diretoria', 30],
      ['unidade', 10], ['meta', 10], ['periodo', 10], ['valor', 12], ['realizado', 12], ['base', 12], ['comentario', 36], ['como_lancar', 60],
    ];
    const colunas = defs.map(([k]) => k);
    const col = Object.fromEntries(colunas.map((k, n) => [k, n + 1]));
    const linhas = inds.map((i) => [i.codigo, i.nome, i.responsavel || '', i.departamento, i.gerencia, i.diretoria,
      i.unidade || '', i.meta, per, null, null, null, '', comoLancar(i)]);
    if (formato === 'csv') {
      const esc = (v) => { const s = v === null || v === undefined ? '' : String(v); return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
      const num = (v) => (typeof v === 'number' ? String(v).replace('.', ',') : v);
      return { tipo: 'text/csv; charset=utf-8', nome: `modelo-medicoes-${per}${sufixo}.csv`,
        conteudo: '﻿' + [colunas, ...linhas].map((l) => l.map((v) => esc(num(v))).join(';')).join('\r\n') + '\r\n' };
    }
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Medições', { views: [{ state: 'frozen', ySplit: 1, xSplit: 2 }] });
    ws.columns = defs.map(([k, width]) => ({ header: k, key: k, width, ...(k === 'periodo' ? { style: { numFmt: '@' } } : {}) }));
    for (const l of linhas) ws.addRow(l);
    const cab = ws.getRow(1);
    cab.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cab.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2F5BD3' } };
    // Filtro do Excel no cabeçalho: permite filtrar por responsável, área, gerência e diretoria
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, linhas.length + 1), column: colunas.length } };
    // Colunas de orientação em cinza; colunas a preencher em amarelo claro.
    const orientacao = ['indicador', 'responsavel', 'departamento', 'gerencia', 'diretoria', 'unidade', 'meta', 'como_lancar'].map((k) => col[k]);
    for (let r = 2; r <= linhas.length + 1; r++) {
      for (const c of orientacao) ws.getCell(r, c).font = { color: { argb: 'FF666666' } };
      // Destaca o que preencher: realizado e base (indicadores Realizado ÷ Base) ou valor (demais)
      const razao = String(ws.getCell(r, col.como_lancar).value).startsWith('realizado');
      const preencher = razao ? ['realizado', 'base', 'comentario'] : ['valor', 'comentario'];
      for (const k of preencher) ws.getCell(r, col[k]).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF8DC' } };
      ws.getCell(r, col.periodo).numFmt = '@';
    }
    const ajuda = wb.addWorksheet('Instruções');
    ajuda.getColumn(1).width = 110;
    [
      'Como preencher',
      '1. Preencha a coluna "valor" de cada indicador (pode usar vírgula decimal). Linhas sem valor são ignoradas.',
      '   Indicadores "Realizado ÷ Base" (veja a coluna como_lancar): preencha "realizado" e "base" — o % é calculado pela fórmula indicada na própria coluna (razão, variação ou redução). Se preferir, informe só o % em "valor".',
      '2. Confira a coluna "periodo" (formato AAAA-MM). Para lançar outro mês, altere o período na linha.',
      '3. "comentario" é opcional.',
      '4. As colunas indicador, responsavel, departamento, gerencia, diretoria, unidade e meta são apenas para identificação (use as setas do cabeçalho para filtrar): não altere a coluna "codigo".',
      '5. No sistema: Importar medições → escolha este arquivo → "Validar (simulação)" → "Importar".',
      `Gerado em ${new Date().toLocaleString('pt-BR')} com ${linhas.length} indicador(es) que você pode lançar.`,
    ].forEach((t, i) => { const c = ajuda.getCell(i + 1, 1); c.value = t; if (!i) c.font = { bold: true, size: 13 }; });
    return { tipo: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', nome: `modelo-medicoes-${per}${sufixo}.xlsx`,
      conteudo: Buffer.from(await wb.xlsx.writeBuffer()) };
  }

  // ---------- Integrações ----------
  function valorPorCaminho(obj, caminho) {
    return String(caminho).split('.').reduce((o, k) => {
      if (o === null || o === undefined) return undefined;
      const m = /^(\w+)\[(\d+)\]$/.exec(k);
      return m ? o[m[1]]?.[Number(m[2])] : o[k];
    }, obj);
  }
  function validarUrl(u) {
    let url;
    try { url = new URL(u); } catch { throw new E.ErroValidacao('URL inválida'); }
    E.exigir(['http:', 'https:'].includes(url.protocol), 'A URL deve usar http ou https');
    return url.toString();
  }
  const publicar = (r) => r && ({ ...r, cabecalhos: r.cabecalhos ? Object.keys(JSON.parse(r.cabecalhos)) : [] });
  function listarIntegracoes() {
    core.exigir('kpi.envio');
    return db.prepare(`SELECT g.*, i.nome AS indicador, i.codigo FROM ind_integracoes g JOIN ind_indicadores i ON i.id=g.indicador_id ORDER BY i.nome`).all().map(publicar);
  }
  function salvarIntegracao(d) {
    // Configurar URLs chamadas pelo servidor é restrito (evita uso indevido para acessar a rede interna)
    core.exigir('kpi.envio');
    const indicadorId = E.numero(d.indicador_id, 'indicador_id', { obrigatorio: true });
    const i = ind.obter(indicadorId);
    E.exigir(i.tipo !== 'calculado', 'Indicadores calculados não usam integração');
    const url = validarUrl(E.texto(d.url, 'url', { obrigatorio: true }));
    let cab = null;
    if (d.cabecalhos && typeof d.cabecalhos === 'object' && Object.keys(d.cabecalhos).length) cab = JSON.stringify(d.cabecalhos);
    else if (d.manter_cabecalhos) cab = db.prepare('SELECT cabecalhos FROM ind_integracoes WHERE indicador_id=?').get(indicadorId)?.cabecalhos ?? null;
    db.prepare(`INSERT INTO ind_integracoes (indicador_id, url, cabecalhos, caminho, periodo_ref, ativo) VALUES (?,?,?,?,?,?)
        ON CONFLICT(indicador_id) DO UPDATE SET url=excluded.url, cabecalhos=excluded.cabecalhos, caminho=excluded.caminho, periodo_ref=excluded.periodo_ref, ativo=excluded.ativo`)
      .run(indicadorId, url, cab, E.texto(d.caminho, 'caminho', { obrigatorio: true }), E.umDe(d.periodo_ref, 'periodo_ref', ['anterior', 'atual'], 'anterior'), d.ativo === false ? 0 : 1);
    core.auditar('indicadores', 'integracao', indicadorId, 'salvar', { url, caminho: d.caminho });
    return publicar(db.prepare('SELECT * FROM ind_integracoes WHERE indicador_id=?').get(indicadorId));
  }
  function excluirIntegracao(id) { core.exigir('kpi.envio'); db.prepare('DELETE FROM ind_integracoes WHERE id=?').run(id); }

  async function executarIntegracao(id) {
    const g = db.prepare('SELECT * FROM ind_integracoes WHERE id=?').get(id);
    if (!g) throw new E.NaoEncontrado('Integração');
    const agora = new Date();
    const periodo = g.periodo_ref === 'atual' ? agora.toISOString().slice(0, 7) : periodoAnterior(agora);
    let status;
    try {
      const r = await fetch(g.url, { headers: { Accept: 'application/json', ...(g.cabecalhos ? JSON.parse(g.cabecalhos) : {}) }, signal: AbortSignal.timeout(15000), redirect: 'error' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const v = numeroDe(valorPorCaminho(await r.json(), g.caminho));
      if (v === null || Number.isNaN(v)) throw new Error(`Caminho "${g.caminho}" não retornou número`);
      const m = ind.registrarMedicao(g.indicador_id, { periodo, valor: v, comentario: 'Coletado por integração', registrado_por: 'integração' });
      status = `ok: ${periodo} = ${v} (${m.status})`;
    } catch (e) {
      status = `erro: ${e.message}`;
    }
    db.prepare(`UPDATE ind_integracoes SET ultima_execucao=datetime('now'), ultimo_status=? WHERE id=?`).run(status, id);
    return { id, status };
  }
  async function executarTodas() {
    const ids = db.prepare('SELECT id FROM ind_integracoes WHERE ativo=1').all().map((r) => r.id);
    const r = [];
    for (const id of ids) r.push(await executarIntegracao(id));
    return r;
  }

  return { importarMedicoes, modeloImportacao, listarIntegracoes, salvarIntegracao, excluirIntegracao, executarIntegracao, executarTodas, valorPorCaminho };
}

module.exports = { criarEntradaService };
