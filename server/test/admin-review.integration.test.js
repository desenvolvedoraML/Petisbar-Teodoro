import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import argon2 from 'argon2';

const databaseUrl = process.env.ERP_REVIEW_DATABASE_URL;
test('homologação de usuários, sessões e edição de clientes', { skip: !databaseUrl }, async t => {
  const database = new URL(databaseUrl);
  assert.match(database.pathname, /^\/petisbar_review_[a-z0-9_]+$/, 'Use somente um banco de homologação descartável.');
  Object.assign(process.env, {
    DATABASE_URL: databaseUrl, NODE_ENV: 'test', APP_ORIGIN: 'http://localhost',
    COOKIE_SECRET: randomUUID() + randomUUID(), IFOOD_ENABLED: 'false', MERCADOPAGO_ENABLED: 'false', AI_ENABLED: 'false',
  });
  const { buildApp } = await import('../src/app.js');
  const { db } = await import('../src/db.js');
  const app = await buildApp();
  await app.ready();

  const tag = 'admin-audit-' + randomUUID();
  const email = tag + '@example.invalid';
  const password = randomUUID();
  let adminId, staffId, clientId, adminCookie, count = 0;
  const request = async (method, path, expected, payload, cookie = adminCookie) => {
    const response = await app.inject({
      method, url: '/api/v1' + path, payload,
      remoteAddress: '127.12.0.' + (++count),
      headers: cookie ? { cookie } : {},
    });
    assert.equal(response.statusCode, expected, method + ' ' + path + ': ' + response.body);
    return { body: response.json(), cookie: response.headers['set-cookie']?.split(';')[0] };
  };

  try {
    const admin = await db.query(
      "INSERT INTO users (role_id,name,email,password_hash) SELECT id,$1,$2,$3 FROM roles WHERE name='admin' RETURNING id",
      [tag, email, await argon2.hash(password)],
    );
    adminId = admin.rows[0].id;
    adminCookie = (await request('POST', '/auth/login', 200, { email, password })).cookie;
    assert.ok(adminCookie);
    assert.equal((await request('GET', '/auth/me', 200)).body.user.id, adminId);

    await t.test('admin cria e lista usuário, bloqueia duplicidade e desativa a sessão da equipe', async () => {
      const staff = { name: tag + ' equipe', email: 'staff-' + email, password, role: 'atendente' };
      staffId = (await request('POST', '/users', 201, staff)).body.data.id;
      assert.ok((await request('GET', '/users', 200)).body.data.some(row => row.id === staffId && row.active && row.role === 'atendente'));
      assert.equal((await request('POST', '/users', 409, staff)).body.error, 'email_already_exists');
      const staffCookie = (await request('POST', '/auth/login', 200, { email: staff.email, password }, null)).cookie;
      assert.equal((await request('GET', '/auth/me', 200, undefined, staffCookie)).body.user.id, staffId);
      await request('GET', '/users', 403, undefined, staffCookie);
      assert.equal((await request('PATCH', '/users/' + adminId + '/status', 400, { active: false })).body.error, 'cannot_disable_self');
      assert.equal((await request('PATCH', '/users/' + staffId + '/status', 200, { active: false })).body.data.active, false);
      await request('GET', '/auth/me', 401, undefined, staffCookie);
      await request('POST', '/auth/login', 401, { email: staff.email, password }, null);
      const state = await db.query("SELECT action FROM audit_logs WHERE user_id=$1 AND entity_id=$2 AND action='user.create'", [adminId, staffId]);
      assert.equal(state.rowCount, 1);
    });

    await t.test('admin altera endereço do cliente e arquiva cadastro sem manter na lista ativa', async () => {
      const initial = { nome: tag, enderecos: [{ rua: 'Rua fictícia de teste', numero: '1', cidade: 'Niterói', estado: 'rj' }] };
      const saved = (await request('POST', '/clients', 201, initial)).body.data;
      clientId = saved.id;
      const address = { ...saved.enderecos[0], numero: '2', complemento: 'Unidade de teste' };
      const updated = (await request('PUT', '/clients/' + clientId, 200, { ...initial, nome: tag + ' editado', enderecos: [address] })).body.data;
      assert.equal(updated.nome, tag + ' editado');
      assert.equal(updated.enderecos[0].id, address.id);
      assert.equal(updated.enderecos[0].numero, '2');
      assert.equal(updated.enderecos[0].estado, 'RJ');
      assert.equal(updated.enderecos[0].complemento, 'Unidade de teste');
      assert.equal((await request('DELETE', '/clients/' + clientId, 200)).body.data.ativo, false);
      assert.ok(!(await request('GET', '/clients', 200)).body.data.some(row => row.id === clientId));
    });

    await t.test('logout invalida a sessão de trabalho', async () => {
      assert.equal((await request('POST', '/auth/logout', 200)).body.ok, true);
      await request('GET', '/auth/me', 401);
    });
  } finally {
    if (clientId) await db.query('DELETE FROM clients WHERE id=$1', [clientId]);
    if (adminId) await db.query('DELETE FROM audit_logs WHERE user_id=$1', [adminId]);
    if (staffId) await db.query('DELETE FROM users WHERE id=$1', [staffId]);
    if (adminId) await db.query('DELETE FROM users WHERE id=$1', [adminId]);
    await app.close();
    await db.end();
  }
});
