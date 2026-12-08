const jwt = require('jsonwebtoken');

// Sem fallback: um segredo fixo no código permitiria forjar token de
// qualquer usuário (e de admin) só de ler o repositório.
const JWT_SECRET = process.env.JWT_SECRET || null;

if (!JWT_SECRET) {
  console.error('[auth] JWT_SECRET não definido — login e sessões vão falhar até ser configurado.');
}

function gerarToken(usuario) {
  if (!JWT_SECRET) throw new Error('JWT_SECRET não configurado');
  return jwt.sign(
    { userId: usuario.id, email: usuario.email },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
}

function verificarToken(req) {
  if (!JWT_SECRET) return null;
  const auth = req.headers.authorization;
  if (!auth) return null;
  try {
    return jwt.verify(auth.replace('Bearer ', ''), JWT_SECRET);
  } catch {
    return null;
  }
}

module.exports = { gerarToken, verificarToken, JWT_SECRET };
