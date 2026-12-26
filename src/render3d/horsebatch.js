// 馬 1 頭の部品（胴・首・脚・騎手…約 60 個）を、骨付きの 1 つの形にまとめる（落とし穴 153）。
//
// horse3d.js の馬は、関節の組に部品を 1 つずつぶら下げた作りで、描画の呼び出しが 1 頭 60 回、18 頭で 1,000 回を超えていた。
// 影を付けると倍になる。関節の組はそのまま骨として使い（動きの計算も Godot への書き出しも変えない）、部品の頂点に
// 「どの骨に付くか」と色・粗さを焼き込んで 1 回で描く。布を貼った部品（顔・ゼッケン・勝負服・袖・長靴）だけは布ごとに分ける。
//
// 骨は 1 頂点に 1 本だけ（硬い部品の組み合わせ）。three.js の骨の計算は 1 頂点で 4 本ぶん行列を読むので、1 本で済むよう差し替える。

import * as THREE from '../../vendor/three/three.module.min.js';
import { noiseTexture } from './look.js';

/**
 * 骨の行列を「馬の組から見た」形で持つ骨組み。three.js の既定は世界の座標で持ち、頂点ごとに馬の逆行列を掛け戻す。
 * 1 頭 1 万頂点 × 18 頭 × 影の分でそれを繰り返すより、骨 25 本ぶんを先に掛けておくほうがずっと軽い（座標の桁も小さく、揺れない）。
 */
class LocalSkeleton extends THREE.Skeleton {
  constructor(root, bones) {
    super(bones, bones.map(() => new THREE.Matrix4()));
    this.root = root;
    this.inv = new THREE.Matrix4();
    this.tmpM = new THREE.Matrix4();
  }

  update() {
    if (!this.root) return;   // 親の組み立ての途中で呼ばれる
    this.inv.copy(this.root.matrixWorld).invert();
    for (let i = 0; i < this.bones.length; i++) this.tmpM.multiplyMatrices(this.inv, this.bones[i].matrixWorld).toArray(this.boneMatrices, i * 16);
    if (this.boneTexture !== null) this.boneTexture.needsUpdate = true;
  }
}

/** 骨の計算を 1 本ぶんにする差し替え（色の材質と影の材質の両方に当てる）。 */
function rigidSkin(sh) {
  sh.vertexShader = sh.vertexShader
    .replace('#include <skinbase_vertex>', `#ifdef USE_SKINNING
mat4 rigidMat = getBoneMatrix(skinIndex.x);
#endif`)
    .replace('#include <skinnormal_vertex>', `#ifdef USE_SKINNING
objectNormal = mat3(rigidMat) * objectNormal;
#endif`)
    .replace('#include <skinning_vertex>', `#ifdef USE_SKINNING
transformed = (rigidMat * vec4(transformed, 1.0)).xyz;
#endif`);
}

/**
 * 体の材質。頂点が色（color）・粗さと金属感と毛の印（aSurf）を持つ。
 * 毛の部分（aSurf.z）には、短い毛の艶を足す：縁で光る薄い照り、筋肉の上の細かな明暗、腹の下の陰。
 * 以前は 1 色の Standard で、近くで見るとチョコレートの置物に見えた。
 */
function bodyMaterial(map) {
  const mat = new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: 1, metalness: 1, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uNoise = { value: noiseTexture() };
    rigidSkin(sh);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aSurf; varying vec3 vSurf; varying vec3 vRest; varying float vUp;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurf = aSurf; vRest = position; vUp = normal.y;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSurf; varying vec3 vRest; varying float vUp; uniform sampler2D uNoise;\nfloat hFur; float hMus;\nvec3 hBump(vec3 pos, vec3 nn, float h, float k) { vec3 dx = dFdx(pos), dy = dFdy(pos); vec3 a = cross(dy, nn), b = cross(nn, dx); float det = dot(dx, a); vec3 g = sign(det) * (dFdx(h) * a + dFdy(h) * b); return normalize(abs(det) * nn - k * g); }')
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  float fur = vSurf.z;
  hFur = 0.5; hMus = 0.0;
  if (fur > 0.01) {
    // 毛の流れ（体の前後の向きに伸ばした細かな筋）と、筋肉の上の大きな明暗
    float f1 = texture2D(uNoise, vec2(vRest.z * 0.9, vRest.y * 5.5 + vRest.x * 4.0)).a;
    float f2 = texture2D(uNoise, vec2(vRest.z * 0.55 + 0.3, vRest.y * 0.75 + vRest.x * 0.35), 3.0).r;   // 3.0：細かい段を捨てる（残すと、照りがしわくちゃの箔になる）
    hFur = f1;
    // 筋肉の盛り上がり（肩・腰・脇腹のなだらかな起伏）と、その溝
    float f3 = texture2D(uNoise, vec2(vRest.z * 0.34 + 0.11, vRest.y * 0.52 - vRest.z * 0.12), 3.0).b;
    hMus = f2 * 0.6 + f3 * 0.4;
    diffuseColor.rgb *= 1.0 + fur * ((f1 - 0.5) * 0.18 + (hMus - 0.5) * 0.5);
    // 腹・内股は光が届かない
    diffuseColor.rgb *= 1.0 - fur * 0.42 * smoothstep(0.1, -0.9, vUp);
  }
}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
if (vSurf.z > 0.01) normal = hBump(-vViewPosition, normal, hMus, 0.05 * vSurf.z);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(vSurf.x - 0.06 * vSurf.z + (hFur - 0.5) * 0.24 * vSurf.z, 0.05, 1.0);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurf.y;')
      // 毛は鏡ではない：浅い角度で空がそのまま映ると、喉や脚の縁が灰色の膜を張ったように見えた
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.indirectSpecular *= 1.0 - 0.8 * vSurf.z;')
      .replace('#include <opaque_fragment>', `
{
  // 縁の照り（短い毛が寝て、浅い角度で光を返す）。上を向いた縁ほど空の光を受ける
  float nd = dot(normal, normalize(vViewPosition));
  // 首と頭の継ぎ目では法線が奥を向く。そこまで光らせない
  float rim = pow(1.0 - clamp(nd, 0.0, 1.0), 3.2) * smoothstep(-0.2, 0.08, nd);
  vec3 up = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
  outgoingLight += vSurf.z * rim * (0.05 + 0.35 * clamp(dot(normal, up), 0.0, 1.0)) * (diffuseColor.rgb * 1.7 + vec3(0.02));
}
#include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => 'hbody5';
  return mat;
}

let plain = null;     // 布の無い部分の材質は全頭で 1 つ（色は頂点が持つ）
let depth = null;
const mapped = new Map();   // 布 → { mat, n }（長靴の布は全頭で同じ。使う馬が居なくなったら捨てる）

function depthMaterial() {
  if (depth) return depth;
  depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.onBeforeCompile = rigidSkin;
  depth.customProgramCacheKey = () => 'hdepth2';
  return depth;
}
function materialFor(map) {
  if (!map) return (plain ??= bodyMaterial(null));
  let e = mapped.get(map);
  if (!e) mapped.set(map, e = { mat: bodyMaterial(map), n: 0 });
  e.n++;
  return e.mat;
}
function releaseMaterial(map) {
  const e = map && mapped.get(map);
  if (e && --e.n <= 0) { mapped.delete(map); e.mat.dispose(); }
}

const FUR = new Set(['hide', 'face', 'legLow', 'legPaint', 'lidSkin', 'white']);

/** まとめてよい部品か（ふつうの Standard で、透けず、シェーダを差し替えていない）。 */
const plainStandard = (m) => m?.isMeshStandardMaterial && !m.transparent && !Object.prototype.hasOwnProperty.call(m, 'onBeforeCompile');

/**
 * makeHorse の返り値をまとめる。関節の組（骨）はそのまま残り、h.update() の動きがそのまま効く。
 * @returns {{meshes:THREE.SkinnedMesh[], showRider:(on:boolean)=>void, withParts:(fn:()=>any)=>any, dispose:()=>void}}
 *   skip はまとめない組（カードの騎手。姿勢の点を動かすたびに作り直すので）。
 *   withParts は元の部品を一時的に戻して fn を呼ぶ（エフェクトが体の表面の点を拾うため。落とし穴 112）。
 */
export function batchHorse(h, { castShadow = true, keepPhysical = false, skip = null } = {}) {
  const root = h.group;
  root.updateMatrixWorld(true);
  const bones = [];
  const boneOf = new Map();
  const movable = new Set([h.body, h.rider, ...Object.values(h.parts), ...h.legs.flatMap((l) => [l.hip, l.knee, l.fetlock])].filter(Boolean));
  const findBone = (o) => {
    for (let p = o.parent; p; p = p.parent) if (movable.has(p) || p === root) {
      if (!boneOf.has(p)) { boneOf.set(p, bones.length); bones.push(p); }
      return p;
    }
    return root;
  };

  const groups = new Map();   // 布（無しは null）→ 頂点の並び
  const parts = [];
  const list = [];
  const walk = (o) => { if (o === skip) return; if (o.isMesh && o.visible && o.name !== 'reins') list.push(o); for (const c of o.children) walk(c); };
  walk(root);
  // 目・頭絡・銜など、離れると 1〜2 画素にしかならない部品は並びの後ろへ置く。遠い馬は手前の分だけ描けば（drawRange）、三角形が半分で済む
  const fine = (o) => {
    const m = [o.material].flat()[0];
    if (m.name === 'bridle' || m.name === 'bit') return true;
    if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
    return o.geometry.boundingSphere.radius * Math.max(o.scale.x, o.scale.y, o.scale.z) < 0.045;
  };
  const isFine = new Map(list.map((o) => [o, fine(o)]));
  list.sort((a, b) => isFine.get(a) - isFine.get(b));
  const mtx = new THREE.Matrix4(), nm = new THREE.Matrix3(), v = new THREE.Vector3(), n = new THREE.Vector3();
  for (const o of list) {
    const mats = [o.material].flat();
    if (!mats.every((m) => plainStandard(m) && !(keepPhysical && m.isMeshPhysicalMaterial))) continue;
    const bone = findBone(o);
    mtx.copy(bone.matrixWorld).invert().multiply(o.matrixWorld);
    nm.getNormalMatrix(mtx);
    const flip = mtx.determinant() < 0;
    const g = o.geometry, P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, C = g.attributes.color, I = g.index;
    const total = I ? I.count : P.count;
    const slices = mats.length > 1 && g.groups.length ? g.groups.map((q) => [q.start, Math.min(total, q.start + q.count), mats[q.materialIndex ?? 0]]) : [[0, total, mats[0]]];
    for (const [a, b, mat] of slices) {
      const key = mat.map ?? null;
      let B = groups.get(key);
      if (!B) groups.set(key, B = { pos: [], nor: [], uv: [], col: [], surf: [], bone: [], idx: [], coarse: 0 });
      const base = B.bone.length;
      const map = new Map();
      const fur = FUR.has(mat.name) ? 1 : 0;
      // 角膜は艶のある玉。クリアコートの計算は省き、粗さを下げて代える
      const rough = mat.isMeshPhysicalMaterial ? 0.12 : mat.roughness;
      const bi = boneOf.get(bone);
      for (let i = a; i < b; i++) {
        const k = I ? I.getX(i) : i;
        let j = map.get(k);
        if (j === undefined) {
          j = base + map.size;
          map.set(k, j);
          v.fromBufferAttribute(P, k).applyMatrix4(mtx);
          n.fromBufferAttribute(N, k).applyMatrix3(nm).normalize();
          B.pos.push(v.x, v.y, v.z);
          B.nor.push(n.x, n.y, n.z);
          if (U) B.uv.push(U.getX(k), U.getY(k)); else B.uv.push(0, 0);
          const cm = mat.vertexColors && C;
          B.col.push(mat.color.r * (cm ? C.getX(k) : 1), mat.color.g * (cm ? C.getY(k) : 1), mat.color.b * (cm ? C.getZ(k) : 1));
          B.surf.push(rough, mat.metalness, fur);
          B.bone.push(bi);
        }
        B.idx.push(j);
      }
      if (flip) for (let i = B.idx.length - (b - a); i < B.idx.length; i += 3) { const t = B.idx[i + 1]; B.idx[i + 1] = B.idx[i + 2]; B.idx[i + 2] = t; }
      if (!isFine.get(o)) B.coarse = B.idx.length;
    }
    parts.push([o, o.parent]);
  }
  for (const [o] of parts) o.removeFromParent();

  let attached = false, near = true;
  const skeleton = new LocalSkeleton(root, bones);
  const sphere = new THREE.Sphere(new THREE.Vector3(0, 1.2, 0), 2.4);
  const meshes = [];
  const identity = new THREE.Matrix4();
  for (const [map, B] of groups) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(B.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(B.nor, 3));
    if (map) geo.setAttribute('uv', new THREE.Float32BufferAttribute(B.uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(B.col, 3));
    geo.setAttribute('aSurf', new THREE.Float32BufferAttribute(B.surf, 3));
    geo.setAttribute('skinIndex', new THREE.Uint8BufferAttribute(B.bone.flatMap((x) => [x, 0, 0, 0]), 4));
    geo.setIndex(B.idx);
    geo.boundingSphere = sphere.clone();
    const m = new THREE.SkinnedMesh(geo, materialFor(map));
    m.bind(skeleton, identity);
    m.boundingSphere = sphere.clone();     // 骨から測り直させない（毎回 1 万頂点を動かして測る）
    m.customDepthMaterial = depthMaterial();
    m.castShadow = castShadow;
    m.receiveShadow = true;
    m.name = 'batch';
    const coarse = B.coarse;   // B を閉じ込めない（頂点の並びの配列ごと残り、18 頭で 100MB になった）
    m.userData.coarse = coarse;
    // 影には目や革紐を描かない（近くの馬でも、影の布では 1 画素に満たない）
    m.onBeforeShadow = () => { geo.drawRange.count = coarse; };
    m.onAfterShadow = () => { geo.drawRange.count = near ? Infinity : coarse; };
    root.add(m);
    meshes.push(m);
  }

  return {
    meshes,
    /** 騎手を隠す（騎手視点）。骨を潰して消す（部品はまとめてあるので visible では消せない）。 */
    showRider(on) { if (h.rider) h.rider.scale.setScalar(on ? 1 : 1e-4); },
    /** 近くで大きく写るか。遠ければ細かい部品を描かない（影の布にも効く）。 */
    setNear(on) {
      if (on === near) return;
      near = on;
      for (const m of meshes) m.geometry.setDrawRange(0, on ? Infinity : m.userData.coarse);
    },
    withParts(fn) {
      if (!attached) { for (const [o, p] of parts) p.add(o); attached = true; }
      for (const [o] of parts) o.visible = true;
      for (const m of meshes) m.visible = false;
      try { return fn(); } finally {
        for (const [o] of parts) o.visible = false;
        for (const m of meshes) m.visible = true;
      }
    },
    /** 捨てる。形は 1 頭ごとに作ったもの。布の材質は使う馬が居なくなったら捨てる。 */
    dispose() {
      for (const m of meshes) { m.removeFromParent(); m.geometry.dispose(); releaseMaterial(m.material.map); }
      skeleton.dispose();
      for (const [o] of parts) for (const m of [o.material].flat()) m?.dispose?.();
    },
  };
}
