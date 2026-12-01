import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createMariaDbApp, runScheduledMariaDb } from './mariadb-app.js';
import { createPool, closePool } from './db-pool.js';
import { createMariaDbClientStore } from './client-store-mariadb.js';
import express from 'express';

if (existsSync('.env')) process.loadEnvFile('.env');
const production = process.env.NODE_ENV === 'production';
if (production && (!process.env.ADMIN_PASSWORD || !process.env.SESSION_SECRET)) {
  throw new Error('Configure ADMIN_PASSWORD e SESSION_SECRET no .env antes de iniciar em produção.');
}
const migrationDatabase = 'bd_rsouza_autopecas_migracao_20261128_094704';
if (process.env.DB_NAME?.trim() !== migrationDatabase) {
  throw new Error(`O backend exige DB_NAME=${migrationDatabase} nesta etapa; nenhuma conexão foi aberta.`);
}
const clientPool = await createPool();
try {
  const [databaseContext] = await clientPool.execute('SELECT DATABASE() AS selected_database');
  if (databaseContext[0]?.selected_database !== migrationDatabase) {
    throw new Error('O banco MariaDB selecionado não corresponde ao staging de migração; inicialização interrompida.');
  }
} catch (error) {
  await closePool(clientPool);
  throw error;
}
const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',').map(origin => origin.trim()).filter(Boolean);
const trustProxy = !process.env.TRUST_PROXY ? false
  : process.env.TRUST_PROXY === 'true' ? 1
    : Number.isFinite(Number(process.env.TRUST_PROXY)) ? Number(process.env.TRUST_PROXY) : process.env.TRUST_PROXY;
const app = createMariaDbApp(clientPool, {
  username: process.env.ADMIN_USER || 'admin',
  password: process.env.ADMIN_PASSWORD || 'Demo@2026!',
  secret: process.env.SESSION_SECRET || randomBytes(32).toString('hex'),
  company: process.env.COMPANY_NAME || 'A R Souza Auto Peças',
  secure: process.env.COOKIE_SECURE === 'true',
  jsonLimit: process.env.JSON_LIMIT || '2mb',
  rateLimitMax: Number(process.env.API_RATE_LIMIT || 240),
  trustProxy,
  allowedOrigins: allowedOrigins.length
    ? allowedOrigins
    : production ? [] : ['http://127.0.0.1:5173', 'http://localhost:5173'],
}, { clientStore: createMariaDbClientStore(clientPool) });
console.log(`[MySQL] Backend usando exclusivamente o banco ${migrationDatabase}.`);
if (production) {
  if (!existsSync('dist/index.html')) throw new Error('Execute npm run build antes de npm start.');
  app.use(express.static(resolve('dist')));
  app.get('/{*path}', (req, res) => res.sendFile(resolve('dist/index.html')));
}
const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 3001);
const server = app.listen(port, host, () => {
  const addr = server.address();
  if (addr) {
    console.log(`API disponível em http://${host}:${addr.port} — modo demonstrativo.`);
  } else {
    console.error('Erro: Não foi possível obter endereço do servidor');
  }
  if (!production && !process.env.ADMIN_PASSWORD) console.log('Login local demonstrativo: admin / Demo@2026!');
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Erro: Porta ${port} já está em uso. Execute 'taskkill /F /IM node.exe' para liberar.`);
  } else {
    console.error('Erro no servidor:', err);
  }
  process.exit(1);
});
let schedulerRunning = false;
const tick = async () => {
  if (schedulerRunning) return;
  schedulerRunning = true;
  try {
    await runScheduledMariaDb(clientPool);
  } catch (error) {
    console.error('Falha no agendador; será tentado novamente:', error);
  } finally {
    schedulerRunning = false;
  }
};
void tick();
const scheduler = setInterval(tick, 10_000);
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => {
  clearInterval(scheduler);
  server.close(async () => {
    try {
      await closePool(clientPool);
      process.exit(0);
    } catch (error) {
      console.error('Falha ao encerrar o pool MariaDB:', error);
      process.exit(1);
    }
  });
});
