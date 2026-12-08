const crypto = require('crypto');

// Distribuição enviesada - RTP ~95%
function gerarBruto() {
  const r = Math.random();
  if (r < 0.55) return parseFloat((1.00 + Math.random() * 0.49).toFixed(2));
  if (r < 0.85) return parseFloat((1.50 + Math.random() * 1.49).toFixed(2));
  if (r < 0.97) return parseFloat((3.00 + Math.random() * 6.99).toFixed(2));
  return parseFloat((10.00 + Math.random() * 40.00).toFixed(2));
}

// Gera o crash point da rodada, respeitando o teto definido no painel.
//
//   teto = 0        -> sem limite (comportamento original)
//   teto = 1.20     -> a rodada NUNCA passa de 1.20x
//
// Quando a sorte excede o teto, o valor é remapeado para dentro de
// [1.00, teto]. O jogador nunca vê o valor original — ele só existe
// antes do teto ser aplicado.
function gerarCrashPoint(teto) {
  const bruto = gerarBruto();

  if (!teto || teto < 1.01) return bruto;
  if (bruto <= teto) return bruto;

  const valor = 1 + Math.random() * (teto - 1);
  return parseFloat(Math.min(valor, teto).toFixed(2));
}

// Crash point favorecido para quem ainda não depositou e está usando o
// bônus de boas-vindas. O admin controla piso/teto e quantas rodadas recebem
// esse tratamento. O valor continua secreto no servidor (nunca vai ao cliente).
function gerarCrashNovato(novato) {
  const cfg = novato && typeof novato === 'object' ? novato : {};
  let minimo = Number(cfg.multiplicadorMinimo);
  let maximo = Number(cfg.multiplicadorMaximo);
  if (!Number.isFinite(minimo)) minimo = 1.80;
  if (!Number.isFinite(maximo)) maximo = 3.00;
  minimo = Math.min(50, Math.max(1.01, minimo));
  maximo = Math.min(50, Math.max(minimo, maximo));

  const valor = minimo + Math.random() * (maximo - minimo);
  return parseFloat(Math.min(maximo, valor).toFixed(2));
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

module.exports = { gerarCrashPoint, gerarCrashNovato, gerarBruto, calcularMult, gerarSeedHash };
