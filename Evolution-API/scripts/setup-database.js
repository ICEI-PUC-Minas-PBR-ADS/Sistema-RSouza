const { execSync } = require('node:child_process');
const { existsSync, readdirSync, mkdirSync, cpSync, readFileSync } = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');
const mysql = require('mysql2/promise');

const root = path.resolve(__dirname, '..');
dotenv.config({ path: path.join(root, '.env') });

function databaseSettings() {
  const provider = process.env.DATABASE_PROVIDER || 'mysql';
  if (provider !== 'mysql') {
    throw new Error('Este setup local foi preparado para MySQL. Configure DATABASE_PROVIDER=mysql.');
  }
  if (!process.env.DATABASE_CONNECTION_URI) {
    throw new Error('Configure DATABASE_CONNECTION_URI no Evolution-API/.env.');
  }

  const url = new URL(process.env.DATABASE_CONNECTION_URI);
  const database = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
  if (!database || !/^[A-Za-z0-9_$]+$/.test(database)) {
    throw new Error('DATABASE_CONNECTION_URI deve conter um nome de banco MySQL válido.');
  }
  return {
    database,
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
  };
}

async function ensureDatabase(settings) {
  const { database, ...server } = settings;
  const connection = await mysql.createConnection({ ...server, connectTimeout: 10000 });
  try {
    await connection.query(`CREATE DATABASE IF NOT EXISTS \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    const [tables] = await connection.execute(
      'SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = ?',
      [database, 'BASE TABLE'],
    );
    if (tables.length && !tables.some(table => table.TABLE_NAME.toLowerCase() === '_prisma_migrations')) {
      throw new Error(`O banco ${database} já contém tabelas sem histórico Prisma. Nenhuma tabela foi alterada.`);
    }
  } finally {
    await connection.end();
  }
}

function syncProviderMigrations() {
  const source = path.join(root, 'prisma', 'mysql-migrations');
  const target = path.join(root, 'prisma', 'migrations');
  if (!existsSync(source)) throw new Error('Pasta prisma/mysql-migrations não encontrada.');

  if (!existsSync(target)) {
    cpSync(source, target, { recursive: true });
    return;
  }

  const sourceNames = new Set(readdirSync(source, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name));
  const targetDirs = readdirSync(target, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name);
  const extraDirs = targetDirs.filter(name => !sourceNames.has(name));
  if (extraDirs.length) throw new Error(`A pasta prisma/migrations contém pastas de outra origem: ${extraDirs.join(', ')}. Preserve-as e selecione o provider correto antes de continuar.`);

  for (const name of sourceNames) {
    const sourceFile = path.join(source, name, 'migration.sql');
    const targetDir = path.join(target, name);
    const targetFile = path.join(targetDir, 'migration.sql');
    if (!existsSync(targetDir)) mkdirSync(targetDir);
    if (existsSync(targetFile)) {
      if (readFileSync(sourceFile, 'utf8') !== readFileSync(targetFile, 'utf8')) {
        throw new Error(`Migração local diverge da versão do repositório: ${path.relative(root, targetFile)}. Nenhum arquivo foi sobrescrito.`);
      }
    } else {
      cpSync(sourceFile, targetFile);
    }
  }

  const sourceLock = path.join(source, 'migration_lock.toml');
  const targetLock = path.join(target, 'migration_lock.toml');
  if (existsSync(targetLock) && readFileSync(sourceLock, 'utf8') !== readFileSync(targetLock, 'utf8')) {
    throw new Error('prisma/migrations/migration_lock.toml diverge do provider MySQL; nenhum arquivo foi sobrescrito.');
  }
  if (!existsSync(targetLock)) cpSync(sourceLock, targetLock);
}

function needsPrismaClientGeneration() {
  const generatedSchema = path.join(root, 'node_modules', '.prisma', 'client', 'schema.prisma');
  if (!existsSync(generatedSchema)) return true;
  const desired = readFileSync(path.join(root, 'prisma', 'mysql-schema.prisma'), 'utf8').replace(/\r\n/g, '\n').trimEnd();
  const current = readFileSync(generatedSchema, 'utf8').replace(/\r\n/g, '\n').trimEnd();
  return desired !== current;
}

async function main() {
  const settings = databaseSettings();
  await ensureDatabase(settings);
  syncProviderMigrations();
  execSync('npx prisma migrate deploy --schema prisma/mysql-schema.prisma', { cwd: root, stdio: 'inherit' });
  if (needsPrismaClientGeneration()) {
    execSync('npx prisma generate --schema prisma/mysql-schema.prisma', { cwd: root, stdio: 'inherit' });
  } else {
    console.log('Cliente Prisma MySQL já está gerado para o schema atual.');
  }
  console.log(`Evolution API pronta para usar o banco ${settings.database}.`);
}

main().catch(error => {
  console.error('Falha ao preparar o banco da Evolution API:', error.message);
  process.exitCode = 1;
});
