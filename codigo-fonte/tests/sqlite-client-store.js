import { listClients, queryClients, transaction, fail } from '../server/database.js';

const clientColumns = [
  'razao_social', 'nome_fantasia', 'email', 'rua', 'numero', 'bairro', 'cidade', 'pais', 'cep', 'total_gasto',
];

function saveProfile(db, cnpj, input) {
  for (const table of ['CLIENTE_TELEFONE', 'CLIENTE_INTERESSE', 'CLIENTE_PREFERENCIA']) {
    db.prepare(`DELETE FROM ${table} WHERE CNPJ_CLIENTE=?`).run(cnpj);
  }
  const addPhone = db.prepare('INSERT INTO CLIENTE_TELEFONE(CNPJ_CLIENTE,numero,tipo) VALUES (?,?,?)');
  const addInterest = db.prepare('INSERT INTO CLIENTE_INTERESSE(CNPJ_CLIENTE,interesse) VALUES (?,?)');
  const addPreference = db.prepare('INSERT INTO CLIENTE_PREFERENCIA(CNPJ_CLIENTE,preferencia) VALUES (?,?)');
  for (const phone of input.phones) addPhone.run(cnpj, phone.numero, phone.tipo);
  for (const interest of input.interests) addInterest.run(cnpj, interest);
  for (const preference of input.preferences) addPreference.run(cnpj, preference);
}

export function createSqliteTestClientStore(db) {
  return {
    list(filters, options) {
      return queryClients(db, filters, options);
    },

    get(cnpj) {
      if (!db.prepare('SELECT 1 FROM CLIENTE WHERE CNPJ=?').get(cnpj)) return null;
      return listClients(db).find(client => client.CNPJ === cnpj) || null;
    },

    count() {
      return db.prepare('SELECT COUNT(*) AS n FROM CLIENTE').get().n;
    },

    create(cnpj, input) {
      return transaction(db, () => {
        db.prepare(`INSERT INTO CLIENTE(CNPJ,${clientColumns.join(',')}) VALUES (${Array(11).fill('?').join(',')})`)
          .run(cnpj, ...input.values);
        db.prepare('INSERT INTO PERFIL_CLIENTE(CNPJ_CLIENTE) VALUES (?)').run(cnpj);
        saveProfile(db, cnpj, input);
      });
    },

    update(cnpj, input) {
      const current = db.prepare('SELECT CNPJ FROM CLIENTE WHERE CNPJ=?').get(cnpj);
      if (!current) fail(404, 'Registro não encontrado.');
      return transaction(db, () => {
        db.prepare(`UPDATE CLIENTE SET ${clientColumns.map(column => `${column}=?`).join(',')} WHERE CNPJ=?`)
          .run(...input.values, cnpj);
        saveProfile(db, cnpj, input);
      });
    },

    delete(cnpj) {
      if (!db.prepare('SELECT 1 FROM CLIENTE WHERE CNPJ=?').get(cnpj)) fail(404, 'Registro não encontrado.');
      return transaction(db, () => db.prepare('DELETE FROM CLIENTE WHERE CNPJ=?').run(cnpj));
    },
  };
}
