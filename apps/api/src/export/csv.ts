type CsvValue = string | number | Date | null;

export function csvRow(values: CsvValue[]): string {
  return values.map((value) => {
    let text = value instanceof Date ? value.toISOString() : String(value ?? '');
    // Prevent spreadsheet formula evaluation when opening contact or message text.
    if (typeof value === 'string' && /^[\s]*[=+@-]|^[\t\r\n]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }).join(',') + '\r\n';
}
