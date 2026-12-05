const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

async function initDB() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS usuarios (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      email VARCHAR(255) UNIQUE NOT NULL,
      senha_hash VARCHAR(255) NOT NULL,
      saldo_pts INTEGER DEFAULT 1000,
      streak INTEGER DEFAULT 0,
      created_at TIMESTAMP DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS rodadas (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID REFERENCES usuarios(id),
      valor INTEGER NOT NULL,
      boost VARCHAR(20),
      boost_custo INTEGER DEFAULT 0,
      crash_point DECIMAL(10,2) NOT NULL,
      saque_mult DECIMAL(10,2),
      pagamento INTEGER,
      resultado VARCHAR(20) DEFAULT 'perdeu',
      crash_processed BOOLEAN DEFAULT FALSE,
      start_time TIMESTAMP NOT NULL,
      created_at TIMESTAMP DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS depositos (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID REFERENCES usuarios(id),
      session_id VARCHAR(255) UNIQUE NOT NULL,
      valor_centavos INTEGER NOT NULL,
      pts INTEGER NOT NULL,
      status VARCHAR(20) DEFAULT 'pago',
      created_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // Migrations para bancos já existentes
  await pool.query('ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS streak INTEGER DEFAULT 0');
  await pool.query('ALTER TABLE rodadas ADD COLUMN IF NOT EXISTS boost VARCHAR(20)');
  await pool.query('ALTER TABLE rodadas ADD COLUMN IF NOT EXISTS boost_custo INTEGER DEFAULT 0');
  await pool.query('ALTER TABLE rodadas ADD COLUMN IF NOT EXISTS crash_processed BOOLEAN DEFAULT FALSE');
}

module.exports = { pool, initDB };
