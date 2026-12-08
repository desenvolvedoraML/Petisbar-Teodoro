import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { config } from './config.js';
import { db } from './db.js';
import authRoutes from './routes/auth.js';
import customerAuthRoutes from './routes/customer-auth.js';
import customerOrderRoutes from './routes/customer-orders.js';
import catalogRoutes from './routes/catalog.js';
import healthRoutes from './routes/health.js';
import dashboardRoutes from './routes/dashboard.js';
import paymentRoutes from './routes/payments.js';
import operationsRoutes from './routes/operations.js';
import documentRoutes from './routes/documents.js';
import couponRoutes from './routes/coupons.js';
import { startPaymentReconciliation } from './services/payment-reconciliation.js';
import migrationRoutes from './routes/migration.js';
import publicOrderRoutes from './routes/public-orders.js';
import ifoodRoutes from './routes/ifood.js';
import userRoutes from './routes/users.js';
import aiRoutes from './routes/ai.js';
import orderRoutes from './routes/orders.js';
import clientsRoutes from './routes/clients.js';
import stockRoutes from './routes/stock.js';
import financeRoutes from './routes/finance.js';
import suppliersRoutes from './routes/suppliers.js';
import purchasesRoutes from './routes/purchases.js';
import reportsRoutes from './routes/reports.js';
import settingsRoutes from './routes/settings.js';
import accountingFiscalRoutes from './routes/accounting-fiscal.js';
import promotionRoutes from './routes/promotions.js';
import whatsappRoutes from './routes/whatsapp.js';
import recipeCardRoutes from './routes/recipe-cards.js';
import deliveryRoutes from './routes/delivery.js';
import { startIfoodWorker } from './services/ifood-worker.js';

export async function buildApp() {
  const app = Fastify({ bodyLimit: 10 * 1024 * 1024, logger: { redact: ['req.headers.authorization', 'req.headers.cookie'] }, trustProxy: true });
  app.decorate('db', db);
  app.setErrorHandler((error, request, reply) => {
    request.log.error({code:error.code||'internal_error',name:error.name},'Falha ao processar solicitação');
    if(error.name==='ZodError')return reply.code(400).send({error:'validation_error'});
    if(error.code==='23503')return reply.code(409).send({error:'record_in_use'});
    if(error.code==='23505')return reply.code(409).send({error:'record_already_exists'});
    const status = error.statusCode && error.statusCode < 500 ? error.statusCode : 500;
    reply.code(status).send({
      error: status === 500 ? 'internal_error' : error.code || 'request_error',
      ...(status < 500 && error.details ? { details: error.details } : {}),
    });
  });
  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(cookie, { secret: config.COOKIE_SECRET, hook: 'onRequest' });
  await app.register(cors, { origin: config.APP_ORIGIN, credentials: true, methods: ['GET','POST','PUT','PATCH','DELETE'] });
  await app.register(rateLimit, { max: 120, timeWindow: '1 minute' });

  app.addHook('onRequest', async (request, reply) => {
    if (['POST','PUT','PATCH','DELETE'].includes(request.method)) {
      const origin = request.headers.origin;
      if (origin && origin !== config.APP_ORIGIN) return reply.code(403).send({ error: 'invalid_origin' });
    }
  });

  await app.register(healthRoutes, { prefix: '/api/v1' });
  await app.register(dashboardRoutes, { prefix: '/api/v1' });
  await app.register(paymentRoutes, { prefix: '/api/v1' });
  await app.register(operationsRoutes, { prefix: '/api/v1' });
  await app.register(documentRoutes, { prefix: '/api/v1' });
  await app.register(couponRoutes, { prefix: '/api/v1' });
  await app.register(authRoutes, { prefix: '/api/v1' });
  await app.register(customerAuthRoutes, { prefix: '/api/v1' });
  await app.register(customerOrderRoutes, { prefix: '/api/v1' });
  await app.register(catalogRoutes, { prefix: '/api/v1' });
  await app.register(recipeCardRoutes, { prefix: '/api/v1' });
  await app.register(migrationRoutes, { prefix: '/api/v1' });
  await app.register(publicOrderRoutes, { prefix: '/api/v1' });
  await app.register(ifoodRoutes, { prefix: '/api/v1' });
  await app.register(userRoutes, { prefix: '/api/v1' });
  await app.register(aiRoutes, { prefix: '/api/v1' });
  await app.register(orderRoutes, { prefix: '/api/v1' });
  await app.register(deliveryRoutes, { prefix: '/api/v1' });
  await app.register(clientsRoutes, { prefix: '/api/v1' });
  await app.register(stockRoutes, { prefix: '/api/v1' });
  await app.register(financeRoutes, { prefix: '/api/v1' });
  await app.register(suppliersRoutes, { prefix: '/api/v1' });
  await app.register(purchasesRoutes, { prefix: '/api/v1' });
  await app.register(reportsRoutes, { prefix: '/api/v1' });
  await app.register(settingsRoutes, { prefix: '/api/v1' });
  await app.register(accountingFiscalRoutes, { prefix: '/api/v1' });
  await app.register(promotionRoutes, { prefix: '/api/v1' });
  await app.register(whatsappRoutes, { prefix: '/api/v1' });

  let stopIfoodWorker = () => {};
  let stopPayments=()=>{};
  app.addHook('onReady', async () => { stopIfoodWorker = startIfoodWorker(app); stopPayments=startPaymentReconciliation(app); });
  app.addHook('onClose', async () => { stopIfoodWorker(); stopPayments(); });

  return app;
}

