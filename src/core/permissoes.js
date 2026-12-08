'use strict';
// Catálogo de permissões dos perfis de acesso. Cada perfil tem um alcance (escopo) e uma lista de permissões:
//   escopo "tudo" → enxerga todas as áreas; "area" → a área do usuário e as que estão abaixo dela na estrutura.
// As permissões de edição (lançar, editar…) valem só dentro do alcance do perfil.
const PERMISSOES = [
  { grupo: 'KPIs', codigo: 'kpi.ver', nome: 'Ver KPIs, planos de ação e mapa estratégico' },
  { grupo: 'KPIs', codigo: 'kpi.lancar', nome: 'Lançar medições e análises (inclusive por planilha)' },
  { grupo: 'KPIs', codigo: 'kpi.editar', nome: 'Criar e editar indicadores (fichas e metas por período)' },
  { grupo: 'KPIs', codigo: 'kpi.estrategia', nome: 'Editar objetivos do mapa estratégico' },
  { grupo: 'KPIs', codigo: 'kpi.envio', nome: 'Envio automático das planilhas e integrações' },
  { grupo: 'Planos de ação', codigo: 'planos.editar', nome: 'Criar e editar planos de ação e suas ações' },
  { grupo: 'Metas', codigo: 'metas.ver', nome: 'Ver metas bonificáveis e scorecard' },
  { grupo: 'Metas', codigo: 'metas.lancar', nome: 'Lançar resultados, metas individuais e submeter a apuração da área' },
  { grupo: 'Metas', codigo: 'metas.gerir', nome: 'Gerir ciclos, metas das áreas, participantes e aprovar apurações' },
  { grupo: 'Metas', codigo: 'metas.valores', nome: 'Ver bônus-alvo e bônus apurado por área (R$)' },
  { grupo: 'Metas', codigo: 'metas.remuneracao', nome: 'Ver salários e bônus individuais' },
  { grupo: 'Reuniões', codigo: 'reunioes.editar', nome: 'Agendar e registrar reuniões de análise crítica' },
  { grupo: 'Administração', codigo: 'admin.usuarios', nome: 'Cadastrar usuários e definir o perfil deles (exceto Administrador)' },
  { grupo: 'Administração', codigo: 'admin.estrutura', nome: 'Estrutura organizacional' },
  { grupo: 'Administração', codigo: 'admin.config', nome: 'Configurações, perspectivas e tokens de API' },
  { grupo: 'Administração', codigo: 'admin.auditoria', nome: 'Consultar a auditoria' },
];
const CODIGOS = PERMISSOES.map((p) => p.codigo);
// Permissões que dão algum poder de edição dentro do alcance (usadas para anexos e telas de lançamento)
const EDICAO = ['kpi.lancar', 'kpi.editar', 'planos.editar', 'metas.lancar', 'reunioes.editar'];

// Perfis de sistema: reproduzem exatamente o acesso dos 4 perfis fixos que existiam antes.
const PADRAO = [
  { codigo: 'admin', nome: 'Administrador', escopo: 'tudo', permissoes: CODIGOS,
    descricao: 'Acesso total. Não pode ser alterado nem excluído.' },
  { codigo: 'diretoria', nome: 'Diretoria', escopo: 'tudo',
    permissoes: ['kpi.ver', 'kpi.lancar', 'kpi.editar', 'kpi.estrategia', 'kpi.envio', 'planos.editar',
      'metas.ver', 'metas.lancar', 'metas.gerir', 'metas.valores', 'reunioes.editar', 'admin.auditoria'],
    descricao: 'Vê e edita todas as áreas; gere metas e aprova apurações.' },
  { codigo: 'gestor', nome: 'Gestor', escopo: 'area',
    permissoes: ['kpi.ver', 'kpi.lancar', 'kpi.editar', 'planos.editar', 'metas.ver', 'metas.lancar', 'reunioes.editar'],
    descricao: 'Vê e edita a própria área e as que estão abaixo dela.' },
  { codigo: 'colaborador', nome: 'Colaborador', escopo: 'area', permissoes: ['kpi.ver', 'metas.ver'],
    descricao: 'Consulta a própria área e as que estão abaixo dela.' },
];

module.exports = { PERMISSOES, CODIGOS, EDICAO, PADRAO };
