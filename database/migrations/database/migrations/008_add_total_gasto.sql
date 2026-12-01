-- Migracao 008: Adicionar coluna total_gasto a tabela CLIENTE
-- Data: 2026-11-27
-- Descricao: Adiciona coluna total_gasto necessaria para operacoes de filtro, ordenacao e validacao do backend
-- Tipo: DECIMAL(10,2) para precisao monetaria (2 casas decimais)
-- Referencias: server/database.js (schema, INSERTs, queryClients), server/app.js (INSERT/UPDATE)
-- Seguro: Verifica existencia antes de alterar; usa MODIFY COLUMN para preservar dados
-- Compativel: MariaDB 10.4.32
-- NOTA: Execute especificado o banco de dados na linha de comando

-- Procedure principal para garantir total_gasto DECIMAL(10,2) de forma segura
DELIMITER //
CREATE PROCEDURE IF NOT EXISTS `ensure_total_gasto_decimal10_2`()
BEGIN
    DECLARE v_col_exists INT DEFAULT 0;
    DECLARE v_scale INT DEFAULT 0;
    DECLARE v_const_exists INT DEFAULT 0;
    DECLARE v_type VARCHAR(64) DEFAULT '';
    DECLARE v_check_clause VARCHAR(255) DEFAULT '';
    
    -- Verificar se coluna existe
    SELECT COUNT(*) INTO v_col_exists
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'CLIENTE'
      AND COLUMN_NAME = 'total_gasto';
    
    -- Se coluna existe, verificar tipo e escala
    IF v_col_exists = 1 THEN
        SELECT NUMERIC_SCALE, COLUMN_TYPE INTO v_scale, v_type
        FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'CLIENTE'
          AND COLUMN_NAME = 'total_gasto';
        
        -- Se escala incorreta (0 em vez de 2) ou tipo nao e DECIMAL(10,2), corrigir com MODIFY COLUMN
        IF v_scale <> 2 OR v_type NOT LIKE 'decimal(10,2)%' THEN
            ALTER TABLE `CLIENTE` 
            MODIFY COLUMN `total_gasto` DECIMAL(10,2) NOT NULL DEFAULT 0.00 
            COMMENT 'Total gasto pelo cliente para segmentacao';
        END IF;
    ELSE
        -- Coluna nao existe, adicionar com tipo correto
        ALTER TABLE `CLIENTE` 
        ADD COLUMN `total_gasto` DECIMAL(10,2) NOT NULL DEFAULT 0.00 
        COMMENT 'Total gasto pelo cliente para segmentacao' AFTER `anonimizado_em`;
    END IF;
    
    -- Verificar/atualizar constraint CHECK
    -- Limite maximo DECIMAL(10,2) = 99999999.99 (8 digitos antes do ponto, 2 depois)
    -- Remover constraint antiga se existir com limite incorreto
    ALTER TABLE `CLIENTE` DROP CONSTRAINT IF EXISTS `chk_cliente_total_gasto`;
    
    -- Criar constraint com limite correto
    ALTER TABLE `CLIENTE` 
    ADD CONSTRAINT `chk_cliente_total_gasto` CHECK (`total_gasto` >= 0 AND `total_gasto` <= 99999999.99);
END//
DELIMITER ;

-- Executar procedure
CALL ensure_total_gasto_decimal10_2();

-- Verificacao pos-migracao
SELECT 'CLIENTE - Coluna total_gasto verificada/adicionada (DECIMAL(10,2))' AS status;
SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, COLUMN_COMMENT, NUMERIC_PRECISION, NUMERIC_SCALE
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'CLIENTE'
  AND COLUMN_NAME = 'total_gasto';

SELECT 'Constraints CHECK em CLIENTE:' AS '';
SELECT CONSTRAINT_NAME, CHECK_CLAUSE
FROM INFORMATION_SCHEMA.CHECK_CONSTRAINTS
WHERE CONSTRAINT_SCHEMA = DATABASE()
  AND CONSTRAINT_NAME = 'chk_cliente_total_gasto';

-- Limpeza
DROP PROCEDURE IF EXISTS `ensure_total_gasto_decimal10_2`;