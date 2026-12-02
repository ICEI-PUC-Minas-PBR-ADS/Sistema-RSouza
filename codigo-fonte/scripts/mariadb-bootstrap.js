export function extractCoreDdlStatements(schema) {
  const start = schema.indexOf('-- TABELAS CORE');
  const end = schema.indexOf('-- TABELAS WHATSAPP REAL', start);
  if (start < 0 || end < 0) throw new Error('Seções de schema core não encontradas.');

  const lines = schema.slice(start, end).split(/\r?\n/);
  const statements = [];

  for (let index = 0; index < lines.length; index++) {
    if (!/^-- CREATE TABLE `[^`]+` \($/.test(lines[index])) continue;

    const block = [];
    let completed = false;
    for (let lineIndex = index; lineIndex < lines.length; lineIndex++) {
      const match = lines[lineIndex].match(/^-- ?(.*)$/);
      if (!match) throw new Error('Definição comentada de tabela core está incompleta.');
      block.push(match[1]);
      if (match[1].trimEnd().endsWith(';')) {
        index = lineIndex;
        completed = true;
        break;
      }
    }

    if (!completed) throw new Error('Definição comentada de tabela core não termina com ponto e vírgula.');

    let statement = block.join('\n').replace(/^CREATE TABLE /, 'CREATE TABLE IF NOT EXISTS ');
    statement = statement.replace(/^\s*CONSTRAINT `fk_campanha_template`[^\n]*\n/m, '');
    statements.push(statement);
  }

  if (!statements.length) throw new Error('Nenhuma tabela core foi encontrada no schema.');
  return statements;
}

export function splitMysqlStatements(source) {
  const sql = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const statements = [];
  let delimiter = ';';
  let buffer = '';

  for (const line of sql.split(/\r?\n/)) {
    const directive = line.match(/^\s*DELIMITER\s+(\S+)\s*$/i);
    if (directive) {
      if (buffer.trim()) throw new Error('Há SQL pendente antes de uma diretiva DELIMITER.');
      delimiter = directive[1];
      continue;
    }
    if (/^\s*--/.test(line)) continue;

    buffer += `${line}\n`;
    if (line.trimEnd().endsWith(delimiter)) {
      const statement = buffer.slice(0, buffer.lastIndexOf(delimiter)).trim();
      if (statement) statements.push(statement);
      buffer = '';
    }
  }

  if (buffer.trim()) throw new Error('O arquivo SQL terminou com uma instrução incompleta.');
  return statements;
}
