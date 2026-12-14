/**
 * Evolution API Gateway - JavaScript version
 * @module evolution-gateway
 */

/**
 * @typedef {Object} EvolutionConfig
 * @property {string} baseUrl
 * @property {string} apiKey
 * @property {string} instance
 */

/**
 * @typedef {Object} SendTextRequest
 * @property {string} number
 * @property {string} text
 * @property {number} [delay]
 * @property {boolean} [linkPreview]
 * @property {string[]} [mentions]
 */

/**
 * @typedef {Object} SendMediaRequest
 * @property {string} number
 * @property {string} mediaUrl
 * @property {'image'|'video'|'document'|'audio'|'sticker'} mediaType
 * @property {string} [caption]
 * @property {string} [fileName]
 * @property {string} [mimetype]
 */

/**
 * @typedef {Object} SendTemplateRequest
 * @property {string} number
 * @property {string} templateName
 * @property {string} languageCode
 * @property {string[]} variables
 */

/**
 * @typedef {Object} SendButtonsRequest
 * @property {string} number
 * @property {string} text
 * @property {Array<{id: string, title: string}>} buttons
 * @property {string} [footer]
 * @property {Object} [header]
 */

/**
 * @typedef {Object} SendListRequest
 * @property {string} number
 * @property {string} text
 * @property {string} buttonText
 * @property {Array<{title: string, rows: Array<{id: string, title: string, description?: string}>}>} sections
 * @property {string} [footer]
 * @property {Object} [header]
 */

/**
 * @typedef {Object} EvolutionMessageResponse
 * @property {Object} key
 * @property {string} key.remoteJid
 * @property {boolean} key.fromMe
 * @property {string} key.id
 * @property {string} [key.participant]
 * @property {any} message
 * @property {number} messageTimestamp
 * @property {string} status
 * @property {string} [messageId]
 */

export class EvolutionGateway {
  /**
   * @param {Object} config
   * @param {string} config.baseUrl
   * @param {string} config.apiKey
   * @param {string} config.instance
   */
  constructor(config) {
    this.config = config
    this.retryConfig = {
      maxRetries: 3,
      baseDelay: 1000,
      maxDelay: 10000
    }
  }

  /**
   * @private
   * @param {string} endpoint
   * @param {RequestInit} [options]
   * @param {number} [retryCount]
   * @returns {Promise<any>}
   */
  async request(endpoint, options = {}, retryCount = 0) {
    const url = `${this.config.baseUrl.replace(/\/$/, '')}${endpoint}`
    
    // Detect if this is a message sending operation
    const isMessageSend = this._isMessageSendEndpoint(endpoint, options)
    
    const response = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        'apikey': this.config.apiKey,
        ...options.headers
      },
      signal: AbortSignal.timeout(30000)
    })

    const text = await response.text()
    let data
    
    try {
      data = text ? JSON.parse(text) : {}
    } catch {
      data = { raw: text }
    }

    if (!response.ok) {
      const isRetryable = response.status >= 500 || response.status === 429
      const retriableErrors = ['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'ECONNREFUSED']
      const isNetworkError = false
      
      // Disable retries for message sending operations to prevent duplicate messages
      // when the result is uncertain (timeout, network error, 5xx, 429)
      const shouldRetry = (isRetryable || isNetworkError) && retryCount < 3 && !isMessageSend
      
      if (shouldRetry) {
        const delay = Math.min(1000 * Math.pow(2, retryCount), 10000)
        await new Promise(r => setTimeout(r, delay))
        return this.request(endpoint, options, retryCount + 1)
      }

      const errorMsg = data?.message || data?.error || response.statusText || 'Unknown error'
      const fullError = `Evolution API ${response.status}: ${errorMsg}${text ? ` | Response: ${text.substring(0, 500)}` : ''}`
      throw new Error(fullError)
    }

    return data
  }

  /**
   * Checks if the endpoint is a message sending operation that should not be retried
   * @private
   * @param {string} endpoint
   * @param {RequestInit} [options]
   * @returns {boolean}
   */
  _isMessageSendEndpoint(endpoint, options = {}) {
    const method = (options.method || 'GET').toUpperCase()
    // Only POST requests to message sending endpoints
    if (method !== 'POST') return false
    
    const messageSendPaths = [
      '/message/sendText/',
      '/message/sendMedia/',
      '/message/sendTemplate/',
      '/message/sendButtons/',
      '/message/sendList/',
      '/message/sendLocation/',
      '/message/sendContact/',
      '/message/sendReaction/',
      '/message/sendButtons/',
      '/message/sendList/',
      '/message/sendSticker/',
      '/message/sendAudio/',
      '/message/sendPtv/',
    ]
    
    return messageSendPaths.some(path => endpoint.includes(path))
  }

  // ===== Instância =====
  async createInstance(instanceName, qrcode = true) {
    const name = instanceName || 'default'
    return this.request('/instance/create', {
      method: 'POST',
      body: JSON.stringify({ 
        instanceName: name, 
        qrcode, 
        integration: 'WHATSAPP-BAILEYS',
        rejectCall: true,
        alwaysOnline: false,
        readMessages: true,
        syncFullHistory: false
      })
    })
  }

  async getConnectionState() {
    return this.request(`/instance/connectionState/${this.config.instance}`)
  }

  async getQRCode() {
    return this.request(`/instance/qrcode/${this.config.instance}`)
  }

  async getInstanceInfo() {
    return this.request(`/instance/fetchInstances`)
  }

  async logout() {
    await this.request(`/instance/logout/${this.config.instance}`, { method: 'DELETE' })
  }

  async restartInstance() {
    await this.request(`/instance/restart/${this.config.instance}`, { method: 'PUT' })
  }

  // ===== Mensagens =====
  async sendText(data) {
    return this.request(`/message/sendText/${this.config.instance}`, {
      method: 'POST',
      body: JSON.stringify(data)
    })
  }

  async sendMedia(data) {
    const formData = new FormData()
    formData.append('number', data.number)
    formData.append('mediatype', data.mediaType)
    formData.append('mimetype', data.mimetype || '')
    formData.append('caption', data.caption || '')
    formData.append('fileName', data.fileName || '')
    
    if (data.mediaUrl.startsWith('http')) {
      const response = await fetch(data.mediaUrl)
      const blob = await response.blob()
      formData.append('media', blob, data.fileName || 'media')
    } else {
      formData.append('media', data.mediaUrl)
    }

    return this.request(`/message/sendMedia/${this.config.instance}`, {
      method: 'POST',
      body: formData,
      headers: {}
    })
  }

  async sendTemplate(data) {
    return this.request(`/message/sendTemplate/${this.config.instance}`, {
      method: 'POST',
      body: JSON.stringify(data)
    })
  }

  async sendButtons(data) {
    return this.request(`/message/sendButtons/${this.config.instance}`, {
      method: 'POST',
      body: JSON.stringify(data)
    })
  }

  async sendList(data) {
    return this.request(`/message/sendList/${this.config.instance}`, {
      method: 'POST',
      body: JSON.stringify(data)
    })
  }

  async sendLocation(number, latitude, longitude, name, address) {
    return this.request(`/message/sendLocation/${this.config.instance}`, {
      method: 'POST',
      body: JSON.stringify({ number, latitude, longitude, name, address })
    })
  }

  async sendContact(number, contacts) {
    return this.request(`/message/sendContact/${this.config.instance}`, {
      method: 'POST',
      body: JSON.stringify({ number, contacts })
    })
  }

  async sendReaction(number, messageId, emoji) {
    return this.request(`/message/sendReaction/${this.config.instance}`, {
      method: 'POST',
      body: JSON.stringify({ number, messageId, emoji })
    })
  }

  // ===== Webhooks =====
  async setWebhook(url, events = ['messages.upsert', 'connection.update', 'send.status', 'template.status']) {
    await this.request(`/webhook/set/${this.config.instance}`, {
      method: 'POST',
      body: JSON.stringify({ url, events, webhook_by_events: true })
    })
  }

  async removeWebhook() {
    await this.request(`/webhook/${this.config.instance}`, { method: 'DELETE' })
  }

  async getWebhookInfo() {
    return this.request(`/webhook/find/${this.config.instance}`)
  }

  // ===== Contatos =====
  async checkNumber(number) {
    // Evolution API: POST /chat/checkNumber/{instanceName} com body { number }
    // Alguns endpoints podem não existir - trata 404 como "número existe" para não bloquear envio
    try {
      return await this.request(`/chat/checkNumber/${this.config.instance}`, {
        method: 'POST',
        body: JSON.stringify({ number })
      })
    } catch (error) {
      if (error.message.includes('404')) {
        console.warn(`⚠️ checkNumber endpoint não encontrado (404), assumindo que número existe: ${number}`)
        return { exists: true }
      }
      throw error
    }
  }

  async getProfilePicture(jid) {
    return this.request(`/chat/profilePicture/${this.config.instance}`, {
      method: 'POST',
      body: JSON.stringify({ jid })
    })
  }

  async getContactInfo(jid) {
    return this.request(`/chat/getContact/${this.config.instance}`, {
      method: 'POST',
      body: JSON.stringify({ jid })
    })
  }

  async fetchContacts() {
    try {
      return await this.request(`/chat/fetchContacts/${this.config.instance}`)
    } catch (error) {
      if (error.message.includes('404')) {
        console.warn(`⚠️ fetchContacts endpoint não encontrado (404)`)
        return { contacts: [] }
      }
      throw error
    }
  }

  // ===== Grupos =====
  async createGroup(subject, participants) {
    return this.request(`/group/create/${this.config.instance}`, {
      method: 'POST',
      body: JSON.stringify({ subject, participants })
    })
  }

  async updateGroupSubject(groupJid, subject) {
    await this.request(`/group/updateSubject/${this.config.instance}`, {
      method: 'POST',
      body: JSON.stringify({ groupJid, subject })
    })
  }

  async updateGroupParticipants(groupJid, participants, action) {
    await this.request(`/group/updateParticipants/${this.config.instance}`, {
      method: 'POST',
      body: JSON.stringify({ groupJid, participants, action })
    })
  }

  async leaveGroup(groupJid) {
    await this.request(`/group/leave/${this.config.instance}`, {
      method: 'DELETE',
      body: JSON.stringify({ groupJid })
    })
  }

  // ===== Chat =====
  async fetchMessages(jid, limit = 50, before) {
    return this.request(`/chat/findMessages/${this.config.instance}`, {
      method: 'POST',
      body: JSON.stringify({ jid, limit, before })
    })
  }

  async deleteMessage(jid, messageId) {
    await this.request(`/chat/deleteMessage/${this.config.instance}`, {
      method: 'DELETE',
      body: JSON.stringify({ jid, messageId })
    })
  }

  async markAsRead(jid, messageId) {
    await this.request(`/chat/markAsRead/${this.config.instance}`, {
      method: 'POST',
      body: JSON.stringify({ jid, messageId })
    })
  }

  async archiveChat(jid, archive) {
    await this.request(`/chat/archive/${this.config.instance}`, {
      method: 'POST',
      body: JSON.stringify({ jid, archive })
    })
  }

  async muteChat(jid, seconds) {
    await this.request(`/chat/mute/${this.config.instance}`, {
      method: 'POST',
      body: JSON.stringify({ jid, seconds })
    })
  }

  // ===== Templates (Meta) =====
  async fetchTemplates() {
    return this.request(`/template/fetch/${this.config.instance}`)
  }

  async createTemplate(data) {
    return this.request(`/template/create/${this.config.instance}`, {
      method: 'POST',
      body: JSON.stringify(data)
    })
  }

  // ===== Status da conexão =====
  async getConnectionState() {
    return this.request(`/instance/connectionState/${this.config.instance}`)
  }

  async getQRCode() {
    return this.request(`/instance/qrcode/${this.config.instance}`)
  }
}

export function createEvolutionGateway() {
  const baseUrl = process.env.EVOLUTION_URL
  const apiKey = process.env.EVOLUTION_API_KEY
  const instance = process.env.EVOLUTION_INSTANCE || 'rsouza'

  if (!process.env.EVOLUTION_URL || !process.env.EVOLUTION_API_KEY) {
    throw new Error('EVOLUTION_URL e EVOLUTION_API_KEY devem estar definidos no .env')
  }

  return new EvolutionGateway({ 
    baseUrl: process.env.EVOLUTION_URL, 
    apiKey: process.env.EVOLUTION_API_KEY, 
    instance: process.env.EVOLUTION_INSTANCE || 'rsouza' 
  })
}

export function createEvolutionGatewayFromConfig(config) {
  return new EvolutionGateway({
    baseUrl: config.baseUrl,
    apiKey: config.apiKey,
    instance: config.instance || 'rsouza'
  })
}