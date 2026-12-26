// 空：天頂から地平への色、太陽の光芒、雲（光の当たる側が明るい）、地平の山なみと林。
// ゲームの src/render3d/look.js の makeSkyDome を移したもの。
// TIME を使わない（使うと、映り込みと環境光のための立方体の空を毎コマ描き直す）。
shader_type sky;

uniform sampler2D noise : filter_linear_mipmap, repeat_enable, hint_default_white;
uniform vec3 top_col : source_color = vec3(0.16, 0.42, 0.77);
uniform vec3 mid_col : source_color = vec3(0.50, 0.71, 0.90);
uniform vec3 bot_col : source_color = vec3(0.83, 0.90, 0.95);
uniform vec3 sun_dir = vec3(0.4, 0.8, 0.3);
uniform vec3 sun_col : source_color = vec3(1.0, 0.94, 0.85);
uniform vec3 cloud_col : source_color = vec3(1.0);
uniform vec3 shade_col : source_color = vec3(0.62, 0.69, 0.76);
uniform vec3 hill_col : source_color = vec3(0.44, 0.56, 0.63);
uniform vec3 ground_col : source_color = vec3(0.25, 0.42, 0.16);
uniform vec3 hemi_top : source_color = vec3(0.81, 0.89, 0.97);
uniform vec3 hemi_bot : source_color = vec3(0.34, 0.41, 0.23);
uniform float cover = 0.52;
uniform float glow = 1.0;
uniform float hills = 0.022;
uniform float seed_ = 0.0;

// 布の格子が直線で見えないよう、なめらかな補間で読む
float n(vec2 p) {
	vec2 q = p * 256.0 - 0.5;
	vec2 i = floor(q);
	vec2 f = q - i;
	f = f * f * (3.0 - 2.0 * f);
	return textureLod(noise, (i + f + 0.5) / 256.0, 0.0).r;
}
float cloud(vec2 p) {
	return n(p * 0.11 + seed_) * 0.62 + n(p * 0.31 + 0.3 + seed_) * 0.26 + n(p * 0.83 + 0.7) * 0.12;
}

void sky() {
	vec3 d = normalize(EYEDIR);
	float y = max(d.y, 0.0);
	vec3 c = mix(bot_col, mid_col, smoothstep(0.0, 0.22, y));
	c = mix(c, top_col, smoothstep(0.12, 0.85, y));
	float sd = max(dot(d, sun_dir), 0.0);
	c += sun_col * glow * (pow(sd, 6.0) * 0.10 + pow(sd, 48.0) * 0.22 + pow(sd, 900.0) * 1.8);
	// 雲：高さ一定の面へ投影する（地平に近いほど詰まって見える）
	if (d.y > 0.012) {
		vec2 p = d.xz / (d.y + 0.16) * 0.62;
		float k = cloud(p);
		float th = 1.0 - cover;
		float den = smoothstep(th - 0.02, th + 0.24, k);
		float lit = cloud(p + sun_dir.xz * 0.16);
		float s = clamp(0.62 + (k - lit) * 2.6, 0.0, 1.0);
		vec3 cc = mix(shade_col, cloud_col, s) + sun_col * glow * pow(sd, 8.0) * 0.18 * (1.0 - den * 0.6);
		c = mix(c, cc, den * smoothstep(0.012, 0.12, d.y) * 0.94);
	}
	// 山なみ：遠いほど空の色に溶ける 2 列。手前の列は林（梢のぎざぎざと葉の明暗）
	if (d.y < hills * 1.7) {
		float a = atan(d.z, d.x) / 6.2831853;
		float h1 = hills * (0.1 + 1.2 * n(vec2(a + 0.2, 0.31)) + 0.2 * n(vec2(a * 5.0, 0.77)));
		float tr = n(vec2(a * 26.0, 0.53)) * 0.6 + n(vec2(a * 90.0, 0.11)) * 0.4;
		float h2 = hills * (0.02 + 0.16 * n(vec2(a * 3.0 + 0.6, 0.53)) + 0.26 * tr);
		float e = 0.0006;
		float lf = n(vec2(a * 90.0, d.y * 16.0)) * 0.5 + n(vec2(a * 260.0, d.y * 50.0)) * 0.5;
		c = mix(mix(bot_col, hill_col, 0.34 + 0.12 * lf), c, smoothstep(h1 - e, h1 + e, d.y));
		vec3 wood = mix(bot_col, hill_col * vec3(0.52, 0.72, 0.42) * (0.55 + 0.9 * lf), 0.72);
		c = mix(wood, c, smoothstep(h2 - e, h2 + e, d.y));
	}
	// 地平の下：地面の照り返し（環境光と映り込みのため。画面では地面が隠す）
	c = mix(c, ground_col * 0.8, smoothstep(-0.02, -0.12, d.y));
	// 環境光と映り込みの立方体には、ゲームの半球光の色を混ぜる（真上の濃い青だけで照らすと、陰の側の馬と木が青黒く沈んだ）
	if (AT_CUBEMAP_PASS) c = mix(c, mix(hemi_bot, hemi_top, smoothstep(-0.6, 0.6, d.y)), 0.65);
	COLOR = c;
}
