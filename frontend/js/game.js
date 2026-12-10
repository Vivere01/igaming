/* =========================
   SAQUE NO TEMPO - Boost Cards + Streak
   ========================= */

let token = localStorage.getItem('token') || null;
let saldo = 0;
let saldoBonus = 0;
let temDeposito = false;
let primeiroDepositoBonusAplicado = false;
let bonusPrimeiroDepositoPct = 100;
let aposta = 500;             // em pts (100 pts = R$ 1,00) — default R$ 5,00

// ===== MOEDA =====
// Por baixo dos panos o saldo continua em "pts" (100 pts = R$ 1,00),
// mas o jogador só vê reais: TODO valor exibido passa por brl().
function brl(pts) {
  const n = Number(pts) || 0;
  const s = Math.abs(n / 100).toLocaleString('pt-BR', {
    minimumFractionDigits: 2, maximumFractionDigits: 2
  });
  return (n < 0 ? '-R$ ' : 'R$ ') + s;
}

// Lê um valor digitado em reais e devolve em pts.
// Aceita "5", "5,50", "5.50" (decimal) e "1.000" (milhar).
function reaisParaPts(texto) {
  let s = String(texto ?? '').trim().replace(/\s/g, '');
  if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const reais = parseFloat(s);
  return isFinite(reais) && reais > 0 ? Math.round(reais * 100) : 0;
}

// Lê um input em reais e devolve o número (para validação de limites).
function lerReais(texto) {
  return reaisParaPts(texto) / 100;
}
let rodadaAtiva = false;
let rodadaId = null;
let multiplicadorAtual = 1.00;
let crashPoint = 0;
let tabMode = 'login';
let minhaAposta = 0;
let jaApostou = false;
let saqueAutomatico = 0;
let userEmail = '';
let userId = '';
let minhaStreak = 0;
let minhaBoost = null;       // carta selecionada
let cartasRodada = [];       // 3 cartas sorteadas

const $ = id => document.getElementById(id);
const elAuthScreen = $('authScreen');
const elGameScreen = $('gameScreen');
const elSaldo = $('saldo');
const elMultiplicador = $('multiplicador');
const elSubLabel = $('sub-label');
const elBtnSacar = $('btnSacar');
const elBtnIniciar = $('btnIniciar');
const elInputAposta = $('inputAposta');
const elHistorico = $('historico');
const elCanvas = $('chart');
const elAuthErro = $('authErro');
const elBtnAuth = $('btnAuth');
const elCountdown = $('countdown');
const elAutoCashout = $('autoCashout');
const elLiveFeed = $('liveFeed');
const elCardsSection = $('cardsSection');
const elCardsRow = $('cardsRow');
const elCardsCost = $('cardsCost');
const elStreakBadge = $('streakBadge');
const elStreakNum = $('streakNum');
const elStreakFill = $('streakFill');
const ctx = elCanvas.getContext('2d');

let vooInicioMs = 0;
let ultimoPollStatus = 0;
let pollCrashEmAndamento = false;

let pontosGrafico = [1.00];
let maxYRef = 1.00;
let roundTimer = null;
let countdownInterval = null;
let liveInterval = null;

const TEMPO_BETTING = 5000;
let faseAtual = 'betting';

// ===== TIKTOK PIXEL (aquisição) =====
// O script do pixel fica no <head> (index.html) e já dispara o pageview.
// Aqui só nomeamos os eventos de funil. Se um bloqueador derrubar o pixel,
// esta função vira no-op e nunca quebra o jogo.
let compraTikTokRastreada = '';
function rastrearTikTok(evento, params) {
  try {
    if (window.ttq && typeof window.ttq.track === 'function') {
      window.ttq.track(evento, params || {});
    }
  } catch (e) { /* analytics nunca pode quebrar o fluxo */ }
}

// ===== META PIXEL (aquisição) =====
// Mesmo desenho do TikTok: script no <head>, aqui só disparamos os
// eventos de funil. Sem pixel (ou bloqueador), vira no-op.
// Terceiro parâmetro carrega { eventID } para deduplicar com a
// Conversions API server-side ("purchase_<session_id>").
let compraMetaRastreada = '';
function rastrearMeta(evento, params, opcoes) {
  try {
    if (typeof window.fbq === 'function') {
      if (opcoes) window.fbq('track', evento, params || {}, opcoes);
      else window.fbq('track', evento, params || {});
    }
  } catch (e) { /* analytics nunca pode quebrar o fluxo */ }
}

const CHAVE_ATRIBUICAO_TIKTOK = 'saque_tiktok_atribuicao';

function lerCookieTikTok(nome) {
  try {
    const m = document.cookie.match(new RegExp('(?:^|; )' + nome + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : '';
  } catch (e) { return ''; }
}

function lerAtribuicaoTikTok() {
  try { return JSON.parse(localStorage.getItem(CHAVE_ATRIBUICAO_TIKTOK) || 'null'); }
  catch (e) { return null; }
}

// First-touch: guarda ttclid/UTMs da primeira campanha que trouxe o usuário.
// O servidor usa isso para amarrar o depósito ao clique do anúncio depois.
function capturarAtribuicaoTikTok() {
  try {
    const params = new URLSearchParams(window.location.search);
    const cookieTtp = lerCookieTikTok('_ttp');
    const fbclidParam = params.get('fbclid') || lerCookieTikTok('fbclid') || '';
    const fbcSalvo = lerCookieTikTok('_fbc');
    const fbpSalvo = lerCookieTikTok('_fbp');
    const atual = {
      ttclid: params.get('ttclid') || lerCookieTikTok('ttclid') || '',
      ttp: cookieTtp || params.get('ttp') || '',
      fbclid: fbclidParam,
      fbp: fbpSalvo,
      // _fbc não é setado pelo pixel por padrão: montamos no padrão da
      // Meta a partir do fbclid quando o cookie não existe.
      fbc: fbcSalvo || (fbclidParam ? 'fb.1.' + Date.now() + '.' + fbclidParam : ''),
      utm_source: params.get('utm_source') || '',
      utm_medium: params.get('utm_medium') || '',
      utm_campaign: params.get('utm_campaign') || ''
    };
    const salvo = lerAtribuicaoTikTok() || {};
    const jaTemClique = !!(salvo.ttclid || salvo.fbclid);
    const merged = { ...salvo };
    for (const [k, v] of Object.entries(atual)) {
      const firstTouch = (k === 'ttclid' || k === 'ttp' || k === 'fbclid' || k === 'fbp');
      if (v && (!merged[k] || (!jaTemClique && firstTouch))) {
        merged[k] = v;
      }
    }
    if (Object.keys(merged).some(k => merged[k])) {
      if (!merged.capturadaEm) merged.capturadaEm = new Date().toISOString();
      localStorage.setItem(CHAVE_ATRIBUICAO_TIKTOK, JSON.stringify(merged));
    }
    return lerAtribuicaoTikTok();
  } catch (e) { return null; }
}

// ===== CATÁLOGO DE CARTAS =====
const CATALOGO = {
  escudo: {
    emoji: '🛡️', nome: 'ESCUDO',
    desc: 'Crash? Devolve 50% da aposta',
    cor: '#4da3ff'
  },
  fogo: {
    emoji: '🔥', nome: 'FOGO',
    desc: 'Saque ≥ 2.00x paga DOBRO',
    cor: '#ff6b35'
  },
  sorte: {
    emoji: '🍀', nome: 'SORTE',
    desc: '+30% em qualquer saque',
    cor: '#00ff88'
  },
  diamante: {
    emoji: '💎', nome: 'DIAMANTE',
    desc: 'Saque ≥ 3.00x paga +50%',
    cor: '#c77dff'
  },
  raio: {
    emoji: '⚡', nome: 'RAIO',
    desc: 'Streak não zera na derrota',
    cor: '#ffe600'
  }
};

// ===== NOMES SIMULADOS =====
const NOMES = ['João S.','Maria P.','Carlos M.','Ana L.','Rafael T.','Fernanda R.','Pedro H.','Juliana C.','Lucas M.','Beatriz F.','Gustavo A.','Larissa B.','Felipe D.','Camila N.','Thiago R.','Patrícia G.','Diego V.','Amanda W.','Bruno K.','Sofia L.','Marcos P.','Isabela T.','Ricardo O.','Vanessa Q.','Eduardo J.','Renata Z.','Fábio X.','Carolina Y.','Anderson E.','Priscila U.'];

function nomeAleatorio() {
  return NOMES[Math.floor(Math.random() * NOMES.length)];
}

// ===== API =====
async function api(endpoint, method = 'GET', body = null) {
  const opts = { method, headers: { 'Content-Type': 'application/json' } };
  if (token) opts.headers['Authorization'] = `Bearer ${token}`;
  if (body) opts.body = JSON.stringify(body);
  const resp = await fetch(`/api/${endpoint}`, opts);
  const data = await resp.json();
  if (!resp.ok) throw new Error(data.erro || 'Erro');
  return data;
}

// ===== AUTH =====
function mudarTab(tab) {
  tabMode = tab;
  // Ativa pela aba (não por event.target — quebra em chamada programática).
  const abas = document.querySelectorAll('.auth-tab');
  abas.forEach(t => t.classList.remove('active'));
  if (abas[tab === 'login' ? 0 : 1]) abas[tab === 'login' ? 0 : 1].classList.add('active');
  elBtnAuth.textContent = tab === 'login' ? 'ENTRAR' : 'CRIAR CONTA';
  elAuthErro.textContent = '';
  // Campo de telefone só existe no cadastro (não aparece no login).
  const elTel = $('authTelefone');
  elTel.style.display = tab === 'cadastro' ? '' : 'none';
  if (tab === 'login') elTel.value = '';
}

// Normaliza telefone brasileiro para o padrão usado no banco e no hash
// da Meta (E.164 sem '+'): dígitos apenas, sempre com 55 na frente.
function normalizarTelefone(valor) {
  const digitos = String(valor || '').replace(/\D/g, '');
  if (digitos.length >= 12 && digitos.startsWith('55')) return digitos;
  if (digitos.length === 10 || digitos.length === 11) return '55' + digitos;
  return '';
}

async function fazerAuth() {
  const email = $('authEmail').value;
  const senha = $('authSenha').value;
  if (!email || !senha) { elAuthErro.textContent = 'Preencha todos os campos'; return; }

  // Telefone: obrigatório no cadastro (opcional no login).
  let telefone = '';
  if (tabMode === 'cadastro') {
    telefone = normalizarTelefone($('authTelefone').value);
    if (!telefone) {
      elAuthErro.textContent = 'Informe um telefone válido (DDD + número)';
      return;
    }
  }

  // Clique do usuário = desbloqueio de áudio (exigência dos navegadores)
  Som.desbloquear();

  elBtnAuth.disabled = true;
  elBtnAuth.textContent = '...';
  try {
    const endpoint = tabMode === 'login' ? 'auth/login' : 'auth/cadastro';
    const data = await api(endpoint, 'POST', {
      email, senha,
      ...(telefone ? { telefone } : {}),
      atribuicao: tabMode === 'cadastro' ? capturarAtribuicaoTikTok() : undefined
    });
    token = data.token;
    userEmail = data.usuario.email;
    userId = data.usuario.id;
    localStorage.setItem('token', token);
    aplicarSaldos(data.usuario);
    minhaStreak = data.usuario.streak || 0;
    atualizarSaldo();
    atualizarStreak();
    if (tabMode === 'cadastro') {
      rastrearTikTok('CompleteRegistration', {
        content_name: 'Saque no Tempo',
        content_id: 'cadastro',
        content_type: 'product',
        description: 'Conta criada com bônus de boas-vindas'
      });
      rastrearMeta('CompleteRegistration', {
        content_name: 'Saque no Tempo',
        content_id: 'cadastro',
        content_type: 'product',
        description: 'Conta criada com bônus de boas-vindas'
      });
    }
    entrarNoJogo();
  } catch (e) {
    elAuthErro.textContent = e.message;
  } finally {
    elBtnAuth.disabled = false;
    elBtnAuth.textContent = tabMode === 'login' ? 'ENTRAR' : 'CRIAR CONTA';
  }
}

function entrarNoJogo() {
  rastrearTikTok('ViewContent', {
    content_name: 'Saque no Tempo',
    content_id: 'jogo',
    content_type: 'product',
    description: 'Entrou no jogo'
  });
  rastrearMeta('ViewContent', {
    content_name: 'Saque no Tempo',
    content_id: 'jogo',
    content_type: 'product',
    description: 'Entrou no jogo'
  });
  elAuthScreen.style.display = 'none';
  elGameScreen.style.display = 'flex';
  resizeCanvas();
  iniciarCicloRodadas();
  iniciarLiveFeed();
  Som.liberar();              // marca que entrou no jogo; áudio destrava no 1º toque
}

function sair() {
  token = null;
  localStorage.removeItem('token');
  clearInterval(roundTimer);
  clearInterval(countdownInterval);
  clearInterval(liveInterval);
  clearInterval(watchdogTimer);
  Som.pararMusica();
  elAuthScreen.style.display = 'flex';
  elGameScreen.style.display = 'none';
  $('modalConta').style.display = 'none';
}

async function init() {
  if (token) {
    try {
      const data = await api('saldo');
      aplicarSaldos(data);
      userEmail = data.email || '';
      userId = data.id || '';
      minhaStreak = data.streak || 0;
      atualizarSaldo();
      atualizarStreak();
      entrarNoJogo();
    } catch {
      sair();
    }
  }
}

// ===== STREAK =====
function atualizarStreak() {
  if (minhaStreak > 0) {
    elStreakBadge.style.display = 'flex';
    elStreakNum.textContent = minhaStreak;
    // Progresso até o bônus máximo (5 = +50%)
    const pct = Math.min(minhaStreak, 5) / 5 * 100;
    elStreakFill.style.width = pct + '%';
    elStreakBadge.classList.toggle('max', minhaStreak >= 5);
  } else {
    elStreakBadge.style.display = 'none';
    elStreakBadge.classList.remove('max');
  }
  if ($('contaStreak')) $('contaStreak').textContent = minhaStreak;
}

// ===== CONTA =====
function abrirConta() {
  $('contaEmail').textContent = userEmail || 'usuário';
  $('contaSaldo').textContent = brl(saldo);
  $('contaBonus').textContent = brl(saldoBonus);
  $('contaSacavel').textContent = brl(Math.max(0, saldo - saldoBonus));
  $('contaStreak').textContent = minhaStreak;
  $('contaId').textContent = userId || '-';
  $('modalConta').style.display = 'flex';
}
function fecharConta() { $('modalConta').style.display = 'none'; }

// ===== SOM =====
function alternarSom() {
  const mudo = Som.alternarMute();
  const btn = $('btnSom');
  if (btn) btn.textContent = mudo ? '🔇' : '🔊';
}
// Estado inicial do botão
document.addEventListener('DOMContentLoaded', () => {
  const btn = $('btnSom');
  if (btn) btn.textContent = Som.mutado ? '🔇' : '🔊';
});

// ===== HISTÓRICO AO VIVO =====
function iniciarLiveFeed() {
  clearInterval(liveInterval);
  for (let i = 0; i < 8; i++) adicionarLiveItem(true);
  liveInterval = setInterval(() => adicionarLiveItem(false), 2000 + Math.random() * 2000);
}

function adicionarLiveItem(instant) {
  const nome = nomeAleatorio();
  // Aposta fake do feed em R$ (100, 200, 500, 1k, 2k, 5k, 10k pts)
  const apostaVal = [100, 200, 500, 1000, 2000, 5000, 10000][Math.floor(Math.random() * 7)];
  const ganhou = Math.random() > 0.4;
  const mult = ganhou ? (1.1 + Math.random() * 8).toFixed(2) : (1.0 + Math.random() * 0.5).toFixed(2);
  const pts = ganhou ? Math.floor(apostaVal * parseFloat(mult)) : 0;
  const boostKeys = Object.keys(CATALOGO);
  const boost = Math.random() > 0.55 ? CATALOGO[boostKeys[Math.floor(Math.random() * boostKeys.length)]] : null;

  const item = document.createElement('div');
  item.className = `live-item ${ganhou ? 'win' : 'loss'}`;
  item.innerHTML = `
    <div>
      <div class="user-name">${nome}</div>
      <div class="bet-val">${brl(apostaVal)}</div>
      ${boost ? `<div class="live-boost">${boost.emoji} ${boost.nome}</div>` : ''}
    </div>
    <div style="text-align:right">
      <div class="multi-val">${mult}x</div>
      <div class="pts">${ganhou ? '+' + brl(pts) : '-' + brl(apostaVal)}</div>
    </div>
  `;

  if (instant) elLiveFeed.appendChild(item);
  else elLiveFeed.prepend(item);

  while (elLiveFeed.children.length > 30) elLiveFeed.removeChild(elLiveFeed.lastChild);
}

// ===== CARTAS =====
function sortearCartas() {
  const chaves = Object.keys(CATALOGO);
  const embaralhado = chaves.sort(() => Math.random() - 0.5);
  return embaralhado.slice(0, 3);
}

function renderCartas() {
  elCardsRow.innerHTML = '';
  cartasRodada.forEach((key, i) => {
    const c = CATALOGO[key];
    const el = document.createElement('div');
    el.className = `boost-card c-${key}`;
    el.style.animationDelay = (i * 0.08) + 's';
    el.innerHTML = `
      <span class="card-emoji">${c.emoji}</span>
      <div class="card-name">${c.nome}</div>
      <div class="card-desc">${c.desc}</div>
    `;
    el.addEventListener('click', () => selecionarCarta(key, el));
    elCardsRow.appendChild(el);
  });
  atualizarCustoCartas();
}

function selecionarCarta(key, el) {
  if (faseAtual !== 'betting' || jaApostou) return;

  // Clique de novo = desmarcar
  if (minhaBoost === key) {
    minhaBoost = null;
  } else {
    minhaBoost = key;
  }

  document.querySelectorAll('.boost-card').forEach(c => c.classList.remove('selected'));
  if (minhaBoost) el.classList.add('selected');

  atualizarCustoCartas();
}

function custoBoost() {
  if (!minhaBoost) return 0;
  // `aposta` já está em pts e é atualizada a cada digito do input.
  return Math.max(10, Math.floor(aposta * 0.1));
}

function atualizarCustoCartas() {
  const custo = custoBoost();
  if (minhaBoost) {
    const c = CATALOGO[minhaBoost];
    elCardsCost.textContent = `${c.emoji} ${c.nome} · custa ${brl(custo)}`;
    elCardsCost.style.color = c.cor;
  } else {
    elCardsCost.textContent = 'opcional · custa 10% da aposta';
    elCardsCost.style.color = '#fbbf24';
  }
}

function mostrarCartas(sim) {
  if (sim) {
    elCardsSection.classList.remove('hidden');
    cartasRodada = sortearCartas();
    renderCartas();
  } else {
    elCardsSection.classList.add('hidden');
  }
}

// ===== CICLO DE RODADAS =====
// ===== WATCHDOG: garante que o jogo nunca trave sem refresh =====
let watchdogTimer = null;
let ultimaTransicaoTs = Date.now();

function marcarTransicao() { ultimaTransicaoTs = Date.now(); }

function iniciarWatchdog() {
  clearInterval(watchdogTimer);
  watchdogTimer = setInterval(() => {
    if (!token || document.hidden) return;
    // Fases legítimas duram no máx. ~10s (5s aposta + voo + 3,5s resultado)
    if (Date.now() - ultimaTransicaoTs > 45000) {
      console.warn('Watchdog: rodada travada — reiniciando o ciclo automaticamente');
      clearInterval(roundTimer);
      clearInterval(countdownInterval);
      document.body.style.filter = 'brightness(1)';
      $('modalResultado').style.display = 'none';
      iniciarFaseBetting();
    }
  }, 5000);
}

function iniciarCicloRodadas() {
  clearInterval(roundTimer);
  iniciarWatchdog();
  iniciarFaseBetting();
}

function iniciarFaseBetting() {
  marcarTransicao();
  faseAtual = 'betting';
  rodadaAtiva = false;
  rodadaId = null;
  jaApostou = false;
  minhaAposta = 0;
  minhaBoost = null;
  crashPoint = 0;
  multiplicadorAtual = 1.00;
  pontosGrafico = [1.00];
  maxYRef = 1.00;

  elMultiplicador.textContent = '1.00x';
  elMultiplicador.className = 'multiplier';
  elSubLabel.textContent = 'Faça sua aposta...';
  elBtnIniciar.disabled = false;
  elBtnIniciar.textContent = 'APOSTAR';
  elBtnSacar.disabled = true;
  elInputAposta.disabled = false;
  document.body.style.filter = 'brightness(1)';
  desenharGrafico();

  mostrarCartas(true);

  let tempoRestante = TEMPO_BETTING / 1000;
  elCountdown.textContent = `⏱ Próxima rodada em ${tempoRestante}s`;
  elCountdown.style.display = 'block';

  clearInterval(countdownInterval);
  countdownInterval = setInterval(() => {
    tempoRestante--;
    if (tempoRestante <= 0) {
      clearInterval(countdownInterval);
      elCountdown.style.display = 'none';
      iniciarFaseFlight();
    } else {
      elCountdown.textContent = `⏱ Próxima rodada em ${tempoRestante}s`;
    }
  }, 1000);
}

async function iniciarFaseFlight() {
  if (jaApostou && minhaAposta > 0) {
    try {
      const payload = { valor: minhaAposta };
      if (minhaBoost) payload.boost = minhaBoost;

      const data = await api('rodada/iniciar', 'POST', payload);
      rodadaId = data.rodadaId;
      // O crash point NÃO vem mais na resposta (segredo do servidor).
      crashPoint = 0;
      aplicarSaldos(data);
      minhaStreak = data.streak || minhaStreak;
      atualizarSaldo();
      atualizarStreak();
    } catch (e) {
      console.error('Erro:', e);
      elSubLabel.textContent = e.message;
      jaApostou = false;
      setTimeout(iniciarFaseBetting, 2000);
      return;
    }
  } else {
    crashPoint = gerarCrashLocal();
  }

  faseAtual = 'flight';
  rodadaAtiva = true;
  vooInicioMs = Date.now();
  ultimoPollStatus = 0;
  pollCrashEmAndamento = false;
  multiplicadorAtual = 1.00;
  pontosGrafico = [1.00];
  maxYRef = 1.00;
  marcarTransicao();

  elMultiplicador.textContent = '1.00x';
  elMultiplicador.className = 'multiplier';
  elSubLabel.textContent = '🚀 VOANDO...';
  elBtnIniciar.disabled = true;
  elBtnIniciar.textContent = jaApostou ? `APOSTOU ${brl(minhaAposta)}` : 'APOSTA FECHADA';
  elBtnSacar.disabled = !jaApostou;
  elInputAposta.disabled = true;
  elCountdown.style.display = 'none';
  mostrarCartas(false);

  let aceleracao = 0.009;
  let tempo = 0;

  roundTimer = setInterval(() => {
    try {
      tempo += 40;
      let cp = 1;

      if (rodadaId) {
        // Rodada apostada: o multiplicador é uma função do TEMPO (mesma
        // fórmula do servidor). O crash point fica secreto; só o servidor
        // diz quando ele foi atingido.
        const segundos = Math.max(0, (Date.now() - vooInicioMs) / 1000);
        multiplicadorAtual = 1 + 0.06 * segundos + 0.01 * segundos * segundos;

        if (Date.now() - ultimoPollStatus >= 250) {
          ultimoPollStatus = Date.now();
          verificarCrashServidor();
        }
      } else {
        // Rodada só para assistir (sem aposta): mantém a animação local.
        cp = Number(crashPoint) || 1;
        multiplicadorAtual = Number(multiplicadorAtual) + aceleracao * (1 + tempo / 1800);
        if (multiplicadorAtual > cp) multiplicadorAtual = cp;
      }

      elMultiplicador.textContent = multiplicadorAtual.toFixed(2) + 'x';
      atualizarCor(multiplicadorAtual);

      pontosGrafico.push(multiplicadorAtual);
      if (multiplicadorAtual > maxYRef) maxYRef = multiplicadorAtual;
      desenharGrafico();

      document.body.style.filter = multiplicadorAtual > 3
        ? `brightness(${1 + Math.sin(tempo / 100) * 0.04})`
        : 'brightness(1)';

      if (saqueAutomatico > 0 && jaApostou && multiplicadorAtual >= saqueAutomatico) {
        sacar();
        return;
      }

      if (!rodadaId && multiplicadorAtual >= cp) {
        clearInterval(roundTimer);
        finalizarCrash();
      }
    } catch (err) {
      // Qualquer erro no loop NÃO pode travar o jogo: finaliza e reinicia o ciclo
      console.error('Erro no loop da rodada:', err);
      clearInterval(roundTimer);
      finalizarCrash();
    }
  }, 40);
}

function gerarCrashLocal() {
  const r = Math.random();
  if (r < 0.55) return 1.00 + Math.random() * 0.49;
  if (r < 0.85) return 1.50 + Math.random() * 1.49;
  if (r < 0.97) return 3.00 + Math.random() * 6.99;
  return 10.00 + Math.random() * 40.00;
}

// Pergunta ao servidor se a rodada apostada já crashou. Só então o ponto
// de crash é revelado (para a tela de resultado).
async function verificarCrashServidor() {
  if (!rodadaId || !jaApostou || pollCrashEmAndamento) return;
  pollCrashEmAndamento = true;
  const idConsultado = rodadaId;
  try {
    const data = await api(`rodada/status?id=${encodeURIComponent(idConsultado)}`);
    if (data.crashed && idConsultado === rodadaId && jaApostou && rodadaAtiva) {
      crashPoint = Number(data.crashPoint) || multiplicadorAtual;
      clearInterval(roundTimer);
      finalizarCrash();
    }
  } catch (e) {
    // Falha transitória de rede não derruba a rodada: tenta no próximo tick.
    console.error('Erro ao consultar status da rodada:', e);
  } finally {
    pollCrashEmAndamento = false;
  }
}

// ===== APOSTAR =====
function apostar() {
  if (faseAtual !== 'betting') return;
  if (jaApostou) return;

  aposta = reaisParaPts(elInputAposta.value);
  const custo = custoBoost();
  const total = aposta + custo;

  if (aposta <= 0 || total > saldo) {
    elSubLabel.textContent = custo > 0
      ? `Saldo insuficiente (precisa de ${brl(total)})`
      : 'Saldo insuficiente';
    return;
  }

  jaApostou = true;
  minhaAposta = aposta;

  const chip = minhaBoost
    ? ` ${CATALOGO[minhaBoost].emoji}`
    : '';

  elBtnIniciar.disabled = true;
  elBtnIniciar.textContent = `✓ APOSTOU ${brl(aposta)}${chip}`;
  elSubLabel.textContent = custo > 0
    ? `Boost ${CATALOGO[minhaBoost].nome} ativo (-${brl(custo)})`
    : 'Aposta confirmada! Aguarde o voo...';
  elInputAposta.disabled = true;

  // Trava as cartas
  document.querySelectorAll('.boost-card').forEach(c => {
    c.classList.add('disabled');
    c.classList.remove('selected');
  });
  if (minhaBoost) {
    elCardsCost.textContent = `${CATALOGO[minhaBoost].emoji} ${CATALOGO[minhaBoost].nome} confirmado`;
    elCardsCost.style.color = CATALOGO[minhaBoost].cor;
  }
}

// ===== SACAR =====
async function sacar() {
  if (!rodadaAtiva || !jaApostou || !rodadaId) return;
  clearInterval(roundTimer);
  document.body.style.filter = 'brightness(1)';

  try {
    const data = await api('rodada/sacar', 'POST', { rodadaId });
    rodadaAtiva = false;
    marcarTransicao();
    aplicarSaldos(data);
    minhaStreak = data.streak;
    atualizarSaldo();
    atualizarStreak();
    jaApostou = false;
    elBtnSacar.disabled = true;

    const efeitos = data.efeitos || [];
    Som.caixa();   // "ka-ching!" — acertou o saque
    adicionarHistorico(`Sacou ${data.multiplicador.toFixed(2)}x +${brl(data.pagamento)}`, true);
    adicionarLiveItemProprio(data.multiplicador.toFixed(2), data.pagamento, true, minhaBoost);
    mostrarResultado(true, data.pagamento, data.multiplicador, efeitos);

    setTimeout(() => {
      $('modalResultado').style.display = 'none';
      iniciarFaseBetting();
    }, 3500);
  } catch (e) {
    elSubLabel.textContent = e.message;
    // Se a recusa foi porque o voo já tinha crashado, confirma no servidor
    // e fecha a rodada (o timer foi parado no início desta função).
    verificarCrashServidor();
  }
}

// ===== PROCESSAR DERROTA NO SERVIDOR =====
async function processarCrash() {
  if (!rodadaId) return null;
  try {
    const data = await api('rodada/crash', 'POST', { rodadaId });
    aplicarSaldos(data);
    minhaStreak = data.streak;
    atualizarStreak();
    return data;
  } catch (e) {
    console.error('Erro ao processar crash:', e);
    return null;
  }
}

function adicionarLiveItemProprio(mult, pts, ganhou, boost) {
  const b = boost ? CATALOGO[boost] : null;
  const item = document.createElement('div');
  item.className = `live-item ${ganhou ? 'win' : 'loss'}`;
  item.style.borderColor = ganhou ? '#00ff88' : '#ff4444';
  item.innerHTML = `
    <div>
      <div class="user-name" style="color:#00ff88">⭐ VOCÊ</div>
      <div class="bet-val">${brl(minhaAposta)}</div>
      ${b ? `<div class="live-boost">${b.emoji} ${b.nome}</div>` : ''}
    </div>
    <div style="text-align:right">
      <div class="multi-val">${mult}x</div>
      <div class="pts">${ganhou ? '+' + brl(pts) : '-' + brl(minhaAposta)}</div>
    </div>
  `;
  elLiveFeed.prepend(item);
  while (elLiveFeed.children.length > 30) elLiveFeed.removeChild(elLiveFeed.lastChild);
}

// ===== FINALIZAR =====
async function finalizarCrash() {
  marcarTransicao();
  rodadaAtiva = false;
  faseAtual = 'crashed';
  document.body.style.filter = 'brightness(1)';
  elMultiplicador.className = 'multiplier danger';
  elBtnSacar.disabled = true;
  elBtnIniciar.disabled = true;
  elInputAposta.disabled = true;

  const tinhaAposta = jaApostou && minhaAposta > 0;
  const boostUsado = minhaBoost;
  const cp = Number(crashPoint) || 0;   // defesa: pode vir como string

  // Processa no servidor (escudo, streak)
  let servidor = null;
  if (tinhaAposta) servidor = await processarCrash();

  if (tinhaAposta) {
    const efeitos = (servidor && servidor.efeitos) ? [...servidor.efeitos] : [];
    if (servidor && servidor.reembolso > 0) {
      aplicarSaldos(servidor);
      atualizarSaldo();
    } else if (servidor) {
      aplicarSaldos(servidor);
    }
    if (servidor && servidor.streakPerdido > 0) {
      efeitos.push(`💔 Streak de ${servidor.streakPerdido} quebrou`);
    }

    adicionarHistorico(`Crash ${cp.toFixed(2)}x`, false);
    adicionarLiveItemProprio(cp.toFixed(2), 0, false, boostUsado);
    mostrarResultado(false, servidor && servidor.reembolso > 0 ? -servidor.reembolso : -minhaAposta, cp, efeitos);

    setTimeout(() => {
      $('modalResultado').style.display = 'none';
      iniciarFaseBetting();
    }, 3500);
  } else {
    elSubLabel.textContent = `💥 Crash em ${cp.toFixed(2)}x`;
    adicionarHistorico(`Crash ${cp.toFixed(2)}x`, false);
    setTimeout(iniciarFaseBetting, 2000);
  }
  jaApostou = false;
}

// ===== UI =====
function resizeCanvas() {
  elCanvas.width = elCanvas.parentElement.clientWidth;
  elCanvas.height = elCanvas.parentElement.clientHeight;
  desenharGrafico();
}
window.addEventListener('resize', resizeCanvas);

function pontoY(v, maxY) {
  return elCanvas.height - (v / maxY) * (elCanvas.height - 30);
}

/* ===== BONEQUINHO CORRENDO ATRÁS DA NOTA ===== */
function desenharNota(x, y, t) {
  const bob = Math.sin(t / 130) * 3;
  ctx.save();
  ctx.translate(x, y + bob);

  const w = 36, h = 21;
  ctx.shadowColor = 'rgba(0,255,136,0.7)';
  ctx.shadowBlur = 12;
  ctx.fillStyle = '#00d96a';
  ctx.strokeStyle = '#7dffb8';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(-w / 2, -h / 2, w, h, 4);
  else ctx.rect(-w / 2, -h / 2, w, h);
  ctx.fill();
  ctx.stroke();
  ctx.shadowBlur = 0;

  // Cantinhos escuros (padrão de cédula)
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.fillRect(-w / 2 + 3, -h / 2 + 3, 6, 5);
  ctx.fillRect(w / 2 - 9, -h / 2 + 3, 6, 5);
  ctx.fillRect(-w / 2 + 3, h / 2 - 8, 6, 5);
  ctx.fillRect(w / 2 - 9, h / 2 - 8, 6, 5);

  // Cifrão
  ctx.fillStyle = '#04351c';
  ctx.font = 'bold 14px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('$', 0, 1);

  ctx.restore();
}

function desenharMembro(ox, oy, ang, comp, cor, larg) {
  ctx.save();
  ctx.translate(ox, oy);
  ctx.rotate(ang);
  ctx.strokeStyle = cor;
  ctx.lineWidth = larg;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, comp);
  ctx.stroke();
  ctx.restore();
}

function desenharCorredor(px, py, t, estado, ang) {
  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(ang || 0);            // acompanha a inclinação da linha

  const caindo = estado === 'crashed';
  if (caindo) {
    ctx.rotate(Math.min(1.4, (t % 900) / 400));
    ctx.globalAlpha = 0.85;
  }

  const fase = t / 52;
  const perna1 = caindo ? 0.7 : Math.sin(fase) * 1.05;
  const perna2 = caindo ? -0.5 : Math.sin(fase + Math.PI) * 1.05;
  const braco1 = caindo ? 1.9 : Math.sin(fase + Math.PI) * 0.9;
  const braco2 = caindo ? 2.2 : Math.sin(fase) * 0.9;

  const cor = caindo ? '#ff5a5a' : '#ffffff';
  const larg = 2.3;

  // Sombra no chão (sempre horizontal, anula a inclinação)
  ctx.save();
  ctx.rotate(-(ang || 0));
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath();
  ctx.ellipse(0, 1, 9, 3, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = cor;
  ctx.fillStyle = cor;
  ctx.lineWidth = larg;
  ctx.lineCap = 'round';

  // Cabeça
  ctx.beginPath();
  ctx.arc(0, -28, 5.5, 0, Math.PI * 2);
  ctx.fill();

  // Tronco
  ctx.beginPath();
  ctx.moveTo(0, -22);
  ctx.lineTo(0, -10);
  ctx.stroke();

  // Braços
  desenharMembro(0, -19, braco1, 9.5, cor, larg);
  desenharMembro(0, -19, braco2, 9.5, cor, larg);

  // Pernas
  desenharMembro(0, -10, perna1, 11, cor, larg + 0.4);
  desenharMembro(0, -10, perna2, 11, cor, larg + 0.4);

  ctx.restore();
}

function desenharPerseguição(rx, ry, bx, by, t, estado) {
  // Rastro tracejado entre o boneco e a nota
  ctx.save();
  ctx.setLineDash([4, 5]);
  ctx.lineDashOffset = -t / 18;
  ctx.strokeStyle = estado === 'crashed'
    ? 'rgba(255,90,90,0.5)'
    : 'rgba(0,255,136,0.55)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(rx + 6, ry - 22);
  ctx.lineTo(bx - 16, by + 4);
  ctx.stroke();
  ctx.restore();
}

function desenharGrafico() {
  const W = elCanvas.width;
  const H = elCanvas.height;
  if (!W || !H) return;

  const t = Date.now();
  const estado = faseAtual === 'crashed' ? 'crashed' : 'flying';
  ctx.clearRect(0, 0, W, H);

  // ===== SEM CURVA AINDA (aguardando / repouso) =====
  if (pontosGrafico.length < 2) {
    ctx.beginPath();
    ctx.strokeStyle = 'rgba(0,255,136,0.25)';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 6]);
    ctx.moveTo(0, H - 30);
    ctx.lineTo(W, H - 30);
    ctx.stroke();
    ctx.setLineDash([]);

    const rx = W * 0.22;
    const ry = H - 30;
    const bx = Math.min(rx + 58, W - 26);
    const by = ry - 30;
    desenharPerseguição(rx, ry, bx, by, t, 'idle');
    desenharNota(bx, by, t);
    desenharCorredor(rx, ry, t, 'idle', 0);
    return;
  }

  const passoX = W / (pontosGrafico.length - 1);
  const maxY = Math.max(maxYRef, pontosGrafico[pontosGrafico.length - 1]);

  // Área preenchida
  ctx.beginPath();
  ctx.moveTo(0, H);
  for (let i = 0; i < pontosGrafico.length; i++) {
    ctx.lineTo(i * passoX, pontoY(pontosGrafico[i], maxY));
  }
  ctx.lineTo(W, H);
  ctx.closePath();
  ctx.fillStyle = 'rgba(0, 255, 136, 0.08)';
  ctx.fill();

  // Linha
  ctx.beginPath();
  ctx.strokeStyle = '#00ff88';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let i = 0; i < pontosGrafico.length; i++) {
    const x = i * passoX;
    const y = pontoY(pontosGrafico[i], maxY);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // Ponto da ponta
  const lastIdx = pontosGrafico.length - 1;
  const lastX = lastIdx * passoX;
  const lastY = pontoY(pontosGrafico[lastIdx], maxY);

  ctx.beginPath();
  ctx.arc(lastX, lastY, 12, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0, 255, 136, 0.2)';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(lastX, lastY, 5, 0, Math.PI * 2);
  ctx.fillStyle = '#00ff88';
  ctx.fill();

  // ===== BONECO NO MEIO DA LINHA (inclinado na subida) =====
  const meioIdx = lastIdx < 4
    ? Math.max(1, Math.floor(lastIdx / 2))
    : Math.max(1, Math.min(lastIdx - 1, Math.floor(lastIdx * 0.55)));

  const rx = meioIdx * passoX;
  const ry = pontoY(pontosGrafico[meioIdx], maxY);

  // Inclinação real da linha no ponto do boneco
  const aIdx = Math.max(0, meioIdx - 1);
  const bIdx = Math.min(lastIdx, meioIdx + 1);
  const ang = Math.atan2(
    pontoY(pontosGrafico[bIdx], maxY) - pontoY(pontosGrafico[aIdx], maxY),
    (bIdx - aIdx) * passoX
  );

  // ===== NOTA À FRENTE, MAIS ALTO NA CURVA =====
  const notaIdx = Math.min(lastIdx, meioIdx + Math.max(2, Math.round(lastIdx * 0.3)));
  let bx = notaIdx * passoX;
  let by = pontoY(pontosGrafico[notaIdx], maxY) - 36;

  // Evita sair da tela
  if (bx + 24 > W - 6) bx = Math.max(26, W - 26);
  if (by < 20) by = 20;

  desenharPerseguição(rx, ry, bx, by, t, estado);
  desenharNota(bx, by, t);
  desenharCorredor(rx, ry, t, estado, ang);
}

/* Animação contínua (deixa o boneco sempre correndo) */
function loopAnimacao() {
  desenharGrafico();
  requestAnimationFrame(loopAnimacao);
}

function atualizarCor(val) {
  elMultiplicador.className = 'multiplier';
  if (val >= 2) elMultiplicador.classList.add('warning');
  if (val >= 5) elMultiplicador.classList.add('danger');
}

function atualizarSaldo() {
  elSaldo.textContent = brl(saldo);
}

// Normaliza as respostas de saldo/bônus de todos os endpoints num único lugar.
function aplicarSaldos(d) {
  if (!d || typeof d !== 'object') return;
  if (d.saldoPts !== undefined) saldo = Number(d.saldoPts) || 0;
  if (d.saldo !== undefined) saldo = Number(d.saldo) || 0;
  if (d.saldoNovo !== undefined) saldo = Number(d.saldoNovo) || 0;
  if (d.novoSaldo !== undefined) saldo = Number(d.novoSaldo) || 0;
  if (d.saldoBonus !== undefined) saldoBonus = Number(d.saldoBonus) || 0;
  if (d.novoSaldoBonus !== undefined) saldoBonus = Number(d.novoSaldoBonus) || 0;
  if (d.temDeposito !== undefined) temDeposito = !!d.temDeposito;
  if (d.primeiroDepositoBonusAplicado !== undefined) {
    primeiroDepositoBonusAplicado = !!d.primeiroDepositoBonusAplicado;
  }
  if (d.bonusPrimeiroDepositoPct !== undefined) {
    bonusPrimeiroDepositoPct = Number(d.bonusPrimeiroDepositoPct) || 0;
  }
  if (d.bonusCreditado) temDeposito = true;
}

function adicionarHistorico(valor, ehVitoria) {
  const item = document.createElement('div');
  item.className = `history-item ${ehVitoria ? 'win' : 'loss'}`;
  item.textContent = valor;
  elHistorico.prepend(item);
  if (elHistorico.children.length > 10) elHistorico.removeChild(elHistorico.lastChild);
}

function mostrarResultado(ganhou, valor, mult, efeitos) {
  const modal = $('modalResultado');
  modal.style.display = 'flex';
  const elValor = $('modalValor');
  const elMsg = $('modalMsg');
  const elEf = $('modalEfeitos');

  if (ganhou) {
    elValor.textContent = `+${brl(valor)}`;
    elValor.className = 'result-big win';
    elMsg.textContent = `Você sacou a ${mult.toFixed(2)}x`;
  } else {
    const negativo = valor < 0;
    elValor.textContent = (negativo ? '' : '+') + brl(valor);
    elValor.className = negativo ? 'result-big loss' : 'result-big win';
    elMsg.textContent = negativo
      ? `Crash em ${mult.toFixed(2)}x`
      : `🛡️ Escudo salvou você em ${mult.toFixed(2)}x`;
  }

  elEf.innerHTML = (efeitos || []).map(e => `<div class="ef">${e}</div>`).join('');
}

// ===== DEPÓSITO (Stripe: PIX / Cartão / Boleto) =====
function abrirDeposito() {
  $('modalDeposito').style.display = 'flex';
  $('depErro').textContent = '';
  if (!$('depValor').value) $('depValor').value = '20,00';
  atualizarPtsDeposito();
}
function fecharDeposito() { $('modalDeposito').style.display = 'none'; }

function valorDepositoEmReais() {
  return reaisParaPts($('depValor').value) / 100;
}

function atualizarPtsDeposito() {
  const reais = valorDepositoEmReais();
  const pts = isFinite(reais) && reais > 0 ? Math.round(reais * 100) : 0;
  const bonusPendente = !temDeposito && !primeiroDepositoBonusAplicado;
  const bonus = bonusPendente ? Math.round(pts * bonusPrimeiroDepositoPct / 100) : 0;
  $('depPts').innerHTML = bonus > 0
    ? `Você recebe: <b>${brl(pts)}</b> + <b>${brl(bonus)} de bônus</b> 🎁`
    : `Você recebe: <b>${brl(pts)}</b>`;

  const infoBonus = $('depBonusInfo');
  if (infoBonus) {
    infoBonus.style.display = bonusPendente && bonusPrimeiroDepositoPct > 0 ? '' : 'none';
    if (bonusPendente) {
      infoBonus.innerHTML = `<br>🎁 <b>1º depósito:</b> +${bonusPrimeiroDepositoPct}% de bônus`;
    }
  }
}

// inputs rápidos
document.querySelectorAll('.dep-q').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.dep-q').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    $('depValor').value = parseFloat(btn.dataset.v).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
    atualizarPtsDeposito();
    $('depErro').textContent = '';
  });
});
if ($('depValor')) {
  $('depValor').addEventListener('input', () => {
    document.querySelectorAll('.dep-q').forEach(b => b.classList.remove('active'));
    atualizarPtsDeposito();
  });
}

async function iniciarPagamento() {
  const reais = valorDepositoEmReais();
  const erro = $('depErro');
  const btn = $('btnPagar');
  erro.textContent = '';

  if (!isFinite(reais) || reais <= 0) {
    erro.textContent = 'Informe um valor válido';
    return;
  }
  if (reais < 20) {
    erro.textContent = 'Valor mínimo de R$ 20,00';
    return;
  }
  if (reais > 10000) {
    erro.textContent = 'Valor máximo de R$ 10.000,00';
    return;
  }

  rastrearTikTok('InitiateCheckout', {
    value: reais,
    currency: 'BRL',
    content_name: 'Depósito de pontos',
    content_id: 'deposito',
    content_type: 'product',
    description: 'Depósito via checkout',
    contents: [{ content_id: 'pontos', content_type: 'product', quantity: 1, price: reais }]
  });
  rastrearMeta('InitiateCheckout', {
    value: reais,
    currency: 'BRL',
    content_name: 'Depósito de pontos',
    content_id: 'deposito',
    content_type: 'product',
    description: 'Depósito via checkout',
    contents: [{ content_id: 'pontos', content_type: 'product', quantity: 1, price: reais }]
  });

  btn.disabled = true;
  btn.textContent = 'ABRINDO CHECKOUT...';

  try {
    const data = await api('pagamento/criar', 'POST', {
      valorReais: reais,
      atribuicao: capturarAtribuicaoTikTok()
    });
    // Redireciona pra página segura do Stripe (PIX / Cartão / Boleto)
    window.location.href = data.url;
  } catch (e) {
    erro.textContent = e.message;
    btn.disabled = false;
    btn.textContent = 'PAGAR AGORA';
  }
}

// Retorno do Stripe
async function verificarPagamentoRetorno() {
  const params = new URLSearchParams(window.location.search);
  const sessionId = params.get('session_id');
  const status = params.get('pagamento');

  if (!sessionId && !status) return;

  // Limpa a URL
  window.history.replaceState({}, '', window.location.pathname);

  if (status === 'cancelado') {
    abrirDeposito();
    $('depErro').textContent = 'Pagamento cancelado.';
    return;
  }
  if (!sessionId) return;

  // PIX e boleto podem levar alguns segundos para confirmar depois do
  // redirecionamento. Tenta várias vezes antes de desistir — e, se o
  // jogador fechar a aba, o webhook credita sozinho mais tarde.
  const MAX_TENTATIVAS = 5;

  for (let t = 1; t <= MAX_TENTATIVAS; t++) {
    let data;

    try {
      data = await api(`pagamento/status?session_id=${encodeURIComponent(sessionId)}`);
    } catch (e) {
      if (t === MAX_TENTATIVAS) {
        alert('Erro ao confirmar pagamento: ' + e.message);
        return;
      }
      await dormir(2500);
      continue;
    }

    if (data.pago) {
      aplicarSaldos(data);
      if (data.ptsCreditados > 0) temDeposito = true;
      if (data.primeiroDepositoBonusAplicado !== undefined) {
        primeiroDepositoBonusAplicado = !!data.primeiroDepositoBonusAplicado;
      }
      atualizarSaldo();
      const valorCompra = Number(data.valorReais) || 0;
      if (valorCompra > 0 && compraTikTokRastreada !== sessionId) {
        compraTikTokRastreada = sessionId;
        rastrearTikTok('Purchase', {
          // Mesmo event_id do servidor ("purchase_<session_id>"): o TikTok
          // deduplica o evento do navegador com o da Events API.
          event_id: 'purchase_' + sessionId,
          value: valorCompra,
          currency: 'BRL',
          content_name: 'Depósito de pontos',
          content_id: 'deposito',
          content_type: 'product',
          description: 'Depósito confirmado',
          contents: [{
            content_id: 'pontos',
            content_type: 'product',
            quantity: 1,
            price: valorCompra
          }]
        });
      }
      if (valorCompra > 0 && compraMetaRastreada !== sessionId) {
        compraMetaRastreada = sessionId;
        rastrearMeta('Purchase', {
          value: valorCompra,
          currency: 'BRL',
          content_name: 'Depósito de pontos',
          content_id: 'deposito',
          content_type: 'product',
          description: 'Depósito confirmado',
          contents: [{
            content_id: 'pontos',
            content_type: 'product',
            quantity: 1,
            price: valorCompra
          }]
          // Dedup com a Conversions API: o servidor envia o MESMO eventID
          // ("purchase_<session_id>") a partir da confirmação do pagamento.
        }, { eventID: 'purchase_' + sessionId });
      }
      const bonusTxt = data.bonusCreditado > 0
        ? `\n🎁 Bônus do primeiro depósito: +${brl(data.bonusCreditado)}`
        : '';
      adicionarHistorico(
        data.ptsCreditados > 0
          ? `Depósito +${brl(data.ptsCreditados)}${data.bonusCreditado > 0 ? ` (bônus +${brl(data.bonusCreditado)})` : ''}`
          : 'Pagamento confirmado',
        true
      );
      alert(data.ptsCreditados > 0
        ? `✅ Pagamento confirmado!\n\n+${brl(data.ptsCreditados)} creditados.${bonusTxt}\nSaldo: ${brl(data.novoSaldo)}`
        : '✅ Pagamento já havia sido creditado.');
      return;
    }

    if (t < MAX_TENTATIVAS) await dormir(2500);
  }

  alert('⏳ Pagamento ainda em confirmação.\n\nSeu saldo entra automaticamente assim que o pagamento for aprovado — pode fechar esta janela.');
}

function dormir(ms) {
  return new Promise(r => setTimeout(r, ms));
}

// ===== SAQUE (pedido + PIX manual do admin) =====
// Não há chamada à Stripe aqui: o débito dos pontos acontece no servidor
// de forma atômica e o admin paga por PIX pelo painel.
const SAQUE_MIN_REAIS = 100;
const SAQUE_MAX_REAIS = 10000;

function valorSaqueEmReais() {
  return reaisParaPts($('saqValor').value) / 100;
}

function atualizarPtsSaque() {
  const reais = valorSaqueEmReais();
  const pts = isFinite(reais) && reais > 0 ? Math.round(reais * 100) : 0;
  $('saqPontos').innerHTML = `Você saca: <b>${brl(pts)}</b>`;
}

function mostrarStatusSaque(msg, ok) {
  const el = $('saqStatus');
  el.textContent = msg;
  el.style.display = 'block';
  el.className = 'saq-status' + (ok ? ' ok' : '');
}

async function abrirSaque() {
  $('modalSaque').style.display = 'flex';
  $('saqErro').textContent = '';
  $('saqStatus').style.display = 'none';
  $('btnSolicitar').disabled = false;
  $('btnSolicitar').textContent = 'SOLICITAR SAQUE';
  if (!$('saqValor').value) $('saqValor').value = '100,00';
  atualizarPtsSaque();

  try {
    const data = await api('saque');
    aplicarSaldos(data);
    const disp = data.disponivel || 0;
    $('saqDisponivel').textContent = brl(disp);

    if (data.temPendente) {
      const pend = (data.saques || []).find(s => s.status === 'pendente');
      const r$ = (pend.valor_centavos / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
      mostrarStatusSaque(`⏳ Saque de R$ ${r$} em análise. Você será pago por PIX após aprovação.`, false);
      $('btnSolicitar').disabled = true;
      $('btnSolicitar').textContent = 'SAQUE EM ANÁLISE';
    }
  } catch (e) {
    $('saqDisponivel').textContent = '—';
    $('saqErro').textContent = e.message;
  }
}

function fecharSaque() { $('modalSaque').style.display = 'none'; }

async function solicitarSaque() {
  const reais = valorSaqueEmReais();
  const pix = ($('saqPix').value || '').trim();
  const erro = $('saqErro');
  const btn = $('btnSolicitar');
  erro.textContent = '';

  if (!isFinite(reais) || reais <= 0) { erro.textContent = 'Informe um valor válido'; return; }
  if (reais < SAQUE_MIN_REAIS) { erro.textContent = 'Valor mínimo de R$ 100,00'; return; }
  if (reais > SAQUE_MAX_REAIS) { erro.textContent = 'Valor máximo de R$ 10.000,00'; return; }

  const pts = Math.round(reais * 100);
  if (pts % 100 !== 0) { erro.textContent = 'Use valores inteiros em reais (ex.: 150,00)'; return; }
  if (pix.length < 5) { erro.textContent = 'Informe sua chave PIX'; return; }

  btn.disabled = true;
  btn.textContent = 'ENVIANDO...';

  try {
    const data = await api('saque', 'POST', { valorPts: pts, chavePix: pix });
    aplicarSaldos(data);
    atualizarSaldo();
    mostrarStatusSaque(
      `✅ Pedido de R$ ${reais.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} enviado! ` +
      `Você recebe por PIX após aprovação.`, true
    );
    btn.textContent = 'SAQUE EM ANÁLISE';
    adicionarHistorico(`Saque solicitado R$ ${reais}`, false);
  } catch (e) {
    erro.textContent = e.message;
    btn.disabled = false;
    btn.textContent = 'SOLICITAR SAQUE';
  }
}

// inputs rápidos do saque (classe própria para não misturar com os do depósito)
document.querySelectorAll('.saq-q').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.saq-q').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    $('saqValor').value = parseFloat(btn.dataset.v).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
    atualizarPtsSaque();
    $('saqErro').textContent = '';
  });
});
if ($('saqValor')) {
  $('saqValor').addEventListener('input', () => {
    document.querySelectorAll('.saq-q').forEach(b => b.classList.remove('active'));
    atualizarPtsSaque();
  });
}

// ===== APRESTA RÁPIDA =====
document.querySelectorAll('.qb').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.qb').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    elInputAposta.value = btn.dataset.val === 'all'
      ? (saldo / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      : btn.dataset.val;
    aposta = reaisParaPts(elInputAposta.value);
    atualizarCustoCartas();
  });
});
elInputAposta.addEventListener('input', () => {
  aposta = reaisParaPts(elInputAposta.value);
  atualizarCustoCartas();
});

// ===== AUTO CASHOUT =====
if (elAutoCashout) {
  elAutoCashout.addEventListener('change', () => {
    saqueAutomatico = parseFloat(elAutoCashout.value) || 0;
  });
}

// ===== BOTÕES =====
elBtnIniciar.addEventListener('click', apostar);
elBtnSacar.addEventListener('click', sacar);

document.addEventListener('keydown', e => {
  if (e.code === 'Space') {
    e.preventDefault();
    if (faseAtual === 'flight' && jaApostou) sacar();
    else if (faseAtual === 'betting') apostar();
  }
  // Teclas 1/2/3 escolhem carta
  if (faseAtual === 'betting' && ['Digit1','Digit2','Digit3'].includes(e.code)) {
    const idx = parseInt(e.code.slice(5)) - 1;
    const cards = document.querySelectorAll('.boost-card');
    if (cards[idx]) cards[idx].click();
  }
});

// ===== INICIALIZA =====
capturarAtribuicaoTikTok();
init();
requestAnimationFrame(loopAnimacao);
verificarPagamentoRetorno();
