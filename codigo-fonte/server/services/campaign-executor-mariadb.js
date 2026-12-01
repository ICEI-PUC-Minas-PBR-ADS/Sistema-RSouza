import { EvolutionGateway } from '../evolution-gateway.js'
import { fail } from '../errors.js'
import { randomUUID } from 'crypto'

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
  async executeCampaign(campaignId, confirm = false) {
    if (!confirm) {
      throw new Error('Confirmação explícita obrigatória: envie confirm: true no body da requisição')
    }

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
      startedAt: new Date().toISOString(),
      completedAt: undefined
    }

    // Atualiza estado operacional da campanha (não mexe em envio_mensagens)
    await this.updateCampaignExecutionState(campaignId, 'RUNNING', { startedAt: new Date().toISOString() })

    // Processa destinatários sequencialmente com rate limiting real
    for (const recipient of recipients) {
      try {
        const { deliveryId } = await this.sendToRecipient(campaignId, recipient, publicationContent)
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
    const completedAt = new Date().toISOString()
    const finalStatus = result.failed === 0 ? 'COMPLETED' : result.sent === 0 ? 'FAILED' : 'PARTIAL'
    await this.updateCampaignExecutionState(campaignId, finalStatus, { completedAt: new Date().toISOString() })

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
      [legacyCampaignId]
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
      legacyCampaignId, // ID_CAMPANHA determinístico (INT → CHAR(36) padding)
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
    // UUID v5 simplificado usando crypto nativo
    const crypto = require('crypto')
    const hash = crypto.createHash('sha1').update(namespace + input).digest('hex')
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
    // Busca contatos da campanha com consentimento válido e telefone
    // Une CAMPAIGN_CONTACT -> CONTACT -> CLIENTE_TELEFONE
    // ATENÇÃO: Não há vínculo direto CONTACT -> CLIENTE por email.
    // Usa CONTACT.phone como principal, com fallback para CLIENTE_TELEFONE via CNPJ se disponível.
    const [rows] = await this.pool.execute(`
      SELECT 
        co.id as contactId,
        co.phone as contactPhone,
        co.name as contactName,
        co.attributes,
        co.optInStatus,
        cc.variablesMapping,
        cte.numero as telefone_cliente
      FROM CAMPAIGN_CONTACT cc
      JOIN CONTACT co ON cc.contactId = co.id
      LEFT JOIN CLIENTE_TELEFONE cte ON cte.CNPJ_CLIENTE = (
        SELECT CNPJ FROM CLIENTE WHERE email = co.name LIMIT 1
      )
      WHERE cc.campaignId = ? 
        AND co.optInStatus = 'CONFIRMED'
        AND (co.phone IS NOT NULL AND co.phone != '' OR cte.numero IS NOT NULL)
    `, [campaignId])

    // Normaliza e formata telefones
    return rows.map(row => {
      const phone = row.contactPhone || row.telefone_cliente
      return {
        contactId: row.contactId,
        phone: phone ? phone.replace(/\D/g, '') : '',
        name: row.contactName,
        attributes: row.attributes ? JSON.parse(row.attributes) : {},
        optInStatus: row.optInStatus,
        variablesMapping: row.variablesMapping ? JSON.parse(row.variablesMapping) : {}
      }
    }).filter(r => r.phone && r.phone.length >= 10)
  }

  async sendToRecipient(campaignId, recipient, content) {
    const phone = this.formatPhone(recipient.phone)

    if (!phone || phone.length < 10) {
      throw new Error('Telefone inválido ou ausente')
    }

    // Substitui variáveis no conteúdo
      const messageText = this.replaceVariables(content, recipient)

      // 1. Verifica se já existe entrega para este destinatário+campanha (idempotência)
      const [existing] = await this.pool.execute(
        `SELECT id, metaMessageId, metaStatus FROM DELIVERY 
         WHERE campaignId = ? AND contactId = ? AND metaStatus IN ('QUEUED', 'SENT')
         FOR UPDATE`,
        [String(campaignId), recipient.contactId]
      )

      if (existing.length > 0) {
        return { deliveryId: existing[0].id, metaMessageId: existing[0].metaMessageId, skipped: true }
      }

      // Reserva slot QUEUED ANTES de enviar (idempotência e controle de concorrência)
      const deliveryId = `del_${Date.now()}_${crypto.randomUUID?.() || Math.random().toString(36).substr(2, 9)}`
      const now = new Date().toISOString().replace('T', ' ').substring(0, 19)

      try {
        // 1. Reserva slot QUEUED ANTES de enviar (idempotência e controle de concorrência)
        await this.pool.execute(`
        INSERT INTO DELIVERY (
          id, tenantId, campaignId, contactId, contactPhone, contactName,
          templateId, metaMessageId, metaStatus, variablesUsed, renderedText,
          sentAt, createdAt, updatedAt
        ) VALUES (?, 'default', ?, ?, ?, ?, NULL, NULL, 'QUEUED', ?, ?, NOW(), NOW())
      `, [
        deliveryId,
        String(campaignId), // INT → CHAR(36) conversão explícita
        recipient.contactId,
        recipient.phone, // JÁ FORMATADO
        recipient.name || 'Contato',
        JSON.stringify({}), // variablesUsed vazio para sendText
        null, // renderedText será atualizado após envio
        new Date().toISOString().replace('T', ' ').substring(0, 19)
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
      const [existingByMeta] = await this.pool.execute(
        `SELECT id FROM DELIVERY WHERE metaMessageId = ?`,
        [metaMessageId]
      )

      if (existingByMeta.length > 0) {
        return { deliveryId: existingByMeta[0].id, metaMessageId, skipped: true }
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
    // Atualiza apenas campos operacionais, NÃO mexe em envio_mensagens
    // envio_mensagens controla simulação/agendamento, NÃO execução real
    const fields = []
    const values = []

    if (extra.startedAt) {
      fields.push('data_agendamento_dt = ?')
      values.push(extra.startedAt)
    }
    if (extra.completedAt) {
      fields.push('data_agendamento = ?')
      values.push(extra.completedAt)
    }
    if (extra.errorMessage) {
      fields.push('errorMessage = ?')
      values.push(extra.errorMessage)
    }

    if (fields.length > 0) {
      values.push(campaignId)
      await this.pool.execute(`UPDATE campanha SET ${fields.join(', ')}, updatedAt = NOW() WHERE ID_CAMPANHA = ?`, [...values])
    }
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