-- Migração 004: Criar tabela FUNCIONARIO (adaptada para MariaDB 10.4.32)
-- Data: 2026-11-26
-- Descrição: Cria tabela FUNCIONARIO com adaptações para MariaDB
-- IMPORTANTE: MariaDB não suporta FKs DEFERRABLE INITIALLY DEFERRED
-- Solução: FK apenas de RESPONSAVEL_DIVULGACAO/ATENDENTE_WHATSAPP para FUNCIONARIO
-- Validação de especialização via triggers BEFORE INSERT/UPDATE
-- Compatível: MariaDB 10.4.32 (sem RECURSIVE CTE em triggers, sem BEFORE UPDATE OF column)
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

-- 1. Criar tabela FUNCIONARIO (sem FKs para RESPONSAVEL_DIVULGACAO/ATENDENTE_WHATSAPP)
-- As FKs DEFERRABLE do SQLite são substituídas por:
-- - FK de RESPONSAVEL_DIVULGACAO.ID_RESPONSAVEL -> FUNCIONARIO.ID_FUNCIONARIO (já existe na tabela RESPONSAVEL_DIVULGACAO após ALTER)
-- - FK de ATENDENTE_WHATSAPP.ID_ATENDENTE -> FUNCIONARIO.ID_FUNCIONARIO (já existe na tabela ATENDENTE_WHATSAPP após ALTER)
-- - Triggers para validar especialização total/disjunta
CALL create_table_if_not_exists('FUNCIONARIO', '(
    `ID_FUNCIONARIO` INT NOT NULL AUTO_INCREMENT,
    `nome` VARCHAR(100) NOT NULL,
    `especializacao` VARCHAR(30) NOT NULL,
    `ID_RESPONSAVEL` INT NULL,
    `ID_ATENDENTE` INT NULL,
    PRIMARY KEY (`ID_FUNCIONARIO`),
    CONSTRAINT `chk_funcionario_especializacao` CHECK (`especializacao` IN (\'RESPONSAVEL_DIVULGACAO\',\'ATENDENTE_WHATSAPP\')),
    CONSTRAINT `chk_funcionario_especializacao_exclusiva` CHECK (
        (`especializacao` = \'RESPONSAVEL_DIVULGACAO\' AND `ID_RESPONSAVEL` IS NOT NULL AND `ID_ATENDENTE` IS NULL)
        OR (`especializacao` = \'ATENDENTE_WHATSAPP\' AND `ID_ATENDENTE` IS NOT NULL AND `ID_RESPONSAVEL` IS NULL)
    ),
    INDEX `fk_funcionario_responsavel_idx` (`ID_RESPONSAVEL`),
    INDEX `fk_funcionario_atendente_idx` (`ID_ATENDENTE`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci');

-- 2. Adicionar FK de RESPONSAVEL_DIVULGACAO para FUNCIONARIO (especialização 1:1)
-- RESPONSAVEL_DIVULGACAO já existe no MariaDB original
CALL add_fk_if_not_exists('RESPONSAVEL_DIVULGACAO', 'fk_responsavel_funcionario',
    'FOREIGN KEY (`ID_RESPONSAVEL`) REFERENCES `FUNCIONARIO` (`ID_FUNCIONARIO`) ON DELETE CASCADE ON UPDATE CASCADE');

-- 3. Adicionar FK de ATENDENTE_WHATSAPP para FUNCIONARIO (especialização 1:1)
-- ATENDENTE_WHATSAPP já existe no MariaDB original
CALL add_fk_if_not_exists('ATENDENTE_WHATSAPP', 'fk_atendente_funcionario',
    'FOREIGN KEY (`ID_ATENDENTE`) REFERENCES `FUNCIONARIO` (`ID_FUNCIONARIO`) ON DELETE CASCADE ON UPDATE CASCADE');

-- 4. Trigger BEFORE INSERT em FUNCIONARIO - validar especialização
DELIMITER //
CREATE TRIGGER IF NOT EXISTS `trg_funcionario_bi_especializacao`
BEFORE INSERT ON `FUNCIONARIO`
FOR EACH ROW
BEGIN
    IF NEW.`especializacao` = 'RESPONSAVEL_DIVULGACAO' THEN
        IF NEW.`ID_RESPONSAVEL` IS NULL OR NEW.`ID_ATENDENTE` IS NOT NULL THEN
            SIGNAL SQLSTATE '45000'
                SET MESSAGE_TEXT = 'Responsável deve ter ID_RESPONSAVEL preenchido e ID_ATENDENTE nulo';
        END IF;
        -- Validar que o ID_RESPONSAVEL existe em RESPONSAVEL_DIVULGACAO (se fornecido)
        IF NEW.`ID_RESPONSAVEL` IS NOT NULL THEN
            IF NOT EXISTS (SELECT 1 FROM `RESPONSAVEL_DIVULGACAO` WHERE `ID_RESPONSAVEL` = NEW.`ID_RESPONSAVEL`) THEN
                SIGNAL SQLSTATE '45000'
                    SET MESSAGE_TEXT = 'ID_RESPONSAVEL inválido: responsável não existe';
            END IF;
        END IF;
    ELSEIF NEW.`especializacao` = 'ATENDENTE_WHATSAPP' THEN
        IF NEW.`ID_ATENDENTE` IS NULL OR NEW.`ID_RESPONSAVEL` IS NOT NULL THEN
            SIGNAL SQLSTATE '45000'
                SET MESSAGE_TEXT = 'Atendente deve ter ID_ATENDENTE preenchido e ID_RESPONSAVEL nulo';
        END IF;
        -- Validar que o ID_ATENDENTE existe em ATENDENTE_WHATSAPP (se fornecido)
        IF NEW.`ID_ATENDENTE` IS NOT NULL THEN
            IF NOT EXISTS (SELECT 1 FROM `ATENDENTE_WHATSAPP` WHERE `ID_ATENDENTE` = NEW.`ID_ATENDENTE`) THEN
                SIGNAL SQLSTATE '45000'
                    SET MESSAGE_TEXT = 'ID_ATENDENTE inválido: atendente não existe';
            END IF;
        END IF;
    ELSE
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Especialização inválida: deve ser RESPONSAVEL_DIVULGACAO ou ATENDENTE_WHATSAPP';
    END IF;
END//
DELIMITER ;

-- 5. Trigger BEFORE UPDATE em FUNCIONARIO - especialização imutável
DELIMITER //
CREATE TRIGGER IF NOT EXISTS `trg_funcionario_bu_especializacao`
BEFORE UPDATE ON `FUNCIONARIO`
FOR EACH ROW
BEGIN
    -- Especialização não pode ser alterada
    IF NEW.`especializacao` <> OLD.`especializacao` THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Especialização é imutável após criação';
    END IF;

    -- ID_FUNCIONARIO não pode ser alterado
    IF NEW.`ID_FUNCIONARIO` <> OLD.`ID_FUNCIONARIO` THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'ID_FUNCIONARIO é imutável';
    END IF;

    -- Validar consistência dos IDs de especialização
    IF NEW.`especializacao` = 'RESPONSAVEL_DIVULGACAO' THEN
        IF NEW.`ID_RESPONSAVEL` IS NULL OR NEW.`ID_ATENDENTE` IS NOT NULL THEN
            SIGNAL SQLSTATE '45000'
                SET MESSAGE_TEXT = 'Responsável deve ter ID_RESPONSAVEL preenchido e ID_ATENDENTE nulo';
        END IF;
        IF NEW.`ID_RESPONSAVEL` IS NOT NULL THEN
            IF NOT EXISTS (SELECT 1 FROM `RESPONSAVEL_DIVULGACAO` WHERE `ID_RESPONSAVEL` = NEW.`ID_RESPONSAVEL`) THEN
                SIGNAL SQLSTATE '45000'
                    SET MESSAGE_TEXT = 'ID_RESPONSAVEL inválido: responsável não existe';
            END IF;
        END IF;
    ELSEIF NEW.`especializacao` = 'ATENDENTE_WHATSAPP' THEN
        IF NEW.`ID_ATENDENTE` IS NULL OR NEW.`ID_RESPONSAVEL` IS NOT NULL THEN
            SIGNAL SQLSTATE '45000'
                SET MESSAGE_TEXT = 'Atendente deve ter ID_ATENDENTE preenchido e ID_RESPONSAVEL nulo';
        END IF;
        IF NEW.`ID_ATENDENTE` IS NOT NULL THEN
            IF NOT EXISTS (SELECT 1 FROM `ATENDENTE_WHATSAPP` WHERE `ID_ATENDENTE` = NEW.`ID_ATENDENTE`) THEN
                SIGNAL SQLSTATE '45000'
                    SET MESSAGE_TEXT = 'ID_ATENDENTE inválido: atendente não existe';
            END IF;
        END IF;
    END IF;
END//
DELIMITER ;

-- 6. Trigger BEFORE INSERT em RESPONSAVEL_DIVULGACAO - validar especialização correspondente
DELIMITER //
CREATE TRIGGER IF NOT EXISTS `trg_responsavel_bi_especializacao`
BEFORE INSERT ON `RESPONSAVEL_DIVULGACAO`
FOR EACH ROW
BEGIN
    IF NOT EXISTS (SELECT 1 FROM `FUNCIONARIO` WHERE `ID_FUNCIONARIO` = NEW.`ID_RESPONSAVEL` AND `especializacao` = 'RESPONSAVEL_DIVULGACAO') THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Especialização incompatível: funcionário deve ser RESPONSAVEL_DIVULGACAO';
    END IF;
END//
DELIMITER ;

-- 7. Trigger BEFORE INSERT em ATENDENTE_WHATSAPP - validar especialização correspondente
DELIMITER //
CREATE TRIGGER IF NOT EXISTS `trg_atendente_bi_especializacao`
BEFORE INSERT ON `ATENDENTE_WHATSAPP`
FOR EACH ROW
BEGIN
    IF NOT EXISTS (SELECT 1 FROM `FUNCIONARIO` WHERE `ID_FUNCIONARIO` = NEW.`ID_ATENDENTE` AND `especializacao` = 'ATENDENTE_WHATSAPP') THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Especialização incompatível: funcionário deve ser ATENDENTE_WHATSAPP';
    END IF;
END//
DELIMITER ;

-- 8. Trigger BEFORE UPDATE em RESPONSAVEL_DIVULGACAO - evitar ciclos de supervisão
-- MariaDB 10.4 não suporta WITH RECURSIVE em triggers, usar abordagem iterativa
-- DECLARE deve vir no início do BEGIN block
DELIMITER //
CREATE TRIGGER IF NOT EXISTS `trg_responsavel_bu_sem_ciclo`
BEFORE UPDATE ON `RESPONSAVEL_DIVULGACAO`
FOR EACH ROW
BEGIN
    DECLARE v_supervisor INT;
    DECLARE v_count INT DEFAULT 0;
    IF NEW.`ID_SUPERVISOR` IS NOT NULL AND NEW.`ID_SUPERVISOR` <> OLD.`ID_SUPERVISOR` THEN
        -- Verificar se o novo supervisor não cria ciclo (máximo 100 níveis)
        SET v_supervisor = NEW.`ID_SUPERVISOR`;
        WHILE v_supervisor IS NOT NULL AND v_count < 100 DO
            IF v_supervisor = NEW.`ID_RESPONSAVEL` THEN
                SIGNAL SQLSTATE '45000'
                    SET MESSAGE_TEXT = 'Supervisão não pode formar um ciclo';
            END IF;
            SELECT `ID_SUPERVISOR` INTO v_supervisor
            FROM `RESPONSAVEL_DIVULGACAO`
            WHERE `ID_RESPONSAVEL` = v_supervisor;
            SET v_count = v_count + 1;
        END WHILE;
    END IF;
END//
DELIMITER ;

-- Verificação
SELECT 'FUNCIONARIO - Tabela criada com triggers de validação' AS status;
SHOW CREATE TABLE `FUNCIONARIO`;

-- Limpeza
DROP PROCEDURE IF EXISTS `create_table_if_not_exists`;
DROP PROCEDURE IF EXISTS `add_fk_if_not_exists`;
DROP PROCEDURE IF EXISTS `add_constraint_if_not_exists`;