import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
const dbUrl=process.env.ERP_REVIEW_DATABASE_URL;
test('venda rápida: catálogo, confirmação, estoque, caixa, montagem e repetição', {skip:!dbUrl},async()=>{
  assert.match(new URL(dbUrl).pathname,/^\/petisbar_review_/);
  Object.assign(process.env,{DATABASE_URL:dbUrl,NODE_ENV:'test',APP_ORIGIN:'http://localhost',COOKIE_SECRET:randomUUID()+randomUUID(),IFOOD_ENABLED:'false',MERCADOPAGO_ENABLED:'false',WHATSAPP_ENABLED:'false',AI_ENABLED:'false',RESEND_API_KEY:''});
  const {buildApp}=await import('../src/app.js'),{db}=await import('../src/db.js'),{default:argon2}=await import('argon2');
  const app=await buildApp();await app.ready();
  const tag=randomUUID(),email=tag+'@example.invalid';
  try {
    await db.query("INSERT INTO users(role_id,name,email,password_hash) SELECT id,'Teste',\$1,\$2 FROM roles WHERE name='admin'",[email,await argon2.hash(tag)]);
    const login=await app.inject({method:'POST',url:'/api/v1/auth/login',payload:{email,password:tag}});
    assert.equal(login.statusCode,200);
    const cookie=login.headers['set-cookie'].split(';')[0];
    const req=async(method,path,payload,expected=200,auth=true)=>{
      const r=await app.inject({method,url:'/api/v1'+path,payload,headers:auth?{cookie}:{}});
      assert.equal(r.statusCode,expected,method+' '+path+' '+r.body);
      return r.json();
    };
    const beer='qa-beer-'+tag,water='qa-water-'+tag,potato='qa-potato-'+tag;
    for(const [id,nome,categoria,precoVenda,estoqueAtual] of [[beer,'Cerveja QA','Cervejas',8,2],[water,'Água QA','Águas',4,9],[potato,'Batata QA','BATATAS RECHEADAS',30,5]])
      await req('POST','/products',{id,nome,categoria,precoVenda,estoqueAtual},201);
    await req('GET','/orders/counter-sale/catalog',undefined,401,false);
    const catalog=(await req('GET','/orders/counter-sale/catalog')).data;
    assert.ok(catalog.some(p=>p.id===beer&&p.alcohol));
    assert.ok(!catalog.some(p=>p.id===potato));
    const quote='/orders/counter-sale/quote',sale='/orders/counter-sale';
    const items=[{productId:beer,quantity:2}];
    const ready={items,requestKey:randomUUID(),paymentMethod:'PIX',expectedTotal:16,paymentConfirmed:true,adultConfirmed:true};
    assert.equal((await req('POST',quote,{items})).data.total,16);
    assert.equal((await req('POST',quote,{items:[{productId:potato,quantity:1}]},409)).error,'counter_drinks_only');
    assert.equal((await req('POST',sale,{...ready,paymentConfirmed:false},400)).error,'validation_error');
    assert.equal((await req('POST',sale,{...ready,adultConfirmed:false},409)).error,'counter_adult_confirmation');
    assert.equal((await req('POST',sale,{...ready,expectedTotal:15},409)).error,'counter_price_changed');
    const [a,b]=await Promise.all([req('POST',sale,ready,201),req('POST',sale,ready,201)]);
    assert.equal(a.data.id,b.data.id);assert.equal(a.data.status,'Concluído');
    assert.equal(a.data.source,'Balcão');assert.equal(a.data.fulfillmentType,'retirada');assert.equal(a.data.deliveryFee,0);
    assert.equal((await req('POST',sale,{...ready,expectedTotal:15},409)).error,'counter_request_reused');
    assert.equal((await req('POST',sale,{...ready,requestKey:randomUUID()},409)).error,'insufficient_stock');
    assert.equal(Number((await db.query('SELECT current_stock FROM products WHERE id=\$1',[beer])).rows[0].current_stock),0);
    for(const [table,expected] of [['order_print_jobs',0],['order_payments',0],['financial_entries',1]]){
      const query=table==='financial_entries'?"SELECT count(*) n FROM financial_entries WHERE reference_id=\$1 AND category='Vendas'":`SELECT count(*) n FROM ${table} WHERE order_id=\$1`;
      assert.equal(Number((await db.query(query,[a.data.id])).rows[0].n),expected,table);
    }
    const cash={...ready,items:[{productId:water,quantity:1}],paymentMethod:'Dinheiro',adultConfirmed:false,expectedTotal:4,requestKey:randomUUID()};
    const existing=(await db.query('SELECT id FROM cash_sessions WHERE closed_at IS NULL')).rows[0];
    if(existing)await req('POST','/operations/cash/'+existing.id+'/close',{amount:0});
    assert.equal((await req('POST',sale,cash,409)).error,'counter_cash_closed');
    const session=(await req('POST','/operations/cash/open',{id:randomUUID(),amount:50})).data;
    assert.equal((await req('POST',sale,cash,201)).data.total,4);
    const closed=(await req('POST','/operations/cash/'+session.id+'/close',{amount:54})).data;
    assert.equal(Number(closed.expected_amount),54);
    // This launch product was originally created in ERP, not in the empty CI database.
    const launch=readFileSync(new URL('../../database/migrations/043_copao_500ml_montagens.sql',import.meta.url),'utf8');
    const fixture=JSON.parse(launch.match(/option_groups = '([\s\S]+?)'::jsonb/)[1]);
    await db.query(`INSERT INTO products(id,name,category,sale_price,active,option_groups) VALUES
      ('p-drk010','Copão 500ml','Drinks',10,true,$1)
      ON CONFLICT(id) DO UPDATE SET active=true,option_groups=excluded.option_groups`,[JSON.stringify(fixture)]);
    const cup=[{productId:'p-drk010',quantity:1,options:{beverage:'smirnoff',iceFlavor:'coco'}}];
    assert.equal((await req('POST',quote,{items:cup})).data.stockWarning,'counter_stock_unconfigured');
    assert.equal((await req('POST',sale,{...ready,items:cup,expectedTotal:14.9,requestKey:randomUUID()},409)).error,'counter_stock_unconfigured');
    // Fixture only: a properly linked cup deducts exactly the selected variant and ice.
    const oldGroups=(await db.query("SELECT option_groups FROM products WHERE id='p-drk010'")).rows[0].option_groups;
    const stock=(await db.query("SELECT current_stock FROM products WHERE id='p-drk013'")).rows[0].current_stock;
    const mapped=structuredClone(oldGroups);
    const ice='qa-ice-'+tag;
    await req('POST','/products',{id:ice,nome:'Gelo QA',categoria:'Teste',precoVenda:0,estoqueAtual:2},201);
    const selected=mapped.find(g=>g.key==='beverage').options.find(o=>o.value==='smirnoff');
    selected.stockMode='replace';
    Object.assign(mapped.find(g=>g.key==='iceFlavor').options.find(o=>o.value==='coco'),{priceProductId:ice,stockMode:'add',priceMode:'add'});
    try{
      await db.query("UPDATE products SET current_stock=2 WHERE id='p-drk013'");
      await db.query("UPDATE products SET option_groups=$1 WHERE id='p-drk010'",[JSON.stringify(mapped)]);
      assert.equal((await req('POST',quote,{items:cup})).data.stockWarning,null);
      const drink=(await req('POST',sale,{...ready,items:cup,expectedTotal:14.9,requestKey:randomUUID()},201)).data;
      assert.equal(drink.items[0].options.beverage,'smirnoff');
      assert.equal(drink.items[0].options.iceFlavor,'coco');
      const movements=(await db.query("SELECT product_id,quantity FROM stock_movements WHERE reference=$1 AND movement_type='Saída' ORDER BY product_id",[drink.id])).rows;
      assert.deepEqual(movements.map(r=>[r.product_id,Number(r.quantity)]),[['p-drk013',1],[ice,1]]);
    }finally{
      await db.query("UPDATE products SET option_groups=$1 WHERE id='p-drk010'",[JSON.stringify(oldGroups)]);
      await db.query("UPDATE products SET current_stock=$1 WHERE id='p-drk013'",[stock]);
    }
  }finally{await app.close();await db.end();}
});
