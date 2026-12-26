// 走路の 3D ジオメトリ。
//
// レースシミュレーションが使っているのと同じ course.js の幾何から作るので、
// 画面に見えている走路と、馬が走っている走路は必ず一致する。
// 「見た目を合わせるために別の形を描く」ことをしないのが要点。

import * as THREE from '../../vendor/three/three.module.min.js';
import { posToWorld, elevationAt, trackBounds, SURFACE } from '../sim/course.js';
import { yawForXForward, yawForZForward } from './orient.js';
import { groundMaterial, mergeStatic, crownGeometry, leafMaterial, makeEnvUniforms } from './look.js';

/** 走路に沿って頂点を並べる刻み（m）。細かくするとコーナーがなめらかになる。 */
const STEP = 2.5;

const COLORS = {
  // 走路と内馬場をはっきり分ける。同系の緑にすると、画面上で
  // どこが走路なのか分からなくなる（実際そうなって作り直した）。
  // 芝は [葉の根もと, 葉先, 日焼けした所]、砂は [湿った窪み, 乾いた粒, 白く乾いた所]。実物の芝は青緑ではなく黄に寄った緑
  turf: [0x2f4f1c, 0x86a84c, 0x9ca558],
  dirt: [0x614a33, 0xa78965, 0xbda584],
  rough: [0x2a4319, 0x6f8c42, 0x8d9150],     // 内馬場・外の伸びた草
  winterRough: [0x6b6038, 0xb3a56c, 0xa3a062],   // 冬枯れの野芝
  rail: 0xf2f2f2,
  railPost: 0xdddddd,
  stand: 0xb9bec6,
  standRoof: 0x6f7883,
  finish: 0xffffff,
  furlong: 0xf0e8d0,
};

/**
 * 走路（オーバルのリボン）を作る。質感と刈り込みの縞はシェーダが描く（look.js の groundMaterial）ので、
 * 頂点には「内ラチからの距離・周回位置（m）」と進行方向だけを持たせる。
 * 芝コースの上にダートコースは作らない。1 レース分だけ描く。
 * yOut を渡すと外の縁をその高さへ下げる（走路の外の土手）。
 */
function buildSurface(track, { inner = 0, outer = null, yOut = null, dy = 0 } = {}) {
  const out = outer ?? track.width;
  const n = Math.ceil(track.lap / STEP);
  // 1 周の継ぎ目は頂点を 2 重にする（周回位置を 0 から lap まで通すため。共有すると最後の 1 枚で布が逆流した）
  const count = n + 1;
  const pos = new Float32Array(count * 2 * 3);
  const trk = new Float32Array(count * 2 * 2);
  const dir = new Float32Array(count * 2 * 2);
  for (let i = 0; i < count; i++) {
    const p = (i * track.lap) / n;
    const a = posToWorld(track, p, inner);
    const b = posToWorld(track, p, out);
    const y = elevationAt(track, p) + dy;
    pos.set([a.x, y, a.z, b.x, yOut ?? y, b.z], i * 6);
    trk.set([inner, p, out, p], i * 4);
    const cx = Math.cos(a.heading), cz = Math.sin(a.heading);
    dir.set([cx, cz, cx, cz], i * 4);
  }
  const idx = [];
  for (let i = 0; i < n; i++) idx.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aTrk', new THREE.BufferAttribute(trk, 2));
  geo.setAttribute('aDir', new THREE.BufferAttribute(dir, 2));
  geo.setIndex(faceUp(pos, idx));
  // 法線は上向きに固定する。computeVertexNormals に任せると、
  // リボンの巻き方向によっては全面が下向きになり、半球光の「地面色」で
  // 照らされて走路が内馬場と同じ暗さになる（実際そうなって気づけなかった）。
  geo.setAttribute('normal', new THREE.BufferAttribute(upNormals(count * 2), 3));
  return geo;
}

/** すべて上向きの法線。ほぼ水平な面に使う。 */
/**
 * 上を向く面の巻きをそろえる（Godot 版の _face_up と同じ）。法線を上に固定しても、両面描き（DoubleSide）では
 * 裏から見た面の法線を three.js が反転するので、巻きが下を向いた面は半球光の「地面色」で照らされて黒く沈んだ
 * （右回りの場で走路の芝がほぼ黒だった。落とし穴 3 の続き）。三角形ごとに、面の向きが下なら頂点の順を入れ替える。
 */
function faceUp(pos, idx) {
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
    const ux = pos[b] - pos[a], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vz = pos[c + 2] - pos[a + 2];
    // (u × v).y = uz·vx − ux·vz。three.js の表は反時計回りなので、これが負なら下を向いている
    if (uz * vx - ux * vz < 0) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
  }
  return idx;
}

function upNormals(n) {
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a[i * 3 + 1] = 1;
  return a;
}

/**
 * ラチ（柵）：丸みのある白い横木と、それを支える支柱。内と外に立てる。
 * 以前は支柱の無い 1 枚の帯で、白い線が宙に浮いて見えた。支柱は走路の側から外へ少し傾けて（馬の脚が当たらない形）インスタンスでまとめる。
 * lean は支柱の根もとが横木から離れる向き（+1 で外へ、-1 で内へ）。
 */
function buildRail(track, off, mat, { height = 1.1, r = 0.065, lean = -1 } = {}) {
  const n = Math.ceil(track.lap / STEP);
  const SEG = 6;
  const pos = new Float32Array((n + 1) * SEG * 3), nor = new Float32Array(pos.length);
  for (let i = 0; i <= n; i++) {
    const p = (i * track.lap) / n;
    const w = posToWorld(track, p, off), o = posToWorld(track, p, off + 1);
    const y = elevationAt(track, p) + height - r;
    const ox = o.x - w.x, oz = o.z - w.z;
    for (let k = 0; k < SEG; k++) {
      const a = (k / SEG) * Math.PI * 2, c = Math.cos(a), q = Math.sin(a);
      const j = (i * SEG + k) * 3;
      pos[j] = w.x + ox * c * r; pos[j + 1] = y + q * r * 1.15; pos[j + 2] = w.z + oz * c * r;
      nor[j] = ox * c; nor[j + 1] = q; nor[j + 2] = oz * c;
    }
  }
  const idx = [];
  for (let i = 0; i < n; i++) for (let k = 0; k < SEG; k++) {
    const a = i * SEG + k, b = i * SEG + ((k + 1) % SEG);
    idx.push(a, a + SEG, b, b, a + SEG, b + SEG);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setIndex(idx);
  const rail = new THREE.Mesh(geo, mat);
  rail.castShadow = true;
  const N = Math.floor(track.lap / 3);
  const posts = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.03, 0.036, 1, 5), mat, N);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), d = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
  for (let i = 0; i < N; i++) {
    const p = (i * track.lap) / N;
    const w = posToWorld(track, p, off), b = posToWorld(track, p, off + lean * 0.28);
    const y = elevationAt(track, p);
    d.set(w.x - b.x, height - 0.1, w.z - b.z);
    const len = d.length();
    q.setFromUnitVectors(up, d.normalize());
    m.compose(new THREE.Vector3((w.x + b.x) / 2, y + (height - 0.1) / 2, (w.z + b.z) / 2), q, one.set(1, len, 1));
    posts.setMatrixAt(i, m);
  }
  posts.castShadow = true;
  const g = new THREE.Group();
  g.add(rail, posts);
  return g;
}

/**
 * 内馬場（芝の島）。走路の内側を中心からの扇で塗る。
 *
 * ShapeGeometry を水平に倒す作りだと平面になってしまい、
 * 中山のように高低差 5m のコースでは走路（坂で下がっている）を
 * 内馬場が上から覆い隠す。縁の高さを走路に合わせるためにこの形にした。
 */
function buildInfield(track) {
  const n = Math.ceil(track.lap / STEP);
  const pos = new Float32Array((n + 1) * 3);
  let cx = 0, cz = 0, cy = 0;
  for (let i = 0; i < n; i++) {
    const p = (i * track.lap) / n;
    // 走路の縁の下へ少し潜らせる（手前で止めると、縁との隙間に 1.5m 下の遠景の地面が覗いた）
    const w = posToWorld(track, p, 0.35);
    const y = elevationAt(track, p) - 0.035;
    pos[(i + 1) * 3] = w.x; pos[(i + 1) * 3 + 1] = y; pos[(i + 1) * 3 + 2] = w.z;
    cx += w.x; cz += w.z; cy += y;
  }
  pos[0] = cx / n; pos[1] = cy / n - 0.4; pos[2] = cz / n;
  const idx = [];
  for (let i = 0; i < n; i++) idx.push(0, 1 + i, 1 + ((i + 1) % n));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(faceUp(pos, idx));
  geo.setAttribute('normal', new THREE.BufferAttribute(upNormals(n + 1), 3));
  return geo;
}

/** コース全体の標高の範囲。遠景の地面を走路より下に置くために要る。 */
function elevationRange(track) {
  let lo = Infinity, hi = -Infinity;
  for (let p = 0; p < track.lap; p += 10) {
    const e = elevationAt(track, p);
    if (e < lo) lo = e;
    if (e > hi) hi = e;
  }
  return { lo, hi };
}

/** ゴール板（決勝線の内ラチの内）。 */
function goalPost(track) {
  const g = new THREE.Group();
  const base = posToWorld(track, 0, -1.2);
  const out = posToWorld(track, 0, 10);
  const y0 = elevationAt(track, 0);
  g.position.set(base.x, y0, base.z);
  const white = new THREE.MeshLambertMaterial({ color: 0xf4f4f0 });
  const red = new THREE.MeshLambertMaterial({ color: 0xd8262c, side: THREE.DoubleSide });
  const face = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  const black = new THREE.MeshBasicMaterial({ color: 0x1a1a1a, side: THREE.DoubleSide });
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 4.0, 12), white);
  pole.position.y = 2.0;
  g.add(pole);
  // 円い標識：組を外（スタンドの側）へ向け、円板は組の z を軸に立てる
  const board = new THREE.Group();
  board.position.y = 4.35;
  const disc = (r, h, mat, z) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 40), mat);
    m.rotation.x = Math.PI / 2;
    m.position.z = z;
    board.add(m);
  };
  disc(0.95, 0.07, red, 0);
  disc(0.72, 0.09, face, 0);
  // 中の縦の線（決勝線の印）。両面に貼る
  for (const z of [0.051, -0.051]) {
    const bar = new THREE.Mesh(new THREE.PlaneGeometry(0.09, 1.44), black);
    bar.position.z = z;
    board.add(bar);
  }
  g.add(board);
  g.lookAt(out.x, y0, out.z);
  return g;
}

/** ゴール板・ハロン棒・残り距離の標識。 */
function buildMarkers(track, group) {
  const lineMat = new THREE.MeshBasicMaterial({ color: COLORS.finish });
  // ゴール板のライン（走路を横切る白線）。
  {
    const a = posToWorld(track, 0, 0);
    const b = posToWorld(track, 0, track.width);
    const y = elevationAt(track, 0) + 0.02;
    const geo = new THREE.BufferGeometry();
    const dx = Math.cos(a.heading) * 0.35, dz = Math.sin(a.heading) * 0.35;
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
      a.x - dx, y, a.z - dz, b.x - dx, y, b.z - dz,
      a.x + dx, y, a.z + dz, b.x + dx, y, b.z + dz,
    ]), 3));
    geo.setIndex([0, 1, 2, 2, 1, 3]);
    geo.computeVertexNormals();
    group.add(new THREE.Mesh(geo, lineMat));
  }
  // ゴール板：決勝線の内ラチの内に立つ円い標識（赤い縁の白、中に黒い縦の線）。面はスタンドの側（外）へ向け、裏からも見えるようにする。
  // 以前は決勝線の白線だけで、どこがゴールか分からなかった（Godot 版の _build_finish・撮影の舞台の finishPost と同じ形）。
  group.add(goalPost(track));
  // ハロン棒（200m ごと）。内ラチの外側に小さな棒を立てる。
  const poleGeo = new THREE.BoxGeometry(0.22, 1.5, 0.22);
  const poleMat = new THREE.MeshLambertMaterial({ color: COLORS.furlong });
  const marks = Math.floor(track.lap / 200);
  for (let i = 1; i <= marks; i++) {
    const rem = i * 200;
    const p = ((track.lap - rem) % track.lap + track.lap) % track.lap;
    const w = posToWorld(track, p, 0.6);
    const m = new THREE.Mesh(poleGeo, poleMat);
    m.position.set(w.x, elevationAt(track, p) + 0.75, w.z);
    group.add(m);
  }
}

/**
 * スタンド（Godot 版の競馬場から移したもの）：前庭（舗装）と立ち見、下の段 14 段・張り出したバルコニーの上の段 10 段、
 * ガラス張りの建屋と屋根と柱、段の上に観客（色は服の色。空席も混ぜる）。
 * 走路から 32m 奥から段を始める（近すぎると「ゴール前」カメラがスタンドの中に入る）。
 * 観客は 1 人を小さな箱 1 つにして InstancedMesh でまとめる（数千人を 1 回で描く）。
 */
const CROWD = [0xf2f2f2, 0x1f2433, 0xbf3434, 0x3459b3, 0xd9bf4d, 0x595960, 0x8c6b4d, 0xe68ca6];
function buildStand(track, parent, rng = Math.random, time = { value: 0 }) {
  const group = new THREE.Group();
  parent.add(group);
  const w = track.width;
  const p0 = track.lap - track.homeStraight * 0.8;
  const p1 = track.lap + 70;
  const a = posToWorld(track, p0, w), b = posToWorld(track, p1, w);
  const ax = b.x - a.x, az = b.z - a.z;
  const length = Math.hypot(ax, az);
  const dx = ax / length, dz = az / length;
  // 外向き（直線なので一定）
  const o0 = posToWorld(track, p1, w + 1);
  const ox = o0.x - b.x, oz = o0.z - b.z;
  const baseY = Math.min(elevationAt(track, p0), elevationAt(track, p1));
  const yaw = yawForXForward(Math.atan2(dz, dx));   // 長辺がローカル +X
  const midX = (a.x + b.x) / 2, midZ = (a.z + b.z) / 2;
  const standMat = new THREE.MeshLambertMaterial({ color: 0xccced4 });
  const box = (d0, d1, y0, y1, mat, lenScale = 1) => {
    if (y0 === 0) y0 = -3;   // 地面から立つ箱は下へ伸ばす（外ラチの外は遠景へ下っていくので、足もとに隙間が見える）
    const m = new THREE.Mesh(new THREE.BoxGeometry(length * lenScale, y1 - y0, d1 - d0), mat);
    const c = (d0 + d1) / 2;
    m.position.set(midX + ox * c, baseY + (y0 + y1) / 2, midZ + oz * c);
    m.rotation.y = yaw;
    group.add(m);
    return m;
  };
  // 前庭（舗装）
  {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(length, 26), new THREE.MeshLambertMaterial({ color: 0x807b73 }));
    m.rotation.x = -Math.PI / 2;
    m.rotation.z = -Math.atan2(dz, dx);
    m.position.set(midX + ox * 19, baseY + 0.06, midZ + oz * 19);
    m.receiveShadow = true;
    parent.add(m);
  }
  const spots = [];
  const d0 = 32, tiers = 14;
  for (let k = 0; k < tiers; k++) {
    const yTop = 1.6 + (k + 1) * 0.42;
    box(d0 + k * 0.9, d0 + (k + 1) * 0.9, 0, yTop, standMat);
    spots.push([d0 + k * 0.9 + 0.45, yTop]);
  }
  const d1 = d0 + tiers * 0.9 + 2;
  box(d0 + tiers * 0.9, d1 + 1, 0, 9.5, standMat);
  box(d1 - 3, d1 - 2.4, 9.5, 11, new THREE.MeshLambertMaterial({ color: 0x40464f }));
  for (let k = 0; k < 10; k++) {
    const yTop = 11 + (k + 1) * 0.5;
    box(d1 - 2.4 + k * 0.95, d1 - 2.4 + (k + 1) * 0.95, 9.5, yTop, standMat);
    spots.push([d1 - 2.4 + k * 0.95 + 0.47, yTop]);
  }
  const back = d1 - 2.4 + 10 * 0.95;
  box(back, back + 22, 0, 27, standMat);
  // 空が映るガラス（反射は scene.environment から）
  const glass = new THREE.MeshStandardMaterial({ color: 0x2b4257, roughness: 0.08, metalness: 0.75 });
  box(back - 0.3, back, 17.5, 26, glass, 0.98);
  box(back - 0.3, back, 2, 8.5, glass, 0.98);
  box(d0 - 4, back + 22, 27, 27.8, new THREE.MeshLambertMaterial({ color: 0x4d5766 }), 1.02);
  const colGeo = new THREE.BoxGeometry(0.6, 27, 0.6);
  for (let k = 0; k < 9; k++) {
    const m = new THREE.Mesh(colGeo, standMat);
    const t = (length * (k + 0.5)) / 9;
    m.position.set(a.x + dx * t + ox * (back - 1), baseY + 13.5, a.z + dz * t + oz * (back - 1));
    group.add(m);
  }
  // 観客：段の上と、前庭の立ち見（大きなレースの日はラチ沿いまで人で埋まる。ラチに近いほど密に）
  const people = [];
  for (const [d, y] of spots) {
    for (let t = 0; t < length - 1;) {
      t += 0.62 + rng() * 0.25;
      if (rng() < 0.9) people.push([t, d, y + 0.42]);
    }
  }
  for (let d = 7; d < 30; d += 0.85) {
    const dens = 0.85 - ((d - 7) / 23) * 0.5;
    for (let t = 0; t < length - 1;) {
      t += 0.55 + rng() * 0.3;
      if (rng() < dens) people.push([t, d + rng() * 0.4, 0.06 + 0.42 + rng() * 0.08]);
    }
  }
  // 2 万人を超えるので、直線に沿って区画に分ける（画面に入らない区画は描かれない。1 つにまとめると、端が少し写っただけで全員を描いた）
  const BLOCKS = 10;
  const blocks = Array.from({ length: BLOCKS }, () => []);
  for (const p of people) blocks[Math.min(BLOCKS - 1, Math.floor((p[0] / length) * BLOCKS))].push(p);
  const personGeo = personGeometry(), personMat = crowdMaterial(time);
  const mtx = new THREE.Matrix4();
  const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), vp = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const col = new THREE.Color();
  for (const list of blocks) {
    if (!list.length) continue;
    const crowd = new THREE.InstancedMesh(personGeo, personMat, list.length);
    list.forEach(([t, d, y], i) => {
      // 背丈と体の向きを少しずつ変える（同じ箱が並ぶと人形の列に見えた）
      const hgt = 0.92 + rng() * 0.16;
      q.setFromAxisAngle(up, yaw + (rng() - 0.5) * 0.7);
      mtx.compose(vp.set(a.x + dx * t + ox * d, baseY + y, a.z + dz * t + oz * d), q, one.set(1, hgt, 1));
      crowd.setMatrixAt(i, mtx);
      crowd.setColorAt(i, col.setHex(CROWD[Math.floor(rng() * CROWD.length)]));
    });
    group.add(crowd);
  }
  // 段・建屋・柱は動かない箱なので 1 つにまとめる（60 回の描画が 1 回になる）
  mergeStatic(group, { receiveShadow: false });
}

/** 観客 1 人：胴（肩へ広がる箱）と頭。頭は服の色を掛けない（aSkin）。 */
export function personGeometry() {
  const body = new THREE.BoxGeometry(0.42, 0.62, 0.26);
  const p = body.attributes.position;
  for (let i = 0; i < p.count; i++) if (p.getY(i) < 0) p.setXYZ(i, p.getX(i) * 0.8, p.getY(i), p.getZ(i) * 0.9);
  body.translate(0, -0.1, 0);
  const head = new THREE.OctahedronGeometry(0.15, 0).translate(0, 0.36, 0);
  const pos = [], nor = [], skin = [];
  for (const [g, k] of [[body.toNonIndexed(), 0], [head, 1]]) {
    pos.push(...g.attributes.position.array);
    nor.push(...g.attributes.normal.array);
    for (let i = 0; i < g.attributes.position.count; i++) skin.push(k === 0 ? 0 : g.attributes.position.getY(i) > 0.37 || g.attributes.position.getZ(i) > 0.05 ? 2 : 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('aSkin', new THREE.Float32BufferAttribute(skin, 1));
  return geo;
}

/** 観客の材質：頭は肌と髪の色、体は 1 人ずつ違う拍子で小さく揺れる（止まった人形の列に見えないように）。 */
function crowdMaterial(time) {
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = time;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aSkin; varying float vSkin; uniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vSkin = aSkin;
#ifdef USE_INSTANCING
float ph = instanceMatrix[3].x * 3.7 + instanceMatrix[3].z * 5.3;
transformed.y += max(0.0, sin(uTime * (3.0 + fract(ph) * 2.5) + ph)) * 0.05;
transformed.x += sin(uTime * 1.3 + ph * 1.7) * 0.025 * (position.y + 0.4);
#endif`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vSkin;')
      .replace('#include <color_fragment>', `#include <color_fragment>
if (vSkin > 0.5) diffuseColor.rgb = vSkin > 1.4 ? vec3(0.035, 0.026, 0.02) : vec3(0.62, 0.4, 0.28);`);
  };
  mat.customProgramCacheKey = () => 'crowd1';
  return mat;
}

/**
 * 発馬機（ゲート）：発走位置に、頭数ぶんの枠を走路を横切って並べる。前の扉は開いた形（馬は走り抜ける）。
 * 仕切りの板は下を開けて脚を見せる。色は白と深緑、外側に係員の台と車輪。Godot 版から移したもの。
 * 馬の横の位置は発走の直後だけ枠の幅に広げる（raceview.js の stateAt）。
 */
export function buildGate(track, start, count, { gateW = 1.05, railGap = 1 } = {}) {
  const g = new THREE.Group();
  g.name = 'gate';
  const p0 = start + 0.9;   // 前の扉の線（馬の鼻先より少し前）
  const depth = 3;
  const white = new THREE.MeshLambertMaterial({ color: 0xedefeb });
  const green = new THREE.MeshLambertMaterial({ color: 0x295c42 });
  const pad = new THREE.MeshLambertMaterial({ color: 0x1f334d });
  const hd = posToWorld(track, p0 - depth / 2, 0).heading;
  const yaw = yawForZForward(hd);   // ローカルの +Z が前、+X が横
  const put = (geo, mat, off, along, y) => {
    const w = posToWorld(track, p0 - along, off);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(w.x, elevationAt(track, p0 - along) + y, w.z);
    m.rotation.y = yaw;
    g.add(m);
    return m;
  };
  const board = new THREE.BoxGeometry(0.08, 1.3, depth);
  const post = new THREE.BoxGeometry(0.12, 2.9, 0.12);
  for (let k = 0; k <= count; k++) {
    const off = railGap + (k - 0.5) * gateW;
    put(board, k % 2 === 0 ? pad : green, off, depth / 2, 1.15);
    put(post, white, off, 0, 1.45);
    put(post, white, off, depth, 1.45);
  }
  const span = (count + 1) * gateW;
  const cen = railGap + ((count - 1) * gateW) / 2;
  const beam = new THREE.BoxGeometry(span + 0.4, 0.35, 0.3);
  put(beam, green, cen, 0, 2.85);
  put(beam, green, cen, depth, 2.85);
  put(new THREE.BoxGeometry(span + 0.4, 0.08, depth), white, cen, depth / 2, 3);
  const door = new THREE.BoxGeometry(0.04, 1.1, gateW * 0.48);
  for (let k = 0; k < count; k++) {
    const off = railGap + k * gateW;
    for (const side of [-1, 1]) put(door, white, off + side * gateW * 0.5, -gateW * 0.24, 1.15);
  }
  put(new THREE.BoxGeometry(1.6, 3.6, depth), green, cen + span / 2 + 0.9, depth / 2, 1.8);
  const wheel = new THREE.CylinderGeometry(0.45, 0.45, 0.3, 14);
  for (const off of [railGap - gateW, cen + span / 2 + 0.9]) {
    const m = put(wheel, pad, off, depth / 2, 0.45);
    m.rotation.z = Math.PI / 2;
  }
  // 馬番：前の梁に数字の板（字はキャンバスで描く。数字だけ。落とし穴 16）。1 枚の布に並べ、板も 1 つの形にまとめる
  const C = 6, R = Math.ceil(count / C);
  const cv = document.createElement('canvas');
  cv.width = C * 64; cv.height = R * 64;
  const x = cv.getContext('2d');
  x.fillStyle = '#295c42'; x.fillRect(0, 0, cv.width, cv.height);
  x.fillStyle = '#fff'; x.font = 'bold 44px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  const pos = [], uv = [], idx = [], v = new THREE.Vector3(), rot = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
  for (let k = 0; k < count; k++) {
    const cx = k % C, cy = Math.floor(k / C);
    x.fillText(String(k + 1), cx * 64 + 32, cy * 64 + 34);
    // 板は前（走ってくる側から読める）へ向ける
    const w = posToWorld(track, p0 + 0.16, railGap + k * gateW), y = elevationAt(track, p0 + 0.16) + 2.85;
    for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      v.set((a - 0.5) * 0.5, (b - 0.5) * 0.5, 0).applyQuaternion(rot);
      pos.push(w.x + v.x, y + v.y, w.z + v.z);
      uv.push((cx + a) / C, 1 - (cy + 1 - b) / R);
    }
    idx.push(k * 4, k * 4 + 1, k * 4 + 2, k * 4 + 2, k * 4 + 1, k * 4 + 3);
  }
  mergeStatic(g, { castShadow: true, receiveShadow: true });
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const ng = new THREE.BufferGeometry();
  ng.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  ng.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  ng.setIndex(idx);
  g.add(new THREE.Mesh(ng, new THREE.MeshBasicMaterial({ map: tex })));
  return g;
}

/** 遠景。走路の外に地面と木を置く。何も無いと浮いて見える。 */
function buildSurrounds(track, group, rng, { winter, env, rough, field }) {
  const b = trackBounds(track);
  const { lo } = elevationRange(track);
  const base = lo - 1.5;   // 走路より必ず下。でないと外周が走路を隠す
  const w = (b.maxX - b.minX) * 2.4;
  const d = (b.maxZ - b.minZ) * 2.4;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), field);
  ground.position.set(b.cx, base, b.cz);
  group.add(ground);
  // 外ラチの外の土手：走路の縁から遠景の地面までなだらかにつなぐ（以前は 1.5m の段が切れ落ちて、走路が宙の板に見えた）
  if (!track.straightCourse) {
    const bank = new THREE.Mesh(buildSurface(track, { inner: track.width, outer: track.width + 34, yOut: base + 0.03, dy: -0.02 }), rough);
    bank.receiveShadow = true;
    group.add(bank);
  }

  // 木。インスタンス描画でまとめる。樹冠は葉の塊を重ねた形を 2 種類（同じ形が並ぶと植木に見える）
  const trunkGeo = new THREE.CylinderGeometry(0.22, 0.42, 4, 6);
  const N = 230;
  const rails = [];
  for (let p = 0; p < track.lap; p += 12) rails.push(posToWorld(track, p, track.width));
  const sA = posToWorld(track, track.lap - track.homeStraight * 0.8, track.width);
  const sB = posToWorld(track, track.lap + 70, track.width), sN = posToWorld(track, track.lap - 10, track.width + 1), sM = posToWorld(track, track.lap - 10, track.width);
  const sL = Math.hypot(sB.x - sA.x, sB.z - sA.z);
  const sD = { x: (sB.x - sA.x) / sL, z: (sB.z - sA.z) / sL, len: sL }, sO = { x: sN.x - sM.x, z: sN.z - sM.z };
  const spots = [];
  for (let i = 0; i < N * 5 && spots.length < N; i++) {
    const x = b.cx + (rng() - 0.5) * w * 0.85;
    const z = b.cz + (rng() - 0.5) * d * 0.85;
    // 走路の内側と外周のすぐ外は空けておく。
    const dx = Math.abs(x - b.cx) / ((b.maxX - b.minX) / 2);
    const dz = Math.abs(z - b.cz) / ((b.maxZ - b.minZ) / 2);
    const r = Math.hypot(dx, dz);
    if (r < 1.25) continue;
    // 外ラチから 34m の内には植えない（中継の追いのカメラが外ラチの外 24m を走る。コーナーの外の木が手前に立って馬群を隠した）
    if (rails.some((q) => Math.hypot(q.x - x, q.z - z) < 34)) continue;
    // スタンドの敷地にも植えない（観客席の中から木が生えた）
    if (!track.straightCourse) {
      const along = (x - sA.x) * sD.x + (z - sA.z) * sD.z, side = (x - sA.x) * sO.x + (z - sA.z) * sO.z;
      if (along > -30 && along < sD.len + 30 && side > -5 && side < 95) continue;
    }
    spots.push([x, z, 0.75 + rng() * 0.9, rng()]);
  }
  // 遠くの林の帯：敷地の端をぐるりと囲む（地平に何も無いと、走路が台の上に乗った模型に見えた）
  {
    const M = 340;
    const belt = new THREE.InstancedMesh(crownGeometry(5, 6, 0), leafMaterial(env), M);
    const mm = new THREE.Matrix4(), qq = new THREE.Quaternion(), cc = new THREE.Color();
    for (let i = 0; i < M; i++) {
      const a = (i / M) * Math.PI * 2 + rng() * 0.02, k = 0.98 + rng() * 0.16;
      const s = 7 + rng() * 5;
      mm.compose(new THREE.Vector3(b.cx + Math.cos(a) * w * 0.5 * k, base + s * 0.28, b.cz + Math.sin(a) * d * 0.5 * k), qq.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rng() * 6), new THREE.Vector3(s * 1.7, s * (0.8 + rng() * 0.5), s * 1.7));
      belt.setMatrixAt(i, mm);
      belt.setColorAt(i, winter && rng() < 0.5 ? cc.setHSL(0.08, 0.3, 0.2) : cc.setHSL(0.26 + rng() * 0.06, 0.38, 0.17 + rng() * 0.05));
    }
    group.add(belt);
  }
  const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshLambertMaterial({ color: 0x4a3b2c }), spots.length);
  const leaf = leafMaterial(env);
  const crowns = [3, 8].map((seed) => new THREE.InstancedMesh(crownGeometry(seed), leaf, Math.ceil(spots.length / 2)));
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), sc = new THREE.Vector3(), c = new THREE.Color();
  spots.forEach(([x, z, s, t], i) => {
    trunks.setMatrixAt(i, m.compose(v.set(x, base + 2 * s, z), q.identity(), sc.set(s, s, s)));
    const mesh = crowns[i % 2], k = i >> 1;
    q.setFromAxisAngle(up, t * 6.28);
    mesh.setMatrixAt(k, m.compose(v.set(x, base + 6.1 * s, z), q, sc.set(3.9 * s, (3.5 + t * 1.6) * s, 3.9 * s)));
    // 冬は半分ほどが落葉の色（常緑の木も残す）
    if (winter && t < 0.55) c.setHSL(0.075 + t * 0.05, 0.36, 0.27);
    else c.setHSL(0.245 + t * 0.07, 0.46, 0.255 + (t * 7 % 1) * 0.07);
    mesh.setColorAt(k, c);
  });
  crowns[1].count = spots.length >> 1;
  // 木の足もとの陰（低い影の布は馬群の周りにしか張らないので、置いておく）
  const shade = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 16).rotateX(-Math.PI / 2), softShade(0.42), spots.length);
  spots.forEach(([x, z, s], i) => shade.setMatrixAt(i, m.compose(v.set(x + 1.2 * s, base + 0.06, z - 0.8 * s), q.identity(), sc.set(5.2 * s, 1, 4.6 * s))));
  shade.renderOrder = 1;
  group.add(trunks, ...crowns, shade);
}

/** 縁がぼけた黒い丸（足もとの陰）。布を持たず、中心からの距離で薄める。 */
export function softShade(opacity) {
  const mat = new THREE.MeshBasicMaterial({ color: 0x050805, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vSh;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvSh = position.xz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vSh;')
      .replace('#include <color_fragment>', '#include <color_fragment>\nfloat sd = max(0.0, 1.0 - dot(vSh, vSh)); diffuseColor.a *= sd * sd * (3.0 - 2.0 * sd);');
  };
  mat.customProgramCacheKey = () => 'shade1';
  return mat;
}

/** 馬場状態 → 濡れ具合（0 良〜1 不良）。 */
const WETNESS = { 良: 0, 稍重: 0.3, 重: 0.65, 不良: 1 };

/**
 * コース一式を作って Group で返す。
 * @param {object} track buildTrack の返り値
 * @param {{env?:object, ground?:string, time?:{value:number}}} o env は太陽と空の色（look.js の makeEnvUniforms）、time は観客の揺れの時計
 */
export function buildTrackMesh(track, { stand = true, surrounds = true, rng = Math.random, winter = false, env = makeEnvUniforms(), ground = '良', time = { value: 0 } } = {}) {
  const group = new THREE.Group();
  group.name = 'track';
  const dirt = track.surface === SURFACE.DIRT;
  const wet = WETNESS[ground] ?? 0;

  const surfMat = groundMaterial({ kind: dirt ? 'dirt' : 'turf', track: true, env, wet, colors: dirt ? COLORS.dirt : COLORS.turf, stripe: dirt ? 0 : 20, width: track.width });
  const surf = new THREE.Mesh(buildSurface(track), surfMat);
  surf.receiveShadow = true;
  group.add(surf);
  const roughCol = winter ? COLORS.winterRough : COLORS.rough;
  // 冬は内馬場の野芝が茶色く休む（走路は洋芝を播いて緑のまま）
  const field = groundMaterial({ kind: 'field', env, wet: wet * 0.5, colors: roughCol });
  const bankMat = groundMaterial({ kind: 'field', track: true, env, wet: wet * 0.5, colors: roughCol });

  if (!track.straightCourse) {
    const inf = new THREE.Mesh(buildInfield(track), field);
    inf.receiveShadow = true;
    group.add(inf);
  }

  // 米国の競馬場は芝コースがダートの内側にある（日本と逆）。ダートのレースでは内ラチの内に芝の帯を敷く。
  // 敷かないと内馬場が日本と同じ緑一色になり、米国の競馬場に見えない。
  const usTurf = track.abroad && dirt && !track.straightCourse;
  if (usTurf) {
    const inner = new THREE.Mesh(buildSurface(track, { inner: -26, outer: -5, dy: -0.03 }), groundMaterial({ kind: 'turf', track: true, env, wet, colors: COLORS.turf, stripe: 20 }));
    inner.receiveShadow = true;
    group.add(inner);
  }

  // ラチは白い樹脂の丸棒。陰の側も白く見えるよう、少し自分で光らせる
  const railMat = new THREE.MeshLambertMaterial({ color: COLORS.rail, emissive: 0x3c4046 });
  if (usTurf) group.add(buildRail(track, -5, railMat));
  group.add(buildRail(track, 0.1, railMat));
  group.add(buildRail(track, track.width - 0.1, railMat, { height: 1.3, lean: 1 }));

  buildMarkers(track, group);
  if (stand && !track.straightCourse) buildStand(track, group, rng, time);
  if (surrounds) buildSurrounds(track, group, rng, { winter, env, rough: track.straightCourse ? field : bankMat, field });
  return group;
}

/** 周回位置と横位置から 3D の座標を引く。馬の配置に使う。 */
export function trackPoint(track, p, off, out = new THREE.Vector3()) {
  const w = posToWorld(track, p, off);
  out.set(w.x, elevationAt(track, p), w.z);
  return { point: out, heading: w.heading, curvature: w.curvature };
}

export { COLORS as TRACK_COLORS };
