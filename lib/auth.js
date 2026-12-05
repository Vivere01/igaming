const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET || 'igaming-secret-2026';

function gerarToken(usuario) {
  return jwt.sign(
    { userId: usuario.id, email: usuario.email },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
}

function verificarToken(req) {
  const auth = req.headers.authorization;
  if (!auth) return null;
  try {
    return jwt.verify(auth.replace('Bearer ', ''), JWT_SECRET);
  } catch {
    return null;
  }
}

module.exports = { gerarToken, verificarToken, JWT_SECRET };
