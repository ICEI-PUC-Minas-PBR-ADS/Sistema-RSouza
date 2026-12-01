-- ============================================================
-- SCRIPT 1: Corrigir CHECK constraint total_gasto
-- ============================================================
-- Banco permitido: bd_rsouza_autopecas_staging_20261127_105518_974
-- Versão: MariaDB 10.4.32
-- Objetivo: Corrigir CHECK constraint chk_cliente_total_gasto
--           Limite correto para DECIMAL(10,2): 99999999.99
--           Preservar a constraint correta e criar somente se estiver ausente
-- Data: 2026-11-27
-- ============================================================

-- Não use USE: a migration deve falhar se a conexão não estiver no staging exato.
-- Execute com mysql --abort-source-on-error e SOURCE deste arquivo.
DELIMITER //
BEGIN NOT ATOMIC
    DECLARE v_table_count INT DEFAULT 0;
    DECLARE v_column_count INT DEFAULT 0;
    DECLARE v_constraint_count INT DEFAULT 0;
    DECLARE v_data_type VARCHAR(64);
    DECLARE v_precision INT;
    DECLARE v_scale INT;
    DECLARE v_clause TEXT;
    DECLARE v_normalized_clause TEXT;

    IF BINARY COALESCE(DATABASE(), '') <> BINARY 'bd_rsouza_autopecas_staging_20261127_105518_974' THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Execucao abortada: selecione o staging autorizado.';
    END IF;

    SELECT COUNT(*) INTO v_table_count
    FROM information_schema.tables
    WHERE table_schema = DATABASE()
      AND table_name = 'cliente'
      AND table_type = 'BASE TABLE';

    IF v_table_count <> 1 THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Tabela cliente ausente no staging; nenhuma alteracao aplicada.';
    END IF;

    SELECT COUNT(*) INTO v_column_count
    FROM information_schema.columns
    WHERE table_schema = DATABASE()
      AND table_name = 'cliente'
      AND column_name = 'total_gasto';

    IF v_column_count <> 1 THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Coluna cliente.total_gasto ausente; nenhuma alteracao aplicada.';
    END IF;

    SELECT data_type, numeric_precision, numeric_scale
      INTO v_data_type, v_precision, v_scale
    FROM information_schema.columns
    WHERE table_schema = DATABASE()
      AND table_name = 'cliente'
      AND column_name = 'total_gasto';

    IF LOWER(v_data_type) <> 'decimal' OR v_precision <> 10 OR v_scale <> 2 THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Tipo de total_gasto difere de DECIMAL(10,2); revisar antes da migration.';
    END IF;

    SELECT COUNT(*) INTO v_constraint_count
    FROM information_schema.table_constraints
    WHERE table_schema = DATABASE()
      AND table_name = 'cliente'
      AND constraint_name = 'chk_cliente_total_gasto'
      AND constraint_type = 'CHECK';

    IF v_constraint_count > 1 THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Constraint chk_cliente_total_gasto ambigua ou duplicada; nenhuma alteracao aplicada.';
    END IF;

    IF v_constraint_count = 1 THEN
        SELECT check_clause INTO v_clause
        FROM information_schema.check_constraints
        WHERE constraint_schema = DATABASE()
          AND table_name = 'cliente'
          AND constraint_name = 'chk_cliente_total_gasto';

        SET v_normalized_clause = LOWER(
            REPLACE(
                REPLACE(
                    REPLACE(
                        REPLACE(
                            REPLACE(
                                REPLACE(v_clause, '`', ''),
                                ' ', ''
                            ),
                            CHAR(9), ''
                        ),
                        CHAR(10), ''
                    ),
                    CHAR(13), ''
                ),
                '(', ''
            ),
            ')', ''
        );

        IF v_clause IS NULL
           OR v_normalized_clause IS NULL
           OR v_normalized_clause <> 'total_gasto>=0andtotal_gasto<=99999999.99' THEN
            SIGNAL SQLSTATE '45000'
                SET MESSAGE_TEXT = 'Constraint existente tem outra regra; nao sera removida nem substituida.';
        END IF;

        SELECT 'chk_cliente_total_gasto ja existe com a regra esperada; nenhuma alteracao necessaria.' AS status;
    ELSE
        ALTER TABLE `bd_rsouza_autopecas_staging_20261127_105518_974`.`cliente`
            ADD CONSTRAINT `chk_cliente_total_gasto`
            CHECK (`total_gasto` >= 0 AND `total_gasto` <= 99999999.99);

        SELECT 'chk_cliente_total_gasto criada no staging.' AS status;
    END IF;
END//
DELIMITER ;

SELECT DATABASE() AS selected_database;
SELECT tc.table_name, tc.constraint_name, cc.check_clause
FROM information_schema.table_constraints AS tc
JOIN information_schema.check_constraints AS cc
  ON cc.constraint_schema = tc.constraint_schema
 AND cc.table_name = tc.table_name
 AND cc.constraint_name = tc.constraint_name
WHERE tc.table_schema = 'bd_rsouza_autopecas_staging_20261127_105518_974'
  AND tc.table_name = 'cliente'
  AND tc.constraint_name = 'chk_cliente_total_gasto'
  AND tc.constraint_type = 'CHECK';