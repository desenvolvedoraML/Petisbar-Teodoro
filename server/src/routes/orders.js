import {issueReorderReward,reviewStoryReward,STORY_REFERENCE_PATTERN} from '../services/reorder-rewards.js';
import { createHash, randomUUID } from 'node:crypto';
import { counterDrink, counterAlcohol, counterQuoteSchema, counterSaleSchema, counterStockConfigurationError } from '../domain/counter-sale.js';
import { z } from 'zod';
import { ORDER_STATUSES } from '../domain/orders.js';
import { requirePermission } from '../middleware/auth.js';
import { transitionOrderStatus } from '../services/order-effects.js';
import { sendCustomerEmail } from '../services/customer-email.js';
import { notifyCustomerWhatsApp } from '../services/order-whatsapp-notifications.js';
import { roundMoney } from '../services/order-pricing.js';
import { calculatePromotions } from '../services/promotions.js';
import { reserveOrderStock } from '../services/order-stock-reservations.js';

const listSchema = z.object({
  status: z.enum(ORDER_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
const idSchema = z.string().min(1).max(200);
const statusSchema = z.object({ status: z.enum(ORDER_STATUSES) });
const orderBarcode = orderNumber => `PB-${String(orderNumber).padStart(6, '0')}`;

function printTicketFromRow(row) {
  return {
    barcode: orderBarcode(row.order_number),
    orderNumber: Number(row.order_number),
    clientName: row.client_name,
    customerPhone: row.customer_phone,
    fulfillmentType: row.fulfillment_type,
    deliveryAddress: row.delivery_address || {},
    paymentMethod: row.payment_method,
    notes: row.notes,
    items: (row.items || []).map(item => ({
      name: item.name, quantity: Number(item.quantity), options: item.options || {}, subtotal: Number(item.subtotal || 0),
    })),
    total: Number(row.total),
    createdAt: row.created_at,
  };
}

async function ensurePrintTicket(client, row, userId) {
  const payload = printTicketFromRow(row);
  await client.query(`INSERT INTO order_print_jobs(order_id,print_type,status,payload,requested_by)
    VALUES($1,'comanda','requested',$2,$3) ON CONFLICT(order_id,print_type) DO NOTHING`, [row.id, JSON.stringify(payload), userId]);
  const saved = await client.query("SELECT payload FROM order_print_jobs WHERE order_id=$1 AND print_type='comanda'", [row.id]);
  const ticket=saved.rows[0]?.payload || payload;
  const rewardToken=await issueReorderReward(client,row);
  return rewardToken?{...ticket,rewardToken}:ticket;
}
const manualDeliveryAddressSchema = z.object({
  street: z.string().trim().max(160).default(''),
  number: z.string().trim().max(30).default(''),
  district: z.string().trim().max(100).default(''),
  city: z.string().trim().max(100).default(''),
  postalCode: z.string().trim().regex(/^(?:\d{5}-?\d{3})?$/).default(''),
  complement: z.string().trim().max(120).default(''),
  reference: z.string().trim().max(180).default(''),
});

const createSchema = z.object({
  clientId: z.string().max(100).nullable().optional(),
  clientName: z.string().trim().min(1).max(120).default('Balcão'),
  source: z.enum(['WhatsApp', 'iFood', 'Site', 'Instagram', 'Balcão', 'Telefone', 'Google', 'Outro canal']).default('Balcão'),
  paymentMethod: z.enum(['Dinheiro', 'Cartão Débito', 'Cartão Crédito', 'PIX', 'iFood', 'Fiado']),
  notes: z.string().trim().max(500).default(''),
  scheduledFor:z.string().datetime().nullable().optional(),
  deliveryFee: z.number().nonnegative().max(10000).default(0),
  fulfillmentType:z.enum(['retirada','entrega']).optional(),
  deliveryAddress:manualDeliveryAddressSchema.optional(),
  customerPhone:z.string().trim().max(24).default(''),
  discount: z.number().nonnegative().max(10000).default(0),
  combos:z.array(z.object({promotionId:z.string().uuid(),selections:z.array(z.object({groupId:z.string().uuid(),items:z.array(z.object({productId:z.string().min(1),quantity:z.number().int().min(1).max(20),flavoredIce:z.boolean().default(false),options:z.record(z.string(),z.unknown()).default({})})).min(1)})).min(1)})).max(10).default([]),
  items: z.array(z.object({
    productId: z.string().min(1).max(100),
    quantity: z.number().int().min(1).max(100),
    options: z.record(z.string(), z.unknown()).default({}),
  })).max(50).default([]),
}).refine(data=>data.items.length+data.combos.flatMap(c=>c.selections.flatMap(g=>g.items)).length>0);

function serializeOrder(row) {
  return {
    id: row.id,
    orderNumber: Number(row.order_number),
    barcode: orderBarcode(row.order_number),
    source: row.source,
    acquisitionChannel: row.acquisition_channel,
    clientId: row.client_id,
    clientName: row.client_name,
    customerPhone: row.customer_phone,
    customerAccountId: row.customer_account_id,
    customerEmail: row.customer_email,
    status: row.status,
    subtotal: Number(row.subtotal),
    deliveryFee: Number(row.delivery_fee),
    discount: Number(row.discount),
    promotionDiscount:Number(row.promotion_discount||0),
    couponDiscount:Number(row.coupon_discount||0),
    appliedPromotions:row.applied_promotions||[],
    appliedCoupons:row.applied_coupons||[],
    total: Number(row.total),
    paymentMethod: row.payment_method,
    notes: row.notes,
    scheduledFor:row.scheduled_for,
    tableNumber:row.table_number,
    fulfillmentType: row.fulfillment_type,
    deliveryAddress: row.delivery_address,
    effectsAppliedAt: row.effects_applied_at,
    effectsReversedAt: row.effects_reversed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    items: row.items || [],
  };
}

const orderSelect = `
  SELECT o.*,
    MAX(ca.email) AS customer_email,
    COALESCE(jsonb_agg(jsonb_build_object(
      'id',oi.id,'productId',oi.product_id,'name',oi.name,'quantity',oi.quantity,
      'unitPrice',oi.unit_price,'listUnitPrice',oi.list_unit_price,'promotionDiscount',oi.promotion_discount,
      'promotionApplicationId',oi.promotion_application_id,'promotionCode',(SELECT pa.code FROM promotion_applications pa WHERE pa.id=oi.promotion_application_id),
      'comboGroupId',oi.combo_group_id,'comboGroupName',COALESCE(oi.combo_group_name,(SELECT pg.name FROM promotion_groups pg WHERE pg.id=oi.combo_group_id)),
      'subtotal',oi.subtotal,'options',oi.options
    ) ORDER BY oi.id) FILTER (WHERE oi.id IS NOT NULL),'[]'::jsonb) AS items
    ,COALESCE((SELECT jsonb_agg(jsonb_build_object('code',pa.code,'name',pa.name,'ruleType',pa.rule_type,
      'discount',pa.discount_amount,'normalSubtotal',pa.normal_subtotal,'appliedSubtotal',pa.applied_subtotal,
      'items',pa.item_snapshot) ORDER BY pa.created_at,pa.code) FROM promotion_applications pa WHERE pa.order_id=o.id),'[]'::jsonb) AS applied_promotions
    ,CASE WHEN o.coupon_code IS NOT NULL THEN jsonb_build_array(jsonb_build_object('code',o.coupon_code,'discount',o.coupon_discount))
      ELSE COALESCE((SELECT jsonb_agg(jsonb_build_object('code',c.code,'discount',cr.discount_amount) ORDER BY c.code)
        FROM coupon_redemptions cr JOIN coupons c ON c.id=cr.coupon_id WHERE cr.order_id=o.id),'[]'::jsonb) END AS applied_coupons
  FROM orders o
  LEFT JOIN customer_accounts ca ON ca.id=o.customer_account_id
  LEFT JOIN order_items oi ON oi.order_id=o.id
`;

export default async function orderRoutes(app) {
  const counterAccess={preHandler:requirePermission('orders.write')};
  app.get('/orders/counter-sale/catalog',counterAccess,async (_request,reply)=>{
    reply.header('Cache-Control','no-store');
    const products=(await app.db.query('SELECT id,name,category,sale_price,option_groups FROM products WHERE active=true ORDER BY name')).rows;
    return {data:products.filter(product=>counterDrink(product.category)).map(product=>({...product,alcohol:counterAlcohol(product.category)}))};
  });
  const priceCounter=async (client,items,lock=false)=>{
    const price=await calculatePromotions(client,items,[],{lock,fulfillmentType:'retirada'});
    if(price.error)return price;
    if(price.items.some(item=>!counterDrink(item.category)))return {error:'counter_drinks_only'};
    return price;
  };
  app.post('/orders/counter-sale/quote',counterAccess,async(request,reply)=>{
    const parsed=counterQuoteSchema.safeParse(request.body);
    if(!parsed.success)return reply.code(400).send({error:'validation_error'});
    const priced=await priceCounter(app.db,parsed.data.items);
    if(priced.error)return reply.code(409).send({error:priced.error});
    const products=new Map((await app.db.query('SELECT id,option_groups FROM products WHERE id=ANY($1::text[])',[parsed.data.items.map(i=>i.productId)])).rows.map(p=>[p.id,p]));
    return {data:{total:roundMoney(priced.subtotal-priced.promotionDiscount),discount:priced.promotionDiscount,
      alcohol:priced.items.some(item=>counterAlcohol(item.category)),stockWarning:counterStockConfigurationError(products,parsed.data.items)}};
  });
  const createOrder=counter=>async (request, reply) => {
    const parsed = (counter?counterSaleSchema:createSchema).safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'validation_error', details: parsed.error.flatten() });
    const quick=counter?parsed.data:null;
    const input = counter?{...parsed.data,source:'Balcão',clientName:'Balcão',fulfillmentType:'retirada',
      deliveryFee:0,discount:0,customerPhone:'',combos:[],notes:''}:parsed.data;
    // Older authenticated clients did not send fulfillmentType. Keep their fee-based inference,
    // but require a usable address for newly explicit deliveries.
    const fulfillmentType = input.fulfillmentType || (input.deliveryFee > 0 ? 'entrega' : 'retirada');
    const deliveryAddress = fulfillmentType === 'entrega' ? (input.deliveryAddress || {}) : {};
    const deliveryFee = fulfillmentType === 'entrega' ? input.deliveryFee : 0;
    if (input.fulfillmentType === 'entrega' && ['street', 'number', 'district', 'city'].some(key => !deliveryAddress[key])) {
      return reply.code(400).send({ error: 'delivery_address_required' });
    }
    const client = await app.db.connect();
    try {
      await client.query('BEGIN');
      const id=counter?`pos-balcao-${quick.requestKey}`:`pos-${randomUUID()}`;
      const requestFingerprint=counter?createHash('sha256').update(JSON.stringify(quick)).digest('hex'):null;
      if(counter){
        // Same lock order as closing cash and applying sale effects.
        await client.query('SELECT pg_advisory_xact_lock(71652201)');
        const prior=await client.query(`SELECT o.created_by,a.metadata FROM orders o LEFT JOIN audit_logs a ON a.entity_id=o.id AND a.action='order.counter_sale' WHERE o.id=$1`,[id]);
        if(prior.rowCount){
          if(prior.rows[0].created_by!==request.user.id || prior.rows[0].metadata?.fingerprint!==requestFingerprint){
            await client.query('ROLLBACK'); return reply.code(409).send({error:'counter_request_reused'});
          }
          const current=await client.query(`${orderSelect} WHERE o.id=$1 GROUP BY o.id`,[id]);
          await client.query('COMMIT');
          return reply.code(201).send({data:serializeOrder(current.rows[0])});
        }
        if(quick.paymentMethod==='Dinheiro'&&!(await client.query('SELECT id FROM cash_sessions WHERE closed_at IS NULL LIMIT 1')).rowCount){
          await client.query('ROLLBACK'); return reply.code(409).send({error:'counter_cash_closed'});
        }
      }
      const priced = counter?await priceCounter(client,input.items,true):await calculatePromotions(client, input.items, input.combos, { lock: true, fulfillmentType });
      if (priced.error) {
        await client.query('ROLLBACK');
        return reply.code(409).send({ error: priced.error });
      }
      if(counter){
        const catalog=(await client.query('SELECT id,option_groups FROM products WHERE id=ANY($1::text[])',[input.items.map(i=>i.productId)])).rows;
        const stockError=counterStockConfigurationError(new Map(catalog.map(p=>[p.id,p])),input.items);
        if(stockError || (!quick.adultConfirmed&&priced.items.some(item=>counterAlcohol(item.category)))){
          await client.query('ROLLBACK'); return reply.code(409).send({error:stockError||'counter_adult_confirmation'});
        }
      }
      if (priced.items.some(item => item.currentStock !== null && Number(item.currentStock) < item.quantity)) {
        await client.query('ROLLBACK');
        return reply.code(409).send({ error: 'insufficient_stock' });
      }
      let clientId = input.clientId || null;
      let clientName = input.clientName;
      if (clientId) {
        const customer = await client.query('SELECT id,name FROM clients WHERE id=$1 AND active=true', [clientId]);
        if (!customer.rowCount) {
          await client.query('ROLLBACK');
          return reply.code(404).send({ error: 'client_not_found' });
        }
        clientName = customer.rows[0].name;
      }
      const numberResult = await client.query("SELECT nextval('order_number_seq') AS number");
      const orderNumber = Number(numberResult.rows[0].number);
      if (input.discount > priced.subtotal - priced.promotionDiscount + deliveryFee) {
        await client.query('ROLLBACK');
        return reply.code(400).send({ error: 'invalid_discount' });
      }
      const total = roundMoney(priced.subtotal + deliveryFee - priced.promotionDiscount - input.discount);
      if(counter&&total!==quick.expectedTotal){
        await client.query('ROLLBACK'); return reply.code(409).send({error:'counter_price_changed'});
      }
      if(input.scheduledFor&&new Date(input.scheduledFor)<=new Date()){await client.query('ROLLBACK');return reply.code(400).send({error:'schedule_must_be_future'});}
      await client.query(`
        INSERT INTO orders
          (id,order_number,source,client_id,client_name,status,subtotal,delivery_fee,discount,total,
           payment_method,notes,fulfillment_type,created_by,promotion_discount,scheduled_for,delivery_address,customer_phone)
        VALUES ($1,$2,$3,$4,$5,$18,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
      `, [id,orderNumber,input.source,clientId,clientName,priced.subtotal,deliveryFee,roundMoney(priced.promotionDiscount+input.discount),total,
        input.paymentMethod,input.notes,fulfillmentType,request.user.id,priced.promotionDiscount,input.scheduledFor||null,
        JSON.stringify(deliveryAddress),input.customerPhone,counter?'Pronto':'Novo']);
      const reservation=await reserveOrderStock(client,{orderId:id,items:priced.items});
      if(reservation.error){await client.query('ROLLBACK');return reply.code(409).send({error:reservation.error,details:reservation});}
      for(const application of priced.promotions)await client.query(`INSERT INTO promotion_applications(id,order_id,promotion_id,code,name,rule_type,discount_amount,normal_subtotal,applied_subtotal,item_snapshot)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[application.id,id,application.promotionId,application.code,application.name,application.ruleType,application.discount,application.normalSubtotal,application.appliedSubtotal,JSON.stringify(application.comboGroups||application.items||[])]);
      for (const item of priced.items) {
        await client.query(`
          INSERT INTO order_items (order_id,product_id,name,quantity,unit_price,subtotal,options,list_unit_price,promotion_discount,promotion_application_id,combo_group_id,combo_group_name)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
        `, [id,item.productId,item.name,item.quantity,item.unitPrice,item.subtotal,item.options,item.listUnitPrice,item.promotionDiscount,item.promotionApplicationId,item.comboGroupId,item.comboGroupName]);
      }
      await client.query(`
        INSERT INTO audit_logs (user_id,action,entity_type,entity_id,metadata,ip)
        VALUES ($1,'order.create','order',$2,$3,$4)
      `, [request.user.id,id,{ source: input.source, total },request.ip]);
      if(counter){
        await transitionOrderStatus(client,{orderId:id,nextStatus:'Concluído',userId:request.user.id,ip:request.ip});
        await client.query(`INSERT INTO audit_logs(user_id,action,entity_type,entity_id,metadata,ip)
          VALUES($1,'order.counter_sale','order',$2,$3,$4)`,[request.user.id,id,{fingerprint:requestFingerprint,paymentMethod:input.paymentMethod,total},request.ip]);
      }
      const current = await client.query(`${orderSelect} WHERE o.id=$1 GROUP BY o.id`, [id]);
      await client.query('COMMIT');
      return reply.code(201).send({ data: serializeOrder(current.rows[0]) });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  };
  app.post('/orders',counterAccess,createOrder(false));
  app.post('/orders/counter-sale',counterAccess,createOrder(true));

  const storyReviewAccess={preHandler:requirePermission('orders.write'),config:{rateLimit:{max:20,timeWindow:'1 minute'}}};
  app.post('/orders/story-rewards/review',storyReviewAccess,async(request,reply)=>{
    reply.header('Cache-Control','no-store');
    const body=z.object({reference:z.string().trim().regex(STORY_REFERENCE_PATTERN),approve:z.boolean().default(false)}).safeParse(request.body);
    if(!body.success)return reply.code(400).send({error:'validation_error'});
    const {reference,approve}=body.data;
    const client=await app.db.connect();
    try{
      await client.query('BEGIN');
      const data=await reviewStoryReward(client,reference,{approve});
      await client.query('COMMIT');
      if(!data)return reply.code(404).send({error:'story_reference_not_found'});
      return {data};
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  });
  // Explicit activation separates deployment from launch. The date cutover
  // is an insert-once operation and applies only to signed-in new orders.
  app.post('/orders/story-rewards/enable',{preHandler:requirePermission('settings.manage')},async(request,reply)=>{
    reply.header('Cache-Control','no-store');
    if(request.body?.confirm!==true)return reply.code(400).send({error:'explicit_confirmation_required'});
    await app.db.query("INSERT INTO app_settings(key,value) VALUES('storefront.reorderStoryStartsAt',to_jsonb(now())) ON CONFLICT(key) DO NOTHING");
    const r=await app.db.query("SELECT value FROM app_settings WHERE key='storefront.reorderStoryStartsAt'");
    return {data:{startsAt:r.rows[0]?.value}};
  });

  app.get('/orders', { preHandler: requirePermission('orders.read') }, async (request, reply) => {
    const parsed = listSchema.safeParse(request.query);
    if (!parsed.success) return reply.code(400).send({ error: 'validation_error' });
    const { status, limit, offset } = parsed.data;
    const result = await app.db.query(`${orderSelect}
      WHERE ($1::text IS NULL OR o.status=$1)
      GROUP BY o.id ORDER BY o.created_at DESC LIMIT $2 OFFSET $3
    `, [status || null, limit, offset]);
    return { data: result.rows.map(serializeOrder), pagination: { limit, offset } };
  });

  app.get('/orders/:id', { preHandler: requirePermission('orders.read') }, async (request, reply) => {
    const id = idSchema.safeParse(request.params.id);
    if (!id.success) return reply.code(400).send({ error: 'validation_error' });
    const result = await app.db.query(`${orderSelect} WHERE o.id=$1 GROUP BY o.id`, [id.data]);
    if (!result.rowCount) return reply.code(404).send({ error: 'order_not_found' });
    return { data: serializeOrder(result.rows[0]) };
  });

  app.post('/orders/:id/print-ticket', { preHandler: requirePermission('orders.write') }, async (request, reply) => {
    const id = idSchema.safeParse(request.params.id);
    if (!id.success) return reply.code(400).send({ error: 'validation_error' });
    const client = await app.db.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(`${orderSelect} WHERE o.id=$1 GROUP BY o.id`, [id.data]);
      if (!result.rowCount) throw Object.assign(new Error('order_not_found'), { code: 'order_not_found', statusCode: 404 });
      const ticket = await ensurePrintTicket(client, result.rows[0], request.user.id);
      await client.query('COMMIT');
      return { data: ticket };
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  });

  app.patch('/orders/:id/status', { preHandler: requirePermission('orders.write') }, async (request, reply) => {
    const id = idSchema.safeParse(request.params.id);
    const body = statusSchema.safeParse(request.body);
    if (!id.success || !body.success) return reply.code(400).send({ error: 'validation_error' });
    const client = await app.db.connect();
    try {
      await client.query('BEGIN');
      const before = await client.query('SELECT status FROM orders WHERE id=$1 FOR UPDATE', [id.data]);
      if (!before.rowCount) throw Object.assign(new Error('order_not_found'), { code: 'order_not_found', statusCode: 404 });
      const order = await transitionOrderStatus(client, {
        orderId: id.data,
        nextStatus: body.data.status,
        userId: request.user.id,
        ip: request.ip,
      });
      const current = await client.query(`${orderSelect} WHERE o.id=$1 GROUP BY o.id`, [order.id]);
      const printTicket = body.data.status === 'Em Produção' && before.rows[0].status !== 'Em Produção'
        ? await ensurePrintTicket(client, current.rows[0], request.user.id)
        : null;
      const emailResult = await client.query('SELECT ca.email FROM customer_accounts ca JOIN orders o ON o.customer_account_id=ca.id WHERE o.id=$1', [order.id]);
      await client.query('COMMIT');
      const email = emailResult.rows[0]?.email;
      if (email) void sendCustomerEmail({ email, subject: `Pedido #${current.rows[0].order_number}: ${body.data.status}`, text: `Seu pedido #${current.rows[0].order_number} agora está com status: ${body.data.status}.` }).catch(error => request.log.error({ event: 'order_status_email_failed', orderId: order.id, error: error.message }, 'falha ao enviar atualização do pedido'));
      const previousStatus = before.rows[0].status;
      const duplicateConfirmation = body.data.status === 'Em Produção' && previousStatus === 'Confirmado';
      if (previousStatus !== body.data.status && !duplicateConfirmation) {
        void notifyCustomerWhatsApp({
          phone: current.rows[0].customer_phone,
          status: body.data.status,
          fulfillmentType: current.rows[0].fulfillment_type,
          clientName: current.rows[0].client_name,
          items: current.rows[0].items,
          total: current.rows[0].total,
        }).catch(error => request.log.error({ event: 'order_status_whatsapp_failed', orderId: order.id, error: error.message }, 'falha ao enviar atualização do pedido no WhatsApp'));
      }
      return { data: serializeOrder(current.rows[0]), ...(printTicket ? { printTicket } : {}) };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  });
}
