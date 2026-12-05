/* =========================
   SAQUE NO TEMPO - Como Aviator/Blaze
   Rodadas automáticas + histórico ao vivo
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
const ctx = elCanvas.getContext('2d');

let pontosGrafico = [1.00];
let maxYRef = 1.00;
let roundTimer = null;
let countdownInterval = null;
let liveInterval = null;

const TEMPO_BETTING = 5000;
const TEMPO_CRASHED = 2000;

let faseAtual = 'betting';

// ===== NOMES SIMULADOS (histórico ao vivo) =====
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
    atualizarSaldo();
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
      atualizarSaldo();
      entrarNoJogo();
    } catch {
      sair();
    }
  }
}

// ===== CONTA =====
function abrirConta() {
  $('contaEmail').textContent = userEmail || 'usuário';
  $('contaSaldo').textContent = saldo.toLocaleString('pt-BR');
  $('contaId').textContent = userId || '-';
  $('modalConta').style.display = 'flex';
}
function fecharConta() { $('modalConta').style.display = 'none'; }

// ===== HISTÓRICO AO VIVO (tipo Aviator) =====
function iniciarLiveFeed() {
  clearInterval(liveInterval);

  // Popula inicial com algumas jogadas
  for (let i = 0; i < 8; i++) adicionarLiveItem(true);

  // Adiciona novas a cada 2-4 segundos
  liveInterval = setInterval(() => adicionarLiveItem(false), 2000 + Math.random() * 2000);
}

function adicionarLiveItem(instant) {
  const nome = nomeAleatorio();
  const apostaVal = [10, 20, 50, 100, 200, 500, 1000][Math.floor(Math.random() * 7)];
  const ganhou = Math.random() > 0.4; // 60% ganham (simulado)
  const mult = ganhou
    ? (1.1 + Math.random() * 8).toFixed(2)
    : (1.0 + Math.random() * 0.5).toFixed(2);
  const pts = ganhou ? Math.floor(apostaVal * parseFloat(mult)) : 0;

  const item = document.createElement('div');
  item.className = `live-item ${ganhou ? 'win' : 'loss'}`;
  item.innerHTML = `
    <div>
      <div class="user-name">${nome}</div>
      <div class="bet-val">${apostaVal} pts</div>
    </div>
    <div style="text-align:right">
      <div class="multi-val">${mult}x</div>
      <div class="pts">${ganhou ? '+' + pts : '-' + apostaVal}</div>
    </div>
  `;

  if (instant) {
    elLiveFeed.appendChild(item);
  } else {
    elLiveFeed.prepend(item);
  }

  // Mantém máximo 30 itens
  while (elLiveFeed.children.length > 30) {
    elLiveFeed.removeChild(elLiveFeed.lastChild);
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
      const data = await api('rodada/iniciar', 'POST', { valor: minhaAposta });
      rodadaId = data.rodadaId;
      crashPoint = data.crashPoint;
      saldo = data.novoSaldo;
      atualizarSaldo();
    } catch (e) {
      console.error('Erro:', e);
      elSubLabel.textContent = e.message;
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
  if (aposta <= 0 || aposta > saldo) {
    elSubLabel.textContent = 'Saldo insuficiente';
    return;
  }
  jaApostou = true;
  minhaAposta = aposta;
  elBtnIniciar.disabled = true;
  elBtnIniciar.textContent = `✓ APOSTOU ${aposta} pts`;
  elSubLabel.textContent = 'Aposta confirmada! Aguarde o voo...';
  elInputAposta.disabled = true;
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
    atualizarSaldo();
    jaApostou = false;
    elBtnSacar.disabled = true;
    adicionarHistorico(`Sacou ${data.multiplicador.toFixed(2)}x +${data.pagamento}`, true);
    adicionarLiveItemProprio(data.multiplicador.toFixed(2), data.pagamento, true);
    mostrarResultado(true, data.pagamento, data.multiplicador);
    setTimeout(() => {
      modalResultado.style.display = 'none';
      iniciarFaseBetting();
    }, 3000);
  } catch (e) {
    elSubLabel.textContent = e.message;
  }
}

function adicionarLiveItemProprio(mult, pts, ganhou) {
  const item = document.createElement('div');
  item.className = `live-item ${ganhou ? 'win' : 'loss'}`;
  item.style.borderColor = ganhou ? '#00ff88' : '#ff4444';
  item.innerHTML = `
    <div>
      <div class="user-name" style="color:#00ff88">⭐ VOCÊ</div>
      <div class="bet-val">${minhaAposta} pts</div>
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
function finalizarCrash() {
  rodadaAtiva = false;
  faseAtual = 'crashed';
  document.body.style.filter = 'brightness(1)';
  elMultiplicador.className = 'multiplier danger';
  elBtnSacar.disabled = true;
  elBtnIniciar.disabled = true;
  elInputAposta.disabled = true;

  if (jaApostou && minhaAposta > 0) {
    adicionarHistorico(`Crash ${crashPoint.toFixed(2)}x`, false);
    adicionarLiveItemProprio(crashPoint.toFixed(2), 0, false);
    mostrarResultado(false, 0, crashPoint);
    setTimeout(() => {
      modalResultado.style.display = 'none';
      iniciarFaseBetting();
    }, 3000);
  } else {
    elSubLabel.textContent = `💥 Crash em ${crashPoint.toFixed(2)}x`;
    adicionarHistorico(`Crash ${crashPoint.toFixed(2)}x`, false);
    setTimeout(iniciarFaseBetting, 2000);
  }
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

function mostrarResultado(ganhou, valor, mult) {
  const modal = $('modalResultado');
  modal.style.display = 'flex';
  const elValor = $('modalValor');
  const elMsg = $('modalMsg');
  if (ganhou) {
    elValor.textContent = `+${valor} pts`;
    elValor.className = 'result-big win';
    elMsg.textContent = `Você sacou a ${mult.toFixed(2)}x`;
  } else {
    elValor.textContent = `-${minhaAposta} pts`;
    elValor.className = 'result-big loss';
    elMsg.textContent = `Crash em ${mult.toFixed(2)}x`;
  }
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
  });
});
elInputAposta.addEventListener('input', () => { aposta = parseInt(elInputAposta.value) || 0; });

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
});

// ===== INICIALIZA =====
init();
