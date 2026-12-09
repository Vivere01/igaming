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
      saldo_pts INTEGER DEFAULT 2000,
      saldo_bonus INTEGER DEFAULT 2000,
      primeiro_deposito_bonus_aplicado BOOLEAN DEFAULT FALSE,
      tiktok_ttclid VARCHAR(255),
      tiktok_ttp VARCHAR(255),
      meta_fbclid VARCHAR(255),
      meta_fbp VARCHAR(255),
      telefone VARCHAR(20),
      utm_source VARCHAR(120),
      utm_medium VARCHAR(120),
      utm_campaign VARCHAR(255),
      atribuicao_at TIMESTAMP,
      streak INTEGER DEFAULT 0,
      is_admin BOOLEAN DEFAULT FALSE,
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
      bonus_novato BOOLEAN DEFAULT FALSE,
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

  await pool.query(`
    CREATE TABLE IF NOT EXISTS saques (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID REFERENCES usuarios(id),
      valor_pts INTEGER NOT NULL,
      valor_centavos INTEGER NOT NULL,
      chave_pix VARCHAR(255) NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'pendente',
      processed_by VARCHAR(255),
      processed_at TIMESTAMP,
      created_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // Só 1 saque pendente por usuário (impede drenar o mesmo saldo várias vezes)
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS saques_pendente_unico
      ON saques(user_id) WHERE status = 'pendente'
  `);

  // Outbox de eventos do TikTok (Events API): o evento de compra é gravado
  // na MESMA transação que credita o depósito. Se a API do TikTok estiver
  // fora do ar ou sem token, o registro fica pendente para reenvio — o
  // depósito nunca depende da propaganda.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS tiktok_eventos (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      evento VARCHAR(50) NOT NULL,
      event_id VARCHAR(255) UNIQUE NOT NULL,
      user_id UUID REFERENCES usuarios(id) ON DELETE CASCADE,
      session_id VARCHAR(255),
      valor_centavos INTEGER NOT NULL DEFAULT 0,
      moeda VARCHAR(10) NOT NULL DEFAULT 'BRL',
      ttclid VARCHAR(255),
      ttp VARCHAR(255),
      status VARCHAR(30) NOT NULL DEFAULT 'pendente',
      erro TEXT,
      created_at TIMESTAMP DEFAULT NOW(),
      sent_at TIMESTAMP
    );
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS tiktok_eventos_pendentes_idx
      ON tiktok_eventos(status, created_at);
  `);

  // Outbox de eventos do Meta (Conversions API): mesmo desenho do
  // TikTok — evento gravado na MESMA transação do crédito e enviado
  // depois; sem token, fica pendente até a variável ser configurada.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS meta_eventos (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      evento VARCHAR(50) NOT NULL,
      event_id VARCHAR(255) UNIQUE NOT NULL,
      user_id UUID REFERENCES usuarios(id) ON DELETE CASCADE,
      session_id VARCHAR(255),
      valor_centavos INTEGER NOT NULL DEFAULT 0,
      moeda VARCHAR(10) NOT NULL DEFAULT 'BRL',
      fbclid VARCHAR(255),
      fbp VARCHAR(255),
      fbc VARCHAR(255),
      status VARCHAR(30) NOT NULL DEFAULT 'pendente',
      erro TEXT,
      created_at TIMESTAMP DEFAULT NOW(),
      sent_at TIMESTAMP
    );
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS meta_eventos_pendentes_idx
      ON meta_eventos(status, created_at);
  `);

  // Configurações do painel (probabilidades / teto de multiplicador)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS config (
      chave TEXT PRIMARY KEY,
      valor JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // Migrations para bancos já existentes
  await pool.query('ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS streak INTEGER DEFAULT 0');
  await pool.query('ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS is_admin BOOLEAN DEFAULT FALSE');
  await pool.query('ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS saldo_bonus INTEGER DEFAULT 2000');
  await pool.query('ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS primeiro_deposito_bonus_aplicado BOOLEAN DEFAULT FALSE');
  await pool.query('ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS tiktok_ttclid VARCHAR(255)');
  await pool.query('ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS tiktok_ttp VARCHAR(255)');
  await pool.query('ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS meta_fbclid VARCHAR(255)');
  await pool.query('ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS meta_fbp VARCHAR(255)');
  await pool.query('ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS telefone VARCHAR(20)');
  await pool.query('ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS utm_source VARCHAR(120)');
  await pool.query('ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS utm_medium VARCHAR(120)');
  await pool.query('ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS utm_campaign VARCHAR(255)');
  await pool.query('ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS atribuicao_at TIMESTAMP');
  await pool.query('ALTER TABLE rodadas ADD COLUMN IF NOT EXISTS bonus_novato BOOLEAN DEFAULT FALSE');
  await pool.query('ALTER TABLE rodadas ADD COLUMN IF NOT EXISTS boost VARCHAR(20)');
  await pool.query('ALTER TABLE rodadas ADD COLUMN IF NOT EXISTS boost_custo INTEGER DEFAULT 0');
  await pool.query('ALTER TABLE rodadas ADD COLUMN IF NOT EXISTS crash_processed BOOLEAN DEFAULT FALSE');
}

module.exports = { pool, initDB };
