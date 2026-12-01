-- Script Master de Migração: SQLite → MariaDB
-- Data: 2026-11-26
-- Execute cada arquivo individualmente em ordem (SOURCE não é portável entre clientes SQL)
-- Ordem baseada em dependências reais de FK:
--   000_create_perfil_cliente.sql  (PERFIL_CLIENTE - necessário para CLIENTE_INTERESSE/PREFERENCIA)
--   001_add_lgpd_columns.sql       (CLIENTE - colunas LGPD)
--   002_add_campanha_fields.sql    (CAMPANHA - campos WhatsApp, sem FK templateId ainda)
--   003_add_origem_columns.sql     (PUBLICACAO_CANAL, INTERACAO_WHATSAPP - coluna origem)
--   004_create_funcionario.sql     (FUNCIONARIO - depende de RESPONSAVEL_DIVULGACAO, ATENDENTE_WHATSAPP)
--   005_create_whatsapp_tables.sql (TENANT, CONTACT, CAMPAIGN, WHATSAPP_TEMPLATE, DELIVERY, INTERACTION, WEBHOOK_EVENT, BLOCKLIST, TENANT_WHATSAPP_CONFIG, CAMPAIGN_CONTACT + FK CAMPANHA.templateId)
--   006_create_utiliza.sql         (UTILIZA - N:M Campanha-Canal, depende de CAMPANHA, CANAL_DIVULGACAO)
--   007_verify_campaign_contact.sql (Verificação apenas)

-- ============================================================
-- INSTRUÇÕES DE EXECUÇÃO
-- ============================================================
-- Opção 1: MySQL CLI (suporta SOURCE)
--   mysql -u root -p bd_rsouza_autopecas
--   SOURCE database/migrations/000_create_perfil_cliente.sql;
--   SOURCE database/migrations/001_add_lgpd_columns.sql;
--   ... (demais em ordem)
--
-- Opção 2: Qualquer cliente (MySQL Workbench, DBeaver, node-mysql, etc.)
--   Execute cada arquivo separadamente na ordem acima
--   Copie o conteúdo de cada .sql e execute como batch
--
-- Opção 3: Linha de comando (Linux/Mac/Git Bash)
--   for f in database/migrations/00*.sql; do mysql -u root -p bd_rsouza_autopecas < "$f"; done
--
-- Opção 4: PowerShell
--   Get-ChildItem database/migrations/00*.sql | Sort-Object Name | ForEach-Object { mysql -u root -p bd_rsouza_autopecas < $_.FullName }
--
-- IMPORTANTE: Execute em ordem! As dependências de FK exigem que tabelas referenciadas existam primeiro.

-- ============================================================
-- DEPENDÊNCIAS ENTRE MIGRAÇÕES
-- ============================================================
-- 000_create_perfil_cliente.sql
--   └── Cria PERFIL_CLIENTE (referenciada por CLIENTE_INTERESSE, CLIENTE_PREFERENCIA no código SQLite)
--       └── Requer: CLIENTE (já existe no MariaDB original)
--       └── FK: PERFIL_CLIENTE → CLIENTE (ON DELETE CASCADE). Sem FK inversa.
--
-- 001_add_lgpd_columns.sql
--   └── Adiciona colunas em CLIENTE
--       └── Requer: CLIENTE (já existe)
--
-- 002_add_campanha_fields.sql
--   └── Adiciona colunas em CAMPANHA (texto_mensagem, templateId, etc.)
--       └── Requer: CAMPANHA (já existe)
--       └── FK templateId → WHATSAPP_TEMPLATE será adicionada na 005
--
-- 003_add_origem_columns.sql
--   └── Adiciona coluna origem em PUBLICACAO_CANAL e INTERACAO_WHATSAPP
--       └── Requer: PUBLICACAO_CANAL, INTERACAO_WHATSAPP (já existem)
--       └── Atualiza registros baseados em CAMPANHA.envio_mensagens
--
-- 004_create_funcionario.sql
--   └── Cria FUNCIONARIO + FKs RESPONSAVEL_DIVULGACAO/ATENDENTE_WHATSAPP → FUNCIONARIO + triggers
--       └── Requer: RESPONSAVEL_DIVULGACAO, ATENDENTE_WHATSAPP (já existem no MariaDB original)
--
-- 005_create_whatsapp_tables.sql
--   └── Cria: TENANT → CONTACT → CAMPAIGN → WHATSAPP_TEMPLATE → DELIVERY → INTERACTION → WEBHOOK_EVENT → BLOCKLIST → TENANT_WHATSAPP_CONFIG → CAMPAIGN_CONTACT
--       └── Adiciona FK CAMPANHA.templateId → WHATSAPP_TEMPLATE.id
--       └── Requer: CAMPANHA (já existe, para FK templateId)
--
-- 006_create_utiliza.sql
--   └── Cria UTILIZA (N:M CAMPANHA-CANAL_DIVULGACAO)
--       └── Requer: CAMPANHA, CANAL_DIVULGACAO (já existem)
--       └── PUBLICACAO_CANAL já tem FK para UTILIZA (precisa que UTILIZA exista)
--
-- 007_verify_campaign_contact.sql
--   └── Apenas verificação (tabela criada na 005)

-- ============================================================
-- BACKUP E RECUPERAÇÃO (OBRIGATÓRIO ANTES DE EXECUTAR)
-- ============================================================
-- DDL no MariaDB faz COMMIT implícito → NÃO é possível reverter tudo em uma transação única.
-- Cada arquivo deve ser executado separadamente com verificação pós-cada-um.
--
-- 1. BACKUP COMPLETO ANTES DE COMEÇAR:
--    mysqldump -u root -p bd_rsouza_autopecas > backup_pre_migration_$(date +%F_%H-%M-%S).sql
--    OU: mysql -u root -p bd_rsouza_autopecas -e "SELECT * INTO OUTFILE '/tmp/backup_pre.sql' FROM ..."
--    OU: Copia física dos arquivos de dados (parar servidor, copiar /var/lib/mysql/bd_rsouza_autopecas)
--
-- 2. VERIFICAÇÃO APÓS CADA ARQUIVO:
--    - Verificar se tabelas/colunas foram criadas: DESCRIBE tabela;
--    - Verificar FKs: SHOW CREATE TABLE tabela;
--    - Verificar contagem de registros: SELECT COUNT(*) FROM tabela;
--    - Rodar testes: npm test (após migrações 000-004 que afetam core)
--
-- 3. SE UMA MIGRAÇÃO FALHAR:
--    - NÃO continue para a próxima
--    - Analise o erro
--    - Se necessário, restaure o backup: mysql -u root -p bd_rsouza_autopecas < backup_pre_migration_*.sql
--    - Corrija o script e reexecute apenas o que falhou
--
-- 4. RESTAURAÇÃO EM CASO DE INCONSISTÊNCIA:
--    - Pare a aplicação
--    - Restaure o backup completo (mysqldump ou cópia física)
--    - Verifique integridade: mysqlcheck -u root -p bd_rsouza_autopecas
--    - Reinicie a aplicação

-- ============================================================
-- TABELA DE CONTROLE DE MIGRAÇÕES (opcional, para rastreamento)
-- ============================================================
CREATE TABLE IF NOT EXISTS `migrations` (
    `id` INT AUTO_INCREMENT PRIMARY KEY,
    `migration_name` VARCHAR(255) NOT NULL,
    `executed_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
    `checksum` VARCHAR(64),
    UNIQUE KEY `uk_migration_name` (`migration_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- ============================================================
-- VERIFICAÇÃO PRÉ-EXECUÇÃO (execute antes de começar)
-- ============================================================
SELECT '=== VERIFICAÇÃO PRÉ-MIGRAÇÃO ===' AS '';

SELECT 'Tabelas atuais no banco:' AS '';
SELECT TABLE_NAME
FROM INFORMATION_SCHEMA.TABLES
WHERE TABLE_SCHEMA = 'bd_rsouza_autopecas'
ORDER BY TABLE_NAME;

SELECT 'Versão do MariaDB:' AS '';
SELECT VERSION();

SELECT 'Registros em CAMPANHA (deve ser 0):' AS '';
SELECT COUNT(*) as total FROM `CAMPANHA`;

SELECT 'Registros em CLIENTE:' AS '';
SELECT COUNT(*) as total FROM `CLIENTE`;

-- ============================================================
-- VERIFICAÇÃO PÓS-MIGRAÇÃO (execute após todas as migrações)
-- ============================================================
-- SELECT '=== VERIFICAÇÃO PÓS-MIGRAÇÃO ===' AS '';
--
-- SELECT 'Tabelas no banco:' AS '';
-- SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = 'bd_rsouza_autopecas' ORDER BY TABLE_NAME;
--
-- SELECT 'Colunas LGPD em CLIENTE:' AS '';
-- SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = 'bd_rsouza_autopecas' AND TABLE_NAME = 'CLIENTE' AND COLUMN_NAME IN ('consentimento', 'consentimento_atualizado_em', 'anonimizado_em');
--
-- SELECT 'Campos WhatsApp em CAMPANHA:' AS '';
-- SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = 'bd_rsouza_autopecas' AND TABLE_NAME = 'CAMPANHA' AND COLUMN_NAME IN ('templateId', 'texto_mensagem', 'envio_mensagens', 'data_agendamento_dt');
--
-- SELECT 'FK CAMPANHA.templateId:' AS '';
-- SELECT CONSTRAINT_NAME, TABLE_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = 'bd_rsouza_autopecas' AND TABLE_NAME = 'CAMPANHA' AND REFERENCED_TABLE_NAME = 'WHATSAPP_TEMPLATE';
--
-- SELECT 'Coluna origem em PUBLICACAO_CANAL:' AS '';
-- SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = 'bd_rsouza_autopecas' AND TABLE_NAME = 'PUBLICACAO_CANAL' AND COLUMN_NAME = 'origem';
--
-- SELECT 'Coluna origem em INTERACAO_WHATSAPP:' AS '';
-- SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = 'bd_rsouza_autopecas' AND TABLE_NAME = 'INTERACAO_WHATSAPP' AND COLUMN_NAME = 'origem';
--
-- SELECT 'Tabela FUNCIONARIO:' AS '';
-- SHOW CREATE TABLE `FUNCIONARIO`;
--
-- SELECT 'Tabela PERFIL_CLIENTE (sem FK inversa):' AS '';
-- SHOW CREATE TABLE `PERFIL_CLIENTE`;
--
-- SELECT 'FKs CLIENTE_INTERESSE/PREFERENCIA → PERFIL_CLIENTE:' AS '';
-- SELECT k.CONSTRAINT_NAME, k.TABLE_NAME, k.COLUMN_NAME, k.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME
-- FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE k
-- WHERE k.TABLE_SCHEMA = 'bd_rsouza_autopecas'
--   AND k.TABLE_NAME IN ('CLIENTE_INTERESSE','CLIENTE_PREFERENCIA')
--   AND k.REFERENCED_TABLE_NAME = 'PERFIL_CLIENTE';
--
-- SELECT 'Tabela UTILIZA:' AS '';
-- SHOW CREATE TABLE `UTILIZA`;
--
-- SELECT 'Tabelas WhatsApp:' AS '';
-- SHOW TABLES LIKE 'TENANT';
-- SHOW TABLES LIKE 'CONTACT';
-- SHOW TABLES LIKE 'CAMPAIGN';
-- SHOW TABLES LIKE 'WHATSAPP_TEMPLATE';
-- SHOW TABLES LIKE 'DELIVERY';
-- SHOW TABLES LIKE 'INTERACTION';
-- SHOW TABLES LIKE 'WEBHOOK_EVENT';
-- SHOW TABLES LIKE 'BLOCKLIST';
-- SHOW TABLES LIKE 'TENANT_WHATSAPP_CONFIG';
-- SHOW TABLES LIKE 'CAMPAIGN_CONTACT';
--
-- SELECT 'Migrações registradas:' AS '';
-- SELECT * FROM `migrations` ORDER BY `executed_at`;

SELECT '=== FIM DO SCRIPT MASTER ===' AS '';
SELECT 'Execute cada arquivo de migração (000 a 006) em ordem.' AS '';
SELECT 'O arquivo 007 é apenas verificação.' AS '';
SELECT '' AS '';
SELECT '⚠️  LEMBRE-SE: Faça backup completo ANTES de executar qualquer migração!' AS '';
SELECT '⚠️  DDL faz COMMIT implícito - não há rollback transacional completo!' AS '';