type Cell = string | number | boolean | Date | null | undefined | readonly string[];

function formatCell(value: Cell): string {
  if (value === null || value === undefined || value === '') return '-';
  if (value instanceof Date) return value.toISOString().slice(0, 16).replace('T', ' ');
  if (Array.isArray(value)) return value.length > 0 ? value.join(', ') : '-';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  return String(value);
}

/** Renders rows as a fixed-width text table. Column order follows the first row's keys. */
export function renderTable(rows: ReadonlyArray<Record<string, Cell>>): string {
  const first = rows[0];
  if (!first) return '(none)';
  const columns = Object.keys(first);
  const body = rows.map((row) => columns.map((col) => formatCell(row[col])));
  const widths = columns.map((col, i) => Math.max(col.length, ...body.map((cells) => cells[i]!.length)));
  const line = (cells: string[]) => cells.map((cell, i) => cell.padEnd(widths[i]!)).join('  ').trimEnd();
  return [line(columns), line(widths.map((w) => '-'.repeat(w))), ...body.map(line)].join('\n');
}
