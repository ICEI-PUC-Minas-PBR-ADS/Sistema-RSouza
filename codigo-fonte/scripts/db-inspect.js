/**
 * Inspeção completa do banco de dados
 * Combina: inspect.js + check-sql-compat.cjs + analyze-db-usage.cjs
 * Uso: npm run db:inspect [--sqlite|--mariadb]
 */

import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createPool } from '../server/db-pool.js';
import { ALL_TABLES } from '../server/database.js';

async function loadEnv() {
  if (existsSync('.env') && process.loadEnvFile) {
    process.loadEnvFile('.env');
  }
}

async function inspectSQLite() {
  const path = process.env.DATABASE_PATH || './data/rsouza.sqlite';
  if (!existsSync(path)) throw new Error(`Banco SQLite não encontrado: ${path}. Inicie o servidor primeiro.`);

  const db = new DatabaseSync(path, { readOnly: true });
  const result = {};

  console.log('📊 Inspecionando SQLite...\n');

  for (const table of ALL_TABLES) {
    try {
      result[table] = db.prepare(`SELECT * FROM ${table}`).all();
      console.log(`  ${table}: ${result[table].length} registros`);
    } catch (e) {
      console.log(`  ${table}: ERRO - ${e.message}`);
    }
  }

  db.close();
  console.log('\n' + JSON.stringify(result, null, 2));
}

async function inspectMariaDB() {
  const pool = await createPool();

  console.log('📊 Inspecionando MariaDB...\n');

  try {
    const [tables] = await pool.execute(`
      SELECT TABLE_NAME, TABLE_ROWS
      FROM INFORMATION_SCHEMA.TABLES
      WHERE TABLE_SCHEMA = DATABASE()
      ORDER BY TABLE_NAME
    `);

    for (const table of tables) {
      const [columns] = await pool.execute(`
        SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, COLUMN_KEY
        FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?
        ORDER BY ORDINAL_POSITION
      `, [table.TABLE_NAME]);

      const [foreignKeys] = await pool.execute(`
        SELECT COLUMN_NAME AS \`from\`, REFERENCED_TABLE_NAME AS \`table\`, REFERENCED_COLUMN_NAME AS \`to\`
        FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND REFERENCED_TABLE_NAME IS NOT NULL
      `, [table.TABLE_NAME]);

      const [[count]] = await pool.execute(`SELECT COUNT(*) AS n FROM \`${table.TABLE_NAME}\``);

      console.log(`\n📋 ${table.TABLE_NAME} (${count.n} registros)`);
      console.log('   Colunas:');
      for (const col of columns) {
        const pk = col.COLUMN_KEY === 'PRI' ? ' 🔑' : '';
        console.log(`     ${col.COLUMN_NAME}: ${col.COLUMN_TYPE} ${col.IS_NULLABLE === 'NO' ? 'NOT NULL' : ''} ${col.COLUMN_DEFAULT ? `DEFAULT ${col.COLUMN_DEFAULT}` : ''}${pk}`);
      }
      if (foreignKeys.length) {
        console.log('   FKs:');
        for (const fk of foreignKeys) {
          console.log(`     ${fk.from} → ${fk.table}.${fk.to}`);
        }
      }
    }
  } finally {
    await pool.end();
  }
}

async function checkSQLCompat() {
  const fs = await import('node:fs');
  const files = [
    'server/database.js',
    'server/app.js',
    'server/routes/whatsapp-gateway.js',
    'server/routes/whatsapp-webhook.js',
    'server/services/campaign-executor-real.js',
  ];

  console.log('\n🔍 Verificando compatibilidade SQLite...\n');

  for (const f of files) {
    try {
      const content = fs.readFileSync(f, 'utf8');
      const globMatches = (content.match(/GLOB/gi) || []).length;
      const datetimeNow = (content.match(/datetime\(['"]now['"]\)/g) || []).length;
      const datetimeUnix = (content.match(/datetime\([^)]*unixepoch/gi) || []).length;
      const lastInsert = (content.match(/lastInsertRowid/gi) || []).length;
      const pragmaFK = (content.match(/foreign_keys/gi) || []).length;
      const journal = (content.match(/journal_mode/gi) || []).length;
      const busy = (content.match(/busy_timeout/gi) || []).length;
      const userVer = (content.match(/user_version/gi) || []).length;
      const autoInc = (content.match(/AUTOINCREMENT/gi) || []).length;
      const collateNoCase = (content.match(/COLLATE NOCASE/gi) || []).length;
      const checkGlob = (content.match(/CHECK.*GLOB/gi) || []).length;
      const nowCalls = (content.match(/new Date\(\)/g) || []).length;
      const nowISO = (content.match(/\.toISOString\(\)/g) || []).length;

      console.log(`${f}:`);
      console.log(`  GLOB=${globMatches}, datetime(now)=${datetimeNow}, datetime(unixepoch)=${datetimeUnix}`);
      console.log(`  lastInsertRowid=${lastInsert}, foreign_keys=${pragmaFK}, journal_mode=${journal}`);
      console.log(`  busy_timeout=${busy}, user_version=${userVer}, AUTOINCREMENT=${autoInc}`);
      console.log(`  COLLATE_NOCASE=${collateNoCase}, CHECK_GLOB=${checkGlob}`);
      console.log(`  new Date()=${nowCalls}, toISOString=${nowISO}`);
    } catch (e) {
      console.log(`${f}: ERRO - ${e.message}`);
    }
  }
}

async function analyzeDBUsage() {
  const fs = await import('node:fs');
  const files = [
    'server/database.js',
    'server/app.js',
    'server/routes/whatsapp-gateway.js',
    'server/routes/whatsapp-webhook.js',
    'server/services/campaign-executor-real.js',
    'server/evolution-gateway.js',
    'server/backup.js',
    'server/restore.js',
    'server/validate-backup.js',
    'server/inspect.js'
  ];

  console.log('\n📈 Análise de uso do banco...\n');

  for (const f of files) {
    try {
      const content = fs.readFileSync(f, 'utf8');
      const dbMatches = (content.match(/db\./g) || []).length;
      const sqliteMatches = (content.match(/sqlite/gi) || []).length;
      const dbSyncMatches = (content.match(/DatabaseSync/g) || []).length;
      const pragmaMatches = (content.match(/PRAGMA/gi) || []).length;
      const prepareMatches = (content.match(/\.prepare\(/g) || []).length;
      const execMatches = (content.match(/\.exec\(/g) || []).length;
      const allMatches = (content.match(/\.all\(/g) || []).length;
      const getMatches = (content.match(/\.get\(/g) || []).length;
      const runMatches = (content.match(/\.run\(/g) || []).length;

      console.log(`${f}: db.=${dbMatches}, sqlite=${sqliteMatches}, DatabaseSync=${dbSyncMatches}, PRAGMA=${pragmaMatches}, prepare=${prepareMatches}, exec=${execMatches}, all=${allMatches}, get=${getMatches}, run=${runMatches}`);
    } catch (e) {
      console.log(`${f}: ERRO - ${e.message}`);
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  const mode = args[0] || 'all';

  await loadEnv();

  console.log('='.repeat(60));
  console.log('INSPEÇÃO DE BANCO DE DADOS');
  console.log('='.repeat(60));

  switch (mode) {
    case '--sqlite':
      await inspectSQLite();
      break;
    case '--mariadb':
      await inspectMariaDB();
      break;
    case '--compat':
      await checkSQLCompat();
      break;
    case '--usage':
      await analyzeDBUsage();
      break;
    case 'all':
    default:
      await inspectSQLite();
      console.log('\n' + '-'.repeat(60));
      await inspectMariaDB();
      console.log('\n' + '-'.repeat(60));
      await checkSQLCompat();
      console.log('\n' + '-'.repeat(60));
      await analyzeDBUsage();
      break;
  }

  console.log('\n' + '='.repeat(60));
  console.log('Inspeção concluída');
}

main().catch(error => {
  console.error('Erro:', error);
  process.exit(1);
});