// 牧場の 3D 背景。ホーム画面の後ろでずっと動いている放牧地。
//
// 結果に関わるものは何も持たない。所有馬の名前と毛色だけを受け取って、
// 柵の中を歩かせ、草を食ませるだけ。画面を切り替えても作り直さずに
// 止める・再開するだけにしている（WebGL のコンテキストを何度も作ると
// ブラウザによっては 16 個で古いものから失われる）。
//
// 座標：カメラは -z 側から +z を向いて立つ。この向きでは画面の右が -x になる。

import * as THREE from '../../vendor/three/three.module.min.js';
import { makeHorse, disposeHorse } from './horse3d.js';
import { batchHorse } from './horsebatch.js';
import { setupRenderer, makeAutoRes, makeSkyDome, skyEnvironment, makeEnvUniforms, crownGeometry, leafMaterial, grassTexture, noiseTexture, mergeStatic, isHandheld } from './look.js';
import { softShade } from './track.js';
import { yawForZForward } from './orient.js';

/** 放牧地（柵の内側で馬が歩ける範囲）。 */
// 画面の右（-x）には情報パネルが、左（+x）にはメニューが乗るので、横幅は絞ってある。
const PADDOCK = { x0: -7, x1: 10, z0: 0, z1: 14 };
const FENCE_Z = 18;
const CAM_POS = new THREE.Vector3(0, 2.2, -9.5);
const CAM_LOOK = new THREE.Vector3(0, 1.0, 9);

// 馬の詳細で 1 頭だけ大きく見せるときの立ち位置とカメラ。
// 馬は画面の左（+x）へ顔を向け、少しこちらへ振る（真横より立体感が出る）。
const PORTRAIT_POS = new THREE.Vector3(0.6, 0, 3.4);
const PORTRAIT_HEADING = -0.55;
// 鼻先から尾まで 1 枚に収まる距離（7m 強）。近すぎると脚と頭が切れる。
const PORTRAIT_CAM = new THREE.Vector3(-0.2, 1.75, -3.9);
const PORTRAIT_LOOK = new THREE.Vector3(0.6, 1.15, 3.4);

/** 当歳は親の 6 割、1 歳は 8 割の大きさ。同じ大きさだと親子が並んでも区別が付かない。 */
const foalScale = (age = 3) => (age <= 0 ? 0.62 : age === 1 ? 0.8 : 1);

/** 木の配置などを毎回同じにするための小さな擬似乱数。 */
function seededRandom(seed) {
  let s = (seed | 0) || 1;
  return () => {
    s = (s * 1664525 + 1013904223) | 0;
    return ((s >>> 8) & 0xffffff) / 0x1000000;
  };
}

/** なめらかな値ノイズ。地面のまだら模様と遠くの丘の起伏に使う。 */
function valueNoise(seed) {
  const h = (ix, iz) => {
    let n = (ix * 374761393 + iz * 668265263 + seed * 2147483647) | 0;
    n = (n ^ (n >>> 13)) * 1274126177 | 0;
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const s = (t) => t * t * (3 - 2 * t);
  return (x, z) => {
    const ix = Math.floor(x), iz = Math.floor(z);
    const fx = s(x - ix), fz = s(z - iz);
    const a = h(ix, iz), b = h(ix + 1, iz), c = h(ix, iz + 1), d = h(ix + 1, iz + 1);
    return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
  };
}

/**
 * 地面。手前の放牧地は平ら、奥へ行くほど丘になって地平線を隠す。
 * 大きなまだらは頂点色、近くの葉の質感と凹凸はシェーダ（look.js の芝の布）。頂点色だけだと、足もとが緑の絨毯に見えた。
 */
function makeGround(noise) {
  const geo = new THREE.PlaneGeometry(900, 900, 180, 180);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const light = new THREE.Color(0x86b04c);
  const dark = new THREE.Color(0x4a7a2c);
  const dry = new THREE.Color(0xaaa857);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    // 柵の奥から盛り上げる。手前（カメラの後ろ）は使わないので平らなまま。
    const far = Math.max(0, z - 30);
    const rise = Math.min(1, far / 160);
    const hill = noise(x * 0.012, z * 0.012) * 26 + noise(x * 0.04 + 9, z * 0.04) * 6;
    pos.setY(i, rise * rise * hill);
    const n = noise(x * 0.09, z * 0.09) * 0.65 + noise(x * 0.4 + 3, z * 0.4) * 0.35;
    c.copy(dark).lerp(light, n);
    c.lerp(dry, Math.max(0, noise(x * 0.03 + 21, z * 0.03) - 0.62) * 1.3);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeVertexNormals();
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTex = { value: grassTexture() };
    sh.uniforms.uNoise = { value: noiseTexture() };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vG;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvG = position.xz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vG; uniform sampler2D uTex, uNoise; vec2 gT;')
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  float dist = length(vViewPosition);
  float far1 = smoothstep(8.0, 40.0, dist);
  vec4 a = texture2D(uTex, vG / 1.3), b = texture2D(uTex, vG * mat2(0.9, 0.44, -0.44, 0.9) / 5.3);
  vec4 t = mix(a, b, 0.3 + 0.7 * far1);
  vec4 n = texture2D(uNoise, vG / 23.0);
  diffuseColor.rgb *= mix(0.62, 1.34, clamp((t.r - 0.3) * 1.6, 0.0, 1.0)) * (0.84 + 0.32 * n.g);
  diffuseColor.rgb *= mix(0.66 + 0.46 * t.a, 0.95, far1);
  gT = (t.gb * 2.0 - 1.0) * (1.0 - 0.9 * smoothstep(30.0, 120.0, dist));
}`)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(normal + (viewMatrix * vec4(gT.x * 0.8, 0.0, gT.y * 0.8, 0.0)).xyz);');
  };
  mat.customProgramCacheKey = () => 'meadow1';
  const m = new THREE.Mesh(geo, mat);
  m.receiveShadow = true;
  return m;
}

/**
 * 草の葉。細い三角形をインスタンスで数千本。
 * 法線は全部上向きにする（巻き方向で暗くなる問題を避ける。落とし穴 3 と同じ理由）。
 * 風の揺れは頂点シェーダで、葉先ほど大きく。
 */
function makeGrass(rand, uniforms) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([
    // 根もとから中ほどまでは細い帯、そこから前へしなって尖る（3 角 1 枚だと棘に見えた）
    -0.016, 0, 0, 0.016, 0, 0, -0.012, 0.15, 0.012, 0.012, 0.15, 0.012, 0, 0.27, 0.06,
  ], 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
  geo.setIndex([0, 1, 2, 2, 1, 3, 2, 3, 4]);
  const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uniforms.uTime;
    // 根もとは暗く、葉先ほど明るい（日が透ける）。葉の間に奥行きが出る
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vH;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= mix(vec3(0.42, 0.46, 0.3), vec3(1.35, 1.3, 0.95), vH);')
      // 裏から見た葉も上を向いた面として照らす（両面描きは裏の法線を返すので、葉の半分が真っ黒になった）
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
    sh.vertexShader = `uniform float uTime; varying float vH;\n${sh.vertexShader}`.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vH = clamp(position.y / 0.27, 0.0, 1.0);
      #ifdef USE_INSTANCING
        vec2 base = instanceMatrix[3].xz;
        float sway = sin(uTime * 1.7 + base.x * 0.35 + base.y * 0.21) * 0.5
                   + sin(uTime * 2.9 + base.x * 0.9) * 0.2;
        transformed.x += sway * 0.07 * vH * vH;
      #endif`,
    );
  };
  const N = isHandheld() ? 12000 : 20000;
  const mesh = new THREE.InstancedMesh(geo, mat, N);
  mesh.receiveShadow = true;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const c = new THREE.Color();
  for (let i = 0; i < N; i++) {
    // カメラに近いほど密に（遠くは地面の色で足りる）。
    // カメラの足元には生やさない。手前 2m の草は画面いっぱいの棘になる。
    const z = -5 + Math.pow(rand(), 1.5) * 30;
    const spread = 6 + (z + 9.5) * 0.95;
    p.set((rand() * 2 - 1) * spread, 0, z);
    e.set((rand() - 0.5) * 0.5, rand() * Math.PI, (rand() - 0.5) * 0.5);
    q.setFromEuler(e);
    const k = 0.55 + rand() * 0.75;
    s.set(k, k * (0.7 + rand() * 0.6), k);
    m.compose(p, q, s);
    mesh.setMatrixAt(i, m);
    c.setHSL(0.215 + rand() * 0.07, 0.42 + rand() * 0.18, 0.27 + rand() * 0.13);
    mesh.setColorAt(i, c);
  }
  mesh.frustumCulled = false;
  return mesh;
}

/** 草むらの小さな花。白・黄・薄紫。 */
function makeFlowers(rand) {
  // 上を向いた小さな円。立体にすると陰が付いて小石に見えたので、光を受けない色で塗る。
  const N = 700;
  const geo = new THREE.CircleGeometry(0.045, 6);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial(), N);
  const m = new THREE.Matrix4();
  const c = new THREE.Color();
  const cols = [0xffffff, 0xfff4a8, 0xf6e05a, 0xe8d4f4, 0xffffff];
  for (let i = 0; i < N; i++) {
    const z = -5 + Math.pow(rand(), 1.3) * 28;
    const spread = 6 + (z + 9.5) * 0.95;
    m.makeTranslation((rand() * 2 - 1) * spread, 0.14 + rand() * 0.08, z);
    mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, c.set(cols[Math.floor(rand() * cols.length)]));
  }
  return mesh;
}

/** 横木 2 本の柵。杭はインスタンス、横木は区間ごとの長い箱。 */
function makeFence(lines) {
  const group = new THREE.Group();
  const postMat = new THREE.MeshLambertMaterial({ color: 0x7a5636 });
  const railMat = new THREE.MeshLambertMaterial({ color: 0x9a7048 });
  const posts = [];
  for (const [ax, az, bx, bz] of lines) {
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.round(len / 2.8));
    for (let i = 0; i <= n; i++) posts.push([ax + (bx - ax) * i / n, az + (bz - az) * i / n]);
    for (const y of [0.62, 1.08]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(len, 0.11, 0.06), railMat);
      rail.position.set((ax + bx) / 2, y, (az + bz) / 2);
      rail.rotation.y = -Math.atan2(bz - az, bx - ax);
      rail.castShadow = true;
      group.add(rail);
    }
  }
  const pm = new THREE.InstancedMesh(new THREE.BoxGeometry(0.14, 1.32, 0.14), postMat, posts.length);
  const m = new THREE.Matrix4();
  posts.forEach(([x, z], i) => { pm.setMatrixAt(i, m.makeTranslation(x, 0.66, z)); });
  pm.castShadow = true;
  group.add(pm);
  mergeStatic(group, { castShadow: true });
  return group;
}

/**
 * 秋の広葉樹。幹 1 本に葉の塊を重ねた樹冠。黄・橙・緑を混ぜる。
 * 全部インスタンスなので数十本でも描画呼び出しは 4 回。
 */
function makeTrees(rand, spots, env) {
  const palette = [0xd6a02a, 0xc4811e, 0xdcb23c, 0xb5661a, 0x8aa238, 0xa99c2c, 0x5f8a34, 0x4d7a30];
  const trees = spots.map(([x, z, size]) => ({ x, z, size, h: (2.2 + rand() * 1.4) * size, col: palette[Math.floor(rand() * palette.length)], t: rand() }));
  const group = new THREE.Group();
  const tm = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.13, 0.27, 1, 7), new THREE.MeshLambertMaterial({ color: 0x54402f }), trees.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const p = new THREE.Vector3(), s = new THREE.Vector3(), c = new THREE.Color();
  trees.forEach(({ x, z, h, size }, i) => tm.setMatrixAt(i, m.compose(p.set(x, h / 2 + 0.3, z), q.identity(), s.set(size, h + 1.2, size))));
  tm.castShadow = true;
  group.add(tm);
  // 樹冠は葉の塊を重ねた形を 3 種類（look.js）。葉の明暗と、縁のちぎれはシェーダが描く
  const leaf = leafMaterial(env);
  for (let k = 0; k < 3; k++) {
    const mine = trees.filter((_, i) => i % 3 === k);
    const cm = new THREE.InstancedMesh(crownGeometry(3 + k * 5, 8, 2), leaf, mine.length);
    mine.forEach(({ x, z, h, size, col, t }, i) => {
      const r = (2.3 + t * 0.7) * size;
      q.setFromAxisAngle(up, t * 6.28);
      cm.setMatrixAt(i, m.compose(p.set(x, h + r * 0.72, z), q, s.set(r, r * (0.95 + t * 0.35), r)));
      cm.setColorAt(i, c.set(col).offsetHSL((t - 0.5) * 0.02, -0.04, (t - 0.5) * 0.06));
    });
    cm.castShadow = true;
    group.add(cm);
  }
  return group;
}

/** 針葉樹 1 本：裾の広がった円錐を 4 段。裾はぎざぎざ、段の付け根は暗い（円錐 1 つだと積み木に見えた）。 */
function firGeometry() {
  const pos = [], col = [], idx = [];
  const T = 4, K = 14;
  for (let t = 0; t < T; t++) {
    const y0 = -0.42 + t * 0.21, y1 = y0 + 0.36, r = 1.05 - t * 0.24, base = pos.length / 3;
    pos.push(0, y1, 0); col.push(0.62, 0.62, 0.62);
    for (let i = 0; i < K; i++) {
      const a = ((i + t * 0.5) / K) * Math.PI * 2, tip = i % 2 === 0;
      const rr = r * (tip ? 1 : 0.66);
      pos.push(Math.cos(a) * rr, y0 + (tip ? -0.02 : 0.035), Math.sin(a) * rr);
      const k = tip ? 1.25 : 0.6; col.push(k, k, k);
      idx.push(base, base + 1 + ((i + 1) % K), base + 1 + i);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** 遠くの針葉樹の帯。霧に溶けて青みがかる。 */
function makeTreeline(rand, noise) {
  const N = 260;
  const mesh = new THREE.InstancedMesh(firGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true }), N);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const c = new THREE.Color();
  for (let i = 0; i < N; i++) {
    const x = -220 + rand() * 440;
    const z = 75 + rand() * 50;
    const far = Math.max(0, z - 30);
    const rise = Math.min(1, far / 160);
    const y = rise * rise * (noise(x * 0.012, z * 0.012) * 26 + noise(x * 0.04 + 9, z * 0.04) * 6);
    const h = 7 + rand() * 7;
    m.compose(p.set(x, y + h / 2 - 0.5, z), q.identity(), s.set(h * 0.28, h, h * 0.28));
    mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, c.setHSL(0.27 + rand() * 0.09, 0.3, 0.13 + rand() * 0.07));
  }
  return mesh;
}

/** 厩舎と母屋。赤い屋根の木造。 */
function makeBuildings() {
  const group = new THREE.Group();
  // 板壁の継ぎ目と屋根板の段は、位置から計算して描く（布を持たない）。1 色の箱だと積み木に見えた
  const siding = (color, code, key) => {
    const mat = new THREE.MeshLambertMaterial({ color });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uNoise = { value: noiseTexture() };
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vB; varying vec3 vBn;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvB = position; vBn = normal;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vB; varying vec3 vBn; uniform sampler2D uNoise;').replace('#include <color_fragment>', `#include <color_fragment>\n{ ${code} }`);
    };
    mat.customProgramCacheKey = () => key;
    return mat;
  };
  const boards = `float u = abs(vBn.x) > 0.5 ? vB.z : vB.x; float b = u / 0.42; float id = floor(b);
    float edge = smoothstep(0.0, 0.09, fract(b)) * smoothstep(1.0, 0.91, fract(b));
    float tone = texture2D(uNoise, vec2(id * 0.137, vB.y * 0.05)).r, grain = texture2D(uNoise, vec2(u * 1.7, vB.y * 0.12)).a;
    diffuseColor.rgb *= mix(0.55, 1.0, edge) * (0.74 + 0.4 * tone + 0.16 * grain);`;
  const shingle = `float b = vB.y / 0.3; float id = floor(b); float u = vB.z / 0.55 + mod(id, 2.0) * 0.5;
    float tone = texture2D(uNoise, vec2(floor(u) * 0.173, id * 0.231)).a;
    diffuseColor.rgb *= mix(0.6, 1.0, smoothstep(0.0, 0.3, fract(b))) * (0.7 + 0.6 * tone);`;
  const wall = siding(0xe9dfca, boards, 'board1');
  const wood = siding(0x9c4a34, boards, 'board1');
  const roof = siding(0x6a4a3e, shingle, 'shingle1');
  const trim = new THREE.MeshLambertMaterial({ color: 0xf1ebdd });
  const dark = new THREE.MeshLambertMaterial({ color: 0x2a211c });
  const barn = (x, z, w, d, h, wallMat, rot) => {
    const b = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
    body.position.y = h / 2;
    body.castShadow = true;
    b.add(body);
    // 切妻屋根：妻側の三角形を奥行きぶん押し出す。軒は壁から少し出す。
    const tri = new THREE.Shape();
    tri.moveTo(-w / 2 - 0.5, 0);
    tri.lineTo(w / 2 + 0.5, 0);
    tri.lineTo(0, w * 0.36);
    tri.closePath();
    const rg = new THREE.ExtrudeGeometry(tri, { depth: d + 1, bevelEnabled: false });
    rg.translate(0, 0, -(d + 1) / 2);
    const r = new THREE.Mesh(rg, roof);
    r.position.y = h;
    r.castShadow = true;
    b.add(r);
    // 手前（カメラの側＝-z）の妻に、白い枠の大扉と小窓
    const face = (cx, cy, cw, ch, mat, out) => { const f = new THREE.Mesh(new THREE.BoxGeometry(cw, ch, 0.12), mat); f.position.set(cx, cy, -d / 2 - out); b.add(f); };
    face(0, h * 0.31, w * 0.34, h * 0.62, trim, 0.03);
    face(0, h * 0.29, w * 0.29, h * 0.56, dark, 0.07);
    face(0, h + w * 0.1, w * 0.13, w * 0.12, trim, 0.52);
    face(0, h + w * 0.1, w * 0.09, w * 0.08, dark, 0.56);
    for (const k of [-1, 1]) { face(k * w * 0.34, h * 0.55, w * 0.13, h * 0.2, trim, 0.03); face(k * w * 0.34, h * 0.55, w * 0.1, h * 0.15, dark, 0.07); }
    b.position.set(x, 0, z);
    b.rotation.y = rot;
    group.add(b);
  };
  barn(14, 50, 12, 22, 6, wood, 0.25);
  barn(-4, 58, 9, 12, 5, wall, -0.1);
  barn(30, 62, 8, 8, 9, wood, 0.4);    // サイロ代わりの塔
  mergeStatic(group);   // 枠と扉を 1 つに（板壁と屋根はシェーダ付きなので残る）
  return group;
}

/**
 * 放牧地を作る。
 * @param {HTMLCanvasElement} canvas
 * @param {HTMLElement} labelLayer 馬名の札を置く要素
 */
export function createPasture(canvas, labelLayer) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  setupRenderer(renderer);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const handheld = isHandheld();
  const autoRes = makeAutoRes(renderer, { max: 1.5 });

  const rand = seededRandom(20260);
  const noise = valueNoise(7);
  const uniforms = { uTime: { value: 0 } };

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xd3e4ee, 70, 460);
  // 太陽はカメラの背後の右上。奥に置くと見えている面が全部陰になり、
  // 鹿毛や黒鹿毛の馬が黒い影絵になった。
  const sunDir = new THREE.Vector3(-16, 30, -28).normalize();
  const dome = makeSkyDome({ top: 0x2f74c8, mid: 0x86b9e6, bottom: 0xdbe9f2, sunDir, sunColor: 0xfff0d6, cover: 0.56, hills: 0.05, hillColor: 0x64879a, seed: 0.31 });
  scene.add(dome);
  const env = makeEnvUniforms();
  env.uSunDir.value.copy(sunDir);
  const envRT = skyEnvironment(renderer, dome, 0x55803a);
  if (envRT) { scene.environment = envRT.texture; scene.environmentIntensity = 0.55; }

  // 光源の強さは物理量（r155 以降）。× π して旧来の明るさに合わせる。
  scene.add(new THREE.HemisphereLight(0xd6e7f8, 0x64743e, 0.78 * Math.PI));
  const sun = new THREE.DirectionalLight(0xffeed2, 1.12 * Math.PI);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(handheld ? 1024 : 2048);
  Object.assign(sun.shadow.camera, { near: 1, far: 120 });
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.025;
  sun.shadow.intensity = 0.92;
  scene.add(sun, sun.target);
  /** 影の布の範囲。馬の詳細では 1 頭の周りだけに絞って、脚や鞍の影をくっきり出す。 */
  const shadowBox = (r, x, z) => {
    Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r });
    sun.shadow.camera.updateProjectionMatrix();
    sun.target.position.set(x, 0, z);
    sun.position.copy(sun.target.position).addScaledVector(sunDir, 46);
  };
  shadowBox(24, 0, 6);
  // 馬の足もとの陰（腹の下の暗がり）
  const shade = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2), softShade(0.42), 24);
  shade.count = 0;
  shade.frustumCulled = false;
  shade.renderOrder = 1;
  scene.add(shade);
  const shM = new THREE.Matrix4(), shQ = new THREE.Quaternion(), shUp = new THREE.Vector3(0, 1, 0), shS = new THREE.Vector3(), shP = new THREE.Vector3();
  const putShade = (i, g) => shade.setMatrixAt(i, shM.compose(shP.set(g.position.x, 0.03, g.position.z), shQ.setFromAxisAngle(shUp, g.rotation.y), shS.set(0.7 * g.scale.x, 1, 1.45 * g.scale.x)));

  scene.add(makeGround(noise));
  scene.add(makeGrass(rand, uniforms));
  scene.add(makeFlowers(rand));
  scene.add(makeFence([
    [-60, FENCE_Z, 60, FENCE_Z],
    [15, -14, 15, FENCE_Z],
    [-15, -14, -15, FENCE_Z],
  ]));
  // 柵の外の秋の木立。柵のすぐ奥に並べ、間を少し空けて遠くの厩舎を覗かせる。
  const spots = [];
  for (let x = -70; x <= 70; x += 5 + rand() * 5) {
    if (x > 2 && x < 12) continue;
    spots.push([x, FENCE_Z + 7 + rand() * 12, 0.9 + rand() * 0.5]);
  }
  for (let i = 0; i < 10; i++) {
    const side = i % 2 ? 1 : -1;
    spots.push([side * (22 + rand() * 18), -6 + rand() * 24, 0.9 + rand() * 0.6]);
  }
  scene.add(makeTrees(rand, spots, env));
  scene.add(makeTreeline(rand, noise));
  scene.add(makeBuildings());

  const camera = new THREE.PerspectiveCamera(42, 1, 0.3, 2000);
  camera.position.copy(CAM_POS);
  camera.lookAt(CAM_LOOK);

  // ---------------------------------------------------------------- 馬
  let horses = [];
  let showLabels = true;
  let portrait = null;

  function pickTarget(h) {
    // 他の馬から離れた場所を選ぶ。全頭が同じ隅に集まると絵にならない。
    let best = null;
    let bestD = -1;
    for (let k = 0; k < 6; k++) {
      const x = PADDOCK.x0 + h.rand() * (PADDOCK.x1 - PADDOCK.x0);
      const z = PADDOCK.z0 + h.rand() * (PADDOCK.z1 - PADDOCK.z0);
      let dmin = 1e9;
      for (const o of horses) {
        if (o === h) continue;
        dmin = Math.min(dmin, Math.hypot(o.tx - x, o.tz - z), Math.hypot(o.x - x, o.z - z));
      }
      if (dmin > bestD) { bestD = dmin; best = [x, z]; }
    }
    [h.tx, h.tz] = best;
  }

  function clearHorses() {
    for (const h of horses) {
      scene.remove(h.model.group);
      disposeModel(h.model);
      h.label?.remove();
    }
    horses = [];
  }

  /**
   * 歩かせる馬を差し替える。同じ顔ぶれなら作り直さない。
   * @param {Array<{id:number,name:string,coat:string,age?:number,kind?:string}>} list
   */
  function setHorses(list, { labels = true } = {}) {
    showLabels = labels;
    const key = list.map((x) => `${x.id}:${x.coat}`).join(',') + (labels ? '' : '!');
    if (key === setHorses.key) return;
    setHorses.key = key;
    clearHorses();
    list.forEach((info, i) => {
      const model = makeHorse({ id: info.id, coat: info.coat, marks: info.marks ?? null, bare: true, scale: foalScale(info.age) });
      model.batch = batchHorse(model);
      model.group.visible = !portrait;
      scene.add(model.group);
      const hr = seededRandom(info.id * 7919 + 13);
      // 最初は画面に散らばるように、横一列を少し崩して置く。
      const t = list.length > 1 ? i / (list.length - 1) : 0.5;
      const h = {
        info, model, rand: hr,
        x: PADDOCK.x0 + 2 + t * (PADDOCK.x1 - PADDOCK.x0 - 4) + (hr() - 0.5) * 2,
        z: PADDOCK.z0 + 2 + hr() * (PADDOCK.z1 - PADDOCK.z0 - 4),
        heading: hr() * Math.PI * 2,
        v: 0, s: 0, graze: 0, tx: 0, tz: 0,
        mode: hr() < 0.5 ? 'graze' : 'walk',
        timer: 2 + hr() * 6,
        label: null,
      };
      h.tx = h.x; h.tz = h.z;
      horses.push(h);
      if (labels && labelLayer) {
        const tag = document.createElement('div');
        tag.className = 'plabel';
        const nm = document.createElement('b');
        nm.textContent = info.name;
        tag.appendChild(nm);
        if (info.kind) {
          const k = document.createElement('span');
          k.textContent = info.kind;
          tag.appendChild(k);
        }
        labelLayer.appendChild(tag);
        h.label = tag;
      }
    });
    for (const h of horses) pickTarget(h);
  }
  setHorses.key = '';

  // 馬の形は全頭で使い回している（horse3d.js）。捨てるのは材質だけ。
  const disposeModel = (m) => { m.batch.dispose(); disposeHorse(m.group); };

  /**
   * 馬の詳細の見せ場。1 頭だけを鞍付きで柵の手前に立たせ、ほかの馬は隠す。
   * 別の WebGL を作らずにこの放牧地をそのまま使う（落とし穴 23）。
   * 遠景は霧を濃くしてぼかし、馬を浮き立たせる。
   * @param {{id:number, coat:string, marks?:object|null, age?:number, tack?:boolean}|null} info null で放牧地に戻す。
   *   tack は現役の競走馬だけ（繁殖牝馬に鞍は置かない）
   */
  function setPortrait(info) {
    const key = info ? `${info.id}:${info.coat}:${info.age ?? 3}:${info.tack ? 1 : 0}:${JSON.stringify(info.gear ?? null)}` : '';
    if ((portrait?.key ?? '') === key) return;
    if (portrait) {
      scene.remove(portrait.model.group);
      disposeModel(portrait.model);
      portrait = null;
    }
    for (const h of horses) h.model.group.visible = !info;
    if (!info) {
      scene.fog.near = 70;
      scene.fog.far = 460;
      shadowBox(24, 0, 6);
      return;
    }
    const young = (info.age ?? 3) < 2;
    // 馬具は鞍を付けた現役の競走馬だけ（放牧中の馬にメンコは付けない）
    const model = makeHorse({ id: info.id, coat: info.coat, marks: info.marks ?? null, bare: true, tack: !!info.tack && !young, gear: info.tack && !young ? info.gear ?? null : null, scale: foalScale(info.age) });
    // 顔を大きく見せるので、目の角膜（クリアコート）は元の材質のまま残す
    model.batch = batchHorse(model, { keepPhysical: true });
    model.group.position.copy(PORTRAIT_POS);
    model.group.rotation.y = yawForZForward(PORTRAIT_HEADING);
    scene.add(model.group);
    portrait = { key, model };
    scene.fog.near = 14;
    scene.fog.far = 150;
    shadowBox(3.4, PORTRAIT_POS.x, PORTRAIT_POS.z);
    model.update(0, 0, 0, { t: time, graze: 0 });
    if (!running) renderStill();
  }

  function stepHorse(h, dt, t) {
    h.timer -= dt;
    let want = 0;
    if (h.mode === 'walk') {
      const dx = h.tx - h.x, dz = h.tz - h.z;
      const d = Math.hypot(dx, dz);
      // 進路に他の馬が居たら止まって待つ（ぶつかって重ならないように）。
      let blocked = false;
      for (const o of horses) {
        if (o === h) continue;
        const ox = o.x - h.x, oz = o.z - h.z;
        const ahead = ox * Math.cos(h.heading) + oz * Math.sin(h.heading);
        if (ahead > 0 && ahead < 3.4 && Math.abs(-ox * Math.sin(h.heading) + oz * Math.cos(h.heading)) < 1.3) blocked = true;
      }
      if (d < 0.8 || h.timer < 0 || blocked) {
        h.mode = h.rand() < 0.7 ? 'graze' : 'stand';
        h.timer = h.mode === 'graze' ? 5 + h.rand() * 9 : 2 + h.rand() * 4;
        if (blocked) pickTarget(h);
      } else {
        const want_h = Math.atan2(dz, dx);
        let dh = want_h - h.heading;
        while (dh > Math.PI) dh -= Math.PI * 2;
        while (dh < -Math.PI) dh += Math.PI * 2;
        h.heading += Math.max(-0.9 * dt, Math.min(0.9 * dt, dh));
        // 大きく向きを変える間はゆっくり歩く。
        want = (1.15 + h.rand() * 0.02) * (Math.abs(dh) > 1.2 ? 0.45 : 1);
      }
    } else if (h.timer < 0) {
      h.mode = 'walk';
      h.timer = 14 + h.rand() * 8;
      pickTarget(h);
    }
    h.v += (want - h.v) * Math.min(1, dt * 1.8);
    h.x += Math.cos(h.heading) * h.v * dt;
    h.z += Math.sin(h.heading) * h.v * dt;
    h.x = Math.max(PADDOCK.x0 - 1, Math.min(PADDOCK.x1 + 1, h.x));
    h.z = Math.max(PADDOCK.z0 - 1, Math.min(PADDOCK.z1 + 1, h.z));
    h.s += h.v * dt;
    const g = h.mode === 'graze' && h.v < 0.3 ? 1 : 0;
    h.graze += (g - h.graze) * Math.min(1, dt * 1.4);
    const grp = h.model.group;
    grp.position.set(h.x, 0, h.z);
    grp.rotation.y = yawForZForward(h.heading);
    h.model.update(h.s, h.v, 0, { t, graze: h.graze });
  }

  // ---------------------------------------------------------------- 名札
  const tmp = new THREE.Vector3();
  let width = 1;
  let height = 1;
  function placeLabels() {
    if (!labelLayer) return;
    const shown = [];
    for (const h of horses) {
      if (!h.label) continue;
      // 頭の少し上。うつむいていても札が地面に潜らないよう、胴の上を基準にする。
      tmp.set(h.x, 2.35 * h.model.group.scale.y, h.z).project(camera);
      const vis = showLabels && tmp.z < 1 && Math.abs(tmp.x) < 1.1 && Math.abs(tmp.y) < 1.1;
      h.label.style.display = vis ? '' : 'none';
      if (vis) shown.push({ h, sx: (tmp.x * 0.5 + 0.5) * width, sy: (-tmp.y * 0.5 + 0.5) * height });
    }
    // 札どうしが重なったら、奥の馬の札を上へ逃がす（手前の馬から順に置く）。
    // 逃がした分だけ引き出し線を伸ばして、どの馬の札かを分かるようにする。
    shown.sort((a, b) => a.h.z - b.h.z);
    const placed = [];
    for (const { h, sx, sy: y0 } of shown) {
      if (!h.labelW) h.labelW = h.label.offsetWidth;
      const w = h.labelW || 120;
      let sy = y0;
      for (let tries = 0; tries < 6; tries++) {
        const hit = placed.find((p) => Math.abs(p.sx - sx) < (p.w + w) / 2 + 4 && Math.abs(p.sy - sy) < 30);
        if (!hit) break;
        sy = hit.sy - 32;
      }
      placed.push({ sx, sy, w });
      const lead = 22 + (y0 - sy);
      h.label.style.setProperty('--lead', `${lead.toFixed(0)}px`);
      h.label.style.transform = `translate(${sx.toFixed(1)}px, ${y0.toFixed(1)}px) translate(-50%, calc(-100% - ${lead.toFixed(0)}px))`;
      // 奥の馬の札ほど後ろへ回す。
      h.label.style.zIndex = String(1000 - Math.round(h.z * 10));
    }
  }


  // ---------------------------------------------------------------- 描画
  let raf = 0;
  let frameNo = 0;
  let running = false;
  let last = 0;
  let time = 0;
  let shiftPx = 0;
  let shiftPy = 0;
  let disposed = false;
  // 馬の詳細の見せ方（'body' 全身・'face' 顔）と、寄せる途中のカメラ。
  let portraitView = 'body';
  let camEased = false;
  const camNow = new THREE.Vector3(), lookNow = new THREE.Vector3();
  const camWant = new THREE.Vector3(), lookWant = new THREE.Vector3();

  function resize() {
    width = canvas.clientWidth || window.innerWidth;
    height = canvas.clientHeight || window.innerHeight;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    // 縦長の画面では画角を広げて、柵と木立が切れないようにする。
    camera.fov = width / height < 1 ? 58 : 42;
    applyShift();
  }

  /**
   * 右に情報パネルが乗る画面では、見せたい中心を左へずらす。
   * カメラを振るのではなく投影の中心をずらすので、遠近感はそのまま。
   */
  function applyShift() {
    if (shiftPx || shiftPy) camera.setViewOffset(width, height, shiftPx, shiftPy, width, height);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }

  /**
   * カメラはゆっくり漂わせる（止まった絵に見えないように）。
   * 馬の詳細では「全身」と「顔」を切り替えられる。顔は馬の組の左前から、頭の組の顔の中ほどを見る
   * （頭は首と一緒に揺れるので、毎コマ頭の位置から求める）。切り替えは滑らかに寄せる。
   */
  function placeCamera(dt = 0) {
    if (portrait) {
      if (portraitView === 'face' && portrait.model.head) {
        portrait.model.group.updateMatrixWorld(true);
        camWant.set(-1.3 + Math.sin(time * 0.2) * 0.05, 1.9, 3.3);
        portrait.model.group.localToWorld(camWant);
        lookWant.set(0, -0.08, 0.22);
        portrait.model.head.localToWorld(lookWant);
      } else {
        camWant.set(
          PORTRAIT_CAM.x + Math.sin(time * 0.2) * 0.25,
          PORTRAIT_CAM.y + Math.sin(time * 0.13) * 0.04,
          PORTRAIT_CAM.z,
        );
        lookWant.copy(PORTRAIT_LOOK);
      }
      if (!camEased || dt <= 0) {
        camNow.copy(camWant);
        lookNow.copy(lookWant);
        camEased = true;
      } else {
        const k = 1 - Math.exp(-dt * 4);
        camNow.lerp(camWant, k);
        lookNow.lerp(lookWant, k);
      }
      camera.position.copy(camNow);
      camera.lookAt(lookNow);
      return;
    }
    camEased = false;
    camera.position.set(
      CAM_POS.x + Math.sin(time * 0.045) * 1.6,
      CAM_POS.y + Math.sin(time * 0.07) * 0.12,
      CAM_POS.z,
    );
    camera.lookAt(CAM_LOOK);
  }

  function placeShade() {
    const list = portrait ? [portrait.model.group] : horses.map((h) => h.model.group);
    shade.count = Math.min(24, list.length);
    for (let i = 0; i < shade.count; i++) putShade(i, list[i]);
    shade.instanceMatrix.needsUpdate = true;
  }

  function paint() {
    placeShade();
    dome.position.copy(camera.position);
    dome.userData.uniforms.uT.value = time * 1.6;
    renderer.render(scene, camera);
  }

  /** 止まっているときに 1 枚だけ描き直す。 */
  function renderStill() {
    renderer.shadowMap.needsUpdate = true;
    placeCamera();
    paint();
  }

  function frame() {
    if (!running || disposed) return;
    const nowMs = performance.now();
    const rawDt = (nowMs - last) / 1000;
    // 背景なので 60 コマ/秒で足りる（120Hz の端末で倍描くと、ホームに居るだけで電池が減る）
    if (rawDt < 0.0125) { raf = requestAnimationFrame(frame); return; }
    last = nowMs;
    const dt = Math.min(0.1, rawDt);
    time += dt;
    uniforms.uTime.value = time;
    // 馬を動かしてからカメラを置く（顔のアップは頭の位置から求めるので、遅れると揺れて見える）。
    if (portrait) portrait.model.update(0, 0, 0, { t: time, graze: 0 });
    else for (const h of horses) stepHorse(h, dt, time);
    placeCamera(dt);
    autoRes.frame(rawDt);
    // 歩くだけの馬の影は 2 コマに 1 回描き直せば足りる（影の布に描くのは、この場面の描画の 3 割）
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = (frameNo++ & 1) === 0;
    paint();
    placeLabels();
    raf = requestAnimationFrame(frame);
  }

  resize();
  // 最初の 1 枚は止まった状態でも描いておく（start 前に見えても黒くならないように）。
  paint();

  return {
    setHorses,
    setPortrait,
    /** 馬の詳細の見せ方：'body'（全身）か 'face'（顔のアップ）。 */
    setPortraitView(mode) {
      if (mode === portraitView) return;
      portraitView = mode;
      if (!running) renderStill();
    },
    resize,
    /** 見せたい中心を (px, py) だけずらす。正の py で絵が上へ寄る。 */
    setShift(px, py = 0) {
      if (px === shiftPx && py === shiftPy) return;
      shiftPx = px;
      shiftPy = py;
      applyShift();
    },
    setLabels(on) {
      showLabels = on;
      if (!on) for (const h of horses) if (h.label) h.label.style.display = 'none';
    },
    start() {
      if (running || disposed) return;
      running = true;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    },
    stop() {
      running = false;
      cancelAnimationFrame(raf);
    },
    get running() { return running; },
    dispose() {
      disposed = true;
      running = false;
      cancelAnimationFrame(raf);
      clearHorses();
      scene.traverse((o) => {
        if (o.geometry && !o.geometry.userData?.shared) o.geometry.dispose();
        // 耳は外と内で材質が 2 つ（配列）。
        for (const m of [o.material].flat()) {
          if (!m) continue;
          m.map?.dispose();
          m.dispose();
        }
      });
      envRT?.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
