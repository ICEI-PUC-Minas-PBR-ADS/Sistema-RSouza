/**
 * Executor de migrações MariaDB
 * Executa migrações em ordem (000 a 008 + fixes)
 * Uso: npm run db:migrate [--dry-run]
 */

import { existsSync } from 'node:fs';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createPool } from '../server/db-pool.js';

const MIGRATIONS_DIR = resolve('database/migrations');

const MIGRATION_ORDER = [
  '000_create_perfil_cliente.sql',
  '001_add_lgpd_columns.sql',
  '002_add_campanha_fields.sql',
  '003_add_origem_columns.sql',
  '004_create_funcionario.sql',
  '005_create_whatsapp_tables.sql',
  '006_create_utiliza.sql',
  '007_create_campaign_contact.sql',
  '008_add_total_gasto.sql',
  'fix_01_total_gasto_check.sql',
  'fix_02_funcionario_triggers.sql',
  'fix_03_cleanup_check_constraints.sql',
];

async function loadEnv() {
  if (existsSync('.env') && process.loadEnvFile) {
    process.loadEnvFile('.env');
  }
}

async function runMigration(pool, filename, dryRun = false) {
  const filepath = join(MIGRATIONS_DIR, filename);
  if (!existsSync(filepath)) {
    throw new Error(`Migração não encontrada: ${filepath}`);
  }

  const sql = readFileSync(filepath, 'utf8');

  console.log(`\n📄 ${filename}`);
  if (dryRun) {
    console.log('   [DRY-RUN] SQL seria executado:');
    console.log(sql.split('\n').slice(0, 5).join('\n') + '\n   ...');
    return;
  }

  try {
    // Executa o SQL completo (pode ter múltiplos statements)
    await pool.query(sql);
    console.log('   ✅ Executado com sucesso');
  } catch (error) {
    // Alguns erros são esperados (ex: tabela já existe)
    if (error.code === 'ER_TABLE_EXISTS_ERROR' || error.code === 'ER_DUP_FIELDNAME' || error.code === 'ER_CANNOT_ADD_FOREIGN') {
      console.log(`   ⚠️  Pulado (já existe): ${error.message.split('\n')[0]}`);
    } else {
      throw error;
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');

  await loadEnv();

  console.log('='.repeat(60));
  console.log('EXECUTOR DE MIGRAÇÕES MARIADB');
  console.log('='.repeat(60));

  if (dryRun) console.log('⚠️  MODO DRY-RUN - Nenhuma alteração será feita\n');

  const pool = await createPool();

  try {
    const [dbInfo] = await pool.execute('SELECT DATABASE() AS db, VERSION() AS ver');
    console.log(`\nConectado: ${dbInfo[0].db} (${dbInfo[0].ver})`);

    console.log(`\nMigrações a executar: ${MIGRATION_ORDER.length}`);
    for (const m of MIGRATION_ORDER) {
      console.log(`  ${m}`);
    }

    if (!dryRun) {
      console.log('\n⚠️  ATENÇÃO: DDL no MariaDB faz COMMIT implícito.');
      console.log('   Faça backup antes de continuar!');
      console.log('   Pressione Ctrl+C para cancelar, ou Enter para prosseguir...');
      await new Promise(resolve => process.stdin.once('data', resolve));
    }

    let success = 0, skipped = 0, failed = 0;

    for (const filename of MIGRATION_ORDER) {
      try {
        await runMigration(pool, filename, dryRun);
        success++;
      } catch (error) {
        console.error(`   ❌ FALHOU: ${error.message}`);
        failed++;
        if (!dryRun) {
          console.error('\n❌ Migração falhou. Pare e investigue antes de continuar.');
          process.exit(1);
        }
      }
    }

    console.log('\n' + '='.repeat(60));
    console.log(`Resultado: ${success} OK, ${skipped} pulados, ${failed} falhas`);
    if (failed === 0) {
      console.log('✅ Todas as migrações processadas');
      process.exit(0);
    } else {
      process.exit(1);
    }
  } finally {
    await pool.end();
  }
}

main().catch(error => {
  console.error('Erro fatal:', error);
  process.exit(1);
});