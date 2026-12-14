import { createEvolutionGateway } from '../evolution-gateway.js'
import { createCampaignExecutor } from '../services/campaign-executor-real.js'
import { handleWhatsAppWebhook } from './whatsapp-webhook.js'

export async function whatsappGatewayRoutes(app, dbInstance) {
  if (!dbInstance?.prepare) throw new TypeError('An explicit SQLite database instance is required.')
  let gateway = null
  let executor = null
  
  function getGateway() {
    if (!gateway) {
      gateway = createEvolutionGateway()
    }
    return gateway
  }
  
  function getExecutor() {
    if (!executor) {
      executor = createCampaignExecutor(getGateway(), undefined, dbInstance)
    }
    return executor
  }

  // ===== Instância =====
  app.post('/api/whatsapp/instance/create', async (req, res) => {
    try {
      const { instanceName } = req.body
      const result = await getGateway().createInstance(instanceName)
      res.json(result)
    } catch (error) {
      res.status(500).json({ error: error.message })
    }
  })

  app.get('/api/whatsapp/instance/qrcode', async (req, res) => {
    try {
      const result = await getGateway().getQRCode()
      res.json(result)
    } catch (error) {
      res.status(500).json({ error: error.message })
    }
  })

  app.get('/api/whatsapp/instance/status', async (req, res) => {
    try {
      const result = await getGateway().getConnectionState()
      res.json(result)
    } catch (error) {
      res.status(500).json({ error: error.message })
    }
  })

  app.get('/api/whatsapp/instance/info', async (req, res) => {
    try {
      const result = await getGateway().getInstanceInfo()
      res.json(result)
    } catch (error) {
      res.status(500).json({ error: error.message })
    }
  })

  app.post('/api/whatsapp/instance/logout', async (req, res) => {
    try {
      await getGateway().logout()
      res.json({ ok: true })
    } catch (error) {
      res.status(500).json({ error: error.message })
    }
  })

  app.post('/api/whatsapp/instance/restart', async (req, res) => {
    try {
      await getGateway().restartInstance()
      res.json({ ok: true })
    } catch (error) {
      res.status(500).json({ error: error.message })
    }
  })

  // ===== Envio =====
  app.post('/api/whatsapp/send/text', async (req, res) => {
    try {
      const { number, text, delay, linkPreview } = req.body
      const result = await getGateway().sendText({ number, text, delay, linkPreview })
      res.json(result)
    } catch (error) {
      res.status(500).json({ error: error.message })
    }
  })

  app.post('/api/whatsapp/send/template', async (req, res) => {
    try {
      const { number, templateName, languageCode, variables } = req.body
      const result = await getGateway().sendTemplate({ number, templateName, languageCode, variables })
      res.json(result)
    } catch (error) {
      res.status(500).json({ error: error.message })
    }
  })

  app.post('/api/whatsapp/send/media', async (req, res) => {
    try {
      const { number, mediaUrl, mediaType, caption, fileName, mimetype } = req.body
      const result = await getGateway().sendMedia({ number, mediaUrl, mediaType, caption, fileName, mimetype })
      res.json(result)
    } catch (error) {
      res.status(500).json({ error: error.message })
    }
  })

  app.post('/api/whatsapp/send/buttons', async (req, res) => {
    try {
      const { number, text, buttons, footer, header } = req.body
      const result = await getGateway().sendButtons({ number, text, buttons, footer, header })
      res.json(result)
    } catch (error) {
      res.status(500).json({ error: error.message })
    }
  })

  app.post('/api/whatsapp/send/list', async (req, res) => {
    try {
      const { number, text, buttonText, sections, footer, header } = req.body
      const result = await getGateway().sendList({ number, text, buttonText, sections, footer, header })
      res.json(result)
    } catch (error) {
      res.status(500).json({ error: error.message })
    }
  })

  app.post('/api/whatsapp/send/location', async (req, res) => {
    try {
      const { number, latitude, longitude, name, address } = req.body
      const result = await getGateway().sendLocation(number, latitude, longitude, name, address)
      res.json(result)
    } catch (error) {
      res.status(500).json({ error: error.message })
    }
  })

  app.post('/api/whatsapp/send/contact', async (req, res) => {
    try {
      const { number, contacts } = req.body
      const result = await getGateway().sendContact(number, contacts)
      res.json(result)
    } catch (error) {
      res.status(500).json({ error: error.message })
    }
  })

  app.post('/api/whatsapp/send/reaction', async (req, res) => {
    try {
      const { number, messageId, emoji } = req.body
      const result = await getGateway().sendReaction(number, messageId, emoji)
      res.json(result)
    } catch (error) {
      res.status(500).json({ error: error.message })
    }
  })

  // ===== Campanhas Reais =====
  app.post('/api/campaigns/:id/execute-real', async (req, res) => {
    try {
      const campaignId = parseInt(req.params.id)
      const result = await getExecutor().executeCampaign(campaignId)
      res.json(result)
    } catch (error) {
      res.status(500).json({ error: error.message })
    }
  })

  app.get('/api/campaigns/:id/deliveries', async (req, res) => {
    try {
      const campaignId = parseInt(req.params.id)
      const deliveries = dbInstance.prepare(`
        SELECT d.*, co.name, co.phone
        FROM DELIVERY d
        JOIN CONTACT co ON d.contactId = co.id
        WHERE d.campaignId = ?
        ORDER BY d.createdAt DESC
      `).all(req.params.id)
      res.json(deliveries)
    } catch (error) {
      res.status(500).json({ error: error.message })
    }
  })

  app.get('/api/campaigns/:id/status', async (req, res) => {
    try {
      const campaignId = parseInt(req.params.id)
      const campaign = dbInstance.prepare(`
        SELECT c.*, 
          COUNT(d.id) as totalDeliveries,
          SUM(CASE WHEN d.metaStatus = 'SENT' THEN 1 ELSE 0 END) as sent,
          SUM(CASE WHEN d.metaStatus = 'DELIVERED' THEN 1 ELSE 0 END) as delivered,
          SUM(CASE WHEN d.metaStatus = 'READ' THEN 1 ELSE 0 END) as read,
          SUM(CASE WHEN d.metaStatus = 'FAILED' THEN 1 ELSE 0 END) as failed
        FROM CAMPAIGN c
        LEFT JOIN DELIVERY d ON d.campaignId = c.ID_CAMPANHA
        WHERE c.ID_CAMPANHA = ?
        GROUP BY c.ID_CAMPANHA
      `).get(req.params.id)
      res.json(campaign)
    } catch (error) {
      res.status(500).json({ error: error.message })
    }
  })

  // ===== Templates =====
  app.get('/api/whatsapp/templates', async (req, res) => {
    try {
      const templates = dbInstance.prepare(`
        SELECT * FROM WHATSAPP_TEMPLATE WHERE tenantId = 'default' ORDER BY createdAt DESC
      `).all()
      res.json(templates)
    } catch (error) {
      res.status(500).json({ error: error.message })
    }
  })

  app.post('/api/whatsapp/templates', async (req, res) => {
    try {
      const { name, languageCode, category, components, variables, description } = req.body
      
      const id = `tmpl_${Date.now()}_${Math.random().toString(36).substr(2,9)}`
      dbInstance.prepare(`
        INSERT INTO WHATSAPP_TEMPLATE (id, tenantId, name, languageCode, category, components, variables, description, status, createdAt)
        VALUES (?, 'default', ?, ?, ?, ?, ?, ?, 'PENDING', datetime('now'))
      `).run(id, req.body.name, req.body.languageCode || 'pt_BR', req.body.category, JSON.stringify(req.body.components), JSON.stringify(req.body.variables || []), req.body.description || '')
      
      // Sincroniza com Evolution API
      const gateway = createEvolutionGateway()
      const result = await getGateway().createTemplate(req.body)
      
      // Atualiza com metaTemplateId
      if (result?.id) {
        dbInstance.prepare('UPDATE WHATSAPP_TEMPLATE SET metaTemplateId = ? WHERE id = ?').run(result.id, result.id)
      }
      
      res.status(201).json({ id, ...req.body })
    } catch (error) {
      res.status(500).json({ error: error.message })
    }
  })

  app.post('/api/whatsapp/templates/sync', async (req, res) => {
    try {
      const gateway = createEvolutionGateway()
      const result = await getGateway().fetchTemplates()
      
      // Sincroniza com banco local
      if (result?.templates) {
        for (const tpl of result.templates) {
          dbInstance.prepare(`
            INSERT OR REPLACE INTO WHATSAPP_TEMPLATE (id, tenantId, metaTemplateId, namespace, name, languageCode, category, status, components, variables, lastSyncedAt, updatedAt)
            VALUES (?, 'default', ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
          `).run(
            `tmpl_${tpl.id || Date.now()}`,
            tpl.id,
            tpl.namespace,
            tpl.name,
            tpl.language,
            tpl.category,
            tpl.status,
            JSON.stringify(tpl.components),
            JSON.stringify(tpl.variables || []),
            new Date().toISOString()
          )
        }
      }
      
      res.json({ synced: true, count: result.templates?.length || 0 })
    } catch (error) {
      res.status(500).json({ error: error.message })
    }
  })

  // ===== Contatos =====
  app.get('/api/whatsapp/contacts/check', async (req, res) => {
    try {
      const { number } = req.query
      const gateway = createEvolutionGateway()
      const result = await getGateway().checkNumber(number)
      res.json(result)
    } catch (error) {
      res.status(500).json({ error: error.message })
    }
  })

  app.post('/api/whatsapp/contacts/import', async (req, res) => {
    try {
      const { contacts } = req.body // Array de { phone, name, attributes }
      let imported = 0
      
      for (const contact of req.body.contacts) {
        const phone = contact.phone.replace(/\D/g, '')
        const formatted = phone.startsWith('55') ? phone : '55' + phone
        
        dbInstance.prepare(`
          INSERT OR IGNORE INTO CONTACT (id, tenantId, phone, name, attributes, optInStatus, createdAt)
          VALUES (?, 'default', ?, ?, ?, 'CONFIRMED', datetime('now'))
        `).run(`contact_${Date.now()}_${Math.random().toString(36).substr(2,9)}`, formatted, contact.name || '', JSON.stringify(contact.attributes || {}))
        imported++
      }
      
      res.json({ imported })
    } catch (error) {
      res.status(500).json({ error: error.message })
    }
  })

  // ===== Webhook =====
  app.post('/api/whatsapp/webhook', async (req, res) => {
    const gateway = createEvolutionGateway()
    await handleWhatsAppWebhook(req, res, gateway, dbInstance)
  })

  // ===== Instância Management =====
  app.post('/api/whatsapp/instance/logout', async (req, res) => {
    try {
      await getGateway().logout()
      res.json({ ok: true })
    } catch (error) {
      res.status(500).json({ error: error.message })
    }
  })

  app.post('/api/whatsapp/instance/restart', async (req, res) => {
    try {
      await getGateway().restartInstance()
      res.json({ ok: true })
    } catch (error) {
      res.status(500).json({ error: error.message })
    }
  })

  app.get('/api/whatsapp/instance/qrcode', async (req, res) => {
    try {
      const result = await getGateway().getQRCode()
      res.json(result)
    } catch (error) {
      res.status(500).json({ error: error.message })
    }
  })

  app.get('/api/whatsapp/instance/status', async (req, res) => {
    try {
      const result = await getGateway().getConnectionState()
      res.json(result)
    } catch (error) {
      res.status(500).json({ error: error.message })
    }
  })

  // ===== Contatos =====
  app.get('/api/whatsapp/contacts/check', async (req, res) => {
    try {
      const { number } = req.query
      const gateway = createEvolutionGateway()
      const result = await getGateway().checkNumber(number)
      res.json(result)
    } catch (error) {
      res.status(500).json({ error: error.message })
    }
  })

  app.post('/api/whatsapp/contacts/import', async (req, res) => {
    try {
      const { contacts } = req.body // Array de { phone, name, attributes }
      let imported = 0
      
      for (const contact of req.body.contacts) {
        const phone = contact.phone.replace(/\D/g, '')
        const formatted = phone.startsWith('55') ? phone : '55' + phone
        
        dbInstance.prepare(`
          INSERT OR IGNORE INTO CONTACT (id, tenantId, phone, name, attributes, optInStatus, createdAt)
          VALUES (?, 'default', ?, ?, ?, 'CONFIRMED', datetime('now'))
        `).run(`contact_${Date.now()}_${Math.random().toString(36).substr(2,9)}`, formatted, contact.name || '', JSON.stringify(contact.attributes || {}))
        imported++
      }
      
      res.json({ imported })
    } catch (error) {
      res.status(500).json({ error: error.message })
    }
  })
}