const HEADERS = ["measuredAt", "deviceId", "type", "value", "unit"];

function parseCsv(csv) {
  const records = [];
  let row = [], cell = "", quoted = false;
  for (let index = 0; index < csv.length; index += 1) {
    const char = csv[index];
    if (quoted) {
      if (char === '"' && csv[index + 1] === '"') { cell += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') { row.push(cell); cell = ""; }
    else if (char === '\n') { row.push(cell.replace(/\r$/, "")); records.push(row); row = []; cell = ""; }
    else cell += char;
  }
  if (quoted) throw new Error("Le CSV reçu est incomplet.");
  if (cell || row.length) { row.push(cell); records.push(row); }
  return records.filter(record => !(record.length === 1 && record[0] === ""));
}

function escapeCell(value) {
  let safe = String(value ?? "");
  if (/^[=+@\-\t\r]/.test(safe)) safe = `'${safe}`;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function createMeasurementsCsv(results) {
  const rows = [];
  for (const result of results) {
    if (Array.isArray(result)) {
      rows.push(...result.map(item => [item.measuredAt, item.deviceId, item.type, item.value, item.unit]));
      continue;
    }
    const records = parseCsv(result);
    if (!records.length) continue;
    const header = records.shift();
    if (header.join(",") !== HEADERS.join(",")) throw new Error("Format CSV inattendu.");
    rows.push(...records);
  }
  return `\uFEFF${[HEADERS, ...rows].map(row => row.map(escapeCell).join(",")).join("\r\n")}\r\n`;
}

export function swaggerUrl(apiBaseUrl, currentOrigin) {
  const base = apiBaseUrl || currentOrigin;
  return new URL("/swagger-ui.html", base).toString();
}
