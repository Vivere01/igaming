const crypto = require('crypto');

// Distribuição enviesada - RTP ~95%
function gerarCrashPoint() {
  const r = Math.random();
  if (r < 0.55) return parseFloat((1.00 + Math.random() * 0.49).toFixed(2));
  if (r < 0.85) return parseFloat((1.50 + Math.random() * 1.49).toFixed(2));
  if (r < 0.97) return parseFloat((3.00 + Math.random() * 6.99).toFixed(2));
  return parseFloat((10.00 + Math.random() * 40.00).toFixed(2));
}

// Calcula multiplicador atual baseado no tempo decorrido
function calcularMult(startTime, crashPoint) {
  const elapsed = Date.now() - new Date(startTime).getTime();
  const segundos = Math.max(0, elapsed / 1000);
  let mult = 1 + 0.06 * segundos + 0.01 * segundos * segundos;
  if (mult > crashPoint) mult = crashPoint;
  return parseFloat(mult.toFixed(2));
}

function gerarSeedHash(serverSeed, clientSeed, nonce) {
  return crypto.createHmac('sha256', serverSeed)
    .update(`${clientSeed}:${nonce}`)
    .digest('hex');
}

module.exports = { gerarCrashPoint, calcularMult, gerarSeedHash };
