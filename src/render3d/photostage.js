// 撮影の舞台。ゴールの瞬間の一枚絵（カード）を撮るためだけの、走行ログを使わない場面。
//
// レースの 3D をそのまま止めて撮ると、馬はラチ沿いにいてカメラを寄せられず、
// 背景は暗い内馬場、脚の運びもたまたまの 1 コマになった。ここでは直線の一部・ラチ・
// ゴール板・観客の入ったスタンドだけを置き、馬の位置と脚の位相（完歩のどこか）を選んで撮る。
//
// 背景と馬を別々に描いて返す（background・subject）。背景は奥行きに合わせてレンズのようにぼかす（makeLens）：
// 馬の足もとの芝は葉まで見え、奥のラチ・スタンドほど大きくぼける。止めた 1 枚なので、観戦では重い後処理を使える。
// 地面・空・毛の材質は観戦・放牧地と同じ部品（look.js・horsebatch.js。落とし穴 154）。
//
// 馬の右手が内（左回りの直線、ゴール板は内ラチ側）。馬は +z へ走る。スタンドは -x 側。

import * as THREE from '../../vendor/three/three.module.min.js';
import { createFx3d } from './skillfx.js';
import { makeHorse, makeShadowPatch, disposeHorse, STRIDE } from './horse3d.js';
import { makeWind } from './wind.js';
import { riderPointPos } from './jockey3d.js';
import { batchHorse } from './horsebatch.js';
import { setupRenderer, groundMaterial, makeEnvUniforms, makeSkyDome, skyEnvironment, crownGeometry, leafMaterial } from './look.js';

const INNER_X = 3.4;      // 内ラチ（馬の左手）
const OUTER_X = -24;      // 外ラチ
const STAND_X = -32;      // スタンドの手前の縁

/** 決まった乱数（観客の色など。主乱数に触らない）。 */
function seeded(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/** 砂煙（ダートで蹴り上げた砂）。柔らかい丸を重ねる。 */
function dustSprite() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(225,212,190,0.85)');
  gr.addColorStop(1, 'rgba(225,212,190,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function dust(rnd) {
  const g = new THREE.Group();
  const mat = new THREE.SpriteMaterial({ map: dustSprite(), depthWrite: false });
  for (let i = 0; i < 9; i++) {
    const sp = new THREE.Sprite(mat);
    const s = 0.3 + rnd() * 0.5;
    sp.scale.set(s * 1.6, s, 1);
    sp.position.set((rnd() - 0.5) * 0.5, 0.1 + rnd() * 0.25, -0.9 - rnd() * 1.6);
    g.add(sp);
  }
  return g;
}

/**
 * 観客席。段ごとに人（頭と上着）を並べる。奥ほど屋根の影で暗い。
 * 服は黒・紺・灰・白が多く、赤や黄はたまに（原色を同じだけ混ぜたら、ぼかしたときに飴玉を並べた壁に見えた）。
 */
function crowdTexture() {
  const c = document.createElement('canvas');
  c.width = 2048; c.height = 1024;
  const g = c.getContext('2d');
  g.fillStyle = '#4c5056';
  g.fillRect(0, 0, 2048, 1024);
  const rnd = seeded(31);
  const plain = ['#23262d', '#2f3542', '#4a4f58', '#6b6f76', '#d9d9d4', '#f0efe9', '#3a4a66', '#8a8378', '#5a4a40', '#a9b4c0', '#1c1f26', '#c4b8a4'];
  const vivid = ['#c23a34', '#2f5fb3', '#e0b83a', '#4c8a56', '#d98aa0', '#7fb0dc', '#e07b3a'];
  const cloth = () => (rnd() < 0.8 ? plain[Math.floor(rnd() * plain.length)] : vivid[Math.floor(rnd() * vivid.length)]);
  const rows = 30, H = 1024 / rows;
  for (let r = rows - 1; r >= 0; r--) {
    const y = 1024 - (r + 1) * H;
    // 段の蹴込みと椅子の背
    g.fillStyle = r % 2 ? '#565b62' : '#61666d';
    g.fillRect(0, y + H * 0.7, 2048, H * 0.3);
    const shade = 1 - 0.5 * (r / rows);
    for (let x = rnd() * 8; x < 2048; x += 9.5 + rnd() * 3.5) {
      if (rnd() < 0.07) continue;
      const lift = rnd() * 4;
      g.fillStyle = cloth();
      g.beginPath(); g.ellipse(x + 5, y + 24 - lift, 5, 10, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = rnd() < 0.7 ? '#241a15' : rnd() < 0.5 ? '#ccb08e' : cloth();
      g.beginPath(); g.arc(x + 5, y + 11 - lift, 3.9, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#d3a888';
      g.beginPath(); g.arc(x + 5, y + 12.6 - lift, 2.7, 0, Math.PI * 2); g.fill();
      // 手を挙げている人（旗・新聞）
      if (rnd() < 0.05) { g.fillStyle = rnd() < 0.5 ? '#ecebe4' : cloth(); g.fillRect(x + 7, y - 3 - lift, 5, 9); }
    }
    g.fillStyle = `rgba(20,24,32,${1 - shade})`;
    g.fillRect(0, y, 2048, H);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/**
 * 背景の種類。sunset は夕日のスタンド、desert は昼の砂漠の競馬場（霞んだ空と砂の内馬場、木立なし）。
 * 空の色は look.js の makeSkyDome の値、sun・hemi は日差しと空の光の強さ、dark は影の濃さ、low は日の高さの下限（曇りは影を落とさない）。
 */
const OVERCAST = { top: 0x8a97a4, mid: 0xaab5be, bottom: 0xd2d8dc, sunColor: 0xfff6ea, cover: 0.86, cloud: 0xe6eaed, cloudShade: 0x929da8, glow: 0.1, sun: 0.62, hemi: 0.98, dark: 0.55, infield: [0x2a4319, 0x6f8c42, 0x8d9150], trees: true, stand: true };
const BACKDROPS = {
  sunset: { top: 0x3d78c8, mid: 0xa3c0de, bottom: 0xffd29a, sunColor: 0xffd49a, cover: 0.5, cloud: 0xfff0dc, cloudShade: 0xc4a094, glow: 1.4, sun: 1.5, hemi: 0.6, dark: 0.85, infield: [0x2a4319, 0x6f8c42, 0x8d9150], trees: true, stand: true },
  desert: { top: 0x7f9cc0, mid: 0xb7c4d0, bottom: 0xe6dfd2, sunColor: 0xfff0d4, cover: 0.3, cloud: 0xf2efe8, cloudShade: 0xc2bcb0, glow: 0.5, hillColor: 0xb8a68c, sun: 1.35, hemi: 0.72, dark: 0.85, infield: [0xa88c62, 0xcdb58c, 0xb59a6e], sand: true, trees: false, stand: false, apron: 0xd8c39c },
  // 10 月のパリ（1999 年の凱旋門賞は重馬場の曇天）。夕日の金色を落とし、白っぽい空と濃い芝。
  paris: OVERCAST,
  // 曇りの昼（写真に合わせる。2020 年の安田記念は稍重の曇天）
  cloudy: OVERCAST,
  // 晴れた昼の競馬場（ダイワスカーレットの返し馬の写真、2008 年秋の東京）。
  day: { top: 0x2f74c8, mid: 0x86b9e6, bottom: 0xdbe9f2, sunColor: 0xfff0d6, cover: 0.5, glow: 0.8, sun: 1.35, hemi: 0.74, dark: 0.85, infield: [0x2a4319, 0x6f8c42, 0x8d9150], trees: true, stand: true },
  // 夏の昼の広い競馬場（1973 年のベルモントS の写真）。カメラの向こうはスタンドではなく、外の芝コースと白いラチ、生け垣と高い木立。霞んだ空。
  park: { top: 0x7ea2cc, mid: 0xb2c8da, bottom: 0xe2e8ea, sunColor: 0xfff2da, cover: 0.42, cloudShade: 0xb4bec8, glow: 0.4, sun: 1.3, hemi: 0.78, dark: 0.85, infield: [0x2a4319, 0x6f8c42, 0x8d9150], trees: false, stand: false, apron: 0x4c8a3c, park: true },
};
/** 走路の色（観戦の track.js の COLORS と同じ。葉の間・葉先・日焼け／湿った窪み・乾いた粒・白く乾いた所）。 */
const TURF = [0x2f4f1c, 0x86a84c, 0x9ca558];
const DIRT = [0x614a33, 0xa78965, 0xbda584];

// ---------------------------------------------------------------- レンズ（被写界深度）

/**
 * 背景を奥行きに合わせてぼかす。1 度だけ描く絵なので、画素ごとに 60 点を集める（レンズの丸いぼけ。明るい所は丸い玉になる）。
 * 以前は 2D の canvas で背景全体を同じ強さにぼかしていて、馬の足もとの芝まで溶け、馬が緑の紙の前に浮いて見えた。
 */
function makeLens(renderer) {
  const half = !!renderer.extensions.get('EXT_color_buffer_float') || !!renderer.extensions.get('EXT_color_buffer_half_float');
  const rt = new THREE.WebGLRenderTarget(4, 4, { type: half ? THREE.HalfFloatType : THREE.UnsignedByteType, samples: 4, depthTexture: new THREE.DepthTexture(4, 4) });
  const mat = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    uniforms: { tC: { value: rt.texture }, tD: { value: rt.depthTexture }, uPx: { value: new THREE.Vector2() }, uNF: { value: new THREE.Vector2() }, uF: { value: 10 }, uR: { value: 9 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      varying vec2 vUv;
      uniform sampler2D tC, tD; uniform vec2 uPx, uNF; uniform float uF, uR;
      #include <common>
      float dist(vec2 uv) { float z = texture2D(tD, uv).x * 2.0 - 1.0; return 2.0 * uNF.x * uNF.y / (uNF.y + uNF.x - z * (uNF.y - uNF.x)); }
      // ぼけの半径（画素）。ピントの距離 uF から離れるほど大きい（薄いレンズの式）
      float coc(float d) { return min(uR * 1.8, uR * abs(d - uF) / d); }
      void main() {
        float d0 = dist(vUv), r0 = coc(d0);
        vec3 sum = texture2D(tC, vUv).rgb; float w = 1.0;
        float R = max(r0, uR);
        for (int i = 1; i < 60; i++) {
          float a = float(i) * 2.39996323, r = sqrt(float(i) / 60.0) * R;
          vec2 uv = vUv + vec2(cos(a), sin(a)) * r * uPx;
          float d = dist(uv), c = coc(d);
          // 奥の点は、手前のくっきりした物の上へにじませない
          if (d > d0) c = min(c, r0 * 1.2);
          float k = smoothstep(r - 1.0, r + 1.0, c) ;
          vec3 s = texture2D(tC, uv).rgb;
          k *= 1.0 + 1.5 * smoothstep(1.0, 2.5, max(s.r, max(s.g, s.b)));
          sum += s * k; w += k;
        }
        gl_FragColor = vec4(sum / w, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  quad.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(quad);
  const cam = new THREE.Camera();
  return (st, w, h) => {
    if (rt.width !== w || rt.height !== h) rt.setSize(w, h);
    const u = mat.uniforms;
    u.uPx.value.set(1 / w, 1 / h);
    u.uNF.value.set(st.camera.near, st.camera.far);
    // ピントは主役の馬の胴（カメラの向きに測った距離）
    const f = new THREE.Vector3(0, 1.2, 0).applyMatrix4(st.camera.matrixWorldInverse);
    u.uF.value = Math.max(1, -f.z);
    u.uR.value = 11 * (h / 626);
    renderer.setRenderTarget(rt);
    renderer.render(st.scene, st.camera);
    renderer.setRenderTarget(null);
    renderer.render(scene, cam);
  };
}

// 描画器ごとに持つもの（レンズと、空の映り込みの布）。描画器は失われると作り直される（cardart.js の artRenderer）ので、描画器を鍵にする。
const kits = new WeakMap();
function kitOf(renderer) {
  let k = kits.get(renderer);
  if (!k) {
    setupRenderer(renderer);
    kits.set(renderer, k = { lens: makeLens(renderer), env: new Map() });
  }
  return k;
}
/** 空の映り込み（毛の艶・ヘルメット・革）。背景の種類と日の向きが同じなら使い回す。 */
function useEnv(renderer, st) {
  const { env } = kitOf(renderer);
  if (!env.has(st.envKey)) {
    if (env.size > 12) { for (const t of env.values()) t?.dispose(); env.clear(); }
    env.set(st.envKey, skyEnvironment(renderer, st.sky, st.envGround));
  }
  const rt = env.get(st.envKey);
  st.scene.environment = rt?.texture ?? null;
  st.scene.environmentIntensity = 0.55;
}

/** 馬の層（透明の地）。ここで影の布も描く。 */
function renderSubject(renderer, st) {
  useEnv(renderer, st);
  st.subject.visible = true;
  st.bg.visible = false;
  renderer.shadowMap.autoUpdate = true;
  renderer.setClearColor(0x000000, 0);
  renderer.render(st.scene, st.camera);
}
/** 背景の層。馬は隠すが、影の布は直前の馬の層で描いたものを使う（馬の無い地面に、馬の影だけが落ちる）。renderSubject の後に呼ぶ。 */
function renderBackground(renderer, st, w, h) {
  st.subject.visible = false;
  st.bg.visible = true;
  renderer.shadowMap.autoUpdate = false;
  renderer.setClearColor(0x000000, 1);
  kitOf(renderer).lens(st, w, h);
  renderer.shadowMap.autoUpdate = true;
  st.subject.visible = true;
}

function rail(x, z0, z1, mat, postMat) {
  const g = new THREE.Group();
  const len = z1 - z0;
  const bar = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.12, len), mat);
  bar.position.set(x, 1.0, (z0 + z1) / 2);
  g.add(bar);
  for (let z = z0; z <= z1; z += 2.5) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.0, 0.08), postMat);
    p.position.set(x, 0.5, z);
    g.add(p);
  }
  return g;
}

/** ゴール板。内ラチの外に立つ円い標識（赤い縁の白）。 */
function finishPost() {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 3.2, 10), new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.5 }));
  pole.position.y = 1.6;
  g.add(pole);
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.06, 32), new THREE.MeshStandardMaterial({ color: 0xd8262c, roughness: 0.45 }));
  disc.rotation.z = Math.PI / 2;
  disc.position.y = 3.3;
  g.add(disc);
  const inner = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.08, 32), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45 }));
  inner.rotation.z = Math.PI / 2;
  inner.position.y = 3.3;
  g.add(inner);
  return g;
}

/** 蹴り上げた芝の塊。走っている感じは脚より、足元から飛ぶものの方が伝わる。 */
function clods(rnd, n) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0x4a3a22, roughness: 0.9 });
  const grass = new THREE.MeshStandardMaterial({ color: 0x3f8f3a, roughness: 0.9 });
  for (let i = 0; i < n; i++) {
    const m = new THREE.Mesh(new THREE.DodecahedronGeometry(0.025 + rnd() * 0.035, 0), rnd() < 0.75 ? mat : grass);
    // 後ろ脚の蹄から後ろ上へ飛ぶ（前に散らすと足元のごみに見えた）。
    m.position.set((rnd() - 0.5) * 0.7, 0.15 + rnd() * 0.8, -1.2 - rnd() * 2.4);
    m.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3);
    g.add(m);
  }
  return g;
}

/**
 * カメラの構え。主役の馬の足元を原点に、馬は +z へ走る。
 * pos はカメラ、look は見る点、fov は画角。
 */
export const SHOTS = {
  // 参考：ゴール後の流し撮り。真横の望遠、馬の高さ。内ラチは写さず、すぐ後ろにラチ、背景は大きくぼけたスタンド。
  profile: { name: '真横', pos: [12, 1.3, 0.0], look: [0, 1.38, 0.0], fov: 18.5, inner: false, rails: [-3.0], sun: [0.7, 0.2, 0.7] },
  // 参考：ガッツポーズの斜め前。内ラチ越し（手前にラチが横切る）、少し見上げる。
  finish: { name: '斜め前', pos: [8.5, 1.05, 8.5], look: [0, 1.45, 0.4], fov: 15, inner: true, rails: [-3.0], sun: [0.75, 0.22, 0.6] },
  front: { name: '正面', pos: [0.7, 1.5, 6.0], look: [-0.2, 1.4, 0.2], fov: 30, inner: true, rails: [] },
  face: { name: '顔のアップ', pos: [1.6, 1.85, 3.6], look: [0, 1.75, 1.2], fov: 32, inner: true, rails: [] },
  low: { name: '見上げ', pos: [2.6, 0.28, 3.8], look: [0, 1.65, 0.4], fov: 54, inner: true, rails: [] },
  side: { name: '真横（近く）', pos: [3.1, 1.35, 0.9], look: [0, 1.3, 0.7], fov: 58, inner: true, rails: [] },
  // 参考：追い比べの斜め前（馬の右前から望遠、少し低め。馬は画面の左へ向かう）。内ラチは手前に来るので置かず、
  // すぐ後ろにラチ。ゴール板は写さない。
  charge: { name: '追う斜め前', pos: [11.2, 1.0, 6.6], look: [0, 1.28, 0.3], fov: 13.5, inner: false, rails: [-3.0], post: false, sun: [0.5, 0.62, 0.6] },
  // 参考：1999 年の凱旋門賞の写真（モンジューとエルコンドルパサーの追い比べ）。追う斜め前より引いて、2 頭とも脚元まで入れる。
  arc: { name: '追い比べ（引き）', pos: [13.5, 1.2, 7.2], look: [-1.1, 1.3, -0.8], fov: 15.5, inner: false, rails: [-3.4], post: false, sun: [0.35, 0.75, 0.5] },
  duel: { name: '競り合い', pos: [2.2, 1.25, 7.0], look: [-1.1, 1.4, -0.3], fov: 32, inner: true, rails: [] },
};

// ---- 固有スキルのエフェクト（3D）。カードの絵とカードエディットの見本も、観戦と同じ 3D のエフェクト（createFx3d）で描く。
// 以前は馬の形に 2D で重ねて描いていたので、カメラを回してもエフェクトの向きが変わらなかった（竜巻の帯は見る角度で向きを変える）。
// 止めた絵の時刻は 1.2 秒＋利用者の決めた時間（カードエディットの「時間」）。そこまで 0.05 秒ずつ進めて粒を出そろわせる（同じ値なら同じ絵）。
const FX_LIFE = 1e4;   // 止めた絵は消え際に入らない
const FX_T0 = 1.2;
function attachFx(st, fx) {
  const hero = st.models[0];
  const f = hero.batch.withParts(() => createFx3d(fx.kind, fx.seed ?? 1, { source: hero.group, rider: hero.rider }));
  if (!f) return null;
  hero.group.add(f.group);
  const T = FX_T0 + (fx.time ?? 0);
  for (let a = 0; a < T; a += 0.05) f.update(a, FX_LIFE, st.camera);
  f.update(T, FX_LIFE, st.camera);
  return { f, T, key: `${fx.kind}:${fx.time ?? 0}:${fx.seed ?? 1}` };
}
function detachFx(cur) {
  if (!cur) return;
  cur.f.group.parent?.remove(cur.f.group);
  cur.f.dispose();
}
/**
 * エフェクトだけの層（2D の canvas）。馬・騎手・影は深度だけ描き（色を書かない）、エフェクトは深度を見る：
 * 馬の向こう側は馬に隠れ、手前は馬に重なる 1 枚になる（馬の絵の上に重ねる）。
 * 加算で光る部分は透明の地に描くと濃さ（α）が育たずに消える（落とし穴 91）ので、黒の地に描いた光から濃さを起こす
 * （α＝いちばん明るい色の値、色＝光 ÷ α）。
 */
function fxLayer(renderer, st, cur, w, h) {
  const inFx = new Set();
  cur.f.group.traverse((o) => inFx.add(o));
  const saved = [];
  st.subject.traverse((o) => {
    for (const m of [o.material].flat()) {
      if (!m) continue;
      if (inFx.has(o)) { saved.push([m, 'depthTest', m.depthTest]); m.depthTest = true; }
      else { saved.push([m, 'colorWrite', m.colorWrite]); m.colorWrite = false; }
    }
  });
  const bgVis = st.bg.visible;
  st.bg.visible = false;
  cur.f.group.visible = true;
  renderer.setClearColor(0x000000, 1);
  // エフェクトはトーンマップを掛けない（ACES で帯の白とミントがくすんだ灰色になった。観戦と同じ色で）
  const tm = renderer.toneMapping;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.render(st.scene, st.camera);
  renderer.toneMapping = tm;
  // 戻すのは逆の順に（共有の材質は 2 度目に「書き換えた後の値」を保存しているので、前から戻すと書き換えた値が残って馬が透けた）
  for (let i = saved.length - 1; i >= 0; i--) { const [m, k, v] = saved[i]; m[k] = v; }
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(renderer.domElement, 0, 0, w, h);
  const img = g.getImageData(0, 0, w, h), d = img.data;
  // 馬と騎手の形（白）。形の上に重なるエフェクトは薄める（撮影の舞台はカメラが近く、手前の帯や殻が馬を覆い隠した）
  const keep = new Set(st.models.map((m) => m.group));
  const hidden = st.subject.children.filter((x) => !keep.has(x) && x.visible);
  for (const x of hidden) x.visible = false;
  cur.f.group.visible = false;
  // 形は透明の地に描いた馬の濃さ（α）で取る（骨付きの形は、白い材質へ差し替えて描くと姿勢が崩れる）
  renderer.setClearColor(0x000000, 0);
  renderer.render(st.scene, st.camera);
  for (const x of hidden) x.visible = true;
  st.bg.visible = bgVis;
  g.clearRect(0, 0, w, h);
  g.drawImage(renderer.domElement, 0, 0, w, h);
  const md = g.getImageData(0, 0, w, h).data;
  for (let i = 0; i < d.length; i += 4) {
    const a = Math.max(d[i], d[i + 1], d[i + 2]);
    if (a < 2) { d[i + 3] = 0; continue; }
    const k = 255 / a;
    d[i] = Math.min(255, d[i] * k); d[i + 1] = Math.min(255, d[i + 1] * k); d[i + 2] = Math.min(255, d[i + 2] * k);
    // 馬の上は 0.45、ほかは 0.9 の濃さ
    d[i + 3] = a * (0.9 - 0.45 * (md[i + 3] / 255));
  }
  g.putImageData(img, 0, 0);
  return c;
}

/**
 * ゴールの瞬間を撮る。
 * @param {THREE.WebGLRenderer} renderer alpha 付きの描画器（使い回す。WebGL を増やさない：落とし穴 23）
 * @param {{width:number,height:number,hero:{id,coat,gate,frame},rivals?:Array,shot?:string,phase?:number,sun?:number[]}} o
 *   rivals は [{ id, coat, gate, frame, dx, dz, phase }]（dx は横、dz は前後のずれ m）。phase は完歩の位相 0..1。
 * @returns {{background:string, subject:string, mask:string|null, sun:{x:number,y:number,visible:boolean}}} 画像（dataURL。mask は o.mask のときだけ、馬と騎手だけの形）と太陽の画面位置（0..1）
 */
export function shootFinish(renderer, o) {
  const st = buildStage(o);
  const { width, height } = o;
  const { scene, camera, bg, subject, models, sunDir } = st;
  renderer.setSize(width, height, false);
  kitOf(renderer);
  // エフェクト（o.fx = { kind, time, seed }）は別の層で撮る。馬の層・形には入れない
  const fx = o.fx ? attachFx(st, o.fx) : null;
  if (fx) fx.f.group.visible = false;

  // 馬だけ（透明の地）→ 背景だけの順に描いて、その場で読み出す（描いた直後なら preserveDrawingBuffer は要らない）。
  // 馬の層は毛と芝の粒で細かく、PNG だと 1 枚 400KB を超える。webp を書けない環境（Safari）では PNG が返る。
  renderSubject(renderer, st);
  const subjectUrl = renderer.domElement.toDataURL('image/webp', 0.94);
  renderBackground(renderer, st, width, height);
  const background = renderer.domElement.toDataURL('image/jpeg', 0.92);
  subject.visible = true;
  bg.visible = false;
  renderer.setClearColor(0x000000, 0);
  // 馬と騎手だけの形（カードの箔押しの輪郭に使う）。影・芝の塊・風の筋まで含めると、輪郭がそれらも縁取ってしまう。
  let maskUrl = null;
  if (o.mask) {
    const keep = new Set(models.map((m) => m.group));
    const hidden = subject.children.filter((c) => !keep.has(c) && c.visible);
    for (const c of hidden) c.visible = false;
    renderer.render(scene, camera);
    maskUrl = renderer.domElement.toDataURL('image/png');
    for (const c of hidden) c.visible = true;
  }

  const sp = sunDir.clone().multiplyScalar(800).project(camera);
  const sun = { x: (sp.x + 1) / 2, y: (1 - sp.y) / 2, visible: sp.z < 1 && Math.abs(sp.x) < 1.4 && Math.abs(sp.y) < 1.4 };
  // 主役の頭の画面の位置（0..1）。アイコンで顔のあたりを丸く切り取るのに使う（構えと向きで頭の位置が違う）。
  const hp = new THREE.Vector3();
  models[0].head.getWorldPosition(hp);
  hp.project(camera);
  const head = { x: (hp.x + 1) / 2, y: (1 - hp.y) / 2 };
  const fxFront = fx ? fxLayer(renderer, st, fx, width, height).toDataURL('image/png') : null;
  detachFx(fx);
  st.dispose();
  return { background, subject: subjectUrl, mask: maskUrl, sun, head, fx: fxFront };
}

/**
 * 脚の運び（完歩の位相 ph）と脚ごとの角度（legPose）を馬に当て、いちばん低い蹄を地面に着ける。
 * 撮影の舞台と、カードエディットの生の舞台（createPoseStage）で同じ当て方をする。
 */
/** リグの部位（馬）。脚は 'lf.hip' の形（lf 左前・rf 右前・lh 左後・rh 右後 × hip・knee・fetlock）。 */
const LEG_IDX = { lf: 0, rf: 1, lh: 2, rh: 3 };
function rigObject(m, key) {
  const [a, b] = key.split('.');
  if (b) return m.legs[LEG_IDX[a]]?.[b] ?? null;
  return m.parts?.[key] ?? null;
}

/**
 * 部位の先端（部位の座標）。リグの点はここに置き、支点（部位の原点）の周りに回す。点を支点に置くと、掴んだ瞬間の
 * 角度が決まらず逆へ回った。子の関節があればその位置（首 → 項、付け根 → 膝…）、無ければ部位の形でいちばん遠い頂点（鼻先・耳の先・尾の先・蹄）。
 */
const TIP_CHILD = { neck: (m) => m.parts.head, tail: (m) => m.parts.tailFlow };
const tipCache = new WeakMap();
function tipLocal(m, key, ob) {
  const [l, j] = key.split('.');
  if (j === 'hip') return m.legs[LEG_IDX[l]].knee.position.clone();
  if (j === 'knee') return m.legs[LEG_IDX[l]].fetlock.position.clone();
  if (TIP_CHILD[key]) return TIP_CHILD[key](m).position.clone();
  if (key === 'body') return new THREE.Vector3(0, 1.25, 0.15);
  if (tipCache.has(ob)) return tipCache.get(ob).clone();
  let best = new THREE.Vector3(), bd = -1;
  const v = new THREE.Vector3();
  for (const c of ob.children) {
    if (!c.isMesh || !c.geometry?.attributes?.position) continue;
    const pos = c.geometry.attributes.position;
    for (let i = 0; i < pos.count; i += 3) {
      v.fromBufferAttribute(pos, i).applyMatrix4(c.matrix);
      const d = v.lengthSq();
      if (d > bd) { bd = d; best = v.clone(); }
    }
  }
  tipCache.set(ob, best);
  return best.clone();
}

// リグで動かせる部位の、作った直後の回転（馬ごと）。update() は首・頭・脚の x しか毎回書き直さないので、
// y・z にずれを += で足すと当て直すたびに積み上がり、首の横振りが暴れ、頭を動かすと首のずれがもう一度足された。
const rigBase = new WeakMap();
function rigReset(m) {
  let base = rigBase.get(m);
  if (!base) {
    const obs = [...Object.values(m.parts ?? {}), ...m.legs.flatMap((L) => [L.hip, L.knee, L.fetlock])].filter(Boolean);
    base = obs.map((o) => [o, o.rotation.clone()]);
    rigBase.set(m, base);
  }
  for (const [o, r] of base) o.rotation.copy(r);
}

/** 蹄と繋の頂点（球節の組の座標）。いちばん低い点を地面に着けるのに使う。 */
function hoofPoints(fetlock) {
  const out = [], v = new THREE.Vector3();
  for (const c of fetlock.children) {
    const p = c.isMesh && c.geometry?.attributes?.position;
    if (!p) continue;
    c.updateMatrix();
    for (let i = 0; i < p.count; i += 2) out.push(v.fromBufferAttribute(p, i).applyMatrix4(c.matrix).clone());
  }
  return out;
}
/** 馬の組のすべての面が影を落とし、受けるようにする（騎手は作り直されるので、そのたびに）。 */
function shadeAll(g) { g.traverse((x) => { if (x.isMesh) { x.castShadow = true; x.receiveShadow = true; } }); }

function poseModel(m, ph, legPose, dx = 0, dz = 0, rig = null) {
  rigReset(m);
  m.update(((ph % 1) + 1) % 1 * STRIDE, 17, 0);
  // 写真に合わせて脚ごとの角度を上書きする（legPose：lf 左前・rf 右前・lh 左後・rh 右後 → { hip, knee, fetlock } のラジアン）。
  // 股は正で後ろ、前脚の膝は正で蹄を後ろへ畳む。位相だけでは「左前を伸ばし、右前は畳む」の組み合わせが作れなかった。
  if (legPose) {
    ['lf', 'rf', 'lh', 'rh'].forEach((k, i) => {
      const q = legPose[k];
      if (!q) return;
      for (const j of ['hip', 'knee', 'fetlock']) if (q[j] != null) m.legs[i][j].rotation.x = q[j];
    });
  }
  // カードエディットのリグ：位相と脚の角度で決めた姿に、部位ごとの回転のずれ（ラジアン、x 縦・y 横・z ひねり）を足す。
  // ずれで持つので、脚の運びを変えても「首をもう少し下げた」が残る。
  if (rig) {
    for (const [key, d] of Object.entries(rig)) {
      const o = rigObject(m, key);
      if (!o || !Array.isArray(d)) continue;
      o.rotation.x += d[0] || 0; o.rotation.y += d[1] || 0; o.rotation.z += d[2] || 0;
    }
  }
  m.group.position.set(dx, 0, dz);
  // 脚を伸ばした位相では 4 本とも宙に浮き、影から離れて飛んでいるように見えた。いちばん低い蹄を地面に着ける。
  m.group.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  let low = Infinity;
  m.legs.forEach((L, i) => { for (const p of m.hoof[i]) low = Math.min(low, v.copy(p).applyMatrix4(L.fetlock.matrixWorld).y); });
  if (low > 0) m.group.position.y -= low;
  m.group.updateMatrixWorld(true);
  // 首や頭を動かしたら手綱を張り直す（銜の位置が変わる）
  m.refreshReins?.();
  m.group.updateMatrixWorld(true);
}

/** カメラの構え（o.camera があればそれ。カードエディットで動かしたカメラ）。 */
export function shotCamera(o) {
  const S = SHOTS[o.shot ?? 'profile'] ?? SHOTS.profile;
  const c = o.camera;
  return { pos: c?.pos ?? S.pos, look: c?.look ?? S.look, fov: c?.fov ?? S.fov };
}

/** 撮影の舞台を組む（描かない）。shootFinish と createPoseStage が使う。 */
function buildStage(o) {
  const { width, height, hero, rivals = [], shot = 'profile', phase = 0.25, surface = '芝', riderPose = 'celebrate' } = o;
  const S = SHOTS[shot] ?? SHOTS.profile;
  const scene = new THREE.Scene();
  const sunDir = new THREE.Vector3(...(o.sun ?? S.sun ?? [-0.35, 0.16, -1])).normalize();
  const bg = new THREE.Group();
  const subject = new THREE.Group();
  scene.add(bg, subject);

  const B = BACKDROPS[o.backdrop] ?? BACKDROPS.sunset;
  const sunColor = new THREE.Color(B.sunColor);
  const sky = makeSkyDome({ ...B, sunDir, seed: 0.31 });
  bg.add(sky);
  // 地面と木のシェーダが見る太陽と空の色
  const env = makeEnvUniforms();
  env.uSunDir.value.copy(sunDir);
  env.uSkyCol.value.set(B.mid);
  env.uSunCol.value.copy(sunColor).multiplyScalar(B.sun);
  // 光：空の光・日差し（影を落とす）・馬の毛色が読めるようカメラ側から弱く当てる光（落とし穴 24）。
  scene.add(new THREE.HemisphereLight(0xdfe8f4, 0x64743e, B.hemi * Math.PI));
  const key = new THREE.DirectionalLight(0xfff4e6, 0.34 * Math.PI);
  key.position.set(...shotCamera(o).pos).add(new THREE.Vector3(0, 6, 0));
  scene.add(key);
  const sun = new THREE.DirectionalLight(sunColor, B.sun * Math.PI);
  // 影は日の高さを少し持ち上げて落とす（構えの日は低く、そのままだと影が画面の外まで伸びて馬の足もとに残らない）
  sun.position.set(sunDir.x, Math.max(sunDir.y, 0.42), sunDir.z).normalize().multiplyScalar(40);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(2048);
  Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 1, far: 80 });
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.02;
  sun.shadow.radius = B.dark > 0.7 ? 2 : 6;
  sun.shadow.intensity = B.dark;
  scene.add(sun);

  // 地面：走路（芝は刈り込みの縞）、内馬場、外の舗装。質感・縞・むらはシェーダが描く（look.js）
  const dirtCourse = surface === 'ダート';
  const flat = (w, l, mat, x, y) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, l).rotateX(-Math.PI / 2), mat);
    m.position.set(x, y, 0);
    m.receiveShadow = true;
    bg.add(m);
    return m;
  };
  flat(INNER_X - OUTER_X, 520, groundMaterial(dirtCourse ? { kind: 'dirt', env, colors: DIRT } : { kind: 'turf', env, colors: TURF, stripe: 7 }), (INNER_X + OUTER_X) / 2, 0);
  flat(400, 520, groundMaterial({ kind: B.sand ? 'dirt' : 'field', env, colors: B.infield }), INNER_X + 199, -0.01);   // 走路の下へ 1m 重ねる（端を合わせると、低いカメラで隙間に空の線が出た）
  flat(10, 520, new THREE.MeshLambertMaterial({ color: B.apron ?? 0x8e8a80 }), (OUTER_X + STAND_X) / 2, -0.005);
  // 決勝線（白い線）
  const line = new THREE.Mesh(new THREE.PlaneGeometry(INNER_X - OUTER_X, 0.12), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  line.rotation.x = -Math.PI / 2;
  // facing: 'right' は馬を画面の右へ向ける（馬の組を 180° 回して左の体側を写す。参考写真のイージーゴア）。
  // ゴール板と決勝線は、どちらの向きでも馬の後ろ（もう過ぎた位置）に置く。
  const flip = o.facing === 'right';
  const passed = flip ? 9 : -9;
  line.position.set((INNER_X + OUTER_X) / 2, 0.01, passed);   // ゴール板と同じく、もう過ぎた線
  bg.add(line);

  const railMat = new THREE.MeshStandardMaterial({ color: 0xf6f6f2, roughness: 0.4 });
  // 内ラチはカメラと馬の間に来る構えがある（手前を横切るラチ）。写したくない構えでは置かない。
  if (S.inner !== false) bg.add(rail(INNER_X, -160, 160, railMat, railMat));
  bg.add(rail(OUTER_X, -160, 160, railMat, railMat));
  for (const x of S.rails ?? []) bg.add(rail(x, -160, 160, railMat, railMat));
  const post = finishPost();
  // ゴール板は内ラチ側でカメラと馬の間に立つので、決勝線を過ぎたあと（馬の後ろ）に置く。手前に白い柱が立って馬を割った。
  post.position.set(INNER_X + 0.9, 0, passed);
  if (S.post !== false) bg.add(post);

  // スタンド：段になった観客席と屋根。
  const crowd = new THREE.Mesh(new THREE.PlaneGeometry(320, 26), new THREE.MeshStandardMaterial({ map: crowdTexture(), color: 0xd0d2d6, roughness: 0.95 }));
  crowd.rotation.y = Math.PI / 2;
  crowd.rotation.x = 0;
  crowd.position.set(STAND_X - 9, 9, 0);
  crowd.rotation.order = 'YXZ';
  crowd.rotation.x = -0.62;      // 客席は奥へ上がる
  crowd.material.map.repeat.set(4, 1);
  crowd.material.map.wrapS = THREE.RepeatWrapping;
  if (B.stand) bg.add(crowd);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(14, 0.8, 320), new THREE.MeshStandardMaterial({ color: 0x8d949c, roughness: 0.6 }));
  roof.position.set(STAND_X - 12, 22, 0);
  roof.rotation.z = -0.12;
  if (B.stand) bg.add(roof);
  const wall = new THREE.Mesh(new THREE.BoxGeometry(1, 3, 320), new THREE.MeshStandardMaterial({ color: 0x2f5a3a, roughness: 0.8 }));
  wall.position.set(STAND_X, 1.5, 0);
  if (B.stand) bg.add(wall);
  // 木は葉の塊の形とシェーダ（look.js。観戦の外の木と同じ）
  const treeMat = leafMaterial(env);
  const tree = (list) => {
    if (!list.length) return;
    [3, 8].forEach((sd, k) => {
      const mine = list.filter((_, i) => i % 2 === k);
      const im = new THREE.InstancedMesh(crownGeometry(sd, 8, 2), treeMat, mine.length);
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
      mine.forEach((t, i) => {
        im.setMatrixAt(i, m4.compose(new THREE.Vector3(t.x, t.y, t.z), q.setFromAxisAngle(up, t.a), new THREE.Vector3(t.r, t.r * 1.15, t.r)));
        im.setColorAt(i, new THREE.Color(t.c));
      });
      im.frustumCulled = false;
      bg.add(im);
    });
  };
  const LEAF = [0x5c7f36, 0x6c8f40, 0x4f7332];
  // park：スタンドの代わりに、外の芝コース（白いラチ 2 本）・生け垣・丸い樹冠の高い木立（写真の奥）
  if (B.park) {
    flat(200, 520, groundMaterial({ kind: 'turf', env, colors: TURF, stripe: 12 }), OUTER_X - 100, -0.004);
    bg.add(rail(OUTER_X - 16, -160, 160, railMat, railMat));
    const rp = seeded((hero.id ?? 1) + 7);
    // 生け垣も葉の塊（箱のままだと緑の壁に見えた）。木立は遠く（望遠で寄せると近い木は画面の上半分を覆った）
    tree(Array.from({ length: 150 }, (_, i) => ({ x: OUTER_X - 40, y: 1.1, z: -150 + i * 2 + rp(), r: 1.7, a: rp() * 6, c: 0x4a6a2e })));
    tree(Array.from({ length: 90 }, (_, i) => ({ x: OUTER_X - 110 - rp() * 50, y: 5 + rp() * 6, z: -260 + i * 6 + rp() * 4, r: 5 + rp() * 5, a: rp() * 6, c: LEAF[i % 3] })));
  }
  // 内馬場の向こうの木立
  const rnd = seeded(hero.id ?? 1);
  if (B.trees) tree(Array.from({ length: 60 }, (_, i) => { const r = 3 + rnd() * 3; return { x: INNER_X + 70 + rnd() * 60, y: r * 0.9, z: -200 + i * 7 + rnd() * 4, r, a: rnd() * 6, c: LEAF[i % 3] }; }));

  // 馬：主役と相手。脚の位相は update に「進んだ距離」で渡す（1 完歩 = STRIDE m）。
  const models = [];
  const place = (h, dx, dz, ph, detail) => {
    const m = makeHorse({ id: h.id, gate: h.gate ?? 1, frame: h.frame ?? 1, coat: h.coat, marks: h.marks ?? null, silks: h.silks ?? null, gear: h.gear ?? null, detail,
      riderPose: h === hero ? riderPose : 'race', riderRig: h.rig?.rider ?? null });
    // 毛の材質（horsebatch.js）。騎手はカードエディットで作り直すのでまとめない。部位の先端と蹄の形は、部品を外す前に測る
    for (const k of [...Object.keys(m.parts ?? {}), 'lf.fetlock', 'rf.fetlock', 'lh.fetlock', 'rh.fetlock']) { const ob = rigObject(m, k); if (ob) tipLocal(m, k, ob); }
    m.hoof = m.legs.map((L) => hoofPoints(L.fetlock));
    m.batch = batchHorse(m, { keepPhysical: true, skip: m.rider });
    shadeAll(m.group);
    poseModel(m, ph, h.legPose, dx, dz, h.rig?.horse ?? null);
    subject.add(m.group);
    // 足もとの柔らかい陰（影の布だけだと、宙に浮いた脚の下が明るいまま）。地面の側に置く
    const sh = makeShadowPatch();
    sh.position.set(flip ? -dx : dx, 0.015, flip ? -dz : dz);
    bg.add(sh);
    const cl = dirtCourse ? dust(rnd) : clods(rnd, 14);
    cl.position.set(dx, 0, dz);
    subject.add(cl);
    models.push(m);
  };
  place(hero, 0, 0, phase, 'high');
  for (const r of rivals) place(r, r.dx ?? -2.2, r.dz ?? -1.2, r.phase ?? phase + 0.37, 'high');

  // 馬の組の原点で回す。体の中心で回すと馬が後ろへずれて尾が切れた（写真に合わせた構図はこちら）。
  // 首を伸ばす位相（0.2 前後）では鼻先が画面の右端に寄るので、右向きのカードは脚の運び（phase）で合わせる。
  if (flip) subject.rotation.y = Math.PI;
  subject.updateMatrixWorld(true);
  const cam0 = shotCamera(o);
  const camera = new THREE.PerspectiveCamera(cam0.fov, width / height, 0.1, 2000);
  camera.position.set(...cam0.pos);
  camera.lookAt(new THREE.Vector3(...cam0.look));
  camera.updateMatrixWorld();
  // 風の筋（駆け抜ける速さ）。主役の馬の周りに、カメラへ向けて置く。止めた 1 コマなので流さない（dt 0）。
  // 画角に入る前後 6m に寄せる（レースの 10m のままだと大半が画面の外）。透明の地に描くので普通の合成。
  let wind = null;
  if (o.wind !== false) {
    wind = makeWind({
      count: 40, seed: (hero.id ?? 1) * 7 + 3, zRange: [-3.8, 2.2], width: 2,
      opacity: o.windOpacity ?? 0.85, blending: 'normal', color: 0xfff6e2,
    });
    subject.add(wind.group);
    wind.update(0, 17, camera);
  }

  const dispose = () => {
    // 馬は disposeHorse で（顔の布は使い回すので捨てない）。舞台は全部捨てる。
    for (const m of models) { m.batch.dispose(); disposeHorse(m.group); }
    sun.shadow.dispose?.();
    sun.shadow.map?.dispose();
    const horseGroups = new Set(models.map((m) => m.group));
    for (const c of subject.children) {
      if (horseGroups.has(c)) continue;
      c.traverse((x) => { x.geometry?.dispose(); x.material?.dispose?.(); });
    }
    bg.traverse((x) => {
      if (x.geometry && !x.geometry.userData?.shared) x.geometry.dispose();
      for (const mt of [x.material].flat()) { if (!mt) continue; mt.map?.dispose(); mt.dispose(); }
    });
  };
  return { scene, camera, bg, subject, models, sunDir, wind, sky, envKey: `${o.backdrop ?? 'sunset'}:${dirtCourse}:${sunDir.toArray().map((x) => x.toFixed(2))}`, envGround: dirtCourse ? 0x7d6444 : 0x3f6b28, dispose };
}

/**
 * カードエディットの生の舞台。撮影の舞台を 1 度組み、脚の運び・脚の角度・カメラは組み直さずに動かす（スライダーを動かすたびに
 * 舞台を作り直すと、芝や観客の布を毎回描いて重い）。馬具・騎手の姿勢・勝負服・構え・背景など形の変わる値は呼び出し側が作り直す。
 * 描画器は呼び出し側が渡す（カードの絵を撮るのと同じ 1 つを使い回す。WebGL を増やさない：落とし穴 23）。
 * 描いた絵は 2D の canvas に写す（馬の層を先に描いて取っておき、背景の上に重ねる）。
 */
export function createPoseStage(o) {
  const st = buildStage({ ...o, width: o.width ?? 606, height: o.height ?? 626 });
  const hero = st.models[0];
  let ph = o.phase ?? 0.25;
  let lp = o.hero?.legPose ?? null;
  let rig = o.hero?.rig ?? null;
  let riderKey = JSON.stringify(rig?.rider ?? null);
  const riderPoseName = o.riderPose ?? 'celebrate';
  const camera = st.camera;
  const v = new THREE.Vector3();
  const toCanvas = (p, w, h) => { v.copy(p).project(camera); return { x: (v.x + 1) / 2 * w, y: (1 - v.y) / 2 * h, z: v.z }; };
  let curFx = null, tmp = null;
  const riderPoint = (key) => hero.rider?.localToWorld(new THREE.Vector3(...riderPointPos(riderPoseName, rig?.rider, key))) ?? null;
  return {
    /** 脚の運びと脚ごとの角度を当て直す。 */
    pose(phase, legPose) {
      ph = phase ?? ph;
      lp = legPose;
      poseModel(hero, ph, lp, 0, 0, rig?.horse ?? null);
    },
    /** リグ（{ horse: { 部位: [x,y,z] }, rider: { 点: [x,y,z] } }）を当て直す。騎手の点が変わったときだけ騎手を作り直す。 */
    setRig(r) {
      rig = r ?? null;
      const k = JSON.stringify(rig?.rider ?? null);
      if (k !== riderKey) { riderKey = k; hero.setRiderRig(rig?.rider ?? null); shadeAll(hero.rider); }
      poseModel(hero, ph, lp, 0, 0, rig?.horse ?? null);
    },
    /**
     * 画面の点（canvas の画素）。pts は部位の先端と騎手の点、piv は馬の部位の支点（骨の線の元）。
     * @returns {{ pts: Object<string,{x:number,y:number,z:number}>, piv: Object<string,{x:number,y:number,z:number}> }}
     */
    handles(keys, riderKeys, w, h) {
      const pts = {}, piv = {};
      for (const k of keys) {
        const ob = rigObject(hero, k);
        if (!ob) continue;
        // 点は部位の先端、線は支点から先端へ（骨）
        pts[k] = toCanvas(ob.localToWorld(tipLocal(hero, k, ob)), w, h);
        piv[k] = toCanvas(ob.getWorldPosition(new THREE.Vector3()), w, h);
      }
      for (const k of riderKeys) {
        const p = riderPoint(k);
        if (p) pts[`rider.${k}`] = toCanvas(p, w, h);
      }
      // 蹄と鼻先（動かさない、骨の線の先だけ）
      return { pts, piv };
    },
    /**
     * 部位を画面の上でドラッグしたぶん回す。軸（'x' 縦・'y' 横・'z' ひねり）の向きがカメラに向いていれば、
     * 支点の周りの画面の角度の変化をそのまま回転に（右手の法則で、軸が手前を向くと画面で反時計回りが正）。
     * 軸が画面に沿っている（真横から y を回すなど）ときは、上下のドラッグの量で回す。
     * @returns {number} 回転のずれ（ラジアン）
     */
    dragAngle(key, axis, from, to, w, h) {
      const ob = rigObject(hero, key);
      if (!ob) return 0;
      const pivot = ob.getWorldPosition(new THREE.Vector3());
      const c = toCanvas(pivot, w, h);
      const basis = new THREE.Matrix4().extractRotation((ob.parent ?? ob).matrixWorld);
      const ax = new THREE.Vector3(axis === 'x' ? 1 : 0, axis === 'y' ? 1 : 0, axis === 'z' ? 1 : 0).applyMatrix4(basis).normalize();
      const toCam = camera.position.clone().sub(pivot).normalize();
      const facing = ax.dot(toCam);
      if (Math.abs(facing) < 0.35) return (to.y - from.y) * 0.012 * (facing < 0 ? -1 : 1);
      let d = Math.atan2(to.y - c.y, to.x - c.x) - Math.atan2(from.y - c.y, from.x - c.x);
      if (d > Math.PI) d -= Math.PI * 2;
      if (d < -Math.PI) d += Math.PI * 2;
      // canvas の y は下向きなので、画面の角度の増加は時計回り
      return -d * Math.sign(facing);
    },
    /** 騎手の点を画面の上でドラッグしたぶん動かす（カメラの面の中で）。騎手の組の座標のずれ [x,y,z] を返す。 */
    dragRider(key, from, to, w, h) {
      const p = riderPoint(key);
      if (!p || !hero.rider) return [0, 0, 0];
      const n = p.clone().project(camera);
      const n2 = new THREE.Vector3(n.x + (to.x - from.x) / w * 2, n.y - (to.y - from.y) / h * 2, n.z).unproject(camera);
      const a = hero.rider.worldToLocal(p.clone()), b = hero.rider.worldToLocal(n2);
      return [b.x - a.x, b.y - a.y, b.z - a.z];
    },
    /** 今の脚の角度（位相で決まる値に上書きを重ねたもの）。スライダーの初めの値に使う。 */
    legAngles() {
      const out = {};
      ['lf', 'rf', 'lh', 'rh'].forEach((k, i) => {
        const L = hero.legs[i];
        out[k] = { hip: L.hip.rotation.x, knee: L.knee.rotation.x, fetlock: L.fetlock.rotation.x };
      });
      return out;
    },
    /** カメラ（{ pos, look, fov }）。 */
    setCamera(c) {
      camera.position.set(...c.pos);
      camera.fov = c.fov;
      camera.lookAt(new THREE.Vector3(...c.look));
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      st.wind?.update(0, 17, camera);
    },
    /** canvas（2D）へ描く（カードの絵と同じ描き方）。 */
    // fx：固有スキルのエフェクト（{ kind, time, seed }。カードエディットの見本。焼き込むカードの絵と同じ 3D の描き方）
    render(renderer, canvas, fx = null) {
      // 種類と時間が同じあいだはエフェクトを作り直さない（カメラだけ変わったときは同じ時刻で 1 度更新して、見る角度に合わせる）
      const key = fx ? `${fx.kind}:${fx.time ?? 0}:${fx.seed ?? 1}` : null;
      if (curFx && curFx.key !== key) { detachFx(curFx); curFx = null; }
      if (fx && !curFx) curFx = attachFx(st, fx);
      else if (curFx) curFx.f.update(curFx.T, FX_LIFE, camera);
      if (curFx) curFx.f.group.visible = false;
      const w = canvas.width, h = canvas.height;
      const g = canvas.getContext('2d');
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      kitOf(renderer);
      renderSubject(renderer, st);
      const front = (tmp ??= document.createElement('canvas'));
      if (front.width !== w || front.height !== h) { front.width = w; front.height = h; }
      const fg = front.getContext('2d');
      fg.clearRect(0, 0, w, h);
      fg.drawImage(renderer.domElement, 0, 0, w, h);
      renderBackground(renderer, st, w, h);
      g.drawImage(renderer.domElement, 0, 0, w, h);
      g.drawImage(front, 0, 0);
      if (curFx) g.drawImage(fxLayer(renderer, st, curFx, w, h), 0, 0);
    },
    dispose() { detachFx(curFx); curFx = null; st.dispose(); },
  };
}
