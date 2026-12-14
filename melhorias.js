/* =========================================================
   melhorias.js — Painel SAC · apLIS
   Camada de melhorias sobre script.js (carregado depois dele):
     1. Estado vazio amigável (painel sem data.js)
     2. Exportação CSV + impressão/PDF do período filtrado
     3. Meta de SLA com semáforo + alertas (estourados/perto)
     4. Tendência vs. mês anterior nos KPIs
     5. Ranking de clientes (Jira + Multi360)
     6. Busca global com salto/destaque do registro
     7. Filtros salvos (localStorage) + filtros na URL
     8. Modo apresentação (tela cheia, só KPIs e gráficos)
     9. Tema claro/escuro salvo
   Não altera dados nem o comportamento existente: envolve
   renderDashboard/aplicarFiltro e acrescenta os extras.
   ========================================================= */

/* ---------- Utilidades ---------- */

function _lsGet(chave, padrao) {
  try {
    const v = localStorage.getItem(chave);
    return v === null ? padrao : v;
  } catch (e) { return padrao; }
}
function _lsSet(chave, valor) {
  try {
    localStorage.setItem(chave, valor);
    return true;
  } catch (e) {
    console.warn('[localStorage] Falha ao salvar configuração:', e);
    if (typeof mostrarAvisoPersistencia === 'function') {
      mostrarAvisoPersistencia(
        '⚠ Não foi possível salvar esta configuração no navegador ' +
        '(armazenamento cheio ou indisponível). Ela vale só nesta sessão.');
    }
    return false;
  }
}
function _el(id) { return document.getElementById(id); }

/* ==========================================================
   1. ESTADO VAZIO (sem data.js e sem importações)
   ========================================================== */

function atualizarEstadoVazio() {
  const vazio = getAllJira().length === 0 && getAllMulti().length === 0;
  const sec = _el('estadoVazio');
  if (sec) sec.style.display = vazio ? 'block' : 'none';
  return vazio;
}

_el('btnEstadoVazioImportar')?.addEventListener('click', () => {
  if (window.innerWidth <= 900) setSidebarState(true);
  const toggle = _el('importToggle');
  const panel  = _el('importPanel');
  if (toggle && panel && panel.style.display === 'none') toggle.click();
  _el('sidebar')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
});

/* ==========================================================
   2. EXPORTAÇÃO CSV + IMPRESSÃO/PDF
   Exporta o período atualmente filtrado (_currentJira/Multi).
   CSV com ";" e BOM (abre direto no Excel pt-BR) e proteção
   contra injeção de fórmula (=, +, -, @ no início da célula).
   ========================================================== */

function _csvCelula(valor) {
  let s = valor === null || valor === undefined ? '' : String(valor);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // neutraliza fórmula
  return '"' + s.replace(/"/g, '""') + '"';
}

function _baixarCsv(nomeArquivo, cabecalho, linhas) {
  const conteudo = '\uFEFF' + [cabecalho, ...linhas]
    .map(l => l.map(_csvCelula).join(';')).join('\r\n');
  const blob = new Blob([conteudo], { type: 'text/csv;charset=utf-8' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href = url;
  a.download = nomeArquivo;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function _sufixoPeriodo() {
  const modo = document.querySelector('input[name="periodoModo"]:checked')?.value;
  if (modo === 'mes') return _el('periodoMes')?.value || 'periodo';
  if (modo === 'intervalo') {
    const ini = _el('periodoInicio')?.value, fim = _el('periodoFim')?.value;
    if (ini && fim) return `${ini}_a_${fim}`;
  }
  return 'todo-periodo';
}

_el('btnExportarJira')?.addEventListener('click', () => {
  _baixarCsv(
    `painel-sac-jira-${_sufixoPeriodo()}.csv`,
    ['Ticket', 'Título', 'Tipo', 'Cliente', 'Status', 'Prioridade', 'Criado', 'Limite', 'Tempo', 'SLA (min)', 'SLA'],
    _currentJira.map(t => [
      t.ticket, t.titulo, t.tipo, t.cliente, t.status, t.classe,
      t.criado, t.limite, t.tempo,
      (typeof t.sla === 'number' ? t.sla : ''),
      (typeof t.sla === 'number' ? formatMinutesAsDuration(t.sla) : '')
    ])
  );
});

_el('btnExportarMulti')?.addEventListener('click', () => {
  _baixarCsv(
    `painel-sac-multi-${_sufixoPeriodo()}.csv`,
    ['Protocolo', 'Cliente / Contato', 'Motivo', 'Data início', 'Data finalização', 'Tempo (min)', 'Avaliação'],
    _currentMulti.map(m => {
      const tempo = calcTempoAtendimentoMin(m.data, m.dataFinalizacao);
      return [
        m.protocolo, m.nome, m.motivo, m.data, m.dataFinalizacao,
        tempo === null ? '' : tempo,
        (typeof m.avaliacao === 'number' ? String(m.avaliacao).replace('.', ',') : '')
      ];
    })
  );
});

_el('btnImprimir')?.addEventListener('click', () => window.print());

/* ==========================================================
   3. META DE SLA + SEMÁFORO + ALERTAS
   Meta em horas, configurável na tela e salva no navegador.
   Semáforo da média: verde ≤ meta · amarelo ≤ 120% · vermelho acima.
   Alertas: estourados (SLA > meta) e perto (≥ 80% da meta).
   ========================================================== */

const LS_SLA_META = 'sac_slaMetaHoras';
let _slaMetaMin = Math.max(1, parseFloat(_lsGet(LS_SLA_META, '72')) || 72) * 60;

function renderSlaMeta(jira) {
  const input = _el('slaMetaHoras');
  if (input && document.activeElement !== input) input.value = Math.round(_slaMetaMin / 60);

  const comSla = jira.filter(t => typeof t.sla === 'number' && t.sla >= 0);
  const semaforo = _el('slaSemaforo');
  const info = _el('slaMetaInfo');
  const confianca = _el('slaConfianca');
  const lista = _el('slaAlertasLista');
  if (!semaforo || !info || !lista) return;

  if (!comSla.length) {
    semaforo.className = 'sla-semaforo';
    semaforo.textContent = '';
    info.textContent = 'Sem SLA registrado no período.';
    if (confianca) {
      confianca.textContent = jira.length
        ? `Cobertura do SLA: 0 de ${jira.length} chamados (0%) · sem base para mediana/p90.`
        : 'Sem chamados Jira no período.';
    }
    lista.innerHTML = '';
    const li = document.createElement('li');
    li.className = 'sla-alerta-vazio';
    li.textContent = 'Nenhum chamado com SLA no período filtrado.';
    lista.appendChild(li);
    return;
  }

  const media = comSla.reduce((a, t) => a + t.sla, 0) / comSla.length;
  const dentro = comSla.filter(t => t.sla <= _slaMetaMin).length;
  const pctDentro = Math.round((dentro / comSla.length) * 100);

  const nivel = media <= _slaMetaMin ? 'ok' : (media <= _slaMetaMin * 1.2 ? 'warn' : 'bad');
  semaforo.className = `sla-semaforo is-${nivel}`;
  semaforo.textContent = nivel === 'ok' ? '● dentro da meta'
    : nivel === 'warn' ? '● perto do limite' : '● acima da meta';
  info.textContent =
    `Meta: ${formatMinutesAsDuration(_slaMetaMin)} · ${pctDentro}% dentro da meta ` +
    `(${dentro} de ${comSla.length} com SLA)`;
  if (confianca) {
    const stats = resumoNumerico(comSla.map(t => t.sla));
    confianca.textContent =
      `Mediana ${formatMinutesAsDuration(stats.mediana)} · p90 ${formatMinutesAsDuration(stats.p90)} · ` +
      `cobertura ${comSla.length} de ${jira.length} chamados ` +
      `(${_fmtPctCurto(coberturaPercentual(comSla.length, jira.length))})` +
      (comSla.length < 10 ? ' · amostra pequena, leia com cautela' : '');
  }

  const estourados = comSla.filter(t => t.sla > _slaMetaMin)
    .sort((a, b) => b.sla - a.sla);
  const perto = comSla.filter(t => t.sla <= _slaMetaMin && t.sla >= _slaMetaMin * 0.8)
    .sort((a, b) => b.sla - a.sla);

  lista.innerHTML = '';
  const addItem = (t, tipo) => {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `sla-alerta-item is-${tipo}`;
    btn.setAttribute('aria-label',
      `Localizar chamado ${t.ticket}, ${tipo === 'bad' ? 'acima da meta' : 'perto da meta'}, ` +
      `SLA ${formatMinutesAsDuration(t.sla)}`);
    const badge = document.createElement('span');
    badge.className = 'sla-alerta-badge';
    badge.textContent = tipo === 'bad' ? 'Estourou' : 'Perto';
    const txt = document.createElement('span');
    txt.className = 'sla-alerta-texto';
    txt.textContent = `${t.ticket} · ${t.cliente || '—'} · ${formatMinutesAsDuration(t.sla)}`;
    txt.title = t.titulo || '';
    btn.append(badge, txt);
    btn.addEventListener('click', () => irParaRegistro('jira', t.ticket));
    li.appendChild(btn);
    lista.appendChild(li);
  };
  estourados.slice(0, 8).forEach(t => addItem(t, 'bad'));
  perto.slice(0, 8).forEach(t => addItem(t, 'warn'));
  if (!estourados.length && !perto.length) {
    const li = document.createElement('li');
    li.className = 'sla-alerta-vazio';
    li.textContent = 'Nenhum chamado estourado ou perto de estourar a meta. 🎉';
    lista.appendChild(li);
  } else if (estourados.length > 8 || perto.length > 8) {
    const li = document.createElement('li');
    li.className = 'sla-alerta-vazio';
    li.textContent = `Mostrando os piores · total: ${estourados.length} estourado(s), ${perto.length} perto do limite.`;
    lista.appendChild(li);
  }
}

_el('slaMetaHoras')?.addEventListener('change', (e) => {
  const horas = parseFloat(String(e.target.value).replace(',', '.'));
  if (!isFinite(horas) || horas <= 0) { e.target.value = Math.round(_slaMetaMin / 60); return; }
  _slaMetaMin = Math.round(horas * 60);
  _lsSet(LS_SLA_META, String(horas));
  renderSlaMeta(_currentJira);
});

/* ==========================================================
   4. TENDÊNCIA vs. MÊS ANTERIOR
   Só no modo "Por mês": compara o mês selecionado com o mês
   de calendário anterior (todos os dados, respeitando origem).
   ========================================================== */

function _metricas(jira, multi) {
  const sla = jira.filter(t => typeof t.sla === 'number' && t.sla >= 0);
  const notas = multi.filter(m => typeof m.avaliacao === 'number' && isFinite(m.avaliacao));
  return {
    jiraTotal: jira.length,
    jiraConcluidos: jira.filter(t => t.status === 'Concluido').length,
    multiTotal: multi.length,
    nota: notas.length ? notas.reduce((a, m) => a + m.avaliacao, 0) / notas.length : null,
    slaMedio: sla.length ? sla.reduce((a, t) => a + t.sla, 0) / sla.length : null
  };
}

function _dadosDoMes(ano, mes) {
  const noMes = (str) => {
    const d = parseBrDate(str);
    return d && d.getFullYear() === ano && (d.getMonth() + 1) === mes;
  };
  return {
    jira: getAllJira().filter(r => noMes(r.criado)),
    multi: getAllMulti().filter(r => noMes(r.data))
  };
}

/** melhorQuando: 'sobe' | 'desce' | 'neutro' */
function _textoTendencia(atual, anterior, rotuloAnterior, melhorQuando) {
  if (atual === null || anterior === null || anterior === undefined) return null;
  if (anterior === 0) {
    return atual === 0 ? null : { texto: `▲ novo vs. ${rotuloAnterior}`, cls: 'is-neutro' };
  }
  const pct = ((atual - anterior) / Math.abs(anterior)) * 100;
  if (Math.abs(pct) < 0.05) return { texto: `= estável vs. ${rotuloAnterior}`, cls: 'is-neutro' };
  const subiu = pct > 0;
  let cls = 'is-neutro';
  if (melhorQuando === 'sobe')   cls = subiu ? 'is-bom' : 'is-ruim';
  if (melhorQuando === 'desce')  cls = subiu ? 'is-ruim' : 'is-bom';
  return {
    texto: `${subiu ? '▲' : '▼'} ${Math.abs(pct).toFixed(1).replace('.', ',')}% vs. ${rotuloAnterior}`,
    cls
  };
}

function renderTendencias(jira, multi) {
  const ids = ['trendJiraTotal', 'trendJiraConcluido', 'trendMultiTotal', 'trendMultiNota', 'trendSla'];
  const limpar = () => ids.forEach(id => {
    const el = _el(id);
    if (el) { el.textContent = ''; el.className = 'kpi-trend'; }
  });

  const modo = document.querySelector('input[name="periodoModo"]:checked')?.value;
  const valMes = _el('periodoMes')?.value;
  if (modo !== 'mes' || !valMes) { limpar(); return; }

  const [ano, mes] = valMes.split('-').map(Number);
  const ant = mes === 1 ? { ano: ano - 1, mes: 12 } : { ano, mes: mes - 1 };
  const rotuloAnt = labelMes(`${ant.ano}-${String(ant.mes).padStart(2, '0')}`);
  const dadosAnt = _dadosDoMes(ant.ano, ant.mes);
  const { jira: jiraAnt, multi: multiAnt } = filtrarPorOrigem(dadosAnt.jira, dadosAnt.multi);

  const atual = _metricas(jira, multi);
  const anterior = _metricas(jiraAnt, multiAnt);
  // Sem nenhum dado no mês anterior, tendência não significa nada.
  if (jiraAnt.length === 0 && multiAnt.length === 0) { limpar(); return; }

  const aplicar = (id, trend) => {
    const el = _el(id);
    if (!el) return;
    el.textContent = trend ? trend.texto : '';
    el.className = 'kpi-trend' + (trend ? ' ' + trend.cls : '');
  };
  aplicar('trendJiraTotal',     _textoTendencia(atual.jiraTotal, anterior.jiraTotal, rotuloAnt, 'neutro'));
  aplicar('trendJiraConcluido', _textoTendencia(atual.jiraConcluidos, anterior.jiraConcluidos, rotuloAnt, 'sobe'));
  aplicar('trendMultiTotal',    _textoTendencia(atual.multiTotal, anterior.multiTotal, rotuloAnt, 'neutro'));
  aplicar('trendMultiNota',     _textoTendencia(atual.nota, anterior.nota, rotuloAnt, 'sobe'));
  aplicar('trendSla',           _textoTendencia(atual.slaMedio, anterior.slaMedio, rotuloAnt, 'desce'));
}

/* ==========================================================
   5. RANKING DE CLIENTES (Jira + Multi360)
   Agrupa por nome normalizado; tempo = soma SLA (Jira) e
   soma das durações (Multi). Top 10 do período filtrado.
   ========================================================== */

let _rankingOrdem = 'volume'; // 'volume' | 'tempo'
let _ultimoRanking = { jira: [], multi: [] };

function renderRanking(jira, multi) {
  _ultimoRanking = { jira, multi };
  const tbody = document.querySelector('#rankingTable tbody');
  if (!tbody) return;

  const mapa = new Map();
  const entrada = (nome) => {
    const chave = _normNome(nome) || 'naoidentificado';
    if (!mapa.has(chave)) {
      mapa.set(chave, { nome: nome || 'Não identificado', jira: 0, multi: 0, tempoJira: 0, tempoMulti: 0 });
    }
    return mapa.get(chave);
  };
  jira.forEach(t => {
    const e = entrada(t.cliente);
    e.jira++;
    if (typeof t.sla === 'number' && t.sla >= 0) e.tempoJira += t.sla;
  });
  multi.forEach(m => {
    const e = entrada(extrairClienteMulti(m.nome));
    e.multi++;
    const tempo = calcTempoAtendimentoMin(m.data, m.dataFinalizacao);
    if (tempo !== null && tempo >= 0) e.tempoMulti += tempo;
  });

  const linhas = [...mapa.values()].map(e => ({
    ...e, total: e.jira + e.multi, tempoTotal: e.tempoJira + e.tempoMulti
  }));
  linhas.sort((a, b) => _rankingOrdem === 'tempo'
    ? (b.tempoTotal - a.tempoTotal) || (b.total - a.total)
    : (b.total - a.total) || (b.tempoTotal - a.tempoTotal));

  tbody.innerHTML = '';
  if (!linhas.length) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 8;
    td.className = 'ranking-vazio';
    td.textContent = 'Sem registros para o período selecionado.';
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }
  linhas.slice(0, 10).forEach((e, i) => {
    const tr = document.createElement('tr');
    const celulas = [
      String(i + 1), e.nome, String(e.jira), String(e.multi), String(e.total),
      e.tempoJira ? formatMinutesAsDuration(e.tempoJira) : '—',
      e.tempoMulti ? formatMinutesAsDuration(e.tempoMulti) : '—',
      e.tempoTotal ? formatMinutesAsDuration(e.tempoTotal) : '—'
    ];
    celulas.forEach((valor, idx) => {
      const td = document.createElement('td');
      if (idx === 1) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ranking-cliente-btn';
        btn.textContent = valor;
        btn.setAttribute('aria-label', `Abrir ficha de ${valor} e filtrar as tabelas por este cliente`);
        btn.addEventListener('click', () => {
          aplicarCrossFiltroCliente(e.nome);
          abrirFichaCliente(e.nome);
        });
        td.appendChild(btn);
      } else {
        td.textContent = valor;
        td.className = 'mono';
      }
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  });
}

function _definirOrdemRanking(ordem) {
  _rankingOrdem = ordem;
  _el('btnRankingVolume')?.classList.toggle('is-ativo', ordem === 'volume');
  _el('btnRankingTempo')?.classList.toggle('is-ativo', ordem === 'tempo');
  renderRanking(_ultimoRanking.jira, _ultimoRanking.multi);
}
_el('btnRankingVolume')?.addEventListener('click', () => _definirOrdemRanking('volume'));
_el('btnRankingTempo')?.addEventListener('click', () => _definirOrdemRanking('tempo'));

/* ==========================================================
   6. BUSCA GLOBAL
   Procura em TODOS os dados (base + importados). Ao escolher,
   troca para "Todo o período" + origem do registro, limpa os
   filtros de tabela, rola até a linha e destaca.
   ========================================================== */

function irParaRegistro(origem, id) {
  const radioTodos = document.querySelector('input[name="periodoModo"][value="todos"]');
  const radioOrigem = document.querySelector(`input[name="origemModo"][value="${origem}"]`);
  if (radioTodos) radioTodos.checked = true;
  if (radioOrigem) radioOrigem.checked = true;
  origemFiltroValue = origem;
  atualizarModoFiltro();
  aplicarFiltro(); // reseta filtros de tabela/cross-filter e renderiza
  prepararPaginaRegistro(origem, id); // salta para a página do registro

  const tabelaId = origem === 'jira' ? 'jiraTable' : 'multiTable';
  // animateTableUpdate troca o tbody após ~180ms; espera a linha existir.
  let tentativas = 0;
  const procurar = () => {
    const linha = document.querySelector(
      `#${tabelaId} tbody tr[data-registro-id="${CSS.escape(String(id))}"]`);
    if (linha) {
      linha.scrollIntoView({ behavior: comportamentoRolagem(), block: 'center' });
      linha.classList.add('linha-destaque');
      setTimeout(() => linha.classList.remove('linha-destaque'), 3000);
    } else if (++tentativas < 12) {
      setTimeout(procurar, 120);
    }
  };
  setTimeout(procurar, 220);
}

function _buscarRegistros(termo) {
  const q = _normNome(termo);
  if (!q) return [];
  const resultados = [];
  for (const t of getAllJira()) {
    if (_normNome(t.ticket).includes(q) || _normNome(t.cliente).includes(q) ||
        _normNome(t.titulo).includes(q)) {
      resultados.push({
        origem: 'jira', id: t.ticket,
        titulo: `${t.ticket} · ${t.cliente || '—'}`,
        detalhe: t.titulo || ''
      });
    }
    if (resultados.length >= 12) return resultados;
  }
  for (const m of getAllMulti()) {
    if (_normNome(m.protocolo).includes(q) || _normNome(m.nome).includes(q)) {
      resultados.push({
        origem: 'multi', id: m.protocolo,
        titulo: `${m.protocolo} · ${extrairClienteMulti(m.nome)}`,
        detalhe: `${m.motivo || ''} · ${m.data || ''}`
      });
    }
    if (resultados.length >= 12) break;
  }
  return resultados;
}

/** Próximo índice ativo da busca (função pura, testável). */
function _proximoIndiceBusca(atual, total, tecla) {
  if (!total) return -1;
  if (tecla === 'ArrowDown') return atual < 0 ? 0 : (atual + 1) % total;
  if (tecla === 'ArrowUp') return atual < 0 ? total - 1 : (atual - 1 + total) % total;
  if (tecla === 'Home') return 0;
  if (tecla === 'End') return total - 1;
  return atual;
}

(function setupBuscaGlobal() {
  const input = _el('buscaGlobal');
  const caixa = _el('buscaResultados');
  if (!input || !caixa) return;
  let resultados = [];
  let ativo = -1;

  const fechar = () => {
    caixa.style.display = 'none';
    caixa.innerHTML = '';
    ativo = -1;
    input.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-activedescendant', '');
  };
  const escolher = r => {
    if (!r) return;
    fechar();
    input.value = '';
    irParaRegistro(r.origem, r.id);
  };
  const marcarAtivo = () => {
    [...caixa.querySelectorAll('.busca-item')].forEach((btn, idx) => {
      const selecionado = idx === ativo;
      btn.classList.toggle('is-ativo', selecionado);
      btn.setAttribute('aria-selected', selecionado ? 'true' : 'false');
      if (selecionado) btn.scrollIntoView({ block: 'nearest' });
    });
    input.setAttribute('aria-activedescendant', ativo >= 0 ? `busca-opcao-${ativo}` : '');
  };
  const mostrar = () => {
    caixa.innerHTML = '';
    ativo = resultados.length ? 0 : -1;
    if (!resultados.length) {
      const div = document.createElement('div');
      div.className = 'busca-vazia';
      div.textContent = 'Nenhum registro encontrado.';
      caixa.appendChild(div);
    }
    resultados.forEach((r, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'busca-item';
      btn.id = `busca-opcao-${idx}`;
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', idx === ativo ? 'true' : 'false');
      const tag = document.createElement('span');
      tag.className = `busca-tag is-${r.origem}`;
      tag.textContent = r.origem === 'jira' ? 'JIRA' : 'MULTI';
      const textos = document.createElement('span');
      textos.className = 'busca-textos';
      const tit = document.createElement('strong');
      tit.textContent = r.titulo;
      const det = document.createElement('small');
      det.textContent = r.detalhe;
      textos.append(tit, det);
      btn.append(tag, textos);
      btn.addEventListener('mouseenter', () => { ativo = idx; marcarAtivo(); });
      btn.addEventListener('click', () => escolher(r));
      caixa.appendChild(btn);
    });
    caixa.style.display = 'block';
    input.setAttribute('aria-expanded', 'true');
    marcarAtivo();
  };

  input.addEventListener('input', () => {
    const termo = input.value.trim();
    if (termo.length < 2) { fechar(); return; }
    resultados = _buscarRegistros(termo);
    mostrar();
  });
  input.addEventListener('keydown', e => {
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key) && resultados.length) {
      e.preventDefault();
      if (caixa.style.display === 'none') mostrar();
      ativo = _proximoIndiceBusca(ativo, resultados.length, e.key);
      marcarAtivo();
    } else if (e.key === 'Enter' && resultados.length) {
      e.preventDefault();
      escolher(resultados[ativo >= 0 ? ativo : 0]);
    } else if (e.key === 'Escape') {
      fechar();
    }
  });
  document.addEventListener('click', e => {
    if (!caixa.contains(e.target) && e.target !== input) fechar();
  });
})();

/* ==========================================================
   6b. FICHA DO CLIENTE (drawer acessível)
   Volumes/SLA/nota do período selecionado; tendência mensal do
   histórico completo. Tudo via textContent (sem HTML de dados).
   ========================================================== */

let _fichaUltimoFoco = null;

function _registrosDoCliente(nome, jira, multi) {
  const alvo = _normNome(nome);
  return {
    jira: (jira || []).filter(t => _normNome(t.cliente) === alvo),
    multi: (multi || []).filter(m => _normNome(extrairClienteMulti(m.nome)) === alvo)
  };
}
function _topContagens(lista, campo, limite) {
  return sortEntriesDesc(countBy(lista, r => r[campo] || '—')).slice(0, limite || 5);
}

function abrirFichaCliente(nome) {
  const drawer = _el('fichaCliente');
  const overlay = _el('fichaClienteOverlay');
  const corpo = _el('fichaClienteCorpo');
  const titulo = _el('fichaClienteTitulo');
  if (!drawer || !overlay || !corpo || !titulo) return;
  _fichaUltimoFoco = document.activeElement;
  titulo.textContent = nome || 'Cliente';
  corpo.textContent = '';

  const periodo = _registrosDoCliente(nome, _currentJira, _currentMulti);
  const historico = _registrosDoCliente(nome, getAllJira(), getAllMulti());
  const slaValores = periodo.jira
    .filter(t => typeof t.sla === 'number' && t.sla >= 0).map(t => t.sla);
  const slaStats = resumoNumerico(slaValores);
  const notas = periodo.multi
    .filter(m => typeof m.avaliacao === 'number' && isFinite(m.avaliacao))
    .map(m => m.avaliacao);
  const notaMedia = notas.length ? notas.reduce((a, b) => a + b, 0) / notas.length : null;

  const secao = (tituloSecao) => {
    const sec = document.createElement('section');
    sec.className = 'ficha-secao';
    const h = document.createElement('h3');
    h.textContent = tituloSecao;
    sec.appendChild(h);
    corpo.appendChild(sec);
    return sec;
  };
  const linha = (pai, rotulo, valor) => {
    const p = document.createElement('p');
    p.className = 'ficha-linha';
    const span = document.createElement('span');
    span.textContent = rotulo;
    const strong = document.createElement('strong');
    strong.textContent = valor;
    p.append(span, strong);
    pai.appendChild(p);
  };

  const resumo = secao('Resumo do período selecionado');
  linha(resumo, 'Chamados Jira', String(periodo.jira.length));
  linha(resumo, 'Atendimentos Multi', String(periodo.multi.length));
  linha(resumo, 'SLA mediano', slaStats.mediana === null
    ? 'sem SLA no período' : formatMinutesAsDuration(slaStats.mediana));
  linha(resumo, 'Cobertura do SLA',
    `${slaValores.length} de ${periodo.jira.length} (${_fmtPctCurto(coberturaPercentual(slaValores.length, periodo.jira.length))})`);
  linha(resumo, 'Nota média', notaMedia === null
    ? 'sem avaliações no período' : notaMedia.toFixed(1).replace('.', ','));
  linha(resumo, 'Cobertura da nota',
    `${notas.length} de ${periodo.multi.length} (${_fmtPctCurto(coberturaPercentual(notas.length, periodo.multi.length))})`);

  const tendencia = secao('Tendência mensal (histórico completo)');
  const porMes = new Map();
  const somarMes = (dataStr, origem) => {
    const d = parseBrDate(dataStr);
    if (!d) return;
    const chave = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    if (!porMes.has(chave)) porMes.set(chave, { jira: 0, multi: 0 });
    porMes.get(chave)[origem]++;
  };
  historico.jira.forEach(t => somarMes(t.criado, 'jira'));
  historico.multi.forEach(m => somarMes(m.data, 'multi'));
  const meses = [...porMes.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-6);
  if (!meses.length) {
    const p = document.createElement('p');
    p.textContent = 'Sem registros com data válida no histórico.';
    tendencia.appendChild(p);
  } else {
    meses.forEach(([chave, valores]) => {
      linha(tendencia, labelMes(chave), `Jira ${valores.jira} · Multi ${valores.multi}`);
    });
  }

  const motivos = secao('Principais motivos e status (período)');
  const topMotivos = _topContagens(periodo.multi, 'motivo', 5);
  const topStatus = _topContagens(periodo.jira, 'status', 5);
  if (!topMotivos.length && !topStatus.length) {
    const p = document.createElement('p');
    p.textContent = 'Sem registros no período selecionado.';
    motivos.appendChild(p);
  }
  topMotivos.forEach(([rotulo, total]) => linha(motivos, `Motivo · ${rotulo}`, String(total)));
  topStatus.forEach(([rotulo, total]) => linha(motivos, `Status · ${rotulo}`, String(total)));

  const recentes = secao('Registros recentes (período)');
  const listaRecentes = [
    ...periodo.jira.map(t => ({
      data: parseBrDate(t.criado), id: t.ticket, origem: 'Jira',
      detalhe: `${t.status || '—'} · ${t.criado || 'sem data'}` +
        (typeof t.sla === 'number' ? ` · SLA ${formatMinutesAsDuration(t.sla)}` : '')
    })),
    ...periodo.multi.map(m => ({
      data: parseBrDate(m.data), id: m.protocolo, origem: 'Multi',
      detalhe: `${m.motivo || '—'} · ${m.data || 'sem data'}` +
        (typeof m.avaliacao === 'number' ? ` · nota ${m.avaliacao.toFixed(1).replace('.', ',')}` : '')
    }))
  ].sort((a, b) => (b.data || 0) - (a.data || 0)).slice(0, 8);
  if (!listaRecentes.length) {
    const p = document.createElement('p');
    p.textContent = 'Nenhum registro recente no período.';
    recentes.appendChild(p);
  } else {
    const ul = document.createElement('ul');
    ul.className = 'ficha-recentes';
    listaRecentes.forEach(r => {
      const li = document.createElement('li');
      const strong = document.createElement('strong');
      strong.textContent = `${r.origem} ${r.id}`;
      const span = document.createElement('span');
      span.textContent = r.detalhe;
      li.append(strong, span);
      ul.appendChild(li);
    });
    recentes.appendChild(ul);
  }

  const nota = document.createElement('p');
  nota.className = 'ficha-nota';
  nota.textContent = 'As tabelas já foram filtradas por este cliente (chip de filtro cruzado). ' +
    'KPIs e gráficos continuam mostrando o período inteiro.';
  corpo.appendChild(nota);

  overlay.hidden = false;
  drawer.hidden = false;
  document.body.classList.add('ficha-aberta');
  _el('btnFecharFichaCliente')?.focus();
}

function fecharFichaCliente() {
  const drawer = _el('fichaCliente');
  const overlay = _el('fichaClienteOverlay');
  if (!drawer || drawer.hidden) return;
  drawer.hidden = true;
  if (overlay) overlay.hidden = true;
  document.body.classList.remove('ficha-aberta');
  if (_fichaUltimoFoco && typeof _fichaUltimoFoco.focus === 'function') {
    _fichaUltimoFoco.focus();
  }
  _fichaUltimoFoco = null;
}
_el('btnFecharFichaCliente')?.addEventListener('click', fecharFichaCliente);
_el('fichaClienteOverlay')?.addEventListener('click', fecharFichaCliente);
document.addEventListener('keydown', e => {
  const drawer = _el('fichaCliente');
  if (!drawer || drawer.hidden) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    fecharFichaCliente();
  } else if (e.key === 'Tab') {
    const focaveis = [...drawer.querySelectorAll(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')]
      .filter(el => !el.disabled && el.getClientRects().length > 0);
    if (!focaveis.length) return;
    const primeiro = focaveis[0];
    const ultimo = focaveis[focaveis.length - 1];
    if (e.shiftKey && document.activeElement === primeiro) {
      e.preventDefault();
      ultimo.focus();
    } else if (!e.shiftKey && document.activeElement === ultimo) {
      e.preventDefault();
      primeiro.focus();
    }
  }
});

/* ==========================================================
   7. FILTROS NA URL + FILTROS SALVOS
   Estado: modo/mês/intervalo/origem + filtros das tabelas.
   URL via history.replaceState (sem recarregar). Salvos no
   localStorage com nome dado pelo usuário.
   ========================================================== */

const LS_FILTROS = 'sac_filtrosSalvos';

function _estadoFiltros() {
  return {
    modo: document.querySelector('input[name="periodoModo"]:checked')?.value || 'mes',
    mes: _el('periodoMes')?.value || '',
    inicio: _el('periodoInicio')?.value || '',
    fim: _el('periodoFim')?.value || '',
    origem: origemFiltroValue,
    jc: jiraClienteFiltroValue, jt: jiraTipoFiltroValue, jp: jiraPrioFiltroValue,
    mc: multiClienteFiltroValue, mm: multiMotivoFiltroValue, mn: multiNotaFiltroValue
  };
}

function _sincronizarUrl() {
  try {
    const e = _estadoFiltros();
    const params = new URLSearchParams();
    params.set('modo', e.modo);
    if (e.modo === 'mes' && e.mes) params.set('mes', e.mes);
    if (e.modo === 'intervalo') {
      if (e.inicio) params.set('inicio', e.inicio);
      if (e.fim) params.set('fim', e.fim);
    }
    if (e.origem !== 'todos') params.set('origem', e.origem);
    [['jc', e.jc], ['jt', e.jt], ['jp', e.jp], ['mc', e.mc], ['mm', e.mm], ['mn', e.mn]]
      .forEach(([k, v]) => { if (v && v !== 'all') params.set(k, v); });
    // Preserva layout/reuniao do link compartilhável (personalizacao.js)
    try {
      const atuais = new URLSearchParams(location.search);
      ['layout', 'reuniao'].forEach(k => { if (atuais.get(k)) params.set(k, atuais.get(k)); });
    } catch (e2) { /* segue sem */ }
    const qs = params.toString();
    history.replaceState(null, '', qs ? `${location.pathname}?${qs}` : location.pathname);
  } catch (err) { /* file:// ou URL restrita: segue sem sincronizar */ }
}

function _aplicarEstadoFiltros(e) {
  if (!e || typeof e !== 'object') return;
  const modo = ['mes', 'intervalo', 'todos'].includes(e.modo) ? e.modo : 'mes';
  const radioModo = document.querySelector(`input[name="periodoModo"][value="${modo}"]`);
  if (radioModo) radioModo.checked = true;
  if (e.mes && [..._el('periodoMes').options].some(o => o.value === e.mes)) {
    _el('periodoMes').value = e.mes;
  }
  if (e.inicio) _el('periodoInicio').value = e.inicio;
  if (e.fim) _el('periodoFim').value = e.fim;
  const origem = ['todos', 'jira', 'multi'].includes(e.origem) ? e.origem : 'todos';
  const radioOrigem = document.querySelector(`input[name="origemModo"][value="${origem}"]`);
  if (radioOrigem) radioOrigem.checked = true;
  origemFiltroValue = origem;
  atualizarModoFiltro();
  aplicarFiltro(); // renderiza e reseta filtros de tabela

  // Reaplica filtros de tabela (só se a opção existe no período)
  const setTabela = (selectId, valor, setter) => {
    const sel = _el(selectId);
    if (sel && valor && [...sel.options].some(o => o.value === valor)) {
      sel.value = valor;
      setter(valor);
    }
  };
  setTabela('jiraClienteFiltro', e.jc, v => { jiraClienteFiltroValue = v; });
  setTabela('jiraTipoFiltro', e.jt, v => { jiraTipoFiltroValue = v; });
  setTabela('jiraPrioFiltro', e.jp, v => { jiraPrioFiltroValue = v; });
  setTabela('multiClienteFiltro', e.mc, v => { multiClienteFiltroValue = v; });
  setTabela('multiMotivoFiltro', e.mm, v => { multiMotivoFiltroValue = v; });
  setTabela('multiNotaFiltro', e.mn, v => { multiNotaFiltroValue = v; });
  renderJiraTable(_currentJira);
  renderMultiTable(_currentMulti);
  _sincronizarUrl();
}

function _lerFiltrosSalvos() {
  try {
    const parsed = JSON.parse(_lsGet(LS_FILTROS, '[]'));
    return Array.isArray(parsed) ? parsed.filter(f => f && f.nome && f.estado) : [];
  } catch (e) { return []; }
}

function renderFiltrosSalvos() {
  const lista = _el('filtrosSalvosLista');
  if (!lista) return;
  lista.innerHTML = '';
  const salvos = _lerFiltrosSalvos();
  if (!salvos.length) {
    const li = document.createElement('li');
    li.className = 'filtro-salvo-vazio';
    li.textContent = 'Nenhum filtro salvo ainda.';
    lista.appendChild(li);
    return;
  }
  salvos.forEach((f, idx) => {
    const li = document.createElement('li');
    li.className = 'filtro-salvo-item';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'filtro-salvo-aplicar';
    btn.textContent = f.nome;
    btn.title = 'Aplicar este filtro';
    btn.addEventListener('click', () => _aplicarEstadoFiltros(f.estado));
    const excluir = document.createElement('button');
    excluir.type = 'button';
    excluir.className = 'filtro-salvo-excluir';
    excluir.textContent = '✕';
    excluir.setAttribute('aria-label', `Excluir filtro ${f.nome}`);
    excluir.addEventListener('click', () => {
      const atuais = _lerFiltrosSalvos();
      atuais.splice(idx, 1);
      _lsSet(LS_FILTROS, JSON.stringify(atuais));
      renderFiltrosSalvos();
    });
    li.append(btn, excluir);
    lista.appendChild(li);
  });
}

_el('btnSalvarFiltro')?.addEventListener('click', () => {
  const input = _el('filtroNome');
  const nome = (input?.value || '').trim();
  if (!nome) { input?.focus(); return; }
  const salvos = _lerFiltrosSalvos().filter(f => f.nome !== nome);
  salvos.push({ nome, estado: _estadoFiltros() });
  _lsSet(LS_FILTROS, JSON.stringify(salvos));
  if (input) input.value = '';
  renderFiltrosSalvos();
});

/* ==========================================================
   8. MODO APRESENTAÇÃO
   Esconde sidebar, tabelas, ranking e busca; mantém KPIs,
   SLA e gráficos. Usa Fullscreen API quando disponível.
   ========================================================== */

function _definirApresentacao(ativo) {
  document.body.classList.toggle('apresentacao', ativo);
  const sair = _el('btnSairApresentacao');
  if (sair) sair.style.display = ativo ? 'block' : 'none';
  if (ativo) {
    document.documentElement.requestFullscreen?.().catch(() => { /* sem fullscreen: só o layout limpo */ });
  } else if (document.fullscreenElement) {
    document.exitFullscreen?.().catch(() => {});
  }
  // Gráficos precisam redesenhar na nova largura
  setTimeout(() => renderDashboard(_currentJira, _currentMulti), 120);
}

_el('btnApresentacao')?.addEventListener('click', () => _definirApresentacao(true));
_el('btnSairApresentacao')?.addEventListener('click', () => _definirApresentacao(false));
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement && document.body.classList.contains('apresentacao')) {
    _definirApresentacao(false);
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && document.body.classList.contains('apresentacao')) {
    _definirApresentacao(false);
  }
});

/* ==========================================================
   9. TEMA CLARO/ESCURO
   Variáveis CSS via html[data-tema="escuro"]; cores dos
   gráficos (canvas) acompanham mutando COLORS e redesenhando.
   ========================================================== */

const LS_TEMA = 'sac_tema';

function _aplicarTema(tema, redesenhar) {
  const escuro = tema === 'escuro';
  if (escuro) document.documentElement.dataset.tema = 'escuro';
  else delete document.documentElement.dataset.tema;
  const btn = _el('btnTema');
  if (btn) btn.textContent = escuro ? '☀️' : '🌙';
  COLORS.ink  = escuro ? '#E6EDF7' : '#1B2A4A';
  COLORS.mute = escuro ? '#9FB0C9' : '#64708C';
  COLORS.grid = escuro ? 'rgba(159,176,201,.16)' : 'rgba(18,56,119,.10)';
  COLORS.line = escuro ? 'rgba(159,176,201,.28)' : 'rgba(18,56,119,.18)';
  if (redesenhar) renderDashboard(_currentJira, _currentMulti);
}

_el('btnTema')?.addEventListener('click', () => {
  const novo = document.documentElement.dataset.tema === 'escuro' ? 'claro' : 'escuro';
  _lsSet(LS_TEMA, novo);
  _aplicarTema(novo, true);
});

/* ==========================================================
   INTEGRAÇÃO COM O FLUXO EXISTENTE
   Envolve renderDashboard/aplicarFiltro sem mudar o original.
   ========================================================== */

const _renderDashboardOriginal = renderDashboard;
renderDashboard = function (jira, multi) {
  _renderDashboardOriginal(jira, multi);
  atualizarEstadoVazio();
  renderSlaMeta(jira);
  renderTendencias(jira, multi);
  renderRanking(jira, multi);
};

const _aplicarFiltroOriginal = aplicarFiltro;
aplicarFiltro = function () {
  _aplicarFiltroOriginal();
  _sincronizarUrl();
};

// Filtros de tabela também refletem na URL
['jiraClienteFiltro', 'jiraTipoFiltro', 'jiraPrioFiltro',
 'multiClienteFiltro', 'multiMotivoFiltro', 'multiNotaFiltro']
  .forEach(id => _el(id)?.addEventListener('change', _sincronizarUrl));

/* ---------- Inicialização das melhorias ---------- */
_aplicarTema(_lsGet(LS_TEMA, 'claro'), false);
renderFiltrosSalvos();

// Estado vindo da URL (link compartilhado) tem prioridade
(function aplicarUrlInicial() {
  let params;
  try { params = new URLSearchParams(location.search); } catch (e) { params = null; }
  if (params && [...params.keys()].length) {
    _aplicarEstadoFiltros({
      modo: params.get('modo') || 'mes',
      mes: params.get('mes') || '',
      inicio: params.get('inicio') || '',
      fim: params.get('fim') || '',
      origem: params.get('origem') || 'todos',
      jc: params.get('jc') || 'all', jt: params.get('jt') || 'all', jp: params.get('jp') || 'all',
      mc: params.get('mc') || 'all', mm: params.get('mm') || 'all', mn: params.get('mn') || 'all'
    });
  } else {
    renderDashboard(_currentJira, _currentMulti);
    _sincronizarUrl();
  }
})();
