/* =========================================================
   Painel SAC — lógica de dados e renderização reativa
   Depende de: data.js (jiraData, multiData)
   Gráficos em <canvas> puro (sem bibliotecas externas).
   ========================================================= */

/* -- Base opcional: o painel funciona sem data.js (só com importação) --
   Se data.js estiver ausente (ex.: publicação sem dados reais) ou vazio,
   a base começa vazia e o painel pede a importação de um .xlsx
   (estado vazio amigável em melhorias.js). Os dados importados
   continuam salvos no localStorage. */
const _baseJira  = (typeof jiraData  !== 'undefined' && Array.isArray(jiraData))  ? jiraData  : [];
const _baseMulti = (typeof multiData !== 'undefined' && Array.isArray(multiData)) ? multiData : [];
const _temBaseDeDados = _baseJira.length > 0 || _baseMulti.length > 0;

const COLORS = {
  amber:     '#FFC400',
  amberText: '#8A6100',
  teal:      '#0E8F82',
  rose:      '#C23A5D',
  brand:     '#123877',
  blue:      '#2F5AA8',
  ink:       '#1B2A4A',
  mute:      '#64708C',
  grid:      'rgba(18,56,119,.10)',
  line:      'rgba(18,56,119,.18)'
};

/** Escapa texto externo/importado antes de inserir via innerHTML. */
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const FONT = 'Inter, sans-serif';

/** Aviso visível (não só console) quando o navegador não consegue salvar. */
function mostrarAvisoPersistencia(mensagem) {
  if (typeof document === 'undefined') return;
  let aviso = document.getElementById('avisoPersistencia');
  if (!aviso) {
    aviso = document.createElement('div');
    aviso.id = 'avisoPersistencia';
    aviso.className = 'aviso-persistencia';
    aviso.setAttribute('role', 'alert');
    const texto = document.createElement('span');
    texto.id = 'avisoPersistenciaTexto';
    const fechar = document.createElement('button');
    fechar.type = 'button';
    fechar.className = 'aviso-persistencia-fechar';
    fechar.textContent = 'Fechar';
    fechar.addEventListener('click', () => { aviso.hidden = true; });
    aviso.append(texto, fechar);
    const main = document.getElementById('mainContent');
    if (main) main.prepend(aviso); else document.body.prepend(aviso);
  }
  const texto = document.getElementById('avisoPersistenciaTexto');
  if (texto) texto.textContent = mensagem;
  aviso.hidden = false;
}
function ocultarAvisoPersistencia() {
  const aviso = typeof document !== 'undefined' && document.getElementById('avisoPersistencia');
  if (aviso) aviso.hidden = true;
}
function comportamentoRolagem() {
  return (typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches) ? 'auto' : 'smooth';
}

/* ---------- Estatísticas puras (confiança nos KPIs) ---------- */
function _valoresNumericosValidos(valores) {
  return (valores || []).filter(v => typeof v === 'number' && isFinite(v)).slice().sort((a, b) => a - b);
}
function percentilValores(valores, p) {
  const ordenados = _valoresNumericosValidos(valores);
  if (!ordenados.length) return null;
  const pos = (ordenados.length - 1) * Math.min(1, Math.max(0, p));
  const base = Math.floor(pos);
  const resto = pos - base;
  return ordenados[base + 1] !== undefined
    ? ordenados[base] + resto * (ordenados[base + 1] - ordenados[base])
    : ordenados[base];
}
function medianaValores(valores) { return percentilValores(valores, 0.5); }
function resumoNumerico(valores) {
  const validos = _valoresNumericosValidos(valores);
  if (!validos.length) {
    return { n: 0, media: null, mediana: null, p90: null, minimo: null, maximo: null };
  }
  return {
    n: validos.length,
    media: validos.reduce((a, b) => a + b, 0) / validos.length,
    mediana: percentilValores(validos, 0.5),
    p90: percentilValores(validos, 0.9),
    minimo: validos[0],
    maximo: validos[validos.length - 1]
  };
}
function coberturaPercentual(n, total) {
  return total > 0 ? (n / total) * 100 : null;
}
function _fmtPctCurto(pct) {
  return pct === null || pct === undefined || !isFinite(pct)
    ? '—' : `${pct.toFixed(0).replace('.', ',')}%`;
}

/** Top N + categoria agregada "Outros" (função pura, testável). */
function topNComOutros(items, limite) {
  const max = Math.max(1, limite || 10);
  const ordenados = (items || []).slice().sort((a, b) =>
    (b.value - a.value) || String(a.label).localeCompare(String(b.label), 'pt-BR'));
  if (ordenados.length <= max) return ordenados;
  const resto = ordenados.slice(max);
  return [
    ...ordenados.slice(0, max),
    {
      label: 'Outros',
      value: resto.reduce((a, item) => a + (isFinite(item.value) ? item.value : 0), 0),
      categorias: resto.length,
      ehOutros: true
    }
  ];
}

/** Paginação pura: devolve página válida mesmo se a pedida estourou. */
function paginarLista(lista, pagina, porPagina) {
  const total = (lista || []).length;
  const tamanho = Math.max(1, porPagina || 25);
  const totalPaginas = Math.max(1, Math.ceil(total / tamanho));
  const paginaValida = Math.min(totalPaginas, Math.max(1, pagina || 1));
  const inicioIdx = (paginaValida - 1) * tamanho;
  const itens = (lista || []).slice(inicioIdx, inicioIdx + tamanho);
  return {
    itens,
    pagina: paginaValida,
    porPagina: tamanho,
    totalPaginas,
    total,
    inicio: total ? inicioIdx + 1 : 0,
    fim: total ? inicioIdx + itens.length : 0
  };
}

function _valorOrdenacaoTabela(registro, campo) {
  if (!registro) return null;
  if (campo === 'tempo') {
    return (typeof registro.sla === 'number' && isFinite(registro.sla)) ? registro.sla : null;
  }
  const valor = registro[campo];
  return valor === undefined || valor === '' ? null : valor;
}
function compararValoresTabela(a, b) {
  const aVazio = a === null || a === undefined || a === '';
  const bVazio = b === null || b === undefined || b === '';
  if (aVazio && bVazio) return 0;
  if (aVazio) return 1;  // vazios sempre por último, em qualquer direção
  if (bVazio) return -1;
  const dataA = typeof a === 'string' ? parseBrDate(a) : null;
  const dataB = typeof b === 'string' ? parseBrDate(b) : null;
  if (dataA && dataB) return dataA - dataB;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), 'pt-BR', { numeric: true, sensitivity: 'base' });
}
function ordenarRegistrosTabela(lista, campo, direcao) {
  const sinal = direcao === 'desc' ? -1 : 1;
  return (lista || []).slice().sort((a, b) => {
    const va = _valorOrdenacaoTabela(a, campo);
    const vb = _valorOrdenacaoTabela(b, campo);
    const aVazio = va === null || va === undefined || va === '';
    const bVazio = vb === null || vb === undefined || vb === '';
    if (aVazio || bVazio) return compararValoresTabela(va, vb);
    return sinal * compararValoresTabela(va, vb);
  });
}

/**
 * Qualidade dos dados do recorte atual (agregado, sem expor registros).
 * `agora` é injetável para teste de datas futuras.
 */
function qualidadeDados(jira, multi, agora) {
  const referencia = agora instanceof Date ? agora : new Date();
  const statusConhecidos = new Set(['Concluido', 'Cancelado', 'Em Análise', 'Aguarda Externo', 'Aguarda Dev']);
  const clienteMulti = nome => {
    if (!nome) return '';
    return String(nome).split(/\s*-\s*/)[0].trim();
  };
  const identificado = nome => {
    const n = String(nome || '').trim();
    return !!n && n !== '—' && n.toLowerCase() !== 'não identificado';
  };
  const j = jira || [], m = multi || [];
  const jiraSla = j.filter(t => typeof t.sla === 'number' && isFinite(t.sla) && t.sla >= 0).length;
  const jiraClasse = j.filter(t => ['A', 'B', 'C'].includes(String(t.classe || '').toUpperCase())).length;
  const jiraCliente = j.filter(t => identificado(t.cliente)).length;
  const multiNota = m.filter(r => typeof r.avaliacao === 'number' && isFinite(r.avaliacao)).length;
  const multiCliente = m.filter(r => identificado(clienteMulti(r.nome))).length;
  const multiDuracao = m.filter(r => calcTempoAtendimentoMin(r.data, r.dataFinalizacao) !== null).length;
  const datasJiraValidas = j.filter(t => parseBrDate(t.criado)).length;
  const datasMultiValidas = m.filter(r => parseBrDate(r.data)).length;
  return {
    jiraTotal: j.length,
    multiTotal: m.length,
    sla: { n: jiraSla, total: j.length, cobertura: coberturaPercentual(jiraSla, j.length) },
    classe: { n: jiraClasse, total: j.length, cobertura: coberturaPercentual(jiraClasse, j.length) },
    clienteJira: { n: jiraCliente, total: j.length, cobertura: coberturaPercentual(jiraCliente, j.length) },
    avaliacao: { n: multiNota, total: m.length, cobertura: coberturaPercentual(multiNota, m.length) },
    clienteMulti: { n: multiCliente, total: m.length, cobertura: coberturaPercentual(multiCliente, m.length) },
    duracaoMulti: { n: multiDuracao, total: m.length, cobertura: coberturaPercentual(multiDuracao, m.length) },
    datasValidas: {
      n: datasJiraValidas + datasMultiValidas,
      total: j.length + m.length,
      cobertura: coberturaPercentual(datasJiraValidas + datasMultiValidas, j.length + m.length)
    },
    outliersSla: j.filter(t => typeof t.sla === 'number' && t.sla > 7 * 24 * 60).length,
    datasFuturas:
      j.filter(t => { const d = parseBrDate(t.criado); return d && d > referencia; }).length +
      m.filter(r => { const d = parseBrDate(r.data); return d && d > referencia; }).length,
    statusDesconhecidos: j.filter(t => !statusConhecidos.has(t.status)).length
  };
}

/* ==========================================================
   PERSISTÊNCIA VIA localStorage
   Os dados importados são salvos no localStorage após cada
   importação bem-sucedida e restaurados automaticamente ao
   carregar a página. Os dados base do data.js nunca são
   alterados. Chaves de armazenamento:
     sac_importedJira  → array JSON de registros Jira
     sac_importedMulti → array JSON de registros Multi
   ========================================================== */

const LS_KEY_JIRA  = 'sac_importedJira';
const LS_KEY_MULTI = 'sac_importedMulti';
const LS_KEY_OVERRIDE_JIRA  = 'sac_overrideJira';
const LS_KEY_OVERRIDE_MULTI = 'sac_overrideMulti';
const LS_KEY_ULTIMO_LOTE    = 'sac_ultimoLoteImportacao';

let _importedJira  = [];  // registros novos importados do Jira
let _importedMulti = [];  // registros novos importados do Multi
let _overrideJira  = [];  // atualizações de registros que vieram do data.js
let _overrideMulti = [];  // idem, Multi (data.js nunca é editado)
let _ultimoLoteImportacao = null; // {origem, quando, resumo, antes} p/ desfazer

function _sanearRegistrosJira(lista) {
  return Array.isArray(lista)
    ? lista.filter(r => r && typeof r === 'object').map(r => ({
        ...r, sla: (typeof r.sla === 'number' && isFinite(r.sla) && r.sla >= 0) ? r.sla : null
      }))
    : [];
}
function _sanearRegistrosMulti(lista) {
  return Array.isArray(lista)
    ? lista.filter(r => r && typeof r === 'object').map(r => ({
        ...r,
        avaliacao: (typeof r.avaliacao === 'number' && isFinite(r.avaliacao) &&
          r.avaliacao >= 0 && r.avaliacao <= 10) ? r.avaliacao : null
      }))
    : [];
}
function _lerJsonLocal(chave, padrao) {
  try {
    const bruto = localStorage.getItem(chave);
    return bruto === null ? padrao : JSON.parse(bruto);
  } catch (e) { return padrao; }
}

/** Carrega importados/overrides salvos (compatível com as chaves antigas). */
function carregarDadosImportados() {
  _importedJira  = _sanearRegistrosJira(_lerJsonLocal(LS_KEY_JIRA, []));
  _importedMulti = _sanearRegistrosMulti(_lerJsonLocal(LS_KEY_MULTI, []));
  _overrideJira  = _sanearRegistrosJira(_lerJsonLocal(LS_KEY_OVERRIDE_JIRA, []));
  _overrideMulti = _sanearRegistrosMulti(_lerJsonLocal(LS_KEY_OVERRIDE_MULTI, []));
  const lote = _lerJsonLocal(LS_KEY_ULTIMO_LOTE, null);
  _ultimoLoteImportacao = (lote && typeof lote === 'object' && lote.antes) ? lote : null;
}

/** Clone profundo do estado importado (função pura, testável). */
function _clonarEstadoImportacao(estado) {
  const e = estado || {};
  return JSON.parse(JSON.stringify({
    importedJira: e.importedJira || [],
    importedMulti: e.importedMulti || [],
    overrideJira: e.overrideJira || [],
    overrideMulti: e.overrideMulti || [],
    ultimoLote: e.ultimoLote || null
  }));
}
function _snapshotEstadoImportacao() {
  return _clonarEstadoImportacao({
    importedJira: _importedJira,
    importedMulti: _importedMulti,
    overrideJira: _overrideJira,
    overrideMulti: _overrideMulti,
    ultimoLote: _ultimoLoteImportacao
  });
}
/** Restaura um snapshot (desfazer) e devolve o estado aplicado. */
function _restaurarSnapshotImportacao(snapshot) {
  const estado = _clonarEstadoImportacao(snapshot);
  _importedJira  = _sanearRegistrosJira(estado.importedJira);
  _importedMulti = _sanearRegistrosMulti(estado.importedMulti);
  _overrideJira  = _sanearRegistrosJira(estado.overrideJira);
  _overrideMulti = _sanearRegistrosMulti(estado.overrideMulti);
  _ultimoLoteImportacao = estado.ultimoLote || null;
  return estado;
}

/**
 * Persiste importados + overrides + último lote. Se qualquer escrita
 * falhar (cota, modo privado etc.), tenta voltar aos valores anteriores,
 * mostra aviso visível e devolve false — nunca finge que salvou.
 */
function salvarDadosImportados() {
  const entradas = [
    [LS_KEY_JIRA, JSON.stringify(_importedJira)],
    [LS_KEY_MULTI, JSON.stringify(_importedMulti)],
    [LS_KEY_OVERRIDE_JIRA, JSON.stringify(_overrideJira)],
    [LS_KEY_OVERRIDE_MULTI, JSON.stringify(_overrideMulti)],
    [LS_KEY_ULTIMO_LOTE, JSON.stringify(_ultimoLoteImportacao)]
  ];
  let anteriores = [];
  try {
    anteriores = entradas.map(([chave]) => [chave, localStorage.getItem(chave)]);
    entradas.forEach(([chave, valor]) => localStorage.setItem(chave, valor));
    ocultarAvisoPersistencia();
    return true;
  } catch (e) {
    console.warn('[localStorage] Falha ao salvar dados importados:', e);
    try {
      anteriores.forEach(([chave, valor]) => {
        if (valor === null) localStorage.removeItem(chave);
        else localStorage.setItem(chave, valor);
      });
    } catch (e2) { /* rollback também falhou: o aviso abaixo continua valendo */ }
    mostrarAvisoPersistencia(
      '⚠ Não foi possível salvar no navegador (armazenamento cheio ou indisponível). ' +
      'A alteração foi desfeita para não deixar o painel inconsistente. ' +
      'Libere espaço ou limpe dados importados antigos e tente de novo.');
    return false;
  }
}

// Restaura imediatamente ao carregar o script
carregarDadosImportados();

/**
 * Mescla base + importados + overrides por identificador.
 * Overrides vencem (são a atualização mais recente de um registro do
 * data.js); importados vencem a base se houver colisão legada.
 */
function _mesclarRegistros(base, importados, overrides, campoChave) {
  const mapa = new Map();
  const ordem = [];
  const colocar = registro => {
    const chave = String(registro?.[campoChave] ?? '');
    if (!chave) { ordem.push(registro); return; }
    if (!mapa.has(chave)) ordem.push(chave);
    mapa.set(chave, registro);
  };
  (base || []).forEach(colocar);
  (importados || []).forEach(colocar);
  (overrides || []).forEach(colocar);
  return ordem.map(item => typeof item === 'string' ? mapa.get(item) : item);
}
function getAllJira()  { return _mesclarRegistros(_baseJira, _importedJira, _overrideJira, 'ticket'); }
function getAllMulti() { return _mesclarRegistros(_baseMulti, _importedMulti, _overrideMulti, 'protocolo'); }

/**
 * Aplica registros novos/atualizados sem tocar no data.js:
 * registro já importado é substituído; registro da base vira override;
 * registro inédito entra como importado.
 */
function aplicarRegistrosImportados(origem, registros) {
  const ehJira = origem === 'jira';
  const campo = ehJira ? 'ticket' : 'protocolo';
  const base = ehJira ? _baseJira : _baseMulti;
  const importados = ehJira ? _importedJira : _importedMulti;
  const overrides = ehJira ? _overrideJira : _overrideMulti;
  (registros || []).forEach(registro => {
    const chave = String(registro?.[campo] ?? '');
    const idxImportado = importados.findIndex(r => String(r[campo]) === chave);
    const idxOverride = overrides.findIndex(r => String(r[campo]) === chave);
    if (idxImportado >= 0) {
      importados[idxImportado] = registro;
      if (idxOverride >= 0) overrides.splice(idxOverride, 1);
    } else if (idxOverride >= 0 || base.some(r => String(r[campo]) === chave)) {
      if (idxOverride >= 0) overrides[idxOverride] = registro;
      else overrides.push(registro);
    } else {
      importados.push(registro);
    }
  });
}
function obterUltimoLoteImportacao() { return _ultimoLoteImportacao; }
function definirUltimoLoteImportacao(lote) { _ultimoLoteImportacao = lote || null; }

/* ==========================================================
   HELPERS DE DATA
   ========================================================== */

function parseBrDate(str) {
  if (!str || typeof str !== 'string') return null;
  const m = str.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (!m) return null;
  const [, d, mo, y, h = '0', mi = '0'] = m;
  const dt = new Date(+y, +mo - 1, +d, +h, +mi);
  // Rejeita datas inexistentes (ex.: 31/02) em vez de deixar o Date "rolar" o mês.
  if (dt.getFullYear() !== +y || dt.getMonth() !== +mo - 1 || dt.getDate() !== +d ||
      dt.getHours() !== +h || dt.getMinutes() !== +mi) return null;
  return dt;
}

function formatMinutesAsDuration(min) {
  if (min === null || min === undefined || !isFinite(min)) return '—';
  const abs   = Math.round(Math.abs(min));
  const days  = Math.floor(abs / 1440);
  const hours = Math.floor((abs % 1440) / 60);
  const mins  = abs % 60;
  let out = '';
  if (days > 0) out += `${days}d `;
  out += `${hours}h ${mins}min`;
  return out;
}

function calcTempoAtendimentoMin(inicio, fim) {
  const dtI = parseBrDate(inicio);
  const dtF = parseBrDate(fim);
  if (!dtI || !dtF) return null;
  const diff = Math.round((dtF - dtI) / 60000);
  return diff >= 0 ? diff : null;
}

function countBy(arr, keyFn) {
  const map = {};
  arr.forEach(item => {
    const k = keyFn(item);
    map[k] = (map[k] || 0) + 1;
  });
  return map;
}

function sortEntriesDesc(obj) {
  return Object.entries(obj).sort((a, b) => b[1] - a[1]);
}

/* ==========================================================
   HELPERS DE CANVAS
   ========================================================== */

function isMobile() {
  return window.innerWidth <= 640;
}

function setupCanvas(canvas, cssHeight) {
  const dpr    = window.devicePixelRatio || 1;
  const parent = canvas.parentElement;
  const ps     = getComputedStyle(parent);
  const padX   = (parseFloat(ps.paddingLeft) || 0) + (parseFloat(ps.paddingRight) || 0);
  const cssWidth = Math.max(1, parent.clientWidth - padX);
  canvas.style.width  = cssWidth + 'px';
  canvas.style.height = cssHeight + 'px';
  canvas.width  = Math.max(1, Math.round(cssWidth * dpr));
  canvas.height = Math.max(1, Math.round(cssHeight * dpr));
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssWidth, cssHeight);
  return { ctx, width: cssWidth, height: cssHeight };
}

function truncateText(ctx, text, maxWidth) {
  text = String(text ?? '');
  if (maxWidth <= 0) return '';
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out.length > 1 && ctx.measureText(out + '…').width > maxWidth) out = out.slice(0, -1);
  return out + '…';
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, Math.abs(h) / 2, Math.abs(w) / 2);
  ctx.beginPath();
  if (h >= 0) {
    ctx.moveTo(x, y + rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.lineTo(x + w, y + h);
    ctx.lineTo(x, y + h);
    ctx.arcTo(x, y + h, x, y, rr);
  } else {
    ctx.rect(x, y, w, h);
  }
  ctx.closePath();
}

/* ==========================================================
   GRÁFICOS
   ========================================================== */

/** Alternativa textual/lista de um gráfico (teclado e leitor de tela). */
function atualizarAlternativaGrafico(canvasId, items, opcoes) {
  const lista = document.getElementById(`${canvasId}Alternativa`);
  if (!lista) return;
  const total = (items || []).reduce((a, item) => a + (isFinite(item.value) ? item.value : 0), 0);
  lista.textContent = '';
  if (!items || !items.length || total === 0) {
    const li = document.createElement('li');
    li.textContent = 'Sem dados para o período.';
    lista.appendChild(li);
    return;
  }
  items.forEach(item => {
    const li = document.createElement('li');
    const pct = _fmtPctCurto(coberturaPercentual(item.value, total));
    const rotulo = item.ehOutros
      ? `Outros (${item.categorias} categorias): ${item.value} · ${pct}`
      : `${item.label}: ${item.value} · ${pct}`;
    if (opcoes?.onSelect && !item.ehOutros) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'grafico-alternativa-btn';
      btn.textContent = rotulo;
      btn.addEventListener('click', () => opcoes.onSelect(item));
      li.appendChild(btn);
    } else {
      li.textContent = rotulo;
    }
    lista.appendChild(li);
  });
}
function _resumoAcessivelGrafico(titulo, items) {
  const total = (items || []).reduce((a, item) => a + (isFinite(item.value) ? item.value : 0), 0);
  if (!total) return `${titulo}: sem dados para o período.`;
  return `${titulo}: ` + items.map(item =>
    `${item.ehOutros ? `Outros (${item.categorias} categorias)` : item.label} ${item.value} ` +
    `(${_fmtPctCurto(coberturaPercentual(item.value, total))})`).join(', ') + '.';
}

function drawDonutChart(canvasId, segments) {
  const canvas    = document.getElementById(canvasId);
  if (!canvas) return;
  const titulo = canvas.closest('.panel')?.querySelector('h3')?.textContent || 'Gráfico';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', _resumoAcessivelGrafico(titulo, segments));
  atualizarAlternativaGrafico(canvasId, segments);
  const cssHeight = isMobile() ? 150 : 190;
  const { ctx, width, height } = setupCanvas(canvas, cssHeight);
  const total     = segments.reduce((a, s) => a + (isFinite(s.value) ? s.value : 0), 0);

  if (total === 0) {
    ctx.fillStyle = COLORS.mute;
    ctx.font      = `12px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Sem dados para o período', width / 2, height / 2);
    return;
  }

  const radius    = Math.min(height, width * 0.42) / 2 - 4;
  const cx        = radius + 8;
  const cy        = height / 2;
  const lineWidth = radius * 0.42;
  let startAngle  = -Math.PI / 2;

  segments.forEach(seg => {
    const angle = (seg.value / total) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(cx, cy, radius - lineWidth / 2, startAngle, startAngle + angle);
    ctx.strokeStyle = seg.color;
    ctx.lineWidth   = lineWidth;
    ctx.lineCap     = segments.length > 1 ? 'butt' : 'round';
    ctx.stroke();
    startAngle += angle;
  });

  ctx.fillStyle = COLORS.ink;
  ctx.font      = `600 20px ${FONT.replace('Inter', 'Space Grotesk')}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(total), cx, cy - 6);
  ctx.fillStyle = COLORS.mute;
  ctx.font      = `10px ${FONT}`;
  ctx.fillText('total', cx, cy + 12);

  const legendX = cx + radius + 22;
  const rowH    = Math.min(22, (height - 8) / segments.length);
  let y         = (height - rowH * segments.length) / 2 + rowH / 2;
  ctx.textAlign    = 'left';
  ctx.textBaseline = 'middle';

  segments.forEach(seg => {
    ctx.fillStyle = seg.color;
    ctx.beginPath();
    ctx.arc(legendX, y, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = COLORS.ink;
    ctx.font      = `500 11.5px ${FONT}`;
    const pct     = ((seg.value / total) * 100).toFixed(0);
    const label   = truncateText(ctx, seg.label, width - legendX - 46);
    ctx.fillText(label, legendX + 12, y);
    ctx.fillStyle = COLORS.mute;
    ctx.font      = `11px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.fillText(`${seg.value} · ${pct}%`, width - 2, y);
    ctx.textAlign = 'left';
    y += rowH;
  });
}

function drawHBarChart(canvasId, items, color, opcoes) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  const opts = opcoes || {};
  const titulo = canvas.closest('.panel')?.querySelector('h3')?.textContent || 'Gráfico';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', _resumoAcessivelGrafico(titulo, items) +
    (opts.onSelect ? ' Use a lista “Ver dados em lista” para selecionar um item pelo teclado.' : ''));
  atualizarAlternativaGrafico(canvasId, items, opts);

  const panel = canvas.closest('.panel') || canvas.parentElement;
  const total = (items || []).reduce((a, item) => a + (isFinite(item.value) ? item.value : 0), 0);
  const preparar = cssHeight => {
    const dpr = window.devicePixelRatio || 1;
    const ps = getComputedStyle(panel);
    const padX = (parseFloat(ps.paddingLeft) || 0) + (parseFloat(ps.paddingRight) || 0);
    const cssWidth = Math.max(1, panel.clientWidth - padX);
    canvas.style.width = cssWidth + 'px';
    canvas.style.height = cssHeight + 'px';
    canvas.width = Math.max(1, Math.round(cssWidth * dpr));
    canvas.height = Math.max(1, Math.round(cssHeight * dpr));
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);
    return { ctx, cssWidth };
  };

  canvas._hitZones = [];
  canvas.onclick = null;
  canvas.onmousemove = null;
  canvas.onmouseleave = null;
  canvas.style.cursor = '';

  if (!items.length || total === 0) {
    const { ctx, cssWidth } = preparar(40);
    ctx.fillStyle = COLORS.mute;
    ctx.font = `12px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Sem dados para o período', cssWidth / 2, 20);
    return;
  }

  const rowH = isMobile() ? 24 : 26;
  const cssHeight = items.length * rowH + 10;
  const { ctx, cssWidth } = preparar(cssHeight);
  const maxVal = Math.max(1, ...items.map(i => isFinite(i.value) ? i.value : 0));
  const labelW = Math.max(40, Math.min(cssWidth * 0.42, 190));
  const barAreaW = Math.max(10, cssWidth - labelW - 88);
  const barX = labelW;

  ctx.textBaseline = 'middle';
  items.forEach((item, i) => {
    const y = i * rowH + rowH / 2 + 4;
    const barW = Math.max(3, (item.value / maxVal) * barAreaW);
    const pct = _fmtPctCurto(coberturaPercentual(item.value, total));
    const rotuloCompleto = item.ehOutros
      ? `Outros (${item.categorias} categorias)` : String(item.label);
    ctx.fillStyle = COLORS.ink;
    ctx.font = `12px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.fillText(truncateText(ctx, rotuloCompleto, labelW - 10), 0, y);
    roundRect(ctx, barX, y - 7, barW, 14, 5);
    ctx.fillStyle = item.ehOutros ? COLORS.mute : color;
    ctx.fill();
    ctx.fillStyle = COLORS.mute;
    ctx.font = `11px ${FONT}`;
    ctx.fillText(`${item.value} · ${pct}`, barX + barW + 8, y);
    canvas._hitZones.push({
      item,
      x: 0,
      y: i * rowH + 2,
      largura: cssWidth,
      altura: rowH,
      tooltip: `${rotuloCompleto}: ${item.value} (${pct} do período)`
    });
  });

  if (opts.onSelect) {
    const zonaDoEvento = e => {
      const rect = canvas.getBoundingClientRect();
      const escalaX = rect.width ? (canvas.offsetWidth || rect.width) / rect.width : 1;
      const escalaY = rect.height ? (canvas.offsetHeight || rect.height) / rect.height : 1;
      const x = (e.clientX - rect.left) * escalaX;
      const y = (e.clientY - rect.top) * escalaY;
      return canvas._hitZones.find(z =>
        x >= z.x && x <= z.x + z.largura && y >= z.y && y <= z.y + z.altura);
    };
    canvas.onmousemove = e => {
      const zona = zonaDoEvento(e);
      canvas.title = zona ? zona.tooltip : '';
      canvas.style.cursor = zona && !zona.item.ehOutros ? 'pointer' : '';
    };
    canvas.onmouseleave = () => { canvas.title = ''; canvas.style.cursor = ''; };
    canvas.onclick = e => {
      const zona = zonaDoEvento(e);
      if (zona && !zona.item.ehOutros) opts.onSelect(zona.item);
    };
  }
}

function drawVBarChart(canvasId, items) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  const titulo = canvas.closest('.panel')?.querySelector('h3')?.textContent || 'Gráfico';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', _resumoAcessivelGrafico(titulo, items));
  atualizarAlternativaGrafico(canvasId, items);
  const cssHeight = isMobile() ? 150 : 190;
  const { ctx, width, height } = setupCanvas(canvas, cssHeight);

  if (items.length === 0) {
    ctx.fillStyle = COLORS.mute;
    ctx.font      = `12px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Sem dados para o período', width / 2, height / 2);
    return;
  }

  const padBottom = 22, padTop = 22;
  const chartH    = height - padBottom - padTop;
  const maxVal    = Math.max(1, ...items.map(i => isFinite(i.value) ? i.value : 0));
  const gap       = items.length > 6 ? 8 : 18;
  const barW      = Math.max(4, Math.min(46, (width - gap * (items.length + 1)) / items.length));
  const totalBarsW = barW * items.length + gap * (items.length - 1);
  const startX    = (width - totalBarsW) / 2;

  items.forEach((item, i) => {
    const x    = startX + i * (barW + gap);
    const barH = (item.value / maxVal) * chartH;
    const y    = padTop + (chartH - barH);
    roundRect(ctx, x, y, barW, barH, 6);
    ctx.fillStyle = item.color;
    ctx.fill();
    ctx.fillStyle    = COLORS.ink;
    ctx.font         = `600 12px ${FONT}`;
    ctx.textAlign    = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(String(item.value), x + barW / 2, y - 5);
    ctx.fillStyle    = COLORS.mute;
    ctx.font         = `11px ${FONT}`;
    ctx.textBaseline = 'top';
    ctx.fillText(item.label, x + barW / 2, padTop + chartH + 6);
  });
}

/* ==========================================================
   ANIMAÇÃO DE CONTADORES
   ========================================================== */

function animateCounter(elementId, targetValue, duration = 800) {
  const element = document.getElementById(elementId);
  if (!element) return;
  // Sem mudança de valor, não reanima (evita flicker em re-renders redundantes, ex.: resize mobile)
  if (element._counterTarget === String(targetValue) && !element._counterRaf) return;
  element._counterTarget = String(targetValue);
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    element.textContent = targetValue;
    return;
  }
  if (element._counterRaf) cancelAnimationFrame(element._counterRaf);
  const startTime     = performance.now();
  const isFloat       = typeof targetValue === 'string' && targetValue.includes('.');
  const numericTarget = parseFloat(targetValue);

  function animate(currentTime) {
    const elapsed  = currentTime - startTime;
    const progress = Math.min(elapsed / duration, 1);
    const ease     = 1 - (1 - progress) * (1 - progress);
    element.textContent = isFloat
      ? (numericTarget * ease).toFixed(1)
      : Math.floor(numericTarget * ease);
    if (progress < 1) element._counterRaf = requestAnimationFrame(animate);
    else element._counterRaf = null;
  }
  if (!isFinite(numericTarget)) { element.textContent = '—'; return; }
  element._counterRaf = requestAnimationFrame(animate);
}

function animateValueUpdate(elementId, newValue) {
  const el = document.getElementById(elementId);
  if (!el) return;
  if (el._valueAtual === String(newValue)) return; // mesmo valor: nada a atualizar
  el._valueAtual = String(newValue);
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    el.textContent = newValue;
    return;
  }
  const token = (el._valueToken = (el._valueToken || 0) + 1);
  el.style.transition = 'opacity 0.2s ease, transform 0.2s ease';
  el.style.opacity    = '0';
  el.style.transform  = 'translateY(4px)';
  setTimeout(() => {
    if (el._valueToken !== token) return; // atualização mais nova já assumiu
    el.textContent      = newValue;
    el.style.opacity    = '1';
    el.style.transform  = 'translateY(0)';
  }, 200);
}

function animateTableUpdate(tableId, updateFn) {
  const wrap = document.querySelector(`#${tableId}`)?.closest('.table-scroll');
  if (!wrap || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    updateFn();
    return;
  }
  const token = (wrap._tableToken = (wrap._tableToken || 0) + 1);
  wrap.style.opacity = '0';
  setTimeout(() => {
    if (wrap._tableToken !== token) return; // render mais novo já assumiu
    updateFn();
    wrap.style.opacity = '1';
  }, 180);
}

/* ==========================================================
   ESTADO DOS FILTROS DAS TABELAS
   ========================================================== */

let jiraClienteFiltroValue  = 'all';
let jiraTipoFiltroValue     = 'all';
let jiraPrioFiltroValue     = 'all';
let multiClienteFiltroValue = 'all';
let multiMotivoFiltroValue  = 'all';
let multiNotaFiltroValue    = 'all';

/* ==========================================================
   FILTRO DE ORIGEM (Jira / Multi / Todos)
   ========================================================== */

let origemFiltroValue = 'todos';

/* Cross-filter (clique em gráfico/ranking): filtra só as tabelas,
   sem mudar KPIs/gráficos do período. O chip deixa o escopo claro. */
let _crossFiltro = { cliente: null, motivo: null };
const _estadoTabelas = {
  jira:  { pagina: 1, porPagina: 25, campo: 'criado', direcao: 'desc', expandidos: new Set() },
  multi: { pagina: 1, porPagina: 25, campo: 'data',   direcao: 'desc', expandidos: new Set() }
};
function _resetarPaginasTabelas() {
  _estadoTabelas.jira.pagina = 1;
  _estadoTabelas.multi.pagina = 1;
}
function atualizarChipCrossFiltro() {
  const barra = document.getElementById('crossFiltroBar');
  const texto = document.getElementById('crossFiltroTexto');
  if (!barra || !texto) return;
  const partes = [];
  if (_crossFiltro.cliente) {
    partes.push(`cliente “${_crossFiltro.cliente}” nas tabelas Jira e Multi`);
  }
  if (_crossFiltro.motivo) {
    partes.push(`motivo “${_crossFiltro.motivo}” na tabela Multi`);
  }
  barra.hidden = partes.length === 0;
  texto.textContent = partes.length
    ? `Filtro cruzado ativo: ${partes.join(' · ')}. KPIs e gráficos continuam no período selecionado.`
    : '';
}
function aplicarCrossFiltroCliente(nome) {
  _crossFiltro.cliente = nome || null;
  _resetarPaginasTabelas();
  atualizarChipCrossFiltro();
  renderJiraTable(_currentJira, { animar: false });
  renderMultiTable(_currentMulti, { animar: false });
}
function aplicarCrossFiltroMotivo(motivo) {
  _crossFiltro.motivo = motivo || null;
  _estadoTabelas.multi.pagina = 1;
  atualizarChipCrossFiltro();
  renderMultiTable(_currentMulti, { animar: false });
}
function limparCrossFiltro() {
  _crossFiltro = { cliente: null, motivo: null };
  _resetarPaginasTabelas();
  atualizarChipCrossFiltro();
}

function filtrarPorOrigem(jira, multi) {
  if (origemFiltroValue === 'jira')  return { jira, multi: [] };
  if (origemFiltroValue === 'multi') return { jira: [], multi };
  return { jira, multi };
}

function atualizarVisibilidadeOrigem() {
  const grid   = document.querySelector('.grid');
  const kpiRow = document.querySelector('.kpi-row');
  ['origem-jira', 'origem-multi'].forEach(cls => {
    grid.classList.remove(cls);
    kpiRow.classList.remove(cls);
  });
  if (origemFiltroValue === 'jira') {
    grid.classList.add('origem-jira');
    kpiRow.classList.add('origem-jira');
  } else if (origemFiltroValue === 'multi') {
    grid.classList.add('origem-multi');
    kpiRow.classList.add('origem-multi');
  }
}

/* ==========================================================
   FUNÇÃO CENTRAL: renderDashboard
   ========================================================== */

function renderDashboard(jira, multi) {

  /* ---- KPIs ----
     Regras de origem:
     • kpiJiraSlaMedio  → campo sla (minutos) dos registros Jira; nunca usa Multi
     • statTempoMedio   → diferença data/dataFinalizacao dos registros Multi; nunca usa Jira
     • kpiMultiNota     → campo avaliacao dos registros Multi exclusivamente; nunca usa Jira
     Todos os cálculos ignoram valores null/undefined/inválidos (não convertem para zero).
  ----------------------------------------------------------------- */

  const jiraConcluidos = jira.filter(t => t.status === 'Concluido');

  /* --- SLA Jira: média do campo sla (minutos) — apenas registros com sla numérico >= 0 --- */
  const jiraSlaValidos  = jira.filter(t => typeof t.sla === 'number' && t.sla >= 0);
  const jiraSlaMedioMin = jiraSlaValidos.length
    ? jiraSlaValidos.reduce((a, t) => a + t.sla, 0) / jiraSlaValidos.length
    : null;

  /* --- Tempo médio Multi: diferença dataFinalizacao − data (minutos) — apenas Multi --- */
  const multiTemposValidos = multi
    .map(m => calcTempoAtendimentoMin(m.data, m.dataFinalizacao))
    .filter(v => v !== null && v >= 0);
  const tempoMedioMultiMin = multiTemposValidos.length
    ? multiTemposValidos.reduce((a, b) => a + b, 0) / multiTemposValidos.length
    : null;

  /* --- Nota média: exclusivamente do Multi; ignora completamente o array jira --- */
  const multiComNota = multi.filter(
    m => m.avaliacao !== null && m.avaliacao !== undefined && !isNaN(m.avaliacao)
  );
  const notaMedia = multiComNota.length
    ? multiComNota.reduce((a, b) => a + b.avaliacao, 0) / multiComNota.length
    : null;  // null → exibe '—', nunca um valor fictício

  /* --- Atualiza elementos com animação --- */
  // kpiMultiNota: nota média Multi (nunca exibe valor quando não há notas válidas)
  animateValueUpdate('kpiMultiNota', notaMedia !== null ? notaMedia.toFixed(1) : '—');
  const notaConfianca = document.getElementById('kpiNotaConfianca');
  if (notaConfianca) {
    notaConfianca.textContent = multi.length
      ? `${multiComNota.length} de ${multi.length} avaliados (${_fmtPctCurto(coberturaPercentual(multiComNota.length, multi.length))})` +
        (multiComNota.length > 0 && multiComNota.length < 10 ? ' · amostra pequena' : '')
      : 'sem atendimentos no período';
  }

  // kpiJiraSlaMedio: SLA médio Jira (oculto pelo CSS quando origem=Multi)
  animateValueUpdate('kpiJiraSlaMedio', jiraSlaValidos.length
    ? formatMinutesAsDuration(Math.round(jiraSlaMedioMin))
    : '—');

  // statTempoMedio: tempo médio Multi
  animateValueUpdate('statTempoMedio', formatMinutesAsDuration(tempoMedioMultiMin));

  // statNotaMin: menor nota válida do Multi
  animateValueUpdate('statNotaMin', multiComNota.length
    ? Math.min(...multiComNota.map(m => m.avaliacao)).toFixed(0)
    : '—');

  /* --- Contadores numéricos animados --- */
  animateCounter('kpiJiraTotal',        jira.length,           900);
  animateCounter('kpiJiraConcluido',    jiraConcluidos.length, 900);
  animateCounter('kpiMultiTotal',       multi.length,          900);
  animateCounter('statTotalAvaliacoes', multiComNota.length,   900);
  animateCounter('statNota10', multiComNota.filter(m => m.avaliacao === 10).length, 900);

  /* ---- Gráficos ---- */
  const statusColorMap = {
    'Concluido':       COLORS.teal,
    'Aguarda Externo': COLORS.blue,
    'Aguarda Dev':     COLORS.amber,
    'Cancelado':       COLORS.rose,
    'Em Análise':      COLORS.amber
  };
  const statusCounts   = sortEntriesDesc(countBy(jira, t => t.status));
  const statusSegments = statusCounts.map(([label, value]) => ({
    label, value, color: statusColorMap[label] || COLORS.mute
  }));

  const classeColorMap = { A: COLORS.rose, B: COLORS.amber, C: COLORS.mute };
  const classeCounts   = sortEntriesDesc(countBy(jira, t => t.classe));
  const classeSegments = classeCounts.map(([label, value]) => ({
    label: `Classe ${label}`, value, color: classeColorMap[label] || COLORS.mute
  }));

  const clienteItems = topNComOutros(sortEntriesDesc(countBy(jira, t => t.cliente))
    .map(([label, value]) => ({ label, value })), 10);

  const motivoItems = topNComOutros(sortEntriesDesc(countBy(multi, m => m.motivo))
    .map(([label, value]) => ({ label, value })), 10);

  const notaCounts = countBy(multiComNota, m => m.avaliacao.toFixed(0));
  const notaItems  = Object.keys(notaCounts).sort((a, b) => a - b).map(n => ({
    label: `Nota ${n}`,
    value: notaCounts[n],
    color: +n >= 9 ? COLORS.teal : COLORS.rose
  }));

  drawDonutChart('statusChart', statusSegments);
  drawDonutChart('classeChart', classeSegments);
  drawHBarChart('clienteChart', clienteItems, COLORS.amber, {
    onSelect: item => {
      aplicarCrossFiltroCliente(item.label);
      if (typeof abrirFichaCliente === 'function') abrirFichaCliente(item.label);
    }
  });
  drawHBarChart('motivoChart', motivoItems, COLORS.blue, {
    onSelect: item => aplicarCrossFiltroMotivo(item.label)
  });
  drawVBarChart('notaChart',    notaItems);

  /* ---- Tabelas ---- */
  rebuildJiraFilters(jira);
  renderJiraTable(jira);
  rebuildMultiFilters(multi);
  renderMultiTable(multi);
}

/* ==========================================================
   TABELA JIRA
   ========================================================== */

function statusPillClass(status) {
  switch (status) {
    case 'Concluido':  return 'pill-concluido';
    case 'Cancelado':  return 'pill-cancelado';
    case 'Em Análise': return 'pill-analise';
    default:           return 'pill-andamento';
  }
}
function classePillClass(classe) {
  return classe === 'A' ? 'pill-a' : classe === 'B' ? 'pill-b' : 'pill-c';
}

function _listaJiraFiltrada(jiraFiltrado) {
  let lista = (jiraFiltrado || []).slice();
  if (jiraClienteFiltroValue !== 'all') lista = lista.filter(t => t.cliente === jiraClienteFiltroValue);
  if (jiraTipoFiltroValue    !== 'all') lista = lista.filter(t => t.tipo    === jiraTipoFiltroValue);
  if (jiraPrioFiltroValue    !== 'all') lista = lista.filter(t => t.classe  === jiraPrioFiltroValue);
  if (_crossFiltro.cliente) {
    const alvo = _normNome(_crossFiltro.cliente);
    lista = lista.filter(t => _normNome(t.cliente) === alvo);
  }
  return ordenarRegistrosTabela(lista, _estadoTabelas.jira.campo, _estadoTabelas.jira.direcao);
}
function _listaMultiFiltrada(multiFiltrado) {
  let lista = (multiFiltrado || []).slice();
  if (multiClienteFiltroValue !== 'all') lista = lista.filter(m => extrairClienteMulti(m.nome) === multiClienteFiltroValue);
  if (multiMotivoFiltroValue  !== 'all') lista = lista.filter(m => m.motivo === multiMotivoFiltroValue);
  if (multiNotaFiltroValue    !== 'all') {
    if (multiNotaFiltroValue === 'sem-nota') {
      lista = lista.filter(m => m.avaliacao === null || m.avaliacao === undefined);
    } else {
      lista = lista.filter(m => m.avaliacao !== null && m.avaliacao !== undefined &&
        m.avaliacao.toString() === multiNotaFiltroValue);
    }
  }
  if (_crossFiltro.cliente) {
    const alvo = _normNome(_crossFiltro.cliente);
    lista = lista.filter(m => _normNome(extrairClienteMulti(m.nome)) === alvo);
  }
  if (_crossFiltro.motivo) lista = lista.filter(m => m.motivo === _crossFiltro.motivo);
  return ordenarRegistrosTabela(lista, _estadoTabelas.multi.campo, _estadoTabelas.multi.direcao);
}

function _atualizarControlesTabela(origem, paginaInfo) {
  const prefixo = origem === 'jira' ? 'jira' : 'multi';
  const contador = document.getElementById(`${prefixo}TabelaContador`);
  const anterior = document.getElementById(`${prefixo}PaginaAnterior`);
  const proxima = document.getElementById(`${prefixo}PaginaProxima`);
  const info = document.getElementById(`${prefixo}PaginaInfo`);
  const seletor = document.getElementById(`${prefixo}PorPagina`);
  if (contador) {
    contador.textContent = paginaInfo.total
      ? `Mostrando ${paginaInfo.inicio}–${paginaInfo.fim} de ${paginaInfo.total}`
      : 'Mostrando 0 de 0';
  }
  if (info) info.textContent = `Página ${paginaInfo.pagina} de ${paginaInfo.totalPaginas}`;
  if (anterior) anterior.disabled = paginaInfo.pagina <= 1;
  if (proxima) proxima.disabled = paginaInfo.pagina >= paginaInfo.totalPaginas;
  if (seletor) seletor.value = String(paginaInfo.porPagina);
  _atualizarIndicadoresOrdenacao(origem);
}
function _atualizarIndicadoresOrdenacao(origem) {
  const tabela = document.getElementById(origem === 'jira' ? 'jiraTable' : 'multiTable');
  if (!tabela) return;
  const estado = _estadoTabelas[origem];
  tabela.querySelectorAll('th[data-sort]').forEach(th => {
    const ativo = th.dataset.sort === estado.campo;
    th.setAttribute('aria-sort', ativo
      ? (estado.direcao === 'asc' ? 'ascending' : 'descending') : 'none');
    const indicador = th.querySelector('.sort-indicador');
    if (indicador) indicador.textContent = ativo ? (estado.direcao === 'asc' ? ' ↑' : ' ↓') : ' ↕';
  });
}
function _criarDetalheRegistro(origem, registro, colunas) {
  const tr = document.createElement('tr');
  tr.className = 'linha-detalhe';
  const td = document.createElement('td');
  td.colSpan = colunas;
  const dl = document.createElement('dl');
  dl.className = 'registro-detalhe';
  const adicionar = (rotulo, valor) => {
    const dt = document.createElement('dt'); dt.textContent = rotulo;
    const dd = document.createElement('dd');
    dd.textContent = valor === null || valor === undefined || valor === '' ? '—' : String(valor);
    dl.append(dt, dd);
  };
  if (origem === 'jira') {
    adicionar('Ticket', registro.ticket);
    adicionar('Título', registro.titulo);
    adicionar('Cliente', registro.cliente);
    adicionar('Tipo', registro.tipo);
    adicionar('Status', registro.status);
    adicionar('Classe', registro.classe);
    adicionar('Criado', registro.criado);
    adicionar('Limite', registro.limite);
    adicionar('Tempo', registro.tempo);
    adicionar('SLA', typeof registro.sla === 'number' ? formatMinutesAsDuration(registro.sla) : 'sem SLA');
  } else {
    const duracao = calcTempoAtendimentoMin(registro.data, registro.dataFinalizacao);
    adicionar('Protocolo', registro.protocolo);
    adicionar('Cliente / contato', registro.nome);
    adicionar('Motivo', registro.motivo);
    adicionar('Início', registro.data);
    adicionar('Finalização', registro.dataFinalizacao);
    adicionar('Duração', duracao === null ? 'não calculável' : formatMinutesAsDuration(duracao));
    adicionar('Avaliação', typeof registro.avaliacao === 'number'
      ? registro.avaliacao.toFixed(1).replace('.', ',') : 'sem avaliação');
  }
  td.appendChild(dl);
  tr.appendChild(td);
  return tr;
}
function _botaoExpandir(origem, id, expandido) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn-expandir-registro';
  btn.textContent = expandido ? '▾' : '▸';
  btn.setAttribute('aria-expanded', expandido ? 'true' : 'false');
  btn.setAttribute('aria-label', `${expandido ? 'Ocultar' : 'Ver'} detalhes de ${id}`);
  btn.addEventListener('click', () => {
    const estado = _estadoTabelas[origem];
    const chave = String(id);
    if (estado.expandidos.has(chave)) estado.expandidos.delete(chave);
    else estado.expandidos.add(chave);
    if (origem === 'jira') renderJiraTable(_currentJira, { animar: false });
    else renderMultiTable(_currentMulti, { animar: false });
    document.querySelector(
      `#${origem === 'jira' ? 'jiraTable' : 'multiTable'} tr[data-registro-id="${CSS.escape(chave)}"] .btn-expandir-registro`
    )?.focus();
  });
  return btn;
}

/** Ajusta a página para o registro ficar visível (busca/SLA). */
function prepararPaginaRegistro(origem, id) {
  const lista = origem === 'jira' ? _listaJiraFiltrada(_currentJira) : _listaMultiFiltrada(_currentMulti);
  const campo = origem === 'jira' ? 'ticket' : 'protocolo';
  const indice = lista.findIndex(r => String(r[campo]) === String(id));
  if (indice < 0) return false;
  const estado = _estadoTabelas[origem];
  estado.pagina = Math.floor(indice / estado.porPagina) + 1;
  estado.expandidos.add(String(id));
  if (origem === 'jira') renderJiraTable(_currentJira, { animar: false });
  else renderMultiTable(_currentMulti, { animar: false });
  return true;
}

function renderJiraTable(jiraFiltrado, opcoes) {
  const desenhar = () => {
    const tbody = document.querySelector('#jiraTable tbody');
    if (!tbody) return;
    tbody.innerHTML = '';
    const lista = _listaJiraFiltrada(jiraFiltrado);
    const estado = _estadoTabelas.jira;
    const pagina = paginarLista(lista, estado.pagina, estado.porPagina);
    estado.pagina = pagina.pagina;
    _atualizarControlesTabela('jira', pagina);

    if (!pagina.total) {
      const tr = document.createElement('tr');
      tr.innerHTML = '<td colspan="7" class="tabela-vazia">Sem registros para o período/filtros selecionados</td>';
      tbody.appendChild(tr);
      return;
    }
    pagina.itens.forEach((t, index) => {
      const expandido = estado.expandidos.has(String(t.ticket));
      const tr = document.createElement('tr');
      tr.style.animationDelay = `${Math.min(index, 12) * 0.03}s`;
      tr.className = 'table-row-animate';
      tr.dataset.registroId = t.ticket;
      tr.innerHTML = `
        <td class="mono celula-id"></td>
        <td class="titulo-cell">${escapeHtml(t.titulo)}</td>
        <td>${escapeHtml(t.tipo)}</td>
        <td>${escapeHtml(t.cliente)}</td>
        <td><span class="pill ${statusPillClass(t.status)}">${escapeHtml(t.status)}</span></td>
        <td><span class="pill ${classePillClass(t.classe)}">${escapeHtml(t.classe)}</span></td>
        <td class="mono">${escapeHtml(t.tempo)}</td>
      `;
      const celulaId = tr.querySelector('.celula-id');
      celulaId.append(_botaoExpandir('jira', t.ticket, expandido),
        document.createTextNode(String(t.ticket ?? '')));
      tbody.appendChild(tr);
      if (expandido) tbody.appendChild(_criarDetalheRegistro('jira', t, 7));
    });
  };
  if (opcoes && opcoes.animar === false) desenhar();
  else animateTableUpdate('jiraTable', desenhar);
}

function rebuildJiraFilters(jiraFiltrado) {
  const clientes = [...new Set(jiraFiltrado.map(t => t.cliente))].sort((a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'pt-BR'));
  const tipos    = [...new Set(jiraFiltrado.map(t => t.tipo))].sort((a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'pt-BR'));
  const prios    = [...new Set(jiraFiltrado.map(t => t.classe))].sort((a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'pt-BR'));

  const buildSelect = (id, optionsArr, labelFn) => {
    const sel    = document.getElementById(id);
    const prevVal = sel.value;
    sel.innerHTML = '';
    const all = document.createElement('option');
    all.value = 'all';
    all.textContent = sel.dataset.placeholder || 'Todos';
    sel.appendChild(all);
    optionsArr.forEach(v => {
      const opt = document.createElement('option');
      opt.value = v;
      opt.textContent = labelFn ? labelFn(v) : v;
      sel.appendChild(opt);
    });
    sel.value = optionsArr.includes(prevVal) ? prevVal : 'all';
  };

  buildSelect('jiraClienteFiltro', clientes);
  buildSelect('jiraTipoFiltro',    tipos);
  buildSelect('jiraPrioFiltro',    prios, v => `Prioridade ${v}`);

  jiraClienteFiltroValue = document.getElementById('jiraClienteFiltro').value;
  jiraTipoFiltroValue    = document.getElementById('jiraTipoFiltro').value;
  jiraPrioFiltroValue    = document.getElementById('jiraPrioFiltro').value;
}

/* ==========================================================
   TABELA MULTI360
   ========================================================== */

function extrairClienteMulti(nome) {
  if (!nome) return 'Não identificado';
  const partes = nome.split(/\s*-\s*/);
  return partes[0].trim() || 'Não identificado';
}

function renderMultiTable(multiFiltrado, opcoes) {
  const desenhar = () => {
    const tbody = document.querySelector('#multiTable tbody');
    if (!tbody) return;
    tbody.innerHTML = '';
    const lista = _listaMultiFiltrada(multiFiltrado);
    const estado = _estadoTabelas.multi;
    const pagina = paginarLista(lista, estado.pagina, estado.porPagina);
    estado.pagina = pagina.pagina;
    _atualizarControlesTabela('multi', pagina);

    if (!pagina.total) {
      const tr = document.createElement('tr');
      tr.innerHTML = '<td colspan="5" class="tabela-vazia">Sem registros para o período/filtros selecionados</td>';
      tbody.appendChild(tr);
      return;
    }
    pagina.itens.forEach((m, index) => {
      const expandido = estado.expandidos.has(String(m.protocolo));
      const tr = document.createElement('tr');
      tr.style.animationDelay = `${Math.min(index, 12) * 0.03}s`;
      tr.className = 'table-row-animate';
      tr.dataset.registroId = m.protocolo;
      let notaHtml = '<span class="nota-vazia">—</span>';
      if (typeof m.avaliacao === 'number' && isFinite(m.avaliacao)) {
        notaHtml = `<span class="${m.avaliacao >= 9 ? 'nota-alta' : 'nota-baixa'}">${m.avaliacao.toFixed(1)}</span>`;
      }
      tr.innerHTML = `
        <td class="mono celula-id"></td>
        <td>${m.nome ? escapeHtml(m.nome) : '<span class="texto-suave">—</span>'}</td>
        <td>${escapeHtml(m.motivo)}</td>
        <td class="mono">${escapeHtml(m.data)}</td>
        <td>${notaHtml}</td>
      `;
      const celulaId = tr.querySelector('.celula-id');
      celulaId.append(_botaoExpandir('multi', m.protocolo, expandido),
        document.createTextNode(String(m.protocolo ?? '')));
      tbody.appendChild(tr);
      if (expandido) tbody.appendChild(_criarDetalheRegistro('multi', m, 5));
    });
  };
  if (opcoes && opcoes.animar === false) desenhar();
  else animateTableUpdate('multiTable', desenhar);
}

function rebuildMultiFilters(multiFiltrado) {
  const clientes   = [...new Set(multiFiltrado.map(m => extrairClienteMulti(m.nome)))].sort((a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'pt-BR'));
  const motivos    = [...new Set(multiFiltrado.map(m => m.motivo))].sort((a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'pt-BR'));
  const notasRaw   = multiFiltrado.map(m => m.avaliacao);
  const notasSet   = new Set();
  notasRaw.forEach(n => notasSet.add(n === null || n === undefined ? 'sem-nota' : n.toString()));
  const notasUnique = ['sem-nota', ...Array.from(notasSet).filter(n => n !== 'sem-nota').sort((a, b) => parseFloat(b) - parseFloat(a))];

  const buildSelect = (id, optionsArr, labelFn) => {
    const sel     = document.getElementById(id);
    const prevVal = sel.value;
    sel.innerHTML = '';
    const all = document.createElement('option');
    all.value = 'all';
    all.textContent = sel.dataset.placeholder || 'Todos';
    sel.appendChild(all);
    optionsArr.forEach(v => {
      const opt = document.createElement('option');
      opt.value = v;
      opt.textContent = labelFn ? labelFn(v) : v;
      sel.appendChild(opt);
    });
    sel.value = optionsArr.includes(prevVal) ? prevVal : 'all';
  };

  buildSelect('multiClienteFiltro', clientes);
  buildSelect('multiMotivoFiltro',  motivos);
  buildSelect('multiNotaFiltro', notasUnique, v => v === 'sem-nota' ? 'Sem nota' : `Nota ${v}`);

  multiClienteFiltroValue = document.getElementById('multiClienteFiltro').value;
  multiMotivoFiltroValue  = document.getElementById('multiMotivoFiltro').value;
  multiNotaFiltroValue    = document.getElementById('multiNotaFiltro').value;
}

/* ==========================================================
   LISTENERS DAS TABELAS
   ========================================================== */

let _currentJira  = getAllJira();
let _currentMulti = getAllMulti();

function _aoMudarFiltroTabela(origem) {
  _estadoTabelas[origem].pagina = 1;
  if (origem === 'jira') renderJiraTable(_currentJira, { animar: false });
  else renderMultiTable(_currentMulti, { animar: false });
}
document.getElementById('jiraClienteFiltro').addEventListener('change', e => {
  jiraClienteFiltroValue = e.target.value;
  if (_crossFiltro.cliente) { _crossFiltro.cliente = null; atualizarChipCrossFiltro(); }
  _aoMudarFiltroTabela('jira');
});
document.getElementById('jiraTipoFiltro').addEventListener('change', e => {
  jiraTipoFiltroValue = e.target.value;
  _aoMudarFiltroTabela('jira');
});
document.getElementById('jiraPrioFiltro').addEventListener('change', e => {
  jiraPrioFiltroValue = e.target.value;
  _aoMudarFiltroTabela('jira');
});
document.getElementById('multiClienteFiltro').addEventListener('change', e => {
  multiClienteFiltroValue = e.target.value;
  if (_crossFiltro.cliente) { _crossFiltro.cliente = null; atualizarChipCrossFiltro(); }
  _aoMudarFiltroTabela('multi');
});
document.getElementById('multiMotivoFiltro').addEventListener('change', e => {
  multiMotivoFiltroValue = e.target.value;
  if (_crossFiltro.motivo) { _crossFiltro.motivo = null; atualizarChipCrossFiltro(); }
  _aoMudarFiltroTabela('multi');
});
document.getElementById('multiNotaFiltro').addEventListener('change', e => {
  multiNotaFiltroValue = e.target.value;
  _aoMudarFiltroTabela('multi');
});
document.getElementById('btnLimparCrossFiltro')?.addEventListener('click', () => {
  limparCrossFiltro();
  renderJiraTable(_currentJira, { animar: false });
  renderMultiTable(_currentMulti, { animar: false });
});

/* Cabeçalhos ordenáveis + controles de paginação */
function _configurarTabela(origem) {
  const tabela = document.getElementById(origem === 'jira' ? 'jiraTable' : 'multiTable');
  if (!tabela) return;
  tabela.querySelectorAll('th[data-sort]').forEach(th => {
    const rotulo = th.textContent.trim();
    th.textContent = '';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sort-btn';
    btn.setAttribute('aria-label', `Ordenar por ${rotulo}`);
    const texto = document.createElement('span');
    texto.textContent = rotulo;
    const indicador = document.createElement('span');
    indicador.className = 'sort-indicador';
    indicador.setAttribute('aria-hidden', 'true');
    indicador.textContent = ' ↕';
    btn.append(texto, indicador);
    btn.addEventListener('click', () => {
      const estado = _estadoTabelas[origem];
      if (estado.campo === th.dataset.sort) {
        estado.direcao = estado.direcao === 'asc' ? 'desc' : 'asc';
      } else {
        estado.campo = th.dataset.sort;
        estado.direcao = ['criado', 'data', 'tempo', 'avaliacao'].includes(estado.campo) ? 'desc' : 'asc';
      }
      estado.pagina = 1;
      if (origem === 'jira') renderJiraTable(_currentJira, { animar: false });
      else renderMultiTable(_currentMulti, { animar: false });
    });
    th.appendChild(btn);
  });
  const prefixo = origem;
  document.getElementById(`${prefixo}PorPagina`)?.addEventListener('change', e => {
    _estadoTabelas[origem].porPagina = parseInt(e.target.value, 10) || 25;
    _estadoTabelas[origem].pagina = 1;
    if (origem === 'jira') renderJiraTable(_currentJira, { animar: false });
    else renderMultiTable(_currentMulti, { animar: false });
  });
  document.getElementById(`${prefixo}PaginaAnterior`)?.addEventListener('click', () => {
    _estadoTabelas[origem].pagina = Math.max(1, _estadoTabelas[origem].pagina - 1);
    if (origem === 'jira') renderJiraTable(_currentJira, { animar: false });
    else renderMultiTable(_currentMulti, { animar: false });
  });
  document.getElementById(`${prefixo}PaginaProxima`)?.addEventListener('click', () => {
    _estadoTabelas[origem].pagina += 1;
    if (origem === 'jira') renderJiraTable(_currentJira, { animar: false });
    else renderMultiTable(_currentMulti, { animar: false });
  });
  _atualizarIndicadoresOrdenacao(origem);
}
_configurarTabela('jira');
_configurarTabela('multi');
atualizarChipCrossFiltro();

/* ==========================================================
   FILTRO DE PERÍODO
   ========================================================== */

function getMesesDisponiveis() {
  const set = new Set();
  [...getAllJira().map(r => r.criado), ...getAllMulti().map(r => r.data)].forEach(str => {
    const m = str && str.match(/(\d{2})\/(\d{2})\/(\d{4})/);
    if (m && +m[2] >= 1 && +m[2] <= 12) set.add(`${m[3]}-${m[2]}`);
  });
  return Array.from(set).sort();
}

const MESES_LABEL = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];

function labelMes(anoMes) {
  const [y, mo] = String(anoMes || '').split('-');
  return MESES_LABEL[+mo - 1] ? `${MESES_LABEL[+mo - 1]} ${y}` : '—';
}

/** Popula um <select> com os meses disponíveis, preservando seleção atual. */
function popularSelectMeses(selectId, valorPadrao) {
  const sel    = document.getElementById(selectId);
  if (!sel) return;
  const prevVal = sel.value;
  sel.innerHTML = '';
  getMesesDisponiveis().forEach(am => {
    const opt = document.createElement('option');
    opt.value = am;
    opt.textContent = labelMes(am);
    sel.appendChild(opt);
  });
  if (prevVal && [...sel.options].some(o => o.value === prevVal)) {
    sel.value = prevVal;
  } else if (valorPadrao && [...sel.options].some(o => o.value === valorPadrao)) {
    sel.value = valorPadrao;
  } else if (sel.options.length > 0) {
    sel.value = sel.options[sel.options.length - 1].value;
  }
}

const mesesDisp = getMesesDisponiveis();

// Popula o select de mês principal
popularSelectMeses('periodoMes', mesesDisp[mesesDisp.length - 1]);

/** Popula o select de meses de referência na importação (inclui opção automática). */
function popularImportMeses() {
  const sel = document.getElementById('importMesRef');
  if (!sel) return;
  const prevVal = sel.value;
  // Limpa e mantém a opção automática
  while (sel.options.length > 1) sel.remove(1);
  getMesesDisponiveis().forEach(am => {
    const opt = document.createElement('option');
    opt.value = am;
    opt.textContent = labelMes(am);
    sel.appendChild(opt);
  });
  if (prevVal && [...sel.options].some(o => o.value === prevVal)) {
    sel.value = prevVal;
  }
}
popularImportMeses();

/* ---- Filtragem por período ---- */
function filtrarPorPeriodo(modo, jiraBase, multiBase) {
  const jd = jiraBase  || getAllJira();
  const md = multiBase || getAllMulti();

  if (modo === 'todos') return { jira: jd, multi: md };

  if (modo === 'mes') {
    const val = document.getElementById('periodoMes').value;
    if (!val) return { jira: jd, multi: md };
    const [y, mo] = val.split('-').map(Number);
    return {
      jira:  jd.filter(r => { const d = parseBrDate(r.criado); return d && d.getFullYear() === y && (d.getMonth() + 1) === mo; }),
      multi: md.filter(r => { const d = parseBrDate(r.data);   return d && d.getFullYear() === y && (d.getMonth() + 1) === mo; })
    };
  }

  if (modo === 'intervalo') {
    const dtIniStr = document.getElementById('periodoInicio').value;
    const dtFimStr = document.getElementById('periodoFim').value;
    if (!dtIniStr || !dtFimStr) return { jira: jd, multi: md };
    const [yi, mi, di] = dtIniStr.split('-').map(Number);
    const [yf, mf, df] = dtFimStr.split('-').map(Number);
    const dtIni = new Date(yi, mi - 1, di, 0, 0, 0);
    const dtFim = new Date(yf, mf - 1, df, 23, 59, 59);
    return {
      jira:  jd.filter(r => { const d = parseBrDate(r.criado); return d && d >= dtIni && d <= dtFim; }),
      multi: md.filter(r => { const d = parseBrDate(r.data);   return d && d >= dtIni && d <= dtFim; })
    };
  }
  return { jira: jd, multi: md };
}

function aplicarFiltro() {
  const modo       = document.querySelector('input[name="periodoModo"]:checked').value;
  const porPeriodo = filtrarPorPeriodo(modo);
  const { jira, multi } = filtrarPorOrigem(porPeriodo.jira, porPeriodo.multi);

  _currentJira  = jira;
  _currentMulti = multi;

  jiraClienteFiltroValue  = 'all';
  jiraTipoFiltroValue     = 'all';
  jiraPrioFiltroValue     = 'all';
  multiClienteFiltroValue = 'all';
  multiMotivoFiltroValue  = 'all';
  multiNotaFiltroValue    = 'all';
  limparCrossFiltro();
  _estadoTabelas.jira.expandidos.clear();
  _estadoTabelas.multi.expandidos.clear();

  atualizarVisibilidadeOrigem();
  atualizarFooter(modo);
  renderDashboard(jira, multi);
}

function atualizarFooter(modo) {
  const footer = document.querySelector('.footer span');
  const topbar = document.getElementById('topbarPeriodo');
  let label    = '';

  if (modo === 'todos') {
    label = 'Todo o período';
    if (footer) footer.textContent = 'Painel gerado a partir de todos os registros disponíveis';
  } else if (modo === 'mes') {
    const val = document.getElementById('periodoMes').value;
    label = labelMes(val);
    if (footer) footer.textContent = `Painel gerado a partir dos indicadores de ${label}`;
  } else if (modo === 'intervalo') {
    const ini = document.getElementById('periodoInicio').value;
    const fim = document.getElementById('periodoFim').value;
    if (ini && fim) {
      const fmt = s => s.split('-').reverse().join('/');
      label = `${fmt(ini)} – ${fmt(fim)}`;
      if (footer) footer.textContent = `Painel gerado a partir dos indicadores de ${fmt(ini)} a ${fmt(fim)}`;
    }
  }
  if (topbar) animateValueUpdate('topbarPeriodo', label);
}

function atualizarModoFiltro() {
  const modo = document.querySelector('input[name="periodoModo"]:checked').value;
  document.getElementById('filtroMesWrap').style.display       = modo === 'mes'       ? 'flex' : 'none';
  document.getElementById('filtroIntervaloWrap').style.display = modo === 'intervalo' ? 'flex' : 'none';
  // Intervalo usa coluna — garante direção correta quando exibido
  if (modo === 'intervalo') {
    document.getElementById('filtroIntervaloWrap').style.flexDirection = 'column';
  }
}

document.querySelectorAll('input[name="periodoModo"]').forEach(radio => {
  radio.addEventListener('change', () => {
    atualizarModoFiltro();
    const modo = radio.value;
    if (modo === 'mes' || modo === 'todos') aplicarFiltro();
  });
});

document.getElementById('periodoMes').addEventListener('change', () => aplicarFiltro());

document.querySelectorAll('input[name="origemModo"]').forEach(radio => {
  radio.addEventListener('change', () => {
    origemFiltroValue = radio.value;
    aplicarFiltro();
  });
});

document.getElementById('periodoInicio').addEventListener('change', validarEAplicarIntervalo);
document.getElementById('periodoFim').addEventListener('change',    validarEAplicarIntervalo);

function validarEAplicarIntervalo() {
  const ini = document.getElementById('periodoInicio').value;
  const fim = document.getElementById('periodoFim').value;
  const err = document.getElementById('periodoErro');
  if (!ini || !fim) return;
  if (ini > fim) {
    err.textContent = 'A data inicial não pode ser posterior à data final.';
    err.style.display = 'block';
    return;
  }
  err.style.display = 'none';
  aplicarFiltro();
}

document.getElementById('btnAplicarFiltro').addEventListener('click', () => {
  const ini  = document.getElementById('periodoInicio').value;
  const fim  = document.getElementById('periodoFim').value;
  const err  = document.getElementById('periodoErro');
  const modo = document.querySelector('input[name="periodoModo"]:checked').value;
  if (modo === 'intervalo') {
    if (!ini || !fim) { err.textContent = 'Informe as duas datas para filtrar por intervalo.'; err.style.display = 'block'; return; }
    if (ini > fim)    { err.textContent = 'A data inicial não pode ser posterior à data final.'; err.style.display = 'block'; return; }
    err.style.display = 'none';
  }
  aplicarFiltro();
});

/* ==========================================================
   BARRA LATERAL — controle de abertura / fechamento
   ========================================================== */

const sidebar         = document.getElementById('sidebar');
const sidebarToggle   = document.getElementById('sidebarToggle');
const sidebarClose    = document.getElementById('sidebarClose');
const sidebarOverlay  = document.getElementById('sidebarOverlay');

let sidebarOpen = true; // começa aberta em desktop

function setSidebarState(open) {
  sidebarOpen = open;
  if (open) {
    sidebar.classList.remove('is-collapsed');
    sidebarOverlay.classList.add('is-visible');
    sidebarToggle.classList.add('is-active');
    sidebarToggle.setAttribute('aria-expanded', 'true');
    sidebar.removeAttribute('aria-hidden');
    sidebar.inert = false;
    document.body.classList.toggle('sidebar-open-mobile', window.innerWidth <= 900);
    // Em desktop, não mostra overlay
    if (window.innerWidth > 900) {
      sidebarOverlay.classList.remove('is-visible');
      document.body.classList.remove('sidebar-open-mobile');
    } else if (sidebarOpen) {
      sidebarOverlay.classList.add('is-visible');
      document.body.classList.add('sidebar-open-mobile');
    }
  } else {
    sidebar.classList.add('is-collapsed');
    sidebarOverlay.classList.remove('is-visible');
    sidebarToggle.classList.remove('is-active');
    sidebarToggle.setAttribute('aria-expanded', 'false');
    sidebar.setAttribute('aria-hidden', 'true');
    sidebar.inert = true;
    document.body.classList.remove('sidebar-open-mobile');
  }
  // Redesenha os gráficos após a transição (sidebar muda a largura do conteúdo)
  setTimeout(() => renderDashboard(_currentJira, _currentMulti), 340);
}

sidebarToggle.addEventListener('click', () => setSidebarState(!sidebarOpen));
sidebarClose.addEventListener('click',  () => setSidebarState(false));
sidebarOverlay.addEventListener('click', () => setSidebarState(false));

// Fecha a sidebar com Escape
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && sidebarOpen) setSidebarState(false);
});

/* ==========================================================
   SEÇÕES COLAPSÁVEIS DA SIDEBAR (Comparação e Importação)
   ========================================================== */

function setupSidebarToggle(toggleId, panelId) {
  const toggle = document.getElementById(toggleId);
  const panel  = document.getElementById(panelId);
  if (!toggle || !panel) return;

  toggle.addEventListener('click', () => {
    const isOpen = toggle.classList.contains('is-open');
    if (isOpen) {
      toggle.classList.remove('is-open');
      toggle.setAttribute('aria-expanded', 'false');
      // Animação de fechar: slideUp
      panel.style.overflow   = 'hidden';
      panel.style.height     = panel.scrollHeight + 'px';
      requestAnimationFrame(() => {
        panel.style.transition = 'height 0.28s cubic-bezier(0.4,0,0.2,1), opacity 0.25s ease';
        panel.style.height     = '0';
        panel.style.opacity    = '0';
      });
      setTimeout(() => {
        panel.style.display = 'none';
        panel.style.height  = '';
        panel.style.opacity = '';
        panel.style.overflow = '';
        panel.style.transition = '';
      }, 290);
    } else {
      toggle.classList.add('is-open');
      toggle.setAttribute('aria-expanded', 'true');
      // Animação de abrir: slideDown
      panel.style.display  = 'block';
      panel.style.height   = '0';
      panel.style.opacity  = '0';
      panel.style.overflow = 'hidden';
      const targetH = panel.scrollHeight;
      requestAnimationFrame(() => {
        panel.style.transition = 'height 0.28s cubic-bezier(0.4,0,0.2,1), opacity 0.25s ease';
        panel.style.height     = targetH + 'px';
        panel.style.opacity    = '1';
      });
      setTimeout(() => {
        panel.style.height   = '';
        panel.style.overflow = '';
        panel.style.transition = '';
      }, 290);
    }
  });

  // Suporte a teclado
  toggle.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle.click(); }
  });
}

setupSidebarToggle('compToggle',   'compPanel');
setupSidebarToggle('importToggle', 'importPanel');

/* ==========================================================
   COMPARAÇÃO DE MÚLTIPLOS MESES
   ========================================================== */

const MESES_NOME_CURTO = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];

function getAnosDisponiveis() {
  const set = new Set();
  [...getAllJira().map(r => r.criado), ...getAllMulti().map(r => r.data)].forEach(str => {
    const m = str && str.match(/\d{2}\/\d{2}\/(\d{4})/);
    if (m) set.add(parseInt(m[1], 10));
  });
  return Array.from(set).sort((a, b) => a - b);
}

function getMesesComDados(ano) {
  const set = new Set();
  [...getAllJira().map(r => r.criado), ...getAllMulti().map(r => r.data)].forEach(str => {
    const m = str && str.match(/\d{2}\/(\d{2})\/(\d{4})/);
    if (m && parseInt(m[2], 10) === ano) set.add(parseInt(m[1], 10));
  });
  return set;
}

function popularSeletorComparacao() {
  const selAno = document.getElementById('compAno');
  if (!selAno) return;
  const anos     = getAnosDisponiveis();
  const anoAtual = parseInt(selAno.value, 10) || 0;
  selAno.innerHTML = '';
  anos.forEach(a => {
    const opt = document.createElement('option');
    opt.value = a; opt.textContent = a;
    selAno.appendChild(opt);
  });
  if (anos.includes(anoAtual)) selAno.value = anoAtual;
  else if (anos.length)        selAno.value = anos[anos.length - 1];
  popularGradeMeses();
}

function popularGradeMeses() {
  const grid = document.getElementById('compMesesGrid');
  if (!grid) return;
  const ano      = parseInt(document.getElementById('compAno')?.value, 10);
  const comDados = getMesesComDados(ano);
  const marcados = getMesesMarcados();

  grid.innerHTML = '';
  for (let mo = 1; mo <= 12; mo++) {
    const temDados = comDados.has(mo);
    const estaMarc = marcados.has(mo) && temDados;
    const lbl = document.createElement('label');
    lbl.className = 'comp-mes-label' + (temDados ? '' : ' sem-dados');
    lbl.innerHTML = `
      <input type="checkbox" name="compMeses" value="${mo}"
        ${estaMarc ? 'checked' : ''} ${temDados ? '' : 'disabled'}
        aria-label="${MESES_NOME_CURTO[mo - 1]}">
      <span class="comp-mes-chip">${MESES_NOME_CURTO[mo - 1]}</span>`;
    grid.appendChild(lbl);
  }
}

function getMesesMarcados() {
  const checks = document.querySelectorAll('input[name="compMeses"]:checked');
  return new Set([...checks].map(c => parseInt(c.value, 10)));
}

document.getElementById('compAno')?.addEventListener('change', popularGradeMeses);

document.getElementById('btnCompSelecionarTodos')?.addEventListener('click', () => {
  const ano      = parseInt(document.getElementById('compAno')?.value, 10);
  const comDados = getMesesComDados(ano);
  document.querySelectorAll('input[name="compMeses"]').forEach(cb => {
    if (!cb.disabled) cb.checked = comDados.has(parseInt(cb.value, 10));
  });
});

/* -- Dados de um mês específico -- */

function getDadosMes(ano, mes) {
  return {
    jira:  getAllJira().filter(r  => { const d = parseBrDate(r.criado); return d && d.getFullYear() === ano && (d.getMonth() + 1) === mes; }),
    multi: getAllMulti().filter(r => { const d = parseBrDate(r.data);   return d && d.getFullYear() === ano && (d.getMonth() + 1) === mes; })
  };
}

/* ==========================================================
   MAPA DE CLASSIFICAÇÃO JIRA → MULTI
   Usa o campo cliente do Jira (extraído do título) e o
   prefixo do campo nome do Multi para relacioná-los.
   Normalização: lowercase + só alfanuméricos.
   ========================================================== */

function _normNome(s) {
  if (!s) return '';
  return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
}

let _mapaClasseJira = null;

function getMapaClasseJira() {
  if (_mapaClasseJira) return _mapaClasseJira;
  const contagem = {}; // normNome → { A:0, B:0, C:0 }
  getAllJira().forEach(r => {
    if (!r.cliente || !r.classe) return;
    const n = _normNome(r.cliente);
    if (!contagem[n]) contagem[n] = { A: 0, B: 0, C: 0 };
    contagem[n][r.classe] = (contagem[n][r.classe] || 0) + 1;
  });
  _mapaClasseJira = new Map();
  Object.entries(contagem).forEach(([n, cnt]) => {
    const melhor = ['A','B','C'].reduce((acc, cls) => cnt[cls] > cnt[acc] ? cls : acc);
    _mapaClasseJira.set(n, melhor);
  });
  return _mapaClasseJira;
}

function invalidarMapaClasseJira() { _mapaClasseJira = null; }

function getClasseMultiRegistro(m) {
  const cliente = extrairClienteMulti(m.nome);
  return getMapaClasseJira().get(_normNome(cliente)) || null;
}

/* ==========================================================
   ESTADO DOS FILTROS DO PAINEL DE COMPARAÇÃO
   ========================================================== */

// Filtros por bloco: 'jira' e 'multi'
const _compFiltros = {
  jira: {
    classe:    'all',   // 'all' | 'A' | 'B' | 'C' | 'sem'
    categoria: 'all',   // 'all' | <tipo>
    sla:       'todos', // 'todos' | 'com-sla' | 'sem-sla'
  },
  multi: {
    classe:    'all',
    categoria: 'all',   // 'all' | <motivo>
    sla:       'todos', // 'todos' | 'com-sla' | 'sem-sla' (multi usa tempo de atendimento como proxy)
  }
};

/** Aplica filtros de comparação sobre arrays de um mês. */
function aplicarFiltrosComp(jira, multi) {
  const fj = _compFiltros.jira;
  const fm = _compFiltros.multi;

  let j = jira;
  let m = multi.map(r => ({ ...r, _classe: getClasseMultiRegistro(r) }));

  // Jira: filtro de classe
  if (fj.classe !== 'all') {
    j = j.filter(r => fj.classe === 'sem' ? !r.classe : r.classe === fj.classe);
  }
  // Jira: filtro de categoria (tipo)
  if (fj.categoria !== 'all') {
    j = j.filter(r => r.tipo === fj.categoria);
  }
  // Jira: filtro de SLA
  if (fj.sla === 'com-sla')  j = j.filter(r => typeof r.sla === 'number' && r.sla >= 0);
  if (fj.sla === 'sem-sla')  j = j.filter(r => r.sla === null);

  // Multi: filtro de classe (via mapa Jira)
  if (fm.classe !== 'all') {
    m = m.filter(r => fm.classe === 'sem' ? !r._classe : r._classe === fm.classe);
  }
  // Multi: filtro de categoria (motivo)
  if (fm.categoria !== 'all') {
    m = m.filter(r => r.motivo === fm.categoria);
  }
  // Multi: SLA proxy — filtra por presença de tempo de atendimento válido
  if (fm.sla === 'com-sla') {
    m = m.filter(r => calcTempoAtendimentoMin(r.data, r.dataFinalizacao) !== null);
  }
  if (fm.sla === 'sem-sla') {
    m = m.filter(r => calcTempoAtendimentoMin(r.data, r.dataFinalizacao) === null);
  }

  return { jira: j, multi: m };
}

/* Médias SEM arredondar: a variação % da comparação tem de usar o
   mesmo cálculo da tendência dos KPIs do topo (melhorias.js
   _metricas, também sem arredondar). Arredondar a nota média para
   2 casas aqui fazia nov×out mostrar 0,3% no card e 0,4% no KPI.
   O arredondamento acontece só na exibição (toFixed/formatadores). */
function calcMetricasJira(jira) {
  const sla = jira.filter(t => typeof t.sla === 'number' && t.sla >= 0);
  return {
    chamados:   jira.length,
    concluidos: jira.filter(t => t.status === 'Concluido').length,
    slaMedio:   sla.length ? sla.reduce((a, t) => a + t.sla, 0) / sla.length : null
  };
}

function calcMetricasMulti(multi) {
  const notas  = multi.filter(m => m.avaliacao !== null && m.avaliacao !== undefined && !isNaN(m.avaliacao));
  const tempos = multi.map(m => calcTempoAtendimentoMin(m.data, m.dataFinalizacao)).filter(v => v !== null && v >= 0);
  return {
    atendimentos: multi.length,
    notaMedia:    notas.length  ? notas.reduce((a, b) => a + b.avaliacao, 0) / notas.length : null,
    tempoMedio:   tempos.length ? tempos.reduce((a, b) => a + b, 0) / tempos.length : null
  };
}

/* -- Execução -- */

function executarComparacao() {
  const ano   = parseInt(document.getElementById('compAno')?.value, 10);
  const meses = [...getMesesMarcados()].sort((a, b) => a - b);

  if (!ano || meses.length < 1) { alert('Selecione pelo menos um mês para comparar.'); return; }

  const panel = document.getElementById('compResultPanel');

  // Badges dos meses
  const labelsEl = document.getElementById('compResultLabels');
  if (labelsEl) {
    labelsEl.innerHTML = meses
      .map(mo => `<span class="comp-mes-badge">${MESES_NOME_CURTO[mo - 1]} ${ano}</span>`)
      .join('');
  }

  // Dados por mês (com filtros de comparação aplicados)
  const dadosPorMes = meses.map(mo => {
    const { jira, multi } = getDadosMes(ano, mo);
    const j0 = origemFiltroValue === 'multi' ? [] : jira;
    const m0 = origemFiltroValue === 'jira'  ? [] : multi;
    const { jira: j, multi: m } = aplicarFiltrosComp(j0, m0);
    return { mes: mo, label: MESES_NOME_CURTO[mo - 1], jira: j, multi: m, mJira: calcMetricasJira(j), mMulti: calcMetricasMulti(m) };
  });

  // Seção Jira
  const secJira  = document.getElementById('compSecaoJira');
  const gridJira = document.getElementById('compResultGridJira');
  if (gridJira) gridJira.innerHTML = '';
  if (origemFiltroValue !== 'multi' && secJira && gridJira) {
    secJira.style.display = 'block';
    criarCompCardMultiMes('Chamados Jira',    dadosPorMes.map(d => ({ label: d.label, val: d.mJira.chamados })),   null, gridJira, 0.05);
    criarCompCardMultiMes('Concluídos Jira',  dadosPorMes.map(d => ({ label: d.label, val: d.mJira.concluidos })), null, gridJira, 0.10);
    criarCompCardMultiMes('Média SLA Jira',   dadosPorMes.map(d => ({ label: d.label, val: d.mJira.slaMedio })),   v => v !== null ? formatMinutesAsDuration(v) : '—', gridJira, 0.15);
  } else if (secJira) { secJira.style.display = 'none'; }

  // Seção Multi
  const secMulti  = document.getElementById('compSecaoMulti');
  const gridMulti = document.getElementById('compResultGridMulti');
  if (gridMulti) gridMulti.innerHTML = '';
  if (origemFiltroValue !== 'jira' && secMulti && gridMulti) {
    secMulti.style.display = 'block';
    criarCompCardMultiMes('Atendimentos Multi',    dadosPorMes.map(d => ({ label: d.label, val: d.mMulti.atendimentos })), null, gridMulti, 0.20);
    criarCompCardMultiMes('Satisfação Média Multi',dadosPorMes.map(d => ({ label: d.label, val: d.mMulti.notaMedia })),    v => v !== null ? v.toFixed(1) : '—', gridMulti, 0.25);
    criarCompCardMultiMes('Tempo Médio Multi',     dadosPorMes.map(d => ({ label: d.label, val: d.mMulti.tempoMedio })),   v => v !== null ? formatMinutesAsDuration(v) : '—', gridMulti, 0.30);
  } else if (secMulti) { secMulti.style.display = 'none'; }

  renderCompCharts(dadosPorMes, ano);

  panel.style.display   = 'block';
  panel.style.opacity   = '0';
  panel.style.transform = 'translateY(10px)';
  requestAnimationFrame(() => {
    panel.style.transition = 'opacity 0.35s ease, transform 0.35s ease';
    panel.style.opacity    = '1';
    panel.style.transform  = 'translateY(0)';
  });
  setTimeout(() => { panel.style.transition = ''; }, 360);
  if (window.innerWidth <= 900) setSidebarState(false);
}

document.getElementById('btnComparar').addEventListener('click', executarComparacao);

function criarCompCardMultiMes(labelTitulo, entradas, formatFn, gridEl, delay) {
  const card = document.createElement('div');
  card.className = 'comp-card';
  card.style.animationDelay = `${delay}s`;

  let linhas = '';
  entradas.forEach((e, idx) => {
    const fVal = formatFn ? formatFn(e.val) : (e.val !== null ? String(e.val) : '—');

    // Variação percentual em relação ao mês anterior
    let pctHTML = '';
    if (idx > 0) {
      const prev = entradas[idx - 1].val;
      if (e.val !== null && prev !== null) {
        if (prev === 0 && e.val !== 0) {
          pctHTML = `<span class="comp-card-pct comp-delta-up">↑ novo</span>`;
        } else if (prev !== 0) {
          const pct = ((e.val - prev) / prev) * 100;
          const sign = pct > 0 ? '↑' : pct < 0 ? '↓' : '=';
          const cls  = pct > 0 ? 'comp-delta-up' : pct < 0 ? 'comp-delta-down' : 'comp-delta-neutral';
          pctHTML = `<span class="comp-card-pct ${cls}">${sign} ${Math.abs(pct).toFixed(1).replace('.', ',')}%</span>`;
        }
      }
    }

    linhas += `
      <div class="comp-card-mes-row">
        <span>${escapeHtml(e.label)}</span>
        <span class="comp-card-mes-val-wrap">
          <strong>${escapeHtml(fVal)}</strong>${pctHTML}
        </span>
      </div>`;
  });

  card.innerHTML = `<div class="comp-card-label">${escapeHtml(labelTitulo)}</div>${linhas}`;
  gridEl.appendChild(card);
}

/* ==========================================================
   GRÁFICOS DE LINHAS — eixo X = meses, linhas = indicadores
   ========================================================== */

const CORES_MESES = [
  '#123877','#0E8F82','#FFC400','#C23A5D','#2F5AA8','#8A6100',
  '#4DD9C8','#F4829A','#5C7EC0','#1B6E66','#D4870A','#8C2042'
];

/**
 * Popula o div.comp-filtros-inline já criado dentro de um bloco de gráfico.
 * Chamada após o bloco ser inserido no DOM para que os selects possam referenciar o wrap.
 */
function _renderFiltrosNoBlocoLinhas(block, origem, dadosPorMes, ano, wrap) {
  const filtrosEl = block.querySelector('.comp-filtros-inline');
  if (!filtrosEl) return;

  const fState    = _compFiltros[origem];
  const categorias = origem === 'jira'
    ? [...new Set(dadosPorMes.flatMap(d => d.jira.map(r => r.tipo)).filter(Boolean))].sort()
    : [...new Set(dadosPorMes.flatMap(d => d.multi.map(r => r.motivo)).filter(Boolean))].sort();

  const labelSla = origem === 'jira' ? 'SLA Jira' : 'Tempo Multi';

  filtrosEl.innerHTML = `
    <div class="cfi-wrap">
      <div class="cfi-grupo">
        <span class="cfi-label">Classificação</span>
        <select class="cfi-select" data-campo="classe" aria-label="Filtrar por classificação">
          <option value="all">Todas</option>
          <option value="A" ${fState.classe==='A'?'selected':''}>Classe A</option>
          <option value="B" ${fState.classe==='B'?'selected':''}>Classe B</option>
          <option value="C" ${fState.classe==='C'?'selected':''}>Classe C</option>
          <option value="sem" ${fState.classe==='sem'?'selected':''}>Sem class.</option>
        </select>
      </div>
      <div class="cfi-grupo">
        <span class="cfi-label">Categoria</span>
        <select class="cfi-select" data-campo="categoria" aria-label="Filtrar por categoria">
          <option value="all">Todas</option>
          ${categorias.map(c => `<option value="${escapeHtml(c)}" ${fState.categoria===c?'selected':''}>${escapeHtml(c)}</option>`).join('')}
        </select>
      </div>
      <div class="cfi-grupo">
        <span class="cfi-label">${labelSla}</span>
        <select class="cfi-select" data-campo="sla" aria-label="Filtrar por SLA">
          <option value="todos" ${fState.sla==='todos'?'selected':''}>Todos</option>
          <option value="com-sla" ${fState.sla==='com-sla'?'selected':''}>Com SLA</option>
          <option value="sem-sla" ${fState.sla==='sem-sla'?'selected':''}>Sem SLA</option>
        </select>
      </div>
    </div>`;

  filtrosEl.querySelectorAll('.cfi-select').forEach(sel => {
    sel.addEventListener('change', () => {
      _compFiltros[origem][sel.dataset.campo] = sel.value;
      executarComparacao();
    });
  });
}

function renderCompCharts(dadosPorMes, ano) {
  const section = document.getElementById('compChartSection');
  const wrap    = document.getElementById('compChartsWrap');
  if (!section || !wrap) return;
  wrap.innerHTML = '';
  section.style.display = 'block';
  // Guarda dados no wrap para que criarBlocoLinhas possa acessar ao renderizar filtros
  wrap._dadosPorMes = dadosPorMes;
  wrap._ano         = ano;
  const graficos = [];

  if (origemFiltroValue !== 'multi') {
    const ctx = criarBlocoLinhas('Comparação Mensal — Jira',
      dadosPorMes.map(d => d.label),
      [
        { nome: 'Chamados',   unidade: 'count',   formatFn: null, valores: dadosPorMes.map(d => d.mJira.chamados)   },
        { nome: 'Concluídos', unidade: 'count',   formatFn: null, valores: dadosPorMes.map(d => d.mJira.concluidos) },
        { nome: 'Média SLA',  unidade: 'minutos', formatFn: v => v !== null ? formatMinutesAsDuration(v) : '—', valores: dadosPorMes.map(d => d.mJira.slaMedio) }
      ], wrap);
    if (ctx) graficos.push(ctx);
  }
  if (origemFiltroValue !== 'jira') {
    const ctx = criarBlocoLinhas('Comparação Mensal — Multi',
      dadosPorMes.map(d => d.label),
      [
        { nome: 'Atendimentos', unidade: 'count',   formatFn: null, valores: dadosPorMes.map(d => d.mMulti.atendimentos) },
        { nome: 'Nota Média',   unidade: 'nota',    formatFn: v => v !== null ? v.toFixed(1) : '—', valores: dadosPorMes.map(d => d.mMulti.notaMedia)    },
        { nome: 'Tempo Médio',  unidade: 'minutos', formatFn: v => v !== null ? formatMinutesAsDuration(v) : '—', valores: dadosPorMes.map(d => d.mMulti.tempoMedio) }
      ], wrap);
    if (ctx) graficos.push(ctx);
  }
  if (!graficos.length) {
    wrap.innerHTML = '<p style="color:var(--mute);font-size:12px;text-align:center;padding:16px 0;">Sem dados para exibir no gráfico.</p>';
  }
  wrap._compGraficos = graficos;
}

function criarBlocoLinhas(titulo, labels, series, wrap) {
  const block = document.createElement('div');
  block.className = 'comp-chart-block';

  const tituloEl = document.createElement('div');
  tituloEl.className = 'comp-chart-block-label';
  tituloEl.textContent = titulo;
  block.appendChild(tituloEl);

  // Filtros inline — Jira ou Multi dependendo do título
  const origemBloco = titulo.toLowerCase().includes('jira') ? 'jira' : 'multi';
  const filtrosEl = document.createElement('div');
  filtrosEl.className = 'comp-filtros-inline';
  // Populado após o block ser adicionado ao wrap (necessita de dados)
  block._origemBloco = origemBloco;
  block.appendChild(filtrosEl);

  const canvas = document.createElement('canvas');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label',
    `${titulo}. ` + series.map(s =>
      `${s.nome}: ` + labels.map((rotulo, i) => {
        const fmt = s.formatFn || (v => v !== null ? String(v) : '—');
        return `${rotulo} ${fmt(s.valores[i])}`;
      }).join(', ')).join('. ') + '.');
  block.appendChild(canvas);

  const alternativa = document.createElement('details');
  alternativa.className = 'grafico-alternativa';
  const sumario = document.createElement('summary');
  sumario.textContent = 'Ver dados em tabela';
  alternativa.appendChild(sumario);
  const tabelaAlt = document.createElement('table');
  tabelaAlt.className = 'grafico-alternativa-tabela';
  const thead = document.createElement('thead');
  const trHead = document.createElement('tr');
  ['Série', ...labels].forEach(texto => {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = texto;
    trHead.appendChild(th);
  });
  thead.appendChild(trHead);
  const tbodyAlt = document.createElement('tbody');
  series.forEach(s => {
    const tr = document.createElement('tr');
    const fmt = s.formatFn || (v => v !== null ? String(v) : '—');
    [s.nome, ...s.valores.map(v => fmt(v))].forEach((texto, idx) => {
      const celula = document.createElement(idx === 0 ? 'th' : 'td');
      if (idx === 0) celula.scope = 'row';
      celula.textContent = texto;
      tr.appendChild(celula);
    });
    tbodyAlt.appendChild(tr);
  });
  tabelaAlt.append(thead, tbodyAlt);
  alternativa.appendChild(tabelaAlt);
  block.appendChild(alternativa);

  const legend = document.createElement('div');
  legend.className = 'comp-chart-legend';
  series.forEach((s, i) => {
    const cor = CORES_MESES[i % CORES_MESES.length];
    legend.innerHTML += `<span class="comp-chart-legend-item"><span class="comp-chart-legend-dot" style="background:${cor};border-radius:50%"></span>${escapeHtml(s.nome)}</span>`;
  });
  block.appendChild(legend);

  const painelDetalhe = document.createElement('div');
  painelDetalhe.className = 'comp-detail-panel';
  painelDetalhe.style.display = 'none';
  const painelInner = document.createElement('div');
  painelInner.className = 'comp-detail-inner';
  painelDetalhe.appendChild(painelInner);
  block.appendChild(painelDetalhe);
  wrap.appendChild(block);

  // Popula os filtros inline agora que o bloco está no DOM
  const dadosParaFiltros = wrap._dadosPorMes || [];
  const anoParaFiltros   = wrap._ano || 0;
  _renderFiltrosNoBlocoLinhas(block, origemBloco, dadosParaFiltros, anoParaFiltros, wrap);

  const ctx = { canvas, block, painelDetalhe, painelInner, dados: { titulo, labels, series }, hitZones: [], pontoAtivo: null };
  desenharLinhasComparativas(ctx);
  canvas.addEventListener('mousemove',  e => tratarHoverComp(e, ctx));
  canvas.addEventListener('mouseleave', ()  => limparHoverComp(ctx));
  canvas.addEventListener('touchstart', e  => { tratarHoverComp(e.touches[0], ctx); }, { passive: true });
  canvas.addEventListener('touchend', () => setTimeout(() => limparHoverComp(ctx), 2500));
  return ctx;
}

/* -- Renderização do canvas de linhas -- */

/**
 * Resolve a posição vertical dos rótulos de valor para nenhum
 * ficar sobre o outro. Cada rótulo: {x, y, largura} (y = base do
 * texto, textBaseline 'bottom'). Rótulos cujas caixas se cruzam
 * na horizontal são empilhados com folga mínima; o conjunto é
 * mantido dentro de [yMin, yMax]. Muda só o y, na ordem dada.
 * Função pura (testável sem canvas).
 */
function resolverRotulosGrafico(rotulos, yMin, yMax, folga) {
  const gap = folga || 12;
  const ordenados = [...rotulos].sort((a, b) => a.y - b.y);
  for (let rodada = 0; rodada < 60; rodada++) {
    let mexeu = false;
    for (let i = 0; i < ordenados.length; i++) {
      for (let j = i + 1; j < ordenados.length; j++) {
        const a = ordenados[i], b = ordenados[j];
        const cruzamX = Math.abs(a.x - b.x) < (a.largura + b.largura) / 2 + 2;
        if (cruzamX && b.y - a.y < gap) {
          b.y = a.y + gap;
          mexeu = true;
        }
      }
    }
    if (!mexeu) break;
    ordenados.sort((a, b) => a.y - b.y);
  }
  // Traz de volta para dentro da área: sobe o bloco inteiro se
  // estourou embaixo, depois desce se estourou em cima.
  if (ordenados.length) {
    const maiorY = Math.max(...ordenados.map(r => r.y));
    if (maiorY > yMax) ordenados.forEach(r => { r.y -= (maiorY - yMax); });
    const menorY = Math.min(...ordenados.map(r => r.y));
    if (menorY < yMin) ordenados.forEach(r => { r.y += (yMin - menorY); });
    ordenados.forEach(r => { r.y = Math.min(Math.max(r.y, yMin), yMax); });
  }
  return rotulos;
}

function desenharLinhasComparativas(ctx) {
  const { canvas, block, dados } = ctx;
  const { labels, series }       = dados;

  const dpr    = window.devicePixelRatio || 1;
  const ps     = getComputedStyle(block);
  const padCSS = (parseFloat(ps.paddingLeft) || 0) + (parseFloat(ps.paddingRight) || 0);
  const cssW   = Math.max(1, block.clientWidth - padCSS);
  const mobile = cssW < 520;
  const n      = labels.length;  // pontos no eixo X
  const cssH   = mobile ? 220 : 280;

  canvas.style.width  = cssW + 'px';
  canvas.style.height = cssH + 'px';
  canvas.width  = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);

  const c = canvas.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, cssW, cssH);

  if (!n || !series.length) {
    c.fillStyle = COLORS.mute; c.font = `12px ${FONT}`;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('Sem dados para o período', cssW / 2, cssH / 2);
    return;
  }

  // Padding — garante que pontos e rótulos das extremidades não sejam cortados.
  const padL      = mobile ? 42  : 50;   // eixo Y
  const padTop    = mobile ? 28  : 34;   // rótulo de valor acima do ponto mais alto
  const padBottom = mobile ? 48  : 56;   // rótulos dos meses no eixo X
  const padR      = mobile ? 20  : 24;
  const chartW    = cssW - padL - padR;
  const chartH    = cssH - padTop - padBottom;

  // Distribui n pontos deixando meia "slot" de cada lado,
  // evitando que o 1º e o último ponto fiquem na borda exata.
  const slotW  = chartW / Math.max(n + 1, 2);
  const startX = padL + slotW;
  const stepX  = n > 1 ? (chartW - 2 * slotW) / (n - 1) : 0;

  function xPos(i) { return n > 1 ? startX + i * stepX : padL + chartW / 2; }

  // Normalização global por série: [min, max] dos valores da série → [0..1].
  const innerMarg = 0.10;
  function normalizarSerie(serie) {
    const vals = serie.valores.filter(v => v !== null);
    if (!vals.length) return serie.valores.map(() => null);
    const lo = Math.min(...vals), hi = Math.max(...vals);
    return serie.valores.map(v => {
      if (v === null) return null;
      const norm    = hi === lo ? 0.5 : (v - lo) / (hi - lo);
      return innerMarg + norm * (1 - 2 * innerMarg);
    });
  }
  function yPos(norm) { return padTop + chartH - norm * chartH; }

  const todasAsSeries = series.map((s, si) => {
    const normas = normalizarSerie(s);
    const pontos = labels.map((lbl, i) => {
      const norm = normas[i];
      return norm !== null ? { x: xPos(i), y: yPos(norm), label: lbl, val: s.valores[i], si, i } : null;
    });
    return { ...s, pontos, cor: CORES_MESES[si % CORES_MESES.length] };
  });

  // Grade horizontal
  const nGrid = mobile ? 3 : 4;
  c.strokeStyle = COLORS.grid; c.lineWidth = 1; c.setLineDash([3, 5]);
  c.beginPath();
  for (let g = 0; g <= nGrid; g++) {
    const gy = padTop + (g / nGrid) * chartH;
    c.moveTo(padL, gy); c.lineTo(padL + chartW, gy);
  }
  c.stroke(); c.setLineDash([]);

  // Eixo Y
  c.fillStyle = COLORS.mute; c.font = `${mobile ? 9 : 10}px ${FONT}`;
  c.textAlign = 'right'; c.textBaseline = 'middle';
  for (let g = 0; g <= nGrid; g++) {
    const gy  = padTop + (g / nGrid) * chartH;
    c.fillText(`${100 - g * (100 / nGrid)}%`, padL - 5, gy);
  }

  // Linhas verticais guia
  c.strokeStyle = 'rgba(18,56,119,.05)'; c.lineWidth = 1;
  c.beginPath();
  labels.forEach((_, i) => { c.moveTo(xPos(i), padTop); c.lineTo(xPos(i), padTop + chartH); });
  c.stroke();

  // Séries (traço distinto por série: quando as linhas normalizadas
  // coincidem, dá para distinguir quem é quem)
  const TRACOS = [[], [7, 4], [2, 3], [10, 4, 2, 4]];
  ctx.hitZones = [];
  const rotulosValor = [];
  todasAsSeries.forEach((serie, si) => {
    const { pontos, cor } = serie;
    const validos = pontos.filter(Boolean);
    if (!validos.length) return;

    // Área
    if (validos.length >= 2) {
      c.beginPath();
      c.moveTo(validos[0].x, validos[0].y);
      for (let k = 1; k < validos.length; k++) {
        const p0 = validos[k-1], p1 = validos[k];
        c.bezierCurveTo((p0.x+p1.x)/2, p0.y, (p0.x+p1.x)/2, p1.y, p1.x, p1.y);
      }
      c.lineTo(validos[validos.length-1].x, padTop + chartH);
      c.lineTo(validos[0].x, padTop + chartH);
      c.closePath();
      const grad = c.createLinearGradient(0, padTop, 0, padTop + chartH);
      grad.addColorStop(0, cor + '20'); grad.addColorStop(1, cor + '04');
      c.fillStyle = grad; c.fill();
    }

    // Linha
    c.shadowColor = 'rgba(0,0,0,.12)'; c.shadowBlur = 4; c.shadowOffsetY = 1;
    c.beginPath(); c.strokeStyle = cor; c.lineWidth = mobile ? 2 : 2.5;
    c.lineCap = 'round'; c.lineJoin = 'round';
    c.setLineDash(TRACOS[si % TRACOS.length]);
    c.moveTo(validos[0].x, validos[0].y);
    for (let k = 1; k < validos.length; k++) {
      const p0 = validos[k-1], p1 = validos[k];
      c.bezierCurveTo((p0.x+p1.x)/2, p0.y, (p0.x+p1.x)/2, p1.y, p1.x, p1.y);
    }
    c.stroke();
    c.setLineDash([]);
    c.shadowColor = 'transparent'; c.shadowBlur = 0; c.shadowOffsetY = 0;

    // Pontos (rótulos são desenhados depois, já sem sobreposição)
    validos.forEach(p => {
      const fmt = serie.formatFn || (v => v !== null ? String(v) : '—');
      c.beginPath(); c.arc(p.x, p.y, mobile ? 7 : 9, 0, Math.PI * 2);
      c.fillStyle = cor + '20'; c.fill();
      c.beginPath(); c.arc(p.x, p.y, mobile ? 3.5 : 4.5, 0, Math.PI * 2);
      c.fillStyle = cor; c.strokeStyle = '#fff'; c.lineWidth = 1.5;
      c.fill(); c.stroke();
      c.font = `600 ${mobile ? 8.5 : 9.5}px ${FONT}`;
      const texto = fmt(p.val);
      rotulosValor.push({
        x: p.x, y: p.y - (mobile ? 12 : 15), yPonto: p.y,
        largura: c.measureText(texto).width, texto, cor
      });
      ctx.hitZones.push({ px: p.x, py: p.y, r: mobile ? 16 : 20, label: p.label, val: p.val, serie });
    });
  });

  // Rótulos de valor sem sobreposição: empilha os que cruzariam,
  // com halo para ler sobre as linhas e fio-guia quando o rótulo
  // precisou sair de perto do ponto.
  resolverRotulosGrafico(rotulosValor, 12, padTop + chartH - 2, mobile ? 11 : 12);
  const corHalo = getComputedStyle(document.documentElement)
    .getPropertyValue('--panel').trim() || '#fff';
  rotulosValor.forEach(r => {
    if (Math.abs(r.y - (r.yPonto - (mobile ? 12 : 15))) > 14) {
      c.beginPath(); c.strokeStyle = r.cor + '88'; c.lineWidth = 1;
      c.moveTo(r.x, r.y + 2); c.lineTo(r.x, r.yPonto - 6); c.stroke();
    }
    c.font = `600 ${mobile ? 8.5 : 9.5}px ${FONT}`;
    c.textAlign = 'center'; c.textBaseline = 'bottom';
    c.lineWidth = 3; c.strokeStyle = corHalo; c.lineJoin = 'round';
    c.strokeText(r.texto, r.x, r.y);
    c.fillStyle = r.cor;
    c.fillText(r.texto, r.x, r.y);
  });

  // Rótulos eixo X
  const yLbl   = padTop + chartH + 7;
  const maxWlbl = Math.max(28, stepX > 0 ? stepX - 4 : slotW * 2 - 4);
  c.textBaseline = 'top'; c.textAlign = 'center';
  labels.forEach((lbl, i) => {
    c.fillStyle = COLORS.ink; c.font = `${mobile ? 9 : 10}px ${FONT}`;
    c.fillText(truncateText(c, lbl, maxWlbl), xPos(i), yLbl);
  });

  // Linha de base
  c.strokeStyle = COLORS.line; c.lineWidth = 1;
  c.beginPath();
  c.moveTo(padL, padTop + chartH); c.lineTo(padL + chartW, padTop + chartH);
  c.stroke();
}

/* -- Hover: painel estático de detalhe -- */

function tratarHoverComp(e, ctx) {
  const canvas = ctx.canvas;
  const rect   = canvas.getBoundingClientRect();
  const mx = (e.clientX - rect.left) * (canvas.offsetWidth  || rect.width)  / rect.width;
  const my = (e.clientY - rect.top)  * (canvas.offsetHeight || rect.height) / rect.height;

  let melhor = null, distMin = Infinity;
  for (const z of ctx.hitZones) {
    const d = Math.hypot(mx - z.px, my - z.py);
    if (d < z.r && d < distMin) { melhor = z; distMin = d; }
  }
  if (!melhor) { limparHoverComp(ctx); return; }

  const chave = `${melhor.serie.nome}-${melhor.label}`;
  if (ctx.pontoAtivo === chave) return;
  ctx.pontoAtivo = chave;

  const serie = melhor.serie;
  const iMes  = ctx.dados.labels.indexOf(melhor.label);
  const fmt   = serie.formatFn || (v => v !== null ? String(v) : '—');
  const cor   = serie.cor;

  let deltaHTML = '';
  if (iMes > 0) {
    const valPrev = serie.valores[iMes - 1];
    const lblPrev = ctx.dados.labels[iMes - 1];
    if (melhor.val !== null && valPrev !== null) {
      const diff = melhor.val - valPrev;
      let dTxt;
      if      (serie.unidade === 'minutos') { dTxt = `${diff >= 0 ? '+' : '−'}${formatMinutesShort(Math.abs(diff))}`; }
      else if (serie.unidade === 'nota')    { dTxt = `${diff >= 0 ? '+' : ''}${diff.toFixed(2)}`; }
      else                                   { dTxt = `${diff >= 0 ? '+' : ''}${diff}`; }
      let pct = '';
      if (valPrev !== 0)   pct = ` (${((diff / valPrev) * 100).toFixed(1).replace('.', ',')}%)`;
      else if (diff !== 0) pct = ' (N/A%)';
      const icon = diff > 0 ? '↑' : diff < 0 ? '↓' : '=';
      const cls  = diff > 0 ? 'comp-tooltip-up' : diff < 0 ? 'comp-tooltip-down' : 'comp-tooltip-same';
      deltaHTML = `<div class="comp-tooltip-delta"><span>vs ${escapeHtml(lblPrev)}</span><span class="comp-tooltip-delta-val ${cls}">${icon} ${dTxt}${pct}</span></div>`;
    } else if (valPrev === null) {
      deltaHTML = `<div class="comp-tooltip-delta"><span>vs ${escapeHtml(lblPrev)}</span><span class="comp-tooltip-delta-val comp-tooltip-same">sem dados</span></div>`;
    }
  }

  const dot = `<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${cor};margin-right:6px;vertical-align:middle;"></span>`;
  ctx.painelInner.innerHTML = `
    <div class="comp-tooltip-label">${dot}${escapeHtml(serie.nome)}</div>
    <div class="comp-tooltip-row"><span>${escapeHtml(melhor.label)}</span><strong>${escapeHtml(fmt(melhor.val))}</strong></div>
    ${deltaHTML}`;
  ctx.painelDetalhe.style.display = 'block';
}

function limparHoverComp(ctx) { ctx.pontoAtivo = null; }

/* ==========================================================
   FECHAMENTO DO PAINEL DE COMPARAÇÃO
   ========================================================== */

/* ---------- Formato curto de minutos ---------- */
function formatMinutesShort(min) {
  if (min === null || min === undefined || !isFinite(min)) return '—';
  const abs   = Math.round(Math.abs(min));
  const days  = Math.floor(abs / 1440);
  const hours = Math.floor((abs % 1440) / 60);
  const mins  = abs % 60;
  if (days > 0) return `${days}d${hours}h`;
  if (hours > 0) return mins > 0 ? `${hours}h${mins}m` : `${hours}h`;
  return `${mins}m`;
}

/* ---------- Redimensiona quando a janela muda ---------- */

function redimensionarCompCharts() {
  const wrap = document.getElementById('compChartsWrap');
  if (!wrap || !wrap._compGraficos) return;
  for (const ctx of wrap._compGraficos) {
    desenharLinhasComparativas(ctx);
  }
}

// Fecha painel de comparação
document.getElementById('compCloseBtn').addEventListener('click', () => {
  const panel        = document.getElementById('compResultPanel');
  const chartSection = document.getElementById('compChartSection');

  panel.style.transition = 'opacity 0.25s ease, transform 0.25s ease';
  panel.style.opacity    = '0';
  panel.style.transform  = 'translateY(8px)';
  setTimeout(() => {
    panel.style.display    = 'none';
    panel.style.transition = '';
    panel.style.transform  = '';
    if (chartSection) chartSection.style.display = 'none';
    const wrap = document.getElementById('compChartsWrap');
    if (wrap) {
      wrap.innerHTML      = '';
      wrap._compGraficos  = null;
    }
  }, 260);
});

/* ==========================================================
   RESIZE — consolidado na seção de INICIALIZAÇÃO abaixo
   ========================================================== */

let resizeTimer = null;

/* ==========================================================
   INICIALIZAÇÃO
   ========================================================== */

/**
 * Mede a altura real da topbar e ajusta o padding-top do app-layout
 * e o top da sidebar/sticky, garantindo que a topbar fixed não sobreponha
 * o conteúdo independente de quantas linhas ela ocupe.
 * Em mobile (≤ 900px) a sidebar é position:fixed top:0, não precisa ajuste.
 */
function ajustarAlturaTopbar() {
  const topbar    = document.querySelector('.topbar');
  const appLayout = document.querySelector('.app-layout');
  const sidebarEl = document.getElementById('sidebar');
  if (!topbar || !appLayout) return;
  const h = topbar.offsetHeight;
  appLayout.style.paddingTop = h + 'px';
  // Só ajusta top e height da sidebar em desktop (sticky)
  if (sidebarEl && window.innerWidth > 900) {
    const altSidebar     = `calc(100vh - ${h}px)`;
    sidebarEl.style.top       = h + 'px';
    sidebarEl.style.height    = altSidebar;
    sidebarEl.style.maxHeight = altSidebar;
  }
}

atualizarModoFiltro();
aplicarFiltro();

// Aguarda o layout estabilizar antes de medir a topbar
requestAnimationFrame(() => {
  // Em mobile, começa com sidebar fechada para não sobrepor o conteúdo
  if (window.innerWidth <= 900) {
    setSidebarState(false);
  }
  ajustarAlturaTopbar();
  // Popula o seletor de comparação (ano + grade de meses)
  popularSeletorComparacao();
});

// Reavalia ao redimensionar — SOMENTE quando a LARGURA muda.
// No celular, a barra de endereço do navegador aparece/some ao rolar e
// tocar, disparando resize só de altura; re-renderizar nesses casos fazia
// os KPIs reanimarem a cada toque (bug reportado em 13/12/2026).
let _ultimaLarguraJanela = window.innerWidth;
window.addEventListener('resize', () => {
  if (window.innerWidth === _ultimaLarguraJanela) return; // só altura: ignora
  _ultimaLarguraJanela = window.innerWidth;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    ajustarAlturaTopbar();
    renderDashboard(_currentJira, _currentMulti);
    redimensionarCompCharts(); // redesenha gráficos comparativos se visíveis
    if (window.innerWidth > 900) {
      sidebarOverlay.classList.remove('is-visible');
    }
  }, 150);
});
