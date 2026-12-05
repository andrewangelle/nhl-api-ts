export type CsvValue = string | number | boolean | null | undefined;
export type CsvRow = Record<string, CsvValue>;

/**
 * Flattens nested objects to dot-path columns; arrays become JSON strings and
 * an empty object becomes `{}`, so no field is dropped.
 */
export function flatten(value: object, prefix = '', row: CsvRow = {}): CsvRow {
  for (const [key, child] of Object.entries(value)) {
    const column = prefix ? `${prefix}.${key}` : key;
    if (
      Array.isArray(child) ||
      (child !== null &&
        typeof child === 'object' &&
        Object.keys(child).length === 0)
    ) {
      row[column] = JSON.stringify(child);
    } else if (child !== null && typeof child === 'object') {
      flatten(child, column, row);
    } else {
      row[column] = child as CsvValue;
    }
  }
  return row;
}

function escapeCell(value: CsvValue): string {
  // null and undefined are empty cells.
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/**
 * RFC 4180 CSV with a header row. `columns` are always emitted, in order, so
 * every file of a source shares a header. Keys the list doesn't know about
 * are appended, sorted, so new API fields are never dropped.
 */
export function toCsv(rows: CsvRow[], columns: readonly string[]): string {
  const known = new Set(columns);
  const extra = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!known.has(key)) {
        extra.add(key);
      }
    }
  }
  const header = [...columns, ...[...extra].sort()];
  const lines = [
    header.map(escapeCell).join(','),
    ...rows.map((row) =>
      // Own fields only: a row without `toString` must not read Object.prototype's.
      header
        .map((column) =>
          escapeCell(Object.hasOwn(row, column) ? row[column] : undefined),
        )
        .join(','),
    ),
  ];
  return `${lines.join('\n')}\n`;
}
