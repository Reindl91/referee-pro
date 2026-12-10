/* The worker returns cell values only. Workbook formulas, links and macros are never evaluated. */
const maxRows = 6000, maxColumns = 100, maxCellLength = 5000;

function cellValue(value) {
  if (typeof value !== 'string') return typeof value === 'number' && Number.isFinite(value) ? value : '';
  if (value.length > maxCellLength) throw Error('Eine Zelle ist länger als 5.000 Zeichen.');
  return value;
}

function readCsv(buffer) {
  const bytes = new Uint8Array(buffer);
  let text;
  if (bytes[0] === 255 && bytes[1] === 254) text = new TextDecoder('utf-16le').decode(bytes);
  else if (bytes[0] === 254 && bytes[1] === 255) text = new TextDecoder('utf-16be').decode(bytes);
  else {
    try { text = new TextDecoder('utf-8', {fatal: true}).decode(bytes); }
    catch { text = new TextDecoder('windows-1252').decode(bytes); }
  }
  text = text.replace(/^\ufeff/, '');
  const explicit = /^sep=([;,\t|])\r?\n/i.exec(text);
  if (explicit) text = text.slice(explicit[0].length);
  function split(separator, input, limit, probe = false) {
    const rows = [];
    let row = [], cell = '', quoted = false;
    const finishCell = () => {
      if (row.length >= maxColumns) throw Error('Die Tabelle hat mehr als 100 Spalten.');
      row.push(probe ? cell : cellValue(cell));
      cell = '';
    };
    for (let i = 0; i < input.length && rows.length < limit; i++) {
      const char = input[i];
      if (quoted) {
        if (char === '"' && input[i + 1] === '"') { cell += '"'; i++; }
        else if (char === '"') quoted = false;
        else cell += char;
      } else if (char === '"' && cell === '') quoted = true;
      else if (char === separator) finishCell();
      else if (char === '\r' || char === '\n') {
        if (char === '\r' && input[i + 1] === '\n') i++;
        finishCell();
        rows.push(row);
        row = [];
      } else cell += char;
    }
    if (!probe && quoted) throw Error('Ein CSV-Feld hat ein nicht geschlossenes Anführungszeichen.');
    if (rows.length < limit && (cell || row.length)) { finishCell(); rows.push(row); }
    return rows;
  }
  const separators = [';', '\t', ',', '|'];
  const sample = text.slice(0, 100_000);
  const score = separator => {
    try {
      const counts = new Map();
      for (const row of split(separator, sample, 25, true)) {
        if (row.length > 1) counts.set(row.length, (counts.get(row.length) || 0) + 1);
      }
      return Math.max(0, ...[...counts].map(([width, count]) => count * 10 + Math.min(width, 10)));
    } catch { return 0; }
  };
  const separator = explicit?.[1] ?? separators.map(item => ({item, score: score(item)})).sort((a, b) => b.score - a.score)[0].item;
  const rows = split(separator, text, maxRows + 1);
  if (rows.length > maxRows) throw Error('Bitte teile die Datei in höchstens 6.000 Zeilen pro Import auf.');
  return [{name: 'CSV', start: 1, rows}];
}

function checkZip(buffer) {
  const view = new DataView(buffer);
  let end = buffer.byteLength - 22;
  const first = Math.max(0, end - 65_535);
  while (end >= first && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < first) throw Error('Die XLSX-Datei ist beschädigt.');
  const count = view.getUint16(end + 10, true);
  let position = view.getUint32(end + 16, true), total = 0;
  if (count > 3000) throw Error('Die XLSX-Datei enthält zu viele Bestandteile.');
  for (let i = 0; i < count; i++) {
    if (position + 46 > end || view.getUint32(position, true) !== 0x02014b50) throw Error('Die XLSX-Datei ist beschädigt.');
    total += view.getUint32(position + 24, true);
    if (total > 80_000_000) throw Error('Die XLSX-Datei ist entpackt zu groß.');
    position += 46 + view.getUint16(position + 28, true) + view.getUint16(position + 30, true) + view.getUint16(position + 32, true);
  }
  if (position > end) throw Error('Die XLSX-Datei ist beschädigt.');
}

function readExcel(buffer, extension) {
  const view = new DataView(buffer);
  if (buffer.byteLength < 8) throw Error('Die Excel-Datei ist beschädigt.');
  if (extension === 'xlsx') {
    if (view.getUint32(0, true) !== 0x04034b50) throw Error('Die Datei hat kein gültiges XLSX-Format.');
    checkZip(buffer);
  } else {
    const signature = view.getUint16(0, true);
    if (![0xcfd0, 0x0009, 0x0209, 0x0409, 0x0809].includes(signature)) throw Error('Die Datei hat kein gültiges XLS-Format.');
  }
  importScripts('./vendor/xlsx.js');
  const workbook = XLSX.read(buffer, {type: 'array', cellNF: true, cellText: true, cellHTML: false,
    cellFormula: true, bookVBA: false, dense: true, sheetRows: maxRows + 1});
  if (workbook.SheetNames.length > 40) throw Error('Bitte wähle eine Arbeitsmappe mit höchstens 40 Tabellenblättern.');
  const date1904 = Boolean(workbook.Workbook?.WBProps?.date1904);
  let total = 0;
  return workbook.SheetNames.flatMap(name => {
    const sheet = workbook.Sheets[name];
    if (!sheet?.['!ref']) return [];
    const full = XLSX.utils.decode_range(sheet['!fullref'] || sheet['!ref']);
    if (full.e.c - full.s.c + 1 > maxColumns || full.e.r - full.s.r + 1 > maxRows) {
      throw Error('Ein Tabellenblatt überschreitet 6.000 Zeilen oder 100 Spalten.');
    }
    const range = XLSX.utils.decode_range(sheet['!ref']);
    const rows = [];
    for (let r = range.s.r; r <= range.e.r; r++) {
      const row = [];
      for (let c = range.s.c; c <= range.e.c; c++) {
        const cell = sheet['!data']?.[r]?.[c] ?? sheet[XLSX.utils.encode_cell({r, c})];
        if (!cell || !['s', 'str', 'n'].includes(cell.t)) { row.push(''); continue; }
        const value = cellValue(cell.v);
        const formatted = cellValue(cell.w);
        const formula = typeof cell.f === 'string';
        const total = formula && /^(?:_xlfn\.)?(?:SUM|SUBTOTAL|AGGREGATE|SUMIF|SUMIFS|COUNTIF|COUNTIFS|AVERAGE)\(/i.test(cell.f) &&
          [...cell.f.matchAll(/\$?[A-Z]{1,3}\$?(\d+)\s*:\s*\$?[A-Z]{1,3}\$?(\d+)/gi)].some(([, start, end]) => start !== end);
        const deducted = formula ? [...cell.f.matchAll(/-\s*\$?([A-Z]{1,3})\$?(\d+)\b/gi)]
          .filter(([, , row]) => Number(row) === r + 1).map(([, column]) => XLSX.utils.decode_col(column.toUpperCase())) : [];
        const deductedRates = formula ? [...cell.f.matchAll(/-\s*\(\s*\$?([A-Z]{1,3})\$?(\d+)\s*\*\s*(\d+(?:\.\d+)?)\s*\)/gi)]
          .filter(([, , row]) => Number(row) === r + 1)
          .map(([, column, , factor]) => [XLSX.utils.decode_col(column.toUpperCase()), Number(factor)]) : [];
        row.push(formula || typeof value === 'number' && formatted && formatted !== String(value) ?
          {value, formatted, formula, total, deducted, deductedRates, excelTime: /(?:^|[^\\])(?:\[h+\]|h{1,2}:|m{1,2}:ss)/i.test(cell.z || '')} : value);
      }
      rows.push(row);
    }
    total += rows.length;
    if (total > maxRows) throw Error('Bitte teile die Arbeitsmappe in höchstens 6.000 Zeilen pro Import auf.');
    return [{name, start: range.s.r + 1, date1904, rows}];
  });
}

self.onmessage = event => {
  const {buffer, extension} = event.data;
  try {
    if (!['csv', 'xlsx', 'xls'].includes(extension) || buffer.byteLength > 12_000_000) throw Error('Bitte wähle XLSX, XLS oder CSV mit höchstens 12 MB.');
    const sheets = extension === 'csv' ? readCsv(buffer) : readExcel(buffer, extension);
    self.postMessage({sheets});
  } catch (error) {
    const message = error?.message;
    self.postMessage({error: typeof message === 'string' && /^(Bitte |Die |Das |Ein)/.test(message) ?
      message : 'Die Datei konnte nicht gelesen werden. Prüfe das Format und einen möglichen Passwortschutz.'});
  }
};
