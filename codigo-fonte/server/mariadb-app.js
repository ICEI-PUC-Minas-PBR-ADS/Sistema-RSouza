import express from 'express';
import { randomBytes, scryptSync, timingSafeEqual, createHmac, createHash } from 'node:crypto';
import { transaction } from './db-pool.js';
import { fail } from './errors.js';
import { text, idOf, cnpjOf, money, filtersOf, arrayOf, enumOf, timestamp, dateOnly } from './validation.js';
import { whatsappRoutes } from './routes/whatsapp.js';
import { whatsappWebhookHandler } from './routes/whatsapp-webhook-mariadb.js';
import { createMariaDbCampaignExecutor } from './services/campaign-executor-mariadb.js';
import { createEvolutionGateway } from './evolution-gateway.js';

const TABLES = [
  'cliente', 'perfil_cliente', 'cliente_telefone', 'cliente_interesse', 'cliente_preferencia',
  'funcionario', 'responsavel_divulgacao', 'atendente_whatsapp', 'campanha', 'recebe',
  'canal_divulgacao', 'utiliza', 'publicacao_canal', 'peca_divulgacao', 'interacao_whatsapp',
];

async function exists(pool, table, column, value) {
  const [rows] = await pool.execute(`SELECT 1 FROM ${table} WHERE ${column}=? LIMIT 1`, [value]);
  if (!rows.length) fail(400, 'Selecione um registro existente e compatível.');
  return value;
}

async function requireRow(pool, table, column, value, connection = pool) {
  const [rows] = await connection.execute(`SELECT * FROM ${table} WHERE ${column}=?`, [value]);
  if (!rows[0]) fail(404, 'Registro não encontrado.');
  return rows[0];
}

function cnpjKeyOf(value) {
  const cnpj = text(value, 'CNPJ', 18).replace(/[./-]/g, '');
  if (!/^\d{14}$/.test(cnpj)) fail(400, 'Identificador de CNPJ inválido.');
  return cnpj;
}

function dateMillis(value) {
  const date = String(value);
  return Date.parse(date.includes('T') ? date : `${date.replace(' ', 'T')}Z`);
}

export function mariaDbDateTime(value) {
  return new Date(value).toISOString().slice(0, 19).replace('T', ' ');
}

async function supervisorOf(pool, value) {
  if (value === undefined || value === null || value === '') return null;
  return exists(pool, 'responsavel_divulgacao', 'ID_RESPONSAVEL', idOf(value));
}

async function listCampaigns(pool) {
  const [campaigns] = await pool.execute(`
    SELECT c.*,c.data_agendamento_dt AS data_agendamento,f.nome AS responsavel_nome,
      (SELECT COUNT(*) FROM recebe r WHERE r.ID_CAMPANHA=c.ID_CAMPANHA) AS destinatarios,
      (SELECT COUNT(*) FROM recebe r WHERE r.ID_CAMPANHA=c.ID_CAMPANHA AND r.status_envio='Enviado') AS simulados
    FROM campanha c JOIN funcionario f ON f.ID_FUNCIONARIO=c.ID_RESPONSAVEL
    ORDER BY c.ID_CAMPANHA DESC
  `);
  const result = campaigns.map(c => ({ ...c, destinatarios: Number(c.destinatarios), simulados: Number(c.simulados), clientes: [], canais: [] }));
  const byId = new Map(result.map(campaign => [Number(campaign.ID_CAMPANHA), campaign]));
  if (!result.length) return result;
  const ids = result.map(campaign => campaign.ID_CAMPANHA);
  const marks = ids.map(() => '?').join(',');
  const [[recipients], [channels]] = await Promise.all([
    pool.execute(`SELECT ID_CAMPANHA,CNPJ_CLIENTE FROM recebe WHERE ID_CAMPANHA IN (${marks}) ORDER BY ID_CAMPANHA,CNPJ_CLIENTE`, ids),
    pool.execute(`SELECT ID_CAMPANHA,ID_CANAL FROM utiliza WHERE ID_CAMPANHA IN (${marks}) ORDER BY ID_CAMPANHA,ID_CANAL`, ids),
  ]);
  for (const row of recipients) byId.get(Number(row.ID_CAMPANHA))?.clientes.push(row.CNPJ_CLIENTE);
  for (const row of channels) byId.get(Number(row.ID_CAMPANHA))?.canais.push(Number(row.ID_CANAL));
  return result;
}

async function editableCampaign(pool, id, connection = pool) {
  const campaign = await requireRow(pool, 'campanha', 'ID_CAMPANHA', id, connection);
  if (campaign.envio_mensagens === 'Simulada') fail(409, 'Campanha simulada é imutável para preservar o histórico.');
  if (campaign.envio_mensagens === 'Cancelada') fail(409, 'Campanha cancelada é terminal e não pode ser alterada.');
  return campaign;
}

async function deletableCampaign(pool, id) {
  const campaign = await requireRow(pool, 'campanha', 'ID_CAMPANHA', id);
  if (campaign.envio_mensagens === 'Simulada') fail(409, 'Campanha simulada é imutável para preservar o histórico.');
  return campaign;
}

async function insertMany(connection, table, columns, rows) {
  if (!rows.length) return;
  const rowMarks = `(${columns.map(() => '?').join(',')})`;
  const sql = `INSERT INTO ${table}(${columns.join(',')}) VALUES ${rows.map(() => rowMarks).join(',')}`;
  await connection.execute(sql, rows.flat());
}

export async function executeMariaDbCampaign(pool, id, at = new Date()) {
  return transaction(pool, async connection => {
    const [campaignRows] = await connection.execute('SELECT * FROM campanha WHERE ID_CAMPANHA=? FOR UPDATE', [id]);
    const campaign = campaignRows[0];
    if (!campaign) fail(404, 'Campanha não encontrada.');
    if (campaign.status !== 'Ativo' || !['Rascunho', 'Agendada'].includes(campaign.envio_mensagens)) {
      fail(409, 'Campanha inativa, cancelada ou já simulada.');
    }
    const [audience] = await connection.execute(`
      SELECT r.CNPJ_CLIENTE,c.consentimento FROM recebe r
      JOIN cliente c ON c.CNPJ=r.CNPJ_CLIENTE WHERE r.ID_CAMPANHA=? FOR UPDATE
    `, [id]);
    const [channels] = await connection.execute('SELECT ID_CANAL FROM utiliza WHERE ID_CAMPANHA=?', [id]);
    if (!audience.length || !channels.length) fail(409, 'A campanha exige pelo menos um cliente e um canal.');
    const eligible = audience.filter(row => row.consentimento === 'Concedido');
    if (!eligible.length) fail(409, 'Todos os destinatários revogaram o consentimento. Ajuste o público antes de simular.');

    const now = mariaDbDateTime(at);
    await connection.execute(`
      UPDATE recebe r JOIN cliente c ON c.CNPJ=r.CNPJ_CLIENTE
      SET r.data_envio=?,r.status_envio='Enviado'
      WHERE r.ID_CAMPANHA=? AND c.consentimento='Concedido'
    `, [now, id]);
    const publicationRows = channels.map(channel => [
      id, channel.ID_CANAL, now.slice(0, 10), now.slice(11, 19), campaign.texto_mensagem, 'Simulacao',
    ]);
    await insertMany(connection, 'publicacao_canal',
      ['ID_CAMPANHA', 'ID_CANAL', 'data_publicacao', 'horario', 'conteudo', 'origem'], publicationRows);
    await connection.execute("UPDATE campanha SET envio_mensagens='Simulada' WHERE ID_CAMPANHA=?", [id]);
    return eligible.length;
  });
}

export async function runScheduledMariaDb(pool, at = new Date()) {
  const [due] = await pool.execute(`
    SELECT ID_CAMPANHA FROM campanha
    WHERE status='Ativo' AND envio_mensagens='Agendada' AND data_agendamento_dt<=?
    ORDER BY data_agendamento_dt,ID_CAMPANHA
  `, [mariaDbDateTime(at)]);
  let completed = 0;
  for (const campaign of due) {
    try {
      const total = await executeMariaDbCampaign(pool, Number(campaign.ID_CAMPANHA), at);
      completed++;
      console.log(`Campanha ${campaign.ID_CAMPANHA} executada automaticamente para ${total} destinatário(s).`);
    } catch (error) {
      console.error(`Falha na campanha ${campaign.ID_CAMPANHA}; novo processamento na próxima verificação:`, error);
    }
  }
  return completed;
}

export function createMariaDbApp(pool, config, { clientStore } = {}) {
  if (!pool?.execute || !pool?.getConnection) throw new TypeError('An explicit MariaDB pool is required.');
  if (!clientStore || ['list', 'get', 'count', 'create', 'update', 'setConsent', 'delete'].some(method => typeof clientStore[method] !== 'function')) {
    throw new TypeError('An explicit MariaDB clientStore is required.');
  }
  const app = express();
  if (config.trustProxy) app.set('trust proxy', config.trustProxy);
  const sessions = new Map();
  const attempts = new Map();
  const rateHits = new Map();
  const rateWindow = config.rateLimitWindowMs || 60_000;
  const rateMax = config.rateLimitMax || 240;
  const salt = randomBytes(16);
  const passwordHash = scryptSync(config.password, salt, 64);
  const sign = value => createHmac('sha256', config.secret).update(value).digest('hex');
  const safeEqual = (left, right) => timingSafeEqual(
    createHmac('sha256', 'rsouza-compare').update(String(left)).digest(),
    createHmac('sha256', 'rsouza-compare').update(String(right)).digest(),
  );

  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Content-Security-Policy': "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'",
    });
    if (config.secure) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    if (req.path.startsWith('/api')) res.set('Cache-Control', 'no-store');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const origin = req.get('origin');
      const allowed = [`${req.protocol}://${req.get('host')}`, ...(config.allowedOrigins || [])];
      if (origin && !allowed.includes(origin)) return res.status(403).json({ error: 'Origem não autorizada.' });
    }
    next();
  });
  app.use(express.json({ limit: config.jsonLimit || '2mb' }));
  app.use((req, res, next) => {
    if (req.body === undefined) req.body = {};
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) return res.status(400).json({ error: 'Envie um objeto JSON.' });
    next();
  });
  app.use('/api', (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const now = Date.now();
    if (rateHits.size > 1000) for (const [ip, item] of rateHits) if (item.reset <= now) rateHits.delete(ip);
    const item = rateHits.get(req.ip);
    if (!item || item.reset <= now) rateHits.set(req.ip, { count: 1, reset: now + rateWindow });
    else item.count++;
    const current = rateHits.get(req.ip);
    if (current.count > rateMax) {
      res.set('Retry-After', String(Math.max(1, Math.ceil((current.reset - now) / 1000))));
      return res.status(429).json({ error: 'Muitas requisições. Aguarde antes de tentar novamente.' });
    }
    next();
  });

  // ===== Webhook Evolution API (antes do middleware de autenticação) =====
  app.post('/api/whatsapp/webhook', whatsappWebhookHandler(pool));

  app.post('/api/login', (req, res) => {
    const now = Date.now();
    const username = typeof req.body.username === 'string' ? req.body.username.slice(0, 100) : '';
    const password = typeof req.body.password === 'string' && req.body.password.length <= 200 ? req.body.password : '';
    for (const [ip, item] of attempts) if (item.until <= now) attempts.delete(ip);
    const attempt = attempts.get(req.ip) || { count: 0, until: now + 15 * 60_000 };
    if (attempt.count >= 10) return res.status(429).json({ error: 'Muitas tentativas. Aguarde 15 minutos.' });
    attempt.count++;
    attempts.set(req.ip, attempt);
    if (!timingSafeEqual(passwordHash, scryptSync(password, salt, 64)) || !safeEqual(username, config.username)) {
      return res.status(401).json({ error: 'Usuário ou senha incorretos.' });
    }
    attempts.delete(req.ip);
    for (const [token, expires] of sessions) if (expires <= now) sessions.delete(token);
    const token = randomBytes(32).toString('hex');
    sessions.set(token, now + 8 * 60 * 60_000);
    res.set('Set-Cookie', `rsouza_session=${token}.${sign(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${config.secure ? '; Secure' : ''}`).json({ username: config.username });
  });
  app.use('/api', (req, res, next) => {
    const raw = req.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith('rsouza_session='))?.slice(15);
    const [token, signature] = (raw || '').split('.');
    if (!token || signature !== sign(token) || !sessions.has(token) || sessions.get(token) <= Date.now()) {
      if (token) sessions.delete(token);
      return res.status(401).json({ error: 'Entre para acessar o sistema.' });
    }
    req.sessionToken = token;
    next();
  });

  app.get('/api/me', (req, res) => res.json({ username: config.username, company: config.company, mode: 'demonstration', schemaVersion: 1 }));
  app.post('/api/logout', (req, res) => {
    sessions.delete(req.sessionToken);
    res.set('Set-Cookie', 'rsouza_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0').json({ ok: true });
  });
  app.get('/api/dashboard', async (req, res) => {
    const [[campaigns], [scheduled], [simulations], [interactions], recent] = await Promise.all([
      pool.execute('SELECT COUNT(*) AS n FROM campanha'),
      pool.execute("SELECT COUNT(*) AS n FROM campanha WHERE status='Ativo' AND envio_mensagens='Agendada'"),
      pool.execute("SELECT COUNT(*) AS n FROM recebe WHERE status_envio='Enviado'"),
      pool.execute('SELECT COUNT(*) AS n FROM interacao_whatsapp'),
      listCampaigns(pool),
    ]);
    res.json({
      clientes: await clientStore.count(),
      campanhas: Number(campaigns[0].n),
      agendadas: Number(scheduled[0].n),
      simulacoes: Number(simulations[0].n),
      interacoes: Number(interactions[0].n),
      recentes: recent.slice(0, 5),
    });
  });
  app.get('/api/database', async (req, res) => {
    const info = await Promise.all(TABLES.map(async name => {
      const [columns] = await pool.execute(`
        SELECT c.COLUMN_NAME AS name,c.COLUMN_TYPE AS type,COALESCE(k.ORDINAL_POSITION,0) AS pk
        FROM information_schema.COLUMNS c
        LEFT JOIN information_schema.KEY_COLUMN_USAGE k
          ON k.TABLE_SCHEMA=c.TABLE_SCHEMA AND k.TABLE_NAME=c.TABLE_NAME AND k.COLUMN_NAME=c.COLUMN_NAME AND k.CONSTRAINT_NAME='PRIMARY'
        WHERE c.TABLE_SCHEMA=DATABASE() AND c.TABLE_NAME=? ORDER BY c.ORDINAL_POSITION
      `, [name]);
      const [foreignKeys] = await pool.execute(`
        SELECT COLUMN_NAME AS \`from\`, REFERENCED_TABLE_NAME AS \`table\`, REFERENCED_COLUMN_NAME AS \`to\`
        FROM information_schema.KEY_COLUMN_USAGE
        WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND REFERENCED_TABLE_NAME IS NOT NULL
      `, [name]);
      const [[count]] = await pool.execute(`SELECT COUNT(*) AS n FROM ${name}`);
      const [rows] = await pool.execute(`SELECT * FROM ${name} ORDER BY 1 DESC LIMIT 20`);
      return { name, columns, foreignKeys, count: Number(count.n), rows };
    }));
    res.json(info);
  });
  app.get('/api/clients', async (req, res) => res.json(await clientStore.list(
    filtersOf(req.query), { consentOnly: req.query.consentidos === '1' },
  )));
  app.get('/api/clients/:cnpj', async (req, res) => {
    const client = await clientStore.get(cnpjKeyOf(req.params.cnpj));
    if (!client) fail(404, 'Registro não encontrado.');
    res.json(client);
  });
  app.get('/api/campaign-clients', async (req, res) => res.json(await clientStore.list(
    filtersOf(req.query), { consentOnly: req.query.consentidos === '1' },
  )));
  function clientInput(body) {
    const email = text(body.email, 'E-mail', 100).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'E-mail inválido.');
    const cep = text(body.cep, 'CEP', 9, true)?.replace('-', '') || null;
    if (cep && !/^\d{8}$/.test(cep)) fail(400, 'CEP deve ter oito dígitos.');
    const phones = arrayOf(body.telefones, 'Telefones', phone => {
      if (!phone || typeof phone !== 'object') fail(400, 'Telefone inválido.');
      const numero = text(phone.numero, 'Telefone', 20).replace(/[+ ()-]/g, '');
      if (!/^55\d{10,11}$/.test(numero)) fail(400, 'Telefone deve conter 55 + DDD + número.');
      const tipo = text(phone.tipo, 'Tipo do telefone', 30, true);
      if (tipo) enumOf(tipo, ['Móvel', 'Fixo'], 'Tipo do telefone');
      return { numero, tipo };
    });
    if (new Set(phones.map(phone => phone.numero)).size !== phones.length) fail(400, 'Números de telefone duplicados.');
    const totalGasto = money(body.total_gasto === undefined ? 0 : body.total_gasto);
    if (totalGasto > 99999999.99) fail(400, 'Gasto fora do intervalo permitido pelo MariaDB (máximo 99999999.99).');
    return {
      values: [
        text(body.razao_social, 'Razão social', 150), text(body.nome_fantasia, 'Nome fantasia', 100, true), email,
        text(body.rua, 'Rua', 100, true), text(body.numero, 'Número', 10, true), text(body.bairro, 'Bairro', 50, true),
        text(body.cidade, 'Cidade', 50, true), body.pais === undefined ? 'Brasil' : text(body.pais, 'País', 50, true),
        cep, totalGasto,
      ],
      phones,
      interests: arrayOf(body.interesses, 'Interesses', item => text(item, 'Interesse', 100)),
      preferences: arrayOf(body.preferencias, 'Preferências', item => text(item, 'Preferência', 100)),
    };
  }
  app.post('/api/clients', async (req, res) => {
    const cnpj = cnpjOf(req.body.CNPJ);
    await clientStore.create(cnpj, clientInput(req.body));
    res.status(201).json({ CNPJ: cnpj });
  });
  app.put('/api/clients/:cnpj', async (req, res) => {
    const cnpj = cnpjKeyOf(req.params.cnpj);
    if (req.body.CNPJ !== undefined && cnpjKeyOf(req.body.CNPJ) !== cnpj) fail(400, 'CNPJ é imutável.');
    await clientStore.update(cnpj, clientInput(req.body));
    res.json({ ok: true });
  });
  app.delete('/api/clients/:cnpj', async (req, res) => {
    await clientStore.delete(cnpjKeyOf(req.params.cnpj));
    res.json({ ok: true });
  });
  app.put('/api/clients/:cnpj/consent', async (req, res) => {
    const cnpj = cnpjKeyOf(req.params.cnpj);
    const consent = enumOf(req.body.consentimento, ['Concedido', 'Revogado'], 'Consentimento');
    await clientStore.setConsent(cnpj, consent);
    res.json({ ok: true });
  });

  const employeeQuery = `SELECT f.*,r.ID_SUPERVISOR,s.nome AS supervisor_nome FROM funcionario f
    LEFT JOIN responsavel_divulgacao r ON r.ID_RESPONSAVEL=f.ID_FUNCIONARIO
    LEFT JOIN funcionario s ON s.ID_FUNCIONARIO=r.ID_SUPERVISOR ORDER BY f.ID_FUNCIONARIO`;
  app.get('/api/employees', async (req, res) => {
    const [rows] = await pool.execute(employeeQuery);
    res.json(rows);
  });
  app.post('/api/employees', async (req, res) => {
    const name = text(req.body.nome, 'Nome', 100);
    const role = enumOf(req.body.especializacao, ['RESPONSAVEL_DIVULGACAO', 'ATENDENTE_WHATSAPP'], 'Especialização');
    const supervisor = await supervisorOf(pool, req.body.ID_SUPERVISOR);
    if (role === 'ATENDENTE_WHATSAPP' && supervisor) fail(400, 'Somente responsáveis possuem supervisor.');
    const id = await transaction(pool, async connection => {
      const responsible = role === 'RESPONSAVEL_DIVULGACAO';
      const [result] = await connection.execute(
        'INSERT INTO funcionario(nome,especializacao,ID_RESPONSAVEL,ID_ATENDENTE) VALUES (?,?,?,?)',
        [name, role, responsible ? 0 : null, responsible ? null : 0],
      );
      const employeeId = Number(result.insertId);
      await connection.execute(
        'UPDATE funcionario SET ID_RESPONSAVEL=?,ID_ATENDENTE=? WHERE ID_FUNCIONARIO=?',
        [responsible ? employeeId : null, responsible ? null : employeeId, employeeId],
      );
      if (responsible) {
        await connection.execute('INSERT INTO responsavel_divulgacao(ID_RESPONSAVEL,ID_SUPERVISOR,nome) VALUES (?,?,?)', [employeeId, supervisor, name]);
      } else {
        await connection.execute('INSERT INTO atendente_whatsapp(ID_ATENDENTE,nome) VALUES (?,?)', [employeeId, name]);
      }
      return employeeId;
    });
    res.status(201).json({ ID_FUNCIONARIO: id });
  });
  app.put('/api/employees/:id', async (req, res) => {
    const id = idOf(req.params.id);
    const name = text(req.body.nome, 'Nome', 100);
    await transaction(pool, async connection => {
      const row = await requireRow(pool, 'funcionario', 'ID_FUNCIONARIO', id, connection);
      if (req.body.especializacao !== row.especializacao) fail(400, 'A especialização é imutável e disjunta.');
      const supervisor = req.body.ID_SUPERVISOR === undefined
        ? (await connection.execute('SELECT ID_SUPERVISOR FROM responsavel_divulgacao WHERE ID_RESPONSAVEL=?', [id]))[0][0]?.ID_SUPERVISOR ?? null
        : await supervisorOf(connection, req.body.ID_SUPERVISOR);
      if (row.especializacao === 'ATENDENTE_WHATSAPP' && supervisor) fail(400, 'Atendente não possui supervisor.');
      await connection.execute('UPDATE funcionario SET nome=? WHERE ID_FUNCIONARIO=?', [name, id]);
      if (row.especializacao === 'RESPONSAVEL_DIVULGACAO') {
        await connection.execute('UPDATE responsavel_divulgacao SET nome=?,ID_SUPERVISOR=? WHERE ID_RESPONSAVEL=?', [name, supervisor, id]);
      } else {
        await connection.execute('UPDATE atendente_whatsapp SET nome=? WHERE ID_ATENDENTE=?', [name, id]);
      }
    });
    res.json({ ok: true });
  });
  app.delete('/api/employees/:id', async (req, res) => {
    const id = idOf(req.params.id);
    await transaction(pool, async connection => {
      await requireRow(pool, 'funcionario', 'ID_FUNCIONARIO', id, connection);
      await connection.execute('DELETE FROM funcionario WHERE ID_FUNCIONARIO=?', [id]);
    });
    res.json({ ok: true });
  });

  async function campaignInput(body) {
    const responsible = await exists(pool, 'responsavel_divulgacao', 'ID_RESPONSAVEL', idOf(body.ID_RESPONSAVEL));
    const state = enumOf(body.envio_mensagens === undefined ? 'Rascunho' : body.envio_mensagens, ['Rascunho', 'Agendada', 'Cancelada'], 'Execução');
    const status = enumOf(body.status === undefined ? 'Ativo' : body.status, ['Ativo', 'Inativo'], 'Status');
    if (state === 'Agendada' && status !== 'Ativo') fail(400, 'Uma campanha agendada deve estar ativa.');
    if (state === 'Cancelada' && status !== 'Inativo') fail(400, 'Uma campanha cancelada deve estar inativa.');
    let schedule = null;
    if (state === 'Agendada') {
      const validatedSchedule = timestamp(body.data_agendamento, 'Agendamento');
      if (Date.parse(validatedSchedule) <= Date.now()) fail(400, 'Agendamento deve ser futuro.');
      schedule = mariaDbDateTime(validatedSchedule);
    }
    let clients;
    if (body.filtros !== undefined && body.filtros !== null) {
      clients = (await clientStore.list(filtersOf(body.filtros), { consentOnly: true })).map(client => client.CNPJ);
    } else {
      clients = arrayOf(body.clientes, 'Clientes', cnpjOf, 10000);
      if (clients.length) {
        const [rows] = await pool.execute(`SELECT CNPJ,consentimento FROM cliente WHERE CNPJ IN (${clients.map(() => '?').join(',')})`, clients);
        const consent = new Map(rows.map(row => [row.CNPJ, row.consentimento]));
        for (const cnpj of clients) {
          if (!consent.has(cnpj)) fail(400, 'Selecione um registro existente e compatível.');
          if (consent.get(cnpj) === 'Revogado') fail(400, 'O cliente revogou o consentimento e não pode receber campanhas.');
        }
      }
    }
    const channels = arrayOf(body.canais, 'Canais', idOf);
    if (channels.length) {
      const [rows] = await pool.execute(`SELECT ID_CANAL FROM canal_divulgacao WHERE ID_CANAL IN (${channels.map(() => '?').join(',')})`, channels);
      if (rows.length !== channels.length) fail(400, 'Selecione um registro existente e compatível.');
    }
    if (!clients.length || !channels.length) fail(400, 'A campanha deve possuir pelo menos um cliente e um canal.');
    return {
      values: [responsible, text(body.titulo_oferta, 'Título da oferta', 100), text(body.texto_mensagem, 'Mensagem', 4000), state, schedule, status],
      clients,
      channels,
    };
  }
  async function saveAudience(connection, id, input) {
    await connection.execute('DELETE FROM recebe WHERE ID_CAMPANHA=?', [id]);
    await connection.execute('DELETE FROM utiliza WHERE ID_CAMPANHA=?', [id]);
    await insertMany(connection, 'recebe', ['CNPJ_CLIENTE', 'ID_CAMPANHA'], input.clients.map(cnpj => [cnpj, id]));
    await insertMany(connection, 'utiliza', ['ID_CAMPANHA', 'ID_CANAL'], input.channels.map(channel => [id, channel]));
  }
  app.get('/api/campaigns', async (req, res) => res.json(await listCampaigns(pool)));
  app.post('/api/campaigns', async (req, res) => {
    const input = await campaignInput(req.body);
    const id = await transaction(pool, async connection => {
      const [result] = await connection.execute(`
        INSERT INTO campanha(ID_RESPONSAVEL,titulo_oferta,texto_mensagem,envio_mensagens,data_agendamento_dt,data_agendamento,status)
        VALUES (?,?,?,?,?,DATE(?),?)
      `, [...input.values.slice(0, 5), input.values[4], input.values[5]]);
      const campaignId = Number(result.insertId);
      await saveAudience(connection, campaignId, input);
      return campaignId;
    });
    res.status(201).json({ ID_CAMPANHA: id });
  });
  app.put('/api/campaigns/:id', async (req, res) => {
    const id = idOf(req.params.id);
    const input = await campaignInput(req.body);
    await transaction(pool, async connection => {
      await editableCampaign(pool, id, connection);
      await connection.execute(`
        UPDATE campanha SET ID_RESPONSAVEL=?,titulo_oferta=?,texto_mensagem=?,envio_mensagens=?,
          data_agendamento_dt=?,data_agendamento=DATE(?),status=? WHERE ID_CAMPANHA=?
      `, [...input.values.slice(0, 5), input.values[4], input.values[5], id]);
      await saveAudience(connection, id, input);
    });
    res.json({ ok: true });
  });
  app.post('/api/campaigns/:id/simulate', async (req, res) => {
    res.json({ destinatarios: await executeMariaDbCampaign(pool, idOf(req.params.id)), mode: 'demonstration' });
  });
  app.post('/api/campaigns/:id/cancel', async (req, res) => {
    const id = idOf(req.params.id);
    await transaction(pool, async connection => {
      await editableCampaign(pool, id, connection);
      await connection.execute("UPDATE campanha SET envio_mensagens='Cancelada',status='Inativo' WHERE ID_CAMPANHA=?", [id]);
    });
    res.json({ ok: true });
  });
  app.delete('/api/campaigns/:id', async (req, res) => {
    const id = idOf(req.params.id);
    const campaign = await deletableCampaign(pool, id);
    if (campaign.envio_mensagens === 'Agendada') fail(409, 'Cancele o agendamento antes de excluir.');
    const [history] = await pool.execute(`
      SELECT 1 FROM recebe WHERE ID_CAMPANHA=? AND status_envio='Enviado'
      UNION ALL SELECT 1 FROM publicacao_canal WHERE ID_CAMPANHA=? AND origem='Simulacao'
      UNION ALL SELECT 1 FROM interacao_whatsapp WHERE ID_CAMPANHA=? AND origem='Simulacao'
      LIMIT 1
    `, [id, id, id]);
    if (history.length) fail(409, 'A campanha possui histórico simulado e não pode ser excluída.');
    await transaction(pool, async connection => {
      await connection.execute('DELETE FROM interacao_whatsapp WHERE ID_CAMPANHA=?', [id]);
      await connection.execute('DELETE FROM publicacao_canal WHERE ID_CAMPANHA=?', [id]);
      await connection.execute('DELETE FROM recebe WHERE ID_CAMPANHA=?', [id]);
      await connection.execute('DELETE FROM utiliza WHERE ID_CAMPANHA=?', [id]);
      await connection.execute('DELETE FROM campanha WHERE ID_CAMPANHA=?', [id]);
    });
    res.json({ ok: true });
  });

  app.get('/api/receives', async (req, res) => {
    const [rows] = await pool.execute(`
      SELECT r.*,c.titulo_oferta,c.texto_mensagem,cl.razao_social,cl.nome_fantasia
      FROM recebe r JOIN campanha c ON c.ID_CAMPANHA=r.ID_CAMPANHA
      JOIN cliente cl ON cl.CNPJ=r.CNPJ_CLIENTE
      ORDER BY r.ID_CAMPANHA DESC,r.CNPJ_CLIENTE
    `);
    const cnpjs = [...new Set(rows.map(row => row.CNPJ_CLIENTE))];
    const clients = cnpjs.length ? await clientStore.list({ interesse: null, preferencia: null, gasto_min: null, gasto_max: null }) : [];
    const byCnpj = new Map(clients.map(client => [client.CNPJ, client]));
    res.json(rows.map(row => {
      const client = byCnpj.get(row.CNPJ_CLIENTE);
      return {
        ...row,
        cliente_nome: row.razao_social,
        telefones: client?.telefones || [],
        mensagem: row.texto_mensagem.replaceAll('{nome}', row.nome_fantasia || row.razao_social),
      };
    }));
  });
  app.put('/api/receives/:campaign/:cnpj', async (req, res) => {
    const id = idOf(req.params.campaign), cnpj = cnpjOf(req.params.cnpj);
    const [rows] = await pool.execute('SELECT * FROM recebe WHERE ID_CAMPANHA=? AND CNPJ_CLIENTE=?', [id, cnpj]);
    const receive = rows[0];
    if (!receive) fail(404, 'Destinatário não encontrado.');
    if (receive.status_envio !== 'Enviado') fail(409, 'Registre visualização somente após a simulação.');
    const time = req.body.data_visualizacao === null ? null : timestamp(req.body.data_visualizacao, 'Visualização');
    if (time && (Date.parse(time) < dateMillis(receive.data_envio) || Date.parse(time) > Date.now())) fail(400, 'Visualização deve estar entre o envio simulado e o momento atual.');
    await pool.execute('UPDATE recebe SET data_visualizacao=? WHERE ID_CAMPANHA=? AND CNPJ_CLIENTE=?', [time ? mariaDbDateTime(time) : null, id, cnpj]);
    res.json({ ok: true });
  });

  const resources = {
    channels: {
      table: 'canal_divulgacao', pk: 'ID_CANAL', columns: ['nome', 'tipo'],
      query: 'SELECT * FROM canal_divulgacao ORDER BY ID_CANAL',
      input: async body => [text(body.nome, 'Nome do canal', 50), text(body.tipo, 'Tipo do canal', 50, true)],
    },
    publications: {
      table: 'publicacao_canal', pk: 'ID_PUBLICACAO', columns: ['ID_CAMPANHA', 'ID_CANAL', 'data_publicacao', 'horario', 'conteudo'], history: true,
      query: `SELECT p.*,c.titulo_oferta,ca.nome AS canal_nome FROM publicacao_canal p
        JOIN campanha c ON c.ID_CAMPANHA=p.ID_CAMPANHA JOIN canal_divulgacao ca ON ca.ID_CANAL=p.ID_CANAL
        ORDER BY p.ID_PUBLICACAO DESC`,
      input: async body => {
        const id = idOf(body.ID_CAMPANHA), channel = idOf(body.ID_CANAL);
        const [linked] = await pool.execute('SELECT 1 FROM utiliza WHERE ID_CAMPANHA=? AND ID_CANAL=?', [id, channel]);
        if (!linked.length) fail(400, 'O canal deve estar vinculado à campanha pelo relacionamento UTILIZA.');
        const [campaigns] = await pool.execute('SELECT envio_mensagens FROM campanha WHERE ID_CAMPANHA=?', [id]);
        const campaignState = campaigns[0]?.envio_mensagens;
        if (campaignState === 'Simulada') fail(409, 'Publicações de campanha simulada são geradas pela simulação e não podem ser alteradas.');
        if (campaignState === 'Cancelada') fail(409, 'Campanha cancelada é terminal e não pode receber publicações.');
        const date = dateOnly(body.data_publicacao);
        const time = text(body.horario, 'Horário UTC', 8);
        if (!/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(time) || Date.parse(`${date}T${time}.000Z`) > Date.now()) {
          fail(400, 'Informe data e horário UTC válidos, não futuros.');
        }
        return [id, channel, date, time, text(body.conteudo, 'Conteúdo', 10000, true)];
      },
    },
    interactions: {
      table: 'interacao_whatsapp', pk: 'ID_INTERACAO', columns: ['CNPJ_CLIENTE', 'ID_CAMPANHA', 'ID_ATENDENTE', 'data_hora', 'tipo_interacao', 'status'], history: true,
      query: `SELECT i.*,cl.razao_social AS cliente_nome,c.titulo_oferta,f.nome AS atendente_nome
        FROM interacao_whatsapp i JOIN cliente cl ON cl.CNPJ=i.CNPJ_CLIENTE
        JOIN campanha c ON c.ID_CAMPANHA=i.ID_CAMPANHA JOIN funcionario f ON f.ID_FUNCIONARIO=i.ID_ATENDENTE
        ORDER BY i.ID_INTERACAO DESC`,
      input: async body => {
        const cnpj = cnpjOf(body.CNPJ_CLIENTE), id = idOf(body.ID_CAMPANHA);
        const [receives] = await pool.execute('SELECT * FROM recebe WHERE ID_CAMPANHA=? AND CNPJ_CLIENTE=?', [id, cnpj]);
        const receive = receives[0];
        if (!receive || receive.status_envio !== 'Enviado') fail(400, 'A interação deve pertencer a um cliente que recebeu esta campanha simulada.');
        const attendant = await exists(pool, 'atendente_whatsapp', 'ID_ATENDENTE', idOf(body.ID_ATENDENTE));
        const time = timestamp(body.data_hora, 'Interação');
        if (Date.parse(time) < dateMillis(receive.data_envio) || Date.parse(time) > Date.now()) fail(400, 'Interação deve ocorrer após o envio simulado e não pode ser futura.');
        return [cnpj, id, attendant, mariaDbDateTime(time), text(body.tipo_interacao, 'Tipo de interação', 50, true), text(body.status, 'Status da interação', 30)];
      },
    },
  };
  const assertMutableHistory = (resource, row) => {
    if (resource.history && row.origem === 'Simulacao') fail(409, 'Registro de histórico simulado é imutável para preservar o histórico.');
  };
  for (const [route, resource] of Object.entries(resources)) {
    app.get(`/api/${route}`, async (req, res) => {
      const [rows] = await pool.execute(resource.query);
      res.json(rows);
    });
    app.post(`/api/${route}`, async (req, res) => {
      const values = await resource.input(req.body);
      const [result] = await pool.execute(
        `INSERT INTO ${resource.table}(${resource.columns.join(',')}) VALUES (${values.map(() => '?').join(',')})`, values,
      );
      res.status(201).json({ [resource.pk]: Number(result.insertId) });
    });
    app.put(`/api/${route}/:id`, async (req, res) => {
      const id = idOf(req.params.id);
      assertMutableHistory(resource, await requireRow(pool, resource.table, resource.pk, id));
      const values = await resource.input(req.body);
      await pool.execute(
        `UPDATE ${resource.table} SET ${resource.columns.map(column => `${column}=?`).join(',')} WHERE ${resource.pk}=?`,
        [...values, id],
      );
      res.json({ ok: true });
    });
    app.delete(`/api/${route}/:id`, async (req, res) => {
      const id = idOf(req.params.id);
      assertMutableHistory(resource, await requireRow(pool, resource.table, resource.pk, id));
      await pool.execute(`DELETE FROM ${resource.table} WHERE ${resource.pk}=?`, [id]);
      res.json({ ok: true });
    });
  }
  app.get('/api/pieces', async (req, res) => {
    const [rows] = await pool.execute(`
      SELECT p.*,c.titulo_oferta FROM peca_divulgacao p JOIN campanha c ON c.ID_CAMPANHA=p.ID_CAMPANHA
      ORDER BY p.ID_CAMPANHA DESC,p.numero_peca
    `);
    res.json(rows);
  });
  function pieceInput(body) {
    return [text(body.tipo, 'Tipo da peça', 50, true), text(body.nome_arquivo, 'Nome do arquivo', 100), enumOf(body.formato, ['PDF', 'PNG', 'MP4'], 'Formato')];
  }
  app.post('/api/pieces', async (req, res) => {
    const id = idOf(req.body.ID_CAMPANHA), number = idOf(req.body.numero_peca);
    await editableCampaign(pool, id);
    await pool.execute('INSERT INTO peca_divulgacao(ID_CAMPANHA,numero_peca,tipo,nome_arquivo,formato) VALUES (?,?,?,?,?)', [id, number, ...pieceInput(req.body)]);
    res.status(201).json({ ID_CAMPANHA: id, numero_peca: number });
  });
  for (const method of ['put', 'delete']) app[method]('/api/pieces/:campaign/:number', async (req, res) => {
    const id = idOf(req.params.campaign), number = idOf(req.params.number);
    await editableCampaign(pool, id);
    const [pieces] = await pool.execute('SELECT 1 FROM peca_divulgacao WHERE ID_CAMPANHA=? AND numero_peca=?', [id, number]);
    if (!pieces.length) fail(404, 'Peça não encontrada.');
    if (method === 'put') {
      if (idOf(req.body.ID_CAMPANHA) !== id || idOf(req.body.numero_peca) !== number) fail(400, 'A chave composta da peça é imutável.');
      await pool.execute('UPDATE peca_divulgacao SET tipo=?,nome_arquivo=?,formato=? WHERE ID_CAMPANHA=? AND numero_peca=?', [...pieceInput(req.body), id, number]);
    } else {
      await pool.execute('DELETE FROM peca_divulgacao WHERE ID_CAMPANHA=? AND numero_peca=?', [id, number]);
    }
    res.json({ ok: true });
  });

  // ===== Rotas WhatsApp (Evolution API) =====
  whatsappRoutes(app, pool);

  // ===== Execução Real de Campanhas (Evolution API) =====
  let realCampaignExecutor = null
  function getRealCampaignExecutor() {
    if (!realCampaignExecutor) {
      realCampaignExecutor = createMariaDbCampaignExecutor(
        createEvolutionGateway(),
        {
          rateLimitPerSecond: Number(process.env.EVOLUTION_RATE_LIMIT_PER_SECOND || 10),
          maxRetries: 0, // Sem retry automático para evitar duplicatas
          retryDelay: Number(process.env.EVOLUTION_RETRY_DELAY || 1000),
          batchSize: Number(process.env.EVOLUTION_BATCH_SIZE || 1)
        },
        pool
      )
    }
    return realCampaignExecutor
  }

  // Executa campanha real via Evolution API (requer confirmação explícita)
  app.post('/api/campaigns/:id/execute-real', async (req, res) => {
    try {
      const id = idOf(req.params.id)
      const confirm = req.body?.confirm === true

      if (!confirm) {
        return res.status(400).json({
          error: 'Confirmação explícita obrigatória. Envie { "confirm": true } no body da requisição para autorizar o envio real.'
        })
      }

      const executor = getRealCampaignExecutor()
      const force = req.body?.force === true
      const result = await executor.executeCampaign(id, true, force)
      res.json({ ...result, mode: 'real' })
    } catch (error) {
      console.error('Erro ao executar campanha real:', error)
      const status = error.message.includes('não encontrada') ? 404 :
                     error.message.includes('inválido') || error.message.includes('inválido') ? 400 :
                     error.message.includes('não aprovado') ? 400 :
                     error.message.includes('consentimento') ? 409 :
                     error.message.includes('já') ? 409 :
                     error.message.includes('Confirmação explícita') ? 400 : 500
      res.status(status).json({ error: error.message })
    }
  })

  // Consulta status de execução real
  app.get('/api/campaigns/:id/deliveries', async (req, res) => {
    try {
      const id = idOf(req.params.id)
      const namespace = '6ba7b810-9dad-11d1-80b4-00c04fd430c8'
      const hash = createHash('sha1').update(namespace + String(id)).digest('hex').slice(0, 32)
      const deliveryCampaignId = hash.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
      const [deliveries] = await pool.execute(`
        SELECT d.*, co.name as contactName, co.phone as contactPhone
        FROM DELIVERY d
        LEFT JOIN CONTACT co ON d.contactId = co.id
        WHERE d.campaignId IN (?, ?)
        ORDER BY d.createdAt DESC
      `, [deliveryCampaignId, String(id)])
      res.json(deliveries)
    } catch (error) {
      console.error('Erro ao buscar entregas:', error)
      res.status(500).json({ error: 'Erro ao buscar entregas' })
    }
  })

  // ===== Rotas WhatsApp (Evolution API) =====
  whatsappRoutes(app, pool);
  app.use((error, req, res, next) => {
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'Payload maior que o limite configurado (JSON_LIMIT).' });
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON malformado no corpo da requisição.' });
    if (error.code === 'ER_DUP_ENTRY' || error.errno === 1062) return res.status(409).json({ error: 'Chave, e-mail ou valor multivalorado duplicado.' });
    if (['ER_NO_REFERENCED_ROW_2', 'ER_ROW_IS_REFERENCED_2'].includes(error.code) || [1451, 1452].includes(error.errno)) {
      return res.status(409).json({ error: 'Operação bloqueada por vínculos obrigatórios ou histórico. Remova os vínculos permitidos primeiro.' });
    }
    if (['ER_CHECK_CONSTRAINT_VIOLATED', 'ER_CONSTRAINT_FAILED'].includes(error.code) || [3819, 4025].includes(error.errno)) {
      return res.status(400).json({ error: 'Valor incompatível com o dicionário de dados.' });
    }
    if (error.code === 'ER_SIGNAL_EXCEPTION' || error.errno === 1644) return res.status(409).json({ error: error.sqlMessage || 'Operação bloqueada por uma regra de negócio.' });
    if (/UNIQUE constraint/.test(error.message)) return res.status(409).json({ error: 'Chave, e-mail, nome do canal ou valor multivalorado duplicado.' });
    if (/Supervisão|Especialização|Supervisao|Especializacao/.test(error.message)) return res.status(409).json({ error: error.message });
    if (!error.status && /imutável|histórico simulado/.test(error.message)) return res.status(409).json({ error: error.message });
    const status = error.status || 500;
    if (status >= 500) console.error('Erro na API:', error);
    res.status(status).json({ error: status >= 500 ? 'Erro interno. Consulte os registros do servidor.' : error.message });
  });
  return app;
}
