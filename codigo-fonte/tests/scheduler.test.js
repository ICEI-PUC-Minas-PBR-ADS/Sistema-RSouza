import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { createPool, closePool, transaction } from '../server/db-pool.js';

const migrationDatabase = 'bd_rsouza_autopecas_migracao_20261128_094704';

test('servidor executa uma campanha MariaDB automaticamente no intervalo do agendador', { timeout: 35_000 }, async t => {
  const title = `Teste scheduler ${process.pid} ${Date.now()}`;
  const child = spawn(process.execPath, ['codigo-fonte/server/index.js'], {
    env: {
      ...process.env,
      DB_NAME: migrationDatabase,
      NODE_ENV: 'test',
      PORT: '0',
      HOST: '127.0.0.1',
      ADMIN_USER: 'admin',
      ADMIN_PASSWORD: 'scheduler-test',
      SESSION_SECRET: 'scheduler-test-only',
      COOKIE_SECURE: 'false',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stderr.on('data', chunk => { output += chunk.toString(); });
  child.stdout.on('data', chunk => { output += chunk.toString(); });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill('SIGTERM');
      await exited;
    }
    if (!existsSync('.env')) throw new Error('MariaDB configuration is unavailable for scheduler test cleanup.');
    process.loadEnvFile('.env');
    process.env.DB_NAME = migrationDatabase;
    const pool = await createPool();
    try {
      const [context] = await pool.execute('SELECT DATABASE() AS selected_database');
      if (context[0]?.selected_database !== migrationDatabase) throw new Error('Scheduler cleanup target mismatch.');
      const [rows] = await pool.execute('SELECT ID_CAMPANHA FROM campanha WHERE titulo_oferta=?', [title]);
      for (const row of rows) {
        const id = Number(row.ID_CAMPANHA);
        await transaction(pool, async connection => {
          await connection.execute('DELETE FROM interacao_whatsapp WHERE ID_CAMPANHA=?', [id]);
          await connection.execute('DELETE FROM publicacao_canal WHERE ID_CAMPANHA=?', [id]);
          await connection.execute('DELETE FROM peca_divulgacao WHERE ID_CAMPANHA=?', [id]);
          await connection.execute('DELETE FROM recebe WHERE ID_CAMPANHA=?', [id]);
          await connection.execute('DELETE FROM utiliza WHERE ID_CAMPANHA=?', [id]);
          await connection.execute('DELETE FROM campanha WHERE ID_CAMPANHA=?', [id]);
        });
      }
    } finally {
      await closePool(pool);
    }
  });

  const base = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Servidor não iniciou: ${output}`)), 10_000);
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('exit', code => { clearTimeout(timer); reject(new Error(`Servidor encerrou (${code}): ${output}`)); });
    child.stdout.on('data', chunk => {
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) { clearTimeout(timer); resolve(`${match[0]}/api/`); }
    });
  });
  const login = await fetch(base + 'login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'scheduler-test' }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const response = await fetch(base + 'campaigns', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      ID_RESPONSAVEL: 2,
      titulo_oferta: title,
      texto_mensagem: 'Mensagem demonstrativa',
      status: 'Ativo',
      envio_mensagens: 'Agendada',
      canais: [1],
      filtros: { interesse: 'Filtros' },
      data_agendamento: new Date(Date.now() + 1000).toISOString(),
    }),
  });
  const responseBody = await response.text();
  assert.equal(response.status, 201, responseBody);
  const campaignId = JSON.parse(responseBody).ID_CAMPANHA;
  assert.ok(campaignId);
  const deadline = Date.now() + 20_000;
  let campaign;
  do {
    await delay(500);
    const result = await fetch(base + 'campaigns', { headers: { Cookie: cookie } });
    assert.equal(result.status, 200);
    campaign = (await result.json()).find(item => item.ID_CAMPANHA === campaignId);
  } while (campaign?.envio_mensagens !== 'Simulada' && Date.now() < deadline);
  assert.equal(campaign.status, 'Ativo');
  assert.equal(campaign.envio_mensagens, 'Simulada');
  assert.equal(campaign.simulados, 2);
  const receives = await fetch(base + 'receives', { headers: { Cookie: cookie } });
  assert.equal((await receives.json()).filter(row => row.ID_CAMPANHA === campaignId && row.status_envio === 'Enviado').length, 2);
});
