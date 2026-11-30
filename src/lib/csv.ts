/** Planilha CSV para o Excel em português: separador ";", BOM UTF-8 e proteção contra fórmulas em células. */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  // Texto que começa com =, +, -, @ ou tabulação vira fórmula no Excel: um apóstrofo desliga isso.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: unknown[][]): string {
  return '﻿' + [header, ...rows].map((r) => r.map(csvCell).join(';')).join('\r\n') + '\r\n';
}
