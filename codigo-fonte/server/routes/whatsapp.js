/**
 * Rotas WhatsApp para app MariaDB
 * Usa EvolutionGateway existente e integra com autenticação do mariadb-app
 */

import { createEvolutionGateway } from '../evolution-gateway.js';
import { fail } from '../errors.js';
import { randomUUID, createHash } from 'crypto';

let evolutionGateway = null;

function getGateway() {
  if (!evolutionGateway) {
    evolutionGateway = createEvolutionGateway();
  }
  return evolutionGateway;
}

/**
 * Valida e formata número de telefone para padrão Evolution API
 * @param {string} number - Número no formato 55+DDD+número
 * @returns {string} Número formatado
 */
function validateAndFormatNumber(number) {
  if (!number) fail(400, 'Número de telefone é obrigatório.');
  
  const clean = String(number).replace(/\D/g, '');
  
  if (!/^55\d{10,11}$/.test(clean)) {
    fail(400, 'Número deve estar no formato 55 + DDD + número (ex: 5511999999999).');
  }
  
  return clean;
}

/**
 * Valida texto da mensagem
 * @param {string} text - Texto da mensagem
 * @returns {string} Texto validado
 */
function validateMessageText(text) {
  if (!text || !text.trim()) fail(400, 'Texto da mensagem é obrigatório.');
  if (text.length > 4096) fail(400, 'Mensagem excede 4096 caracteres.');
  return text.trim();
}

function generateId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
}

/**
 * Gera UUID determinístico v5 (namespace DNS + string) para campanhas individuais
 * @param {string} input - String de entrada
 * @returns {string} UUID v5
 */
function generateDeterministicUUID(input) {
  const namespace = '6ba7b810-9dad-11d1-80b4-00c04fd430c8'; // UUID v5 namespace DNS
  const hash = createHash('sha1').update(namespace + input).digest('hex').slice(0, 32);
  return hash.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

/**
 * Resolve ou cria um campaignId para mensagens individuais
 * Cria registro em CAMPAIGN com UUID determinístico baseado em "individual"
 */
async function resolveIndividualCampaignId(pool) {
  const deliveryCampaignId = generateDeterministicUUID('individual-messages');
  
  // Verifica se já existe
  const [existing] = await pool.execute(
    `SELECT ID_CAMPANHA FROM CAMPAIGN WHERE ID_CAMPANHA = ?`,
    [deliveryCampaignId]
  );
  
  if (existing.length > 0) {
    return deliveryCampaignId;
  }
  
  // Cria registro CAMPAIGN para mensagens individuais
  await pool.execute(`
    INSERT INTO CAMPAIGN (ID_CAMPANHA, tenantId, name, status, createdAt, updatedAt)
    VALUES (?, 'default', 'Mensagens Individuais', 'DRAFT', NOW(), NOW())
    ON DUPLICATE KEY UPDATE updatedAt = NOW()
  `, [deliveryCampaignId]);
  
  return deliveryCampaignId;
}

export function whatsappRoutes(app, pool) {
  
  // ===== Enviar mensagem de texto individual =====
  app.post('/api/whatsapp/send/text', async (req, res) => {
    try {
      const { number, text, delay, linkPreview } = req.body;
      
      const formattedNumber = validateAndFormatNumber(number);
      const messageText = validateMessageText(text);
      
      const tenantId = req.tenantId || 'default';
      const gateway = getGateway();
      
      // 1. Busca ou cria contato
      const phone = formattedNumber; // já validado
      let [contactRows] = await pool.execute(
        `SELECT * FROM CONTACT WHERE tenantId = ? AND phone = ?`,
        ['default', phone]
      );
      
      let contactId;
      if (contactRows.length === 0) {
        contactId = generateId('contact');
        await pool.execute(
          `INSERT INTO CONTACT (id, tenantId, phone, name, optInStatus, createdAt)
           VALUES (?, ?, ?, ?, 'PENDING', NOW())`,
          [contactId, 'default', phone, `Contato ${phone}`]
        );
      } else {
        contactId = contactRows[0].id;
      }
      
      // 2. Resolve campaignId para mensagens individuais (não nulo - FK obrigatória)
      const campaignId = await resolveIndividualCampaignId(pool);
      
      // 3. Verifica idempotência: já existe entrega QUEUED/SENT para este contato+campanha?
      // Permite bypass com force=true no body
      const forceSend = req.body?.force === true;
      let existingDelivery = [];
      if (!forceSend) {
        [existingDelivery] = await pool.execute(
          `SELECT id, metaMessageId, metaStatus FROM DELIVERY 
           WHERE campaignId = ? AND contactId = ? AND metaStatus IN ('QUEUED', 'SENT')
           FOR UPDATE`,
          [campaignId, contactId]
        );
      }
      
      let deliveryId;
      let metaMessageId = null;
      let isRetry = false;
      
      if (existingDelivery.length > 0) {
        // Já existe entrega pendente/enviada - reutiliza
        deliveryId = existingDelivery[0].id;
        metaMessageId = existingDelivery[0].metaMessageId;
        isRetry = existingDelivery[0].metaStatus === 'SENT' && !metaMessageId;
      } else {
        // 4. Cria registro DELIVERY com status QUEUED (idempotência)
        deliveryId = generateId('del');
        const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
        
        await pool.execute(`
          INSERT INTO DELIVERY (
            id, tenantId, campaignId, contactId, contactPhone, contactName,
            templateId, templateName, metaMessageId, metaStatus, variablesUsed, renderedText,
            createdAt, updatedAt
          ) VALUES (?, 'default', ?, ?, ?, ?, NULL, NULL, NULL, 'QUEUED', ?, ?, NOW(), NOW())
        `, [
          deliveryId,
          campaignId,
          contactId,
          phone,
          contactRows.length > 0 ? (contactRows[0].name || 'Contato') : 'Contato',
          JSON.stringify({}), // variablesUsed vazio para sendText
          null // renderedText
        ]);
      }
      
      // 5. Se já foi enviado (tem metaMessageId), não reenvia (exceto se force=true)
      if (metaMessageId && !forceSend) {
        console.log(`⚠️ Mensagem já enviada (metaMessageId: ${metaMessageId}), pulando reenvio`);
        return res.json({
          success: true,
          messageId: metaMessageId,
          deliveryId,
          skipped: true,
          data: { key: { id: metaMessageId } }
        });
      }
      
      // 6. Envia pela Evolution API (sem retry automático - maxRetries: 0 no gateway)
      const payload = { number: phone, text: messageText };
      if (delay !== undefined) payload.delay = Number(delay);
      if (linkPreview !== undefined) payload.linkPreview = Boolean(linkPreview);
      
      const response = await gateway.sendText({ number: phone, text: messageText });
      
      // 7. Extrai metaMessageId da resposta
      const returnedMessageId = response.key?.id || response.messageId;
      
      if (!returnedMessageId) {
        // Falha: mantém QUEUED com erro para revisão manual
        await pool.execute(
          `UPDATE DELIVERY SET metaStatus = 'QUEUED', errorMessage = ?, updatedAt = NOW() 
           WHERE id = ?`,
          ['Resposta inválida da Evolution API: sem messageId', deliveryId]
        );
        throw new Error('Resposta inválida da Evolution API: sem messageId');
      }
      
      // 8. Verifica duplicidade por metaMessageId (idempotência real)
      const [existingByMeta] = await pool.execute(
        `SELECT id FROM DELIVERY WHERE metaMessageId = ?`,
        [returnedMessageId]
      );
      
      if (existingByMeta.length > 0 && existingByMeta[0].id !== deliveryId) {
        // Outro registro já tem este messageId - remove o nosso e usa o existente
        await pool.execute(`DELETE FROM DELIVERY WHERE id = ?`, [deliveryId]);
        deliveryId = existingByMeta[0].id;
        console.log(`⚠️ Duplicidade detectada por metaMessageId, usando entrega existente: ${deliveryId}`);
      } else {
        // 9. Atualiza DELIVERY com metaMessageId e status SENT
        await pool.execute(
          `UPDATE DELIVERY SET metaMessageId = ?, metaStatus = 'SENT', renderedText = ?, sentAt = NOW(), updatedAt = NOW() 
           WHERE id = ?`,
          [returnedMessageId, messageText, deliveryId]
        );
      }
      
      metaMessageId = returnedMessageId;
      
      // 10. Cria registro em INTERACTION para mensagem OUTBOUND (vinculado ao DELIVERY)
      const interactionId = generateId('int');
      const messageTimestamp = Math.floor(Date.now() / 1000);
      
      await pool.execute(`
        INSERT INTO INTERACTION (
          id, tenantId, contactId, contactPhone, contactName,
          direction, type, content, mediaUrl, mediaType, mimeType, fileSize,
          messageId, messageTimestamp, campaignId, deliveryId, processed, assignedTo, respondedAt, responseText, createdAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?, ?, ?, 1, NULL, NULL, NULL, NOW())
      `, [
        interactionId,
        'default',
        contactId,
        phone,
        contactRows.length > 0 ? (contactRows[0].name || 'Contato') : 'Contato',
        'OUTBOUND',
        'TEXT',
        messageText,
        metaMessageId,
        messageTimestamp,
        campaignId,
        deliveryId
      ]);
      
      res.json({
        success: true,
        messageId: metaMessageId,
        deliveryId,
        interactionId,
        data: response
      });
      
    } catch (error) {
      console.error('Erro ao enviar mensagem:', error);
      const status = error.status === 401 || error.message.includes('401') || error.message.includes('403') ? 401 :
                     error.status === 400 || error.message.includes('400') ? 400 : 500;
      res.status(status).json({ 
        success: false, 
        error: error.message 
      });
    }
  });
  
  // ===== Listar mensagens individuais (histórico) =====
  app.get('/api/whatsapp/messages', async (req, res) => {
    try {
      const { limit = 50, offset = 0 } = req.query;
      
      const [rows] = await pool.execute(`
        SELECT 
          d.id as deliveryId,
          d.metaMessageId,
          d.metaStatus,
          d.contactPhone,
          d.contactName,
          d.renderedText,
          d.sentAt,
          d.deliveredAt,
          d.readAt,
          d.failedAt,
          d.errorMessage,
          d.createdAt,
          i.id as interactionId,
          i.direction,
          i.content
        FROM DELIVERY d
        LEFT JOIN INTERACTION i ON i.deliveryId = d.id
        WHERE d.campaignId = (SELECT ID_CAMPANHA FROM CAMPAIGN WHERE name = 'Mensagens Individuais' LIMIT 1)
        ORDER BY d.createdAt DESC
        LIMIT ? OFFSET ?
      `, [Number(limit), Number(offset)]);
      
      res.json({ success: true, messages: rows });
    } catch (error) {
      console.error('Erro ao listar mensagens:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });
  
  // ===== Listar contatos WhatsApp (para seleção no envio individual) =====
  app.get('/api/whatsapp/contacts', async (req, res) => {
    try {
      const [rows] = await pool.execute(`
        SELECT id, phone, name, optInStatus, createdAt
        FROM CONTACT
        WHERE tenantId = 'default'
        ORDER BY name, phone
      `);
      
      res.json({ success: true, contacts: rows });
    } catch (error) {
      console.error('Erro ao listar contatos WhatsApp:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });
  
  // ===== Status da instância =====
  app.get('/api/whatsapp/instance/status', async (req, res) => {
    try {
      const gateway = getGateway();
      const result = await gateway.getConnectionState();
      
      res.json({
        success: true,
        instance: process.env.EVOLUTION_INSTANCE || 'rsouza',
        state: result?.instance?.state || result?.state || 'unknown',
        data: result
      });
    } catch (error) {
      console.error('Erro ao consultar status:', error);
      const status = error.status === 401 || error.message.includes('401') || error.message.includes('403') ? 401 :
                       error.status === 404 || error.message.includes('404') ? 404 : 500;
      res.status(status).json({ 
        success: false, 
        error: error.message 
      });
    }
  });
  
  // ===== QR Code (para reconexão) =====
  app.get('/api/whatsapp/instance/qrcode', async (req, res) => {
    try {
      const gateway = getGateway();
      const result = await gateway.getQRCode();
      
      res.json({
        success: true,
        qrcode: result?.qrcode?.base64 || result?.base64 || result,
        data: result
      });
    } catch (error) {
      console.error('Erro ao obter QR Code:', error);
      res.status(500).json({ 
        success: false, 
        error: error.message 
      });
    }
  });
  
  // ===== Verificar número no WhatsApp =====
  app.post('/api/whatsapp/contacts/check', async (req, res) => {
    try {
      const { number } = req.body;
      const formattedNumber = validateAndFormatNumber(number);
      
      const gateway = getGateway();
      const result = await gateway.checkNumber(formattedNumber);
      
      res.json({
        success: true,
        number: formattedNumber,
        exists: result?.exists || result?.exists === true,
        data: result
      });
    } catch (error) {
      console.error('Erro ao verificar número:', error);
      const status = error.status === 401 || error.message.includes('401') || error.message.includes('403') ? 401 :
                       error.status === 404 || error.message.includes('404') ? 404 :
                       error.status === 400 || error.message.includes('400') ? 400 : 500;
      res.status(status).json({ 
        success: false, 
        error: error.message 
      });
    }
  });
}

export default whatsappRoutes;