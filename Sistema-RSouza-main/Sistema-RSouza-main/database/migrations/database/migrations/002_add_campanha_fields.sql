-- Migração 002: Adicionar campos WhatsApp à tabela CAMPANHA
-- Data: 2026-11-26
-- Descrição: Adiciona campos necessários para integração WhatsApp real
-- Nota: templateId terá FK adicionada na migração 005 (após criar WHATSAPP_TEMPLATE)
-- Seguro: Verifica existência da tabela e colunas antes de alterar
-- Compatível: MariaDB 10.4.32 (usa procedures para idempotência real)
-- IMPORTANTE: MariaDB CAMPANHA está vazio (0 registros), então NOT NULL é seguro
-- NOTA: Execute especificado o banco de dados na linha de comando

-- Procedure auxiliar para adicionar coluna se não existir
DELIMITER //
CREATE PROCEDURE IF NOT EXISTS `add_column_if_not_exists`(
    IN p_table VARCHAR(64),
    IN p_column VARCHAR(64),
    IN p_definition TEXT
)
BEGIN
    DECLARE col_exists INT DEFAULT 0;
    SELECT COUNT(*) INTO col_exists
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = p_table
      AND COLUMN_NAME = p_column;
    IF col_exists = 0 THEN
        SET @sql = CONCAT('ALTER TABLE `', p_table, '` ADD COLUMN ', p_definition);
        PREPARE stmt FROM @sql;
        EXECUTE stmt;
        DEALLOCATE PREPARE stmt;
    END IF;
END//

-- Procedure auxiliar para adicionar constraint se não existir
CREATE PROCEDURE IF NOT EXISTS `add_constraint_if_not_exists`(
    IN p_table VARCHAR(64),
    IN p_constraint VARCHAR(64),
    IN p_definition TEXT
)
BEGIN
    DECLARE const_exists INT DEFAULT 0;
    SELECT COUNT(*) INTO const_exists
    FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = p_table
      AND CONSTRAINT_NAME = p_constraint;
    IF const_exists = 0 THEN
        SET @sql = CONCAT('ALTER TABLE `', p_table, '` ADD CONSTRAINT ', p_constraint, ' ', p_definition);
        PREPARE stmt FROM @sql;
        EXECUTE stmt;
        DEALLOCATE PREPARE stmt;
    END IF;
END//
DELIMITER ;

-- 1. Adicionar texto_mensagem (template da mensagem com placeholders)
-- No MariaDB original não existe; no SQLite é TEXT NOT NULL
-- MariaDB CAMPANHA está vazio (0 registros), então NOT NULL é seguro sem DEFAULT
CALL add_column_if_not_exists('CAMPANHA', 'texto_mensagem', '`texto_mensagem` TEXT NOT NULL COMMENT \'Template da mensagem com placeholders (ex: {nome})\' AFTER `titulo_oferta`');

-- 2. Adicionar templateId (FK para WHATSAPP_TEMPLATE) - FK será adicionada na migração 005
CALL add_column_if_not_exists('CAMPANHA', 'templateId', '`templateId` CHAR(36) NULL COMMENT \'FK para WHATSAPP_TEMPLATE.id (template Meta aprovado)\' AFTER `ID_RESPONSAVEL`');

-- 3. Ajustar envio_mensagens: MariaDB tem VARCHAR(50) NULL, SQLite tem NOT NULL DEFAULT 'Rascunho' com CHECK
-- Primeiro, garantir que a coluna existe (já existe no DDL original)
-- Atualizar valores NULL para 'Rascunho' (embora tabela esteja vazia, garante idempotência)
UPDATE `CAMPANHA` SET `envio_mensagens` = 'Rascunho' WHERE `envio_mensagens` IS NULL;

-- Adicionar constraint CHECK para valores válidos
CALL add_constraint_if_not_exists('CAMPANHA', 'chk_campanha_envio_mensagens', 'CHECK (`envio_mensagens` IN (\'Rascunho\',\'Agendada\',\'Simulada\',\'Cancelada\'))');

-- 4. Ajustar data_agendamento: MariaDB tem DATE NULL, SQLite tem DATETIME
-- Adicionar nova coluna DATETIME se não existir, migrar dados, remover antiga
CALL add_column_if_not_exists('CAMPANHA', 'data_agendamento_dt', '`data_agendamento_dt` DATETIME NULL COMMENT \'Data/hora agendada para envio (UTC)\' AFTER `envio_mensagens`');

-- Migrar dados de DATE para DATETIME (se data_agendamento existir e tiver dados)
UPDATE `CAMPANHA` SET `data_agendamento_dt` = `data_agendamento` WHERE `data_agendamento` IS NOT NULL AND `data_agendamento_dt` IS NULL;

-- 5. Adicionar constraint CHECK para data_agendamento quando envio_mensagens = 'Agendada'
CALL add_constraint_if_not_exists('CAMPANHA', 'chk_campanha_agendamento', 'CHECK (`envio_mensagens` <> \'Agendada\' OR `data_agendamento_dt` IS NOT NULL)');

-- 6. Adicionar constraint CHECK para status quando envio_mensagens = 'Cancelada'
CALL add_constraint_if_not_exists('CAMPANHA', 'chk_campanha_cancelada', 'CHECK (`envio_mensagens` <> \'Cancelada\' OR `status` = \'Inativo\')');

-- Verificação pós-migração
SELECT 'CAMPANHA - Campos WhatsApp verificados/adicionados' AS status;
SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, COLUMN_COMMENT
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = 'bd_rsouza_autopecas'
  AND TABLE_NAME = 'CAMPANHA'
  AND COLUMN_NAME IN ('templateId', 'texto_mensagem', 'envio_mensagens', 'data_agendamento', 'data_agendamento_dt');

-- Verificar constraints
SELECT 'Constraints CHECK em CAMPANHA:' AS '';
SELECT CONSTRAINT_NAME, CHECK_CLAUSE
FROM INFORMATION_SCHEMA.CHECK_CONSTRAINTS
WHERE CONSTRAINT_SCHEMA = 'bd_rsouza_autopecas'
  AND CONSTRAINT_NAME LIKE 'chk_campanha%';

-- Limpeza
DROP PROCEDURE IF EXISTS `add_column_if_not_exists`;
DROP PROCEDURE IF EXISTS `add_constraint_if_not_exists`;