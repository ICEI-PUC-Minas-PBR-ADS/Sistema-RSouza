/**
 * Backup e validação do banco SQLite (standalone)
 * Combina: backup.js + validate-backup.js + funções de maintenance.js
 * Uso:
 *   npm run db:backup           # Cria backup
 *   npm run db:backup -- --validate <arquivo>  # Valida backup
 *   npm run db:backup -- --list               # Lista backups
 */

import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase, ALL_TABLES, MAX_SUPPORTED_SCHEMA_VERSION, validateDatabaseSchema } from '../server/database.js';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';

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

async function createBackup() {
  const databasePath = process.env.DATABASE_PATH || './data/rsouza.sqlite';
  const directory = process.env.BACKUP_DIR || (databasePath === ':memory:' ? './data/backups' : join(dirname(databasePath), 'backups'));
  const keep = Number(process.env.BACKUP_KEEP || 10);

  if (!existsSync(databasePath)) {
    throw new Error(`Banco não encontrado: ${databasePath}. Inicie o servidor ou informe DATABASE_PATH.`);
  }

  const db = openDatabase(databasePath);
  try {
    const result = backupDatabase(db, { directory, keep });
    console.log('✅ Backup criado com sucesso:');
    console.log(JSON.stringify(result, null, 2));
    return result;
  } finally {
    db.close();
  }
}

async function validateBackupFile(backupPath) {
  if (!existsSync(backupPath)) {
    throw new Error(`Backup não encontrado: ${backupPath}`);
  }

  console.log(`🔍 Validando: ${backupPath}`);
  const result = validateBackup(backupPath);
  console.log('✅ Backup válido:');
  console.log(JSON.stringify(result, null, 2));
  return result;
}

async function listBackupFiles() {
  const databasePath = process.env.DATABASE_PATH || './data/rsouza.sqlite';
  const directory = process.env.BACKUP_DIR || (databasePath === ':memory:' ? './data/backups' : join(dirname(databasePath), 'backups'));

  const backups = listBackups(directory, DEFAULT_PREFIX);

  if (backups.length === 0) {
    console.log('📭 Nenhum backup encontrado');
    return [];
  }

  console.log(`📦 ${backups.length} backup(s) encontrado(s):\n`);
  for (const b of backups) {
    console.log(`  ${b.arquivo}`);
    console.log(`    Criado: ${b.criadoEm}`);
    console.log(`    Tamanho: ${(b.bytes / 1024).toFixed(1)} KB`);
    console.log(`    Esquema: ${b.esquema || 'desconhecido'}`);
    console.log(`    SHA256: ${b.sha256 || 'sem manifesto'}\n`);
  }

  return backups;
}

async function main() {
  const args = process.argv.slice(2);
  const command = args[0];

  await loadEnv();

  console.log('='.repeat(60));
  console.log('BACKUP / VALIDAÇÃO SQLITE');
  console.log('='.repeat(60));

  try {
    switch (command) {
      case '--validate':
        if (!args[1]) throw new Error('Informe o caminho do backup: --validate <arquivo>');
        await validateBackupFile(args[1]);
        break;
      case '--list':
        await listBackupFiles();
        break;
      default:
        await createBackup();
        break;
    }
    console.log('\n✅ Concluído');
    process.exit(0);
  } catch (error) {
    console.error(`\n❌ Erro: ${error.message}`);
    process.exit(1);
  }
}

main().catch(error => {
  console.error('Erro fatal:', error);
  process.exit(1);
});