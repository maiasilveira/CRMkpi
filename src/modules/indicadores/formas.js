'use strict';
// Formas de lançamento com % calculado a partir de dois números (Realizado e Base).
//   razao    → Realizado ÷ Base × 100            (ex.: entregas no prazo ÷ previstas = 95%)
//   variacao → (Realizado ÷ Base − 1) × 100      (ex.: custo 104 sobre orçado 100 = +4%)
//   reducao  → (1 − Realizado ÷ Base) × 100      (ex.: contratado 92 sobre orçado 100 = 8% de saving)
// "direto" é o valor informado pronto.
const FORMAS = {
  direto: { nome: 'Valor direto' },
  razao: { nome: 'Realizado ÷ Base', calc: (r, b) => (r / b) * 100 },
  variacao: { nome: 'Variação (Realizado ÷ Base − 1)', calc: (r, b) => (r / b - 1) * 100 },
  reducao: { nome: 'Redução (1 − Realizado ÷ Base)', calc: (r, b) => (1 - r / b) * 100 },
};
const CODIGOS = Object.keys(FORMAS);
const comCalculo = (forma) => !!FORMAS[forma]?.calc;

/** % calculado (4 casas). Forma sem cálculo próprio (direto) com Realizado e Base informados usa a razão. */
function calcular(forma, realizado, base) {
  const f = comCalculo(forma) ? FORMAS[forma] : FORMAS.razao;
  return Math.round(f.calc(realizado, base) * 10000) / 10000;
}

/** Fórmula legível, com os rótulos do indicador. */
function textoFormula(forma, rr = 'Realizado', rb = 'Base') {
  rr = rr || 'Realizado'; rb = rb || 'Base';
  if (forma === 'variacao') return `(${rr} ÷ ${rb} − 1) × 100`;
  if (forma === 'reducao') return `(1 − ${rr} ÷ ${rb}) × 100`;
  return `${rr} ÷ ${rb} × 100`;
}

module.exports = { FORMAS, CODIGOS, comCalculo, calcular, textoFormula };
