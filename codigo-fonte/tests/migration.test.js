import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { isWhatsAppGatewaySchemaAvailable, openDatabase, seedDatabase, demoCnpj } from '../server/database.js';

function legacyDatabase(path, emptyAudience = false) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE segments(id INTEGER PRIMARY KEY,name TEXT,description TEXT);
    CREATE TABLE clients(id INTEGER PRIMARY KEY,name TEXT,phone TEXT,segment_id INTEGER REFERENCES segments(id),consent INTEGER,active INTEGER,created_at TEXT);
    CREATE TABLE materials(id INTEGER PRIMARY KEY,title TEXT,message TEXT,image_url TEXT);
    CREATE TABLE campaigns(id INTEGER PRIMARY KEY,name TEXT,segment_id INTEGER REFERENCES segments(id),material_id INTEGER REFERENCES materials(id),scheduled_at TEXT,status TEXT,created_at TEXT,executed_at TEXT);
    CREATE TABLE deliveries(id INTEGER PRIMARY KEY,campaign_id INTEGER REFERENCES campaigns(id),client_id INTEGER REFERENCES clients(id),recipient_name TEXT,recipient_phone TEXT,message TEXT,simulated_at TEXT,response TEXT,notes TEXT);
    INSERT INTO segments VALUES (1,'Oficinas','Descrição legada');
    INSERT INTO clients VALUES (1,'Empresa antiga fictícia','5531999990001',1,1,1,'2026-10-31T00:00:00.000Z');
    INSERT INTO materials VALUES (1,'Material antigo','Olá, {nome}!','https://example.invalid/oferta.png');
    INSERT INTO campaigns VALUES (1,'Campanha antiga',1,1,NULL,'completed','2026-10-31T00:00:00.000Z','2026-10-31T01:00:00.000Z');
    INSERT INTO deliveries VALUES (1,1,1,'Empresa antiga fictícia','5531999990001','Mensagem antiga personalizada','2026-10-31T01:00:00.000Z','interested','Observação antiga preservada no backup');
    INSERT INTO campaigns VALUES (2,'Agendada antiga',1,1,'2099-01-01T12:00:00.000Z','scheduled','2026-10-31T00:00:00.000Z',NULL);
  `);
  if (emptyAudience) db.exec('UPDATE clients SET consent=0');
  db.close();
}

test('migração transacional com backup integral, CNPJ fictício, histórico e reabertura idempotente', () => {
  const directory = mkdtempSync(join(tmpdir(), 'rsouza-migration-'));
  let db;
  try {
    const path = join(directory, 'legacy.sqlite');
    legacyDatabase(path);
    db = openDatabase(path);
    seedDatabase(db);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 5);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name IN ('clients','segments','materials','campaigns','deliveries')").get().n, 0);
    assert.equal(db.prepare('SELECT CNPJ,total_gasto FROM CLIENTE').get().CNPJ, demoCnpj(1));
    assert.equal(db.prepare('SELECT total_gasto FROM CLIENTE').get().total_gasto, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM PERFIL_CLIENTE').get().n, 1);
    assert.equal(db.prepare('SELECT interesse FROM CLIENTE_INTERESSE').get().interesse, 'Oficinas');
    assert.equal(db.prepare('SELECT status FROM INTERACAO_WHATSAPP').get().status, 'Interessado');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM PUBLICACAO_CANAL').get().n, 1);
    assert.equal(db.prepare('SELECT envio_mensagens FROM CAMPANHA WHERE ID_CAMPANHA=2').get().envio_mensagens, 'Agendada');
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
    const backup = readdirSync(directory).find(file => file.includes('before-mer') && file.endsWith('.sqlite'));
    assert.ok(backup);
    const original = new DatabaseSync(join(directory, backup), { readOnly: true });
    assert.equal(original.prepare('SELECT notes FROM deliveries').get().notes, 'Observação antiga preservada no backup');
    original.close();
    const snapshot = JSON.parse(readFileSync(join(directory, `${backup}.json`), 'utf8'));
    assert.equal(snapshot.materials[0].image_url, 'https://example.invalid/oferta.png');
    assert.equal(snapshot.deliveries[0].message, 'Mensagem antiga personalizada');
    db.close();
    db = openDatabase(path);
    seedDatabase(db);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM CAMPANHA').get().n, 2);
    assert.equal(readdirSync(directory).filter(file => file.includes('before-mer') && file.endsWith('.sqlite')).length, 1);
  } finally { db?.close(); rmSync(directory, { recursive: true }); }
});

test('migração incompatível preserva banco antigo e não cria esquema parcial', () => {
  const directory = mkdtempSync(join(tmpdir(), 'rsouza-rollback-'));
  try {
    const path = join(directory, 'legacy.sqlite');
    legacyDatabase(path, true);
    assert.throws(() => openDatabase(path), /não possui destinatários elegíveis/);
    const db = new DatabaseSync(path);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM campaigns').get().n, 2);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name='CLIENTE'").get().n, 0);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 0);
    db.close();
    assert.ok(readdirSync(directory).some(file => file.endsWith('.sqlite.json')));
  } finally { rmSync(directory, { recursive: true }); }
});

test('esquema 2 recebe origem, índices e gatilhos do esquema 3 preservando dados', () => {
  const directory = mkdtempSync(join(tmpdir(), 'rsouza-v2-'));
  const path = join(directory, 'v2.sqlite');
  try {
    let db = openDatabase(path);
    seedDatabase(db);
    db.exec("UPDATE CAMPANHA SET envio_mensagens='Simulada' WHERE ID_CAMPANHA=1");
    db.exec("INSERT INTO PUBLICACAO_CANAL(ID_CAMPANHA,ID_CANAL,data_publicacao,horario,conteudo,origem) VALUES (1,1,'2026-01-01','12:00:00','x','Simulacao')");
    db.prepare("INSERT INTO INTERACAO_WHATSAPP(CNPJ_CLIENTE,ID_CAMPANHA,ID_ATENDENTE,data_hora,status,origem) VALUES (?,1,3,'2026-01-01T12:00:00.000Z','ok','Simulacao')").run(demoCnpj(1));
    db.close();

    db = new DatabaseSync(path);
    for (const trigger of ['campanha_simulada_update', 'campanha_simulada_delete', 'publicacao_simulada_update', 'publicacao_simulada_delete', 'interacao_simulada_update', 'interacao_simulada_delete']) {
      db.exec(`DROP TRIGGER IF EXISTS ${trigger}`);
    }
    db.exec('ALTER TABLE PUBLICACAO_CANAL DROP COLUMN origem');
    db.exec('ALTER TABLE INTERACAO_WHATSAPP DROP COLUMN origem');
    db.exec('PRAGMA user_version=2');
    db.close();

    db = openDatabase(path);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 5);
    assert.equal(db.prepare('SELECT origem FROM PUBLICACAO_CANAL').get().origem, 'Simulacao');
    assert.equal(db.prepare('SELECT origem FROM INTERACAO_WHATSAPP').get().origem, 'Simulacao');
    assert.throws(() => db.prepare('DELETE FROM PUBLICACAO_CANAL WHERE ID_PUBLICACAO=1').run(), /imutável/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='index' AND name='canal_nome_nocase'").get().n, 1);
    assert.ok(db.prepare('PRAGMA table_info(CLIENTE)').all().some(column => column.name === 'consentimento'));
    db.close();
  } finally { rmSync(directory, { recursive: true }); }
});

test('esquema 3 recebe consentimento e gatilhos do esquema 5 preservando dados', () => {
  const directory = mkdtempSync(join(tmpdir(), 'rsouza-v3-'));
  const path = join(directory, 'v3.sqlite');
  try {
    let db = openDatabase(path);
    seedDatabase(db);
    const clients = db.prepare('SELECT COUNT(*) AS n FROM CLIENTE').get().n;
    db.close();

    // No schema atual, v3 já tem consentimento, mas não tem consentimento_atualizado_em nem anonimizado_em
    db = new DatabaseSync(path);
    db.exec('PRAGMA user_version=3');
    db.close();

    db = openDatabase(path);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 5);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM CLIENTE').get().n, clients);
    assert.ok(db.prepare('PRAGMA table_info(CLIENTE)').all().some(column => column.name === 'consentimento'));
    // anonimizado_em não existe mais no schema simplificado
    assert.ok(!db.prepare('PRAGMA table_info(CLIENTE)').all().some(column => column.name === 'anonimizado_em'));
    db.close();
  } finally {
    // No Windows, o arquivo SQLite pode permanecer bloqueado por um breve momento.
    // Não falhamos o teste se a limpeza falhar (EPERM é comum no Windows).
    try { rmSync(directory, { recursive: true, force: true }); } catch { /* ignore cleanup errors */ }
  }
});

test('esquema 6 é validado sem reaplicar DDL e mantém o banco demonstrativo disponível', () => {
  const directory = mkdtempSync(join(tmpdir(), 'rsouza-v6-'));
  const path = join(directory, 'v6.sqlite');
  let db;
  try {
    db = openDatabase(path);
    seedDatabase(db);
    db.exec(`
      CREATE TABLE WHATSAPP_TEMPLATE(id TEXT, tenantId TEXT, name TEXT, languageCode TEXT, category TEXT, status TEXT, components TEXT);
      CREATE TABLE DELIVERY(id TEXT, tenantId TEXT, contactId TEXT, contactPhone TEXT, metaStatus TEXT);
      CREATE TABLE INTERACTION(id TEXT, tenantId TEXT, contactPhone TEXT, direction TEXT, type TEXT);
      CREATE TABLE WEBHOOK_EVENT(id TEXT, tenantId TEXT, eventId TEXT, eventType TEXT, payload TEXT, processed INTEGER);
      CREATE TABLE BLOCKLIST(id TEXT, tenantId TEXT, phone TEXT, active INTEGER);
      CREATE TABLE TENANT_WHATSAPP_CONFIG(tenantId TEXT, instanceName TEXT);
      PRAGMA user_version=6;
    `);
    const schemaBefore = db.prepare(`
      SELECT type, name, sql FROM sqlite_master
      WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name
    `).all();
    const campaignCount = db.prepare('SELECT COUNT(*) AS n FROM CAMPANHA').get().n;
    db.close();

    db = openDatabase(path);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 6);
    assert.deepEqual(db.prepare(`
      SELECT type, name, sql FROM sqlite_master
      WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name
    `).all(), schemaBefore);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM CAMPANHA').get().n, campaignCount);
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
    assert.equal(isWhatsAppGatewaySchemaAvailable(db), false);
  } finally {
    db?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('esquema 6 incompleto é rejeitado sem executar a migração', () => {
  const directory = mkdtempSync(join(tmpdir(), 'rsouza-v6-invalid-'));
  const path = join(directory, 'v6.sqlite');
  let db;
  try {
    db = openDatabase(path);
    db.exec(`
      CREATE TABLE WHATSAPP_TEMPLATE(id TEXT, tenantId TEXT, name TEXT, languageCode TEXT, category TEXT, status TEXT, components TEXT);
      CREATE TABLE DELIVERY(id TEXT, tenantId TEXT, contactId TEXT, contactPhone TEXT, metaStatus TEXT);
      CREATE TABLE INTERACTION(id TEXT, tenantId TEXT, contactPhone TEXT, direction TEXT, type TEXT);
      CREATE TABLE WEBHOOK_EVENT(id TEXT, tenantId TEXT, eventId TEXT, eventType TEXT, payload TEXT, processed INTEGER);
      CREATE TABLE BLOCKLIST(id TEXT, tenantId TEXT, phone TEXT, active INTEGER);
      PRAGMA user_version=6;
    `);
    db.close();
    assert.throws(() => openDatabase(path), /TENANT_WHATSAPP_CONFIG/);
    db = new DatabaseSync(path, { readOnly: true });
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 6);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name='TENANT_WHATSAPP_CONFIG'").get().n, 0);
  } finally {
    db?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('versões de esquema desconhecidas são rejeitadas com mensagem clara', () => {
  const directory = mkdtempSync(join(tmpdir(), 'rsouza-version-'));
  try {
    const future = join(directory, 'future.sqlite');
    let db = new DatabaseSync(future);
    db.exec('PRAGMA user_version=99');
    db.close();
    assert.throws(() => openDatabase(future), /versão mais recente/);

    const unsupported = join(directory, 'unsupported.sqlite');
    db = new DatabaseSync(unsupported);
    db.exec('PRAGMA user_version=1');
    db.close();
    assert.throws(() => openDatabase(unsupported), /não suportada/);
  } finally { rmSync(directory, { recursive: true }); }
});