# Database Migrations - SQLite para MariaDB

## Visão Geral

Este diretório contém os scripts de migração para adaptar o banco MariaDB `bd_rsouza_autopecas` (que atualmente possui apenas o schema original de 12 tabelas) para suportar o backend que atualmente roda em SQLite.

## Visão Geral das Mudanças

### 0. Tabela PERFIL_CLIENTE (Nova - Migração 000)
- Cria tabela `PERFIL_CLIENTE` (1:1 com `CLIENTE`)
- **FK apenas**: `PERFIL_CLIENTE.CNPJ_CLIENTE → CLIENTE.CNPJ` (ON DELETE CASCADE)
- **SEM FK inversa** `CLIENTE → PERFIL_CLIENTE` (evita dependência circular - MariaDB 10.4 não suporta DEFERRABLE)
- Atualiza FKs de `CLIENTE_INTERESSE` e `CLIENTE_PREFERENCIA` para referenciar `PERFIL_CLIENTE` em vez de `CLIENTE` diretamente
- Aplicação garante 1:1 via ordem de INSERT: `CLIENTE` primeiro → `PERFIL_CLIENTE` (mesmo CNPJ) na mesma transação
- DELETE em `CLIENTE` faz CASCADE para `PERFIL_CLIENTE` e tabelas relacionadas

### 1. Colunas LGPD em `CLIENTE` (Migração 001)
- `consentimento` - Status do consentimento LGPD ('Concedido'/'Revogado')
- `consentimento_atualizado_em` - Timestamp da última alteração do consentimento
- `anonimizado_em` - Timestamp da anonimização (LGPD Art. 18)

### 2. Campos WhatsApp em `CAMPANHA` (Migração 002)
- `templateId` - FK para `WHATSAPP_TEMPLATE` (templates Meta aprovados) - **FK adicionada na migração 005**
- `texto_mensagem` - Template da mensagem com placeholders (ex: `{nome}`) - **NOT NULL**, MariaDB CAMPANHA vazio (0 registros) → seguro
- `envio_mensagens` - Status de execução: 'Rascunho', 'Agendada', 'Simulada', 'Cancelada' (com CHECK constraint)
- `data_agendamento_dt` - Data/hora agendada para envio (DATETIME, substitui DATE original)
- Constraints CHECK para validação de estado da campanha

### 3. Campo `origem` em Tabelas de Auditoria (Migração 003)
- `PUBLICACAO_CANAL.origem` - 'Manual' | 'Simulacao' (com CHECK constraint)
- `INTERACAO_WHATSAPP.origem` - 'Manual' | 'Simulacao' (com CHECK constraint)
- Atualização automática de registros existentes baseada em `CAMPANHA.envio_mensagens = 'Simulada'`

### 4. Tabela FUNCIONARIO (Migração 004)
- Criação completa com adaptações para MariaDB (sem FKs DEFERRABLE)
- **Estratégia para especialização total/disjunta:**
  - FK apenas de `RESPONSAVEL_DIVULGACAO.ID_RESPONSAVEL` → `FUNCIONARIO.ID_FUNCIONARIO`
  - FK apenas de `ATENDENTE_WHATSAPP.ID_ATENDENTE` → `FUNCIONARIO.ID_FUNCIONARIO`
  - Triggers `BEFORE INSERT/UPDATE` em `FUNCIONARIO` validam especialização exclusiva
  - Triggers `BEFORE INSERT` em `RESPONSAVEL_DIVULGACAO`/`ATENDENTE_WHATSAPP` validam especialização correspondente
  - Trigger `BEFORE UPDATE` em `RESPONSAVEL_DIVULGACAO` evita ciclos de supervisão (loop WHILE, sem RECURSIVE CTE)
- **Compatibilidade MariaDB 10.4.32:**
  - Sem `DEFERRABLE INITIALLY DEFERRED` (não suportado)
  - Sem `WITH RECURSIVE` em triggers (não suportado)
  - Sem `BEFORE UPDATE OF column_name` (não suportado)

### 5. Tabelas WhatsApp Real + Suporte (Migração 005)
**Tabelas de suporte (criadas primeiro):**
- `TENANT` - Tenants para multi-tenancy WhatsApp (referenciada por todas)
- `CONTACT` - Contatos WhatsApp (diferente de `CLIENTE` do core)
- `CAMPAIGN` - Campanhas WhatsApp Real (UUID, separada de `CAMPANHA` do core que usa INT)

**Tabelas principais:**
- `WHATSAPP_TEMPLATE` - Templates aprovados pela Meta
- `DELIVERY` - Rastreamento de envios reais (FKs: CAMPAIGN, CONTACT, WHATSAPP_TEMPLATE, TENANT)
- `INTERACTION` - Mensagens inbound/outbound (FKs: CAMPAIGN, DELIVERY, CONTACT, TENANT)
- `WEBHOOK_EVENT` - Idempotência de webhooks (FK: TENANT)
- `BLOCKLIST` - Lista de bloqueio/opt-out (FK: TENANT)
- `TENANT_WHATSAPP_CONFIG` - Configuração WhatsApp por tenant (FK: TENANT)

**Tabela de ligação:**
- `CAMPAIGN_CONTACT` - N:M entre CAMPAIGN e CONTACT

**Ajuste cross-migração:**
- Adiciona FK `CAMPANHA.templateId` → `WHATSAPP_TEMPLATE.id` (após WHATSAPP_TEMPLATE existir)

### 6. Tabela UTILIZA (Migração 006)
- Relacionamento N:M entre `CAMPANHA` (core) e `CANAL_DIVULGACAO`
- Necessária para `PUBLICACAO_CANAL` (FK composta para UTILIZA)

### 7. Verificação CAMPAIGN_CONTACT (Migração 007)
- Apenas verificação (tabela criada na migração 005)

---

## Como Executar

### Ordem Obrigatória (baseada em dependências de FK):

```bash
# 1. Verificar conexão
node server/test-mysql-connection.js

# 2. BACKUP COMPLETO OBRIGATÓRIO (DDL faz COMMIT implícito - sem rollback transacional)
mysqldump -u root -p bd_rsouza_autopecas > backup_pre_migration_$(date +%F_%H-%M-%S).sql

# 3. Executar migrações EM ORDEM (cada arquivo separadamente)
# Opção A: MySQL CLI
mysql -u root -p bd_rsouza_autopecas < database/migrations/000_create_perfil_cliente.sql
mysql -u root -p bd_rsouza_autopecas < database/migrations/001_add_lgpd_columns.sql
mysql -u root -p bd_rsouza_autopecas < database/migrations/002_add_campanha_fields.sql
mysql -u root -p bd_rsouza_autopecas < database/migrations/003_add_origem_columns.sql
mysql -u root -p bd_rsouza_autopecas < database/migrations/004_create_funcionario.sql
mysql -u root -p bd_rsouza_autopecas < database/migrations/005_create_whatsapp_tables.sql
mysql -u root -p bd_rsouza_autopecas < database/migrations/006_create_utiliza.sql
mysql -u root -p bd_rsouza_autopecas < database/migrations/007_verify_campaign_contact.sql

# Opção B: Qualquer cliente SQL (Workbench, DBeaver, etc.)
# Abra cada arquivo .sql e execute como batch na ordem acima

# 4. Verificar após cada migração
# DESCRIBE tabela; SHOW CREATE TABLE tabela; SELECT COUNT(*) FROM tabela;
```

### Verificação Pós-Migração

```bash
# Verificar estrutura principal
mysql -u root -p bd_rsouza_autopecas -e "DESCRIBE CLIENTE;"
mysql -u root -p bd_rsouza_autopecas -e "DESCRIBE CAMPANHA;"
mysql -u root -p bd_rsouza_autopecas -e "DESCRIBE PUBLICACAO_CANAL;"
mysql -u root -p bd_rsouza_autopecas -e "DESCRIBE INTERACAO_WHATSAPP;"
mysql -u root -p bd_rsouza_autopecas -e "DESCRIBE FUNCIONARIO;"
mysql -u root -p bd_rsouza_autopecas -e "DESCRIBE PERFIL_CLIENTE;"
mysql -u root -p bd_rsouza_autopecas -e "DESCRIBE UTILIZA;"

# Verificar FKs críticas
mysql -u root -p bd_rsouza_autopecas -e "
SELECT k.CONSTRAINT_NAME, k.TABLE_NAME, k.COLUMN_NAME, k.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME
FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE k
WHERE k.TABLE_SCHEMA = 'bd_rsouza_autopecas'
  AND k.TABLE_NAME IN ('CLIENTE_INTERESSE','CLIENTE_PREFERENCIA')
  AND k.REFERENCED_TABLE_NAME = 'PERFIL_CLIENTE';
"

# Verificar que NÃO existe FK CLIENTE → PERFIL_CLIENTE
mysql -u root -p bd_rsouza_autopecas -e "SHOW CREATE TABLE CLIENTE;"

# Verificar tabelas WhatsApp
mysql -u root -p bd_rsouza_autopecas -e "SHOW TABLES LIKE 'WHATSAPP_TEMPLATE';"
mysql -u root -p bd_rsouza_autopecas -e "SHOW TABLES LIKE 'DELIVERY';"
mysql -u root -p bd_rsouza_autopecas -e "SHOW TABLES LIKE 'INTERACTION';"
mysql -u root -p bd_rsouza_autopecas -e "SHOW TABLES LIKE 'WEBHOOK_EVENT';"
mysql -u root -p bd_rsouza_autopecas -e "SHOW TABLES LIKE 'BLOCKLIST';"
mysql -u root -p bd_rsouza_autopecas -e "SHOW TABLES LIKE 'TENANT_WHATSAPP_CONFIG';"
mysql -u root -p bd_rsouza_autopecas -e "SHOW TABLES LIKE 'CAMPAIGN';"
mysql -u root -p bd_rsouza_autopecas -e "SHOW TABLES LIKE 'CONTACT';"
mysql -u root -p bd_rsouza_autopecas -e "SHOW TABLES LIKE 'CAMPAIGN_CONTACT';"
mysql -u root -p bd_rsouza_autopecas -e "SHOW TABLES LIKE 'TENANT';"

# Verificar FK CAMPANHA.templateId
mysql -u root -p bd_rsouza_autopecas -e "
SELECT CONSTRAINT_NAME, TABLE_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
WHERE TABLE_SCHEMA = 'bd_rsouza_autopecas'
  AND TABLE_NAME = 'CAMPANHA'
  AND REFERENCED_TABLE_NAME = 'WHATSAPP_TEMPLATE';
"

# Rodar testes
npm test
```

---

## Rollback

Cada script de migração inclui verificações via procedures (`IF NOT EXISTS`) para ser idempotente. Para rollback, **restaure o backup completo** (mysqldump ou cópia física dos arquivos de dados). DDL no MariaDB faz COMMIT implícito - não há rollback transacional parcial.

---

## Referências

- DDL Original MariaDB: `bd_rsouza_autopecas.sql` (12 tabelas)
- SQLite Atual: `data/rsouza.sqlite` (22 tabelas incluindo WhatsApp Real)
- Schema Backend: `server/database.js` (define tabelas esperadas)
- Código WhatsApp Real: `server/services/campaign-executor-real.js`, `server/routes/whatsapp-gateway.js`, `server/routes/whatsapp-webhook.js`
- Migração WhatsApp SQLite: `server/migrate-whatsapp.ts`

---

## Pontos de Atenção / Decisões de Projeto

### 1. Duas tabelas de Campanha
- `CAMPANHA` (core, INT PK) - usada pelo sistema principal (app.js, database.js)
- `CAMPAIGN` (WhatsApp Real, CHAR(36) PK) - usada pelo executor real (campaign-executor-real.js, whatsapp-gateway.js)
- **Não são a mesma tabela** - sistemas separados que coexistem

### 2. CONTACT vs CLIENTE
- `CLIENTE` (core, CNPJ PK) - clientes do negócio auto peças
- `CONTACT` (WhatsApp Real, CHAR(36) PK) - contatos de WhatsApp para envio real
- **Não equivalem** - schemas e propósitos diferentes

### 3. TENANT
- Tabela mínima para satisfazer FKs das tabelas WhatsApp Real
- Sistema atualmente single-tenant (`default`), mas estrutura preparada para multi-tenancy

### 4. FKs DEFERRABLE do SQLite
- MariaDB não suporta `DEFERRABLE INITIALLY DEFERRED`
- **Solução PERFIL_CLIENTE**: FK apenas `PERFIL_CLIENTE → CLIENTE` (ON DELETE CASCADE). Aplicação insere `CLIENTE` primeiro, depois `PERFIL_CLIENTE` na mesma transação.
- **Solução FUNCIONARIO**: FKs apenas `RESPONSAVEL_DIVULGACAO → FUNCIONARIO` e `ATENDENTE_WHATSAPP → FUNCIONARIO` + triggers de validação

### 5. Idempotência no MariaDB 10.4
- `ADD COLUMN IF NOT EXISTS` não suportado antes do MariaDB 10.5
- Solução: Procedures `add_column_if_not_exists`, `create_table_if_not_exists`, `add_fk_if_not_exists`, `drop_fk_if_exists`

### 6. Triggers MariaDB 10.4
- Sem `WITH RECURSIVE` em triggers → uso de loop WHILE para detecção de ciclos
- Sem `BEFORE UPDATE OF column_name` → uso de `BEFORE UPDATE` com comparação `NEW.col <> OLD.col`

### 7. Backup e Recuperação (CRÍTICO)
- **DDL no MariaDB faz COMMIT implícito** → não é possível reverter múltiplas migrações em uma transação
- **Backup completo OBRIGATÓRIO antes de começar**: `mysqldump -u root -p bd_rsouza_autopecas > backup_pre_migration_$(date +%F_%H-%M-%S).sql`
- Execute cada migração separadamente com verificação após cada uma
- Se uma falhar: pare, analise, restaure backup se necessário, corrija e reexecute apenas a que falhou
- Restauração: `mysql -u root -p bd_rsouza_autopecas < backup_pre_migration_*.sql`