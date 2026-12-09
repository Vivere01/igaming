const { pool, initDB } = require('../../lib/db');
const { gerarToken } = require('../../lib/auth');
const { carregarTeto } = require('../../lib/config');
const { normalizarAtribuicao } = require('../../lib/tiktok');
const { normalizarAtribuicaoMeta } = require('../../lib/meta');
const bcrypt = require('bcryptjs');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ erro: 'Método não permitido' });

  await initDB();
  const entrada = req.body || {};
  const email = String(entrada.email || '').trim().toLowerCase();
  const senha = String(entrada.senha || '');

  if (!email || !senha) return res.status(400).json({ erro: 'Email e senha obrigatórios' });
  if (!/^[^\s@<>\"']+@[^\s@<>\"']+\.[^\s@<>\"']+$/.test(email)) {
    return res.status(400).json({ erro: 'Informe um e-mail válido' });
  }
  if (senha.length < 6) return res.status(400).json({ erro: 'Senha mínima de 6 caracteres' });

  const existe = await pool.query('SELECT id FROM usuarios WHERE LOWER(email) = $1', [email]);
  if (existe.rows.length > 0) return res.status(409).json({ erro: 'Email já cadastrado' });

  // Bônus de boas-vindas configurável no painel (padrão: R$ 20,00 = 2.000 pts).
  // Ele entra como saldo_bonus: jogável desde o primeiro clique, mas não sacável.
  let bonusBoasVindas = 2000;
  try {
    const { config } = await carregarTeto();
    if (config && config.bonus) {
      bonusBoasVindas = config.bonus.ativo ? config.bonus.boasVindasPts : 0;
    }
  } catch (e) {
    console.error('config bonus cadastro:', e.message);
  }

  // Atribuição de campanha (TikTok ttclid/ttp + UTMs): first-touch guardado
  // pelo navegador e enviado no cadastro. É o que amarra o depósito futuro
  // ao clique do anúncio, mesmo dias depois.
  const atrib = normalizarAtribuicao(entrada.atribuicao || entrada.tiktok);
  // Mesmo objeto carrega a atribuição do Meta (fbclid/fbp/fbc).
  const atribMeta = normalizarAtribuicaoMeta(entrada.atribuicao || entrada.meta);
  const temAtribuicao = !!(atrib.ttclid || atrib.ttp || atribMeta.fbclid ||
    atribMeta.fbp || atrib.utm_source || atrib.utm_medium || atrib.utm_campaign);

  // Telefone: obrigatório no formulário do site, mas aceito ausente em
  // cadastros legados/panel administrativo. Normaliza para E.164 com 55
  // (aceita "11 98765-4321" ou "5511987654321") e guarda só dígitos —
  // nunca caracteres fora disso (XSS/travamento).
  const telefoneDigitos = String(entrada.telefone || '').replace(/\D/g, '');
  let telefone = null;
  if (entrada.telefone) {
    const completo = /^55\d{10,11}$/.test(telefoneDigitos)
      ? telefoneDigitos
      : (/^\d{10,11}$/.test(telefoneDigitos) ? '55' + telefoneDigitos : '');
    if (completo) telefone = completo;
    else return res.status(400).json({ erro: 'Telefone inválido (informe DDD + número)' });
  }

  const senhaHash = bcrypt.hashSync(senha, 10);
  const result = await pool.query(
    `INSERT INTO usuarios
       (email, senha_hash, saldo_pts, saldo_bonus,
        tiktok_ttclid, tiktok_ttp, meta_fbclid, meta_fbp, telefone,
        utm_source, utm_medium, utm_campaign, atribuicao_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, CASE WHEN $13 THEN NOW() END)
     RETURNING id, email, saldo_pts, saldo_bonus, primeiro_deposito_bonus_aplicado`,
    [email, senhaHash, bonusBoasVindas, bonusBoasVindas,
     atrib.ttclid || null, atrib.ttp || null,
     atribMeta.fbclid || null, atribMeta.fbp || null, telefone,
     atrib.utm_source || null, atrib.utm_medium || null, atrib.utm_campaign || null,
     temAtribuicao]
  );

  const usuario = result.rows[0];
  const token = gerarToken(usuario);

  res.json({
    token,
    usuario: {
      id: usuario.id,
      email: usuario.email,
      saldoPts: usuario.saldo_pts,
      saldoBonus: usuario.saldo_bonus,
      saldoSacavel: Math.max(0, usuario.saldo_pts - usuario.saldo_bonus),
      bonusBoasVindas,
      primeiroDepositoBonusAplicado: !!usuario.primeiro_deposito_bonus_aplicado
    }
  });
};
