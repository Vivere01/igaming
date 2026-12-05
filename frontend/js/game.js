/* =========================
   SAQUE NO TEMPO - FRONTEND (Polling)
   ========================= */

// ===== ESTADO =====
let token = localStorage.getItem('token') || null;
let saldo = 0;
let aposta = 50;
let rodadaAtiva = false;
let rodadaId = null;
let multiplicadorAtual = 1.00;
let crashPoint = 0;
let pollInterval = null;
let tabMode = 'login';

// ===== ELEMENTOS =====
const elAuthScreen = document.getElementById('authScreen');
const elGameScreen = document.getElementById('gameScreen');
const elSaldo = document.getElementById('saldo');
const elAposta = document.getElementById('aposta');
const elMultiplicador = document.getElementById('multiplicador');
const elSubLabel = document.getElementById('sub-label');
const elBtnSacar = document.getElementById('btnSacar');
const elBtnIniciar = document.getElementById('btnIniciar');
const elInputAposta = document.getElementById('inputAposta');
const elHistorico = document.getElementById('historico');
const elCanvas = document.getElementById('chart');
const elAuthErro = document.getElementById('authErro');
const elBtnAuth = document.getElementById('btnAuth');
const ctx = elCanvas.getContext('2d');

const modalDeposito = document.getElementById('modalDeposito');
const modalResultado = document.getElementById('modalResultado');

let pontosGrafico = [1.00];
let maxYRef = 1.00;

// ===== API HELPER =====
async function api(endpoint, method = 'GET', body = null) {
  const opts = {
    method,
    headers: { 'Content-Type': 'application/json' }
  };
  if (token) opts.headers['Authorization'] = `Bearer ${token}`;
  if (body) opts.body = JSON.stringify(body);

  const resp = await fetch(`/api/${endpoint}`, opts);
  const data = await resp.json();
  if (!resp.ok) throw new Error(data.erro || 'Erro desconhecido');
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
  const email = document.getElementById('authEmail').value;
  const senha = document.getElementById('authSenha').value;
  if (!email || !senha) { elAuthErro.textContent = 'Preencha todos os campos'; return; }

  elBtnAuth.disabled = true;
  elBtnAuth.textContent = '...';

  try {
    const endpoint = tabMode === 'login' ? 'auth/login' : 'auth/cadastro';
    const data = await api(endpoint, 'POST', { email, senha });

    token = data.token;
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
}

function sair() {
  token = null;
  localStorage.removeItem('token');
  elAuthScreen.style.display = 'flex';
  elGameScreen.style.display = 'none';
}

// ===== INICIALIZAÇÃO =====
async function init() {
  if (token) {
    try {
      const data = await api('saldo');
      saldo = data.saldoPts;
      atualizarSaldo();
      entrarNoJogo();
    } catch {
      sair();
    }
  }
}

// ===== DEPÓSITO (simulado) =====
function abrirDeposito() { modalDeposito.style.display = 'flex'; }
function fecharDeposito() { modalDeposito.style.display = 'none'; }
function simularDeposito(valor) {
  let pts = valor === 10 ? 1000 : valor === 50 ? 6000 : 13000;
  saldo += pts;
  atualizarSaldo();
  fecharDeposito();
  adicionarHistorico(`Depósito +${pts}`, true);
}

// ===== APRESTA =====
document.querySelectorAll('.qb').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.qb').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    elInputAposta.value = btn.dataset.val === 'all' ? saldo : btn.dataset.val;
    aposta = parseInt(elInputAposta.value) || 0;
  });
});
elInputAposta.addEventListener('input', () => { aposta = parseInt(elInputAposta.value) || 0; });

// ===== INICIAR RODADA =====
async function iniciarRodada() {
  if (aposta <= 0 || aposta > saldo) {
    elSubLabel.textContent = 'Saldo insuficiente';
    return;
  }

  elBtnIniciar.disabled = true;
  elBtnSacar.disabled = false;
  elInputAposta.disabled = true;
  elSubLabel.textContent = 'Conectando...';

  try {
    const data = await api('rodada/iniciar', 'POST', { valor: aposta });

    rodadaId = data.rodadaId;
    crashPoint = data.crashPoint;
    saldo = data.novoSaldo;
    atualizarSaldo();

    rodadaAtiva = true;
    multiplicadorAtual = 1.00;
    pontosGrafico = [1.00];
    maxYRef = 1.00;
    elSubLabel.textContent = 'Rodada em andamento...';
    elMultiplicador.textContent = '1.00x';
    elMultiplicador.className = 'multiplier';
    modalResultado.style.display = 'none';

    // Polling a cada 50ms
    pollInterval = setInterval(pollStatus, 50);

  } catch (e) {
    elSubLabel.textContent = e.message;
    elBtnIniciar.disabled = false;
    elBtnSacar.disabled = true;
    elInputAposta.disabled = false;
  }
}

// ===== POLLING =====
async function pollStatus() {
  if (!rodadaAtiva || !rodadaId) return;

  try {
    const data = await api(`rodada/status?id=${rodadaId}`);

    multiplicadorAtual = data.multiplicador;
    elMultiplicador.textContent = multiplicadorAtual.toFixed(2) + 'x';
    atualizarCor(multiplicadorAtual);

    pontosGrafico.push(multiplicadorAtual);
    if (multiplicadorAtual > maxYRef) maxYRef = multiplicadorAtual;
    desenharGrafico();

    document.body.style.filter = multiplicadorAtual > 3
      ? `brightness(${1 + Math.sin(Date.now() / 100) * 0.04})`
      : 'brightness(1)';

    if (data.crashed) {
      clearInterval(pollInterval);
      finalizarCrash();
    }
  } catch (e) {
    console.error('Poll error:', e);
  }
}

// ===== SACAR =====
async function sacar() {
  if (!rodadaAtiva || !rodadaId) return;

  clearInterval(pollInterval);
  document.body.style.filter = 'brightness(1)';

  try {
    const data = await api('rodada/sacar', 'POST', { rodadaId });

    rodadaAtiva = false;
    saldo = data.saldoNovo;
    atualizarSaldo();

    elBtnIniciar.disabled = false;
    elBtnSacar.disabled = true;
    elInputAposta.disabled = false;

    adicionarHistorico(`Sacou ${data.multiplicador.toFixed(2)}x`, true);
    mostrarResultado(true, data.pagamento, data.multiplicador);

  } catch (e) {
    elSubLabel.textContent = e.message;
    // Reiniciar polling se falhou
    pollInterval = setInterval(pollStatus, 50);
  }
}

// ===== FINALIZAR =====
function finalizarCrash() {
  rodadaAtiva = false;
  elBtnIniciar.disabled = false;
  elBtnSacar.disabled = true;
  elInputAposta.disabled = false;
  document.body.style.filter = 'brightness(1)';

  adicionarHistorico(`Crash ${crashPoint.toFixed(2)}x`, false);
  mostrarResultado(false, 0, crashPoint);
}

// ===== UI HELPERS =====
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
}

function atualizarCor(val) {
  elMultiplicador.className = 'multiplier';
  if (val >= 5) elMultiplicador.classList.add('warning');
  if (val >= 10) elMultiplicador.classList.add('danger');
}

function atualizarSaldo() {
  elSaldo.textContent = saldo.toLocaleString('pt-BR');
  elAposta.textContent = aposta.toLocaleString('pt-BR');
}

function adicionarHistorico(valor, ehVitoria) {
  const item = document.createElement('div');
  item.className = `history-item ${ehVitoria ? 'win' : 'loss'}`;
  item.textContent = valor;
  elHistorico.prepend(item);
  if (elHistorico.children.length > 8) elHistorico.removeChild(elHistorico.lastChild);
}

function mostrarResultado(ganhou, valor, mult) {
  modalResultado.style.display = 'flex';
  const elValor = document.getElementById('modalValor');
  const elMsg = document.getElementById('modalMsg');

  if (ganhou) {
    elValor.textContent = `+${valor} pts`;
    elValor.className = 'result-big win';
    elMsg.textContent = `Você sacou a ${mult.toFixed(2)}x`;
  } else {
    elValor.textContent = `-${aposta} pts`;
    elValor.className = 'result-big loss';
    elMsg.textContent = `Crash em ${mult.toFixed(2)}x`;
  }
}

function fecharResultado() { modalResultado.style.display = 'none'; }

// Teclado
document.addEventListener('keydown', e => {
  if (e.code === 'Space' && rodadaAtiva) sacar();
});

// Inicializa
init();
