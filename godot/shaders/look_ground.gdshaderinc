// 地面（芝・砂・伸びた草）。ゲームの src/render3d/look.js の groundMaterial をそのまま移したもの（値も同じ）。
// 使う側（look_turf・look_dirt・look_field）が GROUND_DIRT・GROUND_ROUGH を決めて読み込む。
// uv はメートル：use_track なら UV =（内ラチからの距離, 周回位置）・UV2 = 進行方向、そうでなければ世界の xz。
render_mode diffuse_lambert, specular_disabled;

uniform sampler2D tex : filter_linear_mipmap_anisotropic, repeat_enable, hint_default_white;
uniform sampler2D noise : filter_linear_mipmap, repeat_enable, hint_default_white;
uniform vec3 c0 : source_color = vec3(0.18, 0.31, 0.11);
uniform vec3 c1 : source_color = vec3(0.52, 0.66, 0.30);
uniform vec3 c2 : source_color = vec3(0.61, 0.65, 0.35);
uniform vec3 sun_dir = vec3(0.4, 0.8, 0.3);
uniform vec3 sky_col : source_color = vec3(0.5, 0.7, 0.9);
uniform vec3 sun_col : source_color = vec3(1.0, 0.94, 0.85);
uniform float sun_k = 1.0;
uniform float wet = 0.0;
uniform float stripe = 0.0;
uniform float track_width = 0.0;
uniform bool use_track = false;

varying vec3 gw;
varying vec2 gu;
varying vec2 gd;

void vertex() {
	gw = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	gu = use_track ? UV : gw.xz;
	gd = use_track ? UV2 : vec2(0.0, 1.0);
}

void fragment() {
	float dist = length(VERTEX);
	vec3 V = normalize(CAMERA_POSITION_WORLD - gw);
	vec2 D = normalize(gd);
	vec2 S2 = vec2(-D.y, D.x);
	vec4 n0 = texture(noise, gu / 61.0);
	vec4 n1 = texture(noise, gu.yx / 17.0 + 0.37);
	vec4 n2 = texture(noise, gu / 233.0 + 0.13);
	// 近くは細かい布、離れるほど大きく敷いた布へ移す（1 枚を繰り返すと、遠くで格子の模様が浮いた）
	float far1 = smoothstep(9.0, 34.0, dist);
	float far2 = smoothstep(40.0, 150.0, dist);
#ifdef GROUND_DIRT
	vec4 a = texture(tex, gu / 2.3);
	vec4 b = texture(tex, gu * mat2(vec2(0.98, 0.19), vec2(-0.19, 0.98)) / 3.7 + 0.4);
#else
	// 走路の芝は 12cm ほどに刈りそろえる。内馬場・外は伸びた草（布を大きく敷く）
#ifdef GROUND_ROUGH
	float ts = 1.7;
#else
	float ts = 1.05;
#endif
	vec4 a = texture(tex, gu / ts);
	vec4 b = texture(tex, gu * mat2(vec2(0.93, 0.37), vec2(-0.37, 0.93)) / (ts * 3.7) + 0.4);
#endif
	vec4 t = mix(mix(a, b, 0.35), b, far1);
	float tone = t.r;
	vec2 nrm = (t.gb * 2.0 - 1.0) * (1.0 - 0.85 * far2);
	vec3 col;
	float bump;
	float gloss;
#ifdef GROUND_DIRT
	col = mix(c0, c1, clamp(tone * 1.15 - 0.42 + (n0.r - 0.5) * 0.5, 0.0, 1.0));
	col = mix(col, c2, 0.3 * smoothstep(0.4, 0.95, n1.r));
	col *= 0.88 + 0.24 * n2.b;
	// ハローの筋：進行方向に走る明暗（遠くからでも馬場の向きが読める）
	float hr = texture(noise, vec2(gu.x * 0.42, gu.y * 0.004)).g;
	col *= 0.93 + 0.14 * hr;
	bump = 0.55 * (1.0 - 0.6 * far1);
	// 濡れた砂：色が沈み、窪みに水が浮く
	float pool = smoothstep(0.42, 0.2, t.a * 0.45 + n1.r * 0.55) * smoothstep(0.55, 1.0, wet);
	col *= mix(1.0, 0.52, wet);
	bump *= 1.0 - 0.75 * pool;
	gloss = max(wet * 0.3, pool * 0.85);
#else
	float g = clamp((tone - 0.3) * 1.7, 0.0, 1.0);
	col = mix(c0, c1, g);
	// 色のむら：日向で黄ばむ所と、濃く茂る所
	float patch_ = n0.r * 0.6 + n1.g * 0.4;
#ifdef GROUND_ROUGH
	col = mix(col, c2, smoothstep(0.35, 0.95, patch_) * 0.5);
	bump = 0.9;
#else
	col = mix(col, c2, smoothstep(0.5, 1.0, patch_) * 0.22);
	bump = 0.62;
#endif
	col *= 0.86 + 0.28 * n2.r;
	if (stripe > 0.0) {
		// 刈り込みの縞。芝の寝る向きが帯ごとに逆なので、見る向きで明暗が入れ替わる
		float q = gu.y / stripe;
		float w = max(fwidth(q) * 0.75, 0.012);
		float tri = abs(fract(q * 0.5) - 0.5) * 4.0 - 1.0;
		float s = clamp(tri / (w * 2.0), -1.0, 1.0);
		float along = dot(normalize(V.xz + 1e-4), D);
		col *= 1.0 + s * (0.05 + 0.13 * along) * (1.0 - 0.4 * far2);
		nrm += vec2(0.0, 0.10 * s);
	}
	if (track_width > 0.0) {
		// 内ラチ沿いは踏まれて荒れる（黄ばみと土）
		float wear = smoothstep(7.0, 0.5, gu.x) * smoothstep(0.45, 0.8, n1.g * 0.55 + n0.b * 0.45);
		col = mix(col, vec3(0.20, 0.155, 0.075), wear * 0.3);
	}
	// 葉の間の陰
	col *= mix(0.62 + 0.5 * t.a, 0.93, max(far1 * 0.7, far2));
	// 逆光で葉が透ける
	float back = pow(max(dot(-V, sun_dir), 0.0), 3.0);
	col *= 1.0 + 0.5 * back * vec3(1.0, 1.0, 0.45);
	// 濡れた芝は水面のようには映らない（葉先が乱れている）。緑は濃くなる
	gloss = wet * 0.22;
	col = mix(vec3(dot(col, vec3(0.3, 0.6, 0.1))), col, 1.0 + 0.25 * wet) * mix(1.0, 0.86, wet);
#endif
	vec2 wn = S2 * nrm.x + D * nrm.y;
	vec3 gN = normalize(vec3(wn.x * bump, 1.0, wn.y * bump));
	ALBEDO = max(col, vec3(0.0));
	NORMAL = normalize((VIEW_MATRIX * vec4(gN, 0.0)).xyz);
	ROUGHNESS = 1.0;
	SPECULAR = 0.0;   // specular_disabled でも空の映り込みは残る（草と葉が灰色の膜を張ったように沈んだ）
	// 空の映り込みは大きな面の傾きで見る（葉 1 枚ずつで測ると、濡れた草が青い砂嵐になった）
	float fr = pow(1.0 - max(dot(normalize(mix(gN, vec3(0.0, 1.0, 0.0), 0.8)), V), 0.0), 5.0);
	vec3 H = normalize(V + sun_dir);
	float sp = pow(max(dot(gN, H), 0.0), mix(14.0, 160.0, gloss));
	// 乾いた芝も葉の表に薄い艶がある。濡れると空を映す
	EMISSION = sky_col * fr * mix(0.05, 0.75, gloss) + sun_col * sun_k * sp * mix(0.02, 0.9, gloss * gloss);
}
