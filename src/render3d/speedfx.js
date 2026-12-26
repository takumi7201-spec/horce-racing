// 観戦の疾走感（見た目だけ。走行ログと結果には触らない）。
// - 集中線（画面の縁から外へ流れる白い線）：最後の直線・固有スキルのフォーカスで出す
// - 蹴り上げ：カメラの近くを走る馬の後脚から芝の塊・砂を後ろ上へ飛ばす
// 走路が 1 色の面だと、寄ったカメラで地面が流れて見えず、馬が止まって脚だけ動いているように見えた。
import * as THREE from '../../vendor/three/three.module.min.js';

/** 集中線。画面全体に貼る四角を別の場面で描く（後処理を足さない）。intensity が 0 なら描かない。 */
export function makeSpeedLines() {
  const scene = new THREE.Scene();
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false,
    uniforms: { uT: { value: 0 }, uI: { value: 0 }, uAsp: { value: 1 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      varying vec2 vUv;
      uniform float uT, uI, uAsp;
      float h(float n){ return fract(sin(n * 127.1) * 43758.5453); }
      void main(){
        vec2 p = (vUv - 0.5) * vec2(uAsp, 1.0);
        float r = length(p);
        float a = atan(p.y, p.x) / 6.2831853 + 0.5;
        float N = 120.0;
        float id = floor(a * N);
        float rnd = h(id);
        // 細い線だけを間引いて出す（全部の帯に出すと画面がざらつく）
        float on = step(0.62, rnd);
        float band = abs(fract(a * N) - 0.5) * 2.0;
        float thin = 1.0 - smoothstep(0.0, 0.25 + 0.35 * h(id + 3.1), band);
        // 外へ流れる破線（速さは線ごとに変える）
        float seg = fract(r * 1.3 - uT * (1.1 + rnd * 1.6) + rnd * 9.0);
        float dash = smoothstep(0.0, 0.12, seg) * (1.0 - smoothstep(0.45, 0.8, seg));
        // 画面の真ん中（馬の居る所）には出さない。縁ほど濃い
        vec2 q = (vUv - 0.5) * 2.0;
        float e = length(q * vec2(1.0, 1.15));
        float mask = smoothstep(0.62, 1.25, e);
        float al = thin * on * dash * mask * uI;
        gl_FragColor = vec4(vec3(1.0), al * 0.85);
      }`,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  quad.frustumCulled = false;
  scene.add(quad);
  return {
    /** renderer で今のフレームの上に重ねる（t は実時間の秒、aspect は画面の縦横比） */
    render(renderer, t, intensity, aspect) {
      if (intensity < 0.01) return;
      mat.uniforms.uT.value = t;
      mat.uniforms.uI.value = Math.min(1, intensity);
      mat.uniforms.uAsp.value = aspect;
      const ac = renderer.autoClear;
      renderer.autoClear = false;
      renderer.render(scene, cam);
      renderer.autoClear = ac;
    },
    dispose() { quad.geometry.dispose(); mat.dispose(); },
  };
}

/**
 * 蹴り上げ。粒は 1 つの点の組（THREE.Points）で 220 個をまとめて描く（以前はスプライト 220 枚で、呼び出しも 220 回だった）。
 * 粒の時間はレースの時間で進める（スローで一緒に遅くなる）。
 * dirt なら砂（明るい茶）と砂煙（大きく淡い）、芝なら濃い緑と土の塊。wet は濡れ具合（泥は暗く、砂煙は立たない）。
 */
export function makeKickup(dirt, wet = 0) {
  const N = 220;
  const cols = (dirt ? [0x8a6842, 0xa9855a, 0x6d4f32] : [0x3b5c22, 0x4f7a2e, 0x4c3a24]).map((c) => new THREE.Color(c).multiplyScalar(1 - wet * 0.4));
  const puffCol = new THREE.Color(0xc3a67c);
  const pos = new Float32Array(N * 3), col = new Float32Array(N * 4), size = new Float32Array(N);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aCol', new THREE.BufferAttribute(col, 4).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uPx: { value: 500 } },
    vertexShader: `
      attribute vec4 aCol; attribute float aSize; varying vec4 vC; varying float vHard; varying float vRot; uniform float uPx;
      void main() {
        vC = aCol; vHard = step(aSize, 0.4); vRot = position.x * 7.0 + position.y * 11.0;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = aSize > 0.0 ? aSize * uPx * projectionMatrix[1][1] / max(0.3, -mv.z) : 0.0;
        if (aSize <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      }`,
    fragmentShader: `
      varying vec4 vC; varying float vHard; varying float vRot;
      void main() {
        vec2 q = gl_PointCoord * 2.0 - 1.0;
        float a = atan(q.y, q.x) + vRot;
        // 塊は角ばった不ぞろいな形、砂煙は縁がとけた丸
        float r = length(q) * (1.0 + vHard * 0.28 * (sin(a * 3.0) + 0.6 * sin(a * 5.0 + 1.0)));
        float m = mix(pow(max(0.0, 1.0 - r), 1.4), 1.0 - smoothstep(0.62, 0.8, r), vHard);
        float al = vC.a * m;
        if (al < 0.01) discard;
        gl_FragColor = vec4(vC.rgb * (1.0 - vHard * 0.45 * smoothstep(-0.5, 0.7, q.y)), al);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const group = new THREE.Points(geo, mat);
  group.frustumCulled = false;
  group.visible = false;
  const parts = [];
  let seed = 12345;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) | 0; return ((seed >>> 8) & 0xffffff) / 0x1000000; };
  for (let i = 0; i < N; i++) {
    const puff = dirt && i % 4 === 0 && wet < 0.2;   // 砂煙（乾いた砂だけ）
    const c = puff ? puffCol : cols[i % cols.length];
    col.set([c.r, c.g, c.b, 0], i * 4);
    parts.push({ on: false, puff, life: 0, age: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, s: 0.1 });
  }
  let next = 0;
  const acc = new Map();
  return {
    group,
    /**
     * horses：{ group, id, v }。カメラの近くの馬だけ渡す。dt はレースの時間の進み。px は画面の縦の半分の画素数（点の大きさに要る）。
     */
    update(dt, horses, px = 500) {
      mat.uniforms.uPx.value = px;
      if (dt > 0) {
        for (const h of horses) {
          // 1 秒に 36 個まで（速いほど多い）。端数は持ち越す
          const want = (acc.get(h.id) ?? 0) + dt * 36 * Math.min(1, Math.max(0, (h.v - 6) / 10));
          let k = Math.floor(want);
          acc.set(h.id, want - k);
          const yaw = h.group.rotation.y;
          const fx = Math.sin(yaw), fz = Math.cos(yaw);   // 前。横は (fz, -fx)
          const o = h.group.position;
          while (k-- > 0) {
            const p = parts[next];
            next = (next + 1) % N;
            const lr = (rnd() < 0.5 ? -1 : 1) * 0.18;
            // 後脚の蹄のあたり（馬の組の原点は胴の真下の地面）
            const b = -0.7 - rnd() * 0.3;
            p.x = o.x + fx * b + fz * lr; p.y = o.y + 0.08; p.z = o.z + fz * b - fx * lr;
            const back = h.v * 0.15 - (1.5 + rnd() * 2.5), sd = (rnd() - 0.5) * 1.6;
            p.vx = fx * back + fz * sd; p.vz = fz * back - fx * sd;
            p.vy = p.puff ? 0.5 + rnd() * 0.6 : 1.8 + rnd() * 2.6;
            p.life = p.puff ? 0.9 + rnd() * 0.5 : 0.45 + rnd() * 0.3;
            p.s = p.puff ? 0.5 + rnd() * 0.4 : 0.07 + rnd() * rnd() * 0.13;
            p.age = 0;
            p.on = true;
          }
        }
      }
      let any = false;
      for (let i = 0; i < N; i++) {
        const p = parts[i];
        if (!p.on) { size[i] = 0; continue; }
        p.age += dt;
        if (p.age >= p.life) { p.on = false; size[i] = 0; continue; }
        any = true;
        if (!p.puff) p.vy -= 9.8 * dt;
        p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
        const k = p.age / p.life;
        pos[i * 3] = p.x; pos[i * 3 + 1] = p.y; pos[i * 3 + 2] = p.z;
        size[i] = p.puff ? p.s * (1 + k * 1.8) : p.s;
        col[i * 4 + 3] = p.puff ? 0.32 * (1 - k) : (k < 0.8 ? 1 : (1 - k) * 5);
      }
      group.visible = any;
      if (any) for (const n of ['position', 'aCol', 'aSize']) geo.attributes[n].needsUpdate = true;
    },
    clear() { for (const p of parts) p.on = false; group.visible = false; },
    dispose() { geo.dispose(); mat.dispose(); },
  };
}

/** 雨。カメラの周りの箱の中を落ちる細い筋（頂点シェーダで回り込ませるので、毎コマの計算は時刻を渡すだけ）。 */
export function makeRain(amount = 1) {
  const N = Math.round(2600 * amount);
  let seed = 4242;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) | 0; return ((seed >>> 8) & 0xffffff) / 0x1000000; };
  const pos = new Float32Array(N * 2 * 3), end = new Float32Array(N * 2);
  for (let i = 0; i < N; i++) {
    const a = [rnd() * 40, rnd() * 16, rnd() * 40];
    pos.set(a, i * 6); pos.set(a, i * 6 + 3);
    end[i * 2 + 1] = 1;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { uT: { value: 0 } },
    vertexShader: `
      attribute float aEnd; uniform float uT; varying float vA;
      void main() {
        vec3 box = vec3(40.0, 16.0, 40.0);
        vec3 p = position + vec3(1.2, -11.0, 0.7) * uT;
        p = mod(p - cameraPosition, box) - box * 0.5;
        float d = length(p);
        vA = (1.0 - smoothstep(9.0, 19.0, d)) * smoothstep(0.8, 2.4, d) * (1.0 - aEnd * 0.8);
        p += aEnd * vec3(-0.05, 0.46, -0.03);
        gl_Position = projectionMatrix * viewMatrix * vec4(p + cameraPosition, 1.0);
      }`,
    fragmentShader: 'varying float vA; void main(){ gl_FragColor = vec4(vec3(0.82, 0.87, 0.92), vA * 0.34); }',
  });
  const mesh = new THREE.LineSegments(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 15;
  return { mesh, update(t) { mat.uniforms.uT.value = t; } };
}
