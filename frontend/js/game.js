/* =========================
   SAQUE NO TEMPO - Boost Cards + Streak
   ========================= */

let token = localStorage.getItem('token') || null;
let saldo = 0;
let aposta = 50;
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

let pontosGrafico = [1.00];
let maxYRef = 1.00;
let roundTimer = null;
let countdownInterval = null;
let liveInterval = null;

const TEMPO_BETTING = 5000;
let faseAtual = 'betting';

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
  document.querySelectorAll('.auth-tab').forEach(t => t.classList.remove('active'));
  event.target.classList.add('active');
  elBtnAuth.textContent = tab === 'login' ? 'ENTRAR' : 'CRIAR CONTA';
  elAuthErro.textContent = '';
}

async function fazerAuth() {
  const email = $('authEmail').value;
  const senha = $('authSenha').value;
  if (!email || !senha) { elAuthErro.textContent = 'Preencha todos os campos'; return; }
  elBtnAuth.disabled = true;
  elBtnAuth.textContent = '...';
  try {
    const endpoint = tabMode === 'login' ? 'auth/login' : 'auth/cadastro';
    const data = await api(endpoint, 'POST', { email, senha });
    token = data.token;
    userEmail = data.usuario.email;
    userId = data.usuario.id;
    localStorage.setItem('token', token);
    saldo = data.usuario.saldoPts;
    minhaStreak = data.usuario.streak || 0;
    atualizarSaldo();
    atualizarStreak();
    entrarNoJogo();
  } catch (e) {
    elAuthErro.textContent = e.message;
  } finally {
    elBtnAuth.disabled = false;
    elBtnAuth.textContent = tabMode === 'login' ? 'ENTRAR' : 'CRIAR CONTA';
  }
}

function entrarNoJogo() {
  elAuthScreen.style.display = 'none';
  elGameScreen.style.display = 'flex';
  resizeCanvas();
  iniciarCicloRodadas();
  iniciarLiveFeed();
}

function sair() {
  token = null;
  localStorage.removeItem('token');
  clearInterval(roundTimer);
  clearInterval(countdownInterval);
  clearInterval(liveInterval);
  elAuthScreen.style.display = 'flex';
  elGameScreen.style.display = 'none';
  $('modalConta').style.display = 'none';
}

async function init() {
  if (token) {
    try {
      const data = await api('saldo');
      saldo = data.saldoPts;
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
  $('contaSaldo').textContent = saldo.toLocaleString('pt-BR');
  $('contaStreak').textContent = minhaStreak;
  $('contaId').textContent = userId || '-';
  $('modalConta').style.display = 'flex';
}
function fecharConta() { $('modalConta').style.display = 'none'; }

// ===== HISTÓRICO AO VIVO =====
function iniciarLiveFeed() {
  clearInterval(liveInterval);
  for (let i = 0; i < 8; i++) adicionarLiveItem(true);
  liveInterval = setInterval(() => adicionarLiveItem(false), 2000 + Math.random() * 2000);
}

function adicionarLiveItem(instant) {
  const nome = nomeAleatorio();
  const apostaVal = [10, 20, 50, 100, 200, 500, 1000][Math.floor(Math.random() * 7)];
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
      <div class="bet-val">${apostaVal} pts</div>
      ${boost ? `<div class="live-boost">${boost.emoji} ${boost.nome}</div>` : ''}
    </div>
    <div style="text-align:right">
      <div class="multi-val">${mult}x</div>
      <div class="pts">${ganhou ? '+' + pts : '-' + apostaVal}</div>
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
  const val = parseInt(elInputAposta.value) || 0;
  return Math.max(10, Math.floor(val * 0.1));
}

function atualizarCustoCartas() {
  const custo = custoBoost();
  if (minhaBoost) {
    const c = CATALOGO[minhaBoost];
    elCardsCost.textContent = `${c.emoji} ${c.nome} · custa ${custo} pts`;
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
function iniciarCicloRodadas() {
  clearInterval(roundTimer);
  iniciarFaseBetting();
}

function iniciarFaseBetting() {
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
      crashPoint = data.crashPoint;
      saldo = data.novoSaldo;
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
  multiplicadorAtual = 1.00;
  pontosGrafico = [1.00];
  maxYRef = 1.00;

  elMultiplicador.textContent = '1.00x';
  elMultiplicador.className = 'multiplier';
  elSubLabel.textContent = '🚀 VOANDO...';
  elBtnIniciar.disabled = true;
  elBtnIniciar.textContent = jaApostou ? `APOSTOU ${minhaAposta} pts` : 'APOSTA FECHADA';
  elBtnSacar.disabled = !jaApostou;
  elInputAposta.disabled = true;
  elCountdown.style.display = 'none';
  mostrarCartas(false);

  let aceleracao = 0.009;
  let tempo = 0;

  roundTimer = setInterval(() => {
    tempo += 40;
    multiplicadorAtual += aceleracao * (1 + tempo / 1800);
    if (multiplicadorAtual > crashPoint) multiplicadorAtual = crashPoint;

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

    if (multiplicadorAtual >= crashPoint) {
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

// ===== APOSTAR =====
function apostar() {
  if (faseAtual !== 'betting') return;
  if (jaApostou) return;

  aposta = parseInt(elInputAposta.value) || 0;
  const custo = custoBoost();
  const total = aposta + custo;

  if (aposta <= 0 || total > saldo) {
    elSubLabel.textContent = custo > 0
      ? `Saldo insuficiente (precisa de ${total} pts)`
      : 'Saldo insuficiente';
    return;
  }

  jaApostou = true;
  minhaAposta = aposta;

  const chip = minhaBoost
    ? ` ${CATALOGO[minhaBoost].emoji}`
    : '';

  elBtnIniciar.disabled = true;
  elBtnIniciar.textContent = `✓ APOSTOU ${aposta} pts${chip}`;
  elSubLabel.textContent = custo > 0
    ? `Boost ${CATALOGO[minhaBoost].nome} ativo (-${custo} pts)`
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
    saldo = data.saldoNovo;
    minhaStreak = data.streak;
    atualizarSaldo();
    atualizarStreak();
    jaApostou = false;
    elBtnSacar.disabled = true;

    const efeitos = data.efeitos || [];
    adicionarHistorico(`Sacou ${data.multiplicador.toFixed(2)}x +${data.pagamento}`, true);
    adicionarLiveItemProprio(data.multiplicador.toFixed(2), data.pagamento, true, minhaBoost);
    mostrarResultado(true, data.pagamento, data.multiplicador, efeitos);

    setTimeout(() => {
      $('modalResultado').style.display = 'none';
      iniciarFaseBetting();
    }, 3500);
  } catch (e) {
    elSubLabel.textContent = e.message;
  }
}

// ===== PROCESSAR DERROTA NO SERVIDOR =====
async function processarCrash() {
  if (!rodadaId) return null;
  try {
    const data = await api('rodada/crash', 'POST', { rodadaId });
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
      <div class="bet-val">${minhaAposta} pts</div>
      ${b ? `<div class="live-boost">${b.emoji} ${b.nome}</div>` : ''}
    </div>
    <div style="text-align:right">
      <div class="multi-val">${mult}x</div>
      <div class="pts">${ganhou ? '+' + pts : '-' + minhaAposta}</div>
    </div>
  `;
  elLiveFeed.prepend(item);
  while (elLiveFeed.children.length > 30) elLiveFeed.removeChild(elLiveFeed.lastChild);
}

// ===== FINALIZAR =====
async function finalizarCrash() {
  rodadaAtiva = false;
  faseAtual = 'crashed';
  document.body.style.filter = 'brightness(1)';
  elMultiplicador.className = 'multiplier danger';
  elBtnSacar.disabled = true;
  elBtnIniciar.disabled = true;
  elInputAposta.disabled = true;

  const tinhaAposta = jaApostou && minhaAposta > 0;
  const boostUsado = minhaBoost;

  // Processa no servidor (escudo, streak)
  let servidor = null;
  if (tinhaAposta) servidor = await processarCrash();

  if (tinhaAposta) {
    const efeitos = (servidor && servidor.efeitos) ? [...servidor.efeitos] : [];
    if (servidor && servidor.reembolso > 0) {
      saldo = servidor.saldoNovo;
      atualizarSaldo();
    }
    if (servidor && servidor.streakPerdido > 0) {
      efeitos.push(`💔 Streak de ${servidor.streakPerdido} quebrou`);
    }

    adicionarHistorico(`Crash ${crashPoint.toFixed(2)}x`, false);
    adicionarLiveItemProprio(crashPoint.toFixed(2), 0, false, boostUsado);
    mostrarResultado(false, servidor && servidor.reembolso > 0 ? -servidor.reembolso : -minhaAposta, crashPoint, efeitos);

    setTimeout(() => {
      $('modalResultado').style.display = 'none';
      iniciarFaseBetting();
    }, 3500);
  } else {
    elSubLabel.textContent = `💥 Crash em ${crashPoint.toFixed(2)}x`;
    adicionarHistorico(`Crash ${crashPoint.toFixed(2)}x`, false);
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

function desenharGrafico() {
  ctx.clearRect(0, 0, elCanvas.width, elCanvas.height);
  if (pontosGrafico.length < 2) return;
  const passoX = elCanvas.width / (pontosGrafico.length - 1);
  const maxY = Math.max(maxYRef, pontosGrafico[pontosGrafico.length - 1]);

  ctx.beginPath();
  ctx.moveTo(0, elCanvas.height);
  for (let i = 0; i < pontosGrafico.length; i++) {
    const x = i * passoX;
    const y = elCanvas.height - (pontosGrafico[i] / maxY) * (elCanvas.height - 30);
    ctx.lineTo(x, y);
  }
  ctx.lineTo(elCanvas.width, elCanvas.height);
  ctx.closePath();
  ctx.fillStyle = 'rgba(0, 255, 136, 0.08)';
  ctx.fill();

  ctx.beginPath();
  ctx.strokeStyle = '#00ff88';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let i = 0; i < pontosGrafico.length; i++) {
    const x = i * passoX;
    const y = elCanvas.height - (pontosGrafico[i] / maxY) * (elCanvas.height - 30);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  if (pontosGrafico.length > 0) {
    const lastX = (pontosGrafico.length - 1) * passoX;
    const lastY = elCanvas.height - (pontosGrafico[pontosGrafico.length - 1] / maxY) * (elCanvas.height - 30);
    ctx.beginPath();
    ctx.arc(lastX, lastY, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#00ff88';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(lastX, lastY, 12, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0, 255, 136, 0.2)';
    ctx.fill();
  }
}

function atualizarCor(val) {
  elMultiplicador.className = 'multiplier';
  if (val >= 2) elMultiplicador.classList.add('warning');
  if (val >= 5) elMultiplicador.classList.add('danger');
}

function atualizarSaldo() {
  elSaldo.textContent = saldo.toLocaleString('pt-BR');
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
    elValor.textContent = `+${valor} pts`;
    elValor.className = 'result-big win';
    elMsg.textContent = `Você sacou a ${mult.toFixed(2)}x`;
  } else {
    const negativo = valor < 0;
    elValor.textContent = negativo ? `${valor} pts` : `+${valor} pts`;
    elValor.className = negativo ? 'result-big loss' : 'result-big win';
    elMsg.textContent = negativo
      ? `Crash em ${mult.toFixed(2)}x`
      : `🛡️ Escudo salvou você em ${mult.toFixed(2)}x`;
  }

  elEf.innerHTML = (efeitos || []).map(e => `<div class="ef">${e}</div>`).join('');
}

// ===== DEPÓSITO =====
function abrirDeposito() { $('modalDeposito').style.display = 'flex'; }
function fecharDeposito() { $('modalDeposito').style.display = 'none'; }
function simularDeposito(valor) {
  let pts = valor === 10 ? 1000 : valor === 50 ? 6000 : 13000;
  saldo += pts;
  atualizarSaldo();
  fecharDeposito();
  adicionarHistorico(`Depósito +${pts} pts`, true);
}

// ===== APRESTA RÁPIDA =====
document.querySelectorAll('.qb').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.qb').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    elInputAposta.value = btn.dataset.val === 'all' ? saldo : btn.dataset.val;
    aposta = parseInt(elInputAposta.value) || 0;
    atualizarCustoCartas();
  });
});
elInputAposta.addEventListener('input', () => {
  aposta = parseInt(elInputAposta.value) || 0;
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
init();
