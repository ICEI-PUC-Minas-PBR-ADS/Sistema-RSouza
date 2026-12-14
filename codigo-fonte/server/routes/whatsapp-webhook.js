async function handleWhatsAppWebhook(req, res, gateway, dbInstance) {
  const startTime = Date.now()
  
  try {
    const { event, data, instance, tenantId } = req.body

    // Verifica se é nossa instância
    const expectedInstance = process.env.EVOLUTION_INSTANCE || 'rsouza'
    if (instance !== expectedInstance) {
      console.warn(`Webhook ignorado: instância ${instance} != ${expectedInstance}`)
      return res.status(200).send('OK')
    }

    const tenantIdFromReq = req.tenantId || 'default'

    // Log do webhook recebido
    console.log(`📥 Webhook: ${event} | Instance: ${instance} | Tenant: ${tenantIdFromReq}`)

    // Registra evento para idempotência
    const eventId = `${event}_${data?.key?.id || data?.messageId || Date.now()}_${Math.random().toString(36).substr(2,6)}`
    await registerWebhookEvent(tenantIdFromReq, eventId, event, req.body, dbInstance)

    // Verifica idempotência
    const existing = dbInstance.prepare('SELECT 1 FROM WEBHOOK_EVENT WHERE eventId = ? AND processed = 1').get(eventId)
    if (existing) {
      console.log(`⚠️ Evento duplicado ignorado: ${eventId}`)
      return res.status(200).send('OK')
    }

    try {
      switch (event) {
        case 'messages.upsert':
          await handleIncomingMessage(data, tenantIdFromReq, dbInstance)
          break
        case 'connection.update':
          await handleConnectionUpdate(data, dbInstance)
          break
        case 'send.status':
          await handleStatusUpdate(data, dbInstance)
          break
        case 'template.status':
          await handleTemplateStatusUpdate(data, dbInstance)
          break
        case 'qrCode.updated':
          await handleQRCodeUpdate(data)
          break
        default:
          console.log(`Evento não tratado: ${event}`)
      }

      // Marca como processado
      await markWebhookProcessed(eventId, dbInstance)
      res.status(200).send('OK')
    } catch (error) {
      await markWebhookError(eventId, error, dbInstance)
      throw error
    }
  } catch (error) {
    console.error('❌ Erro no webhook:', error)
    res.status(500).send('Internal Server Error')
  }
}

async function registerWebhookEvent(tenantId, eventId, eventType, payload, dbInstance) {
  try {
    dbInstance.prepare(`
      INSERT OR IGNORE INTO WEBHOOK_EVENT (id, tenantId, eventId, eventType, payload, createdAt)
      VALUES (?, ?, ?, ?, ?, datetime('now'))
    `).run(`evt_${Date.now()}_${Math.random().toString(36).substr(2,9)}`, tenantId, eventId, eventType, JSON.stringify(payload))
  } catch (e) {
    // Ignora duplicatas
  }
}

async function markWebhookProcessed(eventId, dbInstance) {
  dbInstance.prepare(`UPDATE WEBHOOK_EVENT SET processed = 1, processedAt = datetime('now') WHERE eventId = ?`).run(eventId)
}

async function markWebhookError(eventId, error, dbInstance) {
  dbInstance.prepare(`UPDATE WEBHOOK_EVENT SET processed = 1, processedAt = datetime('now'), error = ?, retryCount = retryCount + 1 WHERE eventId = ?`).run(error.message, eventId)
}

async function handleIncomingMessage(data, tenantId, dbInstance) {
  for (const message of data.messages) {
    // Ignora mensagens próprias
    if (message.key.fromMe) continue

    const from = message.key.remoteJid?.replace('@s.whatsapp.net', '') || ''
    const messageId = message.key.id
    const timestamp = message.messageTimestamp
    const messageType = Object.keys(message.message || {})[0] || 'unknown'
    const messageContent = message.message

    console.log(`📨 Mensagem recebida de ${from}: ${messageType}`)

    // Busca ou cria contato
    let contact = dbInstance.prepare(`
      SELECT * FROM CONTACT WHERE tenantId = ? AND phone = ?
    `).get(tenantId, from)

    if (!contact) {
      // Cria contato novo se não existir
      const contactId = `contact_${Date.now()}_${Math.random().toString(36).substr(2,9)}`
      dbInstance.prepare(`
        INSERT INTO CONTACT (id, tenantId, phone, name, optInStatus, createdAt)
        VALUES (?, ?, ?, ?, 'PENDING', datetime('now'))
      `).run(contactId, tenantId, from, `Contato ${from}`)
      
      contact = { id: contactId, phone: from, tenantId, optInStatus: 'PENDING' }
    }

    // Extrai conteúdo da mensagem
    let content = ''
    let mediaUrl = ''
    let mediaType = ''
    let mimeType = ''
    let fileSize = 0

    const msg = messageContent || {}
    
    if (msg.conversation) {
      content = msg.conversation
    } else if (msg.extendedTextMessage?.text) {
      content = msg.extendedTextMessage.text
    } else if (msg.imageMessage) {
      content = msg.imageMessage.caption || ''
      mediaUrl = msg.imageMessage.url
      mediaType = 'image'
      mimeType = msg.imageMessage.mimetype
      fileSize = msg.imageMessage.fileLength
    } else if (msg.videoMessage) {
      content = msg.videoMessage.caption || ''
      mediaUrl = msg.videoMessage.url
      mediaType = 'video'
      mimeType = msg.videoMessage.mimetype
      fileSize = msg.videoMessage.fileLength
    } else if (msg.documentMessage) {
      content = msg.documentMessage.caption || ''
      mediaUrl = msg.documentMessage.url
      mediaType = 'document'
      mimeType = msg.documentMessage.mimetype
      fileSize = msg.documentMessage.fileLength
    } else if (msg.audioMessage) {
      mediaUrl = msg.audioMessage.url
      mediaType = 'audio'
      mimeType = msg.audioMessage.mimetype
      fileSize = msg.audioMessage.fileLength
    } else if (msg.stickerMessage) {
      mediaType = 'sticker'
      mediaUrl = msg.stickerMessage.url
    } else if (msg.locationMessage) {
      content = `Localização: ${msg.locationMessage.latitude}, ${msg.locationMessage.longitude}`
      if (msg.locationMessage.name) content += ` - ${msg.locationMessage.name}`
      if (msg.locationMessage.address) content += ` - ${msg.locationMessage.address}`
    } else if (msg.contactMessage) {
      const contacts = msg.contactMessage.contacts || []
      content = contacts.map((c) => `${c.name?.formattedName || ''} - ${c.phones?.[0]?.phone || ''}`).join(', ')
    } else if (msg.buttonsResponseMessage) {
      content = `Botão: ${msg.buttonsResponseMessage.selectedButtonId} - ${msg.buttonsResponseMessage.selectedDisplayText}`
    } else if (msg.listResponseMessage) {
      const selections = msg.listResponseMessage.selections || []
      content = `Lista: ${selections.map((s) => `${s.title} - ${s.description}`).join(', ')}`
    } else if (msg.reactionMessage) {
      content = `Reação: ${msg.reactionMessage.emoji} à mensagem ${msg.reactionMessage.key?.id}`
    }

    // Salva interação
    const interactionId = `int_${Date.now()}_${Math.random().toString(36).substr(2,9)}`
    dbInstance.prepare(`
      INSERT INTO INTERACTION (
        id, tenantId, contactId, contactPhone, contactName,
        direction, type, content, mediaUrl, mediaType, mimeType, fileSize,
        messageId, messageTimestamp, processed, createdAt
      ) VALUES (?, ?, ?, ?, ?, 'INBOUND', ?, ?, ?, ?, ?, 0, datetime(?/1000, 'unixepoch'))
    `).run(
      `int_${Date.now()}_${Math.random().toString(36).substr(2,9)}`,
      tenantId,
      contact?.id || null,
      from,
      'Contato',
      messageType,
      content,
      mediaUrl,
      mediaType,
      mimeType,
      0,
      messageId,
      timestamp
    )

    console.log(`✅ Interação salva`)
  }
}

async function handleStatusUpdate(data, dbInstance) {
  const { messageId, status, timestamp, errorCode, errorMessage } = data
  
  const statusMap = {
    'SENT': 'SENT',
    'DELIVERED': 'DELIVERED',
    'READ': 'READ',
    'FAILED': 'FAILED',
    'EXPIRED': 'EXPIRED'
  }

  const mappedStatus = statusMap[data.status] || data.status
  const ts = timestamp ? new Date(timestamp * 1000).toISOString() : new Date().toISOString()

  console.log(`📊 Status update: ${messageId} -> ${mappedStatus}`)

  const updates = ['metaStatus = ?']
  const values = [mappedStatus]

  if (mappedStatus === 'DELIVERED') {
    updates.push('deliveredAt = ?')
    values.push(ts)
  }
  if (mappedStatus === 'READ') {
    updates.push('readAt = ?')
    values.push(ts)
  }
  if (mappedStatus === 'FAILED') {
    updates.push('failedAt = ?')
    values.push(ts)
    if (errorMessage) {
      updates.push('errorCode = ?')
      values.push(errorCode)
      updates.push('errorMessage = ?')
      values.push(errorMessage)
    }
  }
  if (mappedStatus === 'SENT' && !values.includes('sentAt')) {
    // Se não tem sentAt, define agora
    const existing = dbInstance.prepare('SELECT sentAt FROM DELIVERY WHERE metaMessageId = ?').get(data.messageId)
    if (!existing?.sentAt) {
      updates.push('sentAt = ?')
      values.push(ts)
    }
  }

  values.push(data.messageId)
  
  const result = dbInstance.prepare(`
    UPDATE DELIVERY 
    SET ${updates.join(', ')}, updatedAt = datetime('now')
    WHERE metaMessageId = ?
  `).run(...values)

  console.log(`✅ Status atualizado: ${data.messageId} -> ${mappedStatus} (${result.changes} rows)`)
}

async function handleConnectionUpdate(data, dbInstance) {
  console.log(`🔗 Connection update: ${data.instance} -> ${data.state}`)
  
  // Salva estado para monitoramento
  dbInstance.prepare(`
    INSERT OR REPLACE INTO TENANT_WHATSAPP_CONFIG (tenantId, instanceName, connectionState, updatedAt)
    VALUES ('default', ?, ?, datetime('now'))
  `).run(data.instance, JSON.stringify(data))
}

async function handleTemplateStatusUpdate(data, dbInstance) {
  console.log(`📋 Template status: ${data.templateId} -> ${data.status}`)
  
  dbInstance.prepare(`
    UPDATE WHATSAPP_TEMPLATE 
    SET status = ?, lastSyncedAt = datetime('now'), syncError = ?
    WHERE metaTemplateId = ?
  `).run(data.status, data.reason || null, data.templateId)
}
async function handleQRCodeUpdate(data) {
  console.log(`📱 QR Code atualizado para instância: ${data.instance}`)
  // Pode notificar frontend via WebSocket se necessário
}

export { handleWhatsAppWebhook }