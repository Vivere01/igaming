/* =========================
   ÁUDIO DO JOGO
   Síntese via Web Audio API — sem arquivos externos.

   REGRA DO iOS: o AudioContext precisa ser CRIADO dentro de um gesto
   do usuário. Criar fora do gesto e chamar resume() depois é recusado
   em silêncio — por isso a música não tocava no celular.
   ========================= */

const Som = (() => {
  let ctx = null;
  let master = null;
  let limiter = null;
  let sfx = null;
  let music = null;
  let seqTimer = null;
  let proximoTempo = 0;
  let passoAtual = 0;
  let tocando = false;

  let mutado = localStorage.getItem('som_mudo') === '1';
  let musicaDesejada = localStorage.getItem('som_musica') !== '0'; // ligada por padrão
  let noJogo = false;   // só avisa "toque para ativar" depois que ele entra na partida

  // ---------- CONTEXTO (sempre dentro de um gesto) ----------
  function criarContexto() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;

    ctx = new AC();

    // Limitador: evita estouro quando música + caixa registradora tocam juntas
    limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -8;
    limiter.knee.value = 14;
    limiter.ratio.value = 6;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.25;
    limiter.connect(ctx.destination);

    master = ctx.createGain();
    master.gain.value = mutado ? 0 : 1;
    master.connect(limiter);

    sfx = ctx.createGain();
    sfx.gain.value = 0.75;
    sfx.connect(master);

    music = ctx.createGain();
    music.gain.value = 0.45;           // era 0.18 — inaudível no alto-falante do celular
    music.connect(master);

    return ctx;
  }

  function ativo() {
    return !!ctx && ctx.state === 'running' && !mutado;
  }

  // Tenta destravar. Só funciona quando chamado DENTRO de um gesto.
  function desbloquear() {
    criarContexto();
    if (!ctx) return null;
    if (ctx.state === 'suspended') {
      ctx.resume().then(() => aoRodar()).catch(() => {});
    }
    if (ctx.state === 'running') aoRodar();
    return ctx;
  }

  function aoRodar() {
    // evita a rajada de notas atrasadas acumuladas durante a suspensão
    if (ctx && proximoTempo < ctx.currentTime) proximoTempo = ctx.currentTime + 0.05;
    esconderAviso();
    if (musicaDesejada && !mutado) agendarMusica();
  }

  // ---------- AVISO VISUAL ----------
  // Diz ao jogador o que falta fazer. Sem isso ele nunca sabe por que está mudo.
  let avisoEl = null;

  function mostrarAviso() {
    if (avisoEl || !noJogo || !musicaDesejada || mutado) return;
    if (!document.body) return;

    avisoEl = document.createElement('button');
    avisoEl.type = 'button';
    avisoEl.id = 'avisoSom';
    avisoEl.textContent = '🔊 Toque para ativar o som';
    avisoEl.addEventListener('click', e => { e.stopPropagation(); desbloquear(); }, true);
    document.body.appendChild(avisoEl);
    requestAnimationFrame(() => avisoEl && avisoEl.classList.add('on'));
  }

  function esconderAviso() {
    if (!avisoEl) return;
    const el = avisoEl;
    avisoEl = null;
    el.classList.remove('on');
    setTimeout(() => el.remove(), 400);
  }

  function atualizarAviso() {
    const precisa = noJogo && musicaDesejada && !mutado && (!ctx || ctx.state !== 'running');
    if (precisa) mostrarAviso();
    else esconderAviso();
  }

  // ---------- DESBLOQUEIO NO PRIMEIRO TOQUE ----------
  // O contexto é criado AQUI, dentro do gesto, que é o que o iOS exige.
  function instalarDesbloqueioToque() {
    const eventos = ['touchstart', 'touchend', 'mousedown', 'keydown', 'pointerdown', 'click'];
    const handler = () => {
      if (!musicaDesejada && !mutado && !ctx) return;  // nada a tocar ainda
      desbloquear();
    };
    eventos.forEach(ev => document.addEventListener(ev, handler, true));
  }

  // ---------- PRIMITIVAS ----------
  function nota(t, freq, dur, tipo, vol, corte) {
    if (!ativo()) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const f = ctx.createBiquadFilter();

    osc.type = tipo || 'sine';
    osc.frequency.setValueAtTime(freq, t);

    f.type = 'lowpass';
    f.frequency.setValueAtTime(corte || 4000, t);

    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    osc.connect(f); f.connect(g); g.connect(music);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  function ruido(t, dur, f1, f2, vol, alvo) {
    if (!ativo()) return;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    const src = ctx.createBufferSource();
    src.buffer = buf;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(f1, t);
    bp.frequency.exponentialRampToValueAtTime(Math.max(40, f2), t + dur);
    bp.Q.value = 1.1;

    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    src.connect(bp); bp.connect(g); g.connect(alvo || sfx);
    src.start(t);
  }

  // =====================================================
  //  CAIXA REGISTRADORA — "ka-ching!" no saque
  // =====================================================
  function caixa() {
    if (!desbloquear() || mutado) return;
    const t = ctx.currentTime + 0.001;

    // "KA" — mecanismo girando
    ruido(t, 0.05, 600, 1600, 0.34);
    // "CHING" — sino metálico (acorde brilhante)
    sino(t + 0.03, 1568, 0.55, 0.30);
    sino(t + 0.035, 2093, 0.50, 0.21);
    sino(t + 0.04, 3136, 0.35, 0.12);

    // segundo "ka-ching" (a gaveta fechando)
    ruido(t + 0.16, 0.05, 900, 2600, 0.30);
    sino(t + 0.20, 1568, 0.70, 0.32);
    sino(t + 0.205, 2349, 0.60, 0.21);
    sino(t + 0.21, 3520, 0.40, 0.10);
  }

  function sino(t, freq, dur, vol) {
    if (!ativo()) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g); g.connect(sfx);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  // =====================================================
  //  MÚSICA DE FUNDO — loop chiptune (4 compassos)
  // =====================================================
  const BPM = 116;
  const PASSO = 60 / BPM / 4;           // semicolcheia
  const BARRAS = 64;                     // 64 passos = 4 compassos

  // Am → F → C → G  (um compasso cada)
  const ACORDES = [
    { basso: 110.00, arp: [440.00, 523.25, 659.25, 880.00] },  // Am
    { basso: 87.31,  arp: [349.23, 440.00, 523.25, 698.46] },  // F
    { basso: 130.81, arp: [523.25, 659.25, 783.99, 1046.50] }, // C
    { basso: 98.00,  arp: [392.00, 493.88, 587.33, 783.99] }   // G
  ];
  const PADRAO_ARP = [0, 1, 2, 3, 2, 1];   // sobe e desce

  function kick(t) {
    if (!ativo()) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(150, t);
    osc.frequency.exponentialRampToValueAtTime(45, t + 0.13);
    g.gain.setValueAtTime(0.5, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    osc.connect(g);
    g.connect(music);
    osc.start(t); osc.stop(t + 0.22);
  }

  function prato(t, vol, curto) {
    if (!ativo()) return;
    ruido(t, curto ? 0.035 : 0.10, 5000, 9000, vol, music);
  }

  function caixa1(t) { // "snare" — ruído com corpo
    if (!ativo()) return;
    ruido(t, 0.11, 1400, 4200, 0.26, music);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(190, t);
    g.gain.setValueAtTime(0.20, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.10);
    osc.connect(g); g.connect(music);
    osc.start(t); osc.stop(t + 0.14);
  }

  function tocarPasso(i, t) {
    const barra = Math.floor(i / 16);   // 0..3
    const p = i % 16;                   // 0..15
    const ac = ACORDES[barra];

    // BASSO — nas quatro batidas
    if (p % 4 === 0) nota(t, ac.basso, 0.30, 'triangle', 0.40, 700);

    // ARPEGGIO — semicolcheias
    const idx = PADRAO_ARP[p % PADRAO_ARP.length];
    nota(t, ac.arp[idx], 0.13, 'square', 0.13, 2800);

    // BATERIA
    if (p === 0 || p === 8 || p === 11) kick(t);
    if (p === 4 || p === 12) caixa1(t);
    if (p % 2 === 0) prato(t, p % 4 === 0 ? 0.13 : 0.07, true);
  }

  function agendar() {
    if (!ctx || !tocando) return;
    while (proximoTempo < ctx.currentTime + 0.12) {
      if (proximoTempo > 0) tocarPasso(passoAtual, proximoTempo);
      proximoTempo += PASSO;
      passoAtual = (passoAtual + 1) % BARRAS;
    }
  }

  function agendarMusica() {
    if (!ctx || !musicaDesejada || mutado) return;
    if (tocando) return;
    tocando = true;
    passoAtual = 0;
    proximoTempo = ctx.currentTime + 0.08;
    agendar();
    seqTimer = setInterval(agendar, 45);
  }

  // Ponto de entrada chamado pelo jogo (costuma vir FORA de um gesto).
  // Só respeita a preferência e tenta tocar — a criação real do contexto
  // acontece no primeiro toque do jogador.
  function tocarMusica() {
    if (!musicaDesejada || mutado) { atualizarAviso(); return false; }
    if (ctx && ctx.state === 'running') { agendarMusica(); atualizarAviso(); return true; }
    desbloquear();
    atualizarAviso();
    return tocando;
  }

  // O jogo chama quando o jogador entra na partida: a partir daqui
  // faz sentido mostrar o aviso "toque para ativar o som".
  function liberar() {
    noJogo = true;
    return tocarMusica();
  }

  function pararMusica() {
    tocando = false;
    if (seqTimer) { clearInterval(seqTimer); seqTimer = null; }
  }

  // ---------- CONTROLES ----------
  function alternarMute() {
    mutado = !mutado;
    localStorage.setItem('som_mudo', mutado ? '1' : '0');
    if (master) master.gain.value = mutado ? 0 : 1;
    if (!mutado) { desbloquear(); agendarMusica(); }
    else pararMusica();
    atualizarAviso();
    return mutado;
  }

  function alternarMusica() {
    musicaDesejada = !musicaDesejada;
    localStorage.setItem('som_musica', musicaDesejada ? '1' : '0');
    if (musicaDesejada) { desbloquear(); agendarMusica(); }
    else pararMusica();
    atualizarAviso();
    return musicaDesejada;
  }

  // Pausa quando a aba some (economiza bateria)
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    if (document.hidden) {
      if (tocando) ctx.suspend();
    } else {
      // Fora de um gesto o iOS recusa — o ouvinte de toque tenta de novo.
      ctx.resume().then(() => aoRodar()).catch(() => atualizarAviso());
    }
  });

  // Recarregou a página com o áudio desligado pelo sistema
  window.addEventListener('pageshow', () => setTimeout(atualizarAviso, 300));

  instalarDesbloqueioToque();

  // Vigia o estado: se a música deveria tocar e não está tocando, avisa.
  setInterval(atualizarAviso, 1500);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', atualizarAviso);
  } else {
    setTimeout(atualizarAviso, 500);
  }

  return {
    desbloquear,
    caixa,
    tocarMusica,
    liberar,
    pararMusica,
    alternarMute,
    alternarMusica,
    get mutado() { return mutado; },
    get musicaLigada() { return musicaDesejada; },
    get destravado() { return !!ctx && ctx.state === 'running'; }
  };
})();
