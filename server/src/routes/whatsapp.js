import { config } from '../config.js';
import { requirePermission } from '../middleware/auth.js';
import { isWhatsAppConfigured, sendWhatsAppTemplate } from '../services/whatsapp-client.js';
import { z } from 'zod';

const templateSchema = z.object({
  to: z.string(),
  templateName: z.string(),
  languageCode: z.string().optional(),
  components: z.array(z.record(z.string(), z.unknown())).optional(),
});

export default async function whatsappRoutes(app) {
  app.get('/integrations/whatsapp/status', { preHandler: requirePermission('settings.manage') }, async () => ({ data: {
    enabled: config.WHATSAPP_ENABLED,
    configured: isWhatsAppConfigured(),
    provider: 'meta_cloud_api',
    outboundMode: isWhatsAppConfigured() ? 'template_only' : 'manual_only',
  }}));

  // Envio manual/explícito para teste e suporte. Os avisos automáticos de
  // pedido ficam em services/order-whatsapp-notifications.js.
  app.post('/integrations/whatsapp/template', { preHandler: requirePermission('settings.manage'), config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    if (!isWhatsAppConfigured()) return reply.code(503).send({ error: 'whatsapp_provider_not_configured' });
    const parsed = templateSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'validation_error' });
    const result = await sendWhatsAppTemplate(parsed.data);
    await app.db.query('INSERT INTO audit_logs(user_id,action,entity_type,metadata,ip) VALUES($1,$2,$3,$4,$5)', [request.user.id, 'whatsapp.template.send', 'whatsapp_message', { to: parsed.data.to, templateName: parsed.data.templateName, messageId: result.messageId }, request.ip]);
    return { data: result };
  });

  app.get('/integrations/whatsapp/webhook', async (request, reply) => {
    const query = request.query || {};
    if (query['hub.mode'] !== 'subscribe' || query['hub.verify_token'] !== config.WHATSAPP_VERIFY_TOKEN) return reply.code(403).send('forbidden');
    return reply.type('text/plain').send(String(query['hub.challenge'] || ''));
  });

  app.post('/integrations/whatsapp/webhook', async (_request, reply) => reply.code(200).send({ received: true }));
}
