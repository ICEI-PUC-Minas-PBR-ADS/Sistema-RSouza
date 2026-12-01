-- Migração 003: Adicionar coluna 'origem' em tabelas de auditoria
-- Data: 2026-11-26
-- Descrição: Adiciona campo 'origem' para distinguir registros manuais de simulados
-- Seguro: Verifica existência da tabela e coluna antes de alterar
-- Compatível: MariaDB 10.4.32 (usa procedures para idempotência real)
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

-- 1. PUBLICACAO_CANAL - Adicionar coluna origem
-- Valores permitidos: 'Manual', 'Simulacao'
-- No MariaDB original não existe; no SQLite é VARCHAR(20) NOT NULL DEFAULT 'Manual' CHECK(origem IN ('Manual','Simulacao'))
CALL add_column_if_not_exists('PUBLICACAO_CANAL', 'origem', '`origem` VARCHAR(20) NOT NULL DEFAULT \'Manual\' COMMENT \'Origem do registro: Manual | Simulacao\' AFTER `conteudo`');

CALL add_constraint_if_not_exists('PUBLICACAO_CANAL', 'chk_publicacao_origem', 'CHECK (`origem` IN (\'Manual\',\'Simulacao\'))');

-- Atualizar registros existentes baseados em campanhas simuladas
UPDATE `PUBLICACAO_CANAL` pc
JOIN `CAMPANHA` c ON c.`ID_CAMPANHA` = pc.`ID_CAMPANHA`
SET pc.`origem` = 'Simulacao'
WHERE c.`envio_mensagens` = 'Simulada' AND pc.`origem` = 'Manual';

-- Verificação
SELECT 'PUBLICACAO_CANAL - Coluna origem verificada/adicionada' AS status;
SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, COLUMN_COMMENT
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = 'bd_rsouza_autopecas'
  AND TABLE_NAME = 'PUBLICACAO_CANAL'
  AND COLUMN_NAME = 'origem';

-- 2. INTERACAO_WHATSAPP - Adicionar coluna origem
-- Valores permitidos: 'Manual', 'Simulacao'
-- No MariaDB original não existe; no SQLite é VARCHAR(20) NOT NULL DEFAULT 'Manual' CHECK(origem IN ('Manual','Simulacao'))
-- Nota: MariaDB original tem ID_ATENDENTE NULL, SQLite tem NOT NULL
CALL add_column_if_not_exists('INTERACAO_WHATSAPP', 'origem', '`origem` VARCHAR(20) NOT NULL DEFAULT \'Manual\' COMMENT \'Origem da interação: Manual | Simulacao\' AFTER `status`');

CALL add_constraint_if_not_exists('INTERACAO_WHATSAPP', 'chk_interacao_origem', 'CHECK (`origem` IN (\'Manual\',\'Simulacao\'))');

-- Atualizar registros existentes baseados em campanhas simuladas
UPDATE `INTERACAO_WHATSAPP` iw
JOIN `CAMPANHA` c ON c.`ID_CAMPANHA` = iw.`ID_CAMPANHA`
SET iw.`origem` = 'Simulacao'
WHERE c.`envio_mensagens` = 'Simulada' AND iw.`origem` = 'Manual';

-- Verificação
SELECT 'INTERACAO_WHATSAPP - Coluna origem verificada/adicionada' AS status;
SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, COLUMN_COMMENT
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = 'bd_rsouza_autopecas'
  AND TABLE_NAME = 'INTERACAO_WHATSAPP'
  AND COLUMN_NAME = 'origem';

-- Limpeza
DROP PROCEDURE IF EXISTS `add_column_if_not_exists`;
DROP PROCEDURE IF EXISTS `add_constraint_if_not_exists`;