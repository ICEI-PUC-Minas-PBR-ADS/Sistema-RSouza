/**
 * Utilitários de manutenção do banco SQLite (standalone)
 * Uso: npm run db:maintenance -- <comando>
 * Comandos: backup, list, validate <arquivo>, integrity, vacuum
 */

import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase, ALL_TABLES, MAX_SUPPORTED_SCHEMA_VERSION, validateDatabaseSchema } from '../server/database.js';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, readFileSync, readdirSync, rmSync, renameSync, statSync, writeFileSync, mkdirSync } from 'node:fs';

const DEFAULT_PREFIX = 'rsouza';

async function loadEnv() {
  if (existsSync('.env') && process.loadEnvFile) {
    process.loadEnvFile('.env');
  }
}

function stamp(now) {
  const instant = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(instant.getTime())) throw new Error('Data inválida para o nome do backup.');
  return instant.toISOString().replace(/[:.]/g, '-');
}

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function safeChmod(file, mode = 0o600) {
  try { chmodSync(file, mode); } catch { /* Windows pode não aplicar permissões POSIX. */ }
}

function mainFileOf(db) {
  const main = db.prepare('PRAGMA database_list').all().find(row => row.name === 'main');
  return main?.file || null;
}

function backupDatabase(db, { directory = './data/backups', prefix = DEFAULT_PREFIX, keep = 10, now = new Date() } = {}) {
  const source = mainFileOf(db);
  if (!source) throw Object.assign(new Error('Backup exige um banco em arquivo; o banco em memória não pode ser copiado.'), { status: 409 });
  const targetDirectory = resolve(directory);
  mkdirSync(targetDirectory, { recursive: true });
  const base = `${prefix}-${stamp(now)}`;
  let file = join(targetDirectory, `${base}.sqlite`);
  for (let index = 1; existsSync(file); index++) file = join(targetDirectory, `${base}-${index}.sqlite`);

  db.prepare('VACUUM INTO ?').run(file);
  safeChmod(file);
  const schema = db.prepare('PRAGMA user_version').get().user_version;
  const metadata = {
    arquivo: file.split(/[\\/]/).pop(),
    caminho: file,
    criadoEm: new Date(now).toISOString(),
    esquema: schema,
    bytes: statSync(file).size,
    sha256: sha256(file),
    origem: 'manual',
    registros: Object.fromEntries(ALL_TABLES.map(table => [table, db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n])),
  };
  writeFileSync(`${file}.json`, JSON.stringify(metadata, null, 2), { flag: 'wx', mode: 0o600 });
  safeChmod(`${file}.json`);

  const maximum = Number.isInteger(Number(keep)) && Number(keep) > 0 ? Number(keep) : 10;
  const backups = listBackups(targetDirectory, prefix);
  const pruned = [];
  for (const item of backups.slice(maximum)) {
    if (item.caminho === file) continue;
    rmSync(item.caminho, { force: true });
    rmSync(`${item.caminho}.json`, { force: true });
    pruned.push(item.arquivo);
  }
  return { ...metadata, podados: pruned };
}

function listBackups(directory = './data/backups', prefix = DEFAULT_PREFIX) {
  const targetDirectory = resolve(directory);
  if (!existsSync(targetDirectory)) return [];
  const pattern = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-.*\\.sqlite$`);
  return readdirSync(targetDirectory)
    .filter(file => pattern.test(file))
    .map(file => {
      const caminho = join(targetDirectory, file);
      const stats = statSync(caminho);
      let manifest = null;
      try { manifest = JSON.parse(readFileSync(`${caminho}.json`, 'utf8')); } catch { /* manifesto é opcional */ }
      return {
        arquivo: file,
        caminho,
        bytes: stats.size,
        criadoEm: manifest?.criadoEm || stats.mtime.toISOString(),
        sha256: manifest?.sha256 || null,
        esquema: manifest?.esquema || null,
      };
    })
    .sort((left, right) => String(right.criadoEm).localeCompare(String(left.criadoEm)) || right.arquivo.localeCompare(left.arquivo));
}

function validateBackup(file) {
  if (!existsSync(file)) throw new Error(`Backup não encontrado: ${file}`);
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const integrity = db.prepare('PRAGMA integrity_check').get();
    const integrityResult = Object.values(integrity || {})[0];
    if (integrityResult !== 'ok') throw new Error(`Backup com falha de integridade: ${integrityResult}`);
    const schema = db.prepare('PRAGMA user_version').get().user_version;
    if (schema > MAX_SUPPORTED_SCHEMA_VERSION) throw new Error(`Backup de esquema ${schema}, mais novo que o suportado (${MAX_SUPPORTED_SCHEMA_VERSION}).`);
    const missing = ALL_TABLES.filter(table => !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table));
    if (missing.length) throw new Error(`Backup incompleto: faltam as tabelas ${missing.join(', ')}.`);
    if (schema >= 5) validateDatabaseSchema(db, schema);
    const registros = Object.fromEntries(ALL_TABLES.map(table => [table, db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n]));
    return { arquivo: resolve(file), esquema: schema, integridade: integrityResult, bytes: statSync(file).size, registros };
  } finally {
    db?.close();
  }
}

async function runBackup() {
  const databasePath = process.env.DATABASE_PATH || './data/rsouza.sqlite';
  const directory = process.env.BACKUP_DIR || (databasePath === ':memory:' ? './data/backups' : join(dirname(databasePath), 'backups'));
  const keep = Number(process.env.BACKUP_KEEP || 10);

  if (!existsSync(databasePath)) throw new Error(`Banco não encontrado: ${databasePath}`);

  const db = openDatabase(databasePath);
  try {
    const result = backupDatabase(db, { directory, keep });
    console.log('✅ Backup:', result.arquivo);
    console.log(`   Esquema: ${result.esquema}, Tamanho: ${(result.bytes/1024).toFixed(1)} KB`);
    console.log(`   Podados: ${result.podados?.join(', ') || 'nenhum'}`);
  } finally {
    db.close();
  }
}

async function runListBackups() {
  const databasePath = process.env.DATABASE_PATH || './data/rsouza.sqlite';
  const directory = process.env.BACKUP_DIR || (databasePath === ':memory:' ? './data/backups' : join(dirname(databasePath), 'backups'));

  const backups = listBackups(directory, DEFAULT_PREFIX);

  if (backups.length === 0) {
    console.log('📭 Nenhum backup');
    return;
  }

  console.log(`📦 ${backups.length} backup(s):`);
  for (const b of backups) {
    console.log(`  ${b.arquivo} (${(b.bytes/1024).toFixed(1)} KB, esquema ${b.esquema || '?'})`);
  }
}

async function runValidate(backupPath) {
  if (!backupPath) throw new Error('Informe o caminho do backup');
  if (!existsSync(backupPath)) throw new Error(`Backup não encontrado: ${backupPath}`);

  const result = validateBackup(backupPath);
  console.log('✅ Backup válido:');
  console.log(`  Esquema: ${result.esquema}`);
  console.log(`  Integridade: ${result.integridade}`);
  console.log(`  Tabelas: ${Object.entries(result.registros).map(([k,v])=>`${k}=${v}`).join(', ')}`);
}

async function runIntegrityCheck() {
  const databasePath = process.env.DATABASE_PATH || './data/rsouza.sqlite';
  if (!existsSync(databasePath)) throw new Error(`Banco não encontrado: ${databasePath}`);

  const db = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const integrity = db.prepare('PRAGMA integrity_check').get();
    const result = Object.values(integrity || {})[0];
    console.log(`Integridade: ${result === 'ok' ? '✅ OK' : '❌ ' + result}`);

    const schema = db.prepare('PRAGMA user_version').get().user_version;
    console.log(`Esquema: ${schema}`);

    for (const table of ALL_TABLES) {
      const count = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
      console.log(`  ${table}: ${count}`);
    }
  } finally {
    db.close();
  }
}

async function runVacuum() {
  const databasePath = process.env.DATABASE_PATH || './data/rsouza.sqlite';
  if (!existsSync(databasePath)) throw new Error(`Banco não encontrado: ${databasePath}`);

  const db = new DatabaseSync(databasePath);
  try {
    const before = db.prepare('PRAGMA page_count').get().page_count;
    db.exec('VACUUM');
    const after = db.prepare('PRAGMA page_count').get().page_count;
    console.log(`VACUUM concluído: ${before} → ${after} páginas`);
  } finally {
    db.close();
  }
}

async function main() {
  const args = process.argv.slice(2);
  const command = args[0] || 'help';

  await loadEnv();

  console.log('='.repeat(50));
  console.log('MANUTENÇÃO DO BANCO');
  console.log('='.repeat(50));

  try {
    switch (command) {
      case 'backup':
        await runBackup();
        break;
      case 'list':
        await runListBackups();
        break;
      case 'validate':
        await runValidate(args[1]);
        break;
      case 'integrity':
        await runIntegrityCheck();
        break;
      case 'vacuum':
        await runVacuum();
        break;
      default:
        console.log('Comandos disponíveis:');
        console.log('  backup     - Cria backup');
        console.log('  list       - Lista backups');
        console.log('  validate   - Valida arquivo de backup');
        console.log('  integrity  - Verifica integridade do banco atual');
        console.log('  vacuum     - Executa VACUUM no banco');
        console.log('\nUso: npm run db:maintenance -- <comando> [args]');
        process.exit(1);
    }
    console.log('\n✅ Concluído');
  } catch (error) {
    console.error(`\n❌ Erro: ${error.message}`);
    process.exit(1);
  }
}

main().catch(error => {
  console.error('Erro fatal:', error);
  process.exit(1);
});