/**
 * Restauração de backup SQLite (standalone)
 * Origem: restore.js + funções de maintenance.js
 * Uso: npm run db:restore -- <caminho-do-backup.sqlite>
 */

import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync as fsExistsSync, mkdirSync, readFileSync, rmSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { openDatabase, ALL_TABLES, MAX_SUPPORTED_SCHEMA_VERSION, validateDatabaseSchema } from '../server/database.js';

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
  if (!fsExistsSync(targetDirectory)) return [];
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
  if (!fsExistsSync(file)) throw new Error(`Backup não encontrado: ${file}`);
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

function restoreBackup({ databasePath, backupPath, backupDirectory = dirname(backupPath), now = new Date() }) {
  if (!databasePath || databasePath === ':memory:') throw new Error('A restauração exige um banco em arquivo (DATABASE_PATH).');
  if (!fsExistsSync(backupPath)) throw new Error(`Backup não encontrado: ${backupPath}`);
  const validation = validateBackup(backupPath);
  if (validation.esquema < 2 || validation.esquema > MAX_SUPPORTED_SCHEMA_VERSION) {
    throw new Error(`O backup usa esquema ${validation.esquema}; são aceitos esquemas 2 a ${MAX_SUPPORTED_SCHEMA_VERSION}.`);
  }

  const targetDirectory = resolve(backupDirectory);
  mkdirSync(targetDirectory, { recursive: true });
  let safety = null;
  if (fsExistsSync(databasePath)) {
    safety = join(targetDirectory, `before-restore-${stamp(now)}.sqlite`);
    const current = new DatabaseSync(databasePath);
    try {
      current.prepare('VACUUM INTO ?').run(safety);
      safeChmod(safety);
    } finally {
      current.close();
    }
  }

  const temporary = `${databasePath}.restore-${stamp(now)}.tmp`;
  copyFileSync(backupPath, temporary);
  try {
    const temporaryValidation = validateBackup(temporary);
    if (temporaryValidation.integridade !== 'ok') throw new Error('A cópia temporária não passou na verificação de integridade.');
    rmSync(databasePath, { force: true });
    renameSync(temporary, databasePath);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw new Error(`Falha ao restaurar: ${error.message}${safety ? ` O banco anterior foi preservado em ${safety}.` : ''}`);
  }
  for (const suffix of ['-wal', '-shm', '-journal']) rmSync(`${databasePath}${suffix}`, { force: true });
  return { restauradoDe: resolve(backupPath), seguranca: safety, validacao: validateBackup(databasePath) };
}

async function main() {
  const args = process.argv.slice(2);
  const backupPath = args[0];

  if (!backupPath) {
    console.error('Uso: npm run db:restore -- <caminho-do-backup.sqlite>');
    console.error('   Exemplo: npm run db:restore -- ./data/backups/rsouza-2026-11-28T10-30-00.sqlite');
    process.exit(1);
  }

  await loadEnv();

  const databasePath = process.env.DATABASE_PATH || './data/rsouza.sqlite';
  const directory = process.env.BACKUP_DIR || (databasePath === ':memory:' ? './data/backups' : join(dirname(databasePath), 'backups'));

  if (!fsExistsSync(backupPath)) {
    throw new Error(`Backup não encontrado: ${backupPath}`);
  }

  if (!databasePath || databasePath === ':memory:') {
    throw new Error('Restauração exige banco em arquivo (DATABASE_PATH não pode ser :memory:)');
  }

  console.log('='.repeat(60));
  console.log('RESTAURAÇÃO DE BACKUP');
  console.log('='.repeat(60));
  console.log(`Banco destino: ${databasePath}`);
  console.log(`Backup origem: ${backupPath}\n`);

  try {
    const result = restoreBackup({ databasePath, backupPath, backupDirectory: directory });
    console.log('✅ Restauração concluída:');
    console.log(JSON.stringify(result, null, 2));
    process.exit(0);
  } catch (error) {
    console.error(`\n❌ Falha na restauração: ${error.message}`);
    process.exit(1);
  }
}

main().catch(error => {
  console.error('Erro fatal:', error);
  process.exit(1);
});