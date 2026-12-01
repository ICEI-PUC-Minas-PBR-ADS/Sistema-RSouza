/**
 * Setup inicial do banco de dados
 * Cria banco de migração, executa migrações, roda seed
 * Uso: npm run db:setup
 */

import { existsSync } from 'node:fs';
import { createPool } from '../server/db-pool.js';

const MIGRATION_DATABASE = 'bd_rsouza_autopecas_migracao_20261128_094704';
const STAGING_DATABASE = 'bd_rsouza_autopecas_staging_20261127_105518_974';

async function loadEnv() {
  if (existsSync('.env') && process.loadEnvFile) {
    process.loadEnvFile('.env');
  }
}

async function createDatabase(pool, dbName) {
  console.log(`\n📦 Criando banco: ${dbName}`);
  await pool.execute(`CREATE DATABASE IF NOT EXISTS \`${dbName}\` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`);
  await pool.execute(`USE \`${dbName}\``);
  console.log('   ✅ Banco criado/selecionado');
}

async function runBaseDDL(pool) {
  console.log('\n📄 Executando DDL base (bd_rsouza_autopecas.sql)...');
  // O DDL base já cria as tabelas principais
  // As migrações vão adicionar as colunas/tabelas extras
}

async function main() {
  await loadEnv();

  console.log('='.repeat(60));
  console.log('SETUP INICIAL DO BANCO DE DADOS');
  console.log('='.repeat(60));

  const pool = await createPool();

  try {
    // 1. Criar banco de migração
    await createDatabase(pool, MIGRATION_DATABASE);

    // 2. Criar banco de staging (opcional, para testes)
    console.log('\n📦 Criando banco de staging (opcional)...');
    await createDatabase(pool, STAGING_DATABASE);

    // 3. Voltar para migração
    await pool.execute(`USE \`${MIGRATION_DATABASE}\``);

    // 4. Verificar se DDL base já foi executado
    const [tables] = await pool.execute('SHOW TABLES');
    if (tables.length === 0) {
      console.log('\n⚠️  Banco vazio. Execute as migrações:');
      console.log('   npm run db:migrate');
      console.log('\nOu execute o DDL base manualmente no Workbench:');
      console.log('   SOURCE bd_rsouza_autopecas.sql;');
    } else {
      console.log(`\n✅ Banco já possui ${tables.length} tabela(s)`);
    }

    // 5. Testar conexão
    const [test] = await pool.execute('SELECT 1 AS ok');
    console.log('\n✅ Conexão testada com sucesso');

    console.log('\n' + '='.repeat(60));
    console.log('SETUP CONCLUÍDO');
    console.log('='.repeat(60));
    console.log('\nPróximos passos:');
    console.log('  1. Execute o DDL base no Workbench (se banco vazio):');
    console.log('     SOURCE bd_rsouza_autopecas.sql;');
    console.log('  2. Rode as migrações:');
    console.log('     npm run db:migrate');
    console.log('  3. Teste a conexão:');
    console.log('     npm run db:smoke');
    console.log('  4. Inicie o servidor:');
    console.log('     npm run server');

  } finally {
    await pool.end();
  }
}

main().catch(error => {
  console.error('Erro fatal:', error);
  process.exit(1);
});