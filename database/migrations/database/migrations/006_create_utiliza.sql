-- Migração 006: Criar tabela UTILIZA (N:M Campanha-Canal)
-- Data: 2026-11-26
-- Descrição: Cria tabela de relacionamento N:M entre Campanha e Canal
-- Necessária para o core (PUBLICACAO_CANAL referencia UTILIZA)
-- Seguro: Verifica existência antes de criar
-- Compatível: MariaDB 10.4.32 (usa procedures para idempotência real)
-- NOTA: Execute especificado o banco de dados na linha de comando

-- Procedure auxiliar para criar tabela se não existir
DELIMITER //
CREATE PROCEDURE IF NOT EXISTS `create_table_if_not_exists`(
    IN p_table VARCHAR(64),
    IN p_definition TEXT
)
BEGIN
    DECLARE table_exists INT DEFAULT 0;
    SELECT COUNT(*) INTO table_exists
    FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = p_table;
    IF table_exists = 0 THEN
        SET @sql = CONCAT('CREATE TABLE `', p_table, '` ', p_definition);
        PREPARE stmt FROM @sql;
        EXECUTE stmt;
        DEALLOCATE PREPARE stmt;
    END IF;
END//

-- Procedure auxiliar para adicionar FK se não existir
CREATE PROCEDURE IF NOT EXISTS `add_fk_if_not_exists`(
    IN p_table VARCHAR(64),
    IN p_fk_name VARCHAR(64),
    IN p_definition TEXT
)
BEGIN
    DECLARE fk_exists INT DEFAULT 0;
    SELECT COUNT(*) INTO fk_exists
    FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = p_table
      AND CONSTRAINT_NAME = p_fk_name
      AND CONSTRAINT_TYPE = 'FOREIGN KEY';
    IF fk_exists = 0 THEN
        SET @sql = CONCAT('ALTER TABLE `', p_table, '` ADD CONSTRAINT ', p_fk_name, ' ', p_definition);
        PREPARE stmt FROM @sql;
        EXECUTE stmt;
        DEALLOCATE PREPARE stmt;
    END IF;
END//
DELIMITER ;

-- 1. Criar tabela UTILIZA (N:M Campanha-Canal)
-- Relacionamento N:M entre CAMPANHA e CANAL_DIVULGACAO
-- CAMPANHA.ID_CAMPANHA é INT, CANAL_DIVULGACAO.ID_CANAL é INT
CALL create_table_if_not_exists('UTILIZA', '(
    `ID_CAMPANHA` INT NOT NULL,
    `ID_CANAL` INT NOT NULL,
    PRIMARY KEY (`ID_CAMPANHA`, `ID_CANAL`),
    INDEX `idx_utiliza_canal` (`ID_CANAL`),
    CONSTRAINT `fk_utiliza_campanha` FOREIGN KEY (`ID_CAMPANHA`)
        REFERENCES `CAMPANHA` (`ID_CAMPANHA`)
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT `fk_utiliza_canal` FOREIGN KEY (`ID_CANAL`)
        REFERENCES `CANAL_DIVULGACAO` (`ID_CANAL`)
        ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci');

-- Verificação
SELECT 'UTILIZA - Tabela criada' AS status;
SHOW CREATE TABLE `UTILIZA`;

-- Limpeza
DROP PROCEDURE IF EXISTS `create_table_if_not_exists`;
DROP PROCEDURE IF EXISTS `add_fk_if_not_exists`;