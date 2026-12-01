-- ============================================================
-- SCRIPT 2: Criar Triggers FUNCIONARIO (baseado na migração 004)
-- ============================================================
-- Banco permitido: bd_rsouza_autopecas_staging_20261127_105518_974
-- Versão: MariaDB 10.4.32
-- Objetivo: Garantir 5 triggers para especialização, imutabilidade e supervisão
-- CORREÇÃO CRÍTICA: Removida validação de existência de ID_RESPONSAVEL/ID_ATENDENTE
-- no trigger BEFORE INSERT de FUNCIONARIO, pois essas tabelas são criadas
-- APÓS o FUNCIONARIO no fluxo de aplicação (database.js:245-251).
-- As validações de integridade referencial são feitas pelos triggers
-- BEFORE INSERT em RESPONSAVEL_DIVULGACAO e ATENDENTE_WHATSAPP, e pelas FKs.
-- ============================================================

-- Não use USE: a migration deve falhar se a conexão não estiver no staging exato.
-- Execute com mysql --abort-source-on-error e SOURCE deste arquivo.
DELIMITER //
BEGIN NOT ATOMIC
    DECLARE v_table_count INT DEFAULT 0;
    DECLARE v_check_count INT DEFAULT 0;
    DECLARE v_conflict_count INT DEFAULT 0;

    IF BINARY COALESCE(DATABASE(), '') <> BINARY 'bd_rsouza_autopecas_staging_20261127_105518_974' THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Execucao abortada: selecione o staging autorizado.';
    END IF;

    SELECT COUNT(*) INTO v_table_count
    FROM information_schema.tables
    WHERE table_schema = DATABASE()
      AND table_name IN ('funcionario', 'responsavel_divulgacao', 'atendente_whatsapp')
      AND table_type = 'BASE TABLE';

    IF v_table_count <> 3 THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Tabelas de funcionario/subtipos ausentes; nenhuma trigger aplicada.';
    END IF;

    SELECT COUNT(*) INTO v_check_count
    FROM information_schema.table_constraints
    WHERE table_schema = DATABASE()
      AND table_name = 'funcionario'
      AND constraint_type = 'CHECK'
      AND constraint_name IN (
          'chk_funcionario_especializacao',
          'chk_funcionario_especializacao_exclusiva'
      );

    IF v_check_count <> 2 THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'CHECKs de funcionario ausentes ou duplicadas; revisar antes de criar triggers.';
    END IF;

    SELECT COUNT(*) INTO v_conflict_count
    FROM information_schema.triggers
    WHERE trigger_schema = DATABASE()
      AND (
          (trigger_name = 'trg_funcionario_bi_especializacao'
              AND (event_object_table <> 'funcionario' OR action_timing <> 'BEFORE' OR event_manipulation <> 'INSERT'))
          OR (trigger_name = 'trg_funcionario_bu_especializacao'
              AND (event_object_table <> 'funcionario' OR action_timing <> 'BEFORE' OR event_manipulation <> 'UPDATE'))
          OR (trigger_name = 'trg_responsavel_bi_especializacao'
              AND (event_object_table <> 'responsavel_divulgacao' OR action_timing <> 'BEFORE' OR event_manipulation <> 'INSERT'))
          OR (trigger_name = 'trg_atendente_bi_especializacao'
              AND (event_object_table <> 'atendente_whatsapp' OR action_timing <> 'BEFORE' OR event_manipulation <> 'INSERT'))
          OR (trigger_name = 'trg_responsavel_bu_sem_ciclo'
              AND (event_object_table <> 'responsavel_divulgacao' OR action_timing <> 'BEFORE' OR event_manipulation <> 'UPDATE'))
      );

    IF v_conflict_count <> 0 THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Nome de trigger FUNCIONARIO em conflito com tabela/evento; nenhuma trigger aplicada.';
    END IF;
END//
DELIMITER ;

SELECT trigger_name, event_object_table, action_timing, event_manipulation, action_statement
FROM information_schema.triggers
WHERE trigger_schema = 'bd_rsouza_autopecas_staging_20261127_105518_974'
  AND trigger_name IN (
      'trg_funcionario_bi_especializacao',
      'trg_funcionario_bu_especializacao',
      'trg_responsavel_bi_especializacao',
      'trg_atendente_bi_especializacao',
      'trg_responsavel_bu_sem_ciclo'
  )
ORDER BY trigger_name;

-- ============================================================
-- CRIAÇÃO DOS 5 TRIGGERS
-- ============================================================

DELIMITER //

-- ============================================================
-- 1. Trigger BEFORE INSERT em FUNCIONARIO - validar especialização
-- CORREÇÃO: Removida validação de existência de ID_RESPONSAVEL/ID_ATENDENTE
-- pois essas tabelas são criadas APÓS o FUNCIONARIO no fluxo da aplicação.
-- As validações de integridade são feitas pelos triggers em
-- RESPONSAVEL_DIVULGACAO/ATENDENTE_WHATSAPP e pelas FKs.
-- ============================================================
CREATE OR REPLACE TRIGGER `trg_funcionario_bi_especializacao`
BEFORE INSERT ON `funcionario`
FOR EACH ROW
BEGIN
    IF NEW.`especializacao` = 'RESPONSAVEL_DIVULGACAO' THEN
        IF NEW.`ID_RESPONSAVEL` IS NULL OR NEW.`ID_ATENDENTE` IS NOT NULL THEN
            SIGNAL SQLSTATE '45000'
                SET MESSAGE_TEXT = 'Responsavel deve ter ID_RESPONSAVEL preenchido e ID_ATENDENTE nulo';
        END IF;
    ELSEIF NEW.`especializacao` = 'ATENDENTE_WHATSAPP' THEN
        IF NEW.`ID_ATENDENTE` IS NULL OR NEW.`ID_RESPONSAVEL` IS NOT NULL THEN
            SIGNAL SQLSTATE '45000'
                SET MESSAGE_TEXT = 'Atendente deve ter ID_ATENDENTE preenchido e ID_RESPONSAVEL nulo';
        END IF;
    ELSE
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Especializacao invalida: deve ser RESPONSAVEL_DIVULGACAO ou ATENDENTE_WHATSAPP';
    END IF;
END//
DELIMITER ;

-- ============================================================
-- 2. Trigger BEFORE UPDATE em FUNCIONARIO - especialização imutável
-- ============================================================
DELIMITER //
CREATE OR REPLACE TRIGGER `trg_funcionario_bu_especializacao`
BEFORE UPDATE ON `funcionario`
FOR EACH ROW
BEGIN
    -- Especialização não pode ser alterada
    IF NEW.`especializacao` <> OLD.`especializacao` THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Especializacao e imutavel apos criacao';
    END IF;

    -- ID_FUNCIONARIO não pode ser alterado
    IF NEW.`ID_FUNCIONARIO` <> OLD.`ID_FUNCIONARIO` THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'ID_FUNCIONARIO e imutavel';
    END IF;

    -- Validar consistência dos IDs de especialização
    IF NEW.`especializacao` = 'RESPONSAVEL_DIVULGACAO' THEN
        IF NEW.`ID_RESPONSAVEL` IS NULL OR NEW.`ID_ATENDENTE` IS NOT NULL THEN
            SIGNAL SQLSTATE '45000'
                SET MESSAGE_TEXT = 'Responsavel deve ter ID_RESPONSAVEL preenchido e ID_ATENDENTE nulo';
        END IF;
    ELSEIF NEW.`especializacao` = 'ATENDENTE_WHATSAPP' THEN
        IF NEW.`ID_ATENDENTE` IS NULL OR NEW.`ID_RESPONSAVEL` IS NOT NULL THEN
            SIGNAL SQLSTATE '45000'
                SET MESSAGE_TEXT = 'Atendente deve ter ID_ATENDENTE preenchido e ID_RESPONSAVEL nulo';
        END IF;
    END IF;
END//
DELIMITER ;

-- ============================================================
-- 3. Trigger BEFORE INSERT em RESPONSAVEL_DIVULGACAO - validar especialização correspondente
-- ============================================================
DELIMITER //
CREATE OR REPLACE TRIGGER `trg_responsavel_bi_especializacao`
BEFORE INSERT ON `responsavel_divulgacao`
FOR EACH ROW
BEGIN
    IF NOT EXISTS (SELECT 1 FROM `funcionario` WHERE `ID_FUNCIONARIO` = NEW.`ID_RESPONSAVEL` AND `especializacao` = 'RESPONSAVEL_DIVULGACAO') THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Especializacao incompativel: funcionario deve ser RESPONSAVEL_DIVULGACAO';
    END IF;
END//
DELIMITER ;

-- ============================================================
-- 4. Trigger BEFORE INSERT em ATENDENTE_WHATSAPP - validar especialização correspondente
-- ============================================================
DELIMITER //
CREATE OR REPLACE TRIGGER `trg_atendente_bi_especializacao`
BEFORE INSERT ON `atendente_whatsapp`
FOR EACH ROW
BEGIN
    IF NOT EXISTS (SELECT 1 FROM `funcionario` WHERE `ID_FUNCIONARIO` = NEW.`ID_ATENDENTE` AND `especializacao` = 'ATENDENTE_WHATSAPP') THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Especializacao incompativel: funcionario deve ser ATENDENTE_WHATSAPP';
    END IF;
END//
DELIMITER ;

-- ============================================================
-- 5. Trigger BEFORE UPDATE em RESPONSAVEL_DIVULGACAO - evitar ciclos de supervisão
-- A traversal iterativa e compatível com MariaDB 10.4 e falha fechada em cadeia invalida.
-- CREATE OR REPLACE mantém a regra e elimina o limite anterior que podia falhar aberto.
-- O limite baseado na quantidade de linhas também rejeita cadeias preexistentes cíclicas.
-- ============================================================
DELIMITER //
CREATE OR REPLACE TRIGGER `trg_responsavel_bu_sem_ciclo`
BEFORE UPDATE ON `responsavel_divulgacao`
FOR EACH ROW
BEGIN
    DECLARE v_supervisor INT;
    DECLARE v_next_supervisor INT;
    DECLARE v_remaining BIGINT UNSIGNED DEFAULT 0;
    IF NEW.`ID_SUPERVISOR` IS NOT NULL AND NEW.`ID_SUPERVISOR` <> OLD.`ID_SUPERVISOR` THEN
        SET v_supervisor = NEW.`ID_SUPERVISOR`;
        SELECT COUNT(*) + 1 INTO v_remaining
        FROM `responsavel_divulgacao`;

        WHILE v_supervisor IS NOT NULL AND v_remaining > 0 DO
            IF v_supervisor = NEW.`ID_RESPONSAVEL` THEN
                SIGNAL SQLSTATE '45000'
                    SET MESSAGE_TEXT = 'Supervisao nao pode formar um ciclo';
            END IF;

            SELECT MAX(r.`ID_SUPERVISOR`) INTO v_next_supervisor
            FROM `responsavel_divulgacao` AS r
            WHERE r.`ID_RESPONSAVEL` = v_supervisor;
            SET v_supervisor = v_next_supervisor;
            SET v_remaining = v_remaining - 1;
        END WHILE;

        IF v_supervisor IS NOT NULL THEN
            SIGNAL SQLSTATE '45000'
                SET MESSAGE_TEXT = 'Hierarquia preexistente invalida ou ciclica; atualizacao recusada';
        END IF;
    END IF;
END//
DELIMITER ;

SELECT trigger_name, event_object_table, action_timing, event_manipulation, action_statement
FROM information_schema.triggers
WHERE trigger_schema = 'bd_rsouza_autopecas_staging_20261127_105518_974'
  AND trigger_name IN (
      'trg_funcionario_bi_especializacao',
      'trg_funcionario_bu_especializacao',
      'trg_responsavel_bi_especializacao',
      'trg_atendente_bi_especializacao',
      'trg_responsavel_bu_sem_ciclo'
  )
ORDER BY trigger_name;