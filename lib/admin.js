const { pool } = require('./db');
const { verificarToken } = require('./auth');

// Exige token VÁLIDO de usuário com is_admin = TRUE.
// Retorna o payload do token ou null (responder 401/403).
//
// Antes disso existia, qualquer usuário logado conseguia:
//   PUT /api/admin/usuario  { "userId": "<meu id>", "ajuste": 999999999 }
// ou seja, criar pontos infinitos e aprovar o próprio saque.
async function exigirAdmin(req) {
  const auth = verificarToken(req);
  if (!auth) return null;

  const r = await pool.query('SELECT is_admin FROM usuarios WHERE id = $1', [auth.userId]);
  if (r.rows.length === 0 || !r.rows[0].is_admin) return null;

  return auth;
}

module.exports = { exigirAdmin };
