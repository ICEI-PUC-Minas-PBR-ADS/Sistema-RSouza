-- Migração 007: Verificar tabela CAMPAIGN_CONTACT
-- Data: 2026-11-26
-- Descrição: A tabela CAMPAIGN_CONTACT é criada na migração 005 (create_whatsapp_tables.sql)
-- Este script apenas verifica se a tabela existe e sua estrutura está correta.
-- NÃO cria a tabela novamente (evita duplicidade com migração 005).
-- NOTA: Execute especificado o banco de dados na linha de comando

-- Verificação da tabela CAMPAIGN_CONTACT
SELECT 'CAMPAIGN_CONTACT - Verificação da tabela criada na migração 005' AS status;

-- Verificar se tabela existe
SELECT
    CASE
        WHEN EXISTS (
            SELECT 1 FROM INFORMATION_SCHEMA.TABLES
            WHERE TABLE_SCHEMA = 'bd_rsouza_autopecas'
              AND TABLE_NAME = 'CAMPAIGN_CONTACT'
        ) THEN 'EXISTE'
        ELSE 'NÃO EXISTE - Verifique se migração 005 foi executada'
    END AS tabela_status;

-- Se existe, mostrar estrutura
SHOW CREATE TABLE `CAMPAIGN_CONTACT`;

-- Verificar FKs
SELECT
    CONSTRAINT_NAME,
    TABLE_NAME,
    COLUMN_NAME,
    REFERENCED_TABLE_NAME,
    REFERENCED_COLUMN_NAME
FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
WHERE TABLE_SCHEMA = 'bd_rsouza_autopecas'
  AND TABLE_NAME = 'CAMPAIGN_CONTACT'
  AND REFERENCED_TABLE_NAME IS NOT NULL;