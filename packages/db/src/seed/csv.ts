/** Parses RFC 4180 CSV with a header row. Used only to check the dataset's CSV and JSON agree. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [[]];
  const cell = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r?\n|$)/gy;
  while (cell.lastIndex < text.length) {
    const match = cell.exec(text);
    if (!match) throw new Error('Malformed CSV');
    const [, quoted, plain, separator] = match;
    rows.at(-1)?.push(quoted === undefined ? (plain ?? '') : quoted.replaceAll('""', '"'));
    if (separator !== ',' && cell.lastIndex < text.length) rows.push([]);
  }
  const [header = [], ...records] = rows;
  return records.map((record) =>
    Object.fromEntries(header.map((key, i) => [key, record[i] ?? ''])),
  );
}
