-- Migração 005: Criar tabelas WhatsApp Real + tabelas de suporte (TENANT, CONTACT, CAMPAIGN)
-- Data: 2026-11-26
-- Descrição: Cria tabelas para integração WhatsApp real (Evolution API / Meta Cloud API)
-- Tabelas base: TENANT, CONTACT, CAMPAIGN (referenciadas por outras)
-- Tabelas principais: WHATSAPP_TEMPLATE, DELIVERY, INTERACTION, WEBHOOK_EVENT, BLOCKLIST, TENANT_WHATSAPP_CONFIG
-- Tabela de ligação: CAMPAIGN_CONTACT
-- Seguro: Verifica existência antes de criar
-- Compatível: MariaDB 10.4.32 (usa procedures para idempotência real)
-- Ordem de execução: TENANT → CONTACT → CAMPAIGN → WHATSAPP_TEMPLATE → DELIVERY → INTERACTION → WEBHOOK_EVENT → BLOCKLIST → TENANT_WHATSAPP_CONFIG → CAMPAIGN_CONTACT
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

-- ============================================================
-- 1. TENANT - Tabela de tenants (multi-tenancy para WhatsApp)
-- Referenciada por: DELIVERY, INTERACTION, WEBHOOK_EVENT, BLOCKLIST, TENANT_WHATSAPP_CONFIG
-- ============================================================
CALL create_table_if_not_exists('TENANT', '(
    `id` CHAR(36) PRIMARY KEY,
    `name` VARCHAR(100) NOT NULL,
    `createdAt` DATETIME DEFAULT CURRENT_TIMESTAMP,
    `updatedAt` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci');

-- Inserir tenant padrão se não existir
INSERT IGNORE INTO `TENANT` (`id`, `name`) VALUES ('default', 'Default Tenant');

-- ============================================================
-- 2. CONTACT - Contatos WhatsApp (diferente de CLIENTE do core)
-- Referenciada por: DELIVERY, INTERACTION, CAMPAIGN_CONTACT
-- ============================================================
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

-- ============================================================
-- 3. CAMPAIGN - Campanhas WhatsApp Real (separada de CAMPANHA do core)
-- Referenciada por: DELIVERY, INTERACTION, CAMPAIGN_CONTACT
-- Usa UUID (CHAR(36)) como PK, diferente de CAMPANHA que usa INT
-- ============================================================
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

-- ============================================================
-- 4. WHATSAPP_TEMPLATE - Templates Meta aprovados
-- Referenciada por: CAMPANHA.templateId (migração 002), CAMPAIGN.templateId, DELIVERY.templateId
-- ============================================================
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

-- ============================================================
-- 5. DELIVERY - Rastreamento de envios reais
-- Referencia: CAMPAIGN, CONTACT, WHATSAPP_TEMPLATE, TENANT
-- ============================================================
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

-- ============================================================
-- 6. INTERACTION - Mensagens inbound/outbound
-- Referencia: CAMPAIGN, DELIVERY, CONTACT, TENANT
-- ============================================================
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

-- ============================================================
-- 7. WEBHOOK_EVENT - Idempotência de webhooks
-- Referencia: TENANT
-- ============================================================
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

-- ============================================================
-- 8. BLOCKLIST - Lista de bloqueio/opt-out
-- Referencia: TENANT
-- ============================================================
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

-- ============================================================
-- 9. TENANT_WHATSAPP_CONFIG - Configuração WhatsApp por tenant
-- Referencia: TENANT
-- ============================================================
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

-- ============================================================
-- 10. CAMPAIGN_CONTACT - Relacionamento N:M Campanha-Contato
-- Referencia: CAMPAIGN, CONTACT
-- ============================================================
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

-- ============================================================
-- 11. Adicionar FK templateId em CAMPANHA (core) para WHATSAPP_TEMPLATE
-- Executado após WHATSAPP_TEMPLATE existir
-- ============================================================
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

-- Verificação final
SELECT 'Migração 005 concluída - Tabelas WhatsApp criadas' AS status;
SHOW TABLES LIKE 'TENANT';
SHOW TABLES LIKE 'CONTACT';
SHOW TABLES LIKE 'CAMPAIGN';
SHOW TABLES LIKE 'WHATSAPP_TEMPLATE';
SHOW TABLES LIKE 'DELIVERY';
SHOW TABLES LIKE 'INTERACTION';
SHOW TABLES LIKE 'WEBHOOK_EVENT';
SHOW TABLES LIKE 'BLOCKLIST';
SHOW TABLES LIKE 'TENANT_WHATSAPP_CONFIG';
SHOW TABLES LIKE 'CAMPAIGN_CONTACT';

-- Limpeza
DROP PROCEDURE IF EXISTS `create_table_if_not_exists`;
DROP PROCEDURE IF EXISTS `add_fk_if_not_exists`;
DROP PROCEDURE IF EXISTS `add_fk_campanha_template`;