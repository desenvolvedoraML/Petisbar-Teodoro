import {createHmac,randomBytes} from 'node:crypto';
import {config} from '../config.js';

export const REORDER_MINIMUM = 59;
export const REORDER_GIFT = Object.freeze({productId:'p-aca001',quantity:1,options:{flavor:'natural'}});
export const TOKEN_PATTERN = /^[0-9a-f]{32}$/;
const statusComplete = ['Entregue','Concluído'];

export function rewardPhoneDigest(value){
  let phone=String(value||'').replace(/\D/g,'');
  if(/^55\d{10,11}$/.test(phone))phone=phone.slice(2);
  return /^[1-9]\d{9,10}$/.test(phone) ? createHmac('sha256',config.COOKIE_SECRET).update('reorder-batidinha-v1:'+phone).digest('hex') : null;
}

export async function issueReorderReward(db,order){
  if(order.source!=='Cardápio Digital'||!['entrega','retirada'].includes(order.fulfillment_type)||!['Em Produção','Pronto','Saiu para Entrega',...statusComplete].includes(order.status)||!(Number(order.total)>0))return null;
  const digest=rewardPhoneDigest(order.customer_phone);
  if(!digest)return null;
  // Never change the QR type of an order that already has a printed token.
  await db.query('SELECT id FROM orders WHERE id=$1 FOR UPDATE',[order.id]);
  const story=await db.query('SELECT token FROM reorder_story_rewards WHERE origin_order_id=$1',[order.id]);
  if(story.rowCount)return story.rows[0].token;
  const legacy=await db.query('SELECT token FROM reorder_rewards WHERE origin_order_id=$1',[order.id]);
  if(!legacy.rowCount&&order.customer_account_id){
    const created=await db.query(`
      INSERT INTO reorder_story_rewards(origin_order_id,token,reference,phone_digest)
      SELECT $1,$2,$3,$4::varchar FROM app_settings s
      WHERE s.key='storefront.reorderStoryStartsAt'
        AND $5::timestamptz >= (s.value #>> '{}')::timestamptz
        AND NOT EXISTS (
          SELECT 1 FROM reorder_reward_redemptions r JOIN orders o ON o.id=r.redeemed_order_id
          WHERE r.phone_digest=$4::varchar AND o.status<>'Cancelado')
      ON CONFLICT(origin_order_id) DO NOTHING RETURNING token`,
      [order.id,randomBytes(16).toString('hex'),'PB-'+randomBytes(6).toString('hex').toUpperCase(),digest,order.created_at]);
    if(created.rowCount)return created.rows[0].token;
  }
  const result=await db.query(`
    INSERT INTO reorder_rewards(origin_order_id,token,phone_digest)
    SELECT $1,$2,$3::varchar FROM app_settings s
    WHERE s.key='storefront.reorderRewardStartsAt' AND $4::timestamptz >= (s.value #>> '{}')::timestamptz
      AND NOT EXISTS (
        SELECT 1 FROM reorder_reward_redemptions r JOIN orders o ON o.id=r.redeemed_order_id
        WHERE r.phone_digest=$3 AND o.status<>'Cancelado'
      )
    ON CONFLICT(origin_order_id) DO NOTHING
    RETURNING token`,[order.id,randomBytes(16).toString('hex'),digest,order.created_at]);
  if(result.rowCount)return result.rows[0].token;
  const existing=await db.query(`SELECT t.token FROM reorder_rewards t
    WHERE t.origin_order_id=$1 AND NOT EXISTS(
      SELECT 1 FROM reorder_reward_redemptions r JOIN orders o ON o.id=r.redeemed_order_id
      WHERE r.phone_digest=t.phone_digest AND o.status<>'Cancelado')`,[order.id]);
  return existing.rows[0]?.token||null;
}

export async function readReorderReward(db,token,{lock=false,accountId=null}={}){
  if(!TOKEN_PATTERN.test(token))return {state:'invalid'};
  const result=await db.query(`SELECT t.origin_order_id,t.phone_digest,o.status,
      delivery.completed_at + interval '14 days' AS expires_at,
      delivery.completed_at + interval '14 days' > now() AS in_time,
      EXISTS(SELECT 1 FROM reorder_reward_redemptions r JOIN orders ro ON ro.id=r.redeemed_order_id
          WHERE r.phone_digest=t.phone_digest AND ro.status<>'Cancelado') AS redeemed
    FROM reorder_rewards t JOIN orders o ON o.id=t.origin_order_id
    LEFT JOIN LATERAL (
      SELECT min(h.created_at) AS completed_at FROM order_status_history h
      WHERE h.order_id=o.id AND h.status IN ('Entregue','Concluído')
    ) delivery ON true WHERE t.token=$1 ${lock?'FOR SHARE OF o':''}`,[token]);
  const row=result.rows[0];
  if(!row)return readStoryReward(db,token,{lock,accountId});
  if(row.status==='Cancelado')return {state:'invalid'};
  if(row.redeemed)return {state:'used'};
  if(!statusComplete.includes(row.status)||!row.expires_at)return {state:'pending'};
  if(!row.in_time)return {state:'expired'};
  return {state:'ready',originOrderId:row.origin_order_id,phoneDigest:row.phone_digest,expiresAt:row.expires_at};
}

export const STORY_REFERENCE_PATTERN=/^PB-[0-9A-F]{12}$/;
const storySelect=`
  SELECT t.origin_order_id,t.phone_digest,t.reference,t.approved_at,o.status,o.order_number,
    o.customer_account_id,
    delivery.completed_at + interval '14 days' AS expires_at,
    delivery.completed_at + interval '14 days' > now() AS in_time,
    EXISTS(SELECT 1 FROM reorder_reward_redemptions r JOIN orders ro ON ro.id=r.redeemed_order_id
      WHERE r.phone_digest=t.phone_digest AND ro.status<>'Cancelado') AS redeemed
  FROM reorder_story_rewards t JOIN orders o ON o.id=t.origin_order_id
  LEFT JOIN LATERAL (
    SELECT min(h.created_at) AS completed_at FROM order_status_history h
    WHERE h.order_id=o.id AND h.status IN ('Entregue','Concluído')
  ) delivery ON true`;

function storyState(row){
  if(!row||!row.customer_account_id||row.status==='Cancelado')return 'invalid';
  if(row.redeemed)return 'used';
  if(!statusComplete.includes(row.status)||!row.expires_at)return 'pending';
  if(!row.in_time)return 'expired';
  return row.approved_at?'ready':'story_required';
}

async function readStoryReward(db,token,{lock,accountId}){
  const result=await db.query(storySelect+` WHERE t.token=$1 ${lock?'FOR SHARE OF t,o':''}`,[token]);
  const row=result.rows[0];
  if(!row||!row.customer_account_id||row.status==='Cancelado')return {state:'invalid'};
  if(!accountId)return {state:'login_required',story:true};
  if(String(accountId)!==String(row.customer_account_id))return {state:'invalid'};
  const state=storyState(row);
  return {state,story:true,reference:row.reference,originOrderId:row.origin_order_id,phoneDigest:row.phone_digest,expiresAt:row.expires_at};
}

export async function reviewStoryReward(db,reference,{approve=false}={}){
  const r=await db.query(storySelect+` WHERE t.reference=$1 ${approve?'FOR UPDATE OF t,o':''}`,[reference]);
  const row=r.rows[0];
  let state=storyState(row);
  if(approve&&state==='story_required'){
    await db.query('UPDATE reorder_story_rewards SET approved_at=now() WHERE origin_order_id=$1',[row.origin_order_id]);
    state='ready';
  }
  return row?{state,reference:row.reference,orderNumber:row.order_number}:null;
}

// One use per customer even if multiple QR codes were printed. A fully
// cancelled redemption can be replaced, but only inside a new order transaction.
export async function redeemReorderReward(db,reward,orderId){
  const r=await db.query(`INSERT INTO reorder_reward_redemptions(phone_digest,origin_order_id,redeemed_order_id)
    VALUES($1,$2,$3) ON CONFLICT(phone_digest) DO UPDATE SET
      origin_order_id=EXCLUDED.origin_order_id, redeemed_order_id=EXCLUDED.redeemed_order_id, created_at=now()
    WHERE EXISTS(SELECT 1 FROM orders o WHERE o.id=reorder_reward_redemptions.redeemed_order_id AND o.status='Cancelado')
    RETURNING redeemed_order_id`,[reward.phoneDigest,reward.originOrderId,orderId]);
  return r.rowCount===1;
}
