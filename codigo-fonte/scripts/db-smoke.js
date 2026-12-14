/**
 * Teste completo de conexão MariaDB + Pool
 * Combina: test-staging-mariadb.js + test-mysql-connection.js + test-db-pool.js
 * Uso: npm run db:smoke
 */

import { existsSync } from 'node:fs';
import { randomInt, randomUUID } from 'node:crypto';
import { createPool, query, queryOne, transaction } from '../server/db-pool.js';

const STAGING_DATABASE = 'bd_rsouza_autopecas_staging_20261127_105518_974';
const MIGRATION_DATABASE = 'bd_rsouza_autopecas_migracao_20261128_094704';

async function loadEnv() {
  if (existsSync('.env') && process.loadEnvFile) {
    process.loadEnvFile('.env');
  }
}

async function testConnection(databaseName, label) {
  process.env.DB_NAME = databaseName;
  const pool = await createPool();

  try {
    const [server] = await pool.execute(
      'SELECT DATABASE() AS selected_database, VERSION() AS server_version'
    );

    if (server[0]?.selected_database !== databaseName) {
      throw new Error(`Banco selecionado inesperado; esperado ${databaseName}, got ${server[0]?.selected_database}`);
    }

    console.log(`✅ ${label}: ${server[0].server_version}`);
    console.log(`   Banco: ${server[0].selected_database}`);

    // Teste INSERT/SELECT
    const token = randomUUID();
    const cnpj = `9${String(randomInt(0, 10_000_000_000_000)).padStart(13, '0')}`;
    const email = `mariadb-test-${token}@example.invalid`;
    const companyName = `Teste ${label} ${token}`;

    await pool.execute(
      'INSERT INTO cliente (CNPJ, razao_social, email, total_gasto) VALUES (?, ?, ?, ?)',
      [cnpj, companyName, email, 0]
    );

    const [rows] = await pool.execute(
      'SELECT CNPJ, razao_social, email, total_gasto FROM cliente WHERE CNPJ = ?',
      [cnpj]
    );

    if (rows.length !== 1 || rows[0].razao_social !== companyName || rows[0].email !== email || Number(rows[0].total_gasto) !== 0) {
      throw new Error('SELECT não confirmou dados inseridos');
    }

    console.log(`   INSERT/SELECT OK: ${cnpj} / ${email}`);

    // Testes do pool (query, queryOne, transaction)
    const [version] = await pool.execute('SELECT VERSION() AS version');
    console.log(`   Query simples: ${version[0].version}`);

    const [paramRows] = await pool.execute('SELECT ? AS test, ? AS value', ['hello', 123]);
    console.log(`   Query com params:`, paramRows[0]);

    const row = await queryOne(pool, 'SELECT 1 AS test, ? AS msg', ['hello world']);
    console.log(`   queryOne:`, row);

    const txResult = await transaction(pool, async (conn) => {
      await conn.execute('SELECT 1 AS test');
      return { success: true };
    });
    console.log(`   Transação:`, txResult);

    return true;
  } finally {
    await pool.end();
  }
}

async function main() {
  console.log('🔌 Testando conexão MariaDB + Pool...\n');
  await loadEnv();

  const databases = [
    { name: MIGRATION_DATABASE, label: 'Migração (produção)' },
    { name: STAGING_DATABASE, label: 'Staging (testes)' },
  ];

  let allPassed = true;

  for (const db of databases) {
    try {
      console.log(`\n📋 Testando ${db.label}...`);
      await testConnection(db.name, db.label);
    } catch (error) {
      console.error(`❌ ${db.label} FALHOU:`, error.message);
      allPassed = false;
    }
  }

  console.log('\n' + '='.repeat(50));
  if (allPassed) {
    console.log('✅ TODOS OS TESTES PASSARAM!');
    process.exit(0);
  } else {
    console.log('❌ ALGUNS TESTES FALHARAM');
    process.exit(1);
  }
}

main().catch(error => {
  console.error('Erro fatal:', error);
  process.exit(1);
});