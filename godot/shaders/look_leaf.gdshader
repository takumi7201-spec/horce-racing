// 葉：葉の塊の明暗、枝の間の陰、輪郭のちぎれ（縁だけ穴を開ける）、逆光の透け。ゲームの look.js の leafMaterial を移したもの。
shader_type spatial;
render_mode diffuse_lambert, specular_disabled;

uniform sampler2D noise : filter_linear_mipmap, repeat_enable, hint_default_white;
uniform vec3 sun_dir = vec3(0.4, 0.8, 0.3);
varying vec3 lp;
varying vec3 ln;
varying vec3 lw;
varying float ls;

void vertex() {
	lp = VERTEX;
	ln = NORMAL;
	lw = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	ls = MODEL_MATRIX[3].x * 0.137 + MODEL_MATRIX[3].z * 0.071;
}
vec4 tri(vec3 p, vec3 w) {
	return texture(noise, p.zy) * w.x + texture(noise, p.xz) * w.y + texture(noise, p.xy) * w.z;
}
vec3 to_lin(vec3 c) {
	return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, lessThan(c, vec3(0.04045)));
}
void fragment() {
	vec3 w = pow(abs(normalize(ln)), vec3(3.0));
	w /= (w.x + w.y + w.z);
	vec4 a = tri(lp * 0.36 + ls, w);
	vec4 b = tri(lp * 0.95 + ls, w);
	float leaf = a.g * 0.42 + b.a * 0.4 + b.g * 0.18;
	float rim = 1.0 - abs(dot(normalize(NORMAL), VIEW));
	// 縁は葉の形にちぎる（球の輪郭のままだと緑の風船に見えた）
	if (leaf < rim * rim * rim * 0.8 - 0.04) discard;
	vec3 c = to_lin(COLOR.rgb);
	c *= mix(0.4, 1.34, smoothstep(0.3, 0.72, leaf));
	c *= mix(0.46, 0.98, smoothstep(-0.7, 0.7, lp.y));
	c = mix(c, c * vec3(1.22, 1.1, 0.62), 0.45 * a.b);
	float back = pow(max(dot(normalize(lw - CAMERA_POSITION_WORLD), sun_dir), 0.0), 3.0);
	ALBEDO = c * (1.0 + 0.8 * back * vec3(1.0, 1.0, 0.4));
	ROUGHNESS = 1.0;
	SPECULAR = 0.0;   // specular_disabled でも空の映り込みは残る（草と葉が灰色の膜を張ったように沈んだ）
}
