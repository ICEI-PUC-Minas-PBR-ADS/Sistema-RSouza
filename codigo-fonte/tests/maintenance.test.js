import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase, seedDatabase, demoCnpj } from '../server/database.js';
import { backupDatabase, listBackups, restoreBackup, validateBackup } from '../server/maintenance.js';

test('backup integral, manifesto, validação e restauração com cópia de segurança', () => {
  const directory = mkdtempSync(join(tmpdir(), 'rsouza-backup-'));
  const databasePath = join(directory, 'app.sqlite');
  const backupDirectory = join(directory, 'backups');
  try {
    let db = openDatabase(databasePath);
    seedDatabase(db);
    const backup = backupDatabase(db, { directory: backupDirectory, now: new Date('2026-01-01T10:00:00.000Z') });
    assert.ok(existsSync(backup.caminho));
    assert.ok(existsSync(`${backup.caminho}.json`));
    assert.match(backup.arquivo, /^rsouza-2026-01-01T10-00-00-000Z\.sqlite$/);
    assert.equal(backup.registros.CLIENTE, 3);
    assert.equal(validateBackup(backup.caminho).integridade, 'ok');
    assert.equal(validateBackup(backup.caminho).esquema, 5);

    db.prepare('UPDATE CLIENTE SET razao_social=? WHERE CNPJ=?').run('Alterado depois do backup', demoCnpj(1));
    db.close();

    const restored = restoreBackup({
      databasePath,
      backupPath: backup.caminho,
      backupDirectory,
      now: new Date('2026-01-02T10:00:00.000Z'),
    });
    assert.ok(restored.seguranca && existsSync(restored.seguranca));
    assert.equal(restored.validacao.esquema, 5);
    assert.equal(restored.validacao.integridade, 'ok');

    db = openDatabase(databasePath);
    assert.equal(db.prepare('SELECT razao_social FROM CLIENTE WHERE CNPJ=?').get(demoCnpj(1)).razao_social, 'Garagem Horizonte (fictícia)');
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 5);
    db.close();
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('retenção de arquivos mantém apenas os backups mais recentes', () => {
  const directory = mkdtempSync(join(tmpdir(), 'rsouza-prune-'));
  try {
    const db = openDatabase(join(directory, 'app.sqlite'));
    seedDatabase(db);
    const first = backupDatabase(db, { directory: join(directory, 'backups'), keep: 2, now: new Date('2026-01-01T00:00:00.000Z') });
    backupDatabase(db, { directory: join(directory, 'backups'), keep: 2, now: new Date('2026-01-02T00:00:00.000Z') });
    const third = backupDatabase(db, { directory: join(directory, 'backups'), keep: 2, now: new Date('2026-01-03T00:00:00.000Z') });
    const backups = listBackups(join(directory, 'backups'));
    assert.equal(backups.length, 2);
    assert.equal(backups[0].arquivo, third.arquivo);
    assert.equal(existsSync(first.caminho), false);
    assert.equal(existsSync(`${first.caminho}.json`), false);
    db.close();
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('backup recusa banco em memória e validação rejeita arquivo inválido', () => {
  const directory = mkdtempSync(join(tmpdir(), 'rsouza-backup-invalid-'));
  try {
    const db = openDatabase(':memory:');
    assert.throws(() => backupDatabase(db, { directory }), /banco em arquivo/);
    db.close();
    const invalid = join(directory, 'invalid.sqlite');
    writeFileSync(invalid, 'não é um banco SQLite');
    assert.throws(() => validateBackup(invalid));
    assert.throws(() => validateBackup(join(directory, 'missing.sqlite')), /não encontrado/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('backup v6 registra e valida a versão real do banco', () => {
  const directory = mkdtempSync(join(tmpdir(), 'rsouza-backup-v6-'));
  let db;
  try {
    db = openDatabase(join(directory, 'app.sqlite'));
    db.exec(`
      CREATE TABLE WHATSAPP_TEMPLATE(id TEXT, tenantId TEXT, name TEXT, languageCode TEXT, category TEXT, status TEXT, components TEXT);
      CREATE TABLE DELIVERY(id TEXT, tenantId TEXT, contactId TEXT, contactPhone TEXT, metaStatus TEXT);
      CREATE TABLE INTERACTION(id TEXT, tenantId TEXT, contactPhone TEXT, direction TEXT, type TEXT);
      CREATE TABLE WEBHOOK_EVENT(id TEXT, tenantId TEXT, eventId TEXT, eventType TEXT, payload TEXT, processed INTEGER);
      CREATE TABLE BLOCKLIST(id TEXT, tenantId TEXT, phone TEXT, active INTEGER);
      CREATE TABLE TENANT_WHATSAPP_CONFIG(tenantId TEXT, instanceName TEXT);
      PRAGMA user_version=6;
    `);
    const backup = backupDatabase(db, { directory: join(directory, 'backups') });
    assert.equal(backup.esquema, 6);
    assert.equal(validateBackup(backup.caminho).esquema, 6);
  } finally {
    db?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
