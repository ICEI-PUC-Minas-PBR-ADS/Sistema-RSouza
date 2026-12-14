import { EvolutionGateway } from '../evolution-gateway.js'
import { fail } from '../errors.js'
import { mariaDbDateTime } from '../mariadb-app.js'
import { createHash, randomUUID } from 'crypto'

/**
 * @typedef {Object} CampaignExecutionResult
 * @property {number} campaignId
 * @property {number} totalRecipients
 * @property {number} sent
 * @property {number} failed
 * @property {Array<{cnpj: string, phone: string, error: string}>} errors
 * @property {string[]} deliveryIds
 * @property {string} startedAt
 * @property {string} [completedAt]
 */

/**
 * MariaDB-compatible Real Campaign Executor
 * Uses MariaDB pool (pool.execute) instead of SQLite
 * Compatible with Evolution API v2.3.8 (WHATSAPP-BAILEYS)
 * Uses sendText with content from publicacao_canal
 */
export class MariaDbCampaignExecutor {
  /**
   * @param {EvolutionGateway} gateway
   * @param {Object} [config]
   * @param {number} [config.rateLimitPerSecond]
   * @param {number} [config.maxRetries]
   * @param {number} [config.retryDelay]
   * @param {number} [config.batchSize]
   * @param {Object} pool - MariaDB pool
   */
  constructor(gateway, config, pool) {
    this.gateway = gateway
    this.config = {
      rateLimitPerSecond: config?.rateLimitPerSecond || 10,
      maxRetries: config?.maxRetries || 0, // Sem retry automático para evitar duplicatas
      retryDelay: config?.retryDelay || 1000,
      batchSize: config?.batchSize || 1
    }
    this.pool = pool
  }

  setGateway(gateway) {
    this.gateway = gateway
  }

  /**
   * Execute a campaign with real sending via Evolution API using sendText
   * @param {number} campaignId - ID_CAMPANHA from campanha table (int)
   * @param {boolean} confirm - Explicit confirmation required
   * @returns {Promise<CampaignExecutionResult>}
   */
  async executeCampaign(campaignId, confirm = false, force = false) {
    if (!confirm) {
      throw new Error('Confirmação explícita obrigatória: envie confirm: true no body da requisição')
    }

    this.force = force
    const startTime = new Date().toISOString()

    // 1. Busca campanha com validações (tabela campanha - legacy)
    const campaign = await this.getCampaignWithValidation(campaignId)

    // 2. Busca conteúdo da publicação vinculada à campanha
    const publicationContent = await this.getCampaignPublicationContent(campaignId)

    // 3. Busca destinatários com consentimento
    const recipients = await this.getEligibleRecipients(campaignId)

    if (recipients.length === 0) {
      throw new Error('Nenhum destinatário elegível com consentimento válido')
    }

    const result = {
      campaignId,
      totalRecipients: recipients.length,
      sent: 0,
      failed: 0,
      errors: [],
      deliveryIds: [],
      startedAt: mariaDbDateTime(new Date()),
      completedAt: undefined
    }

    const deliveryCampaignId = await this.resolveDeliveryCampaignId(campaignId)
    // Atualiza estado operacional da campanha real, não altera a tabela legada
    await this.updateCampaignExecutionState(deliveryCampaignId, 'RUNNING', { startedAt: mariaDbDateTime(new Date()) })

    // Processa destinatários sequencialmente com rate limiting real
    for (const recipient of recipients) {
      try {
        const { deliveryId } = await this.sendToRecipient(deliveryCampaignId, recipient, publicationContent)
        result.sent++
        result.deliveryIds.push(deliveryId)
      } catch (error) {
        result.failed++
        result.errors.push({
          cnpj: recipient.cnpj || 'unknown',
          phone: recipient.phone || 'unknown',
          error: error.message
        })
      }

      // Rate limiting: delay entre mensagens
      if (this.config.rateLimitPerSecond > 0) {
        await this.sleep(1000 / this.config.rateLimitPerSecond)
      }
    }

    // Finaliza
    const completedAt = mariaDbDateTime(new Date())
    const finalStatus = result.failed === 0 ? 'COMPLETED' : result.sent === 0 ? 'FAILED' : 'PARTIAL'
    await this.updateCampaignExecutionState(deliveryCampaignId, finalStatus, { completedAt: mariaDbDateTime(new Date()) })

    return {
      campaignId,
      totalRecipients: result.totalRecipients,
      sent: result.sent,
      failed: result.failed,
      errors: result.errors,
      deliveryIds: result.deliveryIds,
      startedAt: result.startedAt,
      completedAt
    }
  }

  async getCampaignWithValidation(campaignId) {
    const [campaignRows] = await this.pool.execute(`
      SELECT c.*
      FROM campanha c
      WHERE c.ID_CAMPANHA = ?
    `, [campaignId])

    if (!campaignRows.length) throw new Error('Campanha não encontrada')
    const campaign = campaignRows[0]

    // Verifica se a campanha está em estado válido para envio real
    // envio_mensagens controla o fluxo de simulação/agendamento, NÃO o estado operacional
    if (campaign.envio_mensagens === 'Cancelada') throw new Error('Campanha cancelada não pode ser executada.')
    if (campaign.status === 'FAILED') throw new Error('Campanha falhou anteriormente')
    if (campaign.status !== 'Ativo') throw new Error('Campanha inativa')
    if (!['Rascunho', 'Agendada'].includes(campaign.envio_mensagens)) {
      throw new Error('Campanha deve estar em Rascunho ou Agendada para envio real')
    }

    return campaign
  }

  /**
   * Resolve o campaignId compatível com DELIVERY.campaignId (CHAR(36) FK → CAMPAIGN.ID_CAMPANHA)
   * Cria ou localiza registro em CAMPAIGN usando UUID determinístico derivado do ID_CAMPANHA legado
   */
  async resolveDeliveryCampaignId(legacyCampaignId) {
    // UUID determinístico namespace DNS + ID legado
    const namespace = '6ba7b810-9dad-11d1-80b4-00c04fd430c8' // UUID v5 namespace DNS
    const legacyIdStr = String(legacyCampaignId)
    const deliveryCampaignId = this.generateDeterministicUUID(legacyIdStr, namespace)

    // Verifica se já existe registro em CAMPAIGN
    const [existing] = await this.pool.execute(
      `SELECT ID_CAMPANHA FROM CAMPAIGN WHERE ID_CAMPANHA = ?`,
      [deliveryCampaignId]
    )

    if (existing.length > 0) {
      return deliveryCampaignId
    }

    // Busca dados da campanha legada para criar registro em CAMPAIGN
    const [legacyRows] = await this.pool.execute(`
      SELECT c.*, t.id as templateId, t.metaTemplateId, t.name as templateName, t.languageCode, t.variables, t.components, t.category
      FROM campanha c
      LEFT JOIN WHATSAPP_TEMPLATE t ON c.templateId = t.id
      WHERE c.ID_CAMPANHA = ?
    `, [legacyCampaignId])

    if (!legacyRows.length) {
      throw new Error('Campanha legada não encontrada')
    }

    const legacy = legacyRows[0]

    // Cria registro em CAMPAIGN com UUID determinístico
    await this.pool.execute(`
      INSERT INTO CAMPAIGN (ID_CAMPANHA, tenantId, name, templateId, variablesMapping, status, createdAt, updatedAt)
      VALUES (?, 'default', ?, ?, ?, 'DRAFT', NOW(), NOW())
      ON DUPLICATE KEY UPDATE updatedAt = NOW()
    `, [
      deliveryCampaignId,
      legacy.titulo_oferta || `Campanha ${legacyCampaignId}`,
      legacy.templateId,
      legacy.variablesMapping || JSON.stringify({}),
    ])

    return deliveryCampaignId
  }

  /**
   * Gera UUID determinístico v5 (namespace DNS + string)
   */
  generateDeterministicUUID(input, namespace) {
    const hash = createHash('sha1').update(namespace + input).digest('hex').slice(0, 32)
    return hash.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
  }

  async getCampaignWithValidation(campaignId) {
    const [campaignRows] = await this.pool.execute(`
      SELECT c.*
      FROM campanha c
      WHERE c.ID_CAMPANHA = ?
    `, [campaignId])

    if (!campaignRows.length) throw new Error('Campanha não encontrada')
    const campaign = campaignRows[0]

    // Verifica se a campanha está em estado válido para envio real
    // envio_mensagens controla o fluxo de simulação/agendamento, NÃO o estado operacional
    if (campaign.envio_mensagens === 'Cancelada') throw new Error('Campanha cancelada não pode ser executada.')
    if (campaign.status === 'FAILED') throw new Error('Campanha falhou anteriormente')
    if (campaign.status !== 'Ativo') throw new Error('Campanha inativa')
    if (!['Rascunho', 'Agendada'].includes(campaign.envio_mensagens)) {
      throw new Error('Campanha deve estar em Rascunho ou Agendada para envio real')
    }

    return campaign
  }

  async getCampaignPublicationContent(campaignId) {
    const [campaignRows] = await this.pool.execute(
      'SELECT texto_mensagem FROM campanha WHERE ID_CAMPANHA=?',
      [campaignId],
    )
    if (campaignRows.length && campaignRows[0].texto_mensagem?.trim()) {
      return campaignRows[0].texto_mensagem
    }

    // Busca a publicação vinculada à campanha via UTILIZA -> publicacao_canal
    const [rows] = await this.pool.execute(`
      SELECT pc.conteudo
      FROM publicacao_canal pc
      JOIN UTILIZA u ON pc.ID_CAMPANHA = u.ID_CAMPANHA AND pc.ID_CANAL = u.ID_CANAL
      WHERE pc.ID_CAMPANHA = ?
      ORDER BY pc.ID_PUBLICACAO DESC
      LIMIT 1
    `, [campaignId])

    if (!rows.length) {
      throw new Error('Nenhuma publicação vinculada à campanha encontrada')
    }

    return rows[0].conteudo
  }

  async getEligibleRecipients(campaignId) {
    // Usa exatamente o público salvo na tela de campanhas (RECEBE),
    // combinado ao consentimento LGPD e aos telefones cadastrados da empresa.
    const [rows] = await this.pool.execute(`
      SELECT 
        r.CNPJ_CLIENTE as cnpj,
        c.razao_social,
        c.nome_fantasia,
        c.consentimento,
        ct.numero as telefone,
        ct.tipo as tipo
      FROM recebe r
      JOIN cliente c ON c.CNPJ = r.CNPJ_CLIENTE
      JOIN cliente_telefone ct ON ct.CNPJ_CLIENTE = c.CNPJ
      WHERE r.ID_CAMPANHA = ?
        AND c.consentimento = 'Concedido'
        AND ct.numero IS NOT NULL
      ORDER BY r.CNPJ_CLIENTE, ct.numero
    `, [campaignId])

    const recipientsByCnpj = new Map()
    for (const row of rows) {
      const phone = this.formatPhone(row.telefone)
      if (!phone || phone.length < 10) continue
      const current = recipientsByCnpj.get(row.cnpj)
      if (current && current.tipo === 'Móvel') continue
      if (!current || row.tipo === 'Móvel') {
        recipientsByCnpj.set(row.cnpj, {
          cnpj: row.cnpj,
          phone,
          tipo: row.tipo,
          name: row.nome_fantasia || row.razao_social || 'Contato',
        })
      }
    }

    const recipients = []
    for (const row of recipientsByCnpj.values()) {
      const phone = row.phone
      let [contactRows] = await this.pool.execute(
        'SELECT id FROM CONTACT WHERE tenantId=? AND phone=?',
        ['default', phone],
      )
      let contactId
      if (contactRows.length) {
        contactId = contactRows[0].id
        await this.pool.execute(
          "UPDATE CONTACT SET name=?, optInStatus='CONFIRMED', updatedAt=NOW() WHERE id=?",
          [row.nome_fantasia || row.razao_social || `Contato ${phone}`, contactId],
        )
      } else {
        contactId = `contact_${Date.now()}_${randomUUID().replaceAll('-', '').slice(0, 12)}`
        await this.pool.execute(
          "INSERT INTO CONTACT (id, tenantId, phone, name, optInStatus, createdAt) VALUES (?, 'default', ?, ?, 'CONFIRMED', NOW())",
          [contactId, phone, row.nome_fantasia || row.razao_social || `Contato ${phone}`],
        )
      }

      recipients.push({
        contactId,
        cnpj: row.cnpj,
        phone,
        name: row.name,
        attributes: {},
        optInStatus: 'CONFIRMED',
        variablesMapping: {},
      })
    }
    return recipients
  }

  async sendToRecipient(campaignId, recipient, content) {
    const phone = this.formatPhone(recipient.phone)

    if (!phone || phone.length < 10) {
      throw new Error('Telefone inválido ou ausente')
    }

    // Substitui variáveis no conteúdo
      const messageText = this.replaceVariables(content, recipient)
    const numberCheck = await this.gateway.checkNumber(phone)
    const numberResult = Array.isArray(numberCheck)
      ? numberCheck.find(item => item?.number === phone || item?.jid?.startsWith(phone)) || numberCheck[0]
      : numberCheck
    if (numberResult?.exists === false) {
      throw new Error(`Número ${phone} não existe no WhatsApp`)
    }

      // 1. Verifica se já existe entrega para este destinatário+campanha (idempotência)
      // Se force=true, pula a verificação de idempotência
      if (!this.force) {
        const [existing] = await this.pool.execute(
        `SELECT id, metaMessageId, metaStatus, renderedText FROM DELIVERY 
           WHERE campaignId = ? AND contactId = ? AND metaStatus IN ('QUEUED', 'SENT')
           FOR UPDATE`,
          [String(campaignId), recipient.contactId]
        )

      if (existing.length > 0 && existing[0].renderedText === messageText) {
          return { deliveryId: existing[0].id, metaMessageId: existing[0].metaMessageId, skipped: true }
        }
      }

      // Reserva slot QUEUED ANTES de enviar (idempotência e controle de concorrência)
      const deliveryId = `del_${Date.now().toString(36)}_${randomUUID().replaceAll('-', '').slice(0, 12)}`
      const now = new Date().toISOString().replace('T', ' ').substring(0, 19)

      try {
        // 1. Reserva slot QUEUED ANTES de enviar (idempotência e controle de concorrência)
        await this.pool.execute(`
        INSERT INTO DELIVERY (
          id, tenantId, campaignId, contactId, contactPhone, contactName,
          templateId, metaMessageId, metaStatus, variablesUsed, renderedText,
          sentAt, createdAt, updatedAt
        ) VALUES (?, 'default', ?, ?, ?, ?, NULL, NULL, 'QUEUED', ?, ?, NULL, NOW(), NOW())
      `, [
        deliveryId,
        String(campaignId), // INT → CHAR(36) conversão explícita
        recipient.contactId,
        recipient.phone, // JÁ FORMATADO
        recipient.name || 'Contato',
        JSON.stringify({}), // variablesUsed vazio para sendText
        null // renderedText será atualizado após envio
      ])

      // Tenta enviar (sem retry automático para evitar duplicatas)
      const response = await this.gateway.sendText({
        number: recipient.phone, // JÁ FORMATADO
        text: messageText
      })

      if (!response.key?.id && !response.messageId) {
        // Resultado incerto → mantém QUEUED, não marca FAILED
        await this.pool.execute(
          `UPDATE DELIVERY SET metaStatus = 'QUEUED', errorMessage = ?, updatedAt = NOW() WHERE campaignId = ? AND contactId = ? AND metaStatus = 'QUEUED'`,
          ['Resultado incerto: Evolution API não retornou messageId', campaignId, recipient.contactId]
        )
        throw new Error('Resposta inválida da Evolution API: sem messageId')
      }

      const metaMessageId = response.key?.id || response.messageId

      // Verifica duplicidade por metaMessageId (idempotência real)
      // Se force=true, pula esta verificação também
      if (!this.force) {
        const [existingByMeta] = await this.pool.execute(
          `SELECT id FROM DELIVERY WHERE metaMessageId = ?`,
          [metaMessageId]
        )

        if (existingByMeta.length > 0) {
          return { deliveryId: existingByMeta[0].id, metaMessageId, skipped: true }
        }
      }

      // Atualiza entrega com metaMessageId e status SENT
      await this.pool.execute(
        `UPDATE DELIVERY SET metaMessageId = ?, metaStatus = 'SENT', renderedText = ?, sentAt = NOW(), updatedAt = NOW() 
         WHERE campaignId = ? AND contactId = ? AND metaStatus = 'QUEUED'`,
        [metaMessageId, messageText, campaignId, recipient.contactId]
      )

      return { deliveryId, metaMessageId }
    } catch (error) {
      // Erro de rede/timeout → mantém QUEUED para revisão manual
      const isNetworkError = ['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'ECONNREFUSED'].includes(error.code)
      const status = isNetworkError ? 'QUEUED' : 'FAILED'
      const errorMsg = error.message || 'Erro desconhecido'

      await this.pool.execute(
        `UPDATE DELIVERY SET metaStatus = ?, errorMessage = ?, updatedAt = NOW() 
         WHERE campaignId = ? AND contactId = ? AND metaStatus = 'QUEUED'`,
        [isNetworkError ? 'QUEUED' : 'FAILED', error.message, campaignId, recipient.contactId]
      )
      throw error
    }
  }

  resolveVariables(mapping, recipient) {
    if (!mapping) return []

    const variables = []
    for (const [placeholder, field] of Object.entries(mapping)) {
      let value = ''

      if (field.startsWith('contact.')) {
        const path = field.replace('contact.', '')
        value = this.getNestedValue(recipient, path) || ''
      } else if (field.startsWith('attributes.')) {
        const path = field.replace('attributes.', '')
        value = this.getNestedValue(recipient.attributes, path) || ''
      } else if (field.startsWith('campaign.')) {
        const path = field.replace('campaign.', '')
        value = this.getNestedValue(recipient, path) || ''
      } else {
        value = field
      }

      variables.push(String(value || ''))
    }

    return variables
  }

  getNestedValue(obj, path) {
    if (!obj) return ''
    return path.split('.').reduce((o, k) => (o || {})[k], obj)
  }

  replaceVariables(content, recipient) {
    if (!content) return ''

    let text = content

    // Substitui {nome} pelo nome do destinatário
    text = text.replace(/\{nome\}/g, recipient.name || '')

    // Substitui {cnpj} pelo CNPJ se disponível
    text = text.replace(/\{cnpj\}/g, recipient.cnpj || '')

    // Substitui variáveis personalizadas do mapping
    const mapping = recipient.variablesMapping || {}
    for (const [placeholder, field] of Object.entries(mapping)) {
      let value = ''

      if (field.startsWith('contact.')) {
        const path = field.replace('contact.', '')
        value = this.getNestedValue(recipient, path) || ''
      } else if (field.startsWith('attributes.')) {
        const path = field.replace('attributes.', '')
        value = this.getNestedValue(recipient.attributes, path) || ''
      } else if (field.startsWith('campaign.')) {
        const path = field.replace('campaign.', '')
        value = this.getNestedValue(recipient, path) || ''
      } else {
        value = field
      }

      // Substitui {placeholder} pelo valor
      text = text.replace(new RegExp(`\\{${placeholder}\\}`, 'g'), value)
    }

    return text
  }

  getNestedValue(obj, path) {
    if (!obj) return ''
    return path.split('.').reduce((o, k) => (o || {})[k], obj)
  }

  formatPhone(phone) {
    if (!phone) return ''
    const cleaned = phone.replace(/\D/g, '')
    if (cleaned.startsWith('55')) return cleaned
    if (cleaned.length === 10 || cleaned.length === 11) return '55' + cleaned
    return cleaned
  }

  async updateCampaignExecutionState(campaignId, state, extra) {
    const fields = []
    const values = []

    if (extra.startedAt) {
      fields.push('startedAt = ?')
      values.push(extra.startedAt)
    }
    if (extra.completedAt) {
      fields.push('completedAt = ?')
      values.push(extra.completedAt)
    }
    if (extra.errorMessage) {
      fields.push('errorMessage = ?')
      values.push(extra.errorMessage)
    }

    fields.push('status = ?')
    values.push(state)
    fields.push('updatedAt = NOW()')
    values.push(campaignId)
    await this.pool.execute(
      `UPDATE CAMPAIGN SET ${fields.join(', ')} WHERE ID_CAMPANHA = ?`,
      [...values],
    )
  }

  sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms))
  }

  chunkArray(array, size) {
    const chunks = []
    for (let i = 0; i < array.length; i += size) {
      chunks.push(array.slice(i, i + size))
    }
    return chunks
  }
}

export function createMariaDbCampaignExecutor(gateway, config, pool) {
  return new MariaDbCampaignExecutor(gateway, config, pool)
}