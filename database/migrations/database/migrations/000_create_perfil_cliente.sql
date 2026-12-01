-- Migração 000: Criar tabela PERFIL_CLIENTE e ajustar FKs (sem dependência circular)
-- Data: 2026-11-26
-- Descrição: Cria tabela PERFIL_CLIENTE (1:1 com CLIENTE) e atualiza FKs de CLIENTE_INTERESSE e CLIENTE_PREFERENCIA
-- Estratégia: Apenas FK PERFIL_CLIENTE → CLIENTE (ON DELETE CASCADE). Sem FK inversa (evita circular).
-- Aplicação garante 1:1: INSERT CLIENTE → INSERT PERFIL_CLIENTE (mesmo CNPJ) em transação.
-- Seguro: Verifica existência antes de alterar.
-- Compatível: MariaDB 10.4.32 (usa procedures para idempotência real).
-- NOTA: Execute especificado o banco de dados na linha de comando (ex: mysql -h host -u user db_name < 000_create_perfil_cliente.sql)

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

-- Procedure auxiliar para remover FK se existir
CREATE PROCEDURE IF NOT EXISTS `drop_fk_if_exists`(
    IN p_table VARCHAR(64),
    IN p_fk_name VARCHAR(64)
)
BEGIN
    DECLARE fk_exists INT DEFAULT 0;
    SELECT COUNT(*) INTO fk_exists
    FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = p_table
      AND CONSTRAINT_NAME = p_fk_name
      AND CONSTRAINT_TYPE = 'FOREIGN KEY';
    IF fk_exists = 1 THEN
        SET @sql = CONCAT('ALTER TABLE `', p_table, '` DROP FOREIGN KEY ', p_fk_name);
        PREPARE stmt FROM @sql;
        EXECUTE stmt;
        DEALLOCATE PREPARE stmt;
    END IF;
END//
DELIMITER ;

-- ============================================================
-- 1. Criar tabela PERFIL_CLIENTE (1:1 com CLIENTE)
-- FK: PERFIL_CLIENTE.CNPJ_CLIENTE → CLIENTE.CNPJ (ON DELETE CASCADE)
-- NÃO criamos FK inversa CLIENTE → PERFIL_CLIENTE (evita dependência circular)
-- Aplicação insere CLIENTE primeiro, depois PERFIL_CLIENTE na mesma transação
-- ============================================================
CALL create_table_if_not_exists('PERFIL_CLIENTE', '(
    `CNPJ_CLIENTE` VARCHAR(14) PRIMARY KEY NOT NULL,
    `createdAt` DATETIME DEFAULT CURRENT_TIMESTAMP,
    `updatedAt` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT `fk_perfil_cliente` FOREIGN KEY (`CNPJ_CLIENTE`)
        REFERENCES `CLIENTE` (`CNPJ`)
        ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci');

-- Popular PERFIL_CLIENTE com CNPJs existentes de CLIENTE
INSERT IGNORE INTO `PERFIL_CLIENTE` (`CNPJ_CLIENTE`)
SELECT `CNPJ` FROM `CLIENTE`;

-- ============================================================
-- 2. Atualizar FKs de CLIENTE_INTERESSE
-- MariaDB original: FK para CLIENTE(CNPJ)
-- Backend espera: FK para PERFIL_CLIENTE(CNPJ_CLIENTE)
-- ============================================================

-- Remover FK antiga se existir (nome baseado no DDL original: fk_interesse_cliente)
CALL drop_fk_if_exists('CLIENTE_INTERESSE', 'fk_interesse_cliente');

-- Adicionar nova FK para PERFIL_CLIENTE
CALL add_fk_if_not_exists('CLIENTE_INTERESSE', 'fk_interesse_perfil',
    'FOREIGN KEY (`CNPJ_CLIENTE`) REFERENCES `PERFIL_CLIENTE` (`CNPJ_CLIENTE`) ON DELETE CASCADE ON UPDATE CASCADE');

-- ============================================================
-- 3. Atualizar FKs de CLIENTE_PREFERENCIA
-- MariaDB original: FK para CLIENTE(CNPJ)
-- Backend espera: FK para PERFIL_CLIENTE(CNPJ_CLIENTE)
-- ============================================================

-- Remover FK antiga se existir (nome baseado no DDL original: fk_preferencia_cliente)
CALL drop_fk_if_exists('CLIENTE_PREFERENCIA', 'fk_preferencia_cliente');

-- Adicionar nova FK para PERFIL_CLIENTE
CALL add_fk_if_not_exists('CLIENTE_PREFERENCIA', 'fk_preferencia_perfil',
    'FOREIGN KEY (`CNPJ_CLIENTE`) REFERENCES `PERFIL_CLIENTE` (`CNPJ_CLIENTE`) ON DELETE CASCADE ON UPDATE CASCADE');

-- ============================================================
-- 4. NÃO adicionar FK de CLIENTE para PERFIL_CLIENTE
-- Motivo: MariaDB 10.4 não suporta FKs DEFERRABLE INITIALLY DEFERRED
-- A aplicação já insere na ordem correta: CLIENTE → PERFIL_CLIENTE
-- O DELETE CASCADE de CLIENTE → PERFIL_CLIENTE garante limpeza
-- ============================================================

-- Verificação
SELECT 'PERFIL_CLIENTE - Tabela criada e FKs atualizadas (sem circularidade)' AS status;
SHOW CREATE TABLE `PERFIL_CLIENTE`;

SELECT 'FKs em CLIENTE_INTERESSE:' AS '';
SHOW CREATE TABLE `CLIENTE_INTERESSE`;

SELECT 'FKs em CLIENTE_PREFERENCIA:' AS '';
SHOW CREATE TABLE `CLIENTE_PREFERENCIA`;

SELECT 'FKs em CLIENTE (não deve ter FK para PERFIL_CLIENTE):' AS '';
SHOW CREATE TABLE `CLIENTE`;

-- Limpeza
DROP PROCEDURE IF EXISTS `create_table_if_not_exists`;
DROP PROCEDURE IF EXISTS `add_fk_if_not_exists`;
DROP PROCEDURE IF EXISTS `drop_fk_if_exists`;