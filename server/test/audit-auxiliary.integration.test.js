import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

const databaseUrl = process.env.ERP_REVIEW_DATABASE_URL;

test('review DB: legacy import persists once and Central IA works with the provider disabled', {
  skip: !databaseUrl && 'requires a pre-migrated ERP_REVIEW_DATABASE_URL',
}, async t => {
  const target = new URL(databaseUrl);
  assert.ok(['postgres:', 'postgresql:'].includes(target.protocol));
  assert.match(decodeURIComponent(target.pathname), /^\/[^/]*_review_[^/]+$/, 'Use a disposable review database only');

  Object.assign(process.env, {
    DATABASE_URL: databaseUrl,
    NODE_ENV: 'test',
    APP_ORIGIN: 'https://petisbar-review.example.invalid',
    COOKIE_SECRET: randomUUID() + randomUUID(),
    MIGRATION_TOKEN: '',
    IFOOD_ENABLED: 'false',
    MERCADOPAGO_ENABLED: 'false',
    AI_ENABLED: 'false',
    OPENAI_API_KEY: '',
    OPENAI_MODEL: 'petisbar-review-model',
    RESEND_API_KEY: '',
    MAIL_USER: '',
    MAIL_PASSWORD: '',
    GOOGLE_VISION_API_KEY: '',
  });
  const [{ buildApp }, { db }, { default: argon2 }] = await Promise.all([
    import('../src/app.js'),
    import('../src/db.js'),
    import('argon2'),
  ]);
  const { redeemableLoyaltyBalance } = await import('../src/routes/public-orders.js');
  const app = await buildApp();
  t.after(async () => {
    await app.close();
    await db.end();
  });

  const suffix = randomUUID();
  const prefix = 'audit-aux-' + suffix;
  const password = 'Aux-test-' + suffix;
  const email = prefix + '@example.invalid';
  const admin = await db.query(
    "INSERT INTO users(role_id,name,email,password_hash) SELECT id,'Auxiliary audit', $1, $2 FROM roles WHERE name='admin' RETURNING id",
    [email, await argon2.hash(password)],
  );
  assert.equal(admin.rowCount, 1, 'database is migrated and seeded');
  const login = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password } });
  assert.equal(login.statusCode, 200, login.body);
  const headers = { cookie: login.cookies.map(cookie => cookie.name + '=' + cookie.value).join('; ') };

  await t.test('migration provisions exactly one batch and maps quantities/costs', async () => {
    const url = '/api/v1/migration/local-storage';
    const productId = prefix + '-product';
    const ingredientId = prefix + '-ingredient';
    const payload = {
      idempotencyKey: prefix,
      snapshot: {
        produtos: [{id: productId, nome: 'Batata de auditoria', categoria: 'Batatas Recheadas', precoVenda: 34.9, custoCompra: 12.5, tempoPreparo: 20, ativo: false}],
        ingredientes: [{id: ingredientId, nome: 'Batata de teste', unidade: 'kg', estoqueAtual: 2.75, custoUnitario: 4.3, quantidadePacote: 2, ativo: false}],
      },
    };
    const unauthorized = await app.inject({ method: 'POST', url, payload });
    assert.equal(unauthorized.statusCode, 401, unauthorized.body);
    const first = await app.inject({ method: 'POST', url, headers, payload });
    assert.equal(first.statusCode, 201, first.body);
    assert.equal(first.json().counts.produtos, 1);
    assert.equal(first.json().counts.ingredientes, 1);
    const duplicate = await app.inject({ method: 'POST', url, headers, payload });
    assert.equal(duplicate.statusCode, 200, duplicate.body);
    assert.equal(duplicate.json().duplicate, true);
    assert.equal(duplicate.json().batch.id, first.json().batchId);
    const [products, ingredients, batches, legacy] = await Promise.all([
      db.query('SELECT sale_price,purchase_cost,preparation_minutes,active FROM products WHERE id=$1', [productId]),
      db.query('SELECT unit,current_stock,unit_cost,package_quantity,active FROM ingredients WHERE id=$1', [ingredientId]),
      db.query('SELECT id FROM import_batches WHERE idempotency_key=$1', [prefix]),
      db.query('SELECT resource_type FROM legacy_records WHERE import_batch_id=$1 ORDER BY resource_type', [first.json().batchId]),
    ]);
    assert.equal(products.rowCount, 1);
    assert.equal(ingredients.rowCount, 1);
    assert.deepEqual(Object.values(products.rows[0]).map((value, i) => i < 3 ? Number(value) : value), [34.9, 12.5, 20, false]);
    assert.deepEqual(Object.values(ingredients.rows[0]).map((value, i) => i >= 1 && i <= 3 ? Number(value) : value), ['kg', 2.75, 4.3, 2, false]);
    assert.equal(batches.rowCount, 1);
    assert.deepEqual(legacy.rows.map(row => row.resource_type), ['ingredientes', 'produtos']);
  });

  await t.test('Central IA: status, local snapshot, and disabled ask', async () => {
    const status = await app.inject({ url: '/api/v1/ai/status', headers });
    assert.equal(status.statusCode, 200, status.body);
    assert.deepEqual(status.json().data, { enabled: false, model: 'petisbar-review-model', approvalRequired: true });
    const snapshot = await app.inject({ url: '/api/v1/ai/snapshot', headers });
    assert.equal(snapshot.statusCode, 200, snapshot.body);
    assert.equal(typeof snapshot.json().data.orders.pending, 'number');
    assert.equal(typeof snapshot.json().data.financeThisMonth.result, 'number');
    assert.ok(Array.isArray(snapshot.json().data.criticalStock));
    const ask = await app.inject({ method: 'POST', url: '/api/v1/ai/ask', headers, payload: { question: 'Pergunta sintética' } });
    assert.equal(ask.statusCode, 503, ask.body);
    assert.deepEqual(ask.json(), { error: 'ai_not_configured' });
    const sent = await db.query("SELECT id FROM audit_logs WHERE user_id=$1 AND action='ai.question'", [admin.rows[0].id]);
    assert.equal(sent.rowCount, 0);
  });

  await t.test('loyalty rule is validated, saved inactive, and visible from Operations', async () => {
    const url = '/api/v1/operations/loyalty';
    const original = (await db.query('SELECT * FROM loyalty_settings WHERE id=true')).rows[0];
    const accountEmail = 'loyalty-' + email;
    const account = (await db.query('INSERT INTO customer_accounts(email,email_normalized) VALUES($1,$1) RETURNING id', [accountEmail])).rows[0];
    try {
      const update = await app.inject({ method: 'PUT', url, headers, payload: { active: false, percent: 7.25, days: 42 } });
      assert.equal(update.statusCode, 200, update.body);
      const invalid = await app.inject({ method: 'PUT', url, headers, payload: { active: false, percent: 31, days: 42 } });
      assert.equal(invalid.statusCode, 400, invalid.body);
      const operations = await app.inject({ url: '/api/v1/operations', headers });
      assert.equal(operations.statusCode, 200, operations.body);
      const loyalty = operations.json().data.loyalty;
      assert.equal(loyalty.active, false);
      assert.equal(Number(loyalty.cashback_percent), 7.25);
      assert.equal(loyalty.expires_in_days, 42);
      const persisted = (await db.query('SELECT active,cashback_percent,expires_in_days FROM loyalty_settings WHERE id=true')).rows[0];
      assert.deepEqual([persisted.active, Number(persisted.cashback_percent), persisted.expires_in_days], [false, 7.25, 42]);
      await db.query("INSERT INTO cashback_ledger (customer_account_id,entry_type,amount) VALUES($1,'credito',8.50)", [account.id]);
      assert.equal(await redeemableLoyaltyBalance(db, account.id), null, 'disabled loyalty cannot expose an existing balance for redemption');
      assert.equal(Number((await db.query('SELECT amount FROM cashback_ledger WHERE customer_account_id=$1', [account.id])).rows[0].amount), 8.5);
    } finally {
      await db.query('DELETE FROM cashback_ledger WHERE customer_account_id=$1', [account.id]);
      await db.query('DELETE FROM customer_accounts WHERE id=$1', [account.id]);
      if (original) {
        await db.query('UPDATE loyalty_settings SET active=$1,cashback_percent=$2,expires_in_days=$3,updated_at=$4 WHERE id=true',
          [original.active, original.cashback_percent, original.expires_in_days, original.updated_at]);
      } else {
        await db.query('DELETE FROM loyalty_settings WHERE id=true');
      }
    }
  });
});
