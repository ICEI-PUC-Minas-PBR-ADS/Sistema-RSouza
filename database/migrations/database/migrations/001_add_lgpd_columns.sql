-- Migração 001: Adicionar colunas LGPD à tabela CLIENTE
-- Data: 2026-11-26
-- Descrição: Adiciona colunas LGPD à tabela CLIENTE para conformidade com Lei 13.709/2018
-- Seguro: Verifica existência da tabela e colunas antes de alterar
-- Compatível: MariaDB 10.4.32 (usa procedures para idempotência real)
-- NOTA: MariaDB original não tem total_gasto; colunas adicionadas no final
-- NOTA: Execute especificado o banco de dados na linha de comando

-- Procedure auxiliar para adicionar coluna se não existir (MariaDB 10.4 não suporta ADD COLUMN IF NOT EXISTS)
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
DELIMITER ;

-- 1. Adicionar coluna consentimento (LGPD)
-- Status do consentimento: 'Concedido' | 'Revogado'
-- Default 'Concedido' para compatibilidade com dados existentes
CALL add_column_if_not_exists('CLIENTE', 'consentimento', '`consentimento` VARCHAR(20) NOT NULL DEFAULT \'Concedido\' COMMENT \'Status do consentimento LGPD: Concedido/Revogado\'');

-- 2. Adicionar coluna consentimento_atualizado_em
CALL add_column_if_not_exists('CLIENTE', 'consentimento_atualizado_em', '`consentimento_atualizado_em` DATETIME NULL COMMENT \'Timestamp da última alteração do consentimento (LGPD Art. 18)\'');

-- 3. Adicionar coluna anonimizado_em
CALL add_column_if_not_exists('CLIENTE', 'anonimizado_em', '`anonimizado_em` DATETIME NULL COMMENT \'Timestamp da anonimização do titular (LGPD Art. 18)\'');

-- Verificação pós-migração
SELECT 'CLIENTE - Colunas LGPD verificadas/adicionadas' AS status;
SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, COLUMN_COMMENT
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = 'bd_rsouza_autopecas'
  AND TABLE_NAME = 'CLIENTE'
  AND COLUMN_NAME IN ('consentimento', 'consentimento_atualizado_em', 'anonimizado_em');

-- Limpeza
DROP PROCEDURE IF EXISTS `add_column_if_not_exists`;