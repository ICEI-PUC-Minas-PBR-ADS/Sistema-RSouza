-- ============================================================
-- SCRIPT 3: Auditar CHECKs antes de qualquer limpeza
-- Banco permitido: bd_rsouza_autopecas_staging_20261127_105518_974
-- MariaDB 10.4.32
-- ============================================================
-- O dump de referencia mostra uma ocorrencia por CHECK esperado.
-- Por seguranca, este script nao remove nem recria constraints.
-- Se a consulta de duplicidades retornar linhas, revisar cada tabela,
-- nome e expressao antes de preparar uma migration destrutiva separada.
--
-- Execute com mysql --abort-source-on-error e SOURCE deste arquivo.
-- Nao use USE: a conexao deve ja estar no staging exato.

DELIMITER //
BEGIN NOT ATOMIC
    DECLARE v_table_count INT DEFAULT 0;

    IF BINARY COALESCE(DATABASE(), '') <> BINARY 'bd_rsouza_autopecas_staging_20261127_105518_974' THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Execucao abortada: selecione o staging autorizado.';
    END IF;

    SELECT COUNT(*) INTO v_table_count
    FROM information_schema.tables
    WHERE table_schema = DATABASE()
      AND table_type = 'BASE TABLE';

    IF v_table_count = 0 THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Staging sem tabelas; auditoria de CHECKs interrompida.';
    END IF;
END//
DELIMITER ;

SELECT DISTINCT
    tc.table_name,
    tc.constraint_name,
    cc.check_clause
FROM information_schema.table_constraints AS tc
JOIN information_schema.check_constraints AS cc
  ON cc.constraint_schema = tc.constraint_schema
 AND cc.table_name = tc.table_name
 AND cc.constraint_name = tc.constraint_name
WHERE tc.table_schema = 'bd_rsouza_autopecas_staging_20261127_105518_974'
  AND tc.constraint_type = 'CHECK'
ORDER BY tc.table_name, tc.constraint_name;

-- Detecta expressoes equivalentes repetidas dentro da mesma tabela.
-- Nenhuma constraint e removida automaticamente.
SELECT
    duplicate_checks.table_name,
    GROUP_CONCAT(
        DISTINCT duplicate_checks.constraint_name
        ORDER BY duplicate_checks.constraint_name
        SEPARATOR ', '
    ) AS constraint_names,
    duplicate_checks.normalized_clause,
    COUNT(DISTINCT duplicate_checks.constraint_name) AS duplicate_count
FROM (
    SELECT DISTINCT
        tc.table_name,
        tc.constraint_name,
        LOWER(
            REPLACE(
                REPLACE(
                    REPLACE(
                        REPLACE(
                            REPLACE(
                                REPLACE(
                                    REPLACE(cc.check_clause, '`', ''),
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
            )
        ) AS normalized_clause
    FROM information_schema.table_constraints AS tc
    JOIN information_schema.check_constraints AS cc
      ON cc.constraint_schema = tc.constraint_schema
     AND cc.table_name = tc.table_name
     AND cc.constraint_name = tc.constraint_name
    WHERE tc.table_schema = 'bd_rsouza_autopecas_staging_20261127_105518_974'
      AND tc.constraint_type = 'CHECK'
) AS duplicate_checks
GROUP BY duplicate_checks.table_name, duplicate_checks.normalized_clause
HAVING COUNT(DISTINCT duplicate_checks.constraint_name) > 1
ORDER BY duplicate_checks.table_name, duplicate_checks.normalized_clause;
