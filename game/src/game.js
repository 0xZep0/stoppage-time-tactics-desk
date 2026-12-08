// STOPPAGE TIME — Floodlit Tactics Desk
// A 5v5, 90-second soccer game on a printed match-day technical sheet.
// One mechanic carries it: a physical tactics lever (ATTACK / BALANCE / DEFEND)
// reshapes your team's formation live, trading shape against stamina.
// Controls: WASD/arrows move · mouse aims · hold SPACE (or mouse) to charge a
// shot, release to shoot · J pass · 1/2/3 lever · SHIFT sprint · Q switch man.

const cv = document.getElementById('pitch');
const ctx = cv.getContext('2d');
const W = 960, H = 600;
const P = { x0: 60, x1: 900, y0: 50, y1: 550, mouth0: 252, mouth1: 348, depth: 26 };
const POSTS = [ [P.x0, P.mouth0], [P.x0, P.mouth1], [P.x1, P.mouth0], [P.x1, P.mouth1] ];

// ---------- seeded rng (deterministic screenshots) ----------
const params = new URLSearchParams(location.search);
let _s = (parseInt(params.get('seed') || '7', 10) >>> 0) || 7;
function rng(){ _s |= 0; _s = (_s + 0x6D2B79F5) | 0; let t = Math.imul(_s ^ (_s >>> 15), 1 | _s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const SHOT = params.get('shot'); // start | play | end | null

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const dist = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);
const lerp = (a, b, t) => a + (b - a) * t;

// ---------- audio (synthesised, no files) ----------
let AC = null, muted = false;
function audio(){ if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch(e){} } if (AC && AC.state === 'suspended') AC.resume(); return AC; }
function beep(freq, dur, type='sine', gain=0.12, slide=0){
  if (muted || !audio()) return;
  const t = AC.currentTime, o = AC.createOscillator(), g = AC.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
  g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(AC.destination); o.start(t); o.stop(t + dur);
}
function noiseBurst(dur=0.35, gain=0.1, freq=1800){
  if (muted || !audio()) return;
  const t = AC.currentTime, len = AC.sampleRate * dur, buf = AC.createBuffer(1, len, AC.sampleRate);
  const d = buf.getChannelData(0); for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  const src = AC.createBufferSource(); src.buffer = buf;
  const f = AC.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 2.5;
  const g = AC.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  src.connect(f).connect(g).connect(AC.destination); src.start(t);
}
const sfx = {
  kick(){ beep(130, 0.09, 'sine', 0.16, -70); },
  pass(){ beep(200, 0.06, 'sine', 0.08, -60); },
  post(){ beep(1750, 0.22, 'triangle', 0.1); },
  whistle(n=1){ for (let i = 0; i < n; i++) setTimeout(() => noiseBurst(0.32, 0.12, 2300), i * 380); },
  goal(){ noiseBurst(0.9, 0.14, 900); beep(523, 0.16, 'triangle', 0.1); setTimeout(() => beep(784, 0.28, 'triangle', 0.1), 130); },
  lever(){ beep(90, 0.07, 'square', 0.07); noiseBurst(0.05, 0.05, 600); },
};

// ---------- formations ----------
// v2: shapes are pushed to extremes so the lever reads in a still frame —
// ATTACK puts three men past halfway, DEFEND folds all four outfielders into
// a wall inside our own third, BALANCE holds two even lines.
const FORM = {
  attack:  [ [0.06,0.50], [0.34,0.50], [0.60,0.24], [0.60,0.76], [0.80,0.50] ],
  balance: [ [0.03,0.50], [0.18,0.30], [0.18,0.70], [0.40,0.50], [0.52,0.50] ],
  defend:  [ [0.03,0.50], [0.12,0.28], [0.12,0.72], [0.22,0.40], [0.22,0.60] ],
};
const ROLES = ['GK','DF','DF','MF','FW'];
const NUMS  = [1, 4, 5, 8, 9];
const slotXY = (fx, fy, team) => {
  const x = team === 0 ? P.x0 + fx * (P.x1 - P.x0) : P.x1 - fx * (P.x1 - P.x0);
  return [x, P.y0 + fy * (P.y1 - P.y0)];
};

function makeTeam(team){
  return FORM.balance.map((s, i) => {
    const [x, y] = slotXY(s[0], s[1], team);
    return { team, i, role: ROLES[i], num: NUMS[i], x, y, vx: 0, vy: 0, fx: s[0], fy: s[1],
             face: team === 0 ? 0 : Math.PI, dive: 0, cool: 0, lunge: 0 };
  });
}

// ---------- state ----------
const S = {
  phase: 'kickoff',        // kickoff | play | goal | fulltime
  phaseT: 0,
  clock: 90, golden: false,
  score: [0, 0], shots: [0, 0], passes: 0, poss: [0, 0],
  mode: 'balance', stamina: 100,
  home: makeTeam(0), away: makeTeam(1),
  ball: { x: 480, y: 300, vx: 0, vy: 0, owner: null, h: 0, lastTouch: 0 },
  ctrl: 4,                 // controlled home player index
  charging: false, power: 0,
  mouse: { x: 900, y: 300, down: false, seen: false },
  keys: {}, momentum: 0, flash: '', flashT: 0, dust: [],
  kickTeam: 0, switchT: 0, aiThink: 0, passTarget: null, protect: 0,
  // v2 feel systems: shape transition, ball trail, shake, hit-stop, net ripple,
  // celebration confetti, tackle rings, goal scorer hop
  shapeT: 0, shapeFrom: null, trail: [], shake: 0, freeze: 0,
  netT: 0, netSide: 0, netY: 300, confetti: [], rings: [], celebrateT: 0, celebrateTeam: 0,
  lastScore: [0, 0],
};
const allPlayers = () => [...S.home, ...S.away];

function setFormation(teamArr, mode, snap=false){
  const f = FORM[mode];
  teamArr.forEach((p, i) => {
    p.fx = f[i][0]; p.fy = f[i][1];
    if (snap){ const [x, y] = slotXY(p.fx, p.fy, p.team); p.x = x; p.y = y; p.vx = p.vy = 0; }
  });
}
function kickoff(teamWithBall){
  S.home = makeTeam(0); S.away = makeTeam(1);
  setFormation(S.home, S.mode, true);
  // keep the non-kicking forwards out of the centre circle so the first touch is fair
  S.away[4].x = 575; S.away[4].y = 300; S.away[3].x = 640; S.away[3].y = 250;
  S.home[3].x = 330; S.home[3].y = 350;
  S.ball.x = 480; S.ball.y = 300; S.ball.vx = S.ball.vy = 0; S.ball.h = 0;
  const fw = (teamWithBall === 0 ? S.home : S.away)[4];
  fw.x = 480 + (teamWithBall === 0 ? -16 : 16); fw.y = 300;
  S.ball.owner = fw; S.ball.lastTouch = teamWithBall;
  S.protect = 1.1; // first-touch protection: no steals right off the kickoff
  S.ctrl = 4; S.charging = false; S.power = 0;
  S.phase = 'kickoff'; S.phaseT = 0.9;
  setPhaseLabel(teamWithBall === 0 ? 'Kick-off — Desk XI' : 'Kick-off — Night Shift');
}
function resetMatch(){
  S.score = [0, 0]; S.shots = [0, 0]; S.passes = 0; S.poss = [0, 0];
  S.clock = 90; S.golden = false; S.stamina = 100; S.momentum = 0;
  S.mode = 'balance'; syncLevers();
  S.shapeT = 0; S.shapeFrom = null; S.trail = []; S.shake = 0; S.freeze = 0;
  S.netT = 0; S.confetti = []; S.rings = []; S.celebrateT = 0; S.lastScore = [0, 0];
  hideBanner(); kickoff(0); syncHUD();
}

// ---------- DOM ----------
const $ = id => document.getElementById(id);
function setPhaseLabel(t){ $('phaseLabel').textContent = t; }
function syncLevers(){
  document.querySelectorAll('.lever').forEach(b => b.classList.toggle('active', b.dataset.mode === S.mode));
  $('statShape').textContent = S.mode[0].toUpperCase() + S.mode.slice(1);
}
function showBanner(title, text, btn){
  $('bannerTitle').textContent = title; $('bannerText').innerHTML = text; $('bannerBtn').textContent = btn;
  $('banner').style.display = 'flex';
}
function hideBanner(){ $('banner').style.display = 'none'; }
function flipTile(id){
  const el = $(id); if (!el) return;
  el.classList.remove('flip'); void el.offsetWidth; el.classList.add('flip');
}
function fmtClock(){
  if (S.golden) return 'GG';
  const s = Math.max(0, Math.ceil(S.clock));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
function syncHUD(){
  if (!SHOT && S.score[0] !== S.lastScore[0]){ flipTile('scoreHome'); }
  if (!SHOT && S.score[1] !== S.lastScore[1]){ flipTile('scoreAway'); }
  S.lastScore = [S.score[0], S.score[1]];
  $('scoreHome').textContent = S.score[0]; $('scoreAway').textContent = S.score[1];
  $('clockNum').textContent = fmtClock();
  $('clockSub').textContent = S.golden ? 'Golden goal · next goal wins' : 'Match clock · brass';
  const frac = S.golden ? 1 : 1 - S.clock / 90;
  $('clockHand').style.transform = `rotate(${(-90 + frac * 360).toFixed(1)}deg)`;
  $('powerFill').style.width = (S.power * 100).toFixed(0) + '%';
  $('powerPct').textContent = Math.round(S.power * 100) + '%';
  const m = clamp(S.momentum, -1, 1);
  const mf = $('momFill');
  mf.style.left = (m >= 0 ? 50 : 50 + m * 50) + '%'; mf.style.width = Math.abs(m * 50) + '%';
  $('stamFill').style.width = S.stamina.toFixed(0) + '%';
  $('stamPct').textContent = Math.round(S.stamina) + '%';
  $('statShots').textContent = S.shots[0] + ' – ' + S.shots[1];
  const tot = S.poss[0] + S.poss[1];
  $('statPoss').textContent = (tot > 0 ? Math.round(S.poss[0] / tot * 100) : 50) + '%';
  $('statPass').textContent = S.passes;
}

// ---------- input ----------
addEventListener('keydown', e => {
  if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight',' '].includes(e.key)) e.preventDefault();
  S.keys[e.key.toLowerCase()] = true; S.keys[e.key] = true;
  if (e.key === '1') setMode('attack');
  if (e.key === '2') setMode('balance');
  if (e.key === '3') setMode('defend');
  if (e.key.toLowerCase() === 'j') tryPass();
  if (e.key.toLowerCase() === 'q') switchMan(true);
  if (e.key.toLowerCase() === 'm'){ muted = !muted; }
  if (e.key === 'Enter' && S.phase === 'fulltime') resetMatch();
  if ((e.key === ' ' || e.key === 'Spacebar') && !e.repeat) startCharge();
});
addEventListener('keyup', e => {
  S.keys[e.key.toLowerCase()] = false; S.keys[e.key] = false;
  if (e.key === ' ' || e.key === 'Spacebar') releaseShot();
});
function canvasPos(e){
  const r = cv.getBoundingClientRect();
  return [ (e.clientX - r.left) / r.width * W, (e.clientY - r.top) / r.height * H ];
}
cv.addEventListener('mousemove', e => { const [x, y] = canvasPos(e); S.mouse.x = x; S.mouse.y = y; S.mouse.seen = true; });
cv.addEventListener('mousedown', e => { audio(); S.mouse.down = true; const [x, y] = canvasPos(e); S.mouse.x = x; S.mouse.y = y; S.mouse.seen = true; startCharge(); });
addEventListener('mouseup', () => { if (S.mouse.down){ S.mouse.down = false; releaseShot(); } });
cv.addEventListener('touchstart', e => { audio(); const t = e.touches[0]; const [x, y] = canvasPos(t); S.mouse.x = x; S.mouse.y = y; S.mouse.seen = true; S.touch = { x, y }; e.preventDefault(); }, { passive: false });
cv.addEventListener('touchmove', e => { const t = e.touches[0]; const [x, y] = canvasPos(t); S.mouse.x = x; S.mouse.y = y; S.touch = { x, y }; e.preventDefault(); }, { passive: false });
cv.addEventListener('touchend', e => { S.touch = null; e.preventDefault(); }, { passive: false });
document.querySelectorAll('.lever').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));
$('bannerBtn').addEventListener('click', () => resetMatch());
$('rematchTop').addEventListener('click', () => resetMatch());

function setMode(m){
  if (S.mode === m) return;
  // remember where every outfielder's slot was, so the redraw can draw the surge
  S.shapeFrom = S.home.map(p => slotXY(p.fx, p.fy, 0));
  S.shapeT = 1;
  S.stamina = clamp(S.stamina - 2.5, 0, 100); // throwing the lever costs legs
  S.mode = m; setFormation(S.home, m); syncLevers(); sfx.lever();
  flash('SHAPE — ' + m.toUpperCase(), 0.9);
  S.rings.push({ x: 480, y: 300, t: 0.8, max: 0.8, r0: 74, r1: 230 });
}
function flash(t, dur=1.4){ S.flash = t; S.flashT = dur; }

// ---------- actions ----------
function controlled(){ return S.home[S.ctrl]; }
function switchMan(force=false){
  let best = S.ctrl, bd = 1e9;
  S.home.forEach((p, i) => { if (i === 0) return; const d = dist(p.x, p.y, S.ball.x, S.ball.y); if (d < bd){ bd = d; best = i; } });
  if (force || best !== S.ctrl){ S.ctrl = best; }
}
function aimPoint(){
  if (S.mouse.seen) return [S.mouse.x, S.mouse.y];
  const gk = S.away[0];
  return [P.x1 + 10, gk.y < 300 ? P.mouth1 - 18 : P.mouth0 + 18];
}
function startCharge(){
  if (S.phase !== 'play') return;
  const c = controlled();
  if (S.ball.owner === c){ S.charging = true; S.power = 0; }
  else if (S.ball.owner && S.ball.owner.team === 1) tryTackle();
}
function releaseShot(){
  if (!S.charging) return;
  S.charging = false;
  const c = controlled();
  if (S.ball.owner !== c || S.phase !== 'play'){ S.power = 0; return; }
  const [ax, ay] = aimPoint();
  let dx = ax - S.ball.x, dy = ay - S.ball.y;
  const d = Math.hypot(dx, dy) || 1; dx /= d; dy /= d;
  const spread = S.power > 0.8 ? (rng() - 0.5) * 0.14 * (S.power - 0.8) * 5 : 0;
  const cs = Math.cos(spread), sn = Math.sin(spread);
  const rx = dx * cs - dy * sn, ry = dx * sn + dy * cs;
  const sp = 380 + 540 * S.power;
  S.ball.vx = rx * sp; S.ball.vy = ry * sp;
  S.ball.h = S.power > 0.78 ? 1 : 0;
  S.ball.owner = null; S.ball.lastTouch = 0; S.shots[0]++;
  c.face = Math.atan2(ry, rx);
  dust(S.ball.x, S.ball.y, 6); sfx.kick();
  if (S.power > 0.55) S.shake = Math.max(S.shake, 2 + S.power * 3); // a struck ball thuds the sheet
  S.power = 0;
}
function tryPass(){
  if (S.phase !== 'play') return;
  const c = controlled();
  if (S.ball.owner !== c) return;
  let best = null, bs = -1e9;
  S.home.forEach(p => {
    if (p === c || p.role === 'GK') return;
    let open = 1e9;
    S.away.forEach(a => { open = Math.min(open, dist(p.x, p.y, a.x, a.y)); });
    const fwd = (p.x - c.x) / 840;
    const aim = S.mouse.seen ? -dist(p.x, p.y, S.mouse.x, S.mouse.y) / 900 : 0;
    const sc = open / 60 + fwd * 1.6 + aim;
    if (sc > bs){ bs = sc; best = p; }
  });
  if (!best) return;
  const lead = 0.22;
  const tx = best.x + best.vx * lead, ty = best.y + best.vy * lead;
  const d = dist(S.ball.x, S.ball.y, tx, ty) || 1;
  const sp = clamp(d * 2.6, 300, 560);
  S.ball.vx = (tx - S.ball.x) / d * sp; S.ball.vy = (ty - S.ball.y) / d * sp;
  S.ball.h = 0; S.ball.owner = null; S.ball.lastTouch = 0; S.passTarget = best;
  S.passes++; c.face = Math.atan2(ty - c.y, tx - c.x); sfx.pass();
}
function tryTackle(){
  const c = controlled(), carrier = S.ball.owner;
  if (!carrier || c.cool > 0 || S.protect > 0) return;
  c.cool = 0.55;
  if (dist(c.x, c.y, carrier.x, carrier.y) < 30){
    if (rng() < 0.68){
      S.ball.owner = c; S.ball.lastTouch = 0; carrier.cool = 0.5;
      dust(c.x, c.y, 8); sfx.pass();
      S.rings.push({ x: c.x, y: c.y, t: 0.4, max: 0.4, r0: 8, r1: 38 });
    } else { c.lunge = 0.45; dust(c.x, c.y, 4); }
  } else { c.lunge = 0.3; }
}
function dust(x, y, n){
  for (let i = 0; i < n; i++) S.dust.push({ x, y, vx: (rng() - 0.5) * 90, vy: (rng() - 0.5) * 90 - 20, t: 0.5 + rng() * 0.4 });
}

// ---------- AI ----------
function moveToward(p, tx, ty, speed, dt){
  const dx = tx - p.x, dy = ty - p.y, d = Math.hypot(dx, dy);
  if (d < 4){ p.vx *= 0.7; p.vy *= 0.7; return; }
  const sp = Math.min(speed, d / Math.max(dt, 0.001));
  p.vx = lerp(p.vx, dx / d * sp, 0.35); p.vy = lerp(p.vy, dy / d * sp, 0.35);
  p.face = Math.atan2(dy, dx);
}
function gkUpdate(gk, dt){
  const ownGoalX = gk.team === 0 ? P.x0 : P.x1;
  const dirIn = gk.team === 0 ? 1 : -1;
  const b = S.ball;
  const threat = (gk.team === 0 ? b.vx < -60 : b.vx > 60) && !b.owner;
  let ty = clamp(b.y, P.mouth0 - 26, P.mouth1 + 26);
  let speed = 240;
  // the read: a keeper watches the carrier's hips. When an opponent carries
  // within shooting range, the keeper pre-shifts toward the side the carrier
  // is facing — visible anticipation, beatable by a late switch of aim.
  gk.lean = 0;
  if (b.owner && b.owner.team !== gk.team){
    const carrier = b.owner;
    const range = Math.abs(carrier.x - ownGoalX);
    if (range < 300){
      const facingGoal = Math.cos(carrier.face) * dirIn < -0.35;
      if (facingGoal){
        const read = clamp((300 - range) / 300, 0, 1);
        ty = clamp(lerp(ty, carrier.y + Math.sin(carrier.face) * 46, read * 0.55), P.mouth0 - 30, P.mouth1 + 30);
        gk.lean = clamp(Math.sin(carrier.face), -1, 1) * read;
        speed = 265;
      }
    }
  }
  if (threat){
    const tHit = Math.abs((ownGoalX - b.x) / (b.vx || 1));
    // reaction window: DEFEND sharpens our keeper; the AI keeper sharpens late
    const react = gk.team === 0 ? (S.mode === 'defend' ? 0.64 : 0.5) : (S.clock < 25 ? 0.58 : 0.5);
    if (tHit < react){
      // imperfect read: the keeper commits to a line with error that grows with shot speed
      if (gk.dive < 0.1) gk.aimErr = (rng() - 0.5) * 2 * (6 + Math.hypot(b.vx, b.vy) * 0.03);
      ty = clamp(b.y + b.vy * tHit + (gk.aimErr || 0), P.mouth0 - 30, P.mouth1 + 30);
      speed = 410; gk.dive = Math.min(1, gk.dive + dt * 6);
    }
  } else gk.dive = Math.max(0, gk.dive - dt * 4);
  const tx = ownGoalX + dirIn * (10 + Math.min(26, Math.abs(b.x - ownGoalX) * 0.05));
  moveToward(gk, tx, ty, speed, dt);
  // save
  const r = 11 + gk.dive * 8 - (b.h ? 5 : 0);
  if (!b.owner && dist(gk.x, gk.y, b.x, b.y) < r + 7){
    const off = (b.y - gk.y) / 20;
    b.vx = -b.vx * 0.5 + dirIn * 140; b.vy = b.vy * 0.4 + off * 260; b.h = 0;
    b.lastTouch = gk.team; dust(b.x, b.y, 7); sfx.pass();
    S.rings.push({ x: b.x, y: b.y, t: 0.45, max: 0.45, r0: 10, r1: 44 });
    flash('SAVED', 0.7);
  }
}
function aiUpdate(dt){
  const b = S.ball;
  // difficulty curve: the Night Shift warm up slow, press harder as the clock
  // runs down, and chase the game when they trail — the last 20 seconds bite
  const elapsed = S.golden ? 1 : 1 - S.clock / 90;
  const trailing = S.score[1] < S.score[0] ? 1 : 0;
  const late = (0.93 + 0.15 * elapsed) * (trailing ? 1.06 : 1) * (S.clock < 20 && trailing ? 1.05 : 1);
  const tackleP = 0.40 + 0.12 * elapsed; // chaser gets cleaner late
  // nearest chaser
  let chaser = null, cd = 1e9;
  S.away.forEach((p, i) => { if (i === 0) return; const d = dist(p.x, p.y, b.x, b.y); if (d < cd){ cd = d; chaser = p; } });
  S.away.forEach((p, i) => {
    if (i === 0){ gkUpdate(p, dt); return; }
    const speed = 196 * late * (p.role === 'FW' ? 1.05 : 1);
    if (b.owner === p){
      // dribble toward home goal, steer from nearest opponent
      let tx = P.x0 - 10, ty = 300 + Math.sin(p.y * 0.02) * 30;
      let nd = 1e9, near = null;
      S.home.forEach(h => { const d = dist(p.x, p.y, h.x, h.y); if (d < nd){ nd = d; near = h; } });
      if (near && nd < 90){ ty += (p.y < near.y ? -70 : 70); }
      moveToward(p, tx, ty, speed * 0.92, dt);
      const dGoal = dist(p.x, p.y, P.x0, 300);
      if (dGoal < 232 && rng() < dt * (1.6 + 0.9 * elapsed)){
        const gk = S.home[0];
        const aimY = gk.y < 300 ? P.mouth1 - 16 : P.mouth0 + 16;
        const d = dist(b.x, b.y, P.x0 - 8, aimY) || 1;
        const sp = 575 + rng() * 140;
        b.vx = (P.x0 - 8 - b.x) / d * sp; b.vy = (aimY - b.y) / d * sp;
        b.h = rng() < 0.3 ? 1 : 0; b.owner = null; b.lastTouch = 1; S.shots[1]++; sfx.kick();
      } else if (near && nd < 55 && rng() < dt * 3){
        // pass to most open teammate
        let best = null, bs = -1e9;
        S.away.forEach(q => { if (q === p || q.role === 'GK') return; let open = 1e9; S.home.forEach(h => open = Math.min(open, dist(q.x, q.y, h.x, h.y))); const sc = open - (q.x - p.x) * 0.2; if (sc > bs){ bs = sc; best = q; } });
        if (best){
          const d = dist(b.x, b.y, best.x, best.y) || 1;
          b.vx = (best.x - b.x) / d * 460; b.vy = (best.y - b.y) / d * 460;
          b.owner = null; b.lastTouch = 1; sfx.pass();
        }
      }
      return;
    }
    if (p === chaser){
      const tx = b.owner ? b.owner.x : b.x + b.vx * 0.12, ty = b.owner ? b.owner.y : b.y + b.vy * 0.12;
      moveToward(p, tx, ty, speed, dt);
      if (b.owner && b.owner.team === 0 && p.cool <= 0 && S.protect <= 0 && dist(p.x, p.y, b.owner.x, b.owner.y) < 21){
        p.cool = 0.7;
        // shielding: a carrier moving away from the tackler is harder to dispossess
        const away = (b.owner.vx * (b.owner.x - p.x) + b.owner.vy * (b.owner.y - p.y)) > 0;
        if (rng() < (away ? tackleP * 0.45 : tackleP)){ b.owner = p; b.lastTouch = 1; dust(p.x, p.y, 6); sfx.pass(); S.rings.push({ x: p.x, y: p.y, t: 0.4, max: 0.4, r0: 8, r1: 38 }); }
      }
    } else {
      const [hx, hy] = slotXY(p.fx, p.fy, 1);
      const shift = (b.x - 480) * 0.16;
      moveToward(p, hx + shift, hy + (b.y - 300) * 0.08, speed * 0.82, dt);
    }
  });
}
function homeMatesUpdate(dt){
  const b = S.ball, c = controlled();
  const stamScale = 0.74 + 0.26 * (S.stamina / 100);
  // while the lever's redraw is live the whole side sprints to the new shape —
  // the surge is the mechanic, so it should move like one
  const surge = S.shapeT > 0 ? 1.38 : 1;
  // second-man press: nearest free mate closes the AI carrier in our half
  let presser = null, pd = 1e9;
  if (b.owner && b.owner.team === 1 && b.x < 580){
    S.home.forEach((p, i) => { if (i === 0 || p === c) return; const d = dist(p.x, p.y, b.x, b.y); if (d < pd){ pd = d; presser = p; } });
  }
  S.home.forEach((p, i) => {
    if (i === 0){ gkUpdate(p, dt); return; }
    if (p === c) return;
    if (p === presser){ moveToward(p, b.owner.x, b.owner.y, 218 * stamScale * (S.mode === 'defend' ? 1.1 : 1) * surge, dt); return; }
    const [hx, hy] = slotXY(p.fx, p.fy, 0);
    const shift = (b.x - 480) * 0.2;
    let tx = hx + shift, ty = hy + (b.y - 300) * 0.1;
    if (S.passTarget === p && !b.owner){ tx = b.x; ty = b.y; }
    else if (!b.owner && b.lastTouch === 0 && dist(p.x, p.y, b.x, b.y) < 130){ tx = b.x; ty = b.y; }
    moveToward(p, tx, ty, 205 * stamScale * surge, dt);
  });
}
function playerUpdate(dt){
  const c = controlled();
  const stamScale = 0.74 + 0.26 * (S.stamina / 100);
  let mx = 0, my = 0;
  if (S.keys['w'] || S.keys['ArrowUp']) my -= 1;
  if (S.keys['s'] || S.keys['ArrowDown']) my += 1;
  if (S.keys['a'] || S.keys['ArrowLeft']) mx -= 1;
  if (S.keys['d'] || S.keys['ArrowRight']) mx += 1;
  if (S.touch){ const dx = S.touch.x - c.x, dy = S.touch.y - c.y, d = Math.hypot(dx, dy); if (d > 14){ mx = dx / d; my = dy / d; } }
  const sprint = S.keys['shift'] && S.stamina > 4;
  let speed = 232 * stamScale * (sprint ? 1.32 : 1);
  if (c.lunge > 0) speed *= 0.45;
  if (S.charging) speed *= 0.55;
  if (mx || my){
    const d = Math.hypot(mx, my); mx /= d; my /= d;
    c.vx = lerp(c.vx, mx * speed, 0.4); c.vy = lerp(c.vy, my * speed, 0.4);
    c.face = Math.atan2(my, mx);
    if (sprint) S.stamina = Math.max(0, S.stamina - 6 * dt);
  } else { c.vx *= 0.78; c.vy *= 0.78; }
}

// ---------- physics ----------
function stepBall(dt){
  const b = S.ball;
  if (b.owner){
    const o = b.owner;
    const sp = Math.hypot(o.vx, o.vy);
    const ahead = 15;
    b.x = o.x + Math.cos(o.face) * ahead; b.y = o.y + Math.sin(o.face) * ahead;
    // a dribbled ball never crosses the line outside the goal mouth
    const inMouth = b.y > P.mouth0 && b.y < P.mouth1;
    b.x = clamp(b.x, inMouth ? P.x0 - P.depth + 8 : P.x0 + 8, inMouth ? P.x1 + P.depth - 8 : P.x1 - 8);
    b.y = clamp(b.y, P.y0 + 8, P.y1 - 8);
    if (inMouth && b.x < P.x0){ goal(1); return; }  // walk-in goal
    if (inMouth && b.x > P.x1){ goal(0); return; }
    b.vx = o.vx; b.vy = o.vy;
    S.poss[o.team] += dt;
    if (sp > 300 && rng() < dt * 1.2){ /* heavy touch at sprint */ b.owner = null; b.vx = o.vx * 1.25; b.vy = o.vy * 1.25; }
    return;
  }
  const steps = Math.max(1, Math.ceil(Math.hypot(b.vx, b.vy) * dt / 5));
  const sdt = dt / steps;
  for (let s = 0; s < steps; s++){
    b.x += b.vx * sdt; b.y += b.vy * sdt;
    // posts
    for (const [px, py] of POSTS){
      const d = dist(b.x, b.y, px, py);
      if (d < 12 && d > 0.01){
        const nx = (b.x - px) / d, ny = (b.y - py) / d;
        const dot = b.vx * nx + b.vy * ny;
        if (dot < 0){ b.vx -= 1.8 * dot * nx; b.vy -= 1.8 * dot * ny; b.vx *= 0.82; b.vy *= 0.82; sfx.post(); flash('OFF THE POST', 0.8); S.freeze = Math.max(S.freeze, 0.07); S.shake = Math.max(S.shake, 3.5); S.rings.push({ x: px, y: py, t: 0.5, max: 0.5, r0: 6, r1: 40 }); }
        b.x = px + nx * 12; b.y = py + ny * 12;
      }
    }
    // goals
    if (b.x < P.x0 && b.y > P.mouth0 && b.y < P.mouth1){ goal(1); return; }
    if (b.x > P.x1 && b.y > P.mouth0 && b.y < P.mouth1){ goal(0); return; }
    // walls (outside goal mouth / net back)
    if (b.x < P.x0 - P.depth + 7 && b.y > P.mouth0 && b.y < P.mouth1){ b.x = P.x0 - P.depth + 7; b.vx = Math.abs(b.vx) * 0.4; }
    if (b.x > P.x1 + P.depth - 7 && b.y > P.mouth0 && b.y < P.mouth1){ b.x = P.x1 + P.depth - 7; b.vx = -Math.abs(b.vx) * 0.4; }
    if (b.x < P.x0 + 7 && (b.y <= P.mouth0 || b.y >= P.mouth1)){ b.x = P.x0 + 7; b.vx = Math.abs(b.vx) * 0.72; }
    if (b.x > P.x1 - 7 && (b.y <= P.mouth0 || b.y >= P.mouth1)){ b.x = P.x1 - 7; b.vx = -Math.abs(b.vx) * 0.72; }
    if (b.y < P.y0 + 7){ b.y = P.y0 + 7; b.vy = Math.abs(b.vy) * 0.72; }
    if (b.y > P.y1 - 7){ b.y = P.y1 - 7; b.vy = -Math.abs(b.vy) * 0.72; }
  }
  const fr = Math.pow(0.32, dt); // rolling friction
  b.vx *= fr; b.vy *= fr;
  if (Math.hypot(b.vx, b.vy) < 14){ b.vx = 0; b.vy = 0; }
  // pickup
  const speed = Math.hypot(b.vx, b.vy);
  for (const p of allPlayers()){
    if (p.role === 'GK') continue;
    if (dist(p.x, p.y, b.x, b.y) < 17 && speed < 540){
      b.owner = p; b.lastTouch = p.team; S.passTarget = null;
      if (p.team === 0) S.ctrl = p.i;
      break;
    }
  }
}
function goal(team){
  if (S.phase !== 'play') return; // one goal per crossing — the net must not re-trigger it
  S.score[team]++;
  S.netT = 1; S.netSide = team === 0 ? 1 : 0; S.netY = S.ball.y; // the net takes the ball's shape
  S.ball.owner = null; S.ball.vx = 0; S.ball.vy = 0;
  dust(S.ball.x, S.ball.y, 22); sfx.goal(); sfx.whistle(1);
  S.freeze = Math.max(S.freeze, 0.09); S.shake = Math.max(S.shake, 5);
  S.celebrateT = 1.6; S.celebrateTeam = team;
  // paper confetti off the goal mouth — the sheet celebrating in its own material
  const gx = team === 0 ? P.x1 : P.x0, gdir = team === 0 ? -1 : 1;
  for (let i = 0; i < 34; i++){
    S.confetti.push({ x: gx + gdir * 6, y: S.netY + (rng() - 0.5) * 60,
      vx: gdir * (60 + rng() * 190), vy: -(40 + rng() * 160),
      rot: rng() * 6.28, vr: (rng() - 0.5) * 14, t: 1.1 + rng() * 0.7,
      c: i % 3 === 0 ? '#f2d13c' : i % 3 === 1 ? '#e9e4d2' : '#7fb08c' });
  }
  flash(team === 0 ? 'GOAL — DESK XI' : 'GOAL — NIGHT SHIFT', 1.6);
  setPhaseLabel('Goal');
  if (S.golden){ fullTime(); return; }
  S.phase = 'goal'; S.phaseT = 1.7; S.kickTeam = 1 - team;
}
function fullTime(){
  S.phase = 'fulltime'; sfx.whistle(3);
  setPhaseLabel('Full time');
  const [a, b] = S.score;
  const tot = S.poss[0] + S.poss[1];
  const possPct = tot > 0 ? Math.round(S.poss[0] / tot * 100) : 50;
  const verdict = a > b ? 'Desk XI take the sheet.' : b > a ? 'Night Shift take the sheet.' : 'Honours even.';
  showBanner('Full time', `${a} — ${b}<br>${verdict}<br>Shots ${S.shots[0]}–${S.shots[1]} · Possession ${possPct}%`, 'Rematch');
}
function integrate(dt){
  for (const p of allPlayers()){
    p.x += p.vx * dt; p.y += p.vy * dt;
    p.x = clamp(p.x, 66, 894); p.y = clamp(p.y, 56, 544); // stay on the sheet of play
    p.cool = Math.max(0, p.cool - dt); p.lunge = Math.max(0, p.lunge - dt);
  }
  // gentle separation so nobody stacks
  const ps = allPlayers();
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++){
    const a = ps[i], b = ps[j], d = dist(a.x, a.y, b.x, b.y);
    if (d > 0.01 && d < 20){
      const push = (20 - d) / 2, nx = (b.x - a.x) / d, ny = (b.y - a.y) / d;
      a.x -= nx * push; a.y -= ny * push; b.x += nx * push; b.y += ny * push;
    }
  }
}

// ---------- update ----------
function update(dt){
  S.flashT = Math.max(0, S.flashT - dt);
  S.shapeT = Math.max(0, S.shapeT - dt / 1.15);
  S.shake = Math.max(0, S.shake - dt * 26);
  S.netT = Math.max(0, S.netT - dt * 1.6);
  S.celebrateT = Math.max(0, S.celebrateT - dt);
  S.rings = S.rings.filter(r => (r.t -= dt) > 0);
  S.confetti = S.confetti.filter(c => (c.t -= dt) > 0);
  S.confetti.forEach(c => { c.x += c.vx * dt; c.y += c.vy * dt; c.vy += 300 * dt; c.vx *= 0.985; c.rot += c.vr * dt; });
  // ball trail: remember the last few positions of a struck ball
  const bsp = Math.hypot(S.ball.vx, S.ball.vy);
  if (!S.ball.owner && bsp > 320) S.trail.push({ x: S.ball.x, y: S.ball.y, t: 0.22 });
  S.trail = S.trail.filter(t => (t.t -= dt) > 0).slice(-14);
  S.dust = S.dust.filter(d => (d.t -= dt) > 0);
  S.dust.forEach(d => { d.x += d.vx * dt; d.y += d.vy * dt; d.vx *= 0.92; d.vy *= 0.92; });
  if (S.phase === 'kickoff'){
    S.phaseT -= dt;
    if (S.phaseT <= 0){ S.phase = 'play'; setPhaseLabel('In play'); sfx.whistle(1); }
    integrate(dt); syncHUD(); return;
  }
  if (S.phase === 'goal'){
    S.phaseT -= dt; stepBall(dt); integrate(dt);
    if (S.phaseT <= 0) kickoff(S.kickTeam);
    syncHUD(); return;
  }
  if (S.phase !== 'play'){ syncHUD(); return; }
  // clock
  if (!S.golden){
    S.clock -= dt;
    if (S.clock <= 0){
      S.clock = 0;
      if (S.score[0] === S.score[1]){ S.golden = true; flash('GOLDEN GOAL', 1.6); sfx.whistle(1); setPhaseLabel('Golden goal'); }
      else { fullTime(); syncHUD(); return; }
    }
  }
  // stamina by shape
  const drain = S.mode === 'attack' ? -2.1 : S.mode === 'defend' ? 2.6 : -0.5;
  S.stamina = clamp(S.stamina + drain * dt, 0, 100);
  S.protect = Math.max(0, S.protect - dt);
  // charging
  if (S.charging) S.power = clamp(S.power + dt / 0.85, 0, 1);
  // auto-switch man when ball is loose or theirs
  S.switchT -= dt;
  if (S.switchT <= 0){ S.switchT = 0.22; if (!S.ball.owner || S.ball.owner.team === 1) switchMan(); }
  playerUpdate(dt); homeMatesUpdate(dt); aiUpdate(dt);
  integrate(dt); stepBall(dt);
  S.momentum = lerp(S.momentum, clamp((S.ball.x - 480) / 420, -1, 1), dt * 0.7);
  syncHUD();
}

// ---------- rendering ----------
const pitchLayer = document.createElement('canvas'); pitchLayer.width = W; pitchLayer.height = H;
(function prerenderPitch(){
  const g = pitchLayer.getContext('2d');
  g.fillStyle = '#0e3b24'; g.fillRect(0, 0, W, H);
  // mowing stripes
  for (let i = 0; i < 12; i++){ if (i % 2) continue; g.fillStyle = 'rgba(233,228,210,0.045)'; g.fillRect(P.x0 + i * 70, P.y0, 70, P.y1 - P.y0); }
  // halftone floodlight glow in corners
  const glow = (cx, cy) => {
    const rg = g.createRadialGradient(cx, cy, 10, cx, cy, 260);
    rg.addColorStop(0, 'rgba(242,209,60,0.20)'); rg.addColorStop(1, 'rgba(242,209,60,0)');
    g.fillStyle = rg; g.fillRect(cx - 260, cy - 260, 520, 520);
    g.fillStyle = 'rgba(233,228,210,0.16)';
    for (let x = -240; x < 240; x += 14) for (let y = -240; y < 240; y += 14){
      const d = Math.hypot(x, y); if (d > 240) continue;
      const r = 2.2 * (1 - d / 240); if (r < 0.4) continue;
      g.beginPath(); g.arc(cx + x, cy + y, r, 0, 7); g.fill();
    }
  };
  glow(P.x0, P.y0); glow(P.x1, P.y0); glow(P.x0, P.y1); glow(P.x1, P.y1);
  // nets
  g.strokeStyle = 'rgba(233,228,210,0.5)'; g.lineWidth = 1;
  const net = (x, dir) => {
    g.strokeRect(dir > 0 ? x : x - P.depth, P.mouth0, P.depth, P.mouth1 - P.mouth0);
    for (let i = 1; i < 4; i++){ const nx = dir > 0 ? x + i * P.depth / 4 : x - i * P.depth / 4; g.beginPath(); g.moveTo(nx, P.mouth0); g.lineTo(nx, P.mouth1); g.stroke(); }
    for (let i = 1; i < 5; i++){ const ny = P.mouth0 + i * (P.mouth1 - P.mouth0) / 5; g.beginPath(); g.moveTo(dir > 0 ? x : x - P.depth, ny); g.lineTo(dir > 0 ? x + P.depth : x, ny); g.stroke(); }
  };
  net(P.x0, -1); net(P.x1, 1);
  // chalk lines with misregistration double-strike
  const chalk = (draw) => {
    g.save(); g.translate(1.6, 1.1); g.strokeStyle = 'rgba(120,190,140,0.35)'; g.lineWidth = 3; draw(); g.restore();
    g.strokeStyle = 'rgba(233,228,210,0.92)'; g.lineWidth = 3; draw();
  };
  chalk(() => g.strokeRect(P.x0, P.y0, P.x1 - P.x0, P.y1 - P.y0));
  chalk(() => { g.beginPath(); g.moveTo(480, P.y0); g.lineTo(480, P.y1); g.stroke(); });
  chalk(() => { g.beginPath(); g.arc(480, 300, 74, 0, 7); g.stroke(); });
  chalk(() => g.strokeRect(P.x0, 170, 120, 260));
  chalk(() => g.strokeRect(P.x1 - 120, 170, 120, 260));
  chalk(() => g.strokeRect(P.x0, 228, 48, 144));
  chalk(() => g.strokeRect(P.x1 - 48, 228, 48, 144));
  chalk(() => { g.beginPath(); g.arc(P.x0 + 84, 300, 3.5, 0, 7); g.fillStyle = 'rgba(233,228,210,0.92)'; g.fill(); });
  chalk(() => { g.beginPath(); g.arc(P.x1 - 84, 300, 3.5, 0, 7); g.fill(); });
  chalk(() => { g.beginPath(); g.arc(480, 300, 3.5, 0, 7); g.fill(); });
  // corner arcs
  chalk(() => { g.beginPath(); g.arc(P.x0, P.y0, 14, 0, Math.PI / 2); g.stroke(); });
  chalk(() => { g.beginPath(); g.arc(P.x1, P.y0, 14, Math.PI / 2, Math.PI); g.stroke(); });
  chalk(() => { g.beginPath(); g.arc(P.x1, P.y1, 14, Math.PI, Math.PI * 1.5); g.stroke(); });
  chalk(() => { g.beginPath(); g.arc(P.x0, P.y1, 14, Math.PI * 1.5, Math.PI * 2); g.stroke(); });
  // posts
  for (const [px, py] of POSTS){ g.beginPath(); g.arc(px, py, 5, 0, 7); g.fillStyle = '#e9e4d2'; g.fill(); g.strokeStyle = '#14231a'; g.lineWidth = 1.5; g.stroke(); }
  // schematic floodlight masts
  g.strokeStyle = 'rgba(233,228,210,0.55)'; g.lineWidth = 1.4;
  const mast = (x, y, dx, dy) => {
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + dx, y + dy); g.stroke();
    g.strokeRect(x + dx - 9, y + dy - 6, 18, 12);
    for (let i = -1; i <= 1; i++){ g.beginPath(); g.arc(x + dx + i * 6, y + dy, 1.8, 0, 7); g.fillStyle = '#f2d13c'; g.fill(); }
  };
  mast(28, 26, 14, 12); mast(932, 26, -14, 12); mast(28, 574, 14, -12); mast(932, 574, -14, -12);
  // micro labels on pitch
  g.fillStyle = 'rgba(233,228,210,0.5)'; g.font = '9px "IBM Plex Mono", monospace';
  g.fillText('DESK XI →', P.x0 + 8, P.y0 - 8);
  g.fillText('← NIGHT SHIFT', P.x1 - 96, P.y0 - 8);
  g.fillText('SCALE 1:600 · CHALK ON TURF', P.x0 + 8, P.y1 + 22);
  // dimension ticks along the top touchline (technical-sheet furniture)
  g.strokeStyle = 'rgba(233,228,210,0.4)'; g.lineWidth = 1;
  for (let x = P.x0; x <= P.x1; x += 70){
    g.beginPath(); g.moveTo(x, P.y0 - 12); g.lineTo(x, P.y0 - 4); g.stroke();
  }
  g.beginPath(); g.moveTo(P.x0, P.y0 - 8); g.lineTo(P.x1, P.y0 - 8); g.stroke();
  g.fillText('10M', P.x0 + 30, P.y0 - 16); g.fillText('40M', 462, P.y0 - 16); g.fillText('80M', P.x1 - 46, P.y0 - 16);
  g.fillText('BOX 18.3M', P.x0 + 8, 164); g.fillText('BOX 18.3M', P.x1 - 70, 164);
  g.fillText('CIRCLE R 9.15M', 492, 392);
})();

function drawPlayer(p){
  const home = p.team === 0;
  // raking shadow
  ctx.beginPath(); ctx.ellipse(p.x + 11, p.y + 7, 13, 5.5, 0.3, 0, 7);
  ctx.fillStyle = 'rgba(4,20,10,0.35)'; ctx.fill();
  const stretch = p.role === 'GK' ? 1 + p.dive * 0.55 : 1;
  // goal hop: the scoring side bounces for a beat after the net ripples
  const hop = S.celebrateT > 0 && p.team === S.celebrateTeam ? 1 + Math.abs(Math.sin((1.6 - S.celebrateT) * 9 + p.i)) * 0.22 : 1;
  ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.face + (p.role === 'GK' ? (p.lean || 0) * 0.4 : 0)); ctx.scale(stretch * hop, hop);
  ctx.beginPath(); ctx.arc(0, 0, 11, 0, 7);
  ctx.fillStyle = p.role === 'GK' && p.dive > 0.15 ? '#c9a227' : (home ? '#e9e4d2' : '#14231a'); ctx.fill();
  ctx.lineWidth = 2; ctx.strokeStyle = p.role === 'GK' ? '#c9a227' : (home ? '#14231a' : '#e9e4d2'); ctx.stroke();
  ctx.beginPath(); ctx.arc(0, 0, 6.5, 0, 7); ctx.lineWidth = 1.2; ctx.strokeStyle = home ? 'rgba(20,35,26,0.55)' : 'rgba(233,228,210,0.55)'; ctx.stroke();
  // facing wedge
  ctx.beginPath(); ctx.moveTo(11, 0); ctx.lineTo(5, -4); ctx.lineTo(5, 4); ctx.closePath();
  ctx.fillStyle = home ? '#14532d' : '#f2d13c'; ctx.fill();
  ctx.restore();
  ctx.fillStyle = p.role === 'GK' && p.dive > 0.15 ? '#14231a' : (home ? '#14231a' : '#e9e4d2');
  ctx.font = 'bold 9px "IBM Plex Mono", monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(String(p.num), p.x, p.y + 0.5);
  if (home && p.i === S.ctrl && S.phase === 'play'){
    ctx.beginPath(); ctx.arc(p.x, p.y, 16.5, 0, 7); ctx.lineWidth = 2.4; ctx.strokeStyle = '#f2d13c'; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(p.x, p.y - 24); ctx.lineTo(p.x - 5, p.y - 31); ctx.lineTo(p.x + 5, p.y - 31); ctx.closePath();
    ctx.fillStyle = '#f2d13c'; ctx.fill();
  }
  if (S.ball.owner === p){
    ctx.beginPath(); ctx.arc(p.x, p.y - 17, 2.6, 0, 7); ctx.fillStyle = '#f2d13c'; ctx.fill();
  }
}
function drawBall(){
  const b = S.ball, r = 8 * (1 + b.h * 0.35);
  ctx.beginPath(); ctx.ellipse(b.x + 6 + b.h * 7, b.y + 5 + b.h * 4, r * 0.95, r * 0.42, 0.3, 0, 7);
  ctx.fillStyle = 'rgba(4,20,10,0.4)'; ctx.fill();
  ctx.beginPath(); ctx.arc(b.x, b.y, r + 2.6, 0, 7); ctx.fillStyle = 'rgba(242,209,60,0.28)'; ctx.fill();
  ctx.beginPath(); ctx.arc(b.x, b.y, r, 0, 7); ctx.fillStyle = '#f4eedd'; ctx.fill();
  ctx.lineWidth = 1.6; ctx.strokeStyle = '#14231a'; ctx.stroke();
  ctx.fillStyle = '#14231a';
  for (let i = 0; i < 5; i++){ const a = i / 5 * Math.PI * 2 + b.x * 0.01; ctx.beginPath(); ctx.arc(b.x + Math.cos(a) * r * 0.55, b.y + Math.sin(a) * r * 0.55, r * 0.2, 0, 7); ctx.fill(); }
}
function drawAim(){
  if (!S.charging || S.ball.owner !== controlled()) return;
  const [ax, ay] = aimPoint();
  const b = S.ball;
  const d = dist(b.x, b.y, ax, ay) || 1;
  const len = 60 + S.power * 190;
  const ex = b.x + (ax - b.x) / d * Math.min(len, d), ey = b.y + (ay - b.y) / d * Math.min(len, d);
  ctx.save(); ctx.setLineDash([7, 6]); ctx.lineWidth = 2.4; ctx.strokeStyle = '#f2d13c';
  ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(ex, ey); ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath(); ctx.arc(b.x, b.y, 20, -Math.PI / 2, -Math.PI / 2 + S.power * Math.PI * 2);
  ctx.lineWidth = 3.4; ctx.strokeStyle = S.power > 0.78 ? '#b3402e' : '#f2d13c'; ctx.stroke();
  ctx.restore();
}
// ---------- shape made visible (v2) ----------
// The lever's whole point must read in one still frame: a stamped shape name
// across our half, a hull whose area visibly grows/shrinks with the mode, and
// — during the redraw — arrows from each man's old slot to his new one.
const SHAPE_STAMP = { attack: 'ATTACK ▲', balance: 'BALANCE ◆', defend: 'DEFEND ▼' };
function drawShape(){
  if (S.phase !== 'play' && S.phase !== 'kickoff') return;
  const out = S.home.slice(1);
  // stamped shape name, chalk double-strike, parked in our half
  ctx.save();
  ctx.translate(300, 300); ctx.rotate(-Math.PI / 2);
  ctx.font = '700 58px "Arial Narrow", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(120,190,140,0.20)'; ctx.fillText(SHAPE_STAMP[S.mode], 2.4, 1.8);
  ctx.fillStyle = 'rgba(233,228,210,0.17)'; ctx.fillText(SHAPE_STAMP[S.mode], 0, 0);
  ctx.restore();
  // hull through the outfielders, ordered around their centroid
  const cx = out.reduce((s, p) => s + p.x, 0) / out.length;
  const cy = out.reduce((s, p) => s + p.y, 0) / out.length;
  const pts = out.map(p => [p.x, p.y]).sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  ctx.save();
  ctx.beginPath(); pts.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.closePath();
  ctx.fillStyle = 'rgba(242,209,60,0.08)'; ctx.fill();
  ctx.setLineDash([6, 5]); ctx.lineWidth = 1.8; ctx.strokeStyle = 'rgba(242,209,60,0.45)'; ctx.stroke();
  ctx.restore();
  // slot crosses (the lever's target shape), swelling while the redraw runs
  ctx.save(); ctx.strokeStyle = `rgba(242,209,60,${(0.4 + S.shapeT * 0.5).toFixed(2)})`; ctx.lineWidth = 1.6;
  const cs = 6 + S.shapeT * 7;
  for (const p of out){
    const [sx, sy] = slotXY(p.fx, p.fy, 0);
    const shx = sx + (S.ball.x - 480) * 0.2, shy = sy + (S.ball.y - 300) * 0.1;
    ctx.beginPath();
    ctx.moveTo(shx - cs, shy); ctx.lineTo(shx + cs, shy);
    ctx.moveTo(shx, shy - cs); ctx.lineTo(shx, shy + cs);
    ctx.stroke();
  }
  ctx.restore();
  // surge arrows: each man → his new slot, only while the redraw is live.
  // Drawing from the man himself (not his old slot) keeps every arrow short,
  // directional, and attached to the player it is moving.
  if (S.shapeT > 0 && S.shapeFrom){
    ctx.save();
    ctx.globalAlpha = Math.min(1, S.shapeT * 1.6);
    ctx.strokeStyle = '#f2d13c'; ctx.fillStyle = '#f2d13c'; ctx.lineWidth = 2.6;
    out.forEach((p) => {
      const [sx, sy] = slotXY(p.fx, p.fy, 0);
      const nx = sx + (S.ball.x - 480) * 0.2, ny = sy + (S.ball.y - 300) * 0.1;
      const d = dist(p.x, p.y, nx, ny); if (d < 18) return;
      const ux = (nx - p.x) / d, uy = (ny - p.y) / d;
      const ex = nx - ux * 10, ey = ny - uy * 10;
      ctx.beginPath(); ctx.moveTo(p.x + ux * 13, p.y + uy * 13); ctx.lineTo(ex, ey); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(nx, ny);
      ctx.lineTo(nx - ux * 12 - uy * 5, ny - uy * 12 + ux * 5);
      ctx.lineTo(nx - ux * 12 + uy * 5, ny - uy * 12 - ux * 5);
      ctx.closePath(); ctx.fill();
    });
    ctx.restore();
  }
}
function drawNetRipple(){
  if (S.netT <= 0) return;
  const x = S.netSide === 1 ? P.x1 : P.x0, dir = S.netSide === 1 ? 1 : -1;
  const bulge = Math.sin((1 - S.netT) * Math.PI) * 9 * S.netT;
  ctx.save(); ctx.strokeStyle = 'rgba(233,228,210,0.85)'; ctx.lineWidth = 1.6;
  for (let i = 1; i < 4; i++){
    const nx = x + dir * i * P.depth / 4;
    ctx.beginPath();
    ctx.moveTo(nx, P.mouth0);
    ctx.quadraticCurveTo(nx + dir * bulge, S.netY, nx, P.mouth1);
    ctx.stroke();
  }
  ctx.restore();
}
function render(){
  ctx.save();
  if (S.shake > 0.2) ctx.translate((rng() - 0.5) * S.shake, (rng() - 0.5) * S.shake);
  ctx.drawImage(pitchLayer, 0, 0);
  drawShape();
  drawNetRipple();
  // ball trail under the players
  for (const t of S.trail){
    ctx.beginPath(); ctx.arc(t.x, t.y, 3 + 6 * (t.t / 0.22), 0, 7);
    ctx.fillStyle = `rgba(242,209,60,${Math.min(0.75, t.t * 2.6).toFixed(2)})`; ctx.fill();
  }
  for (const p of allPlayers()) drawPlayer(p);
  drawBall(); drawAim();
  for (const d of S.dust){
    ctx.beginPath(); ctx.arc(d.x, d.y, 2.2 * d.t, 0, 7);
    ctx.fillStyle = `rgba(233,228,210,${(d.t * 0.8).toFixed(2)})`; ctx.fill();
  }
  for (const r of S.rings){
    const k = 1 - r.t / r.max;
    ctx.beginPath(); ctx.arc(r.x, r.y, r.r0 + (r.r1 - r.r0) * k, 0, 7);
    ctx.lineWidth = 2.2; ctx.strokeStyle = `rgba(242,209,60,${((1 - k) * 0.7).toFixed(2)})`; ctx.stroke();
  }
  for (const c of S.confetti){
    ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.rot);
    ctx.fillStyle = c.c; ctx.globalAlpha = Math.min(1, c.t);
    ctx.fillRect(-4, -2, 8, 4);
    ctx.restore();
  }
  if (S.flashT > 0){
    ctx.save();
    ctx.font = '700 44px "Arial Narrow", sans-serif'; ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(242,209,60,0.55)'; ctx.fillText(S.flash, 483, 123);
    ctx.fillStyle = '#e9e4d2'; ctx.fillText(S.flash, 480, 120);
    ctx.restore();
  }
  if (S.phase === 'kickoff'){
    ctx.save(); ctx.font = '700 30px "Arial Narrow", sans-serif'; ctx.textAlign = 'center';
    ctx.fillStyle = '#e9e4d2'; ctx.fillText('KICK-OFF', 480, 120); ctx.restore();
  }
  ctx.restore();
}

// ---------- shot scenes (deterministic renders for screenshots/) ----------
function composeShot(kind){
  resetMatch(); hideBanner();
  if (kind === 'start'){
    S.phase = 'kickoff'; S.phaseT = 99; S.clock = 90; S.score = [0, 0];
    setPhaseLabel('Kick-off');
  } else if (kind === 'play'){
    // the money frame: the lever has just been thrown to ATTACK — arrows show
    // the surge, the hull is stretched past halfway, the shot is already in
    // flight and the keeper is at full stretch. Soccer + twist in 2 seconds.
    S.phase = 'play'; S.clock = 37; S.score = [2, 1]; S.shots = [6, 4]; S.passes = 14;
    S.poss = [31, 22]; S.stamina = 72; S.momentum = 0.45;
    S.shapeFrom = FORM.balance.map(s => slotXY(s[0], s[1], 0));
    setModeSilent('attack');
    S.shapeT = 0.62;
    const H = S.home, A = S.away;
    place(H[0], 96, 300); place(H[1], 386, 352); place(H[2], 548, 196); place(H[3], 556, 408); place(H[4], 716, 302);
    place(A[0], 886, 262); place(A[1], 758, 348); place(A[2], 826, 196); place(A[3], 640, 398); place(A[4], 552, 322);
    A[0].dive = 0.85; A[0].face = -0.55; A[0].lean = -0.8;
    H[4].face = -0.12; H[3].face = 0.15; H[1].face = -0.3; H[2].face = 0.1; A[1].face = 2.8; A[2].face = 3.0;
    // ball struck toward the top corner, trail seeded behind it
    S.ball.x = 814; S.ball.y = 274; S.ball.vx = 720; S.ball.vy = -150; S.ball.h = 1;
    S.ball.owner = null; S.ball.lastTouch = 0;
    S.trail = [ { x: 724, y: 299, t: 0.04 }, { x: 744, y: 294, t: 0.08 }, { x: 764, y: 289, t: 0.12 }, { x: 782, y: 284, t: 0.16 }, { x: 798, y: 279, t: 0.2 } ];
    S.ctrl = 4; S.charging = false; S.power = 0.72; // meter still showing the strike
    S.mouse.x = 904; S.mouse.y = 262; S.mouse.seen = true;
    flash('SHAPE — ATTACK', 99);
    setPhaseLabel('In play');
  } else if (kind === 'end'){
    S.phase = 'play'; S.clock = 0; S.score = [3, 2]; S.shots = [9, 7]; S.passes = 21; S.poss = [48, 42];
    setModeSilent('balance');
    place(S.home[4], 640, 300); S.ball.x = 657; S.ball.y = 300; S.ball.owner = S.home[4]; S.ctrl = 4;
    fullTime();
  }
  syncHUD(); render();
  window.__shotReady = true;
}
function place(p, x, y){ p.x = x; p.y = y; p.vx = 0; p.vy = 0; }
function setModeSilent(m){ S.mode = m; setFormation(S.home, m); syncLevers(); }

// ---------- main loop ----------
let last = performance.now();
function frame(now){
  const dt = Math.min(0.033, (now - last) / 1000); last = now;
  // hit-stop: a goal or a post clang holds the sheet still for a breath
  if (S.freeze > 0){ S.freeze -= dt; render(); requestAnimationFrame(frame); return; }
  update(dt); render();
  requestAnimationFrame(frame);
}
if (SHOT){ composeShot(SHOT); }
else { resetMatch(); requestAnimationFrame(frame); }
window.__game = S; // state handle for automated play-testing
