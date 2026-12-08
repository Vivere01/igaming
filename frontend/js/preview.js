/* ============================================================
   PRÉVIA ANIMADA DA TELA DE LOGIN  (stinger)
   ------------------------------------------------------------
   Rodada 100% roteirizada no cliente:
     espera -> aposta de R$ 1.000 -> voo até 10.00x
     -> SAQUE de R$ 10.000 -> reinicia
   Nenhuma chamada de API, nenhum resultado de jogo real.
   Para: sozinho quando a tela de login some (entrou no jogo)
   e volta quando o jogador sai da conta.
   ============================================================ */

(function () {
  'use strict';

  const auth = document.getElementById('authScreen');
  const cv = document.getElementById('pvCanvas');
  if (!auth || !cv || !cv.getContext) return;

  const ctx       = cv.getContext('2d');
  const elMulti   = document.getElementById('pvMulti');
  const elSub     = document.getElementById('pvSub');
  const elChip    = document.getElementById('pvChip');
  const elBtn     = document.getElementById('pvBtn');
  const elSaque   = document.getElementById('pvSaque');
  const elSaqueV  = document.getElementById('pvSaqueVal');

  // ---------- roteiro (ms) ----------
  const T_APOSTA = 2800;   // espera / apostas abertas
  const T_VOO    = 6800;   // subida até 10.00x
  const T_SAQUE  = 3400;   // destaque do saque
  const T_RESET  = 650;    // transição de volta ao início
  const T_PREMIO = 230;    // "aperto" do botão antes do overlay

  const ALVO    = 10;      // multiplicador final da prévia
  const APOSTA  = 1000;    // R$ 1.000 -> 10x = R$ 10.000

  const semMovimento = !!(window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  // ---------- estado ----------
  let estado    = 'aposta';
  let tEstado   = performance.now();
  let w = 0, h = 0, dpr = 1;
  let particulas = [];
  let rodando    = false;

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  // Curva acelerada: 1.00x no início, 10.00x no fim.
  function multDe(p) {
    const x = clamp(p, 0, 1);
    return 1 + (ALVO - 1) * Math.pow(x, 1.7);
  }

  // Linha de base em "h - 26", topo em 22 — a curva sempre preenche a tela.
  function pontoY(v) {
    const base = h - 26;
    const topo = 22;
    return base - (clamp((v - 1) / (ALVO - 1), 0, 1) * (base - topo));
  }

  const brl = (n) => 'R$ ' + Math.round(n).toLocaleString('pt-BR');

  // ---------- medição ----------
  function medir() {
    const r = cv.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = Math.round(r.width);
    h = Math.round(r.height);
    cv.width  = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return true;
  }

  // ---------- desenho do bonequinho (mesma linguagem do jogo) ----------
  function membro(ox, oy, ang, comp, cor, larg) {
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

  function nota(x, y, t) {
    const bob = Math.sin(t / 130) * 3;
    ctx.save();
    ctx.translate(x, y + bob);

    const nw = 34, nh = 20;
    ctx.shadowColor = 'rgba(0,255,136,0.7)';
    ctx.shadowBlur = 12;
    ctx.fillStyle = '#00d96a';
    ctx.strokeStyle = '#7dffb8';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(-nw / 2, -nh / 2, nw, nh, 4);
    else ctx.rect(-nw / 2, -nh / 2, nw, nh);
    ctx.fill();
    ctx.stroke();
    ctx.shadowBlur = 0;

    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(-nw / 2 + 3, -nh / 2 + 3, 6, 5);
    ctx.fillRect(nw / 2 - 9, -nh / 2 + 3, 6, 5);
    ctx.fillRect(-nw / 2 + 3, nh / 2 - 8, 6, 5);
    ctx.fillRect(nw / 2 - 9, nh / 2 - 8, 6, 5);

    ctx.fillStyle = '#04351c';
    ctx.font = 'bold 13px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('$', 0, 1);
    ctx.restore();
  }

  function corredor(px, py, t, estado, ang) {
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(ang || 0);

    const caindo  = estado === 'crashed';
    const vitoria = estado === 'vitoria';

    if (caindo) {
      ctx.rotate(Math.min(1.4, (t % 900) / 400));
      ctx.globalAlpha = 0.85;
    }

    // Vitoria: pula no lugar com os dois braços erguidos
    const salto = vitoria ? -Math.abs(Math.sin(t / 190)) * 7 : 0;
    if (vitoria) ctx.translate(0, salto);

    const fase   = t / 52;
    const perna1 = caindo ? 0.7 : vitoria ? 0.22  : Math.sin(fase) * 1.05;
    const perna2 = caindo ? -0.5 : vitoria ? -0.22 : Math.sin(fase + Math.PI) * 1.05;
    const braco1 = caindo ? 1.9 : vitoria ? Math.PI - 0.42 : Math.sin(fase + Math.PI) * 0.9;
    const braco2 = caindo ? 2.2 : vitoria ? Math.PI + 0.42 : Math.sin(fase) * 0.9;

    const cor  = caindo ? '#ff5a5a' : '#ffffff';
    const larg = 2.3;

    // sombra no chão (sempre horizontal)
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

    ctx.beginPath();
    ctx.arc(0, -28, 5.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(0, -22);
    ctx.lineTo(0, -10);
    ctx.stroke();

    membro(0, -19, braco1, 9.5, cor, larg);
    membro(0, -19, braco2, 9.5, cor, larg);
    membro(0, -10, perna1, 11, cor, larg + 0.4);
    membro(0, -10, perna2, 11, cor, larg + 0.4);

    ctx.restore();
  }

  function trilho(rx, ry, bx, by, t, estado) {
    ctx.save();
    ctx.setLineDash([4, 5]);
    ctx.lineDashOffset = -t / 18;
    ctx.strokeStyle = estado === 'crashed' ? 'rgba(255,90,90,0.5)'
                                          : 'rgba(0,255,136,0.55)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(rx + 6, ry - 22);
    ctx.lineTo(bx - 16, by + 4);
    ctx.stroke();
    ctx.restore();
  }

  function linhaBase(tracejada) {
    const base = h - 26;
    ctx.save();
    ctx.strokeStyle = tracejada ? 'rgba(0,255,136,0.25)' : 'rgba(0,255,136,0.14)';
    ctx.lineWidth = 2;
    if (tracejada) ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(0, base);
    ctx.lineTo(w, base);
    ctx.stroke();
    ctx.restore();
  }

  // ---------- curva do voo ----------
  function amostras(pAtual) {
    const N = 80;
    const xs = [], ys = [];
    for (let i = 0; i < N; i++) {
      const fr = i / (N - 1);
      xs.push(fr * w);
      ys.push(pontoY(multDe(fr * pAtual)));
    }
    return { xs, ys, N };
  }

  function desenharVoo(pAtual, t, estado) {
    const { xs, ys, N } = amostras(pAtual);

    // área preenchida
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let i = 0; i < N; i++) ctx.lineTo(xs[i], ys[i]);
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fillStyle = 'rgba(0,255,136,0.08)';
    ctx.fill();

    // linha
    ctx.beginPath();
    ctx.strokeStyle = '#00ff88';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 0; i < N; i++) {
      if (i === 0) ctx.moveTo(xs[i], ys[i]);
      else ctx.lineTo(xs[i], ys[i]);
    }
    ctx.stroke();

    // ponta
    const lx = xs[N - 1], ly = ys[N - 1];
    ctx.beginPath();
    ctx.arc(lx, ly, 11, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,255,136,0.20)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(lx, ly, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#00ff88';
    ctx.fill();

    // boneco no meio da linha, inclinado na subida
    const meio = clamp(Math.round(0.54 * (N - 1)), 1, N - 2);
    const a = Math.max(0, meio - 1);
    const b = Math.min(N - 1, meio + 1);
    const ang = Math.atan2(ys[b] - ys[a], xs[b] - xs[a]);

    const notaIdx = Math.min(N - 1, meio + Math.max(2, Math.round(0.30 * (N - 1))));
    let bx = xs[notaIdx];
    let by = ys[notaIdx] - 36;
    if (bx + 24 > w - 6) bx = Math.max(26, w - 26);
    if (by < 20) by = 20;

    trilho(xs[meio], ys[meio], bx, by, t, estado);
    nota(bx, by, t);
    corredor(xs[meio], ys[meio], t, estado, ang);
  }

  // ---------- chuva de notas no saque ----------
  function criarParticulas() {
    particulas = [];
    if (semMovimento) return;
    for (let i = 0; i < 30; i++) {
      particulas.push({
        x: Math.random() * w,
        y: -14 - Math.random() * 70,
        vx: (Math.random() - 0.5) * 1.4,
        vy: 1.4 + Math.random() * 2.4,
        s: 4 + Math.random() * 5,
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.22,
        a: 0.55 + Math.random() * 0.45
      });
    }
  }

  function desenharParticulas() {
    for (const p of particulas) {
      ctx.save();
      ctx.globalAlpha = p.a;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = '#00d96a';
      ctx.strokeStyle = '#7dffb8';
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(-p.s, -p.s * 0.6, p.s * 2, p.s * 1.2, 2);
      else ctx.rect(-p.s, -p.s * 0.6, p.s * 2, p.s * 1.2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  function atualizarParticulas() {
    for (const p of particulas) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.03;
      p.rot += p.vr;
    }
    particulas = particulas.filter(p => p.y < h + 24);
  }

  // ---------- textos ----------
  function setMulti(mult) {
    const cls = 'pv-multi' +
      (mult >= 5 ? ' perigo' : mult >= 2 ? ' aviso' : '');
    if (elMulti.className !== cls) elMulti.className = cls;
    const txt = mult.toFixed(2) + 'x';
    if (elMulti.textContent !== txt) elMulti.textContent = txt;
  }

  function setSub(txt) {
    if (elSub.textContent !== txt) elSub.textContent = txt;
  }

  function alternar(el, cls, on) {
    if (!el) return;
    if (on) el.classList.add(cls);
    else el.classList.remove(cls);
  }

  // ---------- máquina de estados ----------
  function trocar(novo) {
    estado = novo;
    tEstado = performance.now();

    if (novo === 'aposta') {
      alternar(elChip, 'on', false);
      alternar(elBtn, 'on', false);
      alternar(elBtn, 'pressed', false);
      alternar(elSaque, 'on', false);
      elSaqueV.textContent = 'R$ 0';
      particulas = [];
      setMulti(1);
      setSub('Aguardando apostas…');
    }

    if (novo === 'voo') {
      alternar(elChip, 'on', true);
      alternar(elBtn, 'on', true);
      alternar(elSaque, 'on', false);
      setSub('Toque em SACAR para retirar');
    }

    if (novo === 'saque') {
      alternar(elBtn, 'on', false);
      alternar(elBtn, 'pressed', false);
      criarParticulas();
      setMulti(ALVO);
      setSub('Você sacou no ' + ALVO.toFixed(2) + 'x!');
      // ka-ching só se o áudio já estiver destravado pelo usuário
      try {
        if (typeof Som !== 'undefined' && Som.destravado) Som.caixa();
      } catch (e) { /* silêncio */ }
    }

    if (novo === 'reset') {
      alternar(elSaque, 'on', false);
      setSub('Preparando a próxima rodada…');
    }
  }

  function desenhar(agora) {
    // Mede só quando ainda não há tamanho — checar getBoundingClientRect
    // todo frame forçaria um reflow desnecessário.
    if (!w || !h) { if (!medir()) return; }

    const dt = agora - tEstado;
    const t = agora;
    ctx.clearRect(0, 0, w, h);

    // ---- espera ----
    if (estado === 'aposta') {
      linhaBase(true);
      const rx = w * 0.22;
      const ry = h - 26;
      const bx = Math.min(rx + 56, w - 26);
      const by = ry - 30;
      trilho(rx, ry, bx, by, t, 'idle');
      nota(bx, by, t);
      corredor(rx, ry, t, 'idle', 0);

      if (dt >= 1700) {
        alternar(elChip, 'on', true);
        setSub('Aposta registrada · ' + brl(APOSTA));
      }
      return;
    }

    // ---- voo ----
    if (estado === 'voo') {
      const p = clamp(dt / T_VOO, 0, 1);
      setMulti(multDe(p));
      desenharVoo(p, t, 'flying');
      return;
    }

    // ---- saque ----
    if (estado === 'saque') {
      desenharVoo(1, t, 'vitoria');

      atualizarParticulas();
      desenharParticulas();

      // "aperto" do botão e só depois o grande destaque
      if (dt < T_PREMIO) {
        alternar(elBtn, 'on', true);
        alternar(elBtn, 'pressed', true);
      } else {
        alternar(elBtn, 'on', false);
        alternar(elBtn, 'pressed', false);
        alternar(elSaque, 'on', true);

        const p = clamp((dt - T_PREMIO) / 850, 0, 1);
        const ease = 1 - Math.pow(1 - p, 3);
        elSaqueV.textContent = brl(APOSTA * ALVO * ease);
      }
      return;
    }

    // ---- transição de volta ----
    if (estado === 'reset') {
      ctx.save();
      ctx.globalAlpha = 1 - clamp(dt / T_RESET, 0, 1);
      desenharVoo(1, t, 'vitoria');
      ctx.restore();
    }
  }

  function passar(dt) {
    if (estado === 'aposta'   && dt >= T_APOSTA) trocar('voo');
    else if (estado === 'voo' && dt >= T_VOO)    trocar('saque');
    else if (estado === 'saque' && dt >= T_SAQUE) trocar('reset');
    else if (estado === 'reset' && dt >= T_RESET) trocar('aposta');
  }

  // ---------- loop (roda só quando a tela de login está visível) ----------
  function visivel() {
    return !document.hidden && auth.style.display !== 'none';
  }

  function frame(agora) {
    if (!visivel()) { rodando = false; return; }
    passar(agora - tEstado);
    desenhar(agora);
    requestAnimationFrame(frame);
  }

  function garantir() {
    if (rodando || !visivel()) return;
    rodando = true;
    tEstado = performance.now();   // zera o cronômetro ao (re)entrar
    requestAnimationFrame(frame);
  }

  // ---------- setup ----------
  function medirEIniciar() {
    medir();
    garantir();
  }

  window.addEventListener('resize', medirEIniciar);
  window.addEventListener('orientationchange', medirEIniciar);

  if (window.ResizeObserver) {
    try { new ResizeObserver(medir).observe(cv.parentElement || cv); } catch (e) {}
  }

  // Retoma quando o jogador sai da conta, volta para o login, ou quando a
  // aba volta a ficar visível (rAF não dispara em aba de fundo)
  setInterval(garantir, 400);
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) garantir();
  });

  medirEIniciar();

  // Pinta um quadro já na carga: se o rAF ainda não disparar (aba de fundo /
  // carregamento), o usuário vê a cena em vez de um retângulo preto.
  try { desenhar(performance.now()); } catch (e) { /* silêncio */ }
})();
