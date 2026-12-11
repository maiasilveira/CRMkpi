'use strict';
// Módulo Indicadores — autocontido: schema, regras, serviço e rotas próprias.
const migrar = require('./schema');
const { criarIndicadoresService } = require('./service');
const { criarEntradaService } = require('./entrada');
const { criarFichasService } = require('./fichas');
const { criarEnvioService } = require('./envio');
const { criarIaService } = require('./ia');
const { rotasIndicadores, rotasPlanos } = require('./routes');
const { registrarAlertasIndicadores } = require('./alertas');

module.exports = {
  nome: 'indicadores',
  titulo: 'Indicadores de Desempenho',
  registrar({ app, db, core, notificacoes, agendador, clienteIa }) {
    migrar(db);
    core.registrarReferenciaPessoa({ tabela: 'ind_indicadores', id: 'responsavel_id', nome: 'responsavel', rotulo: 'kpis_responsavel' });
    core.registrarReferenciaPessoa({ tabela: 'ind_indicadores', id: 'gestor_id', rotulo: 'kpis_gestor' });
    const service = criarIndicadoresService(db, core);
    const entrada = criarEntradaService(db, core, service);
    const ia = criarIaService(db, core, service, { cliente: clienteIa });
    if (notificacoes) registrarAlertasIndicadores(db, core, notificacoes);
    // Coleta das integrações a cada 6 horas (o período é sobrescrito, então repetir é seguro)
    agendador?.registrar('integracoes_indicadores', 6 * 60 * 60e3, () => entrada.executarTodas());
    const fichas = criarFichasService(db, core, service);
    // Envio automático das planilhas de lançamento (e-mail + resumo no Teams): verificação de hora em hora
    const envio = notificacoes ? criarEnvioService(db, core, service, entrada, notificacoes) : null;
    if (envio) agendador?.registrar('envio_planilhas', 60 * 60e3, () => envio.verificarAgendados());
    // Todo o módulo (KPIs, planos de ação, mapa) exige a permissão de ver KPIs
    const exigirVer = (req, res, next) => { core.exigir('kpi.ver'); next(); };
    app.use('/api/indicadores', exigirVer, rotasIndicadores(service, { entrada, ia, fichas, envio }));
    app.use('/api/planos', exigirVer, rotasPlanos(service));
    return { service, entrada, ia, envio, api: service.api };
  },
};
