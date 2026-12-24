import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID,createHash } from 'node:crypto';
import {readFile} from 'node:fs/promises';
import argon2 from 'argon2';

const enabled=process.env.ERP_REVIEW_DATABASE_URL;
test('homologação real de API e PostgreSQL isolado',{skip:!enabled},async t=>{
  assert.match(enabled,/petisbar_review_/,'A homologação exige banco isolado com nome petisbar_review_');
  process.env.DATABASE_URL=enabled;process.env.NODE_ENV='test';process.env.APP_ORIGIN='http://localhost';
  process.env.COOKIE_SECRET=randomUUID()+randomUUID();
  process.env.IFOOD_ENABLED='false';process.env.MERCADOPAGO_ENABLED='false';process.env.AI_ENABLED='false';
  const {buildApp}=await import('../src/app.js');
  const {db}=await import('../src/db.js');
  const {applyPaymentSnapshot}=await import('../src/services/payment-reconciliation.js');
  const app=await buildApp();await app.ready();
  const tag=`review-${randomUUID()}`;let cookie='',requests=0;
  const call=async(method,url,payload,auth=true,expected=200)=>{
    const r=await app.inject({method,url:`/api/v1${url}`,payload,remoteAddress:`127.1.${Math.floor(requests/200)}.${++requests%200+1}`,headers:auth?{cookie}: {}});
    assert.equal(r.statusCode,expected,`${method} ${url}: ${r.body}`);return r.statusCode===204?null:r.json();
  };
  const q=(sql,params)=>db.query(sql,params);
  const role=await q("SELECT id FROM roles WHERE name='admin'");
  const admin=await q('INSERT INTO users(role_id,name,email,password_hash) VALUES($1,$2,$3,$4) RETURNING id',[role.rows[0].id,tag,`${tag}@example.invalid`,await argon2.hash(tag)]);
  const login=await app.inject({method:'POST',url:'/api/v1/auth/login',payload:{email:`${tag}@example.invalid`,password:tag}});
  assert.equal(login.statusCode,200);cookie=login.headers['set-cookie'].split(';')[0];
  try{
    await t.test('autorização em todas as áreas e leituras administrativas',async()=>{
      for(const path of ['/products','/ingredients','/technical-sheets','/clients','/suppliers','/purchases','/stock/movements','/finance/entries','/reports/overview','/settings','/promotions','/coupons','/documents','/operations','/dashboard','/ai/snapshot','/accounting-fiscal/profile','/accounting-fiscal/documents','/accounting-fiscal/obligations','/accounting-fiscal/monthly-report?month=2026-10']){
        await call('GET',path,undefined,false,401);await call('GET',path);
      }
      await call('POST','/operations/tables',{number:''},true,400);
    });
    await t.test('migração de pesos padroniza a porção e as coberturas sem alterar preços', async () => {
      const connection = await db.connect();
      const options = JSON.stringify([{key:'size',options:[
        {value:'P',label:'P — 400g',priceMode:'base'},
        {value:'G',label:'G — 700g',priceMode:'replace',priceProductId:'p-pet007'},
      ]},{key:'drink',options:[{value:'none',label:'Sem bebida'}]}]);
      try {
        await connection.query('BEGIN');
        await connection.query(`
          CREATE TEMP TABLE products (id text, name text, description text, option_groups jsonb, weight_grams numeric,
            sale_price numeric, updated_at timestamptz);
          CREATE TEMP TABLE technical_sheets (id text, product_id text, yield numeric);
          CREATE TEMP TABLE technical_sheet_items (sheet_id text, ingredient_id text, quantity numeric, unit text);
          INSERT INTO technical_sheets VALUES ('small','p-pet002',1), ('large','p-pet007',2);
          INSERT INTO technical_sheet_items VALUES
            ('small','i-016',300,'g'),('small','i-017',60,'g'),('small','i-018',40,'g'),
            ('large','i-016',1,'kg'),('large','i-017',240,'g'),('large','i-018',160,'g'),
            ('small','i-022',50,'ml');
        `);
        await connection.query(`INSERT INTO products VALUES
          ('p-pet002','Batata com Cheddar e Bacon','Descrição antiga',$1,NULL,27.9,NOW()),
          ('p-pet007','Batata com Cheddar e Bacon G — 700g','Variante','[]',700,39.9,NOW())`, [options]);
        const migration=await readFile(new URL('../../database/migrations/039_standard_fries_portion_sizes.sql',import.meta.url),'utf8');
        await connection.query(migration);
        const {rows:[small,large]}=await connection.query('SELECT * FROM products ORDER BY id');
        assert.equal(Number(small.sale_price),27.9);
        assert.equal(Number(large.sale_price),39.9);
        assert.equal(Number(small.weight_grams),300);
        assert.equal(Number(large.weight_grams),500);
        assert.deepEqual(small.option_groups[0].options.map(option=>option.label),['P — 300 g','G — 500 g']);
        assert.equal(small.option_groups[0].options[1].priceProductId,'p-pet007');
        assert.equal(small.option_groups[1].key,'drink');
        const components=await connection.query(`
          SELECT sheet.product_id, SUM(CASE item.unit WHEN 'kg' THEN item.quantity*1000 ELSE item.quantity END)/sheet.yield AS grams
          FROM technical_sheet_items item JOIN technical_sheets sheet ON sheet.id=item.sheet_id
          WHERE item.ingredient_id IN ('i-016','i-017','i-018') GROUP BY sheet.product_id,sheet.yield ORDER BY sheet.product_id
        `);
        assert.deepEqual(components.rows.map(row=>Number(row.grams)),[300,500]);
        const oil=await connection.query("SELECT quantity FROM technical_sheet_items WHERE ingredient_id='i-022'");
        assert.equal(Number(oil.rows[0].quantity),50);
      } finally {
        await connection.query('ROLLBACK');
        connection.release();
      }
    });
    await t.test('lançamentos e arquivo fiscal são internos, persistentes e coerentes no resumo',async()=>{
      await call('POST','/finance/entries',{date:'2026-02-30',description:tag,category:'Outros',type:'Entrada',value:1},true,400);
      const expense=(await call('POST','/finance/entries',{date:'2099-01-10',description:tag,category:'Outros',type:'Saída',value:7},true,201)).data;
      assert.equal(expense.value,-7);
      const report=(await call('GET','/accounting-fiscal/monthly-report?month=2099-01')).data;
      assert.ok(report.entries.some(row=>row.description===tag&&row.value===-7));
      await call('DELETE',`/finance/entries/${expense.id}`,undefined,true,204);
      await call('PUT','/accounting-fiscal/profile',{razao:tag,fantasia:'Homologação isolada'});
      assert.equal((await call('GET','/accounting-fiscal/profile')).data.razao,tag);
      const document=(await call('POST','/accounting-fiscal/documents',{documentType:'entrada',issueDate:'2099-01-10',counterparty:tag,amount:7},true,201)).data;
      assert.ok((await call('GET','/accounting-fiscal/documents')).data.some(row=>row.id===document.id));
      await call('DELETE',`/accounting-fiscal/documents/${document.id}`,undefined,true,204);
      const obligation={competence:'2099-01-01',type:'das_mei',dueDate:'2099-02-20',amount:0,status:'aberta'};
      const saved=(await call('POST','/accounting-fiscal/obligations',obligation,true,201)).data;
      await call('POST','/accounting-fiscal/obligations',obligation,true,409);
      assert.equal((await call('PATCH',`/accounting-fiscal/obligations/${saved.id}`,{...obligation,status:'cancelada'})).data.status,'cancelada');
    });
    const ingredient=`i-${tag}`,product=`p-${tag}`;
    await t.test('cadastros, ficha e movimento de estoque com conversão e bloqueio de saldo',async()=>{
      await call('POST','/ingredients',{id:ingredient,nome:tag,categoria:'Teste',unidade:'kg',estoqueAtual:1,estoqueMinimo:0,custoUnitario:10},true,201);
      await call('POST','/products',{id:product,nome:tag,categoria:'Teste',precoVenda:25,estoqueAtual:null},true,201);
      await call('PUT',`/technical-sheets/${product}`,{rendimento:1,itens:[{ingredienteId:ingredient,quantidade:100,unidade:'g'}]});
      await call('POST','/stock/movements',{tipo:'entrada',ingredienteId:ingredient,quantidade:500,unidade:'g',data:'2026-10-22'},true,201);
      assert.equal(Number((await q('SELECT current_stock FROM ingredients WHERE id=$1',[ingredient])).rows[0].current_stock),1.5);
      await call('POST','/stock/movements',{tipo:'saida',ingredienteId:ingredient,quantidade:2,unidade:'kg',data:'2026-10-22'},true,409);
    });
    await t.test('nutrição autenticada preserva custo, saldo e perfis em atualizações legadas',async()=>{
      const profile={base:'g',status:'complete',kcal:120,protein:10,carbs:20,fat:0,source:'TACO',reference:'teste',state:'cru',date:'2026-01-02'};
      const input={id:ingredient,nome:tag,categoria:'Teste',unidade:'kg',estoqueAtual:1.5,estoqueMinimo:0,custoUnitario:10};
      const lines=[{productId:product,quantity:2}];
      await call('POST','/nutrition/preview',{lines},false,401);
      assert.equal((await call('POST','/nutrition/preview',{lines})).data.total,null);
      await call('POST','/ingredients',{...input,nutrition:{...profile,kcal:-1}},true,400);
      await call('POST','/ingredients',{...input,nutrition:profile},true,201);
      await call('POST','/ingredients',input,true,201);
      const sheet={rendimento:1,itens:[{ingredienteId:ingredient,quantidade:100,unidade:'g'}]};
      const nutrition={unit:'g',output:90,portions:2};
      await call('PUT',`/technical-sheets/${product}`,{...sheet,nutrition});
      assert.deepEqual((await call('PUT',`/technical-sheets/${product}`,sheet)).data.nutrition,nutrition);
      assert.deepEqual((await call('POST','/nutrition/preview',{lines})).data.total,{kcal:120,protein:10,carbs:20,fat:0});
      const row=(await q('SELECT current_stock,unit_cost FROM ingredients WHERE id=$1',[ingredient])).rows[0];
      assert.equal(Number(row.current_stock),1.5);
      assert.equal(Number(row.unit_cost),10);
    });
    await t.test('movimentação repetida após perda de resposta altera o saldo uma única vez',async()=>{
      const item=ingredient+'-retry';
      await call('POST','/ingredients',{id:item,nome:tag+' retry',categoria:'Teste',unidade:'kg',estoqueAtual:3,estoqueMinimo:0,custoUnitario:10},true,201);
      const movement={requestKey:randomUUID(),tipo:'saida',ingredienteId:item,quantidade:1,unidade:'kg',data:'2026-10-22'};
      const path='/api/v1/stock/movements';
      const results=await Promise.all([movement,movement].map(payload=>app.inject({method:'POST',url:path,headers:{cookie},payload})));
      assert.deepEqual(results.map(r=>r.statusCode).sort(),[200,201]);
      assert.equal(results[0].json().data.id,results[1].json().data.id);
      const same=await call('POST','/stock/movements',{...movement,tipo:'saída'},true,200);
      assert.equal(same.data.id,results[0].json().data.id);
      await call('POST','/stock/movements',{...movement,quantidade:2},true,409);
      await call('POST','/stock/movements',movement,false,401);
      assert.equal(Number((await q('SELECT current_stock FROM ingredients WHERE id=$1',[item])).rows[0].current_stock),2);
      assert.equal((await q('SELECT 1 FROM stock_movements WHERE ingredient_id=$1',[item])).rowCount,1);
      const newAttempt={...movement,requestKey:randomUUID(),quantidade:3};
      await call('POST','/stock/movements',newAttempt,true,409);
      await call('POST','/stock/movements',{...newAttempt,quantidade:1},true,201);
      assert.equal(Number((await q('SELECT current_stock FROM ingredients WHERE id=$1',[item])).rows[0].current_stock),1);
    });
    await t.test('foto e opções são gravadas atomicamente, recuperadas e protegidas por vínculo',async()=>{
      const variant=`v-${tag}`,owner=`o-${tag}`;
      await call('POST','/products',{id:variant,nome:tag+' variante',categoria:'Teste',precoVenda:15,estoqueAtual:10},true,201);
      const groups=[{key:'sabor',label:'Sabor',type:'radio',required:true,options:[{value:'tradicional',label:'Tradicional',priceMode:'replace',stockMode:'replace',priceProductId:variant}]}];
      const bytes=await readFile(new URL('../../assets/products/soda.jpg',import.meta.url));
      const payload={id:owner,sku:tag,nome:tag+' com foto',categoria:'Teste',precoVenda:10,peso:400,optionGroups:groups,foto:'data:image/jpeg;base64,'+bytes.toString('base64')};
      const saved=(await call('POST','/products',payload,true,201)).data;
      assert.deepEqual(saved.option_groups,groups);assert.match(saved.photo_url,/^\/api\/v1\/public\/products\//);
      assert.equal(Number(saved.weight_grams),400);assert.equal(saved.sku,tag);
      const usage=(await call('GET',`/products/${variant}/usage`)).data;
      assert.equal(usage.products[0].id,owner);assert.equal(usage.products[0].groupLabel,'Sabor');assert.equal(usage.products[0].optionLabel,'Tradicional');
      const photo=await app.inject({method:'GET',url:saved.photo_url});assert.equal(photo.statusCode,200);assert.deepEqual(photo.rawPayload,bytes);
      const cached=await app.inject({method:'GET',url:saved.photo_url,headers:{'if-none-match':photo.headers.etag}});assert.equal(cached.statusCode,304);
      await call('POST','/products',{id:variant,nome:tag,categoria:'Teste',precoVenda:15,ativo:false},true,409);
      await call('DELETE',`/products/${variant}`,undefined,true,409);
      await call('POST','/products',{...payload,foto:'data:image/jpeg;base64,YmFk'},true,400);
      assert.equal(Number((await q('SELECT octet_length(image_bytes) n FROM product_photo_assets WHERE product_id=$1',[owner])).rows[0].n),bytes.length);
      await call('POST','/products',{...payload,foto:null},true,201);
      assert.equal((await q('SELECT 1 FROM product_photo_assets WHERE product_id=$1',[owner])).rowCount,0);
    });
    await t.test('clientes e fornecedores preservam campos e vínculos',async()=>{
      const client=(await call('POST','/clients',{nome:tag,telefone:'21999999999',email:'',cpf:'',observacoes:'Teste',enderecos:[{rua:'Rua de teste',numero:'1',cidade:'Teste',estado:'RJ'}]},true,201)).data;
      assert.equal(client.enderecos.length,1);
      const supplier=(await call('POST','/suppliers',{nome:tag,categoria:'Outros'},true,201)).data;assert.ok(supplier.id);
    });
    await t.test('recebimento concorrente ocorre uma vez e converte custo e quantidade',async()=>{
      const p=(await call('POST','/purchases',{fornecedorNome:tag,status:'Pedido',itens:[{ingredienteId:ingredient,quantidade:500,unidade:'g',custoUnitario:.02}]},true,201)).data;
      await Promise.all([call('PATCH',`/purchases/${p.id}/status`,{status:'Recebido'}),call('PATCH',`/purchases/${p.id}/status`,{status:'Recebido'})]);
      const i=(await q('SELECT current_stock,unit_cost FROM ingredients WHERE id=$1',[ingredient])).rows[0];assert.equal(Number(i.current_stock),2);assert.equal(Number(i.unit_cost),20);
      assert.equal(Number((await q("SELECT count(*) FROM stock_movements WHERE reference=$1",[p.id])).rows[0].count),1);
      const draft=await call('POST','/purchases',{fornecedorNome:tag,status:'Rascunho',itens:[{nome:'Item sem vínculo 1',quantidade:1,unidade:'un',custoUnitario:2},{nome:'Item sem vínculo 2',quantidade:1,unidade:'un',custoUnitario:3}]},true,201);
      const approved=(await call('POST','/purchases',{fornecedorNome:tag,status:'Aprovado',itens:[{ingredienteId:ingredient,quantidade:1,unidade:'L',custoUnitario:14.5}]},true,201)).data;
      const corrected=(await call('PATCH',`/purchases/${approved.id}`,{fornecedorNome:tag,observacoes:'Corrigida para duas caixas de 10 L',itens:[{ingredienteId:ingredient,quantidade:20,unidade:'L',custoUnitario:14.5}]})).data;
      assert.equal(corrected.status,'Aprovado');assert.equal(Number(corrected.total),290);assert.equal(Number(corrected.itens[0].quantidade),20);
      await call('PATCH',`/purchases/${approved.id}/status`,{status:'Pedido'});
      const orderedEdit=(await call('PATCH',`/purchases/${approved.id}`,{fornecedorNome:tag,observacoes:'Corrigido antes de receber',itens:[{ingredienteId:ingredient,quantidade:10,unidade:'L',custoUnitario:14.5}]})).data;
      assert.equal(orderedEdit.status,'Pedido');assert.equal(Number(orderedEdit.total),145);
      await call('PATCH',`/purchases/${approved.id}/status`,{status:'Recebido'});
      await call('PATCH',`/purchases/${approved.id}`,{fornecedorNome:tag,observacoes:'Bloqueado após recebimento',itens:[{ingredienteId:ingredient,quantidade:1,unidade:'L',custoUnitario:14.5}]},true,409);
      await call('PATCH',`/purchases/${draft.data.id}/status`,{status:'Cancelado'});
      await call('PATCH',`/purchases/${draft.data.id}/status`,{status:'Recebido'},true,409);
    });
    const publicOrder=(paymentMethod='Cartão na entrega')=>({idempotencyKey:randomUUID(),customer:{name:tag,phone:'21999999999'},fulfillmentType:'retirada',paymentMethod,items:[{productId:product,quantity:1,expectedUnitPrice:25,options:{}}]});
    await t.test('prévia privada usa preços reais e simula com a loja fechada sem registrar nada',async()=>{
      const id='p-preview-'+tag;
      const item={id,nome:tag+' prévia',categoria:'Teste',precoVenda:26,estoqueAtual:0};
      await call('POST','/products',item,true,201);
      await call('PUT','/settings',{'storefront.isOpen':false,'storefront.minimumOrder':1,'storefront.allowOrdersWithoutStockForTesting':false});
      await call('GET','/storefront-preview/storefront',undefined,false,401);
      await call('GET','/storefront-preview/cardapio',undefined,false,401);
      const page=await app.inject({method:'GET',url:'/api/v1/storefront-preview/cardapio',headers:{cookie}});
      assert.equal(page.statusCode,200);
      assert.match(page.headers['content-type'],/text\/html/);
      assert.equal(page.headers['cache-control'],'no-store');
      assert.match(page.body,/<base href="\/">/);
      assert.match(page.body,/Cardápio privado de teste/);
      assert.equal((await call('GET','/storefront-preview/storefront')).data.allowOrdersWithoutStockForTesting,true);
      const original=(await call('GET','/public/storefront',undefined,false)).data;
      assert.equal(original.isOpen,false);
      assert.equal(original.allowOrdersWithoutStockForTesting,false);
      const payload={...publicOrder('Pix'),items:[{productId:id,quantity:1,expectedUnitPrice:26}]};
      await call('POST','/storefront-preview/orders',payload,false,401);
      await call('POST','/public/orders',payload,false,409);
      const tables=['orders','order_payments','stock_movements','order_stock_reservations','order_tracking_tokens','public_order_idempotency','coupon_redemptions'];
      const counts=async()=>Promise.all(tables.map(async name=>(await q('SELECT count(*) FROM '+name)).rows[0].count));
      const before=await counts();
      const seq=(await q('SELECT last_value,is_called FROM order_number_seq')).rows[0];
      const preview=await call('POST','/storefront-preview/orders',payload);
      assert.equal(preview.data.simulated,true);
      assert.equal(preview.data.total,26);
      assert.equal(preview.data.trackingToken,undefined);
      await call('POST','/products',{...item,precoVenda:33},true,201);
      await call('POST','/storefront-preview/orders',payload,true,409);
      const current=(await call('GET','/public/catalog',undefined,false)).data.find(p=>p.id===id);
      assert.equal(Number(current.sale_price),33);
      const updated=await call('POST','/storefront-preview/orders',{...payload,items:[{...payload.items[0],expectedUnitPrice:33}]});
      assert.equal(updated.data.total,33);
      assert.deepEqual(await counts(),before);
      assert.deepEqual((await q('SELECT last_value,is_called FROM order_number_seq')).rows[0],seq);
      assert.equal((await call('GET','/public/storefront',undefined,false)).data.isOpen,false);
    });
    // Keep the acceptance fixture open across midnight and late-night test runs.
    // Production still validates its actual configured schedule.
    const clockParts=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date());
    const minuteOfDay=Number(clockParts.find(p=>p.type==='hour').value)*60+Number(clockParts.find(p=>p.type==='minute').value);
    const clockAt=offset=>{const minute=(minuteOfDay+offset+1440)%1440;return `${String(Math.floor(minute/60)).padStart(2,'0')}:${String(minute%60).padStart(2,'0')}`;};
    await call('PUT','/settings',{'storefront.isOpen':true,'storefront.hours':`Segunda à Domingo - ${clockAt(-60)} até ${clockAt(60)}`,'storefront.minimumOrder':1,'storefront.allowOrdersWithoutStockForTesting':false});
    let order;
    await t.test('pedido público, repetição concorrente, produção, retirada e estorno',async()=>{
      const payload={...publicOrder(),notes:'[TESTE SEM ESTOQUE] texto do cliente',acquisitionChannel:'Instagram'};
      const orders=await Promise.all([call('POST','/public/orders',payload,false,201),call('POST','/public/orders',payload,false,201)]);
      assert.equal(orders[0].data.id,orders[1].data.id);
      order=orders[0].data;
      const retried=await call('POST','/public/orders',{...payload,acquisitionChannel:'Google'},false,201);
      assert.equal(retried.data.id,order.id);
      const tracked=await q('SELECT source,acquisition_channel FROM orders WHERE id=$1',[order.id]);
      assert.deepEqual(tracked.rows[0],{source:'Cardápio Digital',acquisition_channel:'Instagram'});
      const beforeReports=(await call('GET','/reports/overview')).data.acquisition;
      assert.ok(beforeReports.some(row=>row.channel==='Instagram' && row.orders===1 && row.revenue===0));
       assert.equal(order.status,'Novo');
       const accepted=await call('PATCH',`/orders/${order.id}/status`,{status:'Em Produção'});
       assert.equal(accepted.data.status,'Em Produção');
       assert.equal(Number((await q("SELECT count(*) FROM order_print_jobs WHERE order_id=$1",[order.id])).rows[0].count),1);
      await call('PATCH',`/orders/${order.id}/status`,{status:'Pronto'});
      // Altering a recipe after acceptance must not change the reservation snapshot.
      await call('PUT',`/technical-sheets/${product}`,{rendimento:1,itens:[{ingredienteId:ingredient,quantidade:300,unidade:'g'}]});
      await Promise.all([call('PATCH',`/orders/${order.id}/status`,{status:'Entregue'}),call('PATCH',`/orders/${order.id}/status`,{status:'Entregue'})]);
      assert.equal(Number((await q('SELECT current_stock FROM ingredients WHERE id=$1',[ingredient])).rows[0].current_stock),1.9);
      assert.equal(Number((await q("SELECT count(*) FROM financial_entries WHERE reference_id=$1 AND category='Vendas'",[order.id])).rows[0].count),1);
      const afterReports=(await call('GET','/reports/overview')).data.acquisition;
      assert.ok(afterReports.some(row=>row.channel==='Instagram' && row.orders===1 && row.revenue===Number(order.total)));
      await call('PATCH',`/orders/${order.id}/status`,{status:'Cancelado'});assert.equal(Number((await q('SELECT current_stock FROM ingredients WHERE id=$1',[ingredient])).rows[0].current_stock),2);
    });
    await t.test('Pix pendente só libera após recurso confirmado e taxa não duplica',async()=>{
      const o=(await call('POST','/public/orders',publicOrder('Pix'),false,201)).data;assert.equal(o.status,'Aguardando Pagamento');
      const track=`/public/orders/track/${o.trackingToken}`,pix=`/public/orders/${o.id}/pix`;
      const request={trackingToken:o.trackingToken};
      const tracked=await app.inject({method:'GET',url:'/api/v1'+track});
      assert.equal(tracked.headers['cache-control'],'no-store');
      assert.equal(tracked.json().data.pixState,'action');
      assert.equal((await call('GET',`/public/orders/track/${order.trackingToken}`,undefined,false)).data.pixState,null);
      await call('POST',pix,{trackingToken:order.trackingToken},false,404);
      const id=`pay-${tag}`;await q("INSERT INTO order_payments(id,order_id,provider,method,status,gross_amount,qr_code) VALUES($1,$2,'mercadopago','Pix','action_required',25,'QR-SINTETICO')",[id,o.id]);
      assert.deepEqual((await call('POST',pix,request,false)).data,(await call('POST',pix,request,false)).data);
      assert.equal((await call('POST',pix,request,false)).data.qrCode,'QR-SINTETICO');
      assert.equal((await call('GET',track,undefined,false)).data.qrCode,undefined);
      await q("UPDATE order_payments SET status='expired' WHERE id=$1",[id]);
      assert.equal((await call('GET',track,undefined,false)).data.pixState,'unavailable');
      assert.deepEqual((await call('POST',pix,request,false)).data,{state:'unavailable'});
      await q("UPDATE order_payments SET status='approved' WHERE id=$1",[id]);
      assert.deepEqual((await call('POST',pix,request,false)).data,{state:'confirming'});
      const snapshot={status:'processed',statusDetail:'accredited',feeAmount:.25,payload:{external_reference:o.id,total_amount:'25.00',total_paid_amount:'25.00',live_mode:true}};
      const c=await db.connect();try{await c.query('BEGIN');await applyPaymentSnapshot(c,id,snapshot);await c.query('COMMIT');await c.query('BEGIN');await applyPaymentSnapshot(c,id,snapshot);await c.query('COMMIT');}finally{c.release();}
      assert.equal((await q('SELECT status FROM orders WHERE id=$1',[o.id])).rows[0].status,'Pago');
      assert.equal((await call('GET',track,undefined,false)).data.pixState,'paid');
      assert.deepEqual((await call('POST',pix,request,false)).data,{state:'paid'});
      assert.equal(Number((await q("SELECT count(*) FROM financial_entries WHERE effect_key=$1",[`payment-fee:${id}`])).rows[0].count),1);
    });
    await t.test('caixa concorrente, movimento repetido e fechamento auditável',async()=>{
      await q("UPDATE cash_sessions SET closed_at=now() WHERE closed_at IS NULL");
      const id=randomUUID();await Promise.all([call('POST','/operations/cash/open',{id,amount:100}),call('POST','/operations/cash/open',{id,amount:100})]);
      const move={id:randomUUID(),type:'saida',amount:10,reason:'Teste'};
      await Promise.all([call('POST',`/operations/cash/${id}/movements`,move),call('POST',`/operations/cash/${id}/movements`,move)]);
      const closed=(await call('POST',`/operations/cash/${id}/close`,{amount:90})).data;assert.equal(Number(closed.expected_amount),90);
      await call('POST',`/operations/cash/${id}/movements`,{...move,id:randomUUID()},true,409);
    });
    await t.test('mesas, entregadores, documentos e cupons persistem e validam dados',async()=>{
      const table=(await call('POST','/operations/tables',{number:tag.slice(0,20)})).data;
      await call('PATCH',`/operations/tables/${table.id}`,{status:'ocupada'});
      const driver=(await call('POST','/operations/drivers',{name:tag})).data;await call('PATCH',`/operations/drivers/${driver.id}`,{available:false});
      const document=(await call('POST','/documents',{titulo:tag,categoria:'Manual',link:'https://example.invalid/manual',data:'2027-01-01'})).data;
      await call('PUT',`/documents/${document.id}`,{titulo:tag+' editado',categoria:'Manual',data:'2027-02-01'});
      await call('POST','/documents',{titulo:tag,categoria:'Manual',link:'javascript:alert(1)'},true,400);
      await call('DELETE',`/documents/${document.id}`);
      const coupon=(await call('POST','/coupons',{codigo:'R'+randomUUID().replaceAll('-','').toUpperCase(),tipo:'fixo',valor:3,limite:2,validade:'2027-01-01'})).data;
      assert.equal(coupon.validade,'2027-01-01');
      const validation=await call('POST','/public/coupons/validate',{code:coupon.codigo,phone:'21977777777',items:[{productId:product,quantity:1,expectedUnitPrice:25}]},false);
      assert.equal(validation.data.discount,3);await call('PATCH',`/coupons/${coupon.id}`,{active:false});
    });
    await t.test('combo com substituição de refrigerante, orçamento e pedido usam o mesmo preço',async()=>{
      await call('PUT','/settings',{'storefront.allowOrdersWithoutStockForTesting':true});
      // Fixture owns its products and rule. Migrations intentionally do not
      // activate commercial presets, and a clean DB has no store catalog.
      const secondPotato=`p2-${tag}`,soda=`soda-${tag}`,sodaPlus=`soda-plus-${tag}`;
      await call('POST','/products',{id:secondPotato,nome:'Batata alternativa',categoria:'Teste',precoVenda:30,estoqueAtual:10},true,201);
      await call('POST','/products',{id:sodaPlus,nome:'Refrigerante variante',categoria:'Teste',precoVenda:10,estoqueAtual:10},true,201);
      const sodaFlavors=['coca-cola','guarana','sprite'];
      await call('POST','/products',{id:soda,nome:'Refrigerante',categoria:'Teste',precoVenda:8,estoqueAtual:10,optionGroups:[
        {key:'sodaFlavor',label:'Sabor',type:'radio',required:true,options:sodaFlavors.map((value,i)=>({
          value,label:value,...(i===1?{priceMode:'replace',priceProductId:sodaPlus}:{})
        }))}
      ]},true,201);
      const code='FIXTURE-'+randomUUID().slice(0,8).toUpperCase();
      const created=(await call('POST','/promotions',{code,name:'Duas batatas e refrigerante de teste',ruleType:'combo',
        discountPercent:5,cmvEstimatePercent:30,groups:[
          {code:'batata',name:'Batatas',requiredQuantity:2,maxQuantity:2,products:[{productId:product},{productId:secondPotato}]},
          {code:'refrigerante',name:'Refrigerante',requiredQuantity:1,maxQuantity:1,products:[{productId:soda}]},
        ]},true,201)).data;
      assert.equal((await call('PATCH',`/promotions/${created.id}/status`,{active:true})).data.active,true);
      const promotions=(await call('GET','/public/promotions',undefined,false)).data;
      const promo=promotions.find(p=>p.code===code);assert.ok(promo);
      assert.equal(promo.combo_price,null);assert.equal(Number(promo.discount_percent),5);
      const sodaGroup=promo.groups.find(g=>g.code==='refrigerante');
      const potatoGroup=promo.groups.find(g=>g.code==='batata');
      const choose=(potato,sodaFlavor)=>[
        {groupId:potatoGroup.id,items:[{productId:potato,quantity:2,options:{}}]},
        {groupId:sodaGroup.id,items:[{productId:soda,quantity:1,options:{sodaFlavor}}]},
      ];
      const cart={items:[],combos:[{promotionId:promo.id,selections:choose(product,'coca-cola')}]};
      const quote=(await call('POST','/public/pricing/quote',cart,false)).data;
      assert.equal(quote.subtotalNormal,58);
      assert.equal(quote.totalAfterPromotions,55.1);
      for(const potato of [{id:product,price:25},{id:secondPotato,price:30}])for(const sodaFlavor of sodaFlavors){
        const priced=(await call('POST','/public/pricing/quote',{items:[],combos:[{promotionId:promo.id,selections:choose(potato.id,sodaFlavor)}]},false)).data;
        assert.equal(priced.subtotalNormal,2*potato.price+(sodaFlavor==='guarana'?10:8));
        assert.equal(priced.totalPromotionDiscount,Math.round((priced.subtotalNormal*.05+Number.EPSILON)*100)/100);
        assert.ok(priced.totalAfterPromotions<priced.subtotalNormal);
      }
      await call('PUT','/settings',{'storefront.isOpen':false});
      const payload={...publicOrder('Dinheiro'),...cart,expectedTestMode:true};
      const trackedTables=['orders','order_items','order_status_history','promotion_applications','public_order_idempotency','order_idempotency_keys','stock_movements','financial_entries'];
      const before=Object.fromEntries(await Promise.all(trackedTables.map(async table=>[table,(await q(`SELECT count(*) FROM ${table}`)).rows[0].count])));
      const simulated=(await call('POST','/public/orders',payload,false,200)).data;
      const repeated=(await call('POST','/public/orders',payload,false,200)).data;
      assert.equal(simulated.simulated,true);assert.equal(simulated.testMode,true);assert.equal(simulated.status,'Simulação concluída');
      assert.equal(Number(simulated.total),Number(quote.totalAfterPromotions));assert.deepEqual(repeated,simulated);
      assert.equal('id' in simulated,false);assert.equal('orderNumber' in simulated,false);assert.equal('trackingToken' in simulated,false);
      const after=Object.fromEntries(await Promise.all(trackedTables.map(async table=>[table,(await q(`SELECT count(*) FROM ${table}`)).rows[0].count])));
      assert.deepEqual(after,before,'simulação não grava pedidos, idempotência ou efeitos operacionais');
      await call('PUT','/settings',{'storefront.allowOrdersWithoutStockForTesting':false});
      const staleMode=await call('POST','/public/orders',payload,false,409);assert.equal(staleMode.error,'test_mode_changed');
      await call('PUT','/settings',{'storefront.isOpen':true});
    });
    await t.test('QR da recompra: pedido concluído, mesmo telefone, mínimo, estoque, concorrência e simulação sem gravação',async()=>{
      const basket='reward-basket-'+tag;
      await call('POST','/products',{id:basket,nome:'Prato de teste',categoria:'Teste',precoVenda:30,estoqueAtual:30},true,201);
      await call('POST','/products',{id:'p-aca001',nome:'Batidinha de Açaí 300ml',categoria:'Açaí',precoVenda:15,estoqueAtual:4},true,201);
      const payload=(quantity=2,extra={})=>({...publicOrder('Dinheiro'),customer:{name:tag,phone:'21999887654'},items:[{productId:basket,quantity,expectedUnitPrice:30}],...extra});
      const order=(await call('POST','/public/orders',payload(1),false,201)).data;
      const accepted=await call('PATCH',`/orders/${order.id}/status`,{status:'Em Produção'});
      const token=accepted.printTicket.rewardToken;
      assert.match(token,/^[0-9a-f]{32}$/);
      assert.equal((await call('POST',`/orders/${order.id}/print-ticket`,{},true)).data.rewardToken,token);
      const reveal=()=>call('POST','/public/reorder-reward/validate',{token},false);
      assert.equal((await reveal()).data.state,'pending');
      await call('PATCH',`/orders/${order.id}/status`,{status:'Pronto'});
      await call('PATCH',`/orders/${order.id}/status`,{status:'Entregue'});
      const open=await reveal();assert.equal(open.data.state,'ready');assert.ok(open.data.expiresAt);
      assert.deepEqual(Object.keys(open.data).sort(),['expiresAt','state']);
      const one=await call('POST','/public/orders',payload(1,{reorderRewardToken:token}),false,422);
      assert.equal(one.error,'reorder_reward_minimum');
      const wrong=await call('POST','/public/orders',payload(2,{customer:{name:tag,phone:'21999887655'},reorderRewardToken:token}),false,409);
      assert.equal(wrong.error,'reorder_reward_phone');
      const stack=await call('POST','/public/orders',payload(2,{couponCode:'OTHER',reorderRewardToken:token}),false,409);
      assert.equal(stack.error,'reorder_reward_not_combinable');
      const before=await q('SELECT count(*) FROM reorder_reward_redemptions');
      const demo=(await call('POST','/storefront-preview/orders',payload(2,{reorderRewardToken:'demo'}),true,200)).data;
      assert.equal(demo.giftApplied,true);assert.equal(demo.total,60);assert.equal(demo.id,undefined);
      assert.deepEqual((await q('SELECT count(*) FROM reorder_reward_redemptions')).rows,before.rows);
      const submit=x=>app.inject({method:'POST',url:'/api/v1/public/orders',payload:x,remoteAddress:`127.5.0.${++requests%200+1}`});
      const winnerPayload=payload(2,{reorderRewardToken:token}),other=payload(2,{reorderRewardToken:token});
      const racing=await Promise.all([submit(winnerPayload),submit(other)]);
      assert.deepEqual(racing.map(r=>r.statusCode).sort(),[201,409]);
      const won=racing.findIndex(r=>r.statusCode===201);
      const giftOrder=racing[won].json().data;
      assert.equal(giftOrder.total,60);assert.equal(giftOrder.giftApplied,true);
      assert.deepEqual((await submit(won===0?winnerPayload:other)).json().data,giftOrder);
      const gifts=await q("SELECT quantity,subtotal,unit_price FROM order_items WHERE order_id=$1 AND product_id='p-aca001'",[giftOrder.id]);
      assert.deepEqual(gifts.rows,[{quantity:'1.000',subtotal:'0.00',unit_price:'0.00'}]);
      assert.equal((await q("SELECT quantity FROM order_stock_reservations WHERE order_id=$1 AND product_id='p-aca001' AND status='reserved'",[giftOrder.id])).rowCount,1);
      assert.equal((await reveal()).data.state,'used');
      await call('PATCH',`/orders/${giftOrder.id}/status`,{status:'Cancelado'});
      assert.equal((await reveal()).data.state,'ready');
      await q("UPDATE order_status_history SET created_at=now()-interval '15 days' WHERE order_id=$1 AND status='Entregue'",[order.id]);
      assert.equal((await reveal()).data.state,'expired');
    });
    await t.test('Story: QR novo só para conta original e conferência antes do resgate',async()=>{
      const basket='story-basket-'+tag;
      await call('POST','/products',{id:basket,nome:'Prato do piloto',categoria:'Teste',precoVenda:30,estoqueAtual:30},true,201);
      const customer=async suffix=>{
        const email=`${tag}-${suffix}@example.invalid`,code='482619';
        const a=(await q('INSERT INTO customer_accounts(email,email_normalized,display_name) VALUES($1,$1,$2) RETURNING id',[email,suffix])).rows[0];
        await q("INSERT INTO customer_login_challenges(customer_account_id,code_hash,expires_at) VALUES($1,$2,now()+interval '10 minutes')",[a.id,createHash('sha256').update(code).digest('hex')]);
        const session=await app.inject({method:'POST',url:'/api/v1/customer/auth/verify',payload:{email,code}});
        assert.equal(session.statusCode,200);
        return session.headers['set-cookie'].split(';')[0];
      };
      const a=await customer('story-a'),b=await customer('story-b');
      const by=async(url,payload,identity,status)=>{
        const res=await app.inject({method:'POST',url:'/api/v1'+url,payload,headers:identity?{cookie:identity}:{},remoteAddress:`127.7.1.${++requests%200+1}`});
        assert.equal(res.statusCode,status,res.body);return res.json();
      };
      const payload=(extra={})=>({...publicOrder('Dinheiro'),customer:{name:tag,phone:'21999887344'},items:[{productId:basket,quantity:2,expectedUnitPrice:30}],...extra});
      const orig=(await by('/public/orders',payload(),a,201)).data;
      const oldPrint=(await call('PATCH',`/orders/${orig.id}/status`,{status:'Em Produção'})).printTicket.rewardToken;
      const path='/orders/story-rewards';
      await by(path+'/enable',{confirm:true},a,401);
      await call('POST',path+'/enable',{},true,400);
      assert.ok((await call('POST',path+'/enable',{confirm:true})).data.startsAt);
      const guest=(await by('/public/orders',payload(),null,201)).data;
      const guestPrint=(await call('PATCH',`/orders/${guest.id}/status`,{status:'Em Produção'})).printTicket.rewardToken;
      assert.equal((await by('/public/reorder-reward/validate',{token:guestPrint},null,200)).data.story,undefined);
      assert.equal((await call('POST',`/orders/${orig.id}/print-ticket`,{})).data.rewardToken,oldPrint);
      const order=(await by('/public/orders',payload(),a,201)).data;
      const token=(await call('PATCH',`/orders/${order.id}/status`,{status:'Em Produção'})).printTicket.rewardToken;
      assert.match(token,/^[a-f0-9]{32}$/);
      const view=identity=>by('/public/reorder-reward/validate',{token},identity,200);
      assert.deepEqual((await view(null)).data,{state:'login_required',expiresAt:null,story:true});
      assert.deepEqual((await view(b)).data,{state:'invalid',expiresAt:null});
      assert.equal((await view(a)).data.state,'pending');
      for(const status of ['Pronto','Entregue'])await call('PATCH',`/orders/${order.id}/status`,{status});
      const owner=(await view(a)).data;
      assert.equal(owner.state,'story_required');assert.match(owner.reference,/^PB-[A-F0-9]{12}$/);
      await by(path+'/review',{reference:owner.reference,approve:true},a,401);
      assert.equal((await by('/public/orders',payload({reorderRewardToken:owner.reference}),a,400)).error,'validation_error');
      assert.equal((await by('/public/orders',payload({reorderRewardToken:token}),a,409)).error,'reorder_reward_story_required');
      const review=await call('POST',path+'/review',{reference:owner.reference,approve:true});
      assert.equal(review.data.state,'ready');assert.equal(review.data.token,undefined);
      const attempt=payload({reorderRewardToken:token});
      assert.equal((await by('/public/orders',attempt,b,409)).error,'reorder_reward_invalid');
      assert.equal((await by('/public/orders',attempt,null,409)).error,'reorder_reward_login_required');
      assert.equal((await by('/public/orders',attempt,a,201)).data.giftApplied,true);
      assert.equal((await by('/public/orders',attempt,b,409)).error,'reorder_reward_invalid');
      assert.equal((await by('/public/orders',payload({reorderRewardToken:token}),a,409)).error,'reorder_reward_used');
      await q("DELETE FROM app_settings WHERE key='storefront.reorderStoryStartsAt'");
    });
    await t.test('cartão de 10 selos: login opcional, vínculo seguro, conclusão, resgate único e estorno',async()=>{
      const item='stamp-potato-'+tag;
      await call('POST','/products',{id:item,nome:'Batata paga de teste',categoria:'BATATAS RECHEADAS',precoVenda:30,estoqueAtual:90},true,201);
      // Replace only the isolated fixture recipe with an inventory-backed gift.
      await q("DELETE FROM technical_sheets WHERE product_id='p-br004'");
      await q("UPDATE products SET current_stock=8,option_groups='[]'::jsonb,active=true WHERE id='p-br004'");
      const customer=async key=>{
        const email=`${tag}-${key}@example.invalid`,code='482619';
        const account=(await q("INSERT INTO customer_accounts(email,email_normalized,display_name) VALUES($1,$1,$2) RETURNING id",[email,key])).rows[0];
        await q("INSERT INTO customer_login_challenges(customer_account_id,code_hash,expires_at) VALUES($1,$2,now()+interval '10 minutes')",[account.id,createHash('sha256').update(code).digest('hex')]);
        const result=await app.inject({method:'POST',url:'/api/v1/customer/auth/verify',payload:{email,code}});
        assert.equal(result.statusCode,200);
        return result.headers['set-cookie'].split(';')[0];
      };
      const aCookie=await customer('cliente-a'),bCookie=await customer('cliente-b');
      const by=async(method,url,payload,identity,expected)=>{
        const r=await app.inject({method,url:`/api/v1${url}`,payload,headers:identity?{cookie:identity}:{},remoteAddress:`127.6.1.${++requests%200+1}`});
        if(expected!=null)assert.equal(r.statusCode,expected,`${method} ${url}: ${r.body}`);
        return r;
      };
      const card=async identity=>(await by('GET','/customer/stamps',undefined,identity,200)).json().data;
      const payload=(quantity=1,extra={})=>({...publicOrder('Dinheiro'),customer:{name:'Teste de fidelidade',phone:'21999987777'},items:[{productId:item,quantity,expectedUnitPrice:30}],...extra});
      const complete=async id=>{for(const status of ['Em Produção','Pronto','Entregue'])await call('PATCH',`/orders/${id}/status`,{status})};
      const guest=(await by('POST','/public/orders',payload(2),null,201)).json().data;
      assert.equal(guest.stampEligible,true);
      assert.match(guest.stampClaimToken,/^[a-f0-9]{64}$/);
      assert.notEqual(guest.stampClaimToken,guest.trackingToken);
      await by('POST','/customer/stamps/claim',{token:guest.stampClaimToken},null,401);
      await by('POST','/customer/stamps/claim',{token:guest.trackingToken},aCookie,404);
      for(let i=0;i<2;i++)await by('POST','/customer/stamps/claim',{token:guest.stampClaimToken},aCookie,200);
      await by('POST','/customer/stamps/claim',{token:guest.stampClaimToken},bCookie,404);
      assert.deepEqual(await card(aCookie),{balance:0,pending:1,target:10,available:0});
      assert.deepEqual(await card(bCookie),{balance:0,pending:0,target:10,available:0});
      await complete(guest.id);
      assert.equal((await card(aCookie)).balance,1);
      assert.equal((await by('GET','/customer/orders',undefined,aCookie,200)).json().data[0].id,guest.id);
      assert.equal((await by('POST','/public/orders',payload(1,{useStampGift:true}),aCookie,409)).json().error,'stamp_gift_unavailable');
      for(let i=0;i<9;i++){
        const order=(await by('POST','/public/orders',payload(),aCookie,201)).json().data;
        assert.equal(order.stampEligible,true);assert.equal(order.stampClaimToken,undefined);
        await complete(order.id);
      }
      assert.deepEqual(await card(aCookie),{balance:10,pending:0,target:10,available:1});
      const mix=(await by('POST','/public/orders',payload(1,{useStampGift:true,reorderRewardToken:'a'.repeat(32)}),aCookie,409)).json();
      assert.equal(mix.error,'stamp_gift_not_combinable');
      const demo=(await call('POST','/storefront-preview/orders',payload(1,{useStampGift:true}))).data;
      assert.equal(demo.stampGiftApplied,true);assert.equal(demo.total,30);assert.equal(demo.id,undefined);assert.equal(demo.stampClaimToken,undefined);
      assert.equal((await card(aCookie)).balance,10);
      const racing=await Promise.all([1,2].map(()=>by('POST','/public/orders',payload(1,{useStampGift:true}),aCookie)));
      assert.deepEqual(racing.map(x=>x.statusCode).sort(),[201,409]);
      const won=racing.find(x=>x.statusCode===201).json().data;
      assert.equal(won.stampGiftApplied,true);assert.equal(won.total,30);
      const gift=(await q("SELECT quantity,subtotal FROM order_items WHERE order_id=$1 AND product_id='p-br004'",[won.id])).rows;
      assert.deepEqual(gift,[{quantity:'1.000',subtotal:'0.00'}]);
      assert.equal((await q("SELECT 1 FROM order_stock_reservations WHERE order_id=$1 AND product_id='p-br004' AND status='reserved'",[won.id])).rowCount,1);
      assert.equal((await card(aCookie)).balance,0);
      const shortcuts=(await by('GET','/customer/reorder-shortcuts',undefined,aCookie,200)).json().data;
      assert.equal(shortcuts.find(row=>row.id===won.id).items.some(row=>row.product_id==='p-br004'),false);
      await call('PATCH',`/orders/${won.id}/status`,{status:'Cancelado'});
      assert.equal((await card(aCookie)).balance,10);
    });
    await t.test('agenda semanal válida é canônica e dados inválidos não são salvos',async()=>{
      await call('PUT','/settings',{horario:{segunda:'Fechado',terca:'15h – 23h',quarta:'15h – 23h',quinta:'15h – 23h',sexta:'18h – 02h',sabado:'15h – 23h',domingo:'15h – 23h'}});
      const settings=(await call('GET','/settings')).data;
      assert.equal(settings.horario.sexta,'18:00 – 02:00');
      await call('PUT','/settings',{horario:{...settings.horario,sexta:'erro'}},true,400);
      assert.deepEqual((await call('GET','/settings')).data.horario,settings.horario);
    });
    await t.test('tentativas de autenticação de cliente persistem e bloqueiam o código após cinco erros',async()=>{
      const email=`${tag}-customer@example.invalid`,hash=createHash('sha256').update('123456').digest('hex');
      const ca=(await q('INSERT INTO customer_accounts(email,email_normalized,display_name) VALUES($1,$1,$2) RETURNING id',[email,tag])).rows[0];
      const challenge=(await q("INSERT INTO customer_login_challenges(customer_account_id,code_hash,expires_at) VALUES($1,$2,now()+interval '10 minutes') RETURNING id",[ca.id,hash])).rows[0];
      for(let n=0;n<5;n++)await call('POST','/customer/auth/verify',{email,code:'000000'},false,401);
      await call('POST','/customer/auth/verify',{email,code:'123456'},false,401);
      assert.equal(Number((await q('SELECT attempts FROM customer_login_challenges WHERE id=$1',[challenge.id])).rows[0].attempts),5);
      assert.equal((await q('SELECT 1 FROM customer_sessions WHERE customer_account_id=$1',[ca.id])).rowCount,0);
    });
    await t.test('usuário sem privilégios não lê financeiro nem altera cadastros',async()=>{
      const r=(await q('INSERT INTO roles(name) VALUES($1) RETURNING id',[tag])).rows[0];
      await q('INSERT INTO users(role_id,name,email,password_hash) VALUES($1,$2,$3,$4)',[r.id,tag,`${tag}-restricted@example.invalid`,await argon2.hash(tag)]);
      const login=await app.inject({method:'POST',url:'/api/v1/auth/login',payload:{email:`${tag}-restricted@example.invalid`,password:tag}});
      assert.equal(login.statusCode,200);
      const adminCookie=cookie;cookie=login.headers['set-cookie'].split(';')[0];
      try{await call('GET','/finance/entries',undefined,true,403);await call('GET','/storefront-preview/storefront',undefined,true,403);await call('POST','/storefront-preview/orders',publicOrder(),true,403);await call('POST','/operations/cash/open',{id:randomUUID(),amount:10},true,403);await call('POST','/products',{},true,403);}
      finally{cookie=adminCookie;}
    });
  }finally{await app.close();await db.end();}
});
