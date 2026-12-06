/* =========================
   ÁUDIO DO JOGO
   Síntese via Web Audio API — sem arquivos externos.
   ========================= */

const Som = (() => {
  let ctx = null;
  let master = null;
  let sfx = null;
  let music = null;
  let seqTimer = null;
  let proximoTempo = 0;
  let passoAtual = 0;
  let tocando = false;

  let mutado = localStorage.getItem('som_mudo') === '1';
  let musicaLigada = localStorage.getItem('som_musica') !== '0'; // ligada por padrão

  // ---------- DESBLOQUEIO ----------
  // Navegadores exigem um clique do usuário antes de criar áudio.
  function desbloquear() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();

      master = ctx.createGain();
      master.gain.value = mutado ? 0 : 1;
      master.connect(ctx.destination);

      sfx = ctx.createGain();
      sfx.gain.value = 0.55;
      sfx.connect(master);

      music = ctx.createGain();
      music.gain.value = 0.18;          // música de fundo (afina p/ caixa de som do celular)
      music.connect(master);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  // ---------- DESBLOQUEIO NO PRIMEIRO TOQUE (MOBILE) ----------
  // iOS/Android só liberam áudio dentro de um gesto real. Sem isso, o
  // contexto nasce "suspended" quando o login é automático (token) e a
  // música fica muda até o usuário reiniciar a página.
  function instalarDesbloqueioToque() {
    const eventos = ['touchstart', 'touchend', 'mousedown', 'keydown', 'pointerdown'];
    const handler = () => {
      if (!ctx) return;                       // áudio ainda não foi solicitado
      if (ctx.state !== 'suspended') return;
      ctx.resume().then(() => {
        // evita a rajada de notas atrasadas acumuladas durante a suspensão
        if (proximoTempo < ctx.currentTime) proximoTempo = ctx.currentTime + 0.05;
        if (musicaLigada && !mutado && !tocando) tocarMusica();
      }).catch(() => { /* negado pelo navegador — o próximo toque tenta de novo */ });
    };
    eventos.forEach(ev => document.addEventListener(ev, handler, true));
  }

  function ativo() {
    return !!ctx && ctx.state === 'running' && !mutado;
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
    ruido(t, 0.05, 600, 1600, 0.30);
    // "CHING" — sino metálico (acorde brilhante)
    sino(t + 0.03, 1568, 0.55, 0.26);
    sino(t + 0.035, 2093, 0.50, 0.18);
    sino(t + 0.04, 3136, 0.35, 0.10);

    // segundo "ka-ching" (a gaveta fechando)
    ruido(t + 0.16, 0.05, 900, 2600, 0.26);
    sino(t + 0.20, 1568, 0.70, 0.28);
    sino(t + 0.205, 2349, 0.60, 0.18);
    sino(t + 0.21, 3520, 0.40, 0.09);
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
    g.gain.setValueAtTime(0.45, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    osc.connect(g); g.connect(music);
    osc.start(t); osc.stop(t + 0.22);
  }

  function prato(t, vol, curto) {
    if (!ativo()) return;
    ruido(t, curto ? 0.035 : 0.10, 5000, 9000, vol, music);
  }

  function caixa1(t) { // "snare" — ruído com corpo
    if (!ativo()) return;
    ruido(t, 0.11, 1400, 4200, 0.22, music);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(190, t);
    g.gain.setValueAtTime(0.16, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.10);
    osc.connect(g); g.connect(music);
    osc.start(t); osc.stop(t + 0.14);
  }

  function tocarPasso(i, t) {
    const barra = Math.floor(i / 16);   // 0..3
    const p = i % 16;                   // 0..15
    const ac = ACORDES[barra];

    // BASSO — nas quatro batidas
    if (p % 4 === 0) nota(t, ac.basso, 0.30, 'triangle', 0.34, 700);

    // ARPEGGIO — semicolcheias
    const idx = PADRAO_ARP[p % PADRAO_ARP.length];
    nota(t, ac.arp[idx], 0.13, 'square', 0.085, 2800);

    // BATERIA
    if (p === 0 || p === 8 || p === 11) kick(t);
    if (p === 4 || p === 12) caixa1(t);
    if (p % 2 === 0) prato(t, p % 4 === 0 ? 0.11 : 0.06, true);
  }

  function agendar() {
    if (!ctx || !tocando) return;
    while (proximoTempo < ctx.currentTime + 0.12) {
      if (proximoTempo > 0) tocarPasso(passoAtual, proximoTempo);
      proximoTempo += PASSO;
      passoAtual = (passoAtual + 1) % BARRAS;
    }
  }

  function tocarMusica() {
    if (!musicaLigada) return;
    if (!desbloquear()) return;
    if (tocando) return;
    tocando = true;
    passoAtual = 0;
    proximoTempo = ctx.currentTime + 0.08;
    agendar();
    seqTimer = setInterval(agendar, 45);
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
    return mutado;
  }

  function alternarMusica() {
    musicaLigada = !musicaLigada;
    localStorage.setItem('som_musica', musicaLigada ? '1' : '0');
    if (musicaLigada) tocarMusica();
    else pararMusica();
    return musicaLigada;
  }

  // Pausa quando a aba some (economiza bateria)
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    if (document.hidden) {
      if (tocando) ctx.suspend();
    } else {
      // No iOS o resume() fora de um gesto é recusado — o ouvinte de toque
      // instalado abaixo tenta de novo no primeiro contato com a tela.
      ctx.resume().then(() => {
        if (proximoTempo < ctx.currentTime) proximoTempo = ctx.currentTime + 0.05;
      }).catch(() => {});
    }
  });

  instalarDesbloqueioToque();

  return {
    desbloquear,
    caixa,
    tocarMusica,
    pararMusica,
    alternarMute,
    alternarMusica,
    get mutado() { return mutado; },
    get musicaLigada() { return musicaLigada; }
  };
})();
