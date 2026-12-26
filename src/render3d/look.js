// 3D の「見た目」の共通部品：トーンマップ、質感の布、地面・空・木・観客のシェーダ、解像度の自動調整（落とし穴 153）。
//
// 走路・放牧地を実写に寄せるための部品をここに集める。画面全体の後処理（EffectComposer）は足さない：
// スマホでは描画先を何枚も持つだけで重くなる。色の調整はトーンマップの関数を差し替えて、どの材質にも無料で効かせる。
// 質感の布は起動時に計算して作る（画像を持たない）。乱数は種から（毎回同じ絵）。

import * as THREE from '../../vendor/three/three.module.min.js';

// ---------------------------------------------------------------- トーンマップ

/**
 * 色の仕上げ。明るい所だけを丸め（Khronos の Neutral と同じ考え。ACES は勝負服と芝の色がくすむ）、
 * 中間の対比と彩度を少し上げて鮮明にする。three.js の CustomToneMapping（中身が空）を差し替えて使う。
 */
const GRADE = `
vec3 CustomToneMapping( vec3 color ) {
  color *= toneMappingExposure;
  float x = min( color.r, min( color.g, color.b ) );
  float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  color -= offset * 0.6;
  float peak = max( color.r, max( color.g, color.b ) );
  const float start = 0.72;
  if ( peak > start ) {
    float d = 1.0 - start;
    float np = 1.0 - d * d / ( peak + d - start );
    color *= np / peak;
    float g = 1.0 - 1.0 / ( 0.15 * ( peak - np ) + 1.0 );
    color = mix( color, vec3( np ), g );
  }
  float l = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
  color = max( vec3( 0.0 ), mix( vec3( l ), color, 1.06 ) );
  // 中間（線形で 0.18）を軸にした対比
  float k = pow( max( l, 1e-4 ) / 0.18, 0.08 );
  return color * mix( k, 1.0, smoothstep( 0.45, 0.9, l ) );
}`;
let graded = false;
function installGrade() {
  if (graded) return;
  graded = true;
  const C = THREE.ShaderChunk;
  C.tonemapping_pars_fragment = C.tonemapping_pars_fragment.replace(/vec3 CustomToneMapping\( vec3 color \) \{ return color; \}/, GRADE);
}

/** 描画器の色の設定。材質を作る前に呼ぶ（シェーダは最初に描くときに組まれる）。 */
export function setupRenderer(renderer, { exposure = 1 } = {}) {
  installGrade();
  renderer.toneMapping = THREE.CustomToneMapping;
  renderer.toneMappingExposure = exposure;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
}

/** 指で触る端末か（影の布の大きさなど、控えめに始める値を選ぶ）。 */
export const isHandheld = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/**
 * 解像度の自動調整。コマの間隔をならして見て、重ければ画素密度を下げ、余裕が続けば戻す。
 * 描画先の作り直しは 1 コマ引っかかるので、続けて変えない（下げるのは 1 秒、上げるのは 5 秒続いたとき）。
 * 上げてすぐ重くなった段は覚えて、もう上げない（行ったり来たりしない）。いちばん下げても重いときは onFloor を 1 度だけ呼ぶ（影を間引く）。
 */
export function makeAutoRes(renderer, { max = 2, min = 0.75, onFloor = null } = {}) {
  const top = Math.min(max, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
  let ratio = top, cap = top, avg = 16, slowT = 0, fastT = 0, lastUp = -1e9, clock = 0;
  renderer.setPixelRatio(ratio);
  const set = (r) => { ratio = r; renderer.setPixelRatio(r); slowT = fastT = 0; };
  return {
    get ratio() { return ratio; },
    /** 1 コマの実時間（秒）を渡す。タブの切り替えなど長い間は数えない。 */
    frame(dt) {
      if (!(dt > 0) || dt > 0.2) return;
      clock += dt;
      avg += (dt * 1000 - avg) * 0.08;
      if (avg > 24) { slowT += dt; fastT = 0; } else if (avg < 17.6) { fastT += dt; slowT = 0; } else { slowT = Math.max(0, slowT - dt); fastT = 0; }
      if (slowT > 2 && ratio <= min && onFloor) { onFloor(); onFloor = null; }
      if (slowT > 1 && ratio > min) {
        if (clock - lastUp < 6) cap = Math.max(min, ratio * 0.82);
        set(Math.max(min, ratio * 0.82));
      } else if (fastT > 5 && ratio < cap - 0.01) { lastUp = clock; set(Math.min(cap, ratio * 1.15)); }
    },
  };
}

// ---------------------------------------------------------------- 質感の布

function rngOf(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

const texCache = {};
const cached = (key, make) => (texCache[key] ??= make());

function dataTexture(data, size, anisotropy = 1) {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}

/** 端がつながる値ノイズの重ね合わせ（格子 f・段 oct）。 */
function tileNoise(size, f, oct, seed) {
  const out = new Float32Array(size * size);
  let amp = 1, tot = 0;
  for (let o = 0; o < oct; o++) {
    const n = f << o;
    const r = rngOf(seed + o * 131);
    const g = new Float32Array(n * n);
    for (let i = 0; i < g.length; i++) g[i] = r();
    for (let y = 0; y < size; y++) {
      const fy = (y / size) * n, iy = Math.floor(fy), ty = fy - iy, sy = ty * ty * (3 - 2 * ty);
      const r0 = (iy % n) * n, r1 = ((iy + 1) % n) * n;
      for (let x = 0; x < size; x++) {
        const fx = (x / size) * n, ix = Math.floor(fx), tx = fx - ix, sx = tx * tx * (3 - 2 * tx);
        const x0 = ix % n, x1 = (ix + 1) % n;
        const a = g[r0 + x0] + (g[r0 + x1] - g[r0 + x0]) * sx;
        const b = g[r1 + x0] + (g[r1 + x1] - g[r1 + x0]) * sx;
        out[y * size + x] += (a + (b - a) * sy) * amp;
      }
    }
    tot += amp; amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= tot;
  return out;
}

/** むらの布（4 種のノイズを RGBA に）。R は大きな雲形、G は細かめ、B は別の雲形、A はごく細かい粒。 */
export function noiseTexture() {
  return cached('noise', () => {
    const S = 256;
    const a = tileNoise(S, 4, 5, 11), b = tileNoise(S, 16, 3, 23), c = tileNoise(S, 5, 5, 47), d = tileNoise(S, 64, 2, 71);
    const out = new Uint8Array(S * S * 4);
    // 重ねたノイズは真ん中に寄るので、0..1 に広げる
    const w = (v) => Math.max(0, Math.min(255, Math.round(((v - 0.5) * 1.9 + 0.5) * 255)));
    for (let i = 0; i < S * S; i++) { out[i * 4] = w(a[i]); out[i * 4 + 1] = w(b[i]); out[i * 4 + 2] = w(c[i]); out[i * 4 + 3] = w(d[i]); }
    return dataTexture(out, S);
  });
}

/** 高さの図から「明るさ・法線の横 2 成分・高さ」の布を作る。 */
function reliefTexture(h, alb, S, bump) {
  const out = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const dx = (h[y * S + ((x + 1) % S)] - h[y * S + ((x + S - 1) % S)]) * bump;
      const dy = (h[((y + 1) % S) * S + x] - h[((y + S - 1) % S) * S + x]) * bump;
      const l = 1 / Math.hypot(dx, dy, 1);
      out[i * 4] = Math.max(0, Math.min(255, alb[i] * 255));
      out[i * 4 + 1] = (-dx * l * 0.5 + 0.5) * 255;
      out[i * 4 + 2] = (-dy * l * 0.5 + 0.5) * 255;
      out[i * 4 + 3] = Math.max(0, Math.min(255, h[i] * 255));
    }
  }
  return dataTexture(out, S, 4);
}

/**
 * 芝の布：葉を 1 本ずつ（根もとは暗く、先は明るく）重ねて描いた高さの図。v の向き（進行方向）に寝かせ気味にする。
 * 以前はキャンバスの線を 1 色の明暗で並べていたので、寄ると「緑の紙に引いた傷」に見えた。
 */
export function grassTexture() {
  return cached('grass', () => {
    const S = 512;
    const h = new Float32Array(S * S), alb = new Float32Array(S * S);
    const r = rngOf(337);
    const base = tileNoise(S, 24, 2, 5);
    for (let i = 0; i < h.length; i++) { h[i] = base[i] * 0.18; alb[i] = 0.4 + base[i] * 0.12; }
    for (let k = 0; k < 15000; k++) {
      let x = r() * S, y = r() * S;
      const len = 9 + r() * 17, wide = 0.8 + r() * 0.9;
      const a = (r() - 0.5) * 1.5 + (r() < 0.12 ? (r() - 0.5) * 3 : 0);   // 進行方向から少しずつ散らす
      const bend = (r() - 0.5) * 0.06;
      const tone = 0.62 + r() * 0.36, top = 0.35 + (k / 15000) * 0.6;      // 後から描く葉ほど上
      let ang = a;
      for (let s = 0; s < len; s++) {
        const t = s / len;
        const w = wide * (1 - t * 0.75);
        ang += bend;
        x += Math.sin(ang); y += Math.cos(ang);
        const nx = Math.cos(ang), ny = -Math.sin(ang);
        for (let q = -1; q <= 1; q++) {
          if (Math.abs(q) > w) continue;
          const px = ((Math.round(x + nx * q) % S) + S) % S, py = ((Math.round(y + ny * q) % S) + S) % S;
          const i = py * S + px;
          const hh = top * (0.55 + 0.45 * t) * (1 - Math.abs(q) * 0.18);
          if (hh > h[i] - 0.06) { h[i] = hh; alb[i] = tone * (0.58 + 0.42 * t) * (1 - Math.abs(q) * 0.1); }
        }
      }
    }
    return reliefTexture(h, alb, S, 2.6);
  });
}

/** 砂の布：ハロー（均し）の細い筋・蹄の跡・粒と小石。v が進行方向。 */
export function sandTexture() {
  return cached('sand', () => {
    const S = 512;
    const h = new Float32Array(S * S), alb = new Float32Array(S * S);
    const n1 = tileNoise(S, 8, 5, 3), n2 = tileNoise(S, 128, 2, 9), n3 = tileNoise(S, 6, 3, 17);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const i = y * S + x;
      // 筋は横（u）に 26 本。むらで乱して、まっすぐな縞に見せない
      const groove = Math.sin(((x / S) * 26 + (n3[i] - 0.5) * 1.6) * Math.PI * 2) * 0.5 + 0.5;
      h[i] = 0.35 + (n1[i] - 0.5) * 0.7 + groove * 0.09 * (0.3 + n3[i]) + (n2[i] - 0.5) * 0.22;
      alb[i] = 0.78 + (n1[i] - 0.5) * 0.34 + (n2[i] - 0.5) * 0.2 + groove * 0.02;
    }
    const r = rngOf(991);
    // 蹄の跡：前が開いた輪。中は窪み、縁が盛り上がる
    for (let k = 0; k < 46; k++) {
      const cx = r() * S, cy = r() * S, R = 11 + r() * 5, rot = (r() - 0.5) * 0.7, dep = 0.05 + r() * r() * 0.2;
      for (let dy = -24; dy <= 24; dy++) for (let dx = -24; dx <= 24; dx++) {
        const u = (dx * Math.cos(rot) - dy * Math.sin(rot)) / R, v = (dx * Math.sin(rot) + dy * Math.cos(rot)) / (R * 1.12);
        const d = Math.hypot(u, v);
        if (d > 1.45) continue;
        const i = ((((Math.round(cy + dy)) % S) + S) % S) * S + ((((Math.round(cx + dx)) % S) + S) % S);
        const inn = Math.max(0, 1 - Math.pow(d, 4)), rim = Math.exp(-((d - 1.12) ** 2) / 0.02);
        h[i] += -inn * dep + rim * dep * 0.5;
        alb[i] += -inn * 0.1 + rim * 0.05;
      }
    }
    for (let k = 0; k < 2600; k++) {
      const i = Math.floor(r() * S) * S + Math.floor(r() * S);
      const v = r(); h[i] += 0.15 * v; alb[i] += (r() - 0.45) * 0.3;
    }
    return reliefTexture(h, alb, S, 2.2);
  });
}

// ---------------------------------------------------------------- 地面

const sceneUniforms = () => ({
  uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.3).normalize() },
  uSkyCol: { value: new THREE.Color(0xbfdcf2) },
  uSunCol: { value: new THREE.Color(0xfff3df) },
});

/**
 * 地面の材質（芝・砂）。Lambert に、質感・刈り込みの縞・むら・細かい凹凸・濡れた照り返しを足す。
 * 粗い面なので Standard の反射計算は要らない（画面の半分を占める面なので、ここを軽くしておくと効く）。
 *
 * uv はメートルで渡す：track なら（内ラチからの距離, 周回位置）、そうでなければ世界の xz を使う。
 * @param {{kind:'turf'|'dirt'|'field', track?:boolean, wet?:number, winter?:boolean, env?:object, colors:number[], stripe?:number, width?:number, side?:number}} o
 *   wet は 0（良）〜1（不良）。暗く締まった色になり、低い角度で空が映る。
 */
export function groundMaterial(o) {
  const env = o.env ?? sceneUniforms();
  const dirt = o.kind === 'dirt';
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, side: o.side ?? THREE.FrontSide });
  const [c0, c1, c2] = o.colors.map((c) => new THREE.Color(c));
  const u = {
    uTex: { value: dirt ? sandTexture() : grassTexture() },
    uNoise: { value: noiseTexture() },
    uC0: { value: c0 }, uC1: { value: c1 }, uC2: { value: c2 ?? c1 },
    uWet: { value: o.wet ?? 0 },
    uStripe: { value: o.stripe ?? 0 },
    uWidth: { value: o.width ?? 0 },
    uSunDir: env.uSunDir, uSkyCol: env.uSkyCol, uSunCol: env.uSunCol,
  };
  mat.defines = { GROUND_DIRT: dirt ? 1 : 0, GROUND_TRACK: o.track ? 1 : 0, GROUND_ROUGH: o.kind === 'field' ? 1 : 0 };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
varying vec3 vGW; varying vec2 vGU; varying vec2 vGD;
#if GROUND_TRACK == 1
attribute vec2 aDir;
attribute vec2 aTrk;
#endif`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vGW = (modelMatrix * vec4(position, 1.0)).xyz;
#if GROUND_TRACK == 1
vGU = aTrk; vGD = aDir;
#else
vGU = vGW.xz; vGD = vec2(0.0, 1.0);
#endif`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vGW; varying vec2 vGU; varying vec2 vGD;
uniform sampler2D uTex, uNoise;
uniform vec3 uC0, uC1, uC2, uSunDir, uSkyCol, uSunCol;
uniform float uWet, uStripe, uWidth;
vec3 gN; float gGloss;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  float dist = length(vViewPosition);
  vec3 V = normalize(cameraPosition - vGW);
  vec2 D = normalize(vGD);
  vec2 S2 = vec2(-D.y, D.x);
  vec4 n0 = texture2D(uNoise, vGU / 61.0);
  vec4 n1 = texture2D(uNoise, vGU.yx / 17.0 + 0.37);
  vec4 n2 = texture2D(uNoise, vGU / 233.0 + 0.13);
  // 近くは細かい布、離れるほど大きく敷いた布へ移す（1 枚を繰り返すと、遠くで格子の模様が浮いた）
  float far1 = smoothstep(9.0, 34.0, dist), far2 = smoothstep(40.0, 150.0, dist);
#if GROUND_DIRT == 1
  vec4 a = texture2D(uTex, vGU / 2.3);
  vec4 b = texture2D(uTex, vGU * mat2(0.98, 0.19, -0.19, 0.98) / 3.7 + 0.4);
#else
  // 走路の芝は 12cm ほどに刈りそろえる。内馬場・外は伸びた草（布を大きく敷く）
  float ts = GROUND_ROUGH == 1 ? 1.7 : 1.05;
  vec4 a = texture2D(uTex, vGU / ts);
  vec4 b = texture2D(uTex, vGU * mat2(0.93, 0.37, -0.37, 0.93) / (ts * 3.7) + 0.4);
#endif
  vec4 t = mix(mix(a, b, 0.35), b, far1);
  float tone = t.r;
  vec2 nrm = (t.gb * 2.0 - 1.0) * (1.0 - 0.85 * far2);
  vec3 col;
#if GROUND_DIRT == 1
  col = mix(uC0, uC1, clamp(tone * 1.15 - 0.42 + (n0.r - 0.5) * 0.5, 0.0, 1.0));
  col = mix(col, uC2, 0.3 * smoothstep(0.4, 0.95, n1.r));
  col *= 0.88 + 0.24 * n2.b;
  // ハローの筋：進行方向に走る明暗（遠くからでも馬場の向きが読める）
  float hr = texture2D(uNoise, vec2(vGU.x * 0.42, vGU.y * 0.004)).g;
  col *= 0.93 + 0.14 * hr;
  float bump = 0.55 * (1.0 - 0.6 * far1);
#else
  float g = clamp((tone - 0.3) * 1.7, 0.0, 1.0);
  col = mix(uC0, uC1, g);
  // 色のむら：日向で黄ばむ所と、濃く茂る所
  float patch_ = n0.r * 0.6 + n1.g * 0.4;
  col = mix(col, uC2, GROUND_ROUGH == 1 ? smoothstep(0.35, 0.95, patch_) * 0.5 : smoothstep(0.5, 1.0, patch_) * 0.22);
  col *= 0.86 + 0.28 * n2.r;
  float bump = GROUND_ROUGH == 1 ? 0.9 : 0.62;
  if (uStripe > 0.0) {
    // 刈り込みの縞。芝の寝る向きが帯ごとに逆なので、見る向きで明暗が入れ替わる（球場や競馬場の縞の見え方）
    float q = vGU.y / uStripe;
    float w = max(fwidth(q) * 0.75, 0.012);
    float tri = abs(fract(q * 0.5) - 0.5) * 4.0 - 1.0;
    float s = clamp(tri / (w * 2.0), -1.0, 1.0);
    float along = dot(normalize(V.xz + 1e-4), D);
    col *= 1.0 + s * (0.05 + 0.13 * along) * (1.0 - 0.4 * far2);
    nrm += vec2(0.0, 0.10 * s);
  }
  if (uWidth > 0.0) {
    // 内ラチ沿いは踏まれて荒れる（黄ばみと土）
    float wear = smoothstep(7.0, 0.5, vGU.x) * smoothstep(0.45, 0.8, n1.g * 0.55 + n0.b * 0.45);
    col = mix(col, vec3(0.20, 0.155, 0.075), wear * 0.3);
  }
  // 葉の間の陰
  col *= mix(0.62 + 0.5 * t.a, 0.93, max(far1 * 0.7, far2));
  // 逆光で葉が透ける
  float back = pow(max(dot(-V, uSunDir), 0.0), 3.0);
  col *= 1.0 + 0.5 * back * vec3(1.0, 1.0, 0.45);
#endif
  gGloss = uWet;
#if GROUND_DIRT == 1
  // 濡れた砂：色が沈み、窪みに水が浮く
  float pool = smoothstep(0.42, 0.2, t.a * 0.45 + n1.r * 0.55) * smoothstep(0.55, 1.0, uWet);
  col *= mix(1.0, 0.52, uWet);
  bump *= 1.0 - 0.75 * pool;
  gGloss = max(uWet * 0.3, pool * 0.85);
#else
  // 濡れた芝：葉先が乱れているので水面のようには映らない（砂と同じだけ映すと、望遠の浅い角度で芝が灰色に沈んだ）。緑は濃くなる
  gGloss = uWet * 0.22;
  col = mix(vec3(dot(col, vec3(0.3, 0.6, 0.1))), col, 1.0 + 0.25 * uWet) * mix(1.0, 0.86, uWet);
#endif
  diffuseColor.rgb = col;
  vec2 wn = S2 * nrm.x + D * nrm.y;
  gN = normalize(vec3(wn.x * bump, 1.0, wn.y * bump));
}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
normal = normalize((viewMatrix * vec4(gN, 0.0)).xyz);`)
      .replace('#include <opaque_fragment>', `
{
  vec3 V = normalize(cameraPosition - vGW);
  // 空の映り込みは大きな面の傾きで見る（葉 1 枚ずつで測ると、濡れた草が青い砂嵐になった）
  float fr = pow(1.0 - max(dot(normalize(mix(gN, vec3(0.0, 1.0, 0.0), 0.8)), V), 0.0), 5.0);
  vec3 H = normalize(V + uSunDir);
  float sp = pow(max(dot(gN, H), 0.0), mix(14.0, 160.0, gGloss));
  // 乾いた芝も葉の表に薄い艶がある。濡れると空を映す
  outgoingLight += uSkyCol * fr * mix(0.05, 0.75, gGloss) + uSunCol * sp * mix(0.02, 0.9, gGloss * gGloss);
}
#include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => 'ground3';
  return mat;
}

// ---------------------------------------------------------------- 空

/**
 * 空：天頂から地平への色、太陽の光芒、流れる雲（光の当たる側が明るい）、地平の山なみを 1 枚の球のシェーダで描く。
 * 以前は頂点色のグラデーションだけで、画面の半分が 1 色の壁に見えた。球はカメラに付いて動かす。
 * @param {{top:number, mid?:number, bottom:number, sunDir:THREE.Vector3, sunColor?:number, cover?:number, cloud?:number, cloudShade?:number, hills?:number, hillColor?:number, glow?:number, radius?:number, seed?:number}} o
 */
export function makeSkyDome(o) {
  const u = {
    uNoise: { value: noiseTexture() },
    uTop: { value: new THREE.Color(o.top) }, uMid: { value: new THREE.Color(o.mid ?? o.top) }, uBot: { value: new THREE.Color(o.bottom) },
    uSun: { value: o.sunDir.clone().normalize() }, uSunCol: { value: new THREE.Color(o.sunColor ?? 0xfff1d8) },
    uCover: { value: o.cover ?? 0.45 }, uCloud: { value: new THREE.Color(o.cloud ?? 0xffffff) }, uShade: { value: new THREE.Color(o.cloudShade ?? 0x9fb0c2) },
    uHill: { value: o.hills ?? 0.022 }, uHillCol: { value: new THREE.Color(o.hillColor ?? 0x6f8fa0) },
    uGlow: { value: o.glow ?? 1 }, uT: { value: 0 }, uSeed: { value: o.seed ?? 0 },
  };
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms: u,
    vertexShader: 'varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.0); gl_Position = p.xyww; }',
    fragmentShader: `
      varying vec3 vD;
      uniform sampler2D uNoise;
      uniform vec3 uTop, uMid, uBot, uSun, uSunCol, uCloud, uShade, uHillCol;
      uniform float uCover, uHill, uGlow, uT, uSeed;
      #include <common>
      #include <dithering_pars_fragment>
      // 布の格子が直線で見えないよう、なめらかな補間で読む
      float n(vec2 p) { vec2 q = p * 256.0 - 0.5; vec2 i = floor(q), f = q - i; f = f * f * (3.0 - 2.0 * f); return texture2D(uNoise, (i + f + 0.5) / 256.0, -4.0).r; }
      float cloud(vec2 p) {
        float a = n(p * 0.11 + uSeed) * 0.62 + n(p * 0.31 + 0.3 + uSeed) * 0.26 + n(p * 0.83 + 0.7) * 0.12;
        return a;
      }
      void main() {
        vec3 d = normalize(vD);
        float y = max(d.y, 0.0);
        vec3 c = mix(uBot, uMid, smoothstep(0.0, 0.22, y));
        c = mix(c, uTop, smoothstep(0.12, 0.85, y));
        float sd = max(dot(d, uSun), 0.0);
        c += uSunCol * uGlow * (pow(sd, 6.0) * 0.10 + pow(sd, 48.0) * 0.22 + pow(sd, 900.0) * 1.8);
        // 雲：高さ一定の面へ投影する（地平に近いほど詰まって見える）
        if (d.y > 0.012) {
          vec2 p = d.xz / (d.y + 0.16) * 0.62 + vec2(uT * 0.0016, uT * 0.0007);
          float k = cloud(p);
          float th = 1.0 - uCover;
          float den = smoothstep(th - 0.02, th + 0.24, k);
          float lit = cloud(p + uSun.xz * 0.16);
          float s = clamp(0.62 + (k - lit) * 2.6, 0.0, 1.0);
          vec3 cc = mix(uShade, uCloud, s) + uSunCol * uGlow * pow(sd, 8.0) * 0.18 * (1.0 - den * 0.6);
          c = mix(c, cc, den * smoothstep(0.012, 0.12, d.y) * 0.94);
        }
        // 山なみ：遠いほど空の色に溶ける 2 列
        if (uHill > 0.0 && d.y < uHill * 1.7) {
          float a = atan(d.z, d.x) / 6.2831853;
          float h1 = uHill * (0.1 + 1.2 * n(vec2(a * 1.0 + 0.2, 0.31)) + 0.2 * n(vec2(a * 5.0, 0.77)));
          // 手前の列は林：梢のぎざぎざと、葉の明暗（望遠で寄ったとき、ただの帯に見えないように）
          float tr = n(vec2(a * 26.0, 0.53)) * 0.6 + n(vec2(a * 90.0, 0.11)) * 0.4;
          float h2 = uHill * (0.02 + 0.16 * n(vec2(a * 3.0 + 0.6, 0.53)) + 0.26 * tr);
          float e = 0.0006;
          float lf = n(vec2(a * 90.0, d.y * 16.0)) * 0.5 + n(vec2(a * 260.0, d.y * 50.0)) * 0.5;
          c = mix(mix(uBot, uHillCol, 0.34 + 0.12 * lf), c, smoothstep(h1 - e, h1 + e, d.y));
          vec3 wood = mix(uBot, uHillCol * vec3(0.52, 0.72, 0.42) * (0.55 + 0.9 * lf), 0.72);
          c = mix(wood, c, smoothstep(h2 - e, h2 + e, d.y));
        }
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        // 空のなだらかな色の段（8 bit の縞）を粒で散らす
        gl_FragColor.rgb += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
      }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(o.radius ?? 100, 32, 20), mat);
  // 不透明な物をぜんぶ描いた後、残った画素だけを塗る（奥行きはいちばん奥）。先に塗ると、地面と馬に隠れる分まで雲を計算する
  m.renderOrder = 50;
  m.frustumCulled = false;
  m.name = 'sky';
  m.userData.uniforms = u;
  return m;
}

/**
 * 空から反射の布（環境マップ）を作る。毛の艶・ヘルメット・革・ガラスに空と地面が映り、粘土の質感が消える。
 * 作れない端末では null（反射なしで描く）。
 */
export function skyEnvironment(renderer, skyMesh, groundHex) {
  const scene = new THREE.Scene();
  const sky = new THREE.Mesh(skyMesh.geometry, skyMesh.material);
  const gnd = new THREE.Mesh(new THREE.CircleGeometry(60, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: groundHex }));
  gnd.position.y = -4;
  scene.add(sky, gnd);
  const tm = renderer.toneMapping;
  let gen = null;
  try {
    renderer.toneMapping = THREE.NoToneMapping;
    gen = new THREE.PMREMGenerator(renderer);
    const rt = gen.fromScene(scene, 0.03, 0.1, 200);
    return rt;
  } catch {
    return null;
  } finally {
    renderer.toneMapping = tm;
    gen?.dispose();
    gnd.geometry.dispose();
    gnd.material.dispose();
  }
}

// ---------------------------------------------------------------- 木

/** 葉の塊を重ねた樹冠の形（半径 1 ほど）。法線は塊と樹冠の中心の両方から外へ（塊どうしの境目がなじむ）。 */
export function crownGeometry(seed = 3, blobs = 7, detail = 1) {
  return cached(`crown${seed}-${blobs}-${detail}`, () => {
    const r = rngOf(seed * 977);
    const pos = [], nor = [];
    const v = new THREE.Vector3(), n = new THREE.Vector3(), c = new THREE.Vector3();
    for (let b = 0; b < blobs; b++) {
      const a = (b / Math.max(1, blobs - 1)) * Math.PI * 2 + r() * 0.8;
      if (b === 0) c.set(0, 0.18, 0); else c.set(Math.cos(a) * (0.42 + r() * 0.2), (r() - 0.45) * 0.62, Math.sin(a) * (0.42 + r() * 0.2));
      const R = b === 0 ? 0.72 : 0.42 + r() * 0.2;
      const geo = new THREE.IcosahedronGeometry(1, detail);
      const p = geo.attributes.position;
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i);
        const k = R * (1 + 0.12 * Math.sin(v.x * 5 + b) * Math.sin(v.y * 6 + b * 2) + 0.08 * Math.sin(v.z * 9 + b));
        n.copy(v);
        v.multiplyScalar(k).add(c);
        v.y *= 0.92;
        n.multiplyScalar(0.55).addScaledVector(v, 0.6).normalize();
        pos.push(v.x, v.y, v.z); nor.push(n.x, n.y, n.z);
      }
      geo.dispose();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.userData.shared = true;
    return g;
  });
}

/** 葉の材質：葉の塊の明暗、枝の間の陰、輪郭のちぎれ（縁だけ穴を開ける）、逆光の透け。インスタンスの色を掛ける。 */
export function leafMaterial(env, { color = 0xffffff } = {}) {
  const E = env ?? sceneUniforms();
  const mat = new THREE.MeshLambertMaterial({ color });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uNoise = { value: noiseTexture() };
    sh.uniforms.uSunDir = E.uSunDir;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLp; varying vec3 vLn; varying vec3 vLw; varying float vLs;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vLp = position; vLn = normal;
#ifdef USE_INSTANCING
vec4 lw = instanceMatrix * vec4(position, 1.0); vLs = instanceMatrix[3].x * 0.137 + instanceMatrix[3].z * 0.071;
#else
vec4 lw = vec4(position, 1.0); vLs = 0.0;
#endif
vLw = (modelMatrix * lw).xyz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vLp; varying vec3 vLn; varying vec3 vLw; varying float vLs;
uniform sampler2D uNoise; uniform vec3 uSunDir;
vec4 lTri(vec3 p, vec3 w) { return texture2D(uNoise, p.zy) * w.x + texture2D(uNoise, p.xz) * w.y + texture2D(uNoise, p.xy) * w.z; }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  vec3 w = abs(normalize(vLn)); w = pow(w, vec3(3.0)); w /= (w.x + w.y + w.z);
  vec4 a = lTri(vLp * 0.36 + vLs, w), b = lTri(vLp * 0.95 + vLs, w);
  float leaf = a.g * 0.42 + b.a * 0.4 + b.g * 0.18;
  float rim = 1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition)));
  // 縁は葉の形にちぎる（球の輪郭のままだと緑の風船に見えた）
  if (leaf < rim * rim * rim * 0.8 - 0.04) discard;
  diffuseColor.rgb *= mix(0.4, 1.34, smoothstep(0.3, 0.72, leaf));
  diffuseColor.rgb *= mix(0.46, 0.98, smoothstep(-0.7, 0.7, vLp.y));
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.22, 1.1, 0.62), 0.45 * a.b);
  float back = pow(max(dot(normalize(vLw - cameraPosition), uSunDir), 0.0), 3.0);
  diffuseColor.rgb *= 1.0 + 0.8 * back * vec3(1.0, 1.0, 0.4);
}`);
  };
  mat.customProgramCacheKey = () => 'leaf1';
  return mat;
}

// ---------------------------------------------------------------- 静かな部品をまとめる

/**
 * 1 色の材質の動かない部品を 1 つの形にまとめる（色は頂点色へ）。箱を 1 つずつ描くと、スタンドと発馬機だけで描画の呼び出しが 200 回を超えた。
 * 布を貼った部品・インスタンス・光を受けない材質はそのまま残す。
 */
export function mergeStatic(root, { material = null, receiveShadow = false, castShadow = false } = {}) {
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert();
  const take = [];
  root.traverse((o) => {
    if (o.isMesh && !o.isInstancedMesh && !Array.isArray(o.material) && o.material.isMeshLambertMaterial && !o.material.map && !o.material.vertexColors
      && !Object.prototype.hasOwnProperty.call(o.material, 'onBeforeCompile')) take.push(o);
  });
  if (take.length < 2) return null;
  const pos = [], nor = [], col = [], idx = [];
  const m = new THREE.Matrix4(), nm = new THREE.Matrix3(), v = new THREE.Vector3();
  let base = 0, double = false;
  for (const o of take) {
    m.multiplyMatrices(inv, o.matrixWorld);
    nm.getNormalMatrix(m);
    const g = o.geometry, p = g.attributes.position, n = g.attributes.normal, c = o.material.color;
    if (o.material.side === THREE.DoubleSide) double = true;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(m); pos.push(v.x, v.y, v.z);
      v.fromBufferAttribute(n, i).applyMatrix3(nm).normalize(); nor.push(v.x, v.y, v.z);
      col.push(c.r, c.g, c.b);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(base + g.index.getX(i));
    else for (let i = 0; i < p.count; i++) idx.push(base + i);
    base += p.count;
    o.parent.remove(o);
  }
  for (const g of new Set(take.map((o) => o.geometry))) if (!g.userData?.shared) g.dispose();
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  const mesh = new THREE.Mesh(geo, material ?? new THREE.MeshLambertMaterial({ vertexColors: true, side: double ? THREE.DoubleSide : THREE.FrontSide }));
  mesh.receiveShadow = receiveShadow;
  mesh.castShadow = castShadow;
  root.add(mesh);
  return mesh;
}

/** 走路のシーンで共有する光の値（地面・木のシェーダが同じ太陽を見る）。 */
export const makeEnvUniforms = sceneUniforms;
