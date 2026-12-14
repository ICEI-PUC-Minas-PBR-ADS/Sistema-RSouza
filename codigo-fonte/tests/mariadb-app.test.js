import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { createPool, closePool, transaction } from '../server/db-pool.js';
import { demoCnpj } from '../server/database.js';
import { mariaDbDateTime } from '../server/mariadb-app.js';

const migrationDatabase = 'bd_rsouza_autopecas_migracao_20261128_094704';

test('MariaDB DATETIME values use UTC SQL format without ISO timezone suffix', () => {
  assert.equal(mariaDbDateTime('2026-11-28T16:19:45.287Z'), '2026-11-28 16:19:45');
});

test('MariaDB backend persists client, campaign and communication CRUD in isolated staging', { timeout: 40_000 }, async t => {
  const suffix = `${process.pid}-${Date.now()}`;
  const title = `MariaDB integration ${suffix}`;
  const email = `mariadb-${suffix}@example.invalid`;
  const responsibleName = `Responsavel teste ${suffix}`;
  const attendantName = `Atendente teste ${suffix}`;
  const channelName = `Canal teste ${suffix}`;
  const cnpj = demoCnpj(Date.now() % 100_000_000);
  const child = spawn(process.execPath, ['codigo-fonte/server/index.js'], {
    env: {
      ...process.env,
      DB_NAME: migrationDatabase,
      NODE_ENV: 'test',
      PORT: '0',
      HOST: '127.0.0.1',
      ADMIN_USER: 'admin',
      ADMIN_PASSWORD: 'mariadb-integration-test',
      SESSION_SECRET: 'mariadb-integration-test-only',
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
    if (!existsSync('.env')) throw new Error('MariaDB configuration is unavailable for integration-test cleanup.');
    process.loadEnvFile('.env');
    process.env.DB_NAME = migrationDatabase;
    const pool = await createPool();
    try {
      const [context] = await pool.execute('SELECT DATABASE() AS selected_database');
      if (context[0]?.selected_database !== migrationDatabase) throw new Error('Integration-test cleanup target mismatch.');
      const [campaigns] = await pool.execute('SELECT ID_CAMPANHA FROM campanha WHERE titulo_oferta=?', [title]);
      for (const { ID_CAMPANHA } of campaigns) {
        await transaction(pool, async connection => {
          await connection.execute('DELETE FROM interacao_whatsapp WHERE ID_CAMPANHA=?', [ID_CAMPANHA]);
          await connection.execute('DELETE FROM publicacao_canal WHERE ID_CAMPANHA=?', [ID_CAMPANHA]);
          await connection.execute('DELETE FROM peca_divulgacao WHERE ID_CAMPANHA=?', [ID_CAMPANHA]);
          await connection.execute('DELETE FROM recebe WHERE ID_CAMPANHA=?', [ID_CAMPANHA]);
          await connection.execute('DELETE FROM utiliza WHERE ID_CAMPANHA=?', [ID_CAMPANHA]);
          await connection.execute('DELETE FROM campanha WHERE ID_CAMPANHA=?', [ID_CAMPANHA]);
        });
      }
      await transaction(pool, async connection => {
        await connection.execute('DELETE FROM funcionario WHERE nome IN (?,?)', [responsibleName, attendantName]);
        await connection.execute('DELETE FROM canal_divulgacao WHERE nome=?', [channelName]);
        await connection.execute('DELETE FROM cliente WHERE CNPJ=? AND email=?', [cnpj, email]);
      });
    } finally {
      await closePool(pool);
    }
  });

  const base = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Servidor não iniciou: ${output}`)), 10_000);
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('exit', code => { clearTimeout(timer); reject(new Error(`Servidor encerrou (${code}): ${output}`)); });
    child.stdout.on('data', () => {
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) { clearTimeout(timer); resolve(`${match[0]}/api/`); }
    });
  });
  const login = await fetch(base + 'login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'mariadb-integration-test' }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const request = async (path, method = 'GET', body) => {
    const response = await fetch(base + path, {
      method,
      headers: { Cookie: cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const payload = await response.text();
    assert.ok(response.ok, `${method} ${path} failed (${response.status}): ${payload}`);
    return payload ? JSON.parse(payload) : null;
  };

  const me = await request('me');
  assert.equal(me.mode, 'demonstration');
  const createdClient = await request('clients', 'POST', {
    CNPJ: cnpj,
    razao_social: `Empresa MariaDB ${suffix}`,
    nome_fantasia: `Empresa ${suffix}`,
    email,
    cidade: 'Belo Horizonte',
    cep: '30123456',
    total_gasto: 123.45,
    telefones: [{ numero: '5531999991234', tipo: 'Móvel' }],
    interesses: ['Freios'],
    preferencias: ['WhatsApp'],
  });
  assert.equal(createdClient.CNPJ, cnpj);
  assert.equal((await request(`clients/${cnpj}`)).telefones.length, 1);
  assert.equal((await request(`campaign-clients?interesse=Freios`)).some(client => client.CNPJ === cnpj), true);

  const responsible = await request('employees', 'POST', {
    nome: responsibleName,
    especializacao: 'RESPONSAVEL_DIVULGACAO',
    ID_SUPERVISOR: 1,
  });
  const attendant = await request('employees', 'POST', {
    nome: attendantName,
    especializacao: 'ATENDENTE_WHATSAPP',
  });
  const channel = await request('channels', 'POST', { nome: channelName, tipo: 'Teste' });
  const campaign = await request('campaigns', 'POST', {
    ID_RESPONSAVEL: responsible.ID_FUNCIONARIO,
    titulo_oferta: title,
    texto_mensagem: 'Oferta de teste para {nome}',
    envio_mensagens: 'Rascunho',
    status: 'Ativo',
    clientes: [cnpj],
    canais: [channel.ID_CANAL],
  });
  const piece = await request('pieces', 'POST', {
    ID_CAMPANHA: campaign.ID_CAMPANHA,
    numero_peca: 1,
    tipo: 'Imagem',
    nome_arquivo: 'teste.png',
    formato: 'PNG',
  });
  await request(`pieces/${campaign.ID_CAMPANHA}/1`, 'PUT', {
    ID_CAMPANHA: campaign.ID_CAMPANHA,
    numero_peca: 1,
    tipo: 'Banner',
    nome_arquivo: 'teste-atualizado.png',
    formato: 'PNG',
  });
  assert.equal((await request('pieces')).some(row => row.ID_CAMPANHA === campaign.ID_CAMPANHA && row.numero_peca === 1), true);
  await request(`pieces/${campaign.ID_CAMPANHA}/1`, 'DELETE');

  const now = new Date();
  const publication = await request('publications', 'POST', {
    ID_CAMPANHA: campaign.ID_CAMPANHA,
    ID_CANAL: channel.ID_CANAL,
    data_publicacao: now.toISOString().slice(0, 10),
    horario: new Date(now.getTime() - 60_000).toISOString().slice(11, 19),
    conteudo: 'Publicação de teste',
  });
  await request(`publications/${publication.ID_PUBLICACAO}`, 'PUT', {
    ID_CAMPANHA: campaign.ID_CAMPANHA,
    ID_CANAL: channel.ID_CANAL,
    data_publicacao: now.toISOString().slice(0, 10),
    horario: new Date(now.getTime() - 60_000).toISOString().slice(11, 19),
    conteudo: 'Publicação atualizada',
  });
  await request(`publications/${publication.ID_PUBLICACAO}`, 'DELETE');

  const simulation = await request(`campaigns/${campaign.ID_CAMPANHA}/simulate`, 'POST', {});
  assert.equal(simulation.destinatarios, 1);
  const receives = await request('receives');
  const receive = receives.find(row => row.ID_CAMPANHA === campaign.ID_CAMPANHA && row.CNPJ_CLIENTE === cnpj);
  assert.equal(receive.status_envio, 'Enviado');
  await request(`receives/${campaign.ID_CAMPANHA}/${cnpj}`, 'PUT', { data_visualizacao: new Date().toISOString() });
  const interaction = await request('interactions', 'POST', {
    CNPJ_CLIENTE: cnpj,
    ID_CAMPANHA: campaign.ID_CAMPANHA,
    ID_ATENDENTE: attendant.ID_FUNCIONARIO,
    data_hora: new Date().toISOString(),
    tipo_interacao: 'Contato de teste',
    status: 'Aberto',
  });
  assert.equal((await request('interactions')).some(row => row.ID_INTERACAO === interaction.ID_INTERACAO), true);
  await request(`interactions/${interaction.ID_INTERACAO}`, 'DELETE');
  assert.equal((await request('dashboard')).clientes >= 4, true);
});
