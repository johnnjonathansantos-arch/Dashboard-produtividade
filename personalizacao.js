/* =========================================================
   personalizacao.js — Painel SAC · apLIS
   Camada de personalização e inteligência (carregada por último):
     1. Arrastar/soltar blocos (modo edição) + ordem salva
     2. Mostrar/ocultar blocos (menu Personalizar)
     3. Tamanho dos cards (P/M/G)
     4. Fixar favoritos no topo
     5. Perfis prontos (chefia / operação / apresentação)
     6. Alertas automáticos dos dados
     7. Semáforo de SLA por classe A/B/C
     8. Previsão de fechamento do mês
     9. Comparação com média do time (só se houver responsável)
    10. Aviso do que mudou após importação
    11. Link "visão da reunião" (filtros + layout na URL)
    12. Modo TV (tela cheia alternando blocos)
    13. Anotações por mês
   Layout salvo em localStorage; data.js intacto.
   ========================================================= */

/* ---------- Lógica pura (testável em Node) ---------- */
function _pctVariacao(atual, anterior) {
  if (atual == null || anterior == null || anterior === 0) return null;
  return ((atual - anterior) / Math.abs(anterior)) * 100;
}
function _semaforoClasse(mediaMin, metaMin) {
  if (mediaMin == null || !metaMin) return 'sem-dados';
  if (mediaMin <= metaMin) return 'verde';
  if (mediaMin <= metaMin * 1.2) return 'amarelo';
  return 'vermelho';
}
function _previsaoMes(totalAteAgora, diaAtual, diasNoMes) {
  if (!diaAtual || diaAtual < 1 || !diasNoMes) return null;
  const ritmo = totalAteAgora / diaAtual;
  return { ritmoDia: ritmo, projetado: Math.round(ritmo * diasNoMes) };
}
function _gerarAlertas(atual, anterior, clientesAtual, clientesAnterior) {
  const alertas = [];
  const slaPct = _pctVariacao(atual.slaMedio, anterior.slaMedio);
  if (slaPct !== null && Math.abs(slaPct) >= 10) {
    alertas.push({ tipo: slaPct > 0 ? 'ruim' : 'bom',
      texto: `SLA médio ${slaPct > 0 ? 'subiu' : 'caiu'} ${Math.abs(slaPct).toFixed(1).replace('.', ',')}% vs. mês anterior.` });
  }
  const volPct = _pctVariacao(atual.jiraTotal, anterior.jiraTotal);
  if (volPct !== null && Math.abs(volPct) >= 25) {
    alertas.push({ tipo: 'info',
      texto: `Volume de chamados ${volPct > 0 ? 'subiu' : 'caiu'} ${Math.abs(volPct).toFixed(0)}% vs. mês anterior.` });
  }
  const notaPct = _pctVariacao(atual.nota, anterior.nota);
  if (notaPct !== null && Math.abs(notaPct) >= 5) {
    alertas.push({ tipo: notaPct > 0 ? 'bom' : 'ruim',
      texto: `Nota média ${notaPct > 0 ? 'subiu' : 'caiu'} ${Math.abs(notaPct).toFixed(1).replace('.', ',')}% vs. mês anterior.` });
  }
  Object.keys(clientesAtual || {}).forEach(nome => {
    const ant = (clientesAnterior || {})[nome] || 0;
    const atu = clientesAtual[nome];
    if (ant >= 3 && atu >= ant * 2) {
      alertas.push({ tipo: 'ruim', texto: `${nome} dobrou os chamados (${ant} → ${atu}) vs. mês anterior.` });
    }
  });
  return alertas;
}
function _codificarLayout(obj) {
  const json = JSON.stringify(obj);
  const b64 = (typeof Buffer !== 'undefined')
    ? Buffer.from(json, 'utf8').toString('base64')
    : btoa(unescape(encodeURIComponent(json)));
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function _decodificarLayout(s) {
  try {
    let b64 = String(s).replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const json = (typeof Buffer !== 'undefined')
      ? Buffer.from(b64, 'base64').toString('utf8')
      : decodeURIComponent(escape(atob(b64)));
    const obj = JSON.parse(json);
    return (obj && typeof obj === 'object') ? obj : null;
  } catch (e) { return null; }
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { _pctVariacao, _semaforoClasse, _previsaoMes, _gerarAlertas, _codificarLayout, _decodificarLayout };
}

/* ---------- Daqui pra baixo: só navegador ---------- */
if (typeof document !== 'undefined') (function () {
'use strict';
const LS_LAYOUT = 'painelSacLayoutV1';
const LS_NOTAS  = 'painelSacNotasMesV1';
const $ = id => document.getElementById(id);
const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
const fmtPct = p => (p > 0 ? '+' : '') + p.toFixed(1).replace('.', ',') + '%';

/* ===== Blocos personalizáveis =====
   grupo: onde o bloco pode ser reordenado (irmãos do mesmo grupo).
   O layout guarda, por bloco: ordem, oculto, tamanho, fixado. */
const BLOCOS = [
  { id: 'kpi-jira-total',    grupo: 'kpis',  rotulo: 'KPI · Chamados abertos',      sel: '.kpi-row .kpi-card:nth-child(1)' },
  { id: 'kpi-concluidos',    grupo: 'kpis',  rotulo: 'KPI · Concluídos',            sel: '.kpi-row .kpi-card:nth-child(2)' },
  { id: 'kpi-multi-total',   grupo: 'kpis',  rotulo: 'KPI · Atendimentos chat',     sel: '.kpi-row .kpi-card:nth-child(3)' },
  { id: 'kpi-nota',          grupo: 'kpis',  rotulo: 'KPI · Satisfação média',      sel: '.kpi-row .kpi-card:nth-child(4)' },
  { id: 'alertas',           grupo: 'main',  rotulo: 'Alertas automáticos',         sel: '#alertasPanel' },
  { id: 'previsao',          grupo: 'main',  rotulo: 'Previsão de fechamento',      sel: '#previsaoPanel' },
  { id: 'sla-classes',       grupo: 'main',  rotulo: 'SLA por classe A/B/C',        sel: '#slaClassesPanel' },
  { id: 'anotacao-mes',      grupo: 'main',  rotulo: 'Anotação do mês',             sel: '#anotacaoPanel' },
  { id: 'equipe',            grupo: 'main',  rotulo: 'Comparação com o time',       sel: '#equipePanel' },
  { id: 'comparacao',        grupo: 'main',  rotulo: 'Comparação mensal',           sel: '#compResultPanel' },
  { id: 'grade',             grupo: 'main',  rotulo: 'Grade Jira + Multi360',       sel: '.grid' },
  { id: 'ranking',           grupo: 'main',  rotulo: 'Ranking de clientes',         sel: '#rankingPanel' },
  { id: 'jira-sla',          grupo: 'jira',  rotulo: 'Jira · SLA médio',            sel: '.sla-panel' },
  { id: 'jira-sla-alertas',  grupo: 'jira',  rotulo: 'Jira · SLA estourados',       sel: '#slaAlertasPanel' },
  { id: 'jira-graficos',     grupo: 'jira',  rotulo: 'Jira · Status e prioridade',  sel: '.col:nth-child(1) .panel-pair' },
  { id: 'jira-cliente',      grupo: 'jira',  rotulo: 'Jira · Chamados por cliente', sel: null, canvas: 'clienteChart' },
  { id: 'jira-tabela',       grupo: 'jira',  rotulo: 'Jira · Lista de cards',       sel: '.col:nth-child(1) .panel-tabela' },
  { id: 'multi-motivo',      grupo: 'multi', rotulo: 'Multi · Motivo do contato',   sel: null, canvas: 'motivoChart' },
  { id: 'multi-notas',       grupo: 'multi', rotulo: 'Multi · Notas e resumo',      sel: '.col:nth-child(2) .panel-pair' },
  { id: 'multi-tabela',      grupo: 'multi', rotulo: 'Multi · Lista de atendimentos', sel: '.col:nth-child(2) .panel-tabela' },
];
const blocoEl = b => b.canvas ? document.getElementById(b.canvas)?.closest('.panel')
                               : document.querySelector(b.sel);

let layout = {};
try { layout = JSON.parse(lsGet(LS_LAYOUT, '{}')) || {}; } catch (e) { layout = {}; }
const cfg = id => layout[id] || (layout[id] = {});
const salvarLayout = () => lsSet(LS_LAYOUT, JSON.stringify(layout));

/* ===== Seções novas (alertas, previsão, classes, anotação, equipe) ===== */
function criarSecoes() {
  const kpiRow = document.querySelector('.kpi-row');
  if (!kpiRow || $('alertasPanel')) return;
  const mk = (id, titulo) => {
    const s = document.createElement('section');
    s.className = 'panel bloco-novo'; s.id = id;
    const h = document.createElement('h3'); h.textContent = titulo; s.appendChild(h);
    const corpo = document.createElement('div'); corpo.className = 'bloco-novo-corpo'; s.appendChild(corpo);
    kpiRow.after(s);
    return corpo;
  };
  mk('equipePanel', 'Você vs. média do time').id = 'equipeCorpo';
  mk('anotacaoPanel', 'Anotação do mês').id = 'anotacaoCorpo';
  mk('slaClassesPanel', 'SLA por classe (meta)').id = 'slaClassesCorpo';
  mk('previsaoPanel', 'Previsão de fechamento do mês').id = 'previsaoCorpo';
  mk('alertasPanel', 'Alertas automáticos').id = 'alertasCorpo';
}

/* ===== Aplicar layout: ordem, oculto, tamanho, fixado ===== */
function aplicarLayout() {
  // pais viram flex para a ordem funcionar
  const main = $('mainContent'); if (main) main.classList.add('layout-flex');
  document.querySelectorAll('.kpi-row, .grid .col').forEach(p => p.classList.add('layout-flex'));
  const porGrupo = {};
  BLOCOS.forEach((b, i) => {
    const el = blocoEl(b); if (!el) return;
    el.dataset.bloco = b.id;
    const c = cfg(b.id);
    el.classList.toggle('bloco-oculto', !!c.oculto);
    el.classList.remove('tam-p', 'tam-m', 'tam-g');
    if (c.tamanho) el.classList.add('tam-' + c.tamanho);
    el.classList.toggle('bloco-fixado', !!c.fixado);
    (porGrupo[b.grupo] = porGrupo[b.grupo] || []).push({ b, el, i });
  });
  Object.values(porGrupo).forEach(itens => {
    itens.sort((x, y) => {
      const fx = cfg(x.b.id).fixado ? 0 : 1, fy = cfg(y.b.id).fixado ? 0 : 1;
      if (fx !== fy) return fx - fy;
      const ox = cfg(x.b.id).ordem ?? x.i, oy = cfg(y.b.id).ordem ?? y.i;
      return ox - oy;
    }).forEach((item, idx) => { item.el.style.order = idx; });
  });
}

/* ===== Menu Personalizar + modo edição (arrastar) ===== */
let modoEdicao = false;
function montarPersonalizar() {
  const sidebar = document.querySelector('.sidebar-inner');
  if (!sidebar || $('personalizarSecao')) return;
  const sec = document.createElement('div');
  sec.className = 'sidebar-section'; sec.id = 'personalizarSecao';
  sec.innerHTML = '<span class="sidebar-section-label">Personalizar painel</span>';
  const botoes = document.createElement('div'); botoes.className = 'pers-botoes';
  const mkBtn = (id, texto) => {
    const b = document.createElement('button');
    b.type = 'button'; b.id = id; b.className = 'btn-aplicar btn-aplicar--full'; b.textContent = texto;
    botoes.appendChild(b); return b;
  };
  mkBtn('btnModoEdicao', '✥ Editar layout (arrastar)');
  mkBtn('btnCopiarReuniao', '🔗 Copiar link da reunião');
  mkBtn('btnModoTv', '📺 Modo TV');
  const perfis = document.createElement('div'); perfis.className = 'pers-perfis';
  [['chefia', 'Visão chefia'], ['operacao', 'Minha operação'], ['apresentacao', 'Apresentação'], ['padrao', 'Restaurar padrão']]
    .forEach(([id, rotulo]) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'btn-ordenar'; b.textContent = rotulo;
      b.addEventListener('click', () => aplicarPerfil(id));
      perfis.appendChild(b);
    });
  const lista = document.createElement('ul'); lista.className = 'pers-lista'; lista.id = 'persLista';
  const nota = document.createElement('p'); nota.className = 'pers-nota'; nota.id = 'persNotaEquipe';
  sec.append(botoes, perfis, lista, nota);
  sidebar.appendChild(sec);
  renderListaPersonalizar();
  $('btnModoEdicao').addEventListener('click', alternarModoEdicao);
  $('btnCopiarReuniao').addEventListener('click', copiarLinkReuniao);
  $('btnModoTv').addEventListener('click', iniciarModoTv);
}
function renderListaPersonalizar() {
  const lista = $('persLista'); if (!lista) return;
  lista.textContent = '';
  BLOCOS.forEach(b => {
    const c = cfg(b.id);
    const li = document.createElement('li'); li.className = 'pers-item';
    const nome = document.createElement('span'); nome.className = 'pers-nome'; nome.textContent = b.rotulo;
    const vis = document.createElement('input');
    vis.type = 'checkbox'; vis.checked = !c.oculto; vis.title = 'Mostrar bloco';
    vis.setAttribute('aria-label', 'Mostrar ' + b.rotulo);
    vis.addEventListener('change', () => { cfg(b.id).oculto = !vis.checked; salvarLayout(); aplicarLayout(); });
    const tam = document.createElement('select');
    tam.className = 'filter-select pers-tam'; tam.title = 'Tamanho';
    [['', 'Tam.'], ['p', 'P'], ['m', 'M'], ['g', 'G']].forEach(([v, t]) => {
      const o = document.createElement('option'); o.value = v; o.textContent = t; tam.appendChild(o);
    });
    tam.value = c.tamanho || '';
    tam.addEventListener('change', () => { cfg(b.id).tamanho = tam.value || undefined; salvarLayout(); aplicarLayout(); redesenhar(); });
    const fix = document.createElement('button');
    fix.type = 'button'; fix.className = 'pers-fix' + (c.fixado ? ' is-ativo' : '');
    fix.textContent = '📌'; fix.title = 'Fixar no topo';
    fix.addEventListener('click', () => {
      cfg(b.id).fixado = !cfg(b.id).fixado; salvarLayout(); aplicarLayout(); renderListaPersonalizar();
    });
    li.append(nome, tam, fix, vis);
    lista.appendChild(li);
  });
}
function redesenhar() { try { renderDashboard(_currentJira, _currentMulti); } catch (e) {} }

function alternarModoEdicao() {
  modoEdicao = !modoEdicao;
  document.body.classList.toggle('modo-edicao', modoEdicao);
  const btn = $('btnModoEdicao');
  if (btn) btn.textContent = modoEdicao ? '✓ Concluir edição' : '✥ Editar layout (arrastar)';
  BLOCOS.forEach(b => {
    const el = blocoEl(b); if (!el) return;
    el.querySelector(':scope > .bloco-alca')?.remove();
    if (modoEdicao) {
      const alca = document.createElement('div');
      alca.className = 'bloco-alca'; alca.textContent = '⠿ ' + b.rotulo;
      alca.title = 'Arraste para reordenar';
      el.prepend(alca);
      ativarArrasto(el, alca, b);
    }
  });
  if (!modoEdicao) redesenhar();
}
/* Arrasto com Pointer Events: funciona mouse e toque, só pela alça. */
function ativarArrasto(el, alca, bloco) {
  alca.addEventListener('pointerdown', ev => {
    ev.preventDefault();
    alca.setPointerCapture(ev.pointerId);
    el.classList.add('arrastando');
    const mover = e2 => {
      const alvo = document.elementFromPoint(e2.clientX, e2.clientY)?.closest('[data-bloco]');
      if (!alvo || alvo === el) return;
      const alvoBloco = BLOCOS.find(x => x.id === alvo.dataset.bloco);
      if (!alvoBloco || alvoBloco.grupo !== bloco.grupo) return;
      // troca as ordens efetivas dos dois blocos
      const ordemDe = id => cfg(id).ordem ?? BLOCOS.findIndex(x => x.id === id);
      const oEl = ordemDe(bloco.id), oAlvo = ordemDe(alvoBloco.id);
      cfg(bloco.id).ordem = oAlvo; cfg(alvoBloco.id).ordem = oEl;
      aplicarLayout();
    };
    const soltar = () => {
      el.classList.remove('arrastando');
      alca.removeEventListener('pointermove', mover);
      alca.removeEventListener('pointerup', soltar);
      alca.removeEventListener('pointercancel', soltar);
      salvarLayout();
    };
    alca.addEventListener('pointermove', mover);
    alca.addEventListener('pointerup', soltar);
    alca.addEventListener('pointercancel', soltar);
  });
}

/* ===== Perfis prontos ===== */
const PERFIS = {
  chefia:       { ocultar: ['jira-tabela', 'multi-tabela', 'jira-sla-alertas', 'anotacao-mes'], fixar: ['kpi-jira-total', 'kpi-nota', 'alertas'] },
  operacao:     { ocultar: ['previsao', 'ranking'], fixar: ['jira-sla-alertas', 'alertas'] },
  apresentacao: { ocultar: ['jira-tabela', 'multi-tabela', 'anotacao-mes', 'sla-classes'], fixar: ['kpi-jira-total', 'kpi-concluidos', 'kpi-multi-total', 'kpi-nota'] },
};
function aplicarPerfil(nome) {
  if (nome === 'padrao') { layout = {}; }
  else {
    const p = PERFIS[nome]; if (!p) return;
    BLOCOS.forEach(b => {
      const c = cfg(b.id);
      c.oculto = p.ocultar.includes(b.id);
      c.fixado = p.fixar.includes(b.id);
    });
  }
  salvarLayout(); aplicarLayout(); renderListaPersonalizar(); redesenhar();
  if (nome === 'apresentacao') $('btnApresentacao')?.click();
}

/* ===== Alertas, previsão, classes, equipe, anotação ===== */
function mesSelecionado() {
  const modo = document.querySelector('input[name="periodoModo"]:checked')?.value;
  const v = $('periodoMes')?.value;
  if (modo !== 'mes' || !v) return null;
  const [ano, mes] = v.split('-').map(Number);
  return { ano, mes, chave: v };
}
function contagemClientes(jira) {
  const m = {};
  jira.forEach(t => { const n = t.cliente || '—'; m[n] = (m[n] || 0) + 1; });
  return m;
}
function renderInteligencia(jira, multi) {
  const ms = mesSelecionado();
  const alertasCorpo = $('alertasCorpo'), prevCorpo = $('previsaoCorpo'),
        classesCorpo = $('slaClassesCorpo'), equipeCorpo = $('equipeCorpo');
  // Alertas + previsão precisam de mês selecionado
  if (ms && alertasCorpo) {
    const ant = ms.mes === 1 ? { ano: ms.ano - 1, mes: 12 } : { ano: ms.ano, mes: ms.mes - 1 };
    const dadosAnt = _dadosDoMes(ant.ano, ant.mes);
    const fAnt = filtrarPorOrigem(dadosAnt.jira, dadosAnt.multi);
    const lista = _gerarAlertas(_metricas(jira, multi), _metricas(fAnt.jira, fAnt.multi),
                                contagemClientes(jira), contagemClientes(fAnt.jira));
    alertasCorpo.textContent = '';
    if (!lista.length) alertasCorpo.textContent = 'Nenhum alerta: indicadores estáveis vs. mês anterior.';
    lista.forEach(a => {
      const p = document.createElement('p');
      p.className = 'alerta-auto is-' + a.tipo; p.textContent = a.texto;
      alertasCorpo.appendChild(p);
    });
  } else if (alertasCorpo) alertasCorpo.textContent = 'Selecione um mês para ver alertas vs. mês anterior.';

  if (ms && prevCorpo) {
    const diasNoMes = new Date(ms.ano, ms.mes, 0).getDate();
    const hoje = new Date();
    const ehMesAtual = hoje.getFullYear() === ms.ano && (hoje.getMonth() + 1) === ms.mes;
    const diaAtual = ehMesAtual ? hoje.getDate() : diasNoMes;
    const prevJ = _previsaoMes(jira.length, diaAtual, diasNoMes);
    const prevM = _previsaoMes(multi.length, diaAtual, diasNoMes);
    const sla = _metricas(jira, multi).slaMedio;
    prevCorpo.textContent = ehMesAtual
      ? `Ritmo até dia ${diaAtual}/${diasNoMes}: projeção de ${prevJ.projetado} chamados Jira e ${prevM.projetado} atendimentos Multi no fechamento. ` +
        (sla != null ? `Se o ritmo se mantiver, SLA médio provável ≈ ${formatMinutesAsDuration(sla)} (média atual). ` : '') +
        'Premissa: ritmo diário constante, sem considerar fins de semana/feriados.'
      : `Mês já fechado (${jira.length} chamados, ${multi.length} atendimentos) — previsão vale para o mês corrente.`;
  } else if (prevCorpo) prevCorpo.textContent = 'Selecione um mês para ver a previsão.';

  if (classesCorpo) {
    const metaH = parseFloat($('slaMetaHoras')?.value) || 72;
    classesCorpo.textContent = '';
    ['A', 'B', 'C'].forEach(classe => {
      const itens = jira.filter(t => (t.classe || '').toUpperCase() === classe && typeof t.sla === 'number');
      const media = itens.length ? itens.reduce((a, t) => a + t.sla, 0) / itens.length : null;
      const linha = document.createElement('p');
      linha.className = 'sla-classe-linha';
      const dot = document.createElement('span');
      dot.className = 'sla-semaforo is-' + _semaforoClasse(media, metaH * 60);
      const txt = document.createElement('span');
      txt.textContent = `Classe ${classe}: ` + (media == null ? 'sem dados no período'
        : `média ${formatMinutesAsDuration(media)} (${itens.length} chamados) · meta ${metaH}h`);
      linha.append(dot, txt);
      classesCorpo.appendChild(linha);
    });
  }

  // Equipe: só se os dados tiverem responsável/atendente/agente/equipe
  if (equipeCorpo) {
    const campos = ['responsavel', 'responsável', 'atendente', 'agente', 'equipe'];
    const campo = campos.find(c => jira.some(t => t[c]) || multi.some(m => m[c]));
    const painel = $('equipePanel');
    if (!campo) {
      if (painel) painel.classList.add('bloco-sem-dados');
      equipeCorpo.textContent = 'Os dados atuais não trazem responsável/equipe, então não dá para comparar com a média do time. Se uma importação futura trouxer essa coluna, este bloco passa a funcionar sozinho.';
      const nota = $('persNotaEquipe');
      if (nota) nota.textContent = '“Comparação com o time” está preparada, mas oculta: os dados não têm responsável/equipe.';
    } else {
      if (painel) painel.classList.remove('bloco-sem-dados');
      const porPessoa = {};
      jira.forEach(t => { const n = t[campo] || '—'; (porPessoa[n] = porPessoa[n] || []).push(t); });
      const nomes = Object.keys(porPessoa);
      const mediaTime = nomes.length ? jira.length / nomes.length : 0;
      equipeCorpo.textContent = nomes.map(n =>
        `${n}: ${porPessoa[n].length} chamados (${fmtPct(_pctVariacao(porPessoa[n].length, mediaTime) || 0)} vs. média do time ${mediaTime.toFixed(1).replace('.', ',')})`
      ).join(' · ');
    }
  }
  renderAnotacao();
}
function renderAnotacao() {
  const corpo = $('anotacaoCorpo'); if (!corpo) return;
  const ms = mesSelecionado();
  let notas = {}; try { notas = JSON.parse(lsGet(LS_NOTAS, '{}')) || {}; } catch (e) {}
  corpo.textContent = '';
  if (!ms) { corpo.textContent = 'Selecione um mês para anotar (ex.: mutirão, feriado, sistema fora).'; return; }
  const ta = document.createElement('textarea');
  ta.className = 'anotacao-texto'; ta.rows = 2;
  ta.placeholder = `Anotação de ${labelMes(ms.chave)} — ex.: mutirão, feriado, sistema fora…`;
  ta.value = notas[ms.chave] || '';
  ta.setAttribute('aria-label', 'Anotação do mês');
  ta.addEventListener('change', () => {
    let n = {}; try { n = JSON.parse(lsGet(LS_NOTAS, '{}')) || {}; } catch (e) {}
    if (ta.value.trim()) n[ms.chave] = ta.value.trim(); else delete n[ms.chave];
    lsSet(LS_NOTAS, JSON.stringify(n));
  });
  corpo.appendChild(ta);
}

/* ===== Aviso pós-importação ===== */
function snapshotKpis() {
  const m = _metricas(getAllJira(), getAllMulti());
  return { ...m, total: getAllJira().length + getAllMulti().length };
}
function avisarMudancaImportacao(antes, depois) {
  const partes = [`+${depois.total - antes.total} registro(s) no total`];
  const dJ = depois.jiraTotal - antes.jiraTotal, dM = depois.multiTotal - antes.multiTotal;
  if (dJ) partes.push(`Jira ${antes.jiraTotal} → ${depois.jiraTotal}`);
  if (dM) partes.push(`Multi ${antes.multiTotal} → ${depois.multiTotal}`);
  const slaPct = _pctVariacao(depois.slaMedio, antes.slaMedio);
  if (slaPct !== null && Math.abs(slaPct) >= 0.1) partes.push(`SLA médio ${fmtPct(slaPct)}`);
  const notaPct = _pctVariacao(depois.nota, antes.nota);
  if (notaPct !== null && Math.abs(notaPct) >= 0.1) partes.push(`nota média ${fmtPct(notaPct)}`);
  let aviso = $('avisoImportacao');
  if (!aviso) {
    aviso = document.createElement('div');
    aviso.id = 'avisoImportacao'; aviso.className = 'aviso-importacao'; aviso.setAttribute('role', 'status');
    document.querySelector('.kpi-row')?.before(aviso);
  }
  aviso.textContent = 'O que mudou com a importação: ' + partes.join(' · ') + '.';
  aviso.style.display = 'block';
}
if (typeof confirmarImportacao === 'function') {
  const _confirmarOriginal = confirmarImportacao;
  confirmarImportacao = function () {
    const antes = snapshotKpis();
    _confirmarOriginal();
    avisarMudancaImportacao(antes, snapshotKpis());
  };
}

/* ===== Link da reunião (filtros + layout) ===== */
async function copiarLinkReuniao() {
  const url = new URL(location.href);
  url.searchParams.set('layout', _codificarLayout(layout));
  url.searchParams.set('reuniao', '1');
  const link = url.toString();
  const btn = $('btnCopiarReuniao');
  try { await navigator.clipboard.writeText(link); if (btn) btn.textContent = '✓ Link copiado!'; }
  catch (e) { window.prompt('Copie o link da reunião:', link); }
  setTimeout(() => { if (btn) btn.textContent = '🔗 Copiar link da reunião'; }, 2500);
}
function aplicarLayoutDaUrl() {
  try {
    const p = new URLSearchParams(location.search);
    const cod = p.get('layout');
    if (!cod) return false;
    const obj = _decodificarLayout(cod);
    if (!obj) return false;
    layout = obj; salvarLayout();
    return true;
  } catch (e) { return false; }
}

/* ===== Modo TV ===== */
let tvTimer = null, tvIndice = 0, tvPausado = false;
function iniciarModoTv() {
  document.body.classList.add('modo-tv');
  document.documentElement.requestFullscreen?.().catch(() => {});
  let barra = $('tvBarra');
  if (!barra) {
    barra = document.createElement('div'); barra.id = 'tvBarra'; barra.className = 'tv-barra';
    const pausa = document.createElement('button'); pausa.type = 'button'; pausa.textContent = '⏸ Pausar';
    pausa.addEventListener('click', () => {
      tvPausado = !tvPausado; pausa.textContent = tvPausado ? '▶ Retomar' : '⏸ Pausar';
    });
    const sair = document.createElement('button'); sair.type = 'button'; sair.textContent = '✕ Sair do Modo TV (Esc)';
    sair.addEventListener('click', pararModoTv);
    barra.append(pausa, sair);
    document.body.appendChild(barra);
  }
  barra.style.display = 'flex';
  tvPausado = false;
  const avancar = () => {
    if (tvPausado) return;
    const visiveis = BLOCOS.map(blocoEl).filter(el => el && !el.classList.contains('bloco-oculto') && el.offsetParent !== null);
    if (!visiveis.length) return;
    visiveis.forEach(el => el.classList.remove('tv-destaque'));
    const alvo = visiveis[tvIndice % visiveis.length]; tvIndice++;
    alvo.classList.add('tv-destaque');
    alvo.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  avancar();
  tvTimer = setInterval(avancar, 8000);
}
function pararModoTv() {
  clearInterval(tvTimer); tvTimer = null;
  document.body.classList.remove('modo-tv');
  document.querySelectorAll('.tv-destaque').forEach(el => el.classList.remove('tv-destaque'));
  const barra = $('tvBarra'); if (barra) barra.style.display = 'none';
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && tvTimer) pararModoTv(); });
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement && tvTimer) pararModoTv();
});

/* ===== Integração ===== */
criarSecoes();
montarPersonalizar();
aplicarLayoutDaUrl();
aplicarLayout();
renderListaPersonalizar();

const _renderAnterior = renderDashboard;
renderDashboard = function (jira, multi) {
  _renderAnterior(jira, multi);
  aplicarLayout();
  renderInteligencia(jira, multi);
};
redesenhar();
})();
