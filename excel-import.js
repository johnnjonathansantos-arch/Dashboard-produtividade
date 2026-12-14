/* =========================================================
   excel-import.js — Importação de arquivos Excel para o Painel SAC
   Dependências: script.js (getAllJira, getAllMulti, _importedJira,
                             _importedMulti, aplicarFiltro,
                             popularSelectMeses, popularImportMeses,
                             parseBrDate, MESES_LABEL)
   Leitura XLSX via FileReader + parsing manual do formato ZIP/XML.
   Não usa bibliotecas externas.
   ========================================================= */

/* ==========================================================
   PARSER XLSX MINIMALISTA
   Um arquivo .xlsx é um ZIP contendo XML. Aqui usamos uma
   abordagem que lê o XML bruto via ArrayBuffer, sem depender
   de JSZip ou SheetJS, extraindo apenas o que precisamos.
   ========================================================= */

/** Versão assíncrona real do DEFLATE usando DecompressionStream. */
async function decompressDeflateAsync(compData) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Seu navegador não suporta descompressão nativa. Tente um navegador mais recente.');
  }
  const ds     = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();
  writer.write(compData);
  writer.close();
  const chunks = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  const totalLen = chunks.reduce((a, c) => a + c.length, 0);
  const merged   = new Uint8Array(totalLen);
  let off = 0;
  for (const c of chunks) { merged.set(c, off); off += c.length; }
  return new TextDecoder('utf-8').decode(merged);
}

/** Decodifica bytes UTF-8 (entradas ZIP sem compressão). */
function decodeUtf8Uint8(bytes) {
  return new TextDecoder('utf-8').decode(bytes);
}

/** Versão assíncrona correta do parseXlsx. */
async function parseXlsxAsync(buffer) {
  const sig = new Uint8Array(buffer, 0, 4);
  if (sig[0] !== 0x50 || sig[1] !== 0x4B) {
    throw new Error('Arquivo não reconhecido como XLSX/ZIP válido. Verifique se é um arquivo .xlsx válido.');
  }

  const rawEntries = extractZipEntriesRaw(buffer);
  const entries    = {};

  for (const [name, { comprMethod, compData, uncompSize }] of Object.entries(rawEntries)) {
    if (comprMethod === 0) {
      entries[name] = decodeUtf8Uint8(compData);
    } else if (comprMethod === 8) {
      try {
        entries[name] = await decompressDeflateAsync(compData);
      } catch (e) {
        throw new Error(`Erro ao descompactar ${name}: ${e.message}`);
      }
    }
  }

  const sharedStrings = parseSharedStrings(entries);
  const sheets        = [];

  const sheetEntries = Object.keys(entries)
    .filter(k => k.match(/^xl\/worksheets\/sheet\d+\.xml$/i))
    .sort((a, b) => {
      const na = parseInt(a.match(/\d+/)?.[0] || '0');
      const nb = parseInt(b.match(/\d+/)?.[0] || '0');
      return na - nb;
    });

  for (const key of sheetEntries) {
    const xml  = entries[key];
    const rows = parseSheetXml(xml, sharedStrings);
    sheets.push({ sheetName: key, rows });
  }

  return sheets;
}

/** Extrai entradas ZIP retornando metadados + dados brutos (sem descomprimir).
 *  Lê o diretório central do ZIP (tamanhos confiáveis mesmo quando o cabeçalho
 *  local usa data descriptor com tamanhos zerados); cai para varredura local
 *  se o diretório central não for encontrado. */
function extractZipEntriesRaw(buffer) {
  const bytes  = new Uint8Array(buffer);
  const result = {};
  const wanted = name => /xl\/worksheets\/sheet\d+\.xml/.test(name) || name === 'xl/sharedstrings.xml';
  const u16 = o => bytes[o] | (bytes[o + 1] << 8);
  const u32 = o => (bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16) | (bytes[o + 3] << 24)) >>> 0;

  // Localiza o End of Central Directory (assinatura PK\x05\x06), do fim p/ o início.
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65536); i--) {
    if (bytes[i] === 0x50 && bytes[i+1] === 0x4B && bytes[i+2] === 0x05 && bytes[i+3] === 0x06) { eocd = i; break; }
  }

  if (eocd >= 0) {
    const total   = u16(eocd + 10);
    let   offset  = u32(eocd + 16);
    for (let n = 0; n < total && offset + 46 <= bytes.length; n++) {
      if (!(bytes[offset] === 0x50 && bytes[offset+1] === 0x4B && bytes[offset+2] === 0x01 && bytes[offset+3] === 0x02)) break;
      const comprMethod = u16(offset + 10);
      const compSize    = u32(offset + 20);
      const uncompSize  = u32(offset + 24);
      const nameLen     = u16(offset + 28);
      const extraLen    = u16(offset + 30);
      const commentLen  = u16(offset + 32);
      const localOffset = u32(offset + 42);
      let name = '';
      for (let i = 0; i < nameLen; i++) name += String.fromCharCode(bytes[offset + 46 + i]);
      name = name.toLowerCase();
      if (wanted(name) && localOffset + 30 <= bytes.length) {
        const lNameLen  = u16(localOffset + 26);
        const lExtraLen = u16(localOffset + 28);
        const dataStart = localOffset + 30 + lNameLen + lExtraLen;
        result[name] = { comprMethod, compData: bytes.slice(dataStart, dataStart + compSize), uncompSize };
      }
      offset += 46 + nameLen + extraLen + commentLen;
    }
    if (Object.keys(result).length) return result;
  }

  // Fallback: varredura dos cabeçalhos locais.
  let offset = 0;
  while (offset < bytes.length - 4) {
    if (bytes[offset] === 0x50 && bytes[offset+1] === 0x4B &&
        bytes[offset+2] === 0x03 && bytes[offset+3] === 0x04) {
      const comprMethod = u16(offset + 8);
      const compSize    = u32(offset + 18);
      const uncompSize  = u32(offset + 22);
      const nameLen     = u16(offset + 26);
      const extraLen    = u16(offset + 28);
      const nameStart   = offset + 30;
      const dataStart   = nameStart + nameLen + extraLen;
      let name = '';
      for (let i = nameStart; i < nameStart + nameLen; i++) name += String.fromCharCode(bytes[i]);
      name = name.toLowerCase();
      if (wanted(name) && compSize > 0) {
        result[name] = { comprMethod, compData: bytes.slice(dataStart, dataStart + compSize), uncompSize };
      }
      if (compSize === 0) break; // data descriptor sem diretório central: não dá p/ avançar com segurança
      offset = dataStart + compSize;
    } else {
      offset++;
    }
  }
  return result;
}

/* ---------- Parser de Shared Strings ---------- */

function parseSharedStrings(entries) {
  const xml = entries['xl/sharedstrings.xml'];
  if (!xml) return [];
  const strings = [];
  const re = /<si>[\s\S]*?<\/si>/g;
  let m;
  while ((m = re.exec(xml)) !== null) {
    const block = m[0];
    // Extrai texto de todos os elementos <t>...</t> dentro de <si>
    const textRe = /<t(?:\s[^>]*)?>([^<]*)<\/t>/g;
    let t, val = '';
    while ((t = textRe.exec(block)) !== null) val += t[1];
    strings.push(decodeXmlEntities(val));
  }
  return strings;
}

/* ---------- Parser de Sheet XML ---------- */

function parseSheetXml(xml, sharedStrings) {
  const rows   = [];
  const rowRe  = /<row[^>]*>([\s\S]*?)<\/row>/g;
  let rowMatch;

  while ((rowMatch = rowRe.exec(xml)) !== null) {
    const rowContent = rowMatch[1];
    const cells      = [];
    const cellRe     = /<c\s([^>]*)>([\s\S]*?)<\/c>/g;
    let cellMatch;

    while ((cellMatch = cellRe.exec(rowContent)) !== null) {
      const attrs  = cellMatch[1];
      const inner  = cellMatch[2];
      const typeM  = attrs.match(/t="([^"]*)"/);
      const type   = typeM ? typeM[1] : '';
      const colRef = (attrs.match(/r="([A-Z]+)/i) || [])[1] || '';
      const colIdx = colRefToIndex(colRef);

      // Extrai valor de <v>...</v>
      const vMatch = inner.match(/<v>([^<]*)<\/v>/);
      let val = vMatch ? vMatch[1] : '';

      if (type === 's') {
        // String compartilhada
        const idx = parseInt(val, 10);
        val = (!isNaN(idx) && sharedStrings[idx] !== undefined) ? sharedStrings[idx] : val;
      } else if (type === 'inlineStr') {
        // String inline
        const tM = inner.match(/<t(?:\s[^>]*)?>([^<]*)<\/t>/);
        val = tM ? decodeXmlEntities(tM[1]) : '';
      } else {
        val = decodeXmlEntities(val);
      }

      // Preenche colunas vazias até colIdx
      while (cells.length < colIdx) cells.push('');
      cells[colIdx] = val;
    }
    rows.push(cells);
  }
  return rows;
}

function colRefToIndex(ref) {
  if (!ref) return 0;
  let n = 0;
  for (let i = 0; i < ref.length; i++) {
    n = n * 26 + (ref.toUpperCase().charCodeAt(i) - 64);
  }
  return n - 1;
}

function decodeXmlEntities(str) {
  return String(str ?? '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g,          (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&lt;/g,   '<')
    .replace(/&gt;/g,   '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g,  '&'); // por último, p/ não decodificar duas vezes (&amp;lt;)
}

/* ==========================================================
   DETECÇÃO DE ESTRUTURA E NORMALIZAÇÃO
   ========================================================== */

/**
 * Detecta se um conjunto de linhas corresponde ao formato Jira.
 * Procura pelos cabeçalhos obrigatórios (case-insensitive).
 */
function detectarFormatoJira(rows) {
  for (let i = 0; i < Math.min(5, rows.length); i++) {
    const row = rows[i].map(c => (c || '').trim().toLowerCase());
    // Cabeçalhos esperados no Jira
    const temTicket = row.some(c => c.includes('ticket') || c.includes('issue') || c.includes('key') || c.includes('sac-') || /^sac-\d+$/.test(c));
    const temStatus = row.some(c => c.includes('status'));
    const temTitulo = row.some(c => c.includes('título') || c.includes('titulo') || c.includes('summary') || c.includes('resumo'));
    if ((temTicket || temTitulo) && temStatus) return i;
  }
  return -1;
}

/**
 * Detecta se um conjunto de linhas corresponde ao formato Multi.
 * Procura pelos cabeçalhos do relatório Multi360.
 */
function detectarFormatoMulti(rows) {
  for (let i = 0; i < Math.min(5, rows.length); i++) {
    const row = rows[i].map(c => (c || '').trim().toLowerCase());
    const temProtocolo = row.some(c => c.includes('protocolo'));
    const temMotivo    = row.some(c => c.includes('motivo'));
    const temData      = row.some(c => c.includes('data') || c.includes('início') || c.includes('inicio'));
    if (temProtocolo && (temMotivo || temData)) return i;
  }
  return -1;
}

/**
 * Mapeia índices de colunas a partir de uma linha de cabeçalho.
 * @param {string[]} headerRow
 * @param {Object.<string, string[]>} mapping  ex: { ticket: ['ticket','key','issue'] }
 * @returns {Object.<string, number>}  índices encontrados
 */
function mapearColunas(headerRow, mapping) {
  const result = {};
  const norm   = headerRow.map(c => (c || '').trim().toLowerCase());
  for (const [campo, aliases] of Object.entries(mapping)) {
    // Aliases mais específicos primeiro (ex.: 'data início' antes de 'data'),
    // para uma coluna genérica não roubar o campo de outra mais específica.
    for (const alias of aliases) {
      const idx = norm.findIndex(c => c.includes(alias));
      if (idx >= 0) { result[campo] = idx; break; }
    }
  }
  return result;
}

/* ---------- Parsers de data ---------- */

/**
 * Tenta converter um valor de célula Excel em uma string "dd/mm/aaaa hh:mm".
 * Aceita: serial numérico Excel, "dd/mm/aaaa", "yyyy-mm-dd", "dd/mm/aaaa hh:mm".
 */
function normalizeDataExcel(valor) {
  if (!valor && valor !== 0) return null;
  const s = String(valor).trim();

  // Formato já compatível: "dd/mm/aaaa hh:mm"
  if (/^\d{2}\/\d{2}\/\d{4}\s\d{2}:\d{2}/.test(s)) return s.slice(0, 16);

  // "dd/mm/aaaa"
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(s)) return `${s} 00:00`;

  // "yyyy-mm-dd"
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    const parts = s.split('-');
    const timePart = s.includes('T') ? s.split('T')[1].slice(0, 5) : '00:00';
    return `${parts[2].slice(0,2)}/${parts[1]}/${parts[0]} ${timePart}`;
  }

  // "dd/mm/aaaa hh:mm:ss"
  const m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})\s(\d{2}:\d{2})/);
  if (m) return `${m[1]}/${m[2]}/${m[3]} ${m[4]}`;

  // Serial numérico Excel (dias desde 1900-01-00)
  const num = parseFloat(s);
  if (!isNaN(num) && num > 1000 && num < 100000) {
    // Converte serial Excel para Date (ajuste p/ bug do 1900)
    const d = new Date(Date.UTC(1900, 0, 1) + (num - (num >= 60 ? 2 : 1)) * 86400000);
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
    const yy = d.getUTCFullYear();
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mi = String(d.getUTCMinutes()).padStart(2, '0');
    return `${dd}/${mo}/${yy} ${hh}:${mi}`;
  }

  return null;
}

/**
 * Detecta o mês de referência predominante em um array de strings de data "dd/mm/aaaa hh:mm".
 * Retorna "aaaa-mm" ou null.
 */
function detectarMesPredom(datas) {
  const contagem = {};
  for (const d of datas) {
    if (!d) continue;
    const m = d.match(/(\d{2})\/(\d{2})\/(\d{4})/);
    if (m) {
      const key = `${m[3]}-${m[2]}`;
      contagem[key] = (contagem[key] || 0) + 1;
    }
  }
  const entries = Object.entries(contagem);
  if (!entries.length) return null;
  return entries.sort((a, b) => b[1] - a[1])[0][0];
}

/* ---------- Normalização de registros ---------- */

/**
 * Converte texto de duração para minutos inteiros.
 * Aceita: "2d 3h 15min", "3h 15min", "45min", "2d", "1h"
 * Retorna null se não reconhecer o formato.
 */
function parseDurationToMinutes(str) {
  if (!str || typeof str !== 'string') return null;
  const s = str.trim().toLowerCase();
  let total = 0;
  let matched = false;
  const dMatch = s.match(/(\d+)\s*d/);
  const hMatch = s.match(/(\d+)\s*h/);
  const mMatch = s.match(/(\d+)\s*min/);
  if (dMatch) { total += parseInt(dMatch[1], 10) * 1440; matched = true; }
  if (hMatch) { total += parseInt(hMatch[1], 10) * 60;   matched = true; }
  if (mMatch) { total += parseInt(mMatch[1], 10);         matched = true; }
  return matched ? total : null;
}

function normalizarRegistroJira(row, colMap, extrairClienteFn) {
  const get = (campo) => {
    const idx = colMap[campo];
    return idx !== undefined ? (row[idx] || '').trim() : '';
  };

  const ticket  = get('ticket') || get('key');
  const titulo  = get('titulo') || get('summary');
  const tipo    = get('tipo');
  const status  = get('status');
  const criadoRaw = get('criado') || get('created');
  const limiteRaw = get('limite') || get('due');
  const classeRaw = get('classe') || get('class') || get('priority');
  const slaRaw    = get('sla');

  // Valida campos obrigatórios mínimos
  if (!ticket && !titulo) return null;

  const criado = normalizeDataExcel(criadoRaw) || '';
  const limite = normalizeDataExcel(limiteRaw) || '';

  // sla: aceita número direto (minutos) OU texto "Xd Xh Xmin" / "Xh Xmin"
  let sla = null;
  if (slaRaw) {
    const slaNum = /^\d+(?:[.,]\d+)?$/.test(slaRaw.trim())
      ? parseFloat(slaRaw.replace(',', '.')) : NaN;
    if (!isNaN(slaNum) && slaNum >= 0) {
      // Número direto — assume minutos
      sla = Math.round(slaNum);
    } else {
      // Tenta parsear formato textual "Xd Xh Xmin" ou "Xh Xmin"
      sla = parseDurationToMinutes(slaRaw);
    }
  }

  // Normaliza status
  const statusMap = {
    'concluido': 'Concluido', 'concluído': 'Concluido', 'done': 'Concluido',
    'closed': 'Concluido', 'resolved': 'Concluido', 'fechado': 'Concluido',
    'em análise': 'Em Análise', 'em analise': 'Em Análise', 'in progress': 'Em Análise',
    'cancelado': 'Cancelado', 'cancelled': 'Cancelado',
    'aguarda': 'Aguarda Externo', 'aguardando': 'Aguarda Externo',
  };
  const statusNorm = statusMap[status.toLowerCase()] || status || 'Em Análise';

  // Normaliza classe/prioridade (A/B/C)
  let classe = 'B';
  const cl   = classeRaw.toUpperCase();
  if (cl === 'A' || cl === 'HIGH' || cl === 'ALTA')   classe = 'A';
  else if (cl === 'B' || cl === 'MEDIUM' || cl === 'MEDIA' || cl === 'MÉDIA') classe = 'B';
  else if (cl === 'C' || cl === 'LOW' || cl === 'BAIXA') classe = 'C';

  const cliente = get('cliente') || (titulo ? extrairClienteFn(titulo) : '');

  // Calcula tempo (campo tempo é derivado de criado + limite)
  let tempo = '—';
  if (criado && limite) {
    const parse = (s) => {
      const p = s.trim().split(' ');
      const [d, mo, y] = p[0].split('/').map(Number);
      const [h, mi]    = (p[1] || '00:00').split(':').map(Number);
      return new Date(y, mo - 1, d, h, mi);
    };
    const diff = Math.round((parse(limite) - parse(criado)) / 60000);
    if (!isNaN(diff) && diff >= 0) {
      const days  = Math.floor(diff / 1440);
      const hours = Math.floor((diff % 1440) / 60);
      const mins  = diff % 60;
      tempo = days > 0 ? `${days}d ${hours}h ${mins}min` : `${hours}h ${mins}min`;
    }
  }

  return {
    ticket:  ticket || `IMP-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    titulo:  titulo || '',
    tipo:    tipo   || 'Solicitação de serviço',
    cliente,
    status:  statusNorm,
    criado,
    limite,
    tempo,
    classe,
    sla
  };
}

function normalizarRegistroMulti(row, colMap) {
  const get = (campo) => {
    const idx = colMap[campo];
    return idx !== undefined ? (row[idx] || '').trim() : '';
  };

  const protocolo     = get('protocolo');
  const motivo        = get('motivo');
  const nome          = get('nome') || get('cliente') || get('contato');
  const dataRaw       = get('data') || get('inicio');
  const dataFimRaw    = get('datafim') || get('fim') || get('encerramento');
  const avaliacaoRaw  = get('avaliacao') || get('nota');

  // Campo obrigatório mínimo
  if (!protocolo && !dataRaw) return null;

  const data            = normalizeDataExcel(dataRaw) || '';
  const dataFinalizacao = normalizeDataExcel(dataFimRaw) || '';
  const avalNum         = parseFloat(String(avaliacaoRaw).replace(',', '.'));
  const avaliacao       = !isNaN(avalNum) && avalNum >= 0 && avalNum <= 10 ? avalNum : null;

  return {
    protocolo:       protocolo || `M${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    motivo:          motivo    || 'Resolução de dúvida',
    nome:            nome      || '',
    data:            data      || '',
    dataFinalizacao: dataFinalizacao || '',
    avaliacao
  };
}

/* ==========================================================
   DEDUPLICAÇÃO
   ========================================================== */

/**
 * Remove registros duplicados de 'novos' que já existam em 'existentes'
 * com base em uma chave identificadora única.
 * @returns {{ unicos: Array, duplicatas: number }}
 */
function deduplicarJira(existentes, novos) {
  const chaves = new Set(existentes.map(r => r.ticket));
  const unicos     = [];
  let duplicatas   = 0;
  for (const r of novos) {
    if (chaves.has(r.ticket)) {
      duplicatas++;
    } else {
      unicos.push(r);
      chaves.add(r.ticket);
    }
  }
  return { unicos, duplicatas };
}

function deduplicarMulti(existentes, novos) {
  const chaves = new Set(existentes.map(r => r.protocolo));
  const unicos   = [];
  let duplicatas = 0;
  for (const r of novos) {
    if (chaves.has(r.protocolo)) {
      duplicatas++;
    } else {
      unicos.push(r);
      chaves.add(r.protocolo);
    }
  }
  return { unicos, duplicatas };
}

/* ==========================================================
   UPSERT: novos × atualizados × inalterados × ignorados
   Repetidos dentro do arquivo: vale a ÚLTIMA ocorrência
   (campo a campo, sem apagar valor anterior com vazio);
   as ocorrências anteriores contam como ignoradas.
   Campo vazio/ausente na planilha nunca apaga o valor atual.
   ========================================================== */

const _CAMPOS_UPSERT = {
  jira: [
    ['titulo', 'Título'], ['tipo', 'Tipo'], ['cliente', 'Cliente'],
    ['status', 'Status'], ['criado', 'Criado'], ['limite', 'Limite'],
    ['tempo', 'Tempo'], ['classe', 'Classe'], ['sla', 'SLA']
  ],
  multi: [
    ['motivo', 'Motivo'], ['nome', 'Cliente / contato'], ['data', 'Início'],
    ['dataFinalizacao', 'Finalização'], ['avaliacao', 'Avaliação']
  ]
};

function _chaveRegistroImportacao(origem, registro) {
  return String((origem === 'jira' ? registro?.ticket : registro?.protocolo) ?? '');
}
function _camposPresentesImportacao(origem, colMap) {
  const mapa = colMap || {};
  const presentes = new Set();
  if (origem === 'jira') {
    ['ticket', 'titulo', 'tipo', 'status', 'criado', 'limite', 'classe', 'sla', 'cliente']
      .forEach(campo => { if (mapa[campo] !== undefined) presentes.add(campo); });
    if (presentes.has('titulo')) presentes.add('cliente'); // cliente deriva do título
    if (presentes.has('criado') || presentes.has('limite')) presentes.add('tempo');
  } else {
    if (mapa.protocolo !== undefined) presentes.add('protocolo');
    if (mapa.motivo !== undefined) presentes.add('motivo');
    if (mapa.nome !== undefined || mapa.cliente !== undefined || mapa.contato !== undefined) {
      presentes.add('nome');
    }
    if (mapa.data !== undefined || mapa.inicio !== undefined) presentes.add('data');
    if (mapa.datafim !== undefined || mapa.fim !== undefined || mapa.encerramento !== undefined) {
      presentes.add('dataFinalizacao');
    }
    if (mapa.avaliacao !== undefined || mapa.nota !== undefined) presentes.add('avaliacao');
  }
  return [...presentes];
}
function _valorVazioImportacao(valor) {
  return valor === null || valor === undefined || valor === '' || valor === '—';
}
function _semMetadadosImportacao(registro) {
  const limpo = { ...(registro || {}) };
  delete limpo._camposPresentes;
  return limpo;
}
/**
 * Mescla o registro importado sobre o atual. Só campos presentes na
 * planilha e com valor não vazio sobrescrevem; o resto é preservado.
 */
function _mesclarRegistroImportacao(origem, anterior, novo, camposPresentes) {
  if (!anterior) return _semMetadadosImportacao(novo);
  const presentes = camposPresentes
    ? new Set(camposPresentes)
    : new Set(_CAMPOS_UPSERT[origem].map(([campo]) => campo));
  const resultado = { ...anterior };
  _CAMPOS_UPSERT[origem].forEach(([campo]) => {
    if (presentes.has(campo) && !_valorVazioImportacao(novo?.[campo])) {
      resultado[campo] = novo[campo];
    }
  });
  return _semMetadadosImportacao(resultado);
}
function _formatarValorDiff(campo, valor) {
  if (_valorVazioImportacao(valor)) return '—';
  if (campo === 'sla' && typeof valor === 'number') {
    return typeof formatMinutesAsDuration === 'function'
      ? formatMinutesAsDuration(valor) : `${valor} min`;
  }
  if (campo === 'avaliacao' && typeof valor === 'number') {
    return valor.toFixed(1).replace('.', ',');
  }
  return String(valor);
}
function _diffRegistroImportacao(origem, anterior, depois) {
  const diff = [];
  _CAMPOS_UPSERT[origem].forEach(([campo, rotulo]) => {
    const antes = anterior?.[campo];
    const agora = depois?.[campo];
    const iguais = (typeof antes === 'number' && typeof agora === 'number')
      ? antes === agora
      : String(antes ?? '') === String(agora ?? '');
    if (!iguais) {
      diff.push({
        campo,
        rotulo,
        antes: _formatarValorDiff(campo, antes),
        depois: _formatarValorDiff(campo, agora)
      });
    }
  });
  return diff;
}
/**
 * Classifica os registros do arquivo contra os existentes.
 * Função pura: não grava nada.
 */
function _classificarImportacao(origem, existentes, registros) {
  const existentesPorChave = new Map();
  (existentes || []).forEach(r => existentesPorChave.set(_chaveRegistroImportacao(origem, r), r));

  // Repetidos no arquivo: última ocorrência vence (merge campo a campo).
  const candidatos = new Map();
  const repetidos = [];
  (registros || []).forEach(registro => {
    const chave = _chaveRegistroImportacao(origem, registro);
    if (candidatos.has(chave)) {
      repetidos.push({ id: chave, motivo: 'repetido dentro do arquivo (vale a última ocorrência)' });
      const anteriorArquivo = candidatos.get(chave);
      candidatos.set(chave, {
        ..._mesclarRegistroImportacao(origem, anteriorArquivo, registro, registro._camposPresentes),
        _camposPresentes: [...new Set([
          ...(anteriorArquivo._camposPresentes || []),
          ...(registro._camposPresentes || [])
        ])]
      });
    } else {
      candidatos.set(chave, registro);
    }
  });

  const novos = [];
  const atualizados = [];
  const inalterados = [];
  candidatos.forEach((registro, chave) => {
    const existente = existentesPorChave.get(chave);
    if (!existente) {
      novos.push(_semMetadadosImportacao(registro));
      return;
    }
    const mesclado = _mesclarRegistroImportacao(
      origem, existente, registro, registro._camposPresentes);
    const diff = _diffRegistroImportacao(origem, existente, mesclado);
    if (diff.length) {
      atualizados.push({ id: chave, registro: mesclado, anterior: existente, diff });
    } else {
      inalterados.push({ id: chave, registro: mesclado });
    }
  });
  return { novos, atualizados, inalterados, repetidos };
}

/* ==========================================================
   INTERFACE DE IMPORTAÇÃO
   ========================================================== */

const importFileInput  = document.getElementById('importFile');
const importFileLabel  = document.getElementById('importFileName');
const btnImportar      = document.getElementById('btnImportar');
const importStatus     = document.getElementById('importStatus');

let _arquivoSelecionado = null;

function setImportStatus(msg, tipo) {
  // tipo: 'ok' | 'error' | 'warn' | ''
  importStatus.textContent = msg;
  importStatus.className   = 'import-status' + (tipo ? ` is-${tipo}` : '');
}

// Seleção de arquivo
importFileInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;

  const ext = file.name.split('.').pop().toLowerCase();
  if (ext !== 'xlsx') {
    setImportStatus('Formato não suportado. Use arquivos .xlsx (o formato antigo .xls não é lido).', 'error');
    btnImportar.disabled = true;
    _arquivoSelecionado  = null;
    return;
  }

  // Limita tamanho a 20 MB
  if (file.size > 20 * 1024 * 1024) {
    setImportStatus('Arquivo muito grande (máx. 20 MB).', 'error');
    btnImportar.disabled = true;
    _arquivoSelecionado  = null;
    return;
  }

  _arquivoSelecionado  = file;
  importFileLabel.textContent = file.name;
  btnImportar.disabled = false;
  _limparPreviewImportacao();
  setImportStatus('Arquivo selecionado. Clique em "Pré-visualizar importação" para conferir antes de gravar.', 'warn');
});

/* ==========================================================
   IMPORTAÇÃO GUIADA: analisar → pré-visualizar → confirmar
   A análise NÃO grava nada: detecta formato, normaliza,
   separa duplicados e linhas ignoradas (com motivo) e mostra
   uma prévia. Só o botão "Confirmar importação" grava.
   ========================================================== */

const MAPA_COLUNAS_JIRA = {
  ticket:  ['ticket', 'key', 'issue', 'sac'],
  titulo:  ['título', 'titulo', 'summary', 'resumo', 'assunto'],
  tipo:    ['tipo', 'type', 'issuetype'],
  status:  ['status'],
  criado:  ['criado', 'created', 'abertura', 'data de criação', 'data criação',
            'data abertura', 'creation', 'dt criação', 'dt_criacao'],
  limite:  ['limite', 'due', 'prazo', 'deadline', 'data limite', 'dt limite'],
  classe:  ['classe', 'class', 'priority', 'prioridade', 'classificação',
            'classif', 'classificacao comercial', 'class. comercial'],
  sla:     ['[sla] - tempo solução', '[sla] - tempo de solução', 'sla - tempo solução',
            'tempo solução', 'tempo de solução', 'sla', 'tempo sla'],
  cliente: ['cliente', 'client', 'laboratório', 'lab']
};

const MAPA_COLUNAS_MULTI = {
  protocolo:  ['protocolo', 'protocol', 'id', 'número', 'numero'],
  motivo:     ['motivo', 'reason', 'assunto', 'subject', 'tipo'],
  nome:       ['nome', 'name', 'cliente', 'client', 'contato', 'contact'],
  data:       ['data início', 'data de início', 'data inicio', 'data abertura',
               'inicio', 'início', 'data', 'created', 'start', 'dt inicio', 'dt_inicio'],
  datafim:    ['data encerramento', 'data finalização', 'data finalizacao',
               'encerramento', 'finalização', 'finalizacao', 'fim', 'end',
               'dt encerramento', 'dt_encerramento'],
  avaliacao:  ['avaliação', 'avaliacao', 'nota', 'score', 'nps', 'rating',
               'nota de avaliação', 'nota de avaliacao']
};

/**
 * Analisa o arquivo sem gravar nada.
 * @returns {{origem:string, novos:Array, atualizados:Array,
 *            inalterados:Array, repetidos:Array,
 *            ignoradas:Array<{linha:string,motivo:string}>,
 *            linhasVazias:number, avisos:string[], mesDetectado:string}}
 */
async function analisarArquivoImportacao(file, origem, mesRef) {
  const buffer = await file.arrayBuffer();
  const sheets = await parseXlsxAsync(buffer);
  if (!sheets.length) throw new Error('Nenhuma planilha encontrada no arquivo.');

  const registros = [];
  const ignoradas = [];
  const avisos = [];
  let linhasVazias = 0;

  for (const sheet of sheets) {
    const { rows } = sheet;
    if (!rows.length) continue;
    const nomeAba = sheet.sheetName.replace(/^xl\/worksheets\//, '').replace(/\.xml$/, '');

    let headerIdx = origem === 'jira' ? detectarFormatoJira(rows) : detectarFormatoMulti(rows);
    if (headerIdx < 0) {
      headerIdx = 0;
      avisos.push(`Aba ${nomeAba}: cabeçalho ${origem === 'jira' ? 'Jira' : 'Multi'} não reconhecido; usando a primeira linha como cabeçalho.`);
    }
    const colMap = mapearColunas(rows[headerIdx],
      origem === 'jira' ? MAPA_COLUNAS_JIRA : MAPA_COLUNAS_MULTI);

    for (let i = headerIdx + 1; i < rows.length; i++) {
      if (rows[i].every(c => !c)) { linhasVazias++; continue; }
      const reg = origem === 'jira'
        ? normalizarRegistroJira(rows[i], colMap, _extrairClienteJiraFn)
        : normalizarRegistroMulti(rows[i], colMap);
      if (reg) {
        reg._camposPresentes = _camposPresentesImportacao(origem, colMap);
        registros.push(reg);
      } else {
        ignoradas.push({
          linha: `${nomeAba}, linha ${i + 1}`,
          motivo: origem === 'jira'
            ? 'sem ticket e sem título'
            : 'sem protocolo e sem data'
        });
      }
    }
  }

  if (!registros.length) {
    throw new Error(
      'Nenhum registro válido encontrado no arquivo. ' +
      'Verifique se o arquivo está no formato correto e se os cabeçalhos correspondem ao tipo selecionado (Jira ou Multi).'
    );
  }

  let mesDetectado = mesRef || '';
  if (!mesDetectado) {
    mesDetectado = detectarMesPredom(
      registros.map(r => origem === 'jira' ? r.criado : r.data)) || '';
  }

  // Upsert: separa novos, atualizados (com diff), inalterados e
  // repetidos dentro do arquivo (vale a última ocorrência).
  const existentes = origem === 'jira' ? getAllJira() : getAllMulti();
  const classificacao = _classificarImportacao(origem, existentes, registros);

  return {
    origem,
    novos: classificacao.novos,
    atualizados: classificacao.atualizados,
    inalterados: classificacao.inalterados,
    repetidos: classificacao.repetidos,
    // Compatibilidade com o nome antigo usado na prévia/confirmação:
    unicos: classificacao.novos,
    ignoradas,
    linhasVazias,
    avisos,
    mesDetectado
  };
}

let _analisePendente = null;

function _limparPreviewImportacao() {
  _analisePendente = null;
  const box = document.getElementById('importPreview');
  if (box) { box.style.display = 'none'; box.innerHTML = ''; }
}

/** Monta a prévia com DOM/textContent (nada de innerHTML com dados da planilha). */
function mostrarPreviewImportacao(analise) {
  const box = document.getElementById('importPreview');
  if (!box) return;
  box.innerHTML = '';
  box.style.display = 'block';

  const titulo = document.createElement('p');
  titulo.className = 'import-preview-titulo';
  titulo.textContent = `Prévia da importação ${analise.origem === 'jira' ? 'Jira' : 'Multi360'}` +
    (analise.mesDetectado ? ` · mês predominante: ${labelMes(analise.mesDetectado)}` : '');
  box.appendChild(titulo);

  const ignorados = analise.ignoradas.length + analise.repetidos.length;
  const resumo = document.createElement('ul');
  resumo.className = 'import-preview-resumo';
  const item = (texto, cls) => {
    const li = document.createElement('li');
    if (cls) li.className = cls;
    li.textContent = texto;
    resumo.appendChild(li);
  };
  item(`✓ ${analise.novos.length} registro(s) novo(s) serão importados`, 'is-ok');
  item(`↻ ${analise.atualizados.length} registro(s) existente(s) serão atualizados`,
    analise.atualizados.length ? 'is-ok' : 'is-detalhe');
  item(`= ${analise.inalterados.length} registro(s) já estão iguais (nada muda)`, 'is-detalhe');
  if (ignorados) {
    item(`✕ ${ignorados} linha(s) serão ignoradas`, 'is-warn');
  }
  if (analise.repetidos.length) {
    item(`• ${analise.repetidos.length} repetido(s) dentro do arquivo — vale a última ocorrência`, 'is-detalhe');
  }
  if (analise.ignoradas.length) {
    item(`• ${analise.ignoradas.length} linha(s) inválida(s)`, 'is-detalhe');
    analise.ignoradas.slice(0, 5).forEach(ig =>
      item(`• ${ig.linha}: ${ig.motivo}`, 'is-detalhe'));
    if (analise.ignoradas.length > 5) {
      item(`• … e mais ${analise.ignoradas.length - 5} linha(s)`, 'is-detalhe');
    }
  }
  if (analise.linhasVazias) item(`· ${analise.linhasVazias} linha(s) vazia(s)`, 'is-detalhe');
  analise.avisos.forEach(a => item(`⚠ ${a}`, 'is-warn'));
  item('Campo vazio na planilha não apaga o valor atual do painel.', 'is-detalhe');
  box.appendChild(resumo);

  if (analise.atualizados.length) {
    const diffTitulo = document.createElement('p');
    diffTitulo.className = 'import-preview-amostra-titulo';
    diffTitulo.textContent = 'Exemplos de atualização (antes → depois):';
    box.appendChild(diffTitulo);
    const diffLista = document.createElement('ul');
    diffLista.className = 'import-preview-amostra import-preview-diff';
    analise.atualizados.slice(0, 5).forEach(atualizacao => {
      const li = document.createElement('li');
      const mudancas = atualizacao.diff.slice(0, 4)
        .map(d => `${d.rotulo}: ${d.antes} → ${d.depois}`).join(' · ');
      li.textContent = `${atualizacao.id} · ${mudancas}` +
        (atualizacao.diff.length > 4 ? ` · +${atualizacao.diff.length - 4} campo(s)` : '');
      diffLista.appendChild(li);
    });
    if (analise.atualizados.length > 5) {
      const li = document.createElement('li');
      li.textContent = `… e mais ${analise.atualizados.length - 5} atualização(ões)`;
      diffLista.appendChild(li);
    }
    box.appendChild(diffLista);
  }

  if (analise.novos.length) {
    const amostraTitulo = document.createElement('p');
    amostraTitulo.className = 'import-preview-amostra-titulo';
    amostraTitulo.textContent = 'Primeiros registros novos:';
    box.appendChild(amostraTitulo);
    const amostra = document.createElement('ul');
    amostra.className = 'import-preview-amostra';
    analise.novos.slice(0, 5).forEach(r => {
      const li = document.createElement('li');
      li.textContent = analise.origem === 'jira'
        ? `${r.ticket} · ${r.cliente || '—'} · ${r.titulo || ''}`
        : `${r.protocolo} · ${r.nome || '—'} · ${r.motivo || ''} · ${r.data || ''}`;
      amostra.appendChild(li);
    });
    box.appendChild(amostra);
  }

  const totalMudancas = analise.novos.length + analise.atualizados.length;
  const botoes = document.createElement('div');
  botoes.className = 'import-preview-botoes';
  const btnConfirmar = document.createElement('button');
  btnConfirmar.type = 'button';
  btnConfirmar.className = 'btn-aplicar btn-aplicar--full';
  btnConfirmar.textContent = totalMudancas
    ? `Confirmar importação (${analise.novos.length} novo(s) + ${analise.atualizados.length} atualização(ões))`
    : 'Nada novo ou atualizado para importar';
  btnConfirmar.disabled = totalMudancas === 0;
  btnConfirmar.addEventListener('click', confirmarImportacao);
  const btnCancelar = document.createElement('button');
  btnCancelar.type = 'button';
  btnCancelar.className = 'btn-limpar btn-aplicar--full';
  btnCancelar.textContent = 'Cancelar';
  btnCancelar.addEventListener('click', () => {
    _limparPreviewImportacao();
    setImportStatus('Importação cancelada. Nada foi gravado.', 'warn');
    btnImportar.disabled = !_arquivoSelecionado;
  });
  botoes.append(btnConfirmar, btnCancelar);
  box.appendChild(botoes);
}

let _ultimoResumoImportacao = null;

function atualizarBotaoDesfazerImportacao() {
  const btn = document.getElementById('btnDesfazerImportacao');
  if (!btn) return;
  const lote = obterUltimoLoteImportacao();
  btn.style.display = lote ? '' : 'none';
  if (lote?.resumo) {
    btn.textContent = `Desfazer última importação (${lote.resumo})`;
  }
}

function _atualizarAposMudancaDados() {
  popularSelectMeses('periodoMes');
  popularImportMeses();
  if (typeof popularSeletorComparacao === 'function') popularSeletorComparacao();
  invalidarMapaClasseJira();
  aplicarFiltro();
  atualizarBotaoDesfazerImportacao();
}

function confirmarImportacao() {
  if (!_analisePendente) return false;
  const analise = _analisePendente;
  const totalMudancas = analise.novos.length + analise.atualizados.length;
  if (!totalMudancas) return false;

  const antes = _snapshotEstadoImportacao();
  aplicarRegistrosImportados(analise.origem, [
    ...analise.novos,
    ...analise.atualizados.map(a => a.registro)
  ]);
  const resumo = `${analise.novos.length} novo(s), ${analise.atualizados.length} atualizado(s)`;
  definirUltimoLoteImportacao({
    origem: analise.origem,
    quando: new Date().toISOString(),
    resumo,
    antes
  });

  if (!salvarDadosImportados()) {
    _restaurarSnapshotImportacao(antes);
    setImportStatus(
      'Não foi possível salvar a importação no navegador. Nada foi alterado.', 'error');
    _atualizarAposMudancaDados();
    return false;
  }

  _limparPreviewImportacao();
  _ultimoResumoImportacao = {
    origem: analise.origem,
    novos: analise.novos.length,
    atualizados: analise.atualizados.length,
    inalterados: analise.inalterados.length,
    ignorados: analise.ignoradas.length + analise.repetidos.length
  };
  setImportStatus(
    `✓ Importação ${analise.origem === 'jira' ? 'Jira' : 'Multi'} concluída: ` +
    `${analise.novos.length} novo(s), ${analise.atualizados.length} atualizado(s), ` +
    `${analise.inalterados.length} inalterado(s)` +
    (_ultimoResumoImportacao.ignorados
      ? ` · ${_ultimoResumoImportacao.ignorados} ignorado(s)` : '') +
    (analise.mesDetectado ? ` · Mês: ${labelMes(analise.mesDetectado)}` : '') +
    ' · Salvo no navegador. Você pode desfazer este lote.',
    'ok'
  );

  _atualizarAposMudancaDados();

  importFileInput.value = '';
  _arquivoSelecionado = null;
  importFileLabel.textContent = 'Selecionar arquivo .xlsx';
  btnImportar.disabled = true;
  return true;
}

function desfazerUltimaImportacao() {
  const lote = obterUltimoLoteImportacao();
  if (!lote?.antes) {
    setImportStatus('Não há importação para desfazer.', 'warn');
    atualizarBotaoDesfazerImportacao();
    return false;
  }
  const estadoAtual = _snapshotEstadoImportacao();
  _restaurarSnapshotImportacao(lote.antes);
  definirUltimoLoteImportacao(null);
  if (!salvarDadosImportados()) {
    _restaurarSnapshotImportacao(estadoAtual);
    setImportStatus('Não foi possível salvar o desfazer no navegador. Nada foi alterado.', 'error');
    _atualizarAposMudancaDados();
    return false;
  }
  _limparPreviewImportacao();
  _ultimoResumoImportacao = null;
  setImportStatus(`Última importação desfeita (${lote.resumo || 'lote anterior'}).`, 'ok');
  _atualizarAposMudancaDados();
  return true;
}
document.getElementById('btnDesfazerImportacao')
  ?.addEventListener('click', desfazerUltimaImportacao);
atualizarBotaoDesfazerImportacao();

// Botão principal: analisa e mostra a prévia (não grava nada ainda)
btnImportar.addEventListener('click', async () => {
  if (!_arquivoSelecionado) return;
  btnImportar.disabled = true;
  _limparPreviewImportacao();
  setImportStatus('Analisando arquivo…', '');
  try {
    const origem = document.querySelector('input[name="importOrigem"]:checked')?.value || 'jira';
    const mesRef = document.getElementById('importMesRef')?.value || '';
    _analisePendente = await analisarArquivoImportacao(_arquivoSelecionado, origem, mesRef);
    mostrarPreviewImportacao(_analisePendente);
    setImportStatus('Confira a prévia abaixo e confirme para gravar.', 'warn');
  } catch (err) {
    console.error('[excel-import]', err);
    setImportStatus(
      `Erro na análise: ${err.message || 'Falha desconhecida ao processar o arquivo.'}`,
      'error'
    );
  } finally {
    btnImportar.disabled = false;
  }
});

// Trocar arquivo ou origem invalida a prévia pendente
document.querySelectorAll('input[name="importOrigem"]').forEach(radio => {
  radio.addEventListener('change', _limparPreviewImportacao);
});

/* ---------- Helper de extração de cliente Jira (reusa a lógica do data.js) ---------- */
function _extrairClienteJiraFn(titulo) {
  const m = titulo.match(/^([^-–]+?)\s*[-–]/);
  return m ? m[1].trim() : titulo.split(' ')[0];
}

/* ==========================================================
   LIMPAR DADOS IMPORTADOS
   Remove todos os registros importados do localStorage e
   da memória, depois reaplica os filtros com os dados base.
   ========================================================== */

document.getElementById('btnLimparImportados').addEventListener('click', () => {
  const totalJira  = _importedJira.length + _overrideJira.length;
  const totalMulti = _importedMulti.length + _overrideMulti.length;

  if (totalJira === 0 && totalMulti === 0) {
    setImportStatus('Não há dados importados para limpar.', 'warn');
    return;
  }

  const confirma = window.confirm(
    `Isso removerá ${totalJira} registro(s)/atualização(ões) Jira e ` +
    `${totalMulti} registro(s)/atualização(ões) Multi salvos neste navegador.\n\n` +
    `Os dados do arquivo data.js (histórico base) não serão afetados; ` +
    `atualizações feitas sobre ele voltarão ao valor original.\n\nDeseja continuar?`
  );
  if (!confirma) return;

  const antes = _snapshotEstadoImportacao();
  _limparPreviewImportacao();
  _importedJira.length  = 0;
  _importedMulti.length = 0;
  _overrideJira.length  = 0;
  _overrideMulti.length = 0;
  definirUltimoLoteImportacao(null);
  if (!salvarDadosImportados()) {
    _restaurarSnapshotImportacao(antes);
    setImportStatus('Não foi possível salvar a limpeza no navegador. Nada foi alterado.', 'error');
    _atualizarAposMudancaDados();
    return;
  }
  _ultimoResumoImportacao = null;
  _atualizarAposMudancaDados();
  setImportStatus('Dados importados e atualizações removidos com sucesso.', 'ok');
});
