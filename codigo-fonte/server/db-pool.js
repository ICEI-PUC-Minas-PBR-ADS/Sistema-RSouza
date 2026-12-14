/**
 * Pool de conexões MySQL/MariaDB
 * Configurado via variáveis de ambiente do .env
 */

import { createPool as mysqlCreatePool } from 'mysql2/promise';

/**
 * Cria e configura o pool de conexões MySQL/MariaDB
 * @returns {Promise<Pool>} Pool de conexões configurado
 */
export async function createPool() {
  const database = process.env.DB_NAME?.trim();
  const user = process.env.DB_USER?.trim();
  const port = Number(process.env.DB_PORT || 3306);

  if (!database) {
    throw new Error('DB_NAME deve ser configurado para conectar ao MariaDB.');
  }
  if (!user) {
    throw new Error('DB_USER deve ser configurado para conectar ao MariaDB.');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('DB_PORT deve ser uma porta válida.');
  }

  const config = {
    host: process.env.DB_HOST || '127.0.0.1',
    port,
    user,
    password: process.env.DB_PASSWORD ?? '',
    database,
    waitForConnections: true,
    connectionLimit: 10,
    maxIdle: 10,
    idleTimeout: 60000,
    queueLimit: 0,
    enableKeepAlive: true,
    keepAliveInitialDelay: 0,
    connectTimeout: 10000,
    // Configurações de charset e timezone
    charset: 'utf8mb4',
    timezone: 'Z',
    dateStrings: true,
    // Configurações de prepared statements
    namedPlaceholders: true,
  };

  const pool = mysqlCreatePool(config);

  // Event listeners para monitoramento
  pool.on('connection', (connection) => {
    console.log(`[MySQL] Nova conexão estabelecida (threadId: ${connection.threadId})`);
  });

  pool.on('error', (err) => {
    console.error('[MySQL] Erro no pool:', err.code, err.message);
  });

  // Testar conexão inicial
  try {
    const connection = await pool.getConnection();
    console.log('[MySQL] Pool criado e conexão testada com sucesso');
    connection.release();
  } catch (error) {
    console.error('[MySQL] Erro ao testar conexão inicial:', error.message);
    await pool.end();
    throw error;
  }

  return pool;
}

/**
 * Encerra o pool de conexões graciosamente
 * @param {Pool} pool - Pool a ser encerrado
 */
export async function closePool(pool) {
  if (pool) {
    await pool.end();
    console.log('[MySQL] Pool de conexões encerrado');
  }
}

/**
 * Executa uma query com parâmetros
 * @param {Pool} pool - Pool de conexões
 * @param {string} sql - Query SQL
 * @param {Array|Object} params - Parâmetros da query
 * @returns {Promise<Array>} Resultado da query
 */
export async function query(pool, sql, params = []) {
  const [rows] = await pool.execute(sql, params);
  return rows;
}

/**
 * Executa uma query que retorna uma única linha
 * @param {Pool} pool - Pool de conexões
 * @param {string} sql - Query SQL
 * @param {Array|Object} params - Parâmetros da query
 * @returns {Promise<Object|null>} Primeira linha ou null
 */
export async function queryOne(pool, sql, params = []) {
  const [rows] = await pool.execute(sql, params);
  return rows[0] || null;
}

/**
 * Executa uma transação
 * @param {Pool} pool - Pool de conexões
 * @param {Function} callback - Função que recebe a conexão e executa as queries
 * @returns {Promise<any>} Resultado do callback
 */
export async function transaction(pool, callback) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await callback(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export default {
  createPool,
  closePool,
  query,
  queryOne,
  transaction,
};