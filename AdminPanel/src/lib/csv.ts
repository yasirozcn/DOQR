// CSV okuma (öğrenci toplu ekleme) ve yazma (Günlük rapor). Türkçe Excel ";" ile, diğerleri "," ile kaydeder; ayraç ilk satırdan anlaşılır.
// Tırnaklı alanlar ("Yılmaz; Ali", içinde "" kaçışı) ve dosya başındaki BOM desteklenir. Boş satırlar atlanır.

export function parseCsv(text: string): string[][] {
  const input = text.replace(/^﻿/, "");
  const firstLine = input.slice(0, input.search(/\r?\n|$/));
  const delimiter = firstLine.split(";").length > firstLine.split(",").length ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"' && input[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && input[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  row.push(field);
  rows.push(row);
  return rows.map((r) => r.map((f) => f.trim())).filter((r) => r.some((f) => f !== ""));
}

/**
 * Türkçe Excel'in doğrudan açtığı CSV: ";" ayraç, BOM, CRLF. "=", "+", "-", "@" ile başlayan hücre Excel'de formül
 * olarak çalışmasın diye başına "'" eklenir (adlar CSV ile içe aktarılabildiği için).
 */
export function toCsv(rows: string[][]): string {
  const cell = (value: string) => {
    const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
    return /[;"\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
  };
  return "\uFEFF" + rows.map((row) => row.map(cell).join(";")).join("\r\n") + "\r\n";
}
