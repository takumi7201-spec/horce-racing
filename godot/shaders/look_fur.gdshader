// 馬の毛：短い毛の流れの明暗、筋肉の起伏、腹の下の陰、縁の照り。ゲームの src/render3d/horsebatch.js の bodyMaterial を移したもの。
shader_type spatial;
render_mode cull_disabled;

uniform vec3 albedo : source_color = vec3(0.4, 0.2, 0.1);
uniform sampler2D tex : source_color, filter_linear_mipmap_anisotropic, hint_default_white;
uniform sampler2D noise : filter_linear_mipmap, repeat_enable, hint_default_white;
uniform float rough = 0.6;
varying vec3 rest;
varying float up_rest;

void vertex() {
	rest = VERTEX;
	up_rest = NORMAL.y;
}
vec3 bump_n(vec3 pos, vec3 nn, float h, float k) {
	vec3 dx = dFdx(pos);
	vec3 dy = dFdy(pos);
	vec3 a = cross(dy, nn);
	vec3 b = cross(nn, dx);
	float det = dot(dx, a);
	vec3 g = sign(det) * (dFdx(h) * a + dFdy(h) * b);
	return normalize(abs(det) * nn - k * g);
}
void fragment() {
	vec3 c = albedo * texture(tex, UV).rgb;
	// 毛の流れ（体の前後の向きに伸ばした細かな筋）と、筋肉の上の大きな明暗。
	// 3.0：細かい段を捨てる（残すと、照りがしわくちゃの箔になる）
	float f1 = texture(noise, vec2(rest.z * 0.9, rest.y * 5.5 + rest.x * 4.0)).a;
	float f2 = texture(noise, vec2(rest.z * 0.55 + 0.3, rest.y * 0.75 + rest.x * 0.35), 3.0).r;
	float f3 = texture(noise, vec2(rest.z * 0.34 + 0.11, rest.y * 0.52 - rest.z * 0.12), 3.0).b;
	float mus = f2 * 0.6 + f3 * 0.4;
	c *= 1.0 + (f1 - 0.5) * 0.18 + (mus - 0.5) * 0.5;
	// 腹・内股は光が届かない
	c *= 1.0 - 0.42 * smoothstep(0.1, -0.9, up_rest);
	vec3 nn = bump_n(VERTEX, normalize(NORMAL), mus, 0.05);
	NORMAL = nn;
	ALBEDO = max(c, vec3(0.0));
	ROUGHNESS = clamp(rough - 0.06 + (f1 - 0.5) * 0.24, 0.05, 1.0);
	// 毛は鏡ではない：浅い角度で空がそのまま映ると、喉や脚の縁が灰色の膜を張ったように見えた
	SPECULAR = 0.3;
	// 縁の照り（短い毛が寝て、浅い角度で光を返す）。上を向いた縁ほど空の光を受ける
	float nd = dot(nn, VIEW);
	float rim = pow(1.0 - clamp(nd, 0.0, 1.0), 3.2) * smoothstep(-0.2, 0.08, nd);
	vec3 up = normalize((VIEW_MATRIX * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
	EMISSION = rim * (0.05 + 0.35 * clamp(dot(nn, up), 0.0, 1.0)) * (c * 1.7 + vec3(0.02));
}
