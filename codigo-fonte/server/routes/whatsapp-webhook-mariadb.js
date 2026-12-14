/**
 * Webhook Evolution API para MariaDB
 * Adaptado de whatsapp-webhook.js para usar pool MariaDB (pool.execute)
 * Mantém idempotência via tabela WEBHOOK_EVENT e INTERACTION
 */

import { randomBytes } from 'node:crypto';

/**
 * Handler principal do webhook Evolution API
 * @param {Object} pool - Pool MariaDB
 * @returns {Function} Handler Express
 */
export function whatsappWebhookHandler(pool) {
  return async function handleWhatsAppWebhook(req, res) {
    // ===== Validação de segredo compartilhado (OBRIGATÓRIO) =====
    const webhookSecret = process.env.EVOLUTION_WEBHOOK_SECRET;
    if (!webhookSecret) {
      console.error('❌ EVOLUTION_WEBHOOK_SECRET não configurado no .env');
      return res.status(500).json({ error: 'Webhook secret não configurado no servidor' });
    }

    // Verifica segredo no header OU query param (compatível Evolution API)
    const secretFromHeader = req.headers['x-webhook-secret'];
    const secretFromQuery = req.query.token || req.query.secret;
    const providedSecret = secretFromHeader || secretFromQuery;

    if (!providedSecret || providedSecret !== webhookSecret) {
      console.warn(`⚠️ Webhook rejeitado: segredo inválido (header: ${!!secretFromHeader}, query: ${!!secretFromQuery})`);
      return res.status(401).json({ error: 'Segredo do webhook inválido' });
    }

    const startTime = Date.now();

    try {
      const { event, data, instance, tenantId } = req.body;

      // Verifica se é nossa instância
      const expectedInstance = process.env.EVOLUTION_INSTANCE || 'rsouza';
      if (instance !== expectedInstance) {
        console.warn(`Webhook ignorado: instância ${instance} != ${expectedInstance}`);
        return res.status(200).send('OK');
      }

      const tenantIdFromReq = req.tenantId || 'default';

      // Log do webhook recebido
      console.log(`📥 Webhook: ${event} | Instance: ${instance} | Tenant: ${tenantIdFromReq}`);

      // Registra evento para idempotência
      const eventId = `${event}_${data?.key?.id || data?.messageId || Date.now()}_${randomBytes(3).toString('hex')}`;
      await registerWebhookEvent(pool, tenantIdFromReq, eventId, event, req.body);

      // Verifica idempotência
      const existing = await pool.execute(
        'SELECT 1 FROM WEBHOOK_EVENT WHERE eventId = ? AND processed = 1',
        [eventId]
      );
      if (existing[0].length > 0) {
        console.log(`⚠️ Evento duplicado ignorado: ${eventId}`);
        return res.status(200).send('OK');
      }

      try {
        switch (event) {
          case 'messages.upsert':
            await handleIncomingMessage(pool, data, tenantIdFromReq);
            break;
          case 'messages.update':
            await handleMessageUpdate(pool, data, tenantIdFromReq);
            break;
          case 'messages.delete':
            await handleMessageDelete(pool, data, tenantIdFromReq);
            break;
          case 'connection.update':
            await handleConnectionUpdate(pool, data);
            break;
          case 'send.status':
            await handleStatusUpdate(pool, data);
            break;
          case 'template.status':
            await handleTemplateStatusUpdate(pool, data);
            break;
          case 'qrCode.updated':
            await handleQRCodeUpdate(data);
            break;
          default:
            console.log(`Evento não tratado: ${event}`);
        }

        // Marca como processado
        await markWebhookProcessed(pool, eventId);
        res.status(200).send('OK');
      } catch (error) {
        await markWebhookError(pool, eventId, error);
        throw error;
      }
    } catch (error) {
      console.error('❌ Erro no webhook:', error);
      res.status(500).send('Internal Server Error');
    }
  };
}

async function registerWebhookEvent(pool, tenantId, eventId, eventType, payload) {
  try {
    await pool.execute(
      `INSERT IGNORE INTO WEBHOOK_EVENT (id, tenantId, eventId, eventType, payload, createdAt)
       VALUES (?, ?, ?, ?, ?, NOW())`,
      [`evt_${Date.now()}_${randomBytes(4).toString('hex')}`, tenantId, eventId, eventType, JSON.stringify(payload)]
    );
  } catch (e) {
    // Ignora duplicatas
  }
}

async function markWebhookProcessed(pool, eventId) {
  await pool.execute(
    `UPDATE WEBHOOK_EVENT SET processed = 1, processedAt = NOW() WHERE eventId = ?`,
    [eventId]
  );
}

async function markWebhookError(pool, eventId, error) {
  await pool.execute(
    `UPDATE WEBHOOK_EVENT SET processed = 1, processedAt = NOW(), error = ?, retryCount = retryCount + 1 WHERE eventId = ?`,
    [error.message, eventId]
  );
}

async function handleIncomingMessage(pool, data, tenantId) {
  if (!data?.messages || !Array.isArray(data.messages)) return;

  for (const message of data.messages) {
    // Ignora mensagens próprias
    if (message.key?.fromMe) continue;

    const messageId = message.key?.id;
    const timestamp = message.messageTimestamp;
    const messageType = Object.keys(message.message || {})[0] || 'unknown';
    const messageContent = message.message;

    // ===== IDEMPOTÊNCIA: Verifica se mensagem já foi processada =====
    const [existing] = await pool.execute(
      `SELECT id FROM INTERACTION WHERE tenantId = ? AND messageId = ?`,
      [tenantId, message.key?.id]
    );
    
    if (existing.length > 0) {
      console.log(`⚠️ Mensagem duplicada ignorada: ${message.key?.id}`);
      continue;
    }

    const from = message.key?.remoteJid?.replace('@s.whatsapp.net', '') || '';

    // Busca ou cria contato
    let [contactRows] = await pool.execute(
      `SELECT * FROM CONTACT WHERE tenantId = ? AND phone = ?`,
      [tenantId, from]
    );

    let contactId = null;
    if (contactRows.length === 0) {
      // Cria contato novo se não existir
      contactId = `contact_${Date.now()}_${randomBytes(4).toString('hex')}`;
      await pool.execute(
        `INSERT INTO CONTACT (id, tenantId, phone, name, optInStatus, createdAt)
         VALUES (?, ?, ?, ?, 'PENDING', NOW())`,
        [contactId, tenantId, from, `Contato ${from}`]
      );
    } else {
      contactId = contactRows[0].id;
    }

    // Extrai conteúdo da mensagem
    let content = '';
    let mediaUrl = '';
    let mediaType = '';
    let mimeType = '';
    let fileSize = 0;

    const msg = messageContent || {};
    
    if (msg.conversation) {
      content = msg.conversation;
    } else if (msg.extendedTextMessage?.text) {
      content = msg.extendedTextMessage.text;
    } else if (msg.imageMessage) {
      content = msg.imageMessage.caption || '';
      mediaUrl = msg.imageMessage.url;
      mediaType = 'image';
      mimeType = msg.imageMessage.mimetype;
      fileSize = msg.imageMessage.fileLength;
    } else if (msg.videoMessage) {
      content = msg.videoMessage.caption || '';
      mediaUrl = msg.videoMessage.url;
      mediaType = 'video';
      mimeType = msg.videoMessage.mimetype;
      fileSize = msg.videoMessage.fileLength;
    } else if (msg.documentMessage) {
      content = msg.documentMessage.caption || '';
      mediaUrl = msg.documentMessage.url;
      mediaType = 'document';
      mimeType = msg.documentMessage.mimetype;
      fileSize = msg.documentMessage.fileLength;
    } else if (msg.audioMessage) {
      mediaUrl = msg.audioMessage.url;
      mediaType = 'audio';
      mimeType = msg.audioMessage.mimetype;
      fileSize = msg.audioMessage.fileLength;
    } else if (msg.stickerMessage) {
      mediaType = 'sticker';
      mediaUrl = msg.stickerMessage.url;
    } else if (msg.locationMessage) {
      content = `Localização: ${msg.locationMessage.latitude}, ${msg.locationMessage.longitude}`;
      if (msg.locationMessage.name) content += ` - ${msg.locationMessage.name}`;
      if (msg.locationMessage.address) content += ` - ${msg.locationMessage.address}`;
    } else if (msg.contactMessage) {
      const contacts = msg.contactMessage.contacts || [];
      content = contacts.map((c) => `${c.name?.formattedName || ''} - ${c.phones?.[0]?.phone || ''}`).join(', ');
    } else if (msg.buttonsResponseMessage) {
      content = `Botão: ${msg.buttonsResponseMessage.selectedButtonId} - ${msg.buttonsResponseMessage.selectedDisplayText}`;
    } else if (msg.listResponseMessage) {
      const selections = msg.listResponseMessage.selections || [];
      content = `Lista: ${selections.map((s) => `${s.title} - ${s.description}`).join(', ')}`;
    } else if (msg.reactionMessage) {
      content = `Reação: ${msg.reactionMessage.emoji} à mensagem ${msg.reactionMessage.key?.id}`;
    }

    // Salva interação com processed = 1 (já processada)
    const interactionId = `int_${Date.now()}_${randomBytes(4).toString('hex')}`;
    await pool.execute(
      `INSERT INTO INTERACTION (
        id, tenantId, contactId, contactPhone, contactName,
        direction, type, content, mediaUrl, mediaType, mimeType, fileSize,
        messageId, messageTimestamp, processed, createdAt
      ) VALUES (?, ?, ?, ?, ?, 'INBOUND', ?, ?, ?, ?, ?, ?, ?, 1, NOW())`,
      [
        interactionId,
        tenantId,
        contactId,
        from,
        'Contato',
        messageType,
        content,
        mediaUrl,
        mediaType,
        mimeType,
        fileSize,
        messageId,
        timestamp
      ]
    );

    console.log(`✅ Interação salva: ${interactionId}`);
  }
}

async function handleMessageUpdate(pool, data, tenantId) {
  // Evolution API v2.3.8 pode enviar messageId em data.key.id, data.keyId, data.messageId ou data.key?.id
  const messageId = data.key?.id || data.keyId || data.messageId || data.key?.messageId;
  
  if (!messageId) {
    console.warn('⚠️ Message update ignorado: messageId não encontrado no payload', { keys: Object.keys(data) });
    return;
  }

  const messageContent = data.message;

  if (!messageContent) {
    console.warn('⚠️ Message update ignorado: conteúdo da mensagem ausente', { messageId });
    return;
  }

  // Extrai novo conteúdo
  let newContent = '';
  const msg = messageContent || {};

  if (msg.conversation) {
    newContent = msg.conversation;
  } else if (msg.extendedTextMessage?.text) {
    newContent = msg.extendedTextMessage.text;
  } else if (msg.imageMessage) {
    newContent = msg.imageMessage.caption || '[Imagem]';
  } else if (msg.videoMessage) {
    newContent = msg.videoMessage.caption || '[Vídeo]';
  } else if (msg.documentMessage) {
    newContent = msg.documentMessage.caption || '[Documento]';
  } else if (msg.audioMessage) {
    newContent = '[Áudio]';
  } else if (msg.stickerMessage) {
    newContent = '[Sticker]';
  } else if (msg.locationMessage) {
    newContent = `Localização: ${msg.locationMessage.latitude}, ${msg.locationMessage.longitude}`;
    if (msg.locationMessage.name) content += ` - ${msg.locationMessage.name}`;
    if (msg.locationMessage.address) content += ` - ${msg.locationMessage.address}`;
  } else if (msg.contactMessage) {
    const contacts = msg.contactMessage.contacts || [];
    newContent = contacts.map((c) => `${c.name?.formattedName || ''} - ${c.phones?.[0]?.phone || ''}`).join(', ');
  } else if (msg.buttonsResponseMessage) {
    newContent = `Botão: ${msg.buttonsResponseMessage.selectedButtonId} - ${msg.buttonsResponseMessage.selectedDisplayText}`;
  } else if (msg.listResponseMessage) {
    const selections = msg.listResponseMessage.selections || [];
    newContent = `Lista: ${selections.map((s) => `${s.title} - ${s.description}`).join(', ')}`;
  } else if (msg.reactionMessage) {
    newContent = `Reação: ${msg.reactionMessage.emoji} à mensagem ${msg.reactionMessage.key?.id}`;
  }

  // Atualiza a interação existente
  const [result] = await pool.execute(
    `UPDATE INTERACTION 
     SET content = ?, messageTimestamp = ?
     WHERE messageId = ? AND tenantId = ?`,
    [newContent, Math.floor(Date.now() / 1000), messageId, tenantId]
  );

  if (result.affectedRows > 0) {
    console.log(`✅ Mensagem atualizada: ${messageId} -> ${newContent.substring(0, 50)}...`);
  } else {
    console.log(`⚠️ Mensagem não encontrada para atualização: ${messageId}`);
  }
}

/**
 * Trata deleção de mensagem
 * Como não há campo 'deleted' na tabela INTERACTION, marca o conteúdo como deletado
 * sem remover o registro (preserva histórico e idempotência)
 */
async function handleMessageDelete(pool, data, tenantId) {
  if (!data?.keys || !Array.isArray(data.keys)) {
    console.warn('⚠️ Message delete ignorado: keys ausente ou inválido');
    return;
  }

  for (const key of data.keys) {
    const messageId = key.id;
    if (!messageId) continue;

    // Marca como deletado prefixando o conteúdo (não remove registro para preservar histórico/idempotência)
    const [result] = await pool.execute(
      `UPDATE INTERACTION 
       SET content = CONCAT('[DELETADO] ', content)
       WHERE messageId = ? AND tenantId = ? AND content NOT LIKE '[DELETADO] %'`,
      [messageId, tenantId]
    );

    if (result.affectedRows > 0) {
      console.log(`✅ Mensagem marcada como deletada: ${messageId}`);
    } else {
      console.log(`⚠️ Mensagem não encontrada para deleção: ${messageId}`);
    }
  }
}

/**
 * Previne regressão de status - não permite voltar para status anterior
 */
const statusOrder = {
  'QUEUED': 0,
  'SENT': 1,
  'DELIVERED': 2,
  'READ': 3,
  'FAILED': 4,
  'EXPIRED': 4
};

function canUpdateStatus(currentStatus, newStatus) {
  const currentOrder = statusOrder[currentStatus] ?? -1;
  const newOrder = statusOrder[newStatus] ?? -1;
  // Permite atualizar apenas se novo status for igual ou maior (mais avançado)
  // FAILED/EXPIRED são terminais
  if (currentOrder === 4) return false; // Já está em status terminal
  return newOrder >= currentOrder;
}

async function handleStatusUpdate(pool, data) {
  // Evolution API v2.3.8 pode enviar messageId em data.messageId OU data.key.id
  // Webhook send.status usa data.key.id como identificador principal
  const messageId = data.key?.id || data.messageId || data.keyId;
  const { status, timestamp, errorCode, errorMessage } = data;

  if (!messageId) {
    console.warn('⚠️ Status update ignorado: messageId/keyId não encontrado no payload', { data });
    return;
  }

  const statusMap = {
    'SENT': 'SENT',
    'DELIVERED': 'DELIVERED',
    'READ': 'READ',
    'FAILED': 'FAILED',
    'EXPIRED': 'EXPIRED'
  };

  const mappedStatus = statusMap[data.status] || data.status;
  const ts = timestamp ? new Date(timestamp * 1000).toISOString().replace('T', ' ').substring(0, 19) : new Date().toISOString().replace('T', ' ').substring(0, 19);

  console.log(`📊 Status update: ${messageId} -> ${mappedStatus}`);

  // 1. Busca entrega atual
  const [deliveryRows] = await pool.execute(
    `SELECT id, metaStatus, contactId, campaignId FROM DELIVERY WHERE metaMessageId = ?`,
    [messageId]
  );

  if (deliveryRows.length === 0) {
    // Mensagem não encontrada em DELIVERY - pode ser mensagem individual não rastreada
    // Registra log mas não cria registro fictício
    console.warn(`⚠️ Status update para messageId não encontrado em DELIVERY: ${messageId}`);
    
    // Verifica se existe em INTERACTION (inbound)
    const [interactionRows] = await pool.execute(
      `SELECT id FROM INTERACTION WHERE messageId = ?`,
      [messageId]
    );
    
    if (interactionRows.length > 0) {
      // É mensagem inbound - atualiza timestamp se necessário
      console.log(`ℹ️ Status update para mensagem inbound (INTERACTION): ${messageId}`);
    }
    return;
  }

  const delivery = deliveryRows[0];
  
  // Previne regressão de status
  if (!canUpdateStatus(delivery.metaStatus, mappedStatus)) {
    console.warn(`⚠️ Regressão de status bloqueada: ${delivery.metaStatus} -> ${mappedStatus} para ${messageId}`);
    return;
  }

  const updates = ['metaStatus = ?'];
  const values = [mappedStatus];

  if (mappedStatus === 'DELIVERED') {
    updates.push('deliveredAt = ?');
    values.push(ts);
  }
  if (mappedStatus === 'READ') {
    updates.push('readAt = ?');
    values.push(ts);
  }
  if (mappedStatus === 'FAILED') {
    updates.push('failedAt = ?');
    values.push(ts);
    if (errorMessage) {
      updates.push('errorCode = ?');
      values.push(errorCode);
      updates.push('errorMessage = ?');
      values.push(errorMessage);
    }
  }
  if (mappedStatus === 'SENT') {
    // Verifica se já tem sentAt
    if (!deliveryRows[0].sentAt) {
      updates.push('sentAt = ?');
      values.push(ts);
    }
  }

  values.push(messageId);
  
  const [result] = await pool.execute(
    `UPDATE DELIVERY 
     SET ${updates.join(', ')}, updatedAt = NOW()
     WHERE metaMessageId = ?`,
    values
  );

  // 2. Atualiza INTERACTION correspondente (OUTBOUND)
  if (result.affectedRows > 0) {
    const interactionUpdates = [];
    const interactionValues = [];
    
    if (mappedStatus === 'DELIVERED' || mappedStatus === 'READ') {
      interactionUpdates.push('processed = 1');
    }
    if (mappedStatus === 'FAILED') {
      interactionUpdates.push('processed = 1');
      // Opcional: adicionar campo de erro na interaction
    }
    
    if (interactionUpdates.length > 0) {
      await pool.execute(
        `UPDATE INTERACTION 
         SET ${interactionUpdates.join(', ')}
         WHERE deliveryId = ? AND direction = 'OUTBOUND'`,
        [delivery.id]
      );
    }
  }

  console.log(`✅ Status atualizado: ${messageId} -> ${mappedStatus} (${result.affectedRows} rows DELIVERY)`);
}

async function handleConnectionUpdate(pool, data) {
  console.log(`🔗 Connection update: ${data.instance} -> ${data.state}`);
  
  // Atualiza timestamp da config para indicar atividade; 
  // a tabela TENANT_WHATSAPP_CONFIG não tem coluna connectionState
  await pool.execute(
    `INSERT INTO TENANT_WHATSAPP_CONFIG (tenantId, instanceName, updatedAt)
     VALUES ('default', ?, NOW())
     ON DUPLICATE KEY UPDATE
       instanceName = VALUES(instanceName),
       updatedAt = NOW()`,
    [data.instance]
  );
}

async function handleTemplateStatusUpdate(pool, data) {
  console.log(`📋 Template status: ${data.templateId} -> ${data.status}`);
  
  await pool.execute(
    `UPDATE WHATSAPP_TEMPLATE 
     SET status = ?, lastSyncedAt = NOW(), syncError = ?
     WHERE metaTemplateId = ?`,
    [data.status, data.reason || null, data.templateId]
  );
}

async function handleQRCodeUpdate(data) {
  console.log(`📱 QR Code atualizado para instância: ${data.instance}`);
  // Pode notificar frontend via WebSocket se necessário
}