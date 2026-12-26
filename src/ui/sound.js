// 効果音。assets/sfx/*.mp3 を Web Audio で鳴らす。素材は持ち主が選んだ 8 つ（落とし穴 155）。
// 画面を作る層だけが使う。sim と render3d は音を知らない（結果を変えないので）。
//
// AudioContext はユーザー操作の後でないと動かない（自動再生の規制）。最初のクリックで
// 作って読み込む。それまでの play() は黙って捨てる。

const FILES = ['pop', 'swap', 'whip', 'hu', 'drop', 'coin', 'slime', 'evo'];

/**
 * 画面が呼ぶ合図 → 素材の並び [素材, 始まり（秒）, 音程, 大きさ]。
 * 素材はどれも 0.05〜0.2 秒と短いので、勝ったときのような長さの要る場面は、音程を変えて続けて鳴らす。
 */
const CUES = {
  click: [['pop', 0, 1, 0.6]],
  tab: [['swap', 0, 1, 0.6]],
  tick: [['swap', 0, 1.25, 0.4]],                       // カードを 1 枚めくる（続けて鳴るので小さく）
  next: [['whip', 0, 1, 0.8]],
  ok: [['hu', 0, 1, 0.9]],
  err: [['drop', 0, 1, 0.75]],
  coin: [['coin', 0, 1, 0.8], ['coin', 0.075, 1.335, 0.9]],
  skill: [['slime', 0, 1, 1]],
  gate: [['drop', 0, 1.5, 0.8], ['whip', 0.07, 0.8, 1]],
  win: [['coin', 0, 1, 0.8], ['coin', 0.09, 1.26, 0.85], ['coin', 0.18, 1.5, 0.95]],
  goal: [['slime', 0, 0.8, 0.9], ['evo', 0.2, 1, 1]],
  bell: [['evo', 0, 1, 1], ['coin', 0.17, 1, 0.8], ['coin', 0.26, 1.26, 0.85], ['coin', 0.35, 1.5, 0.9], ['coin', 0.44, 2, 1]],
};
const KEY = 'keiba-sound';

let ctx = null;
let master = null;
const buffers = new Map();
let muted = false;
try { muted = localStorage.getItem(KEY) === 'off'; } catch { /* 保存できない環境では毎回オン */ }

async function load(name) {
  try {
    const res = await fetch(new URL(`../../assets/sfx/${name}.mp3`, import.meta.url));
    buffers.set(name, await ctx.decodeAudioData(await res.arrayBuffer()));
  } catch { /* 音が無くても遊べる */ }
}

function init() {
  if (ctx || typeof AudioContext === 'undefined') return;
  ctx = new AudioContext();
  master = ctx.createGain();
  master.gain.value = muted ? 0 : 0.6;
  master.connect(ctx.destination);
  FILES.forEach(load);
}

/** 最初の操作で AudioContext を起こす。 */
export function unlock() {
  init();
  if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
}

/** 鳴らす。volume は 0..1、rate は音程（再生速度）。 */
export function play(name, { volume = 1, rate = 1 } = {}) {
  if (!ctx || muted || ctx.state !== 'running') return;
  for (const [file, at, r, v] of CUES[name] ?? []) {
    const buf = buffers.get(file);
    if (!buf) continue;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate * r;
    const g = ctx.createGain();
    g.gain.value = volume * v;
    src.connect(g).connect(master);
    src.start(ctx.currentTime + at);
  }
}

export function isMuted() { return muted; }

export function setMuted(v) {
  muted = v;
  if (master) master.gain.value = v ? 0 : 0.6;
  try { localStorage.setItem(KEY, v ? 'off' : 'on'); } catch { /* 同上 */ }
}

/** どのボタンにも個別に書かなくて済むよう、クリックを一か所で拾う。 */
export function installGlobalClicks() {
  document.addEventListener('pointerdown', unlock, { capture: true });
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('button, .btn, .tab, .sideb, tr[onclick], .card.click');
    if (!b || b.disabled) return;
    // NEXT・ミュートは専用の音を鳴らす
    if (b.classList.contains('nextb') || b.classList.contains('muteb')) return;
    // 画面や区分を移るボタンは、決めるボタンと音を分ける
    play(b.matches('.tab, .sideb, .sm-item, .rd-tab, .rd-row, .ikd, .ikd-mi') ? 'tab' : 'click');
  }, true);
}
