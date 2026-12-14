import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const SCHEMA_VERSION = 5;
export const WHATSAPP_SCHEMA_VERSION = 6;
export const MAX_SUPPORTED_SCHEMA_VERSION = WHATSAPP_SCHEMA_VERSION;
export const TABLES = [
  'CLIENTE', 'PERFIL_CLIENTE', 'CLIENTE_TELEFONE', 'CLIENTE_INTERESSE', 'CLIENTE_PREFERENCIA',
  'FUNCIONARIO', 'RESPONSAVEL_DIVULGACAO', 'ATENDENTE_WHATSAPP', 'CAMPANHA', 'RECEBE',
  'CANAL_DIVULGACAO', 'UTILIZA', 'PUBLICACAO_CANAL', 'PECA_DIVULGACAO', 'INTERACAO_WHATSAPP',
];
export const ALL_TABLES = TABLES;
export const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
export function transaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function demoCnpj(index) {
  const base = String(index).padStart(8, '0') + '0001';
  const digit = value => {
    const weights = value.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const remainder = [...value].reduce((sum, item, i) => sum + Number(item) * weights[i], 0) % 11;
    return remainder < 2 ? 0 : 11 - remainder;
  };
  const partial = base + digit(base);
  return partial + digit(partial);
}

function createSchema(db) {
  db.exec(`
    CREATE TABLE CLIENTE (
      CNPJ VARCHAR(14) PRIMARY KEY NOT NULL CHECK(length(CNPJ)=14 AND CNPJ NOT GLOB '*[^0-9]*'),
      razao_social VARCHAR(150) NOT NULL CHECK(length(razao_social) BETWEEN 1 AND 150),
      nome_fantasia VARCHAR(100) CHECK(nome_fantasia IS NULL OR length(nome_fantasia)<=100),
      email VARCHAR(100) NOT NULL UNIQUE COLLATE NOCASE CHECK(length(email) BETWEEN 3 AND 100),
      rua VARCHAR(100) CHECK(rua IS NULL OR length(rua)<=100),
      numero VARCHAR(10) CHECK(numero IS NULL OR length(numero)<=10),
      bairro VARCHAR(50) CHECK(bairro IS NULL OR length(bairro)<=50),
      cidade VARCHAR(50) CHECK(cidade IS NULL OR length(cidade)<=50),
      pais VARCHAR(50) DEFAULT 'Brasil' CHECK(pais IS NULL OR length(pais)<=50),
      cep VARCHAR(8) CHECK(cep IS NULL OR (length(cep)=8 AND cep NOT GLOB '*[^0-9]*')),
      total_gasto NUMERIC NOT NULL DEFAULT 0 CHECK(total_gasto>=0 AND total_gasto<=999999999.99 AND round(total_gasto,2)=total_gasto),
      consentimento VARCHAR(20) NOT NULL DEFAULT 'Concedido' CHECK(consentimento IN ('Concedido','Revogado')),
      FOREIGN KEY(CNPJ) REFERENCES PERFIL_CLIENTE(CNPJ_CLIENTE) DEFERRABLE INITIALLY DEFERRED
    );
    CREATE TABLE PERFIL_CLIENTE (
      CNPJ_CLIENTE VARCHAR(14) PRIMARY KEY NOT NULL REFERENCES CLIENTE(CNPJ) ON DELETE CASCADE
    );
    CREATE TABLE CLIENTE_TELEFONE (
      CNPJ_CLIENTE VARCHAR(14) NOT NULL REFERENCES CLIENTE(CNPJ) ON DELETE CASCADE,
      numero VARCHAR(20) NOT NULL CHECK(length(numero) BETWEEN 1 AND 20),
      tipo VARCHAR(30) CHECK(tipo IS NULL OR tipo IN ('Móvel','Fixo')),
      PRIMARY KEY(CNPJ_CLIENTE,numero)
    );
    CREATE TABLE CLIENTE_INTERESSE (
      CNPJ_CLIENTE VARCHAR(14) NOT NULL REFERENCES PERFIL_CLIENTE(CNPJ_CLIENTE) ON DELETE CASCADE,
      interesse VARCHAR(100) NOT NULL COLLATE NOCASE CHECK(length(interesse) BETWEEN 1 AND 100),
      PRIMARY KEY(CNPJ_CLIENTE,interesse)
    );
    CREATE TABLE CLIENTE_PREFERENCIA (
      CNPJ_CLIENTE VARCHAR(14) NOT NULL REFERENCES PERFIL_CLIENTE(CNPJ_CLIENTE) ON DELETE CASCADE,
      preferencia VARCHAR(100) NOT NULL COLLATE NOCASE CHECK(length(preferencia) BETWEEN 1 AND 100),
      PRIMARY KEY(CNPJ_CLIENTE,preferencia)
    );
    CREATE TABLE FUNCIONARIO (
      ID_FUNCIONARIO INTEGER PRIMARY KEY AUTOINCREMENT CHECK(ID_FUNCIONARIO>0),
      nome VARCHAR(100) NOT NULL CHECK(length(nome) BETWEEN 1 AND 100),
      especializacao VARCHAR(30) NOT NULL CHECK(especializacao IN ('RESPONSAVEL_DIVULGACAO','ATENDENTE_WHATSAPP')),
      ID_RESPONSAVEL INTEGER REFERENCES RESPONSAVEL_DIVULGACAO(ID_RESPONSAVEL) DEFERRABLE INITIALLY DEFERRED,
      ID_ATENDENTE INTEGER REFERENCES ATENDENTE_WHATSAPP(ID_ATENDENTE) DEFERRABLE INITIALLY DEFERRED,
      CHECK((especializacao='RESPONSAVEL_DIVULGACAO' AND ID_RESPONSAVEL=ID_FUNCIONARIO AND ID_RESPONSAVEL IS NOT NULL AND ID_ATENDENTE IS NULL)
        OR (especializacao='ATENDENTE_WHATSAPP' AND ID_ATENDENTE=ID_FUNCIONARIO AND ID_ATENDENTE IS NOT NULL AND ID_RESPONSAVEL IS NULL))
    );
    CREATE TABLE RESPONSAVEL_DIVULGACAO (
      ID_RESPONSAVEL INTEGER PRIMARY KEY AUTOINCREMENT REFERENCES FUNCIONARIO(ID_FUNCIONARIO) ON DELETE CASCADE CHECK(ID_RESPONSAVEL>0),
      ID_SUPERVISOR INTEGER REFERENCES RESPONSAVEL_DIVULGACAO(ID_RESPONSAVEL),
      CHECK(ID_SUPERVISOR IS NULL OR ID_SUPERVISOR<>ID_RESPONSAVEL)
    );
    CREATE TABLE ATENDENTE_WHATSAPP (
      ID_ATENDENTE INTEGER PRIMARY KEY AUTOINCREMENT REFERENCES FUNCIONARIO(ID_FUNCIONARIO) ON DELETE CASCADE CHECK(ID_ATENDENTE>0)
    );
    CREATE TRIGGER responsavel_especializacao BEFORE INSERT ON RESPONSAVEL_DIVULGACAO
      WHEN NOT EXISTS(SELECT 1 FROM FUNCIONARIO WHERE ID_FUNCIONARIO=NEW.ID_RESPONSAVEL AND especializacao='RESPONSAVEL_DIVULGACAO')
      BEGIN SELECT RAISE(ABORT,'Especialização incompatível.'); END;
    CREATE TRIGGER atendente_especializacao BEFORE INSERT ON ATENDENTE_WHATSAPP
      WHEN NOT EXISTS(SELECT 1 FROM FUNCIONARIO WHERE ID_FUNCIONARIO=NEW.ID_ATENDENTE AND especializacao='ATENDENTE_WHATSAPP')
      BEGIN SELECT RAISE(ABORT,'Especialização incompatível.'); END;
    CREATE TRIGGER funcionario_especializacao_imutavel BEFORE UPDATE OF especializacao,ID_RESPONSAVEL,ID_ATENDENTE,ID_FUNCIONARIO ON FUNCIONARIO
      BEGIN SELECT RAISE(ABORT,'Especialização e identidade são imutáveis.'); END;
    CREATE TRIGGER supervisor_sem_ciclo BEFORE UPDATE OF ID_SUPERVISOR ON RESPONSAVEL_DIVULGACAO
      WHEN NEW.ID_SUPERVISOR IS NOT NULL
      BEGIN
        SELECT RAISE(ABORT,'Supervisão não pode formar um ciclo.')
        WHERE EXISTS(
          WITH RECURSIVE cadeia(id) AS (
            SELECT NEW.ID_SUPERVISOR UNION
            SELECT r.ID_SUPERVISOR FROM RESPONSAVEL_DIVULGACAO r JOIN cadeia c ON r.ID_RESPONSAVEL=c.id WHERE r.ID_SUPERVISOR IS NOT NULL
          ) SELECT 1 FROM cadeia WHERE id=NEW.ID_RESPONSAVEL
        );
      END;
    CREATE TABLE CAMPANHA (
      ID_CAMPANHA INTEGER PRIMARY KEY AUTOINCREMENT CHECK(ID_CAMPANHA>0),
      ID_RESPONSAVEL INTEGER NOT NULL REFERENCES RESPONSAVEL_DIVULGACAO(ID_RESPONSAVEL),
      titulo_oferta VARCHAR(100) NOT NULL CHECK(length(titulo_oferta) BETWEEN 1 AND 100),
      texto_mensagem TEXT NOT NULL CHECK(length(texto_mensagem) BETWEEN 1 AND 4000),
      envio_mensagens VARCHAR(50) NOT NULL DEFAULT 'Rascunho' CHECK(envio_mensagens IN ('Rascunho','Agendada','Simulada','Cancelada')),
      data_agendamento DATETIME,
      status VARCHAR(30) NOT NULL DEFAULT 'Ativo' CHECK(status IN ('Ativo','Inativo')),
      CHECK(envio_mensagens<>'Agendada' OR data_agendamento IS NOT NULL),
      CHECK(envio_mensagens<>'Cancelada' OR status='Inativo')
    );
    CREATE TABLE RECEBE (
      CNPJ_CLIENTE VARCHAR(14) NOT NULL REFERENCES CLIENTE(CNPJ),
      ID_CAMPANHA INTEGER NOT NULL REFERENCES CAMPANHA(ID_CAMPANHA),
      data_envio DATETIME,
      status_envio VARCHAR(30) NOT NULL DEFAULT 'Pendente' CHECK(status_envio IN ('Enviado','Pendente')),
      data_visualizacao DATETIME,
      PRIMARY KEY(CNPJ_CLIENTE,ID_CAMPANHA),
      CHECK((status_envio='Pendente' AND data_envio IS NULL AND data_visualizacao IS NULL)
        OR (status_envio='Enviado' AND data_envio IS NOT NULL AND (data_visualizacao IS NULL OR data_visualizacao>=data_envio)))
    );
    CREATE TABLE CANAL_DIVULGACAO (
      ID_CANAL INTEGER PRIMARY KEY AUTOINCREMENT CHECK(ID_CANAL>0),
      nome VARCHAR(50) NOT NULL COLLATE NOCASE CHECK(length(nome) BETWEEN 1 AND 50),
      tipo VARCHAR(50) CHECK(tipo IS NULL OR length(tipo)<=50)
    );
    CREATE TABLE UTILIZA (
      ID_CAMPANHA INTEGER NOT NULL REFERENCES CAMPANHA(ID_CAMPANHA),
      ID_CANAL INTEGER NOT NULL REFERENCES CANAL_DIVULGACAO(ID_CANAL),
      PRIMARY KEY(ID_CAMPANHA,ID_CANAL)
    );
    CREATE TABLE PUBLICACAO_CANAL (
      ID_PUBLICACAO INTEGER PRIMARY KEY AUTOINCREMENT CHECK(ID_PUBLICACAO>0),
      ID_CAMPANHA INTEGER NOT NULL,
      ID_CANAL INTEGER NOT NULL,
      data_publicacao DATE NOT NULL,
      horario TIME NOT NULL,
      conteudo TEXT,
      origem VARCHAR(20) NOT NULL DEFAULT 'Manual' CHECK(origem IN ('Manual','Simulacao')),
      FOREIGN KEY(ID_CAMPANHA,ID_CANAL) REFERENCES UTILIZA(ID_CAMPANHA,ID_CANAL)
    );
    CREATE TABLE PECA_DIVULGACAO (
      ID_CAMPANHA INTEGER NOT NULL REFERENCES CAMPANHA(ID_CAMPANHA) ON DELETE CASCADE,
      numero_peca INTEGER NOT NULL CHECK(numero_peca>0 AND typeof(numero_peca)='integer'),
      tipo VARCHAR(50) CHECK(tipo IS NULL OR length(tipo)<=50),
      nome_arquivo VARCHAR(100) NOT NULL CHECK(length(nome_arquivo) BETWEEN 1 AND 100),
      formato VARCHAR(20) NOT NULL CHECK(formato IN ('PDF','PNG','MP4')),
      PRIMARY KEY(ID_CAMPANHA,numero_peca)
    );
    CREATE TABLE INTERACAO_WHATSAPP (
      ID_INTERACAO INTEGER PRIMARY KEY AUTOINCREMENT CHECK(ID_INTERACAO>0),
      CNPJ_CLIENTE VARCHAR(14) NOT NULL,
      ID_CAMPANHA INTEGER NOT NULL,
      ID_ATENDENTE INTEGER NOT NULL REFERENCES ATENDENTE_WHATSAPP(ID_ATENDENTE),
      data_hora DATETIME NOT NULL,
      tipo_interacao VARCHAR(50) CHECK(tipo_interacao IS NULL OR length(tipo_interacao)<=50),
      status VARCHAR(30) NOT NULL CHECK(length(status) BETWEEN 1 AND 30),
      origem VARCHAR(20) NOT NULL DEFAULT 'Manual' CHECK(origem IN ('Manual','Simulacao')),
      FOREIGN KEY(CNPJ_CLIENTE,ID_CAMPANHA) REFERENCES RECEBE(CNPJ_CLIENTE,ID_CAMPANHA)
    );
  `);
}

function createIndexes(db) {
  const duplicateChannel = db.prepare(
    'SELECT lower(nome) AS nome FROM CANAL_DIVULGACAO GROUP BY lower(nome) HAVING COUNT(*)>1 LIMIT 1',
  ).get();
  if (duplicateChannel) {
    throw new Error(`Existem canais com nomes equivalentes ignorando maiúsculas/minúsculas ("${duplicateChannel.nome}"). Corrija os dados antes de iniciar.`);
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS recebe_campanha ON RECEBE(ID_CAMPANHA);
    CREATE INDEX IF NOT EXISTS recebe_cliente ON RECEBE(CNPJ_CLIENTE);
    CREATE INDEX IF NOT EXISTS utiliza_canal ON UTILIZA(ID_CANAL);
    CREATE INDEX IF NOT EXISTS interacao_atendente ON INTERACAO_WHATSAPP(ID_ATENDENTE);
    CREATE INDEX IF NOT EXISTS interacao_recebe ON INTERACAO_WHATSAPP(CNPJ_CLIENTE,ID_CAMPANHA);
    CREATE INDEX IF NOT EXISTS publicacao_utiliza ON PUBLICACAO_CANAL(ID_CAMPANHA,ID_CANAL);
    CREATE INDEX IF NOT EXISTS campanha_agendador ON CAMPANHA(status,envio_mensagens,data_agendamento);
    CREATE UNIQUE INDEX IF NOT EXISTS canal_nome_nocase ON CANAL_DIVULGACAO(lower(nome));
  `);
}

function createGuards(db) {
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS campanha_estado_insert BEFORE INSERT ON CAMPANHA
    WHEN NEW.envio_mensagens IS NULL
      OR (NEW.envio_mensagens='Agendada' AND NEW.data_agendamento IS NULL)
      OR (NEW.envio_mensagens='Cancelada' AND NEW.status<>'Inativo')
    BEGIN SELECT RAISE(ABORT,'Estado da campanha inconsistente.'); END;
    CREATE TRIGGER IF NOT EXISTS campanha_estado_update BEFORE UPDATE OF envio_mensagens,status,data_agendamento ON CAMPANHA
    WHEN NEW.envio_mensagens IS NULL
      OR (NEW.envio_mensagens='Agendada' AND NEW.data_agendamento IS NULL)
      OR (NEW.envio_mensagens='Cancelada' AND NEW.status<>'Inativo')
    BEGIN SELECT RAISE(ABORT,'Estado da campanha inconsistente.'); END;
    CREATE TRIGGER IF NOT EXISTS campanha_simulada_update BEFORE UPDATE ON CAMPANHA
    WHEN OLD.envio_mensagens='Simulada'
    BEGIN SELECT RAISE(ABORT,'Campanha simulada é imutável para preservar o histórico.'); END;
    CREATE TRIGGER IF NOT EXISTS campanha_simulada_delete BEFORE DELETE ON CAMPANHA
    WHEN OLD.envio_mensagens='Simulada'
    BEGIN SELECT RAISE(ABORT,'Campanha simulada é imutável para preservar o histórico.'); END;
    CREATE TRIGGER IF NOT EXISTS publicacao_simulada_update BEFORE UPDATE ON PUBLICACAO_CANAL
    WHEN OLD.origem='Simulacao'
    BEGIN SELECT RAISE(ABORT,'Histórico simulado é imutável para preservar o histórico.'); END;
    CREATE TRIGGER IF NOT EXISTS publicacao_simulada_delete BEFORE DELETE ON PUBLICACAO_CANAL
    WHEN OLD.origem='Simulacao'
    BEGIN SELECT RAISE(ABORT,'Histórico simulado é imutável para preservar o histórico.'); END;
    CREATE TRIGGER IF NOT EXISTS interacao_simulada_update BEFORE UPDATE ON INTERACAO_WHATSAPP
    WHEN OLD.origem='Simulacao'
    BEGIN SELECT RAISE(ABORT,'Histórico simulado é imutável para preservar o histórico.'); END;
    CREATE TRIGGER IF NOT EXISTS interacao_simulada_delete BEFORE DELETE ON INTERACAO_WHATSAPP
    WHEN OLD.origem='Simulacao'
    BEGIN SELECT RAISE(ABORT,'Histórico simulado é imutável para preservar o histórico.'); END;
  `);
}

const REQUIRED_SCHEMA = {
  CLIENTE: ['CNPJ', 'razao_social', 'email', 'total_gasto', 'consentimento'],
  PERFIL_CLIENTE: ['CNPJ_CLIENTE'],
  CLIENTE_TELEFONE: ['CNPJ_CLIENTE', 'numero', 'tipo'],
  CLIENTE_INTERESSE: ['CNPJ_CLIENTE', 'interesse'],
  CLIENTE_PREFERENCIA: ['CNPJ_CLIENTE', 'preferencia'],
  FUNCIONARIO: ['ID_FUNCIONARIO', 'nome', 'especializacao', 'ID_RESPONSAVEL', 'ID_ATENDENTE'],
  RESPONSAVEL_DIVULGACAO: ['ID_RESPONSAVEL', 'ID_SUPERVISOR'],
  ATENDENTE_WHATSAPP: ['ID_ATENDENTE'],
  CAMPANHA: ['ID_CAMPANHA', 'ID_RESPONSAVEL', 'titulo_oferta', 'texto_mensagem', 'envio_mensagens', 'data_agendamento', 'status'],
  RECEBE: ['CNPJ_CLIENTE', 'ID_CAMPANHA', 'data_envio', 'status_envio', 'data_visualizacao'],
  CANAL_DIVULGACAO: ['ID_CANAL', 'nome', 'tipo'],
  UTILIZA: ['ID_CAMPANHA', 'ID_CANAL'],
  PUBLICACAO_CANAL: ['ID_PUBLICACAO', 'ID_CAMPANHA', 'ID_CANAL', 'data_publicacao', 'horario', 'conteudo', 'origem'],
  PECA_DIVULGACAO: ['ID_CAMPANHA', 'numero_peca', 'tipo', 'nome_arquivo', 'formato'],
  INTERACAO_WHATSAPP: ['ID_INTERACAO', 'CNPJ_CLIENTE', 'ID_CAMPANHA', 'ID_ATENDENTE', 'data_hora', 'tipo_interacao', 'status', 'origem'],
};

const REQUIRED_INDEXES = [
  'recebe_campanha', 'recebe_cliente', 'utiliza_canal', 'interacao_atendente',
  'interacao_recebe', 'publicacao_utiliza', 'campanha_agendador', 'canal_nome_nocase',
];

const REQUIRED_TRIGGERS = [
  'responsavel_especializacao', 'atendente_especializacao',
  'funcionario_especializacao_imutavel', 'supervisor_sem_ciclo',
  'campanha_estado_insert', 'campanha_estado_update',
  'campanha_simulada_update', 'campanha_simulada_delete',
  'publicacao_simulada_update', 'publicacao_simulada_delete',
  'interacao_simulada_update', 'interacao_simulada_delete',
];

const REQUIRED_WHATSAPP_SCHEMA = {
  WHATSAPP_TEMPLATE: ['id', 'tenantId', 'name', 'languageCode', 'category', 'status', 'components'],
  DELIVERY: ['id', 'tenantId', 'contactId', 'contactPhone', 'metaStatus'],
  INTERACTION: ['id', 'tenantId', 'contactPhone', 'direction', 'type'],
  WEBHOOK_EVENT: ['id', 'tenantId', 'eventId', 'eventType', 'payload', 'processed'],
  BLOCKLIST: ['id', 'tenantId', 'phone', 'active'],
  TENANT_WHATSAPP_CONFIG: ['tenantId', 'instanceName'],
};

const REQUIRED_WHATSAPP_RUNTIME_SCHEMA = {
  TENANT: ['id'],
  CONTACT: ['id', 'tenantId', 'phone', 'name', 'optInStatus'],
  CAMPAIGN: ['ID_CAMPANHA', 'templateId', 'status', 'startedAt', 'completedAt'],
  CAMPAIGN_CONTACT: ['campaignId', 'contactId', 'variablesMapping'],
  DELIVERY: ['id', 'status', 'metaStatus', 'campaignId', 'contactId', 'updatedAt'],
  TENANT_WHATSAPP_CONFIG: ['tenantId', 'connectionState'],
};

function columnsFor(db, table) {
  return new Set(db.prepare(`PRAGMA table_info("${table}")`).all().map(column => column.name));
}

function validateRequiredSchema(db, schema) {
  for (const [table, columns] of Object.entries(REQUIRED_SCHEMA)) {
    const existing = columnsFor(db, table);
    if (!existing.size) throw new Error(`Banco incompatível: a tabela ${table} não existe.`);
    const missing = columns.filter(column => !existing.has(column));
    if (missing.length) throw new Error(`Banco incompleto: a tabela ${table} não possui ${missing.join(', ')}. Restaure um backup compatível.`);
  }
  for (const index of REQUIRED_INDEXES) {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name=?").get(index)) {
      throw new Error(`Banco incompleto: o índice ${index} não existe.`);
    }
  }
  for (const trigger of REQUIRED_TRIGGERS) {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name=?").get(trigger)) {
      throw new Error(`Banco incompleto: o gatilho ${trigger} não existe.`);
    }
  }
  for (const [table, columns] of Object.entries(schema)) {
    const existing = columnsFor(db, table);
    if (!existing.size) throw new Error(`Banco incompatível: a tabela ${table} não existe.`);
    const missing = columns.filter(column => !existing.has(column));
    if (missing.length) throw new Error(`Esquema WhatsApp incompleto: ${table} não possui ${missing.join(', ')}.`);
  }
}

export function validateDatabaseSchema(db, schemaVersion = db.prepare('PRAGMA user_version').get().user_version) {
  if (schemaVersion !== SCHEMA_VERSION && schemaVersion !== WHATSAPP_SCHEMA_VERSION) {
    throw new Error(`Versão de esquema ${schemaVersion} não suportada para validação.`);
  }
  validateRequiredSchema(db, schemaVersion === WHATSAPP_SCHEMA_VERSION ? REQUIRED_WHATSAPP_SCHEMA : {});
  const integrity = db.prepare('PRAGMA quick_check').get();
  const result = Object.values(integrity || {})[0];
  if (result !== 'ok') throw new Error('O banco apresentou falha de integridade. Restaure um backup compatível.');
  const issues = db.prepare('PRAGMA foreign_key_check').all();
  if (issues.length) throw new Error('O banco possui violações de chave estrangeira.');
  return true;
}

export function isWhatsAppGatewaySchemaAvailable(db) {
  return Object.entries(REQUIRED_WHATSAPP_RUNTIME_SCHEMA).every(([table, columns]) => {
    const existing = columnsFor(db, table);
    return existing.size > 0 && columns.every(column => existing.has(column));
  });
}

export function insertEmployee(db, nome, especializacao, supervisor = null) {
  const next = Number(db.prepare("SELECT COALESCE((SELECT seq FROM sqlite_sequence WHERE name='FUNCIONARIO'),0)+1 AS id").get().id);
  const responsible = especializacao === 'RESPONSAVEL_DIVULGACAO';
  db.prepare('INSERT INTO FUNCIONARIO(ID_FUNCIONARIO,nome,especializacao,ID_RESPONSAVEL,ID_ATENDENTE) VALUES (?,?,?,?,?)')
    .run(next, nome, especializacao, responsible ? next : null, responsible ? null : next);
  if (responsible) db.prepare('INSERT INTO RESPONSAVEL_DIVULGACAO(ID_RESPONSAVEL,ID_SUPERVISOR) VALUES (?,?)').run(next, supervisor);
  else db.prepare('INSERT INTO ATENDENTE_WHATSAPP(ID_ATENDENTE) VALUES (?)').run(next);
  return next;
}

function migrateLegacy(db, path) {
  const oldTables = ['segments', 'clients', 'materials', 'campaigns', 'deliveries'];
  const missing = oldTables.filter(table => !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table));
  if (missing.length) throw new Error(`Banco antigo incompleto: faltam as tabelas ${missing.join(', ')}.`);
  const old = Object.fromEntries(oldTables.map(table => [table, db.prepare(`SELECT * FROM ${table}`).all()]));
  const stamp = new Date().toISOString().replaceAll(':', '-');
  if (path !== ':memory:') {
    const backup = `${path}.before-mer-${stamp}.sqlite`;
    db.prepare('VACUUM INTO ?').run(backup);
    writeFileSync(`${backup}.json`, JSON.stringify(old, null, 2), { flag: 'wx', mode: 0o600 });
    console.log(`Backup integral antes da migração: ${backup}`);
  }
  transaction(db, () => {
    createSchema(db);
    createIndexes(db);
    createGuards(db);

    const clientIds = new Set();
    for (const client of old.clients) {
      if (clientIds.has(client.id)) fail(409, `O banco antigo possui clientes duplicados com id ${client.id}.`);
      clientIds.add(client.id);
      if (typeof client.name !== 'string' || !client.name.trim()) fail(409, `O cliente antigo ${client.id} não possui nome válido.`);
      if (typeof client.phone !== 'string' || !client.phone.trim()) fail(409, `O cliente antigo ${client.id} não possui telefone válido.`);
      const segment = old.segments.find(item => item.id === client.segment_id);
      if (!segment || typeof segment.name !== 'string' || !segment.name.trim()) fail(409, `O cliente antigo ${client.id} referencia um segmento inexistente.`);
    }

    const campaignIds = new Set();
    for (const campaign of old.campaigns) {
      if (campaignIds.has(campaign.id)) fail(409, `O banco antigo possui campanhas duplicadas com id ${campaign.id}.`);
      campaignIds.add(campaign.id);
      if (typeof campaign.name !== 'string' || !campaign.name.trim() || campaign.name.length > 100) fail(409, `A campanha antiga ${campaign.id} não possui título válido de até 100 caracteres.`);
      const material = old.materials.find(item => item.id === campaign.material_id);
      if (!material || typeof material.message !== 'string' || !material.message.trim() || material.message.length > 4000) fail(409, `A campanha antiga ${campaign.id} não possui mensagem válida de até 4.000 caracteres.`);
      const state = { draft: 'Rascunho', scheduled: 'Agendada', completed: 'Simulada', cancelled: 'Cancelada' }[campaign.status];
      if (!state) fail(409, `A campanha antiga ${campaign.id} possui status desconhecido: ${campaign.status}.`);
      if (state === 'Agendada' && (!campaign.scheduled_at || !Number.isFinite(Date.parse(campaign.scheduled_at)))) fail(409, `A campanha antiga ${campaign.id} está agendada sem data válida.`);
      const recordIds = new Set();
      for (const record of old.deliveries.filter(item => item.campaign_id === campaign.id)) {
        if (recordIds.has(record.client_id)) fail(409, `A campanha antiga ${campaign.id} possui entregas duplicadas para o cliente ${record.client_id}.`);
        recordIds.add(record.client_id);
        if (!old.clients.some(client => client.id === record.client_id)) fail(409, `A campanha antiga ${campaign.id} referencia um cliente inexistente (${record.client_id}).`);
        if (typeof record.simulated_at !== 'string' || !Number.isFinite(Date.parse(record.simulated_at))) fail(409, `A campanha antiga ${campaign.id} possui uma entrega sem data simulada válida.`);
      }
    }

    const responsible = insertEmployee(db, 'Responsável da migração (fictício)', 'RESPONSAVEL_DIVULGACAO');
    const attendant = insertEmployee(db, 'Atendente da migração (fictício)', 'ATENDENTE_WHATSAPP');
    db.prepare('INSERT INTO CANAL_DIVULGACAO(nome,tipo) VALUES (?,?)').run('WhatsApp Business', 'Demonstrativo');
    const mapping = new Map();
    for (const client of old.clients) {
      const cnpj = demoCnpj(client.id);
      mapping.set(client.id, cnpj);
      const segment = old.segments.find(item => item.id === client.segment_id);
      db.prepare('INSERT INTO CLIENTE(CNPJ,razao_social,email,total_gasto) VALUES (?,?,?,0)')
        .run(cnpj, client.name, `cliente-migrado-${client.id}@example.invalid`);
      db.prepare('INSERT INTO PERFIL_CLIENTE(CNPJ_CLIENTE) VALUES (?)').run(cnpj);
      db.prepare('INSERT INTO CLIENTE_TELEFONE(CNPJ_CLIENTE,numero,tipo) VALUES (?,?,?)').run(cnpj, client.phone, 'Móvel');
      db.prepare('INSERT INTO CLIENTE_INTERESSE(CNPJ_CLIENTE,interesse) VALUES (?,?)').run(cnpj, segment.name);
    }
    for (const campaign of old.campaigns) {
      const material = old.materials.find(item => item.id === campaign.material_id);
      const records = old.deliveries.filter(item => item.campaign_id === campaign.id);
      const selected = records.length ? records.map(record => old.clients.find(client => client.id === record.client_id))
        : old.clients.filter(client => client.segment_id === campaign.segment_id && client.active && client.consent);
      if (!selected.length) fail(409, `A campanha antiga ${campaign.id} não possui destinatários elegíveis. Ajuste o banco antigo antes de migrar; o backup foi preservado.`);
      const state = { draft: 'Rascunho', scheduled: 'Agendada', completed: 'Simulada', cancelled: 'Cancelada' }[campaign.status];
      db.prepare('INSERT INTO CAMPANHA(ID_CAMPANHA,ID_RESPONSAVEL,titulo_oferta,texto_mensagem,envio_mensagens,data_agendamento,status) VALUES (?,?,?,?,?,?,?)')
        .run(campaign.id, responsible, campaign.name, material.message, state, campaign.scheduled_at, state === 'Cancelada' ? 'Inativo' : 'Ativo');
      db.prepare('INSERT INTO UTILIZA(ID_CAMPANHA,ID_CANAL) VALUES (?,1)').run(campaign.id);
      for (const client of selected) {
        const record = records.find(item => item.client_id === client.id);
        db.prepare('INSERT INTO RECEBE(CNPJ_CLIENTE,ID_CAMPANHA,data_envio,status_envio) VALUES (?,?,?,?)')
          .run(mapping.get(client.id), campaign.id, record?.simulated_at || null, record ? 'Enviado' : 'Pendente');
        if (record && record.response !== 'pending') {
          db.prepare("INSERT INTO INTERACAO_WHATSAPP(CNPJ_CLIENTE,ID_CAMPANHA,ID_ATENDENTE,data_hora,tipo_interacao,status,origem) VALUES (?,?,?,?,?,?,'Simulacao')")
            .run(mapping.get(client.id), campaign.id, attendant, record.simulated_at, 'Resposta migrada (simulada)', record.response === 'interested' ? 'Interessado' : 'Sem interesse');
        }
      }
      if (records.length) {
        const timestamp = records[0].simulated_at;
        db.prepare("INSERT INTO PUBLICACAO_CANAL(ID_CAMPANHA,ID_CANAL,data_publicacao,horario,conteudo,origem) VALUES (?,1,?,?,?,'Simulacao')")
          .run(campaign.id, timestamp.slice(0, 10), timestamp.slice(11, 19), material.message);
      }
    }
    db.exec('DROP TABLE deliveries; DROP TABLE campaigns; DROP TABLE clients; DROP TABLE materials; DROP TABLE segments;');
    db.exec(`PRAGMA user_version=${SCHEMA_VERSION};`);
  });
  console.log('Migração MER concluída. CNPJs/e-mails gerados são fictícios; gastos iniciados em zero. Campos antigos sem correspondência estão no backup JSON.');
}

function migrateToV3(db) {
  transaction(db, () => {
    const hasColumn = (table, column) => db.prepare(`PRAGMA table_info(${table})`).all().some(item => item.name === column);
    if (!hasColumn('PUBLICACAO_CANAL', 'origem')) {
      db.exec("ALTER TABLE PUBLICACAO_CANAL ADD COLUMN origem VARCHAR(20) NOT NULL DEFAULT 'Manual' CHECK(origem IN ('Manual','Simulacao'));");
    }
    if (!hasColumn('INTERACAO_WHATSAPP', 'origem')) {
      db.exec("ALTER TABLE INTERACAO_WHATSAPP ADD COLUMN origem VARCHAR(20) NOT NULL DEFAULT 'Manual' CHECK(origem IN ('Manual','Simulacao'));");
    }
    db.exec("UPDATE PUBLICACAO_CANAL SET origem='Simulacao' WHERE ID_CAMPANHA IN (SELECT ID_CAMPANHA FROM CAMPANHA WHERE envio_mensagens='Simulada');");
    db.exec("UPDATE INTERACAO_WHATSAPP SET origem='Simulacao' WHERE ID_CAMPANHA IN (SELECT ID_CAMPANHA FROM CAMPANHA WHERE envio_mensagens='Simulada');");
    createIndexes(db);
    createGuards(db);
    db.exec('PRAGMA user_version=3;');
  });
}

function migrateToV4(db) {
  transaction(db, () => {
    const hasColumn = (table, column) => db.prepare(`PRAGMA table_info(${table})`).all().some(item => item.name === column);
    if (!hasColumn('CLIENTE', 'consentimento')) {
      db.exec("ALTER TABLE CLIENTE ADD COLUMN consentimento VARCHAR(20) NOT NULL DEFAULT 'Concedido' CHECK(consentimento IN ('Concedido','Revogado'));");
    }
    createIndexes(db);
    createGuards(db);
    db.exec('PRAGMA user_version=4;');
  });
}

function migrateToV5(db) {
  transaction(db, () => {
    createIndexes(db);
    createGuards(db);
    db.exec(`PRAGMA user_version=${SCHEMA_VERSION};`);
  });
}

export function openDatabase(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
    const legacy = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='clients'").get();
    const current = db.prepare('PRAGMA user_version').get().user_version;
    if (current > MAX_SUPPORTED_SCHEMA_VERSION) throw new Error(`Banco criado por uma versão mais recente do sistema (esquema ${current}).`);
    if (legacy && current !== 0) throw new Error('O banco contém tabelas antigas e um esquema versionado. Faça a conciliação manual antes de iniciar.');
    if (legacy) migrateLegacy(db, path);
    else if (current === 0) {
      transaction(db, () => {
        createSchema(db);
        createIndexes(db);
        createGuards(db);
        db.exec(`PRAGMA user_version=${SCHEMA_VERSION};`);
      });
    } else if (current === 2) { migrateToV3(db); migrateToV4(db); migrateToV5(db); }
    else if (current === 3) { migrateToV4(db); migrateToV5(db); }
    else if (current === 4) migrateToV5(db);
    else if (current === SCHEMA_VERSION) {
      createIndexes(db);
      createGuards(db);
    } else if (current === WHATSAPP_SCHEMA_VERSION) {
      // Validate the completed v6 objects below without reapplying their migration.
    } else {
      throw new Error(`Versão de esquema ${current} não suportada. Atualize o sistema ou restaure um backup compatível.`);
    }
    validateDatabaseSchema(db, db.prepare('PRAGMA user_version').get().user_version);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function seedDatabase(db) {
  if (TABLES.some(table => db.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get())) return;
  transaction(db, () => {
    const supervisor = insertEmployee(db, 'Supervisão comercial (fictícia)', 'RESPONSAVEL_DIVULGACAO');
    const responsible = insertEmployee(db, 'Divulgação de ofertas (fictícia)', 'RESPONSAVEL_DIVULGACAO', supervisor);
    insertEmployee(db, 'Atendimento WhatsApp (fictício)', 'ATENDENTE_WHATSAPP');
    const channel = Number(db.prepare('INSERT INTO CANAL_DIVULGACAO(nome,tipo) VALUES (?,?)').run('WhatsApp Business', 'Demonstrativo').lastInsertRowid);
    db.prepare('INSERT INTO CANAL_DIVULGACAO(nome,tipo) VALUES (?,?)').run('Catálogo digital', 'Demonstrativo');
    const companies = [
      ['Garagem Horizonte (fictícia)', 12500, ['Filtros', 'Freios'], ['WhatsApp', 'Promoções'], ['5531999990001', '553133330001']],
      ['Garagem Via Sul (fictícia)', 5400, ['Filtros'], ['WhatsApp'], ['5531999990002']],
      ['Transportes Aurora (fictícia)', 21000, ['Suspensão'], ['Catálogo'], ['5531999990003']],
    ];
    companies.forEach(([name, total, interests, preferences, phones], index) => {
      const cnpj = demoCnpj(index + 1);
      db.prepare('INSERT INTO CLIENTE(CNPJ,razao_social,nome_fantasia,email,rua,numero,bairro,cidade,cep,total_gasto) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(cnpj, name, name, `garagem-${index + 1}@example.invalid`, 'Rua Demonstrativa', String(index + 1), 'Lindéia', 'Belo Horizonte', '30000000', total);
      db.prepare('INSERT INTO PERFIL_CLIENTE(CNPJ_CLIENTE) VALUES (?)').run(cnpj);
      phones.forEach((phone, i) => db.prepare('INSERT INTO CLIENTE_TELEFONE(CNPJ_CLIENTE,numero,tipo) VALUES (?,?,?)').run(cnpj, phone, i ? 'Fixo' : 'Móvel'));
      interests.forEach(value => db.prepare('INSERT INTO CLIENTE_INTERESSE(CNPJ_CLIENTE,interesse) VALUES (?,?)').run(cnpj, value));
      preferences.forEach(value => db.prepare('INSERT INTO CLIENTE_PREFERENCIA(CNPJ_CLIENTE,preferencia) VALUES (?,?)').run(cnpj, value));
    });
    const campaign = Number(db.prepare("INSERT INTO CAMPANHA(ID_RESPONSAVEL,titulo_oferta,texto_mensagem,envio_mensagens) VALUES (?,?,?,'Rascunho')")
      .run(responsible, 'Semana da manutenção — demonstração', 'Olá, {nome}! Consulte filtros e freios para sua frota na A R Souza Auto Peças. Oferta e mensagem exclusivamente demonstrativas.').lastInsertRowid);
    for (const index of [1, 2]) db.prepare('INSERT INTO RECEBE(CNPJ_CLIENTE,ID_CAMPANHA) VALUES (?,?)').run(demoCnpj(index), campaign);
    db.prepare('INSERT INTO UTILIZA(ID_CAMPANHA,ID_CANAL) VALUES (?,?)').run(campaign, channel);
    db.prepare('INSERT INTO PECA_DIVULGACAO(ID_CAMPANHA,numero_peca,tipo,nome_arquivo,formato) VALUES (?,1,?,?,?)')
      .run(campaign, 'Panfleto demonstrativo', 'oferta-filtros.png', 'PNG');
  });
}

function hydrateClients(db, clients) {
  const hydrated = clients.map(client => ({ ...client, telefones: [], interesses: [], preferencias: [] }));
  const byCnpj = new Map(hydrated.map(client => [client.CNPJ, client]));
  for (const row of db.prepare('SELECT CNPJ_CLIENTE,numero,tipo FROM CLIENTE_TELEFONE ORDER BY CNPJ_CLIENTE,numero').all()) {
    byCnpj.get(row.CNPJ_CLIENTE)?.telefones.push({ numero: row.numero, tipo: row.tipo });
  }
  for (const row of db.prepare('SELECT CNPJ_CLIENTE,interesse FROM CLIENTE_INTERESSE ORDER BY CNPJ_CLIENTE,interesse').all()) {
    byCnpj.get(row.CNPJ_CLIENTE)?.interesses.push(row.interesse);
  }
  for (const row of db.prepare('SELECT CNPJ_CLIENTE,preferencia FROM CLIENTE_PREFERENCIA ORDER BY CNPJ_CLIENTE,preferencia').all()) {
    byCnpj.get(row.CNPJ_CLIENTE)?.preferencias.push(row.preferencia);
  }
  return hydrated;
}

export function listClients(db) {
  return hydrateClients(db, db.prepare('SELECT * FROM CLIENTE ORDER BY razao_social,CNPJ').all());
}

export function queryClients(db, filters, { consentOnly = false } = {}) {
  const where = [];
  const params = [];
  if (filters.interesse) {
    where.push('EXISTS(SELECT 1 FROM CLIENTE_INTERESSE i WHERE i.CNPJ_CLIENTE=c.CNPJ AND lower(i.interesse)=lower(?))');
    params.push(filters.interesse);
  }
  if (filters.preferencia) {
    where.push('EXISTS(SELECT 1 FROM CLIENTE_PREFERENCIA p WHERE p.CNPJ_CLIENTE=c.CNPJ AND lower(p.preferencia)=lower(?))');
    params.push(filters.preferencia);
  }
  if (filters.gasto_min !== null) { where.push('c.total_gasto>=?'); params.push(filters.gasto_min); }
  if (filters.gasto_max !== null) { where.push('c.total_gasto<=?'); params.push(filters.gasto_max); }
  if (consentOnly) where.push("c.consentimento='Concedido'");
  const sql = `SELECT c.* FROM CLIENTE c ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY c.razao_social,c.CNPJ`;
  return hydrateClients(db, db.prepare(sql).all(...params));
}

export function executeCampaign(db, id) {
  return transaction(db, () => {
    const campaign = db.prepare('SELECT * FROM CAMPANHA WHERE ID_CAMPANHA=?').get(id);
    if (!campaign) fail(404, 'Campanha não encontrada.');
    if (campaign.status !== 'Ativo' || !['Rascunho', 'Agendada'].includes(campaign.envio_mensagens)) fail(409, 'Campanha inativa, cancelada ou já simulada.');
    const audience = db.prepare(`SELECT r.CNPJ_CLIENTE,c.consentimento FROM RECEBE r
      JOIN CLIENTE c ON c.CNPJ=r.CNPJ_CLIENTE WHERE r.ID_CAMPANHA=?`).all(id);
    const channels = db.prepare('SELECT ID_CANAL FROM UTILIZA WHERE ID_CAMPANHA=?').all(id);
    if (!audience.length || !channels.length) fail(409, 'A campanha exige pelo menos um cliente e um canal.');
    const eligible = audience.filter(row => row.consentimento === 'Concedido');
    if (!eligible.length) fail(409, 'Todos os destinatários revogaram o consentimento. Ajuste o público antes de simular.');
    const now = new Date().toISOString();
    const markSent = db.prepare("UPDATE RECEBE SET data_envio=?,status_envio='Enviado' WHERE ID_CAMPANHA=? AND CNPJ_CLIENTE=?");
    for (const row of eligible) markSent.run(now, id, row.CNPJ_CLIENTE);
    const insertPublication = db.prepare("INSERT INTO PUBLICACAO_CANAL(ID_CAMPANHA,ID_CANAL,data_publicacao,horario,conteudo,origem) VALUES (?,?,?,?,?,'Simulacao')");
    for (const channel of channels) {
      insertPublication.run(id, channel.ID_CANAL, now.slice(0, 10), now.slice(11, 19), campaign.texto_mensagem);
    }
    db.prepare("UPDATE CAMPANHA SET envio_mensagens='Simulada' WHERE ID_CAMPANHA=?").run(id);
    return eligible.length;
  });
}

export function runScheduled(db, now = new Date().toISOString()) {
  const due = db.prepare("SELECT ID_CAMPANHA FROM CAMPANHA WHERE status='Ativo' AND envio_mensagens='Agendada' AND data_agendamento<=?").all(now);
  let completed = 0;
  for (const campaign of due) {
    try {
      const total = executeCampaign(db, campaign.ID_CAMPANHA);
      completed++;
      console.log(`Campanha ${campaign.ID_CAMPANHA} executada automaticamente para ${total} destinatário(s).`);
    } catch (error) {
      console.error(`Falha na campanha ${campaign.ID_CAMPANHA}; novo processamento na próxima verificação:`, error);
    }
  }
  return completed;
}

