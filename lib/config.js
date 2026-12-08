const { pool } = require('./db');

// ============================================================
//  CONTROLE DE PROBABILIDADES (teto de multiplicador)
// ============================================================
// O painel define até quanto multiplicador pode ser liberado.
// O teto é aplicado no momento de GERAR o crash point, então
// nunca existe rodada acima do valor configurado.
//
// Regras são resolvidas contra o CAIXA (soma dos depósitos):
//   caixa >= 5000 reais  -> teto 2.00
//   caso contrário       -> teto padrão (ex.: 1.20)
// ============================================================

const CHAVE = 'probabilidades';
const CACHE_MS = 10000;   // 10s: mudança no painel vale em até 10s

const PADRAO = {
  ativo: true,
  tetoPadrao: 0,     // 0 = sem teto
  regras: [],        // [{ caixaMinimoReais, teto }] em ordem crescente
  bonus: {
    ativo: true,
    boasVindasPts: 2000,          // R$ 20,00 ao criar a conta (100 pts = R$ 1)
    primeiroDepositoPct: 100,     // 100% sobre o valor do primeiro depósito
    novato: {
      ativo: true,
      rodadas: 12,                // primeiras rodadas com bônus ainda disponível
      multiplicadorMinimo: 1.80,  // piso favorecido da "experiência novato"
      multiplicadorMaximo: 3.00   // teto dessa experiência
    }
  }
};

let cache = { valor: null, caixa: 0, quando: 0 };

// Teto mínimo faz sentido: abaixo de 1.01 a rodada não sobe nem1%.
const TETO_MINIMO = 1.01;

function numeroLimitado(valor, padrao, minimo, maximo, inteiro) {
  const n = Number(valor);
  if (!Number.isFinite(n)) return padrao;
  const ajustado = inteiro ? Math.round(n) : n;
  return Math.min(maximo, Math.max(minimo, ajustado));
}

function normalizarBonus(raw) {
  const b = raw && typeof raw === 'object' ? raw : {};
  const n = b.novato && typeof b.novato === 'object' ? b.novato : {};
  const minimo = numeroLimitado(
    n.multiplicadorMinimo, PADRAO.bonus.novato.multiplicadorMinimo, TETO_MINIMO, 50, false
  );
  const maximo = numeroLimitado(
    n.multiplicadorMaximo, PADRAO.bonus.novato.multiplicadorMaximo, minimo, 50, false
  );

  return {
    ativo: b.ativo !== false,
    boasVindasPts: numeroLimitado(b.boasVindasPts, PADRAO.bonus.boasVindasPts, 0, 1000000, true),
    primeiroDepositoPct: numeroLimitado(
      b.primeiroDepositoPct, PADRAO.bonus.primeiroDepositoPct, 0, 500, false
    ),
    novato: {
      ativo: n.ativo !== false,
      rodadas: numeroLimitado(n.rodadas, PADRAO.bonus.novato.rodadas, 0, 100, true),
      multiplicadorMinimo: parseFloat(minimo.toFixed(2)),
      multiplicadorMaximo: parseFloat(maximo.toFixed(2))
    }
  };
}

function normalizar(raw) {
  const d = raw && typeof raw === 'object' ? raw : {};

  const tetoPadrao = Number(d.tetoPadrao);
  const regras = (Array.isArray(d.regras) ? d.regras : [])
    .map(r => ({
      caixaMinimoReais: Math.max(0, Number(r.caixaMinimoReais) || 0),
      teto: Number(r.teto) || 0
    }))
    .filter(r => r.teto >= TETO_MINIMO)
    .sort((a, b) => a.caixaMinimoReais - b.caixaMinimoReais);

  return {
    ativo: d.ativo !== false,
    tetoPadrao: tetoPadrao >= TETO_MINIMO ? parseFloat(tetoPadrao.toFixed(2)) : 0,
    regras,
    bonus: normalizarBonus(d.bonus)
  };
}

// Escolhe o teto: a última regra cujo limiar foi atingido vence.
function resolverTeto(config, caixaReais) {
  if (!config || !config.ativo) return 0;
  let teto = config.tetoPadrao;
  for (const r of config.regras) {
    if (caixaReais >= r.caixaMinimoReais) teto = r.teto;
  }
  return teto;
}

// Lê config + caixa (com cache — chamado a cada rodada)
async function carregarTeto() {
  const agora = Date.now();
  if (cache.valor && agora - cache.quando < CACHE_MS) {
    return {
      teto: resolverTeto(cache.valor, cache.caixa),
      caixa: cache.caixa,
      config: cache.valor
    };
  }

  let config = PADRAO;
  let caixa = 0;

  try {
    const [c, d] = await Promise.all([
      pool.query('SELECT valor FROM config WHERE chave = $1', [CHAVE]),
      pool.query(`SELECT COALESCE(SUM(valor_centavos), 0) AS total
                    FROM depositos WHERE status = 'pago'`)
    ]);
    if (c.rows.length) config = normalizar(c.rows[0].valor);
    caixa = Math.round(Number(d.rows[0].total) / 100);
  } catch (e) {
    // Sem tabela/config ainda: cai no padrão em vez de travar as rodadas
    console.error('carregar config:', e.message);
  }

  cache = { valor: config, caixa, quando: agora };

  return { teto: resolverTeto(config, caixa), caixa, config };
}

async function salvarConfig(raw) {
  const config = normalizar(raw);

  await pool.query(
    `INSERT INTO config (chave, valor, updated_at)
     VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (chave) DO UPDATE SET valor = $2::jsonb, updated_at = NOW()`,
    [CHAVE, JSON.stringify(config)]
  );

  cache = { valor: null, caixa: 0, quando: 0 };   // invalida o cache
  return config;
}

// Alias legível para os endpoints que só precisam da configuração completa
// (bônus de cadastro, primeiro depósito e experiência do novato).
const carregarConfiguracao = carregarTeto;

module.exports = { carregarTeto, carregarConfiguracao, salvarConfig, resolverTeto, normalizar, normalizarBonus, TETO_MINIMO, PADRAO };
