import { transaction } from './db-pool.js';
import { fail } from './errors.js';

const clientColumns = [
  'razao_social', 'nome_fantasia', 'email', 'rua', 'numero', 'bairro', 'cidade', 'pais', 'cep', 'total_gasto',
];

async function hydrate(executor, rows) {
  const clients = rows.map(row => ({
    ...row,
    total_gasto: Number(row.total_gasto),
    telefones: [],
    interesses: [],
    preferencias: [],
  }));
  if (!clients.length) return clients;

  const byCnpj = new Map(clients.map(client => [client.CNPJ, client]));
  const placeholders = clients.map(() => '?').join(',');
  const profiles = [
    {
      sql: `SELECT CNPJ_CLIENTE,numero,tipo FROM cliente_telefone WHERE CNPJ_CLIENTE IN (${placeholders}) ORDER BY CNPJ_CLIENTE,numero`,
      target: 'telefones',
      map: row => ({ numero: row.numero, tipo: row.tipo }),
    },
    {
      sql: `SELECT CNPJ_CLIENTE,interesse FROM cliente_interesse WHERE CNPJ_CLIENTE IN (${placeholders}) ORDER BY CNPJ_CLIENTE,interesse`,
      target: 'interesses',
      map: row => row.interesse,
    },
    {
      sql: `SELECT CNPJ_CLIENTE,preferencia FROM cliente_preferencia WHERE CNPJ_CLIENTE IN (${placeholders}) ORDER BY CNPJ_CLIENTE,preferencia`,
      target: 'preferencias',
      map: row => row.preferencia,
    },
  ];

  for (const profile of profiles) {
    const [items] = await executor.execute(profile.sql, clients.map(client => client.CNPJ));
    for (const item of items) byCnpj.get(item.CNPJ_CLIENTE)?.[profile.target].push(profile.map(item));
  }
  return clients;
}

async function saveProfile(connection, cnpj, input) {
  for (const table of ['cliente_telefone', 'cliente_interesse', 'cliente_preferencia']) {
    await connection.execute(`DELETE FROM ${table} WHERE CNPJ_CLIENTE=?`, [cnpj]);
  }
  for (const phone of input.phones) {
    await connection.execute('INSERT INTO cliente_telefone(CNPJ_CLIENTE,numero,tipo) VALUES (?,?,?)', [cnpj, phone.numero, phone.tipo]);
  }
  for (const interest of input.interests) {
    await connection.execute('INSERT INTO cliente_interesse(CNPJ_CLIENTE,interesse) VALUES (?,?)', [cnpj, interest]);
  }
  for (const preference of input.preferences) {
    await connection.execute('INSERT INTO cliente_preferencia(CNPJ_CLIENTE,preferencia) VALUES (?,?)', [cnpj, preference]);
  }
}

export function createMariaDbClientStore(pool) {
  return {
    async list(filters, { consentOnly = false } = {}) {
      const where = [];
      const params = [];
      if (filters.interesse) {
        where.push('EXISTS (SELECT 1 FROM cliente_interesse i WHERE i.CNPJ_CLIENTE=c.CNPJ AND LOWER(i.interesse)=LOWER(?))');
        params.push(filters.interesse);
      }
      if (filters.preferencia) {
        where.push('EXISTS (SELECT 1 FROM cliente_preferencia p WHERE p.CNPJ_CLIENTE=c.CNPJ AND LOWER(p.preferencia)=LOWER(?))');
        params.push(filters.preferencia);
      }
      if (filters.gasto_min !== null) {
        where.push('c.total_gasto>=?');
        params.push(filters.gasto_min);
      }
      if (filters.gasto_max !== null) {
        where.push('c.total_gasto<=?');
        params.push(filters.gasto_max);
      }
      if (consentOnly) where.push("c.consentimento='Concedido'");
      const sql = `SELECT c.* FROM cliente c ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY c.razao_social,c.CNPJ`;
      const [rows] = await pool.execute(sql, params);
      return hydrate(pool, rows);
    },

    async get(cnpj) {
      const [rows] = await pool.execute('SELECT * FROM cliente WHERE CNPJ=?', [cnpj]);
      return (await hydrate(pool, rows))[0] || null;
    },

    async count() {
      const [rows] = await pool.execute('SELECT COUNT(*) AS n FROM cliente');
      return Number(rows[0].n);
    },

    async create(cnpj, input) {
      await transaction(pool, async connection => {
        const columns = ['CNPJ', ...clientColumns];
        const placeholders = columns.map(() => '?').join(',');
        await connection.execute(
          `INSERT INTO cliente (${columns.join(',')}) VALUES (${placeholders})`,
          [cnpj, ...input.values],
        );
        await connection.execute('INSERT INTO perfil_cliente(CNPJ_CLIENTE) VALUES (?)', [cnpj]);
        await saveProfile(connection, cnpj, input);
      });
    },

    async update(cnpj, input) {
      await transaction(pool, async connection => {
        const [rows] = await connection.execute('SELECT anonimizado_em FROM cliente WHERE CNPJ=? FOR UPDATE', [cnpj]);
        const current = rows[0];
        if (!current) fail(404, 'Registro não encontrado.');
        if (current.anonimizado_em) fail(409, 'Titular anonimizado não pode receber novos dados pessoais. Cadastre um novo registro se houver nova base legal.');
        const assignments = clientColumns.map(column => `${column}=?`).join(',');
        await connection.execute(`UPDATE cliente SET ${assignments} WHERE CNPJ=?`, [...input.values, cnpj]);
        await saveProfile(connection, cnpj, input);
      });
    },

    async setConsent(cnpj, consent) {
      await transaction(pool, async connection => {
        const [rows] = await connection.execute('SELECT anonimizado_em FROM cliente WHERE CNPJ=? FOR UPDATE', [cnpj]);
        const current = rows[0];
        if (!current) fail(404, 'Registro não encontrado.');
        if (current.anonimizado_em) fail(409, 'Titular anonimizado não pode receber alterações de consentimento.');
        await connection.execute('UPDATE cliente SET consentimento=?,consentimento_atualizado_em=CURRENT_TIMESTAMP WHERE CNPJ=?', [consent, cnpj]);
      });
    },

    async delete(cnpj) {
      await transaction(pool, async connection => {
        const [rows] = await connection.execute('SELECT CNPJ FROM cliente WHERE CNPJ=? FOR UPDATE', [cnpj]);
        if (!rows.length) fail(404, 'Registro não encontrado.');
        await connection.execute('DELETE FROM cliente WHERE CNPJ=?', [cnpj]);
      });
    },
  };
}
