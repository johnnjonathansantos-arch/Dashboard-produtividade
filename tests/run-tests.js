#!/usr/bin/env node
/* =========================================================
   Testes do Painel SAC · apLIS — Node puro, sem dependências.
   Uso:  node tests/run-tests.js     (a partir da raiz do projeto)
   Cobre: parser XLSX (ZIP stored/deflate, sharedStrings,
   entidades XML), normalização Jira/Multi, deduplicação,
   datas brasileiras, durações/SLA e escapeHtml.
   As funções são extraídas dos arquivos do painel (script.js
   e excel-import.js) para testar o código real, sem DOM.
   ========================================================= */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const RAIZ = path.join(__dirname, '..');

/** Extrai o código de uma função (declarada) pelo nome, com chaves balanceadas. */
function extrairFuncao(codigo, nome) {
  const re = new RegExp(`(?:async\\s+)?function\\s+${nome}\\s*\\(`);
  const m = re.exec(codigo);
  if (!m) throw new Error(`Função não encontrada: ${nome}`);
  let i = codigo.indexOf('{', m.index);
  let profundidade = 0;
  const inicio = m.index;
  for (; i < codigo.length; i++) {
    if (codigo[i] === '{') profundidade++;
    else if (codigo[i] === '}') {
      profundidade--;
      if (profundidade === 0) return codigo.slice(inicio, i + 1);
    }
  }
  throw new Error(`Chaves desbalanceadas em ${nome}`);
}

const scriptJs = fs.readFileSync(path.join(RAIZ, 'script.js'), 'utf8');
const importJs = fs.readFileSync(path.join(RAIZ, 'excel-import.js'), 'utf8');
const melhoriasJs = fs.readFileSync(path.join(RAIZ, 'melhorias.js'), 'utf8');

const nomesScript = ['escapeHtml', 'parseBrDate', 'formatMinutesAsDuration', 'calcTempoAtendimentoMin',
  'resolverRotulosGrafico', 'calcMetricasJira', 'calcMetricasMulti',
  '_valoresNumericosValidos', 'percentilValores', 'medianaValores', 'resumoNumerico',
  'coberturaPercentual', 'topNComOutros', 'paginarLista', '_valorOrdenacaoTabela',
  'compararValoresTabela', 'ordenarRegistrosTabela', 'qualidadeDados',
  '_clonarEstadoImportacao'];
const nomesImport = [
  'decodeUtf8Uint8', 'decompressDeflateAsync', 'parseXlsxAsync', 'extractZipEntriesRaw',
  'parseSharedStrings', 'parseSheetXml', 'colRefToIndex', 'decodeXmlEntities',
  'detectarFormatoJira', 'detectarFormatoMulti', 'mapearColunas', 'normalizeDataExcel',
  'detectarMesPredom', 'parseDurationToMinutes', 'normalizarRegistroJira',
  'normalizarRegistroMulti', 'deduplicarJira', 'deduplicarMulti', '_extrairClienteJiraFn',
  '_chaveRegistroImportacao', '_camposPresentesImportacao', '_valorVazioImportacao',
  '_semMetadadosImportacao', '_mesclarRegistroImportacao', '_formatarValorDiff',
  '_diffRegistroImportacao', '_classificarImportacao'
];
const nomesMelhorias = ['_proximoIndiceBusca'];

// Avalia só as funções puras (sem DOM/localStorage)
const camposUpsert = importJs.slice(
  importJs.indexOf('const _CAMPOS_UPSERT'),
  importJs.indexOf('\n};', importJs.indexOf('const _CAMPOS_UPSERT')) + 3);
const codigoFuncoes = [
  camposUpsert,
  ...nomesScript.map(n => extrairFuncao(scriptJs, n)),
  ...nomesImport.map(n => extrairFuncao(importJs, n)),
  ...nomesMelhorias.map(n => extrairFuncao(melhoriasJs, n))
].join('\n');
const F = new Function(
  `${codigoFuncoes}\nreturn { ${[...nomesScript, ...nomesImport, ...nomesMelhorias].join(', ')} };`)();

/* ---------- Mini framework ---------- */
let passaram = 0, falharam = 0;
const falhas = [];
function teste(nome, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { passaram++; console.log(`  ✓ ${nome}`); })
    .catch(err => {
      falharam++;
      falhas.push(`${nome}: ${err.message}`);
      console.log(`  ✗ ${nome}\n      ${err.message}`);
    });
}
function igual(atual, esperado, msg) {
  const a = JSON.stringify(atual), e = JSON.stringify(esperado);
  if (a !== e) throw new Error(`${msg || 'valores diferem'} — esperado ${e}, obtido ${a}`);
}
function ok(cond, msg) { if (!cond) throw new Error(msg || 'condição falsa'); }

/* ---------- Construtor de XLSX de teste (ZIP stored/deflate) ---------- */
function crc32(buf) {
  let tabela = crc32._t;
  if (!tabela) {
    tabela = crc32._t = [];
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      tabela[n] = c >>> 0;
    }
  }
  let crc = 0xFFFFFFFF;
  for (const b of buf) crc = tabela[(crc ^ b) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

/** entradas: [{nome, conteudo(string), metodo: 0=stored | 8=deflate}] */
function montarZip(entradas) {
  const locais = [], centrais = [];
  let offset = 0;
  for (const e of entradas) {
    const nome = Buffer.from(e.nome, 'utf8');
    const dados = Buffer.from(e.conteudo, 'utf8');
    const comprimido = e.metodo === 8 ? zlib.deflateRawSync(dados) : dados;
    const crc = crc32(dados);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(e.metodo, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comprimido.length, 18);
    local.writeUInt32LE(dados.length, 22);
    local.writeUInt16LE(nome.length, 26);
    locais.push(local, nome, comprimido);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(e.metodo, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(comprimido.length, 20);
    central.writeUInt32LE(dados.length, 24);
    central.writeUInt16LE(nome.length, 28);
    central.writeUInt32LE(offset, 42);
    centrais.push(central, nome);

    offset += 30 + nome.length + comprimido.length;
  }
  const inicioCentral = offset;
  const tamanhoCentral = centrais.reduce((a, b) => a + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entradas.length, 8);
  eocd.writeUInt16LE(entradas.length, 10);
  eocd.writeUInt32LE(tamanhoCentral, 12);
  eocd.writeUInt32LE(inicioCentral, 16);
  const zip = Buffer.concat([...locais, ...centrais, eocd]);
  return zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength);
}

function xlsxDeTeste(metodo) {
  const shared = `<?xml version="1.0" encoding="UTF-8"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="6" uniqueCount="6">
<si><t>Ticket</t></si><si><t>Título</t></si><si><t>Status</t></si>
<si><t>SAC-9999</t></si><si><t>Lab &amp; Cia - erro &lt;grave&gt;</t></si><si><t>Concluido</t></si>
</sst>`;
  const sheet = `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>
<row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2" t="s"><v>4</v></c><c r="C2" t="s"><v>5</v></c></row>
<row r="3"><c r="A3" t="inlineStr"><is><t>SAC-8888</t></is></c><c r="C3"><v>46200.5</v></c></row>
</sheetData></worksheet>`;
  return montarZip([
    { nome: 'xl/sharedStrings.xml', conteudo: shared, metodo },
    { nome: 'xl/worksheets/sheet1.xml', conteudo: sheet, metodo }
  ]);
}

/* ---------- Testes ---------- */
(async () => {
  console.log('Datas e durações (SLA)');
  await teste('parseBrDate válida com hora', () => {
    const d = F.parseBrDate('05/01/2026 17:46');
    igual([d.getDate(), d.getMonth() + 1, d.getFullYear(), d.getHours(), d.getMinutes()],
      [5, 1, 2026, 17, 46]);
  });
  await teste('parseBrDate rejeita 31/02 (não rola o mês)', () => {
    igual(F.parseBrDate('31/02/2026 10:00'), null);
  });
  await teste('parseBrDate aceita sem hora e dia/mês curtos', () => {
    ok(F.parseBrDate('5/1/2026') instanceof Date);
    igual(F.parseBrDate('lixo'), null);
    igual(F.parseBrDate(''), null);
  });
  await teste('formatMinutesAsDuration', () => {
    igual(F.formatMinutesAsDuration(3075), '2d 3h 15min');
    igual(F.formatMinutesAsDuration(45), '0h 45min');
    igual(F.formatMinutesAsDuration(null), '—');
    igual(F.formatMinutesAsDuration(1679.6), '1d 4h 0min'); // regressão: nunca "60min"
    igual(F.formatMinutesAsDuration(59.6), '1h 0min');
    igual(F.formatMinutesAsDuration(1439.6), '1d 0h 0min');
  });
  await teste('calcTempoAtendimentoMin', () => {
    igual(F.calcTempoAtendimentoMin('01/08/2026 10:00', '01/08/2026 11:30'), 90);
    igual(F.calcTempoAtendimentoMin('01/08/2026 11:30', '01/08/2026 10:00'), null);
    igual(F.calcTempoAtendimentoMin('', '01/08/2026 10:00'), null);
  });
  await teste('parseDurationToMinutes (SLA textual)', () => {
    igual(F.parseDurationToMinutes('2d 3h 15min'), 3075);
    igual(F.parseDurationToMinutes('3h 15min'), 195);
    igual(F.parseDurationToMinutes('45min'), 45);
    igual(F.parseDurationToMinutes('sem prazo'), null);
  });
  await teste('escapeHtml neutraliza payload', () => {
    igual(F.escapeHtml('<img src=x onerror="alert(1)">'),
      '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
  });

  console.log('Parser XLSX');
  await teste('XLSX deflate + sharedStrings + entidades', async () => {
    const sheets = await F.parseXlsxAsync(xlsxDeTeste(8));
    igual(sheets.length, 1);
    igual(sheets[0].rows[0], ['Ticket', 'Título', 'Status']);
    igual(sheets[0].rows[1], ['SAC-9999', 'Lab & Cia - erro <grave>', 'Concluido']);
    igual(sheets[0].rows[2][0], 'SAC-8888'); // inlineStr
    igual(sheets[0].rows[2][2], '46200.5');  // número cru (serial)
  });
  await teste('XLSX stored (sem compressão)', async () => {
    const sheets = await F.parseXlsxAsync(xlsxDeTeste(0));
    igual(sheets[0].rows[1][0], 'SAC-9999');
  });
  await teste('arquivo inválido é rejeitado', async () => {
    let erro = null;
    try { await F.parseXlsxAsync(new TextEncoder().encode('não é zip').buffer); }
    catch (e) { erro = e; }
    ok(erro && /XLSX\/ZIP/.test(erro.message), 'deveria lançar erro de formato');
  });
  await teste('decodeXmlEntities sem decodificar duas vezes', () => {
    igual(F.decodeXmlEntities('&amp;lt;'), '&lt;');
    igual(F.decodeXmlEntities('a &lt; b &amp; c &#65; &#x42;'), 'a < b & c A B');
  });
  await teste('colRefToIndex', () => {
    igual([F.colRefToIndex('A'), F.colRefToIndex('C'), F.colRefToIndex('AA')], [0, 2, 26]);
  });

  console.log('Normalização e importação');
  await teste('normalizeDataExcel: formatos e serial com hora', () => {
    igual(F.normalizeDataExcel('05/01/2026 17:46'), '05/01/2026 17:46');
    igual(F.normalizeDataExcel('05/01/2026'), '05/01/2026 00:00');
    igual(F.normalizeDataExcel('2026-01-05T17:46:00'), '05/01/2026 17:46');
    // serial 46200.5 = 2026-06-27 12:00 (meio-dia)
    igual(F.normalizeDataExcel('46200.5'), '27/06/2026 12:00');
    igual(F.normalizeDataExcel('abc'), null);
  });
  await teste('detectarFormato + mapearColunas (alias específico vence)', () => {
    const rows = [['Protocolo', 'Motivo', 'Data encerramento', 'Data início']];
    igual(F.detectarFormatoMulti(rows), 0);
    const mapa = F.mapearColunas(rows[0], {
      data: ['data início', 'data'], datafim: ['data encerramento', 'encerramento']
    });
    igual(mapa, { data: 3, datafim: 2 });
    igual(F.detectarFormatoJira([['Ticket', 'Título', 'Status']]), 0);
    igual(F.detectarFormatoJira([['foo', 'bar']]), -1);
  });
  await teste('normalizarRegistroJira: SLA textual e numérico', () => {
    const colMap = { ticket: 0, titulo: 1, status: 2, criado: 3, sla: 4, classe: 5 };
    const reg = F.normalizarRegistroJira(
      ['SAC-1', 'Lab X - problema', 'Done', '01/08/2026 10:00', '2d 3h 15min', 'Alta'],
      colMap, F._extrairClienteJiraFn);
    igual(reg.sla, 3075);
    igual(reg.status, 'Concluido');
    igual(reg.classe, 'A');
    igual(reg.cliente, 'Lab X');
    const reg2 = F.normalizarRegistroJira(
      ['SAC-2', 'Lab Y - outro', 'Em análise', '01/08/2026', '1440', 'C'],
      colMap, F._extrairClienteJiraFn);
    igual(reg2.sla, 1440);
    igual(F.normalizarRegistroJira(['', '', '', '', '', ''], colMap, F._extrairClienteJiraFn), null);
  });
  await teste('normalizarRegistroMulti: nota com vírgula', () => {
    const colMap = { protocolo: 0, motivo: 1, nome: 2, data: 3, avaliacao: 4 };
    const reg = F.normalizarRegistroMulti(
      ['123', 'Dúvida', 'Lab X - Maria', '01/08/2026 10:00', '9,5'], colMap);
    igual(reg.avaliacao, 9.5);
    igual(F.normalizarRegistroMulti(['', '', '', '', ''], colMap), null);
  });
  await teste('deduplicação Jira/Multi', () => {
    const { unicos, duplicatas } = F.deduplicarJira(
      [{ ticket: 'SAC-1' }],
      [{ ticket: 'SAC-1' }, { ticket: 'SAC-2' }, { ticket: 'SAC-2' }]);
    igual([unicos.length, duplicatas], [1, 2]);
    const m = F.deduplicarMulti([{ protocolo: '9' }], [{ protocolo: '9' }, { protocolo: '10' }]);
    igual([m.unicos.length, m.duplicatas], [1, 1]);
  });
  await teste('detectarMesPredom', () => {
    igual(F.detectarMesPredom(['01/08/2026 10:00', '02/08/2026 10:00', '01/09/2026 10:00']), '2026-08');
    igual(F.detectarMesPredom([]), null);
  });

  console.log('Personalização e inteligência');
  const P = require('../personalizacao.js');
  await teste('variação percentual e semáforo por classe', () => {
    igual(Math.round(P._pctVariacao(120, 100)), 20);
    igual(P._pctVariacao(10, 0), null);
    igual(P._semaforoClasse(60, 60), 'verde');
    igual(P._semaforoClasse(70, 60), 'amarelo');
    igual(P._semaforoClasse(90, 60), 'vermelho');
    igual(P._semaforoClasse(null, 60), 'sem-dados');
  });
  await teste('previsão de fechamento do mês', () => {
    igual(P._previsaoMes(100, 10, 30).projetado, 300);
    igual(P._previsaoMes(100, 0, 30), null);
  });
  await teste('alertas automáticos (SLA e cliente que dobrou)', () => {
    const a = P._gerarAlertas(
      { slaMedio: 120, jiraTotal: 50, nota: 9 },
      { slaMedio: 100, jiraTotal: 50, nota: 9 },
      { 'Lab X': 10 }, { 'Lab X': 4 });
    igual(a.length, 2);
    igual(P._gerarAlertas({slaMedio:100,jiraTotal:10,nota:9},{slaMedio:100,jiraTotal:10,nota:9},{},{}).length, 0);
  });
  await teste('layout codifica/decodifica para URL da reunião', () => {
    const obj = { alertas: { oculto: true, ordem: 2 }, 'kpi-nota': { fixado: true } };
    igual(P._decodificarLayout(P._codificarLayout(obj)), obj);
    igual(P._decodificarLayout('lixo!!!'), null);
  });

  await teste('migração do layout v1 -> v2 preserva preferências', () => {
    const antigo = {
      alertas: { tamanho: 'g', oculto: false, ordem: 3, fixado: true },
      previsao: { tamanho: 'p' },
      grade: { tamanho: 'g' },
      'kpi-nota': { fixado: true }
    };
    const m = P._migrarLayout(JSON.parse(JSON.stringify(antigo)));
    igual(m.__versao, 2);
    igual(m.alertas, { oculto: false, ordem: 3, fixado: true }); // 'g' desfeito, resto fica
    igual(m.previsao, { tamanho: 'p' });
    igual(m.grade, { tamanho: 'g' }); // bloco antigo não é mexido
    igual(P._migrarLayout(m), m); // idempotente
    igual(P._migrarLayout(null), { __versao: 2 });
    igual(P._migrarLayout('lixo'), { __versao: 2 });
  });

  console.log('Evolução do SLA, rótulos e variação da nota');
  await teste('agrupar SLA por mês (ordem, média, sem SLA)', () => {
    const serie = P._agruparSlaPorMes([
      { chave: '2026-11', rotulo: 'Nov 2026', sla: 1200 },
      { chave: '2026-08', rotulo: 'Ago 2026', sla: 2800 },
      { chave: '2026-08', rotulo: 'Ago 2026', sla: 2900 },
      { chave: '2026-08', rotulo: 'Ago 2026', sla: null },
      { chave: '2026-10', rotulo: 'Out 2026', sla: null },
      { chave: '2026-11', rotulo: 'Nov 2026', sla: 1600 },
      null, { sla: 10 }
    ]);
    igual(serie.map(m => m.chave), ['2026-08', '2026-10', '2026-11']);
    igual([serie[0].media, serie[0].n, serie[0].total], [2850, 2, 3]);
    igual([serie[1].media, serie[1].n], [null, 0]);
    igual(serie[2].media, 1400);
    igual(P._rotuloDuracaoCurta(21600), '15d');
    igual(P._rotuloDuracaoCurta(2858), '1d 23h');
    igual(P._rotuloDuracaoCurta(1396), '23h');
    igual(P._rotuloDuracaoCurta(45), '45min');
    igual(P._rotuloDuracaoCurta(null), '—');
  });
  await teste('rótulos do gráfico de comparação não se sobrepõem', () => {
    // Três séries coincidentes no mesmo x (caso out×nov relatado)
    const rotulos = [
      { x: 100, y: 50, largura: 30 }, { x: 100, y: 52, largura: 34 },
      { x: 100, y: 54, largura: 28 }, { x: 300, y: 50, largura: 30 },
      { x: 300, y: 51, largura: 30 }
    ];
    F.resolverRotulosGrafico(rotulos, 12, 200, 12);
    for (let i = 0; i < rotulos.length; i++) {
      ok(rotulos[i].y >= 12 && rotulos[i].y <= 200, 'rótulo fora da área');
      for (let j = i + 1; j < rotulos.length; j++) {
        const cruzamX = Math.abs(rotulos[i].x - rotulos[j].x) <
          (rotulos[i].largura + rotulos[j].largura) / 2 + 2;
        if (cruzamX) ok(Math.abs(rotulos[i].y - rotulos[j].y) >= 12,
          `rótulos ${i} e ${j} sobrepostos`);
      }
    }
    // Rótulos longe um do outro não são mexidos
    const livres = [{ x: 0, y: 40, largura: 20 }, { x: 200, y: 42, largura: 20 }];
    F.resolverRotulosGrafico(livres, 12, 200, 12);
    igual(livres.map(r => r.y), [40, 42]);
  });
  await teste('nota média sem arredondar: card e KPI mostram o mesmo %', () => {
    // Out/2026: 14 notas somando 132; Nov/2026: 28 notas somando 265
    const out = Array.from({ length: 14 }, () => ({ avaliacao: 132 / 14 }));
    const nov = Array.from({ length: 28 }, () => ({ avaliacao: 265 / 28 }));
    const mOut = F.calcMetricasMulti(out).notaMedia;
    const mNov = F.calcMetricasMulti(nov).notaMedia;
    igual(mOut, 132 / 14); // sem toFixed(2): era a causa do 0,3% vs 0,4%
    const pct = ((mNov - mOut) / mOut) * 100;
    igual(pct.toFixed(1).replace('.', ','), '0,4');
    igual(F.calcMetricasJira([{ status: 'Concluido', sla: 100 }, { status: 'X', sla: 201 }]).slaMedio, 150.5);
  });

  console.log('5 melhorias: upsert, confiança, tabelas e busca');
  await teste('upsert classifica novo/atualizado/inalterado com diff', () => {
    const existentes = [
      { ticket: 'SAC-1', titulo: 'Lab A - x', tipo: 'Incidente', cliente: 'Lab A',
        status: 'Em Análise', criado: '01/08/2026 10:00', limite: '', tempo: '—',
        classe: 'B', sla: null },
      { ticket: 'SAC-2', titulo: 'Lab B - y', tipo: 'Incidente', cliente: 'Lab B',
        status: 'Concluido', criado: '02/08/2026 10:00', limite: '', tempo: '—',
        classe: 'A', sla: 600 }
    ];
    const campos = ['ticket', 'titulo', 'tipo', 'cliente', 'status', 'criado', 'classe', 'sla'];
    const resultado = F._classificarImportacao('jira', existentes, [
      { ...existentes[0], status: 'Concluido', sla: 1440, _camposPresentes: campos },
      { ...existentes[1], _camposPresentes: campos },
      { ticket: 'SAC-3', titulo: 'Lab C - z', tipo: 'Incidente', cliente: 'Lab C',
        status: 'Em Análise', criado: '03/08/2026 10:00', limite: '', tempo: '—',
        classe: 'C', sla: null, _camposPresentes: campos }
    ]);
    igual([resultado.novos.length, resultado.atualizados.length, resultado.inalterados.length],
      [1, 1, 1]);
    igual(resultado.atualizados[0].diff.map(d => d.campo), ['status', 'sla']);
    igual(resultado.atualizados[0].diff[1], {
      campo: 'sla', rotulo: 'SLA', antes: '—', depois: '1d 0h 0min'
    });
    ok(!('_camposPresentes' in resultado.novos[0]), 'metadado não deve persistir');
  });
  await teste('upsert não apaga campo vazio nem default de coluna ausente', () => {
    const anterior = {
      protocolo: '10', motivo: 'Motivo original', nome: 'Lab A - Ana',
      data: '01/08/2026 10:00', dataFinalizacao: '01/08/2026 11:00', avaliacao: 9
    };
    const mesclado = F._mesclarRegistroImportacao('multi', anterior, {
      protocolo: '10', motivo: 'Resolução de dúvida', nome: '',
      data: '01/08/2026 10:00', dataFinalizacao: '', avaliacao: null
    }, ['protocolo', 'data']);
    igual(mesclado, anterior);
    igual(F._camposPresentesImportacao('jira', { ticket: 0, titulo: 1, status: 2 }),
      ['ticket', 'titulo', 'status', 'cliente']);
  });
  await teste('repetido no arquivo: última ocorrência vence e anterior é ignorada', () => {
    const resultado = F._classificarImportacao('multi', [], [
      { protocolo: '20', motivo: 'Primeiro', nome: 'Lab A', data: '01/08/2026 10:00',
        dataFinalizacao: '', avaliacao: null,
        _camposPresentes: ['protocolo', 'motivo', 'nome', 'data'] },
      { protocolo: '20', motivo: 'Último', nome: '', data: '01/08/2026 10:00',
        dataFinalizacao: '01/08/2026 12:00', avaliacao: 8,
        _camposPresentes: ['protocolo', 'motivo', 'data', 'dataFinalizacao', 'avaliacao'] }
    ]);
    igual(resultado.novos.length, 1);
    igual(resultado.repetidos.length, 1);
    igual([resultado.novos[0].motivo, resultado.novos[0].nome, resultado.novos[0].avaliacao],
      ['Último', 'Lab A', 8]);
  });
  await teste('snapshot de importação é clone profundo (base do desfazer)', () => {
    const estado = {
      importedJira: [{ ticket: 'SAC-1' }], importedMulti: [],
      overrideJira: [{ ticket: 'SAC-2', status: 'Concluido' }],
      overrideMulti: [], ultimoLote: { resumo: '1 novo' }
    };
    const clone = F._clonarEstadoImportacao(estado);
    clone.importedJira[0].ticket = 'MUDOU';
    clone.overrideJira[0].status = 'Cancelado';
    igual([estado.importedJira[0].ticket, estado.overrideJira[0].status],
      ['SAC-1', 'Concluido']);
    igual(F._clonarEstadoImportacao(null).importedJira, []);
  });
  await teste('mediana, p90, resumo e cobertura', () => {
    igual(F.medianaValores([10, 20, 30, 40]), 25);
    igual(F.percentilValores([0, 100], 0.9), 90);
    const resumo = F.resumoNumerico([60, null, 120, 'x', 180]);
    igual([resumo.n, resumo.media, resumo.mediana], [3, 120, 120]);
    igual(F.resumoNumerico([]).mediana, null);
    igual(F.coberturaPercentual(1, 4), 25);
    igual(F.coberturaPercentual(0, 0), null);
  });
  await teste('qualidade dos dados agrega coberturas e alertas', () => {
    const q = F.qualidadeDados([
      { cliente: 'Lab A', classe: 'A', status: 'Concluido', criado: '01/08/2026 10:00', sla: 60 },
      { cliente: '', classe: 'Z', status: 'Estranho', criado: '01/01/2027 10:00', sla: 20000 }
    ], [
      { nome: 'Lab A - Ana', data: '01/08/2026 10:00', dataFinalizacao: '01/08/2026 11:00', avaliacao: 10 },
      { nome: '', data: 'lixo', dataFinalizacao: '', avaliacao: null }
    ], new Date(2026, 11, 14));
    igual([q.sla.n, q.avaliacao.n, q.classe.n], [2, 1, 1]);
    igual([q.outliersSla, q.datasFuturas, q.statusDesconhecidos], [1, 1, 1]);
    igual(q.datasValidas, { n: 3, total: 4, cobertura: 75 });
  });
  await teste('paginação limita página e informa intervalo', () => {
    const lista = Array.from({ length: 60 }, (_, i) => i + 1);
    const pagina = F.paginarLista(lista, 99, 25);
    igual([pagina.pagina, pagina.totalPaginas, pagina.inicio, pagina.fim], [3, 3, 51, 60]);
    igual(pagina.itens.length, 10);
    igual(F.paginarLista([], 5, 25), {
      itens: [], pagina: 1, porPagina: 25, totalPaginas: 1, total: 0, inicio: 0, fim: 0
    });
  });
  await teste('ordenação de tabela: datas, números e vazios por último', () => {
    const lista = [
      { id: 1, criado: '02/08/2026 10:00', avaliacao: null },
      { id: 2, criado: '01/08/2026 10:00', avaliacao: 8 },
      { id: 3, criado: '03/08/2026 10:00', avaliacao: 10 }
    ];
    igual(F.ordenarRegistrosTabela(lista, 'criado', 'asc').map(r => r.id), [2, 1, 3]);
    igual(F.ordenarRegistrosTabela(lista, 'avaliacao', 'desc').map(r => r.id), [3, 2, 1]);
    igual(F.ordenarRegistrosTabela(lista, 'avaliacao', 'asc').map(r => r.id), [2, 3, 1]);
  });
  await teste('Top 10 + Outros agrega o restante', () => {
    const items = Array.from({ length: 13 }, (_, i) => ({
      label: `Item ${i + 1}`, value: 13 - i
    }));
    const top = F.topNComOutros(items, 10);
    igual(top.length, 11);
    igual(top[10], { label: 'Outros', value: 6, categorias: 3, ehOutros: true });
    igual(F.topNComOutros(items.slice(0, 3), 10).length, 3);
  });
  await teste('busca global navega com setas/Home/End circular', () => {
    igual(F._proximoIndiceBusca(-1, 3, 'ArrowDown'), 0);
    igual(F._proximoIndiceBusca(2, 3, 'ArrowDown'), 0);
    igual(F._proximoIndiceBusca(0, 3, 'ArrowUp'), 2);
    igual(F._proximoIndiceBusca(1, 3, 'Home'), 0);
    igual(F._proximoIndiceBusca(1, 3, 'End'), 2);
    igual(F._proximoIndiceBusca(0, 0, 'ArrowDown'), -1);
  });

  console.log(`\n${passaram} passaram, ${falharam} falharam`);
  if (falharam) {
    console.log('Falhas:\n- ' + falhas.join('\n- '));
    process.exit(1);
  }
})();
