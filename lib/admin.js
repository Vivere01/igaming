const { pool } = require('./db');
const { verificarToken } = require('./auth');

// Exige token VÁLIDO de administrador. Retorna o payload ou null.
//
// Aceita DOIS caminhos (o primeiro que passar vence):
//   1. coluna is_admin = TRUE no banco
//   2. e-mail listado na variável de ambiente ADMIN_EMAILS
//      (separados por vírgula, ex.: "ana@x.com, bob@y.com")
//
// Antes de existir, qualquer usuário logado conseguia:
//   PUT /api/admin/usuario  { "userId": "<meu id>", "ajuste": 999999999 }
// ou seja, criar pontos infinitos e aprovar o próprio saque.
async function exigirAdmin(req) {
  const auth = verificarToken(req);
  if (!auth) return null;

  let email = auth.email || '';

  try {
    const r = await pool.query(
      'SELECT is_admin, email FROM usuarios WHERE id = $1',
      [auth.userId]
    );
    if (r.rows.length === 0) return null;
    if (r.rows[0].is_admin) return auth;
    email = r.rows[0].email || email;
  } catch (e) {
    // Sem coluna/tabela ainda: não derruba, tenta pelo caminho 2
    console.error('exigirAdmin:', e.message);
  }

  const permitidos = (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(Boolean);

  if (permitidos.includes(String(email || '').toLowerCase())) return auth;

  return null;
}

module.exports = { exigirAdmin };
