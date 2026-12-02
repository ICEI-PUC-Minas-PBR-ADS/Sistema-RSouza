import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConnection } from 'mysql2/promise';
import { extractCoreDdlStatements, splitMysqlStatements } from './mariadb-bootstrap.js';

const expectedTables = [
  'cliente', 'perfil_cliente', 'cliente_interesse', 'cliente_preferencia', 'cliente_telefone',
  'funcionario', 'responsavel_divulgacao', 'atendente_whatsapp', 'campanha', 'recebe',
  'canal_divulgacao', 'utiliza', 'publicacao_canal', 'peca_divulgacao', 'interacao_whatsapp',
  'tenant', 'contact', 'campaign', 'whatsapp_template', 'delivery', 'interaction',
  'webhook_event', 'blocklist', 'tenant_whatsapp_config', 'campaign_contact',
];
const expectedTriggers = [
  'trg_funcionario_bi_especializacao',
  'trg_funcionario_bu_especializacao',
  'trg_responsavel_bi_especializacao',
  'trg_atendente_bi_especializacao',
  'trg_responsavel_bu_sem_ciclo',
];
const schemaPath = fileURLToPath(new URL('../../database/migrations/database/schema_completo_mariadb.sql', import.meta.url));

function databaseConfig(database) {
  const user = process.env.DB_USER?.trim();
  const port = Number(process.env.DB_PORT || 3306);
  const name = database ?? process.env.DB_NAME?.trim();
  if (!user) throw new Error('Configure DB_USER no arquivo .env.');
  if (!name || !/^[A-Za-z0-9_$]+$/.test(name)) throw new Error('Configure um DB_NAME válido no arquivo .env.');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('DB_PORT deve ser uma porta válida.');

  return {
    host: process.env.DB_HOST || '127.0.0.1',
    port,
    user,
    password: process.env.DB_PASSWORD ?? '',
    database: name,
    connectTimeout: 10000,
    charset: 'utf8mb4',
  };
}

async function ensureDatabase(config) {
  const { database, ...serverConfig } = config;
  const connection = await createConnection(serverConfig);
  try {
    await connection.query(`CREATE DATABASE IF NOT EXISTS \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`);
  } finally {
    await connection.end();
  }
}

async function inspectSchema(connection) {
  const [tables] = await connection.execute(
    "SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'",
  );
  const actualTables = new Set(tables.map(row => row.TABLE_NAME.toLowerCase()));
  const [triggers] = await connection.execute(
    'SELECT TRIGGER_NAME FROM INFORMATION_SCHEMA.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE()',
  );
  const actualTriggers = new Set(triggers.map(row => row.TRIGGER_NAME.toLowerCase()));

  return {
    tableCount: actualTables.size,
    missingTables: expectedTables.filter(table => !actualTables.has(table)),
    missingTriggers: expectedTriggers.filter(trigger => !actualTriggers.has(trigger)),
  };
}

async function loadEnv() {
  try {
    process.loadEnvFile('.env');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

async function main() {
  await loadEnv();
  const config = databaseConfig();
  await ensureDatabase(config);
  const connection = await createConnection(config);

  try {
    const current = await inspectSchema(connection);
    if (current.tableCount) {
      if (current.missingTables.length || current.missingTriggers.length) {
        const missing = current.missingTables.concat(current.missingTriggers);
        throw new Error(`O banco ${config.database} já contém objetos, mas está incompleto. Nenhuma alteração foi feita. Ausentes: ${missing.join(', ')}.`);
      }
      console.log(`Banco ${config.database} já está pronto: ${current.tableCount} tabelas verificadas; nenhuma alteração feita.`);
      return;
    }

    const schema = readFileSync(schemaPath, 'utf8');
    for (const statement of extractCoreDdlStatements(schema)) await connection.query(statement);
    for (const statement of splitMysqlStatements(schema)) await connection.query(statement);

    const result = await inspectSchema(connection);
    if (result.missingTables.length || result.missingTriggers.length) {
      const missing = result.missingTables.concat(result.missingTriggers);
      throw new Error(`A inicialização terminou com schema incompleto. Ausentes: ${missing.join(', ')}.`);
    }
    console.log(`Banco ${config.database} inicializado: ${result.tableCount} tabelas e ${expectedTriggers.length} triggers.`);
  } finally {
    await connection.end();
  }
}

main().catch(error => {
  console.error('Falha ao preparar o banco do sistema:', error.message);
  process.exitCode = 1;
});
