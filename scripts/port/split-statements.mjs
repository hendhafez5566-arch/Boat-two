const dollarTag = /^\$(?:[A-Za-z_][A-Za-z_0-9]*)?\$/;
const identifierCharacter = /[A-Za-z_0-9$\u0080-\uffff]/;

export function splitStatements(sql) {
  const statements = [];
  let start = 0;
  let quote = '';
  let escapeString = false;
  let hasCode = false;
  let lineComment = false;
  let blockDepth = 0;

  function emit(end) {
    if (hasCode) {
      const fragment = sql.slice(start, end);
      const leadingBlankLines = fragment.match(/^(?:[^\S\r\n]*\r?\n)*/)[0].length;
      const text = fragment.slice(leadingBlankLines).replace(/(?:\r?\n[^\S\r\n]*)+$/, '');
      statements.push({
        index: statements.length + 1,
        line: 1 + (sql.slice(0, start + leadingBlankLines).match(/\n/g)?.length ?? 0),
        text,
      });
    }
    start = end;
    hasCode = false;
  }

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (lineComment) {
      if (ch === '\n') lineComment = false;
    } else if (blockDepth) {
      if (ch === '/' && next === '*') { blockDepth++; i++; }
      else if (ch === '*' && next === '/') { blockDepth--; i++; }
    } else if (quote.startsWith('$')) {
      if (sql.startsWith(quote, i)) { i += quote.length - 1; quote = ''; }
    } else if (quote) {
      if (escapeString && ch === '\\') i++;
      else if (ch === quote) {
        if (next === quote) i++;
        else { quote = ''; escapeString = false; }
      }
    } else if (ch === '-' && next === '-') {
      lineComment = true;
      i++;
    } else if (ch === '/' && next === '*') {
      blockDepth++;
      i++;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      escapeString = ch === "'" && /[Ee]/.test(sql[i - 1] ?? '') &&
        !identifierCharacter.test(sql[i - 2] ?? '');
      hasCode = true;
    } else if (ch === '$' && !identifierCharacter.test(sql[i - 1] ?? '') && dollarTag.test(sql.slice(i, sql.indexOf('$', i + 1) + 1))) {
      quote = sql.slice(i, sql.indexOf('$', i + 1) + 1);
      i += quote.length - 1;
      hasCode = true;
    } else if (ch === ';') {
      emit(i + 1);
    } else if (/\S/.test(ch)) {
      hasCode = true;
    }
  }
  if (quote || blockDepth) throw new Error('Unterminated SQL quote or block comment');
  emit(sql.length);
  return statements;
}
