const { pool, initDB } = require('../../lib/db');
const { exigirAdmin } = require('../../lib/admin');
const bcrypt = require('bcryptjs');

// ============================================================
//  CRUD COMPLETO DE USUÁRIOS
//  GET    /api/admin/usuario          lista (busca por ?q=)
//  GET    /api/admin/usuario?id=...   detalhe
//  POST   /api/admin/usuario          cria conta
//  PUT    /api/admin/usuario          edita saldo/bônus/senha/admin
//  DELETE /api/admin/usuario?userId=  apaga conta + histórico
//
//  Tudo em uma função: o plano Hobby permite 12 functions e já
//  estamos no limite — não dá pra criar /api/admin/usuario/xxx.
// ============================================================

const COLUNAS_RETORNO = `
  id, email, saldo_pts, saldo_bonus, primeiro_deposito_bonus_aplicado,
  streak, is_admin, created_at
`;

module.exports = async (req, res) => {
  const auth = await exigirAdmin(req);
  if (!auth) return res.status(403).json({ erro: 'Acesso restrito a administradores' });

  await initDB();

  switch (req.method) {
    case 'GET':    return listar(req, res);
    case 'POST':   return criar(req, res);
    case 'PUT':    return atualizar(req, res, auth);
    case 'DELETE': return remover(req, res, auth);
    default:       return res.status(405).json({ erro: 'Método não permitido' });
  }
};

// ---------------- LISTAR ----------------
async function listar(req, res) {
  const id = req.query.id;
  const q = String(req.query.q || '').trim();

  const detalhe = `
    u.id, u.email, u.telefone, u.saldo_pts, u.saldo_bonus, u.primeiro_deposito_bonus_aplicado,
    u.streak, u.is_admin, u.created_at,
    (SELECT COUNT(*) FROM rodadas r2 WHERE r2.user_id = u.id) AS rodadas,
    (SELECT COUNT(*) FROM rodadas r3 WHERE r3.user_id = u.id AND r3.bonus_novato = TRUE) AS rodadas_bonus_novato,
    (SELECT COALESCE(SUM(valor_centavos),0) FROM depositos d
      WHERE d.user_id = u.id AND d.status = 'pago') AS depositado_centavos,
    (SELECT COUNT(*) FROM saques s WHERE s.user_id = u.id) AS saques_total
  `;

  if (id) {
    const r = await pool.query(
      `SELECT ${detalhe} FROM usuarios u WHERE u.id = $1`, [id]
    );
    if (r.rows.length === 0) return res.status(404).json({ erro: 'Usuário não encontrado' });

    // Histórico de depósitos do usuário (exibido no modal "Gerir usuário").
    const deps = await pool.query(
      `SELECT session_id, valor_centavos, pts, status, created_at
         FROM depositos WHERE user_id = $1
        ORDER BY created_at DESC LIMIT 50`,
      [id]
    );
    return res.json({ ...r.rows[0], depositos: deps.rows });
  }

  const r = await pool.query(
    `SELECT ${detalhe}
       FROM usuarios u
      WHERE $1::text = '' OR u.email ILIKE '%' || $1::text || '%'
      ORDER BY u.created_at DESC
      LIMIT 200`,
    [q]
  );

  return res.json({ usuarios: r.rows, total: r.rows.length });
}

// ---------------- CRIAR ----------------
async function criar(req, res) {
  const b = req.body || {};

  const email = String(b.email || '').trim().toLowerCase();
  const senha = String(b.senha || '');
  const saldo = Number(b.saldo);
  const bonus = Number(b.saldoBonus);
  const isAdmin = b.isAdmin === true;

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ erro: 'E-mail inválido' });
  }
  if (senha.length < 6) {
    return res.status(400).json({ erro: 'A senha precisa de pelo menos 6 caracteres' });
  }
  if (!Number.isFinite(saldo) || saldo < 0 || saldo > 100000000) {
    return res.status(400).json({ erro: 'Saldo inválido (0 a 100.000.000 pts)' });
  }
  if (!Number.isFinite(bonus) || bonus < 0 || bonus > 100000000) {
    return res.status(400).json({ erro: 'Bônus inválido (0 a 100.000.000 pts)' });
  }

  try {
    const r = await pool.query(
      `INSERT INTO usuarios (email, senha_hash, saldo_pts, saldo_bonus, is_admin)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING ${COLUNAS_RETORNO}`,
      [email, bcrypt.hashSync(senha, 10), Math.round(saldo), Math.round(bonus), isAdmin]
    );
    return res.status(201).json({ usuario: r.rows[0] });
  } catch (e) {
    // 23505 = unique violation (e-mail já cadastrado)
    if (e.code === '23505') {
      return res.status(409).json({ erro: 'Já existe uma conta com esse e-mail' });
    }
    console.error('criar usuario:', e.message);
    return res.status(500).json({ erro: 'Não foi possível criar o usuário' });
  }
}

// ---------------- ATUALIZAR ----------------
async function atualizar(req, res, auth) {
  const b = req.body || {};
  const userId = b.userId;

  if (!userId) return res.status(400).json({ erro: 'userId obrigatório' });

  // Proteção: ninguém remove a própria permissão de admin (lockout)
  if (userId === auth.userId && b.isAdmin === false) {
    return res.status(400).json({ erro: 'Você não pode remover a própria permissão de admin' });
  }

  const sets = [];
  const vals = [];
  const add = (sql) => { vals.push(sql.valor); sets.push(`${sql.col} ${sql.op} $${vals.length}`); };

  // Saldo absoluto tem precedência sobre o ajuste relativo
  if (b.saldo !== undefined) {
    const n = Number(b.saldo);
    if (!Number.isInteger(n) || n < 0 || n > 100000000) {
      return res.status(400).json({ erro: 'Saldo inválido (inteiro de 0 a 100.000.000)' });
    }
    add({ col: 'saldo_pts', op: '=', valor: n });
  } else if (b.ajuste !== undefined) {
    const n = Number(b.ajuste);
    if (!Number.isInteger(n) || Math.abs(n) > 100000000) {
      return res.status(400).json({ erro: 'Ajuste inválido (inteiro até 100.000.000)' });
    }
    vals.push(n);
    // GREATEST impede saldo negativo
    sets.push(`saldo_pts = GREATEST(0, saldo_pts + $${vals.length})`);
  }

  if (b.saldoBonus !== undefined) {
    const n = Number(b.saldoBonus);
    if (!Number.isInteger(n) || n < 0 || n > 100000000) {
      return res.status(400).json({ erro: 'Bônus inválido (inteiro de 0 a 100.000.000)' });
    }
    add({ col: 'saldo_bonus', op: '=', valor: n });
  }

  if (b.streak !== undefined) {
    const n = Number(b.streak);
    if (!Number.isInteger(n) || n < 0 || n > 100000) {
      return res.status(400).json({ erro: 'Streak inválido' });
    }
    add({ col: 'streak', op: '=', valor: n });
  }

  if (b.isAdmin !== undefined) {
    add({ col: 'is_admin', op: '=', valor: b.isAdmin === true });
  }

  if (b.senha !== undefined && b.senha !== null && b.senha !== '') {
    const senha = String(b.senha);
    if (senha.length < 6) {
      return res.status(400).json({ erro: 'A senha precisa de pelo menos 6 caracteres' });
    }
    add({ col: 'senha_hash', op: '=', valor: bcrypt.hashSync(senha, 10) });
  }

  if (sets.length === 0) {
    return res.status(400).json({ erro: 'Nada para alterar' });
  }

  vals.push(userId);

  try {
    const r = await pool.query(
      `UPDATE usuarios SET ${sets.join(', ')}
        WHERE id = $${vals.length}
        RETURNING ${COLUNAS_RETORNO}`,
      vals
    );
    if (r.rows.length === 0) return res.status(404).json({ erro: 'Usuário não encontrado' });
    return res.json({ usuario: r.rows[0] });
  } catch (e) {
    console.error('atualizar usuario:', e.message);
    return res.status(500).json({ erro: 'Não foi possível salvar as alterações' });
  }
}

// ---------------- EXCLUIR ----------------
async function remover(req, res, auth) {
  const userId = (req.body && req.body.userId) || req.query.userId;
  if (!userId) return res.status(400).json({ erro: 'userId obrigatório' });

  // Proteção: o admin não apaga a própria conta
  if (userId === auth.userId) {
    return res.status(400).json({ erro: 'Você não pode excluir a própria conta' });
  }

  // As tabelas filhas não têm ON DELETE CASCADE — apagamos na ordem
  // inversa dentro de uma transação para não violar as foreign keys.
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const saques = await client.query('DELETE FROM saques WHERE user_id = $1', [userId]);
    const depositos = await client.query('DELETE FROM depositos WHERE user_id = $1', [userId]);
    const rodadas = await client.query('DELETE FROM rodadas WHERE user_id = $1', [userId]);
    const usuario = await client.query(
      `DELETE FROM usuarios WHERE id = $1 RETURNING id, email`, [userId]
    );

    if (usuario.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ erro: 'Usuário não encontrado' });
    }

    await client.query('COMMIT');

    return res.json({
      ok: true,
      usuario: usuario.rows[0],
      apagado: {
        rodadas: rodadas.rowCount,
        depositos: depositos.rowCount,
        saques: saques.rowCount
      }
    });
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    // 22P02 = uuid malformado
    if (e.code === '22P02') return res.status(400).json({ erro: 'Id inválido' });
    console.error('excluir usuario:', e.message);
    return res.status(500).json({ erro: 'Não foi possível excluir o usuário' });
  } finally {
    client.release();
  }
}
