// ゲームの 3D の見た目（src/render3d/look.js・track.js）が使う質感の布と形を Godot へ書き出す。
//
//   npm run godot-look
//
// 芝・砂の布（明るさ・法線・高さ）とむらの布は look.js が計算で作っている。Godot の側で同じ計算を GDScript に移すと
// 起動のたびに数秒かかるので、計算した値をそのまま PNG にして渡す（godot/assets/look）。木の樹冠と観客 1 人の形も。
// これを読むシェーダは godot/shaders/look_*.gdshader（look.js のシェーダを移したもの）。look.js の布を変えたら書き出し直す。
// ブラウザは要らない（布は canvas ではなく数の並びから作っている）。

import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { deflateSync, crc32 } from 'node:zlib';
import { grassTexture, sandTexture, noiseTexture, crownGeometry } from '../src/render3d/look.js';
import { personGeometry } from '../src/render3d/track.js';

const DIR = 'godot/assets/look';
mkdirSync(DIR, { recursive: true });

/** RGBA の並びを PNG に。α に高さが入っているので、色を α で割り引かない素の書き方にする（canvas を通すと値が変わる）。 */
function png(data, size) {
  const chunk = (type, body) => {
    const b = Buffer.alloc(12 + body.length);
    b.writeUInt32BE(body.length, 0);
    b.write(type, 4, 'latin1');
    body.copy(b, 8);
    b.writeUInt32BE(crc32(b.subarray(4, 8 + body.length)), 8 + body.length);
    return b;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4);
  head[8] = 8; head[9] = 6;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) Buffer.from(data.buffer, data.byteOffset + y * size * 4, size * 4).copy(raw, y * (size * 4 + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
// 取り込みの設定：ミップマップあり、値をそのまま（圧縮しない・α の縁の色を直さない・3D で使っても圧縮し直さない）
const importOf = (name) => `[remap]

importer="texture"
type="CompressedTexture2D"

[deps]

source_file="res://assets/look/${name}.png"

[params]

compress/mode=0
mipmaps/generate=true
mipmaps/limit=-1
process/fix_alpha_border=false
process/premult_alpha=false
detect_3d/compress_to=0
`;
for (const [name, t] of [['grass', grassTexture()], ['sand', sandTexture()], ['noise', noiseTexture()]]) {
  const { data, width } = t.image;
  writeFileSync(`${DIR}/${name}.png`, png(data, width));
  if (!existsSync(`${DIR}/${name}.png.import`)) writeFileSync(`${DIR}/${name}.png.import`, importOf(name));
}

/** 三角形の並びを OBJ に。uvOf は頂点ごとの印（観客の肌・髪）。 */
function obj(geo, uvOf = null) {
  const p = geo.attributes.position, n = geo.attributes.normal;
  const f = (x) => x.toFixed(5);
  const out = [];
  for (let i = 0; i < p.count; i++) out.push(`v ${f(p.getX(i))} ${f(p.getY(i))} ${f(p.getZ(i))}`);
  for (let i = 0; i < p.count; i++) out.push(`vt ${uvOf ? f(uvOf(i)) : 0} 0`);
  for (let i = 0; i < p.count; i++) out.push(`vn ${f(n.getX(i))} ${f(n.getY(i))} ${f(n.getZ(i))}`);
  for (let i = 0; i < p.count; i += 3) out.push(`f ${[1, 2, 3].map((k) => `${i + k}/${i + k}/${i + k}`).join(' ')}`);
  return `${out.join('\n')}\n`;
}
writeFileSync(`${DIR}/crown_a.obj`, obj(crownGeometry(3)));
writeFileSync(`${DIR}/crown_b.obj`, obj(crownGeometry(8)));
writeFileSync(`${DIR}/crown_far.obj`, obj(crownGeometry(5, 6, 0)));
const person = personGeometry();
writeFileSync(`${DIR}/person.obj`, obj(person, (i) => person.attributes.aSkin.getX(i) / 2));
console.log(`${DIR}：芝・砂・むらの布、樹冠 3 つ、観客`);
