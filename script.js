// ══════════════════════════════════════════════════════
//  Brick Breaker — Neon Edition  |  script.js
// ══════════════════════════════════════════════════════

// ── Palette ──────────────────────────────────────────
const C = {
  cyan:   '#00E5FF', purple: '#7C3AED',
  pink:   '#FF2E88', green:  '#00FF88',
  gold:   '#FFD700', text:   '#F8FAFC',
};

// ── Canvas ───────────────────────────────────────────
const canvas = document.getElementById('gameCanvas');
const ctx    = canvas.getContext('2d');

// Fit canvas inside the viewport, keeping a 520:700 aspect ratio
function resizeCanvas() {
  const vw = window.innerWidth  - 16;
  const vh = window.innerHeight - 160; // leave room for HUD + controls
  const maxW = Math.min(vw, 520);
  const maxH = Math.min(vh, 700);
  // pick the dimension that fits first
  let cw = maxW;
  let ch = Math.round(cw * (700 / 520));
  if (ch > maxH) { ch = maxH; cw = Math.round(ch * (520 / 700)); }
  canvas.width  = cw;
  canvas.height = ch;
  // sync container size so overlays stay aligned
  const container = document.getElementById('canvasContainer');
  container.style.width  = cw + 'px';
  container.style.height = ch + 'px';
  // sync HUD width
  document.querySelector('.hud').style.width = cw + 'px';
  document.querySelector('.powerup-legend').style.width = cw + 'px';
  document.querySelector('.touch-controls').style.width = cw + 'px';
}

resizeCanvas();
window.addEventListener('resize', () => {
  resizeCanvas();
  if (state !== 'start') initLevel(false);
});

// ── DOM refs ─────────────────────────────────────────
const scoreDisplay   = document.getElementById('scoreDisplay');
const levelDisplay   = document.getElementById('levelDisplay');
const livesDisplay   = document.getElementById('livesDisplay');
const startScreen    = document.getElementById('startScreen');
const pauseScreen    = document.getElementById('pauseScreen');
const levelScreen    = document.getElementById('levelScreen');
const gameOverScreen = document.getElementById('gameOverScreen');
const winScreen      = document.getElementById('winScreen');
const levelTitle     = document.getElementById('levelTitle');
const levelBar       = document.getElementById('levelBar');
const finalScore     = document.getElementById('finalScore');
const finalLevel     = document.getElementById('finalLevel');
const winScore       = document.getElementById('winScore');

// ── Game State ────────────────────────────────────────
const TOTAL_LEVELS = 5;
let state = 'start'; // start | playing | paused | levelTransition | gameover | win
let score = 0, lives = 3, currentLevel = 1;
let animId = null;
let particles = [], lasers = [], powerUps = [];
let activePowerUps = {}; // { type: expiresAt }
let balls = [], bricks = [];
let paddle = {};
let shield = false;
let lastLaserTime = 0;
let stuckSince = 0; // timestamp when ball became stuck (for auto-launch hint)

// ── Input ─────────────────────────────────────────────
const keys  = {};
let touchPaddleX = null; // finger position mapped to canvas

document.addEventListener('keydown', e => {
  keys[e.code] = true;
  if (e.code === 'Space' || e.code === 'KeyP') {
    e.preventDefault();
    handleLaunchOrPause();
  }
  if (e.code === 'KeyR') restartGame();
});
document.addEventListener('keyup', e => { keys[e.code] = false; });

// Mouse moves paddle directly; click launches ball
canvas.addEventListener('mousemove', e => {
  const rect = canvas.getBoundingClientRect();
  touchPaddleX = (e.clientX - rect.left) * (canvas.width / rect.width);
});
canvas.addEventListener('click', e => {
  handleLaunchOrPause();
});

// Touch: drag anywhere on canvas → move paddle; tap → launch
let touchStartX = null;
canvas.addEventListener('touchstart', e => {
  e.preventDefault();
  const rect = canvas.getBoundingClientRect();
  touchStartX = e.touches[0].clientX;
  touchPaddleX = (e.touches[0].clientX - rect.left) * (canvas.width / rect.width);
}, { passive: false });

canvas.addEventListener('touchmove', e => {
  e.preventDefault();
  const rect = canvas.getBoundingClientRect();
  touchPaddleX = (e.touches[0].clientX - rect.left) * (canvas.width / rect.width);
}, { passive: false });

canvas.addEventListener('touchend', e => {
  e.preventDefault();
  const dx = e.changedTouches[0].clientX - (touchStartX || 0);
  if (Math.abs(dx) < 10) handleLaunchOrPause(); // tap = launch/pause
}, { passive: false });

// On-screen buttons
const leftBtn   = document.getElementById('leftBtn');
const rightBtn  = document.getElementById('rightBtn');
const launchBtn = document.getElementById('launchBtn');

function holdKey(code, el) {
  el.addEventListener('touchstart',  e => { e.preventDefault(); keys[code] = true;  }, { passive: false });
  el.addEventListener('touchend',    e => { e.preventDefault(); keys[code] = false; }, { passive: false });
  el.addEventListener('touchcancel', e => { e.preventDefault(); keys[code] = false; }, { passive: false });
  el.addEventListener('mousedown', () => keys[code] = true);
  el.addEventListener('mouseup',   () => keys[code] = false);
}
holdKey('ArrowLeft',  leftBtn);
holdKey('ArrowRight', rightBtn);
launchBtn.addEventListener('click', handleLaunchOrPause);
launchBtn.addEventListener('touchstart', e => { e.preventDefault(); handleLaunchOrPause(); }, { passive: false });

function handleLaunchOrPause() {
  if (state === 'start')   { startGame(); return; }
  // If any ball is stuck, launch it
  const stuck = balls.find(b => b.stuck);
  if (stuck) { launchBall(stuck); return; }
  // Otherwise toggle pause
  if (state === 'playing' || state === 'paused') togglePause();
}

// Button wiring
document.getElementById('startBtn').addEventListener('click', startGame);
document.getElementById('resumeBtn').addEventListener('click', togglePause);
document.getElementById('restartFromPause').addEventListener('click', restartGame);
document.getElementById('playAgainBtn').addEventListener('click', restartGame);
document.getElementById('winPlayAgainBtn').addEventListener('click', restartGame);

// ── Level config ──────────────────────────────────────
const LEVELS = [
  { rows: 4, cols: 8,  speedMult: 1.00, brickHp: 1 },
  { rows: 5, cols: 9,  speedMult: 1.18, brickHp: 1 },
  { rows: 5, cols: 9,  speedMult: 1.35, brickHp: 2 },
  { rows: 6, cols: 10, speedMult: 1.55, brickHp: 2 },
  { rows: 7, cols: 10, speedMult: 1.75, brickHp: 3 },
];

// ── Sizing helpers ────────────────────────────────────
function baseBallSpeed() {
  return canvas.width * 0.009 * LEVELS[currentLevel - 1].speedMult;
}
function getBallSpeed() {
  return activePowerUps['slow'] ? baseBallSpeed() * 0.60 : baseBallSpeed();
}
function getPaddleW() {
  const base = canvas.width * 0.20;
  return activePowerUps['expand'] ? base * 1.6 : base;
}
function getPaddleH() { return Math.max(10, canvas.height * 0.022); }

// ── Init ──────────────────────────────────────────────
function initPaddle() {
  paddle = {
    x: canvas.width / 2,
    y: canvas.height * 0.915,
    w: getPaddleW(),
    h: getPaddleH(),
    speed: canvas.width * 0.014,
  };
}

function makeBall(x, y, stuck) {
  return {
    x, y,
    vx: getBallSpeed() * (Math.random() < 0.5 ? 0.6 : -0.6),
    vy: -getBallSpeed(),
    r: Math.max(6, canvas.width * 0.015),
    stuck,
  };
}

function initBalls() {
  const bx = canvas.width / 2;
  const by = paddle.y - getPaddleH() / 2 - Math.max(6, canvas.width * 0.015) - 2;
  balls = [makeBall(bx, by, true)];
  stuckSince = Date.now();
}

function launchBall(ball) {
  ball.stuck = false;
  const spd = getBallSpeed();
  // Ensure always launches upward at a decent angle
  ball.vx = spd * (Math.random() < 0.5 ? 0.7 : -0.7);
  ball.vy = -spd;
}

function initBricks() {
  const lvl = LEVELS[currentLevel - 1];
  bricks = [];
  const cw = canvas.width, ch = canvas.height;
  const padX = cw * 0.025, gapX = cw * 0.010, gapY = ch * 0.008;
  const topY  = ch * 0.06;
  const bw = (cw - padX * 2 - gapX * (lvl.cols - 1)) / lvl.cols;
  const bh = Math.max(12, ch * 0.038);

  for (let r = 0; r < lvl.rows; r++) {
    for (let c = 0; c < lvl.cols; c++) {
      if (currentLevel >= 4 && (r + c) % 3 === 0 && r < 2) continue;
      const hp = lvl.brickHp;
      bricks.push({
        x: padX + c * (bw + gapX),
        y: topY  + r * (bh + gapY),
        w: bw, h: bh,
        hp, maxHp: hp,
        alive: true,
        colorPhase: (r * lvl.cols + c) / (lvl.rows * lvl.cols),
        shakeT: 0,
      });
    }
  }
}

function initLevel(resetBalls = true) {
  particles = []; lasers = []; powerUps = [];
  activePowerUps = {}; shield = false;
  touchPaddleX = null;
  initPaddle();
  if (resetBalls) initBalls();
  initBricks();
  updateHUD();
}

// ── Power-ups ─────────────────────────────────────────
const PU_TYPES = [
  { type: 'expand', color: C.green,  label: 'W',  duration: 10000 },
  { type: 'slow',   color: C.cyan,   label: 'S',  duration: 8000  },
  { type: 'multi',  color: C.pink,   label: 'M',  duration: 0     },
  { type: 'laser',  color: C.gold,   label: 'L',  duration: 8000  },
  { type: 'shield', color: C.purple, label: 'SH', duration: 12000 },
];

function spawnPowerUp(x, y) {
  if (Math.random() > 0.22) return;
  const pu = PU_TYPES[Math.floor(Math.random() * PU_TYPES.length)];
  powerUps.push({ x, y, vy: canvas.height * 0.004, r: canvas.width * 0.024, ...pu });
}

function applyPowerUp(pu) {
  if (pu.type === 'multi') {
    const src = balls[0];
    if (src) {
      for (let i = 0; i < 2; i++) {
        const spd = getBallSpeed();
        const angle = -Math.PI / 2 + (i === 0 ? 0.6 : -0.6);
        balls.push({ x: src.x, y: src.y,
          vx: Math.cos(angle) * spd, vy: Math.sin(angle) * spd,
          r: src.r, stuck: false });
      }
    }
    burst(pu.x, pu.y, C.pink, 18); return;
  }
  if (pu.type === 'shield') { shield = true; }
  activePowerUps[pu.type] = Date.now() + pu.duration;
  burst(pu.x, pu.y, pu.color, 14);
}

function updatePowerUpTimers() {
  const now = Date.now();
  for (const [k, exp] of Object.entries(activePowerUps)) {
    if (now > exp) { delete activePowerUps[k]; if (k === 'shield') shield = false; }
  }
}

// ── Lasers ────────────────────────────────────────────
function fireLaser() {
  if (!activePowerUps['laser']) return;
  const now = Date.now();
  if (now - lastLaserTime < 350) return;
  lastLaserTime = now;
  const lw = canvas.width * 0.008;
  const offX = paddle.w * 0.35;
  lasers.push({ x: paddle.x - offX, y: paddle.y - paddle.h / 2, w: lw, vy: -canvas.height * 0.020 });
  lasers.push({ x: paddle.x + offX, y: paddle.y - paddle.h / 2, w: lw, vy: -canvas.height * 0.020 });
}

// ── Particles ─────────────────────────────────────────
function burst(x, y, color, n) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const s = (Math.random() * 3 + 1) * (canvas.width / 520);
    particles.push({ x, y,
      vx: Math.cos(a) * s, vy: Math.sin(a) * s,
      r: (Math.random() * 2.5 + 1) * (canvas.width / 520),
      color, life: 45 + Math.random() * 20 });
  }
}

function updateParticles() {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x += p.vx; p.y += p.vy; p.vy += 0.06; p.life--;
    if (p.life <= 0) particles.splice(i, 1);
  }
}

function drawParticles() {
  for (const p of particles) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, p.life / 60);
    ctx.fillStyle = p.color;
    ctx.shadowColor = p.color;
    ctx.shadowBlur = 6;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

// ── Collision ─────────────────────────────────────────
function circleRect(cx, cy, cr, rx, ry, rw, rh) {
  const nx = Math.max(rx, Math.min(cx, rx + rw));
  const ny = Math.max(ry, Math.min(cy, ry + rh));
  const dx = cx - nx, dy = cy - ny;
  return dx * dx + dy * dy < cr * cr;
}

// Bounce ball off a rect, push it out cleanly
function bounceOffRect(ball, rx, ry, rw, rh) {
  const nx = Math.max(rx, Math.min(ball.x, rx + rw));
  const ny = Math.max(ry, Math.min(ball.y, ry + rh));
  const dx = ball.x - nx;
  const dy = ball.y - ny;

  // Determine which axis to flip — whichever overlap is smaller
  const overlapX = ball.r - Math.abs(dx);
  const overlapY = ball.r - Math.abs(dy);

  if (overlapX < overlapY) {
    // Hit left or right face
    ball.vx = (dx >= 0 ? 1 : -1) * Math.abs(ball.vx);
    ball.x  += (dx >= 0 ? 1 : -1) * overlapX;
  } else {
    // Hit top or bottom face
    ball.vy = (dy >= 0 ? 1 : -1) * Math.abs(ball.vy);
    ball.y  += (dy >= 0 ? 1 : -1) * overlapY;
  }
}

// ── Update ────────────────────────────────────────────
function update() {
  if (state !== 'playing') return;
  updatePowerUpTimers();

  // ── Paddle ──
  paddle.w = getPaddleW();
  paddle.h = getPaddleH();
  const half = paddle.w / 2;

  if (keys['ArrowLeft'])  paddle.x -= paddle.speed;
  if (keys['ArrowRight']) paddle.x += paddle.speed;

  // Mouse / touch follows finger
  if (touchPaddleX !== null) paddle.x = touchPaddleX;

  paddle.x = Math.max(half, Math.min(canvas.width - half, paddle.x));

  // Laser fire
  if (activePowerUps['laser'] && (keys['Space'] || keys['KeyZ'])) fireLaser();

  // ── Balls ──
  for (let bi = balls.length - 1; bi >= 0; bi--) {
    const ball = balls[bi];

    if (ball.stuck) {
      // Keep stuck ball glued to paddle top
      ball.x = paddle.x;
      ball.y = paddle.y - paddle.h / 2 - ball.r - 1;
      // Auto-launch after 4 seconds so the ball never stays stuck forever
      if (Date.now() - stuckSince > 4000) launchBall(ball);
      continue;
    }

    ball.x += ball.vx;
    ball.y += ball.vy;

    // ── Wall bounces ──
    if (ball.x - ball.r < 0) {
      ball.x  = ball.r;
      ball.vx = Math.abs(ball.vx);
    }
    if (ball.x + ball.r > canvas.width) {
      ball.x  = canvas.width - ball.r;
      ball.vx = -Math.abs(ball.vx);
    }
    if (ball.y - ball.r < 0) {
      ball.y  = ball.r;
      ball.vy = Math.abs(ball.vy);   // bounce downward
    }

    // ── Paddle collision ──
    const px = paddle.x - paddle.w / 2;
    const py = paddle.y - paddle.h / 2;
    if (ball.vy > 0 && circleRect(ball.x, ball.y, ball.r, px, py, paddle.w, paddle.h)) {
      // Always reflect upward
      const hitFrac = (ball.x - paddle.x) / (paddle.w / 2); // -1..1
      const spd     = getBallSpeed();
      // Angle: centre = straight up, edges = ±60°
      const angle   = hitFrac * (Math.PI / 3); // max 60° off vertical
      ball.vx = Math.sin(angle) * spd;
      ball.vy = -Math.cos(angle) * spd;         // always negative (upward)
      ball.y  = py - ball.r - 1;                // push out so no re-trigger
      burst(ball.x, py, C.cyan, 5);
    }

    // ── Shield at bottom ──
    if (shield) {
      const sy = canvas.height * 0.97;
      if (ball.y + ball.r >= sy && ball.vy > 0) {
        ball.vy = -Math.abs(ball.vy);
        ball.y  = sy - ball.r - 1;
        burst(ball.x, sy, C.purple, 8);
      }
    }

    // ── Ball lost ──
    if (ball.y - ball.r > canvas.height) {
      balls.splice(bi, 1);
    }
  }

  // All balls gone → lose a life
  if (balls.length === 0) {
    lives--;
    updateHUD();
    if (lives <= 0) { gameOver(); return; }
    initBalls();
    stuckSince = Date.now();
  }

  // ── Brick collisions ──
  let bricksLeft = 0;
  for (const brick of bricks) {
    if (!brick.alive) continue;
    bricksLeft++;
    if (brick.shakeT > 0) brick.shakeT--;

    for (const ball of balls) {
      if (ball.stuck) continue;
      if (!circleRect(ball.x, ball.y, ball.r, brick.x, brick.y, brick.w, brick.h)) continue;
      bounceOffRect(ball, brick.x, brick.y, brick.w, brick.h);
      brick.hp--;
      brick.shakeT = 6;
      if (brick.hp <= 0) {
        brick.alive = false;
        bricksLeft--;
        score += 10 * currentLevel;
        spawnPowerUp(brick.x + brick.w / 2, brick.y + brick.h / 2);
        burst(brick.x + brick.w / 2, brick.y + brick.h / 2, getBrickColor(brick.colorPhase), 14);
        updateHUD();
      }
    }

    // Laser vs brick
    for (let li = lasers.length - 1; li >= 0; li--) {
      if (!brick.alive) continue;
      const l = lasers[li];
      if (l.x < brick.x + brick.w && l.x + l.w > brick.x &&
          l.y > brick.y && l.y < brick.y + brick.h) {
        brick.hp--;
        brick.shakeT = 4;
        lasers.splice(li, 1);
        if (brick.hp <= 0) {
          brick.alive = false;
          bricksLeft--;
          score += 10 * currentLevel;
          spawnPowerUp(brick.x + brick.w / 2, brick.y + brick.h / 2);
          burst(brick.x + brick.w / 2, brick.y + brick.h / 2, C.gold, 10);
          updateHUD();
        }
        break;
      }
    }
  }

  // Level complete
  if (bricksLeft === 0) {
    if (currentLevel >= TOTAL_LEVELS) { gameWin(); return; }
    currentLevel++;
    showLevelTransition();
    return;
  }

  // ── Lasers move ──
  for (let i = lasers.length - 1; i >= 0; i--) {
    lasers[i].y += lasers[i].vy;
    if (lasers[i].y < 0) lasers.splice(i, 1);
  }

  // ── Power-ups fall ──
  for (let i = powerUps.length - 1; i >= 0; i--) {
    const pu = powerUps[i];
    pu.y += pu.vy;
    const px = paddle.x - paddle.w / 2, py = paddle.y - paddle.h / 2;
    if (circleRect(pu.x, pu.y, pu.r, px, py, paddle.w, paddle.h)) {
      applyPowerUp(pu);
      powerUps.splice(i, 1);
    } else if (pu.y - pu.r > canvas.height) {
      powerUps.splice(i, 1);
    }
  }

  updateParticles();
}

// ── Drawing helpers ───────────────────────────────────
function lerpColor(a, b, t) {
  const p = v => parseInt(v, 16);
  const r = n => Math.round(n).toString(16).padStart(2, '0');
  const ar = p(a.slice(1,3)), ag = p(a.slice(3,5)), ab = p(a.slice(5,7));
  const br = p(b.slice(1,3)), bg = p(b.slice(3,5)), bb = p(b.slice(5,7));
  return '#' + r(ar+(br-ar)*t) + r(ag+(bg-ag)*t) + r(ab+(bb-ab)*t);
}
function getBrickColor(phase) {
  return phase < 0.5
    ? lerpColor(C.cyan,   C.purple, phase * 2)
    : lerpColor(C.purple, C.pink,   (phase - 0.5) * 2);
}

// ── Draw ──────────────────────────────────────────────
function drawBackground() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.strokeStyle = 'rgba(0,229,255,0.04)';
  ctx.lineWidth = 1;
  const gs = canvas.width / 13;
  for (let x = 0; x <= canvas.width;  x += gs) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, canvas.height); ctx.stroke(); }
  for (let y = 0; y <= canvas.height; y += gs) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvas.width, y); ctx.stroke(); }
  ctx.restore();
}

function drawBricks() {
  for (const b of bricks) {
    if (!b.alive) continue;
    const sx = b.shakeT > 0 ? (Math.random() - 0.5) * 3 : 0;
    const sy = b.shakeT > 0 ? (Math.random() - 0.5) * 2 : 0;
    ctx.save();
    ctx.translate(sx, sy);
    const col  = getBrickColor(b.colorPhase);
    const grad = ctx.createLinearGradient(b.x, b.y, b.x + b.w, b.y + b.h);
    grad.addColorStop(0, col);
    grad.addColorStop(1, lerpColor(col, '#000000', 0.4));
    ctx.shadowColor = col; ctx.shadowBlur = 8;
    const rr = b.h * 0.22;
    ctx.beginPath(); ctx.roundRect(b.x, b.y, b.w, b.h, rr);
    ctx.fillStyle = grad; ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.15)'; ctx.lineWidth = 1; ctx.stroke();
    // HP dots
    if (b.maxHp > 1) {
      const dr = b.h * 0.09, sp = dr * 2.8;
      const sx2 = b.x + b.w / 2 - ((b.maxHp - 1) * sp) / 2;
      for (let i = 0; i < b.maxHp; i++) {
        ctx.fillStyle = i < b.hp ? '#fff' : 'rgba(255,255,255,0.18)';
        ctx.beginPath(); ctx.arc(sx2 + i * sp, b.y + b.h / 2, dr, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.restore();
  }
}

function drawPaddle() {
  ctx.save();
  const pw = paddle.w, ph = paddle.h;
  const px = paddle.x - pw / 2, py = paddle.y - ph / 2;
  ctx.shadowColor = C.cyan; ctx.shadowBlur = 20;
  const g = ctx.createLinearGradient(px, 0, px + pw, 0);
  g.addColorStop(0, C.purple); g.addColorStop(0.5, C.cyan); g.addColorStop(1, C.purple);
  ctx.beginPath(); ctx.roundRect(px, py, pw, ph, ph / 2);
  ctx.fillStyle = g; ctx.fill();
  // Shine
  ctx.beginPath(); ctx.roundRect(px + pw * 0.12, py + 1, pw * 0.76, ph * 0.35, ph * 0.18);
  ctx.fillStyle = 'rgba(255,255,255,0.22)'; ctx.fill();
  ctx.restore();
}

function drawBalls() {
  for (const ball of balls) {
    ctx.save();
    ctx.shadowColor = C.cyan; ctx.shadowBlur = 24;
    const g = ctx.createRadialGradient(
      ball.x - ball.r * 0.3, ball.y - ball.r * 0.3, ball.r * 0.1,
      ball.x, ball.y, ball.r);
    g.addColorStop(0,   '#FFFFFF');
    g.addColorStop(0.55, C.cyan);
    g.addColorStop(1,   'rgba(0,229,255,0.2)');
    ctx.beginPath(); ctx.arc(ball.x, ball.y, ball.r, 0, Math.PI * 2);
    ctx.fillStyle = g; ctx.fill();
    ctx.restore();
  }
}

function drawLasers() {
  for (const l of lasers) {
    ctx.save();
    ctx.shadowColor = C.gold; ctx.shadowBlur = 14;
    ctx.fillStyle = C.gold;
    const lh = canvas.height * 0.028;
    ctx.beginPath(); ctx.roundRect(l.x - l.w / 2, l.y - lh, l.w, lh, l.w / 2);
    ctx.fill();
    ctx.restore();
  }
}

function drawPowerUps() {
  for (const pu of powerUps) {
    ctx.save();
    ctx.shadowColor = pu.color; ctx.shadowBlur = 14;
    ctx.beginPath(); ctx.arc(pu.x, pu.y, pu.r, 0, Math.PI * 2);
    ctx.fillStyle = pu.color + '30'; ctx.fill();
    ctx.strokeStyle = pu.color; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = pu.color;
    ctx.font = `bold ${pu.r * 0.85}px Segoe UI, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(pu.label, pu.x, pu.y);
    ctx.restore();
  }
}

function drawShield() {
  if (!shield) return;
  ctx.save();
  ctx.shadowColor = C.purple; ctx.shadowBlur = 18;
  ctx.strokeStyle = C.purple;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(0, canvas.height * 0.97);
  ctx.lineTo(canvas.width, canvas.height * 0.97);
  ctx.stroke();
  ctx.restore();
}

function drawActivePUBars() {
  const now   = Date.now();
  const items = Object.entries(activePowerUps);
  if (!items.length) return;
  const sz  = Math.max(12, canvas.width * 0.028);
  let   x   = sz * 0.3;
  const y   = canvas.height - sz * 0.3;
  for (const [type, exp] of items) {
    const pu   = PU_TYPES.find(p => p.type === type);
    if (!pu || !pu.duration) continue;
    const frac = Math.max(0, (exp - now) / pu.duration);
    const barW = sz * 3;
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath(); ctx.roundRect(x, y - sz, barW, sz * 0.9, sz * 0.2); ctx.fill();
    ctx.fillStyle = pu.color; ctx.shadowColor = pu.color; ctx.shadowBlur = 6;
    ctx.beginPath(); ctx.roundRect(x, y - sz, barW * frac, sz * 0.9, sz * 0.2); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.shadowBlur = 0;
    ctx.font = `bold ${sz * 0.6}px Segoe UI, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(pu.label, x + barW / 2, y - sz * 0.55);
    ctx.restore();
    x += barW + sz * 0.4;
  }
}

function drawLaunchHint() {
  // Only show when a ball is stuck and game is playing
  if (state !== 'playing') return;
  const stuck = balls.find(b => b.stuck);
  if (!stuck) return;

  // Pulsing opacity based on time
  const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 300);
  const fs = Math.max(11, canvas.width * 0.032);
  const cx = canvas.width / 2;
  const cy = stuck.y - stuck.r - fs * 2.2;

  ctx.save();
  ctx.globalAlpha = 0.55 + 0.45 * pulse;
  ctx.fillStyle = C.cyan;
  ctx.shadowColor = C.cyan;
  ctx.shadowBlur = 12;
  ctx.font = `bold ${fs}px Segoe UI, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('CLICK / TAP TO LAUNCH', cx, cy);

  // Countdown bar (4s auto-launch)
  const elapsed  = Math.min(1, (Date.now() - stuckSince) / 4000);
  const bw = canvas.width * 0.4;
  const bh = 3;
  const bx = cx - bw / 2;
  const by = cy + fs;
  ctx.globalAlpha = 0.35;
  ctx.fillStyle = 'rgba(255,255,255,0.2)';
  ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 2); ctx.fill();
  ctx.globalAlpha = 0.7;
  ctx.fillStyle = C.cyan;
  ctx.shadowBlur = 6;
  ctx.beginPath(); ctx.roundRect(bx, by, bw * elapsed, bh, 2); ctx.fill();
  ctx.restore();
}

function draw() {
  drawBackground();
  drawShield();
  drawBricks();
  drawPaddle();
  drawBalls();
  drawLasers();
  drawPowerUps();
  drawParticles();
  drawActivePUBars();
  drawLaunchHint();
}

// ── Game loop ─────────────────────────────────────────
function loop() {
  update();
  draw();
  animId = requestAnimationFrame(loop);
}

// ── State machine ─────────────────────────────────────
function startGame() {
  score = 0; lives = 3; currentLevel = 1;
  initLevel(true);
  stuckSince = Date.now();
  hideAllOverlays();
  state = 'playing';
  if (!animId) loop();
}

function restartGame() {
  if (animId) { cancelAnimationFrame(animId); animId = null; }
  score = 0; lives = 3; currentLevel = 1;
  initLevel(true);
  stuckSince = Date.now();
  hideAllOverlays();
  state = 'playing';
  loop();
}

function togglePause() {
  if (state === 'playing') {
    state = 'paused';
    pauseScreen.classList.remove('hidden');
  } else if (state === 'paused') {
    state = 'playing';
    pauseScreen.classList.add('hidden');
  }
}

function gameOver() {
  state = 'gameover';
  finalScore.textContent = score;
  finalLevel.textContent = currentLevel;
  gameOverScreen.classList.remove('hidden');
}

function gameWin() {
  state = 'win';
  winScore.textContent = score;
  winScreen.classList.remove('hidden');
}

function showLevelTransition() {
  state = 'levelTransition';
  levelTitle.textContent = 'LEVEL ' + currentLevel;
  levelScreen.classList.remove('hidden');
  levelBar.style.width = '0%';
  setTimeout(() => { levelBar.style.width = '100%'; }, 60);
  setTimeout(() => {
    levelScreen.classList.add('hidden');
    initLevel(true);
    stuckSince = Date.now();
    state = 'playing';
  }, 2300);
}

function hideAllOverlays() {
  [startScreen, pauseScreen, levelScreen, gameOverScreen, winScreen]
    .forEach(el => el.classList.add('hidden'));
}

function updateHUD() {
  scoreDisplay.textContent = score;
  levelDisplay.textContent = currentLevel;
  livesDisplay.textContent = '❤️'.repeat(Math.max(0, lives));
}

// ── Decorative background particles ──────────────────
(function spawnBgParticles() {
  const container = document.getElementById('bgParticles');
  const cols = [C.cyan, C.purple, C.pink];
  for (let i = 0; i < 20; i++) {
    const s  = document.createElement('span');
    const sz = Math.random() * 5 + 2;
    s.style.cssText =
      `width:${sz}px;height:${sz}px;left:${Math.random()*100}%;` +
      `background:${cols[i % 3]};` +
      `animation-duration:${7 + Math.random()*10}s;` +
      `animation-delay:${-Math.random()*14}s;`;
    container.appendChild(s);
  }
})();

// ── Boot ──────────────────────────────────────────────
initLevel(true);
loop();
updateHUD();
