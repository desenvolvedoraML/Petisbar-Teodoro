import {createHash,randomBytes} from 'node:crypto';

export const STAMPS_PER_GIFT=10;
export const STAMP_GIFT=Object.freeze({productId:'p-br004',quantity:1,options:{}});
export const stampHash=value=>createHash('sha256').update('petisbar-stamp-v1:'+value).digest('hex');
export function earnsStamp(items){
  return items.some(item=>String(item.category||'').trim().toLocaleLowerCase('pt-BR')==='batatas recheadas'&&Number(item.subtotal)>0);
}
export async function registerStampOrder(db,orderId,customerId){
  const token=customerId?null:randomBytes(32).toString('hex');
  await db.query(`INSERT INTO loyalty_stamp_orders(order_id,guest_claim_hash,guest_claim_expires_at)
    VALUES($1,$2,CASE WHEN $2::varchar IS NULL THEN NULL ELSE now()+interval '30 days' END)`,
  [orderId,token?stampHash(token):null]);
  return token;
}

export async function stampCard(db,customerId){
  const result=await db.query(`SELECT
    (SELECT count(*) FROM loyalty_stamp_orders s JOIN orders o ON o.id=s.order_id WHERE o.customer_account_id=$1 AND o.status IN ('Entregue','Concluído'))::int AS earned,
    (SELECT count(*) FROM loyalty_stamp_orders s JOIN orders o ON o.id=s.order_id WHERE o.customer_account_id=$1 AND o.status NOT IN ('Entregue','Concluído','Cancelado'))::int AS pending,
    (SELECT count(*) FROM loyalty_stamp_uses s JOIN orders o ON o.id=s.redeemed_order_id WHERE o.customer_account_id=$1 AND o.status <> 'Cancelado')::int AS resgates`,[customerId]);
  const {earned,pending,resgates}=result.rows[0];
  const balance=Math.max(0,earned-STAMPS_PER_GIFT*resgates);
  return {balance,pending,target:STAMPS_PER_GIFT,available:Math.floor(balance/STAMPS_PER_GIFT)};
}

export async function claimStamp(db,token,customerId){
  // A separate one-order secret, never the public tracking link or phone number.
  const result=await db.query(`UPDATE orders o SET customer_account_id=$2,updated_at=now()
    FROM loyalty_stamp_orders s WHERE s.order_id=o.id AND s.guest_claim_hash=$1
      AND s.guest_claim_expires_at>now() AND o.status<>'Cancelado'
      AND (o.customer_account_id IS NULL OR o.customer_account_id=$2)
    RETURNING o.status`,[stampHash(token),customerId]);
  return result.rows[0]?.status||null;
}
