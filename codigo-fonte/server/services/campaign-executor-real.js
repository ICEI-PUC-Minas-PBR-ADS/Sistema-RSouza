import { EvolutionGateway } from '../evolution-gateway.js'
import { fail } from '../database.js'
import { mariaDbDateTime } from '../mariadb-app.js'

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

export class RealCampaignExecutor {
  /**
   * @param {EvolutionGateway} [gateway]
   * @param {Object} [config]
   * @param {number} [config.rateLimitPerSecond]
   * @param {number} [config.maxRetries]
   * @param {number} [config.retryDelay]
   * @param {number} [config.batchSize]
   * @param {DatabaseSync} [db] - Database instance
   */
  constructor(gateway, config, db) {
    this.gateway = gateway
    this.config = {
      rateLimitPerSecond: config?.rateLimitPerSecond || 10,
      maxRetries: config?.maxRetries || 3,
      retryDelay: config?.retryDelay || 1000,
      batchSize: config?.batchSize || 50
    }
    if (!db?.prepare) throw new TypeError('An explicit SQLite database instance is required.')
    this.db = db
  }

  setGateway(gateway) {
    this.gateway = gateway
  }

  async executeCampaign(campaignId) {
    const startTime = new Date().toISOString()
    
    // 1. Busca campanha com validações
    const campaign = await this.getCampaignWithValidation(campaignId)
    
    // 2. Busca destinatários com consentimento
    const recipients = await this.getEligibleRecipients(campaignId)
    
    if (recipients.length === 0) {
      throw new Error('Nenhum destinatário elegível com consentimento válido')
    }

    // 3. Verifica template aprovado
    const template = await this.validateTemplate(campaign.templateId)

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

    // 4. Atualiza status da campanha
    await this.updateCampaignStatus(campaignId, 'RUNNING', { startedAt: mariaDbDateTime(new Date()) })

    // 5. Processa em lotes
    const batches = this.chunkArray(recipients, this.config.batchSize)
    
    for (const batch of batches) {
      await this.processBatch(campaign, template, batch, result)
      
      // Rate limit entre lotes
      if (batches.indexOf(batch) < batches.length - 1) {
        await this.sleep(1000 / this.config.rateLimitPerSecond * this.config.batchSize)
      }
    }

    // Finaliza
    result.completedAt = mariaDbDateTime(new Date())
    const finalStatus = result.failed === 0 ? 'COMPLETED' : result.sent === 0 ? 'FAILED' : 'PARTIAL'
    await this.updateCampaignStatus(campaignId, finalStatus, { completedAt: mariaDbDateTime(new Date()) })

    return { ...result, completedAt: result.completedAt }
  }

  async getCampaignWithValidation(campaignId) {
    const campaign = this.db.prepare(`
      SELECT c.*, t.metaTemplateId, t.name as templateName, t.languageCode, t.variables, t.components
      FROM CAMPAIGN c
      JOIN WHATSAPP_TEMPLATE t ON c.templateId = t.id
      WHERE c.ID_CAMPANHA = ?
    `).get(campaignId)

    if (!campaign) throw new Error('Campanha não encontrada')
    if (campaign.status === 'COMPLETED') throw new Error('Campanha já concluída')
    if (campaign.status === 'CANCELLED') throw new Error('Campanha cancelada')
    if (campaign.status === 'FAILED') throw new Error('Campanha falhou anteriormente')
    
    return campaign
  }

  async validateTemplate(templateId) {
    const template = this.db.prepare(`
      SELECT * FROM WHATSAPP_TEMPLATE WHERE id = ?
    `).get(templateId)

    if (!template) throw new Error('Template não encontrado')
    if (template.status !== 'APPROVED') {
      throw new Error(`Template não aprovado: ${template.status}`)
    }
    
    return template
  }

  async getEligibleRecipients(campaignId) {
    // Busca contatos da campanha com consentimento válido e telefone
    return this.db.prepare(`
      SELECT 
        co.CNPJ as cnpj,
        co.phone,
        co.name,
        co.attributes,
        cc.variablesMapping
      FROM CAMPAIGN_CONTACT cc
      JOIN CONTACT co ON cc.contactId = co.id
      WHERE cc.campaignId = ? 
        AND co.optInStatus = 'CONFIRMED'
        AND co.phone IS NOT NULL
        AND co.phone != ''
    `).all(campaignId)
  }

  async processBatch(campaign, template, recipients, result) {
    const promises = recipients.map(recipient => 
      this.sendToRecipient(campaign, template, recipient)
        .then(({ deliveryId, metaMessageId }) => ({ success: true, deliveryId, metaMessageId }))
        .catch(error => ({ success: false, error: error.message, cnpj: recipient.cnpj, phone: recipient.phone }))
    )

    const results = await Promise.allSettled(promises)
    
    for (const resultItem of results) {
      if (resultItem.status === 'fulfilled' && resultItem.value.success) {
        result.sent++
        result.deliveryIds.push(resultItem.value.deliveryId)
      } else {
        result.failed++
        const error = resultItem.status === 'fulfilled' ? resultItem.value.error : resultItem.reason?.message
        result.errors.push({ 
          cnpj: 'unknown', 
          phone: 'unknown', 
          error: error || 'Erro desconhecido' 
        })
      }
    }
  }

  async sendToRecipient(campaign, template, recipient) {
    const variables = this.resolveVariables(campaign.variablesMapping || {}, recipient)
    const phone = this.formatPhone(recipient.phone)
    
    if (!phone) {
      throw new Error('Telefone inválido')
    }

    // Tenta enviar com retry
    let lastError = null
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await this.gateway.sendTemplate({
          number: phone,
          templateName: template.name,
          languageCode: template.languageCode || 'pt_BR',
          variables
        })

        if (!response.key?.id && !response.messageId) {
          throw new Error('Resposta inválida da Evolution API: sem messageId')
        }

        const metaMessageId = response.key?.id || response.messageId
        
        // Registra entrega
        const deliveryId = await this.recordDelivery({
          campaignId: campaign.ID_CAMPANHA,
          contactId: recipient.cnpj,
          templateId: template.id,
          metaMessageId,
          status: 'SENT',
          variablesUsed: variables,
          renderedText: this.renderTemplate(template.components, variables)
        })

        return { deliveryId, metaMessageId }
      } catch (error) {
        lastError = error
        if (attempt < 2) {
          await this.sleep(1000 * (attempt + 1))
        }
      }
    }

    throw lastError || new Error('Falha ao enviar após 3 tentativas')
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

  renderTemplate(components, variables) {
    try {
      const comps = JSON.parse(components)
      let text = comps.body?.text || comps.body || ''
      
      variables.forEach((value, index) => {
        text = text.replace(new RegExp(`\\{\\{${index + 1}\\}\\}`, 'g'), value)
      })
      
      return text
    } catch {
      return ''
    }
  }

  formatPhone(phone) {
    if (!phone) return ''
    const cleaned = phone.replace(/\D/g, '')
    if (cleaned.startsWith('55')) return cleaned
    if (cleaned.length === 10 || cleaned.length === 11) return '55' + cleaned
    return cleaned
  }

  async recordDelivery(data) {
    const deliveryId = `del_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
    
    this.db.prepare(`
      INSERT INTO DELIVERY (
        id, campaignId, contactId, templateId, metaMessageId,
        status, variablesUsed, renderedText, sentAt, createdAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
    `).run(
      `del_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      data.campaignId,
      data.contactId,
      data.templateId,
      data.metaMessageId || null,
      data.status,
      JSON.stringify(data.variablesUsed),
      data.renderedText || null,
      new Date().toISOString()
    )

    return `del_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
  }

  async updateCampaignStatus(campaignId, status, extra) {
    const fields = ['status = ?', 'updatedAt = datetime(\'now\')']
    const values = [status]

    if (extra.startedAt) { fields.push('startedAt = ?'); values.push(extra.startedAt) }
    if (extra.completedAt) { fields.push('completedAt = ?'); values.push(extra.completedAt) }
    if (extra.errorMessage) { fields.push('errorMessage = ?'); values.push(extra.errorMessage) }

    values.push(campaignId)
    this.db.prepare(`UPDATE CAMPAIGN SET ${fields.join(', ')} WHERE ID_CAMPANHA = ?`).run(...values)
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

export function createCampaignExecutor(gateway, config, db) {
  return new RealCampaignExecutor(gateway, config, db)
}