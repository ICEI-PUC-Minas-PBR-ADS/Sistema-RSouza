/**
 * Teste CRUD completo de clientes no MariaDB
 * Origem: server/test-staging-client-crud.js
 * Uso: npm run db:client-crud
 */

import { existsSync } from 'node:fs';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { createPool, closePool } from '../server/db-pool.js';
import { createMariaDbClientStore } from '../server/client-store-mariadb.js';
import { cnpjOf, demoCnpj } from '../server/validation.js';

const STAGING_DATABASE = 'bd_rsouza_autopecas_staging_20261127_105518_974';

async function loadEnv() {
  if (existsSync('.env') && process.loadEnvFile) {
    process.loadEnvFile('.env');
  }
}

async function main() {
  console.log('🔌 Testando CRUD de clientes MariaDB...\n');
  await loadEnv();

  process.env.DB_NAME = STAGING_DATABASE;

  let pool;
  let testCnpj;
  let testEmail;
  let createAttempted = false;

  try {
    pool = await createPool();

    const [context] = await pool.execute('SELECT DATABASE() AS selected_database, VERSION() AS server_version');
    if (context[0]?.selected_database !== STAGING_DATABASE) {
      throw new Error(`Banco incorreto: esperado ${STAGING_DATABASE}, got ${context[0]?.selected_database}`);
    }
    if (!String(context[0].server_version).includes('10.4.32')) {
      throw new Error(`Versão MariaDB inesperada: ${context[0].server_version}`);
    }

    console.log(`✅ Conectado: ${context[0].server_version}`);
    console.log(`   Banco: ${context[0].selected_database}`);

    const clientStore = createMariaDbClientStore(pool);

    // Test CREATE
    for (let attempt = 0; attempt < 10; attempt++) {
      const candidate = demoCnpj(randomInt(10000000, 99999999));
      const [existing] = await pool.execute('SELECT 1 FROM cliente WHERE CNPJ=?', [candidate]);
      if (!existing.length) {
        testCnpj = candidate;
        break;
      }
    }
    if (!testCnpj) throw new Error('Não foi possível gerar CNPJ único');

    testEmail = `mariadb-crud-${randomUUID()}@example.invalid`;

    const client = {
      CNPJ: testCnpj,
      razao_social: 'Empresa fictícia teste CRUD MariaDB',
      nome_fantasia: 'CRUD staging',
      email: testEmail,
      rua: 'Rua de Teste',
      numero: '12A',
      bairro: 'Centro',
      cidade: 'Belo Horizonte',
      cep: '30123-456',
      total_gasto: '845.25',
      telefones: [{ numero: '5531999990088', tipo: 'Móvel' }],
      interesses: ['Filtros CRUD'],
      preferencias: ['WhatsApp CRUD'],
    };

    createAttempted = true;
    await clientStore.create(testCnpj, {
      values: [
        client.razao_social, client.nome_fantasia, client.email,
        client.rua, client.numero, client.bairro, client.cidade,
        'Brasil', client.cep.replace('-', ''), client.total_gasto
      ],
      phones: client.telefones,
      interests: client.interesses,
      preferences: client.preferencias
    });

    // Verificação direta no MariaDB
    const [stored] = await pool.execute('SELECT CNPJ,cep,total_gasto FROM cliente WHERE CNPJ=?', [testCnpj]);
    const [profile] = await pool.execute('SELECT interesse FROM cliente_interesse WHERE CNPJ_CLIENTE=?', [testCnpj]);
    if (stored.length !== 1 || stored[0].cep !== '30123456' || Number(stored[0].total_gasto) !== 845.25 || profile.length !== 1) {
      throw new Error('Verificação direta após INSERT falhou');
    }

    // Test duplicate rejection
    try {
      await clientStore.create(testCnpj, {
        values: [
          client.razao_social, client.nome_fantasia, client.email,
          client.rua, client.numero, client.bairro, client.cidade,
          'Brasil', client.cep.replace('-', ''), client.total_gasto
        ],
        phones: client.telefones,
        interests: client.interesses,
        preferences: client.preferencias
      });
      throw new Error('Cliente duplicado não foi rejeitado');
    } catch (e) {
      if (!e.message.includes('duplicate') && !e.message.includes('ER_DUP_ENTRY') && e.errno !== 1062) throw e;
    }
    console.log('✅ CREATE: Cliente e perfil criados, duplicata rejeitada');

    // Test SELECT (list + filter)
    const filtered = await clientStore.list({ interesse: 'Filtros CRUD', preferencia: 'WhatsApp CRUD' });
    if (!filtered.some(row => row.CNPJ === testCnpj)) {
      throw new Error('Cliente não encontrado na lista filtrada');
    }

    const read = await clientStore.get(testCnpj);
    if (!read || read.cep !== '30123456' || read.telefones[0]?.numero !== '5531999990088') {
      throw new Error('Lookup por CNPJ falhou');
    }
    console.log('✅ SELECT: Lista filtrada e lookup por CNPJ OK');

    // Test UPDATE
    await clientStore.update(testCnpj, {
      values: [
        'Empresa fictícia atualizada', client.nome_fantasia, client.email,
        client.rua, client.numero, client.bairro, client.cidade,
        'Brasil', '30123999', '945.75'
      ],
      phones: [{ numero: '5531999990077', tipo: 'Móvel' }],
      interests: ['Freios CRUD'],
      preferences: ['Catálogo CRUD']
    });

    const changed = await clientStore.get(testCnpj);
    if (!changed || changed.razao_social !== 'Empresa fictícia atualizada' ||
        changed.cep !== '30123999' || changed.interesses[0] !== 'Freios CRUD' ||
        changed.telefones[0]?.numero !== '5531999990077') {
      throw new Error('Update não refletido no MariaDB');
    }
    console.log('✅ UPDATE: Campos escalares e perfil substituídos transacionalmente');

    // Test DELETE
    await clientStore.delete(testCnpj);
    createAttempted = false;

    const [remaining] = await pool.execute('SELECT COUNT(*) AS n FROM cliente WHERE CNPJ=?', [testCnpj]);
    if (Number(remaining[0].n) !== 0) {
      throw new Error('DELETE não removeu o cliente');
    }

    const notFound = await clientStore.get(testCnpj);
    if (notFound !== null) {
      throw new Error('Cliente ainda encontrado após DELETE');
    }
    console.log('✅ DELETE: Cliente removido e lookup retorna null');

    console.log('\n✅ TODOS OS TESTES CRUD PASSARAM!');
    process.exit(0);

  } catch (error) {
    console.error(`❌ CRUD FALHOU: ${error.message}`);
    process.exitCode = 1;
  } finally {
    // Cleanup
    if (createAttempted && pool && testCnpj && testEmail) {
      try {
        const [owned] = await pool.execute('SELECT CNPJ FROM cliente WHERE CNPJ=? AND email=?', [testCnpj, testEmail]);
        if (owned.length) await pool.execute('DELETE FROM cliente WHERE CNPJ=?', [testCnpj]);
      } catch (e) {
        console.error(`Cleanup falhou: ${e.message}`);
      }
    }
    if (pool) await closePool(pool);
  }
}

main().catch(error => {
  console.error('Erro fatal:', error);
  process.exit(1);
});