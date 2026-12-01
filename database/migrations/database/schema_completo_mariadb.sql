-- ============================================================================
-- SCHEMA COMPLETO MARIADB - Sistema RSouza
-- Gerado a partir das migrações 000 a 008 + fixes
-- Data: 2026-11-29
-- MariaDB 10.4.32
-- ============================================================================

-- ============================================================================
-- TABELAS CORE (LEGACY - JÁ EXISTEM NO MARIADB ORIGINAL)
-- Estas tabelas NÃO são criadas pelas migrações, apenas alteradas
-- ============================================================================

-- CLIENTE (tabela principal do core)
-- CREATE TABLE `CLIENTE` (
--     `CNPJ` VARCHAR(14) PRIMARY KEY NOT NULL,
--     `razao_social` VARCHAR(150) NOT NULL,
--     `nome_fantasia` VARCHAR(100),
--     `email` VARCHAR(100) NOT NULL UNIQUE,
--     `rua` VARCHAR(100),
--     `numero` VARCHAR(10),
--     `bairro` VARCHAR(50),
--     `cidade` VARCHAR(50),
--     `pais` VARCHAR(50) DEFAULT 'Brasil',
--     `cep` VARCHAR(8),
--     `total_gasto` DECIMAL(10,2) NOT NULL DEFAULT 0.00 COMMENT 'Total gasto pelo cliente para segmentacao',
--     `consentimento` VARCHAR(20) NOT NULL DEFAULT 'Concedido' COMMENT 'Status do consentimento LGPD: Concedido/Revogado',
--     `consentimento_atualizado_em` DATETIME NULL COMMENT 'Timestamp da última alteração do consentimento (LGPD Art. 18)',
--     `anonimizado_em` DATETIME NULL COMMENT 'Timestamp da anonimização do titular (LGPD Art. 18)',
--     `createdAt` DATETIME DEFAULT CURRENT_TIMESTAMP,
--     `updatedAt` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
--     CONSTRAINT `chk_cliente_total_gasto` CHECK (`total_gasto` >= 0 AND `total_gasto` <= 99999999.99)
-- ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- PERFIL_CLIENTE (1:1 com CLIENTE)
-- CREATE TABLE `PERFIL_CLIENTE` (
--     `CNPJ_CLIENTE` VARCHAR(14) PRIMARY KEY NOT NULL,
--     `createdAt` DATETIME DEFAULT CURRENT_TIMESTAMP,
--     `updatedAt` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
--     CONSTRAINT `fk_perfil_cliente` FOREIGN KEY (`CNPJ_CLIENTE`) REFERENCES `CLIENTE` (`CNPJ`) ON DELETE CASCADE ON UPDATE CASCADE
-- ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- CLIENTE_INTERESSE (N:M com PERFIL_CLIENTE)
-- CREATE TABLE `CLIENTE_INTERESSE` (
--     `CNPJ_CLIENTE` VARCHAR(14) NOT NULL,
--     `interesse` VARCHAR(100) NOT NULL,
--     PRIMARY KEY (`CNPJ_CLIENTE`, `interesse`),
--     CONSTRAINT `fk_interesse_perfil` FOREIGN KEY (`CNPJ_CLIENTE`) REFERENCES `PERFIL_CLIENTE` (`CNPJ_CLIENTE`) ON DELETE CASCADE ON UPDATE CASCADE
-- ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- CLIENTE_PREFERENCIA (N:M com PERFIL_CLIENTE)
-- CREATE TABLE `CLIENTE_PREFERENCIA` (
--     `CNPJ_CLIENTE` VARCHAR(14) NOT NULL,
--     `preferencia` VARCHAR(100) NOT NULL,
--     PRIMARY KEY (`CNPJ_CLIENTE`, `preferencia`),
--     CONSTRAINT `fk_preferencia_perfil` FOREIGN KEY (`CNPJ_CLIENTE`) REFERENCES `PERFIL_CLIENTE` (`CNPJ_CLIENTE`) ON DELETE CASCADE ON UPDATE CASCADE
-- ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- CLIENTE_TELEFONE
-- CREATE TABLE `CLIENTE_TELEFONE` (
--     `CNPJ_CLIENTE` VARCHAR(14) NOT NULL,
--     `numero` VARCHAR(20) NOT NULL,
--     `tipo` VARCHAR(30),
--     PRIMARY KEY (`CNPJ_CLIENTE`, `numero`),
--     CONSTRAINT `fk_telefone_cliente` FOREIGN KEY (`CNPJ_CLIENTE`) REFERENCES `CLIENTE` (`CNPJ`) ON DELETE CASCADE ON UPDATE CASCADE
-- ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- FUNCIONARIO
-- CREATE TABLE `FUNCIONARIO` (
--     `ID_FUNCIONARIO` INT NOT NULL AUTO_INCREMENT,
--     `nome` VARCHAR(100) NOT NULL,
--     `especializacao` VARCHAR(30) NOT NULL,
--     `ID_RESPONSAVEL` INT NULL,
--     `ID_ATENDENTE` INT NULL,
--     PRIMARY KEY (`ID_FUNCIONARIO`),
--     CONSTRAINT `chk_funcionario_especializacao` CHECK (`especializacao` IN ('RESPONSAVEL_DIVULGACAO','ATENDENTE_WHATSAPP')),
--     CONSTRAINT `chk_funcionario_especializacao_exclusiva` CHECK (
--         (`especializacao` = 'RESPONSAVEL_DIVULGACAO' AND `ID_RESPONSAVEL` IS NOT NULL AND `ID_ATENDENTE` IS NULL)
--         OR (`especializacao` = 'ATENDENTE_WHATSAPP' AND `ID_ATENDENTE` IS NOT NULL AND `ID_RESPONSAVEL` IS NULL)
--     ),
--     INDEX `fk_funcionario_responsavel_idx` (`ID_RESPONSAVEL`),
--     INDEX `fk_funcionario_atendente_idx` (`ID_ATENDENTE`)
-- ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- RESPONSAVEL_DIVULGACAO
-- CREATE TABLE `RESPONSAVEL_DIVULGACAO` (
--     `ID_RESPONSAVEL` INT PRIMARY KEY NOT NULL,
--     `ID_SUPERVISOR` INT NULL,
--     `nome` VARCHAR(100) NOT NULL,
--     CONSTRAINT `fk_responsavel_funcionario` FOREIGN KEY (`ID_RESPONSAVEL`) REFERENCES `FUNCIONARIO` (`ID_FUNCIONARIO`) ON DELETE CASCADE ON UPDATE CASCADE
-- ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- ATENDENTE_WHATSAPP
-- CREATE TABLE `ATENDENTE_WHATSAPP` (
--     `ID_ATENDENTE` INT PRIMARY KEY NOT NULL,
--     `nome` VARCHAR(100) NOT NULL,
--     CONSTRAINT `fk_atendente_funcionario` FOREIGN KEY (`ID_ATENDENTE`) REFERENCES `FUNCIONARIO` (`ID_FUNCIONARIO`) ON DELETE CASCADE ON UPDATE CASCADE
-- ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- CAMPANHA
-- CREATE TABLE `CAMPANHA` (
--     `ID_CAMPANHA` INT NOT NULL AUTO_INCREMENT,
--     `ID_RESPONSAVEL` INT NOT NULL,
--     `titulo_oferta` VARCHAR(100) NOT NULL,
--     `texto_mensagem` TEXT NOT NULL COMMENT 'Template da mensagem com placeholders (ex: {nome})',
--     `templateId` CHAR(36) NULL COMMENT 'FK para WHATSAPP_TEMPLATE.id (template Meta aprovado)',
--     `envio_mensagens` VARCHAR(50) NOT NULL DEFAULT 'Rascunho' COMMENT 'Rascunho|Agendada|Simulada|Cancelada',
--     `data_agendamento` DATE NULL,
--     `data_agendamento_dt` DATETIME NULL COMMENT 'Data/hora agendada para envio (UTC)',
--     `status` VARCHAR(30) NOT NULL DEFAULT 'Ativo' COMMENT 'Ativo|Inativo',
--     `createdAt` DATETIME DEFAULT CURRENT_TIMESTAMP,
--     `updatedAt` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
--     PRIMARY KEY (`ID_CAMPANHA`),
--     CONSTRAINT `fk_campanha_responsavel` FOREIGN KEY (`ID_RESPONSAVEL`) REFERENCES `RESPONSAVEL_DIVULGACAO` (`ID_RESPONSAVEL`) ON DELETE CASCADE ON UPDATE CASCADE,
--     CONSTRAINT `fk_campanha_template` FOREIGN KEY (`templateId`) REFERENCES `WHATSAPP_TEMPLATE` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
--     CONSTRAINT `chk_campanha_envio_mensagens` CHECK (`envio_mensagens` IN ('Rascunho','Agendada','Simulada','Cancelada')),
--     CONSTRAINT `chk_campanha_agendamento` CHECK (`envio_mensagens` <> 'Agendada' OR `data_agendamento_dt` IS NOT NULL),
--     CONSTRAINT `chk_campanha_cancelada` CHECK (`envio_mensagens` <> 'Cancelada' OR `status` = 'Inativo'),
--     INDEX `idx_campanha_responsavel` (`ID_RESPONSAVEL`)
-- ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- RECEBE
-- CREATE TABLE `RECEBE` (
--     `CNPJ_CLIENTE` VARCHAR(14) NOT NULL,
--     `ID_CAMPANHA` INT NOT NULL,
--     `status_envio` VARCHAR(20) NOT NULL DEFAULT 'Pendente',
--     `data_envio` DATETIME NULL,
--     `data_visualizacao` DATETIME NULL,
--     `origem` VARCHAR(20) NOT NULL DEFAULT 'Manual' COMMENT 'Origem do registro: Manual | Simulacao',
--     PRIMARY KEY (`CNPJ_CLIENTE`, `ID_CAMPANHA`),
--     CONSTRAINT `fk_recebe_cliente` FOREIGN KEY (`CNPJ_CLIENTE`) REFERENCES `CLIENTE` (`CNPJ`) ON DELETE CASCADE ON UPDATE CASCADE,
--     CONSTRAINT `fk_recebe_campanha` FOREIGN KEY (`ID_CAMPANHA`) REFERENCES `CAMPANHA` (`ID_CAMPANHA`) ON DELETE CASCADE ON UPDATE CASCADE,
--     CONSTRAINT `chk_recebe_origem` CHECK (`origem` IN ('Manual','Simulacao'))
-- ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- CANAL_DIVULGACAO
-- CREATE TABLE `CANAL_DIVULGACAO` (
--     `ID_CANAL` INT NOT NULL AUTO_INCREMENT,
--     `nome` VARCHAR(50) NOT NULL,
--     `tipo` VARCHAR(50),
--     PRIMARY KEY (`ID_CANAL`)
-- ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- UTILIZA (N:M Campanha-Canal)
-- CREATE TABLE `UTILIZA` (
--     `ID_CAMPANHA` INT NOT NULL,
--     `ID_CANAL` INT NOT NULL,
--     PRIMARY KEY (`ID_CAMPANHA`, `ID_CANAL`),
--     INDEX `idx_utiliza_canal` (`ID_CANAL`),
--     CONSTRAINT `fk_utiliza_campanha` FOREIGN KEY (`ID_CAMPANHA`) REFERENCES `CAMPANHA` (`ID_CAMPANHA`) ON DELETE CASCADE ON UPDATE CASCADE,
--     CONSTRAINT `fk_utiliza_canal` FOREIGN KEY (`ID_CANAL`) REFERENCES `CANAL_DIVULGACAO` (`ID_CANAL`) ON DELETE CASCADE ON UPDATE CASCADE
-- ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- PUBLICACAO_CANAL
-- CREATE TABLE `PUBLICACAO_CANAL` (
--     `ID_PUBLICACAO` INT NOT NULL AUTO_INCREMENT,
--     `ID_CAMPANHA` INT NOT NULL,
--     `ID_CANAL` INT NOT NULL,
--     `data_publicacao` DATE NOT NULL,
--     `horario` TIME NOT NULL,
--     `conteudo` TEXT,
--     `origem` VARCHAR(20) NOT NULL DEFAULT 'Manual' COMMENT 'Origem do registro: Manual | Simulacao',
--     PRIMARY KEY (`ID_PUBLICACAO`),
--     CONSTRAINT `fk_publicacao_campanha` FOREIGN KEY (`ID_CAMPANHA`) REFERENCES `CAMPANHA` (`ID_CAMPANHA`) ON DELETE CASCADE ON UPDATE CASCADE,
--     CONSTRAINT `fk_publicacao_canal` FOREIGN KEY (`ID_CANAL`) REFERENCES `CANAL_DIVULGACAO` (`ID_CANAL`) ON DELETE CASCADE ON UPDATE CASCADE,
--     CONSTRAINT `fk_publicacao_utiliza` FOREIGN KEY (`ID_CAMPANHA`, `ID_CANAL`) REFERENCES `UTILIZA` (`ID_CAMPANHA`, `ID_CANAL`) ON DELETE CASCADE ON UPDATE CASCADE,
--     CONSTRAINT `chk_publicacao_origem` CHECK (`origem` IN ('Manual','Simulacao'))
-- ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- PECA_DIVULGACAO
-- CREATE TABLE `PECA_DIVULGACAO` (
--     `ID_CAMPANHA` INT NOT NULL,
--     `numero_peca` INT NOT NULL,
--     `tipo` VARCHAR(50),
--     `nome_arquivo` VARCHAR(100) NOT NULL,
--     `formato` VARCHAR(10) NOT NULL DEFAULT 'PNG',
--     PRIMARY KEY (`ID_CAMPANHA`, `numero_peca`),
--     CONSTRAINT `fk_peca_campanha` FOREIGN KEY (`ID_CAMPANHA`) REFERENCES `CAMPANHA` (`ID_CAMPANHA`) ON DELETE CASCADE ON UPDATE CASCADE
-- ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- INTERACAO_WHATSAPP
-- CREATE TABLE `INTERACAO_WHATSAPP` (
--     `ID_INTERACAO` INT NOT NULL AUTO_INCREMENT,
--     `CNPJ_CLIENTE` VARCHAR(14) NOT NULL,
--     `ID_CAMPANHA` INT NOT NULL,
--     `ID_ATENDENTE` INT NOT NULL,
--     `data_hora` DATETIME NOT NULL,
--     `tipo_interacao` VARCHAR(50),
--     `status` VARCHAR(30),
--     `origem` VARCHAR(20) NOT NULL DEFAULT 'Manual' COMMENT 'Origem da interação: Manual | Simulacao',
--     PRIMARY KEY (`ID_INTERACAO`),
--     CONSTRAINT `fk_interacao_cliente` FOREIGN KEY (`CNPJ_CLIENTE`) REFERENCES `CLIENTE` (`CNPJ`) ON DELETE CASCADE ON UPDATE CASCADE,
--     CONSTRAINT `fk_interacao_campanha` FOREIGN KEY (`ID_CAMPANHA`) REFERENCES `CAMPANHA` (`ID_CAMPANHA`) ON DELETE CASCADE ON UPDATE CASCADE,
--     CONSTRAINT `fk_interacao_atendente` FOREIGN KEY (`ID_ATENDENTE`) REFERENCES `ATENDENTE_WHATSAPP` (`ID_ATENDENTE`) ON DELETE CASCADE ON UPDATE CASCADE,
--     CONSTRAINT `chk_interacao_origem` CHECK (`origem` IN ('Manual','Simulacao'))
-- ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- ============================================================================
-- TABELAS WHATSAPP REAL (CRIADAS PELAS MIGRAÇÕES)
-- ============================================================================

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

-- ============================================================================
-- 1. TENANT - Tabela de tenants (multi-tenancy para WhatsApp)
-- Referenciada por: DELIVERY, INTERACTION, WEBHOOK_EVENT, BLOCKLIST, TENANT_WHATSAPP_CONFIG
-- ============================================================================
CALL create_table_if_not_exists('TENANT', '(
    `id` CHAR(36) PRIMARY KEY,
    `name` VARCHAR(100) NOT NULL,
    `createdAt` DATETIME DEFAULT CURRENT_TIMESTAMP,
    `updatedAt` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci');

-- Inserir tenant padrão se não existir
INSERT IGNORE INTO `TENANT` (`id`, `name`) VALUES ('default', 'Default Tenant');

-- ============================================================================
-- 2. CONTACT - Contatos WhatsApp (diferente de CLIENTE do core)
-- Referenciada por: DELIVERY, INTERACTION, CAMPAIGN_CONTACT
-- ============================================================================
CALL create_table_if_not_exists('CONTACT', '(
    `id` CHAR(36) PRIMARY KEY,
    `tenantId` CHAR(36) NOT NULL DEFAULT \'default\',
    `phone` VARCHAR(20) NOT NULL,
    `name` VARCHAR(255),
    `optInStatus` VARCHAR(20) NOT NULL DEFAULT \'PENDING\' COMMENT \'PENDING, CONFIRMED, REVOKED\',
    `attributes` JSON,
    `createdAt` DATETIME DEFAULT CURRENT_TIMESTAMP,
    `updatedAt` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY `uk_contact_tenant_phone` (`tenantId`, `phone`),
    INDEX `idx_contact_optin` (`optInStatus`),
    CONSTRAINT `fk_contact_tenant` FOREIGN KEY (`tenantId`) REFERENCES `TENANT` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci');

-- ============================================================================
-- 3. CAMPAIGN - Campanhas WhatsApp Real (separada de CAMPANHA do core)
-- Referenciada por: DELIVERY, INTERACTION, CAMPAIGN_CONTACT
-- Usa UUID (CHAR(36)) como PK, diferente de CAMPANHA que usa INT
-- ============================================================================
CALL create_table_if_not_exists('CAMPAIGN', '(
    `ID_CAMPANHA` CHAR(36) PRIMARY KEY,
    `tenantId` CHAR(36) NOT NULL DEFAULT \'default\',
    `name` VARCHAR(255) NOT NULL,
    `templateId` CHAR(36),
    `variablesMapping` JSON,
    `status` VARCHAR(30) NOT NULL DEFAULT \'DRAFT\' COMMENT \'DRAFT, SCHEDULED, RUNNING, COMPLETED, FAILED, CANCELLED\',
    `startedAt` DATETIME,
    `completedAt` DATETIME,
    `errorMessage` TEXT,
    `createdAt` DATETIME DEFAULT CURRENT_TIMESTAMP,
    `updatedAt` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX `idx_campaign_tenant` (`tenantId`),
    INDEX `idx_campaign_status` (`status`),
    CONSTRAINT `fk_campaign_tenant` FOREIGN KEY (`tenantId`) REFERENCES `TENANT` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci');

-- ============================================================================
-- 4. WHATSAPP_TEMPLATE - Templates Meta aprovados
-- Referenciada por: CAMPANHA.templateId (migração 002), CAMPAIGN.templateId, DELIVERY.templateId
-- ============================================================================
CALL create_table_if_not_exists('WHATSAPP_TEMPLATE', '(
    `id` CHAR(36) PRIMARY KEY,
    `tenantId` CHAR(36) NOT NULL DEFAULT \'default\',
    `metaTemplateId` VARCHAR(100) UNIQUE,
    `namespace` VARCHAR(100),
    `name` VARCHAR(100) NOT NULL,
    `languageCode` VARCHAR(10) NOT NULL DEFAULT \'pt_BR\',
    `category` ENUM(\'MARKETING\',\'UTILITY\',\'AUTHENTICATION\') NOT NULL,
    `status` ENUM(\'PENDING\',\'APPROVED\',\'REJECTED\',\'DELETED\') NOT NULL DEFAULT \'PENDING\',
    `components` JSON NOT NULL,
    `variables` JSON,
    `description` VARCHAR(500),
    `lastSyncedAt` DATETIME,
    `syncError` TEXT,
    `createdAt` DATETIME DEFAULT CURRENT_TIMESTAMP,
    `updatedAt` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY `uk_whatsapp_template_tenant_name_lang` (`tenantId`, `name`, `languageCode`),
    INDEX `idx_whatsapp_template_status` (`status`),
    INDEX `idx_whatsapp_template_tenant` (`tenantId`),
    CONSTRAINT `fk_whatsapp_template_tenant` FOREIGN KEY (`tenantId`) REFERENCES `TENANT` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci');

-- ============================================================================
-- 5. DELIVERY - Rastreamento de envios reais
-- Referencia: CAMPAIGN, CONTACT, WHATSAPP_TEMPLATE, TENANT
-- ============================================================================
CALL create_table_if_not_exists('DELIVERY', '(
    `id` CHAR(36) PRIMARY KEY,
    `tenantId` CHAR(36) NOT NULL DEFAULT \'default\',
    `campaignId` CHAR(36),
    `contactId` CHAR(36) NOT NULL,
    `contactPhone` VARCHAR(20) NOT NULL,
    `contactName` VARCHAR(255),
    `templateId` CHAR(36),
    `templateName` VARCHAR(100),
    `metaMessageId` VARCHAR(100) UNIQUE,
    `metaStatus` ENUM(\'QUEUED\',\'SENT\',\'DELIVERED\',\'READ\',\'FAILED\',\'EXPIRED\') NOT NULL DEFAULT \'QUEUED\',
    `variablesUsed` JSON,
    `renderedText` TEXT,
    `sentAt` DATETIME,
    `deliveredAt` DATETIME,
    `readAt` DATETIME,
    `failedAt` DATETIME,
    `errorCode` VARCHAR(50),
    `errorMessage` TEXT,
    `costUsd` DECIMAL(10,6),
    `currency` VARCHAR(3) DEFAULT \'USD\',
    `createdAt` DATETIME DEFAULT CURRENT_TIMESTAMP,
    `updatedAt` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX `idx_delivery_tenant` (`tenantId`),
    INDEX `idx_delivery_campaign` (`campaignId`),
    INDEX `idx_delivery_contact` (`contactId`),
    INDEX `idx_delivery_status` (`metaStatus`),
    INDEX `idx_delivery_meta_msg` (`metaMessageId`),
    CONSTRAINT `fk_delivery_tenant` FOREIGN KEY (`tenantId`) REFERENCES `TENANT` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT `fk_delivery_campaign` FOREIGN KEY (`campaignId`) REFERENCES `CAMPAIGN` (`ID_CAMPANHA`) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT `fk_delivery_contact` FOREIGN KEY (`contactId`) REFERENCES `CONTACT` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT `fk_delivery_template` FOREIGN KEY (`templateId`) REFERENCES `WHATSAPP_TEMPLATE` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci');

-- ============================================================================
-- 6. INTERACTION - Mensagens inbound/outbound
-- Referencia: CAMPAIGN, DELIVERY, CONTACT, TENANT
-- ============================================================================
CALL create_table_if_not_exists('INTERACTION', '(
    `id` CHAR(36) PRIMARY KEY,
    `tenantId` CHAR(36) NOT NULL DEFAULT \'default\',
    `contactId` CHAR(36),
    `contactPhone` VARCHAR(20),
    `contactName` VARCHAR(255),
    `direction` ENUM(\'INBOUND\',\'OUTBOUND\') NOT NULL,
    `type` ENUM(\'TEXT\',\'IMAGE\',\'VIDEO\',\'DOCUMENT\',\'AUDIO\',\'LOCATION\',\'CONTACT\',\'BUTTON\',\'LIST\',\'REACTION\') NOT NULL DEFAULT \'TEXT\',
    `content` TEXT,
    `mediaUrl` TEXT,
    `mediaType` VARCHAR(50),
    `mimeType` VARCHAR(100),
    `fileSize` INT,
    `messageId` VARCHAR(100),
    `messageTimestamp` BIGINT,
    `campaignId` CHAR(36),
    `deliveryId` CHAR(36),
    `processed` TINYINT(1) DEFAULT 0,
    `assignedTo` CHAR(36),
    `respondedAt` DATETIME,
    `responseText` TEXT,
    `createdAt` DATETIME DEFAULT CURRENT_TIMESTAMP,
    INDEX `idx_interaction_tenant_created` (`tenantId`, `createdAt`),
    INDEX `idx_interaction_contact` (`contactId`),
    INDEX `idx_interaction_processed` (`processed`),
    INDEX `idx_interaction_campaign` (`campaignId`),
    INDEX `idx_interaction_delivery` (`deliveryId`),
    CONSTRAINT `fk_interaction_tenant` FOREIGN KEY (`tenantId`) REFERENCES `TENANT` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT `fk_interaction_campaign` FOREIGN KEY (`campaignId`) REFERENCES `CAMPAIGN` (`ID_CAMPANHA`) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT `fk_interaction_delivery` FOREIGN KEY (`deliveryId`) REFERENCES `DELIVERY` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT `fk_interaction_contact` FOREIGN KEY (`contactId`) REFERENCES `CONTACT` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci');

-- ============================================================================
-- 7. WEBHOOK_EVENT - Idempotência de webhooks
-- Referencia: TENANT
-- ============================================================================
CALL create_table_if_not_exists('WEBHOOK_EVENT', '(
    `id` CHAR(36) PRIMARY KEY,
    `tenantId` CHAR(36) NOT NULL DEFAULT \'default\',
    `eventId` VARCHAR(100) UNIQUE NOT NULL,
    `eventType` VARCHAR(50) NOT NULL,
    `payload` JSON NOT NULL,
    `processed` TINYINT(1) DEFAULT 0,
    `processedAt` DATETIME,
    `error` TEXT,
    `retryCount` INT DEFAULT 0,
    `createdAt` DATETIME DEFAULT CURRENT_TIMESTAMP,
    INDEX `idx_webhook_tenant_processed` (`tenantId`, `processed`),
    INDEX `idx_webhook_event_id` (`eventId`),
    CONSTRAINT `fk_webhook_tenant` FOREIGN KEY (`tenantId`) REFERENCES `TENANT` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci');

-- ============================================================================
-- 8. BLOCKLIST - Lista de bloqueio/opt-out
-- Referencia: TENANT
-- ============================================================================
CALL create_table_if_not_exists('BLOCKLIST', '(
    `id` CHAR(36) PRIMARY KEY,
    `tenantId` CHAR(36) NOT NULL DEFAULT \'default\',
    `phone` VARCHAR(20) NOT NULL,
    `reason` VARCHAR(500),
    `source` VARCHAR(50),
    `sourceId` VARCHAR(100),
    `active` TINYINT(1) DEFAULT 1,
    `expiresAt` DATETIME,
    `createdAt` DATETIME DEFAULT CURRENT_TIMESTAMP,
    `createdBy` CHAR(36),
    UNIQUE KEY `uk_blocklist_tenant_phone` (`tenantId`, `phone`),
    INDEX `idx_blocklist_expires` (`expiresAt`),
    CONSTRAINT `fk_blocklist_tenant` FOREIGN KEY (`tenantId`) REFERENCES `TENANT` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci');

-- ============================================================================
-- 9. TENANT_WHATSAPP_CONFIG - Configuração WhatsApp por tenant
-- Referencia: TENANT
-- ============================================================================
CALL create_table_if_not_exists('TENANT_WHATSAPP_CONFIG', '(
    `tenantId` CHAR(36) PRIMARY KEY,
    `evolutionUrl` VARCHAR(255),
    `evolutionApiKey` VARCHAR(255),
    `instanceName` VARCHAR(100) DEFAULT \'default\',
    `metaWabaId` VARCHAR(100),
    `metaAccessToken` TEXT,
    `metaPhoneNumberId` VARCHAR(50),
    `webhookUrl` VARCHAR(500),
    `webhookVerifyToken` VARCHAR(255),
    `defaultLanguage` VARCHAR(10) DEFAULT \'pt_BR\',
    `defaultCountryCode` VARCHAR(10) DEFAULT \'55\',
    `timezone` VARCHAR(50) DEFAULT \'America/Sao_Paulo\',
    `dailyLimit` INT DEFAULT 1000,
    `rateLimitPerSecond` DECIMAL(5,2) DEFAULT 10.00,
    `requireOptIn` TINYINT(1) DEFAULT 1,
    `blocklistEnabled` TINYINT(1) DEFAULT 1,
    `retentionDays` INT DEFAULT 365,
    `createdAt` DATETIME DEFAULT CURRENT_TIMESTAMP,
    `updatedAt` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT `fk_tenant_whatsapp_config` FOREIGN KEY (`tenantId`) REFERENCES `TENANT` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci');

-- Inserir config padrão se não existir
INSERT IGNORE INTO `TENANT_WHATSAPP_CONFIG` (`tenantId`) VALUES ('default');

-- ============================================================================
-- 10. CAMPAIGN_CONTACT - Relacionamento N:M Campanha-Contato
-- Referencia: CAMPAIGN, CONTACT
-- ============================================================================
CALL create_table_if_not_exists('CAMPAIGN_CONTACT', '(
    `campaignId` CHAR(36) NOT NULL,
    `contactId` CHAR(36) NOT NULL,
    `variablesMapping` JSON,
    `addedAt` DATETIME DEFAULT CURRENT_TIMESTAMP,
    `addedBy` CHAR(36),
    PRIMARY KEY (`campaignId`, `contactId`),
    INDEX `idx_campaign_contact_contact` (`contactId`),
    CONSTRAINT `fk_campaign_contact_campaign` FOREIGN KEY (`campaignId`) REFERENCES `CAMPAIGN` (`ID_CAMPANHA`) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT `fk_campaign_contact_contact` FOREIGN KEY (`contactId`) REFERENCES `CONTACT` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci');

-- ============================================================================
-- 11. UTILIZA - Relacionamento N:M Campanha-Canal (do core)
-- Referencia: CAMPANHA, CANAL_DIVULGACAO
-- ============================================================================
CALL create_table_if_not_exists('UTILIZA', '(
    `ID_CAMPANHA` INT NOT NULL,
    `ID_CANAL` INT NOT NULL,
    PRIMARY KEY (`ID_CAMPANHA`, `ID_CANAL`),
    INDEX `idx_utiliza_canal` (`ID_CANAL`),
    CONSTRAINT `fk_utiliza_campanha` FOREIGN KEY (`ID_CAMPANHA`) REFERENCES `CAMPANHA` (`ID_CAMPANHA`) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT `fk_utiliza_canal` FOREIGN KEY (`ID_CANAL`) REFERENCES `CANAL_DIVULGACAO` (`ID_CANAL`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci');

-- ============================================================================
-- FK templateId em CAMPANHA (core) para WHATSAPP_TEMPLATE
-- ============================================================================
DELIMITER //
CREATE PROCEDURE IF NOT EXISTS `add_fk_campanha_template`()
BEGIN
    DECLARE fk_exists INT DEFAULT 0;
    DECLARE col_exists INT DEFAULT 0;
    SELECT COUNT(*) INTO fk_exists
    FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'CAMPANHA'
      AND CONSTRAINT_NAME = 'fk_campanha_template'
      AND CONSTRAINT_TYPE = 'FOREIGN KEY';
    IF fk_exists = 0 THEN
        -- Verificar se coluna templateId existe
        SELECT COUNT(*) INTO col_exists
        FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'CAMPANHA'
          AND COLUMN_NAME = 'templateId';
        IF col_exists = 1 THEN
            ALTER TABLE `CAMPANHA`
            ADD CONSTRAINT `fk_campanha_template` FOREIGN KEY (`templateId`)
                REFERENCES `WHATSAPP_TEMPLATE` (`id`)
                ON DELETE SET NULL ON UPDATE CASCADE;
        END IF;
    END IF;
END//
DELIMITER ;

CALL add_fk_campanha_template();

-- ============================================================================
-- TRIGGERS FUNCIONARIO
-- ============================================================================

-- 1. Trigger BEFORE INSERT em FUNCIONARIO - validar especialização
DELIMITER //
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

-- 2. Trigger BEFORE UPDATE em FUNCIONARIO - especialização imutável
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

-- 3. Trigger BEFORE INSERT em RESPONSAVEL_DIVULGACAO - validar especialização correspondente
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

-- 4. Trigger BEFORE INSERT em ATENDENTE_WHATSAPP - validar especialização correspondente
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

-- 5. Trigger BEFORE UPDATE em RESPONSAVEL_DIVULGACAO - evitar ciclos de supervisão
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

-- ============================================================================
-- LIMPEZA DE PROCEDURES AUXILIARES
-- ============================================================================
DROP PROCEDURE IF EXISTS `create_table_if_not_exists`;
DROP PROCEDURE IF EXISTS `add_fk_if_not_exists`;
DROP PROCEDURE IF EXISTS `add_fk_campanha_template`;

-- ============================================================================
-- VERIFICAÇÃO FINAL
-- ============================================================================
SELECT 'Schema completo RSouza - Tabelas criadas/verificadas' AS status;
SHOW TABLES;