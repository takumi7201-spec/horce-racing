// 観客：頭は肌と髪の色（UV.x が印）、体は服の色（インスタンスの色）。1 人ずつ違う拍子で小さく揺れる。ゲームの track.js の crowdMaterial。
shader_type spatial;
render_mode diffuse_lambert, specular_disabled;
varying float skin;

void vertex() {
	skin = UV.x * 2.0;
	float ph = MODEL_MATRIX[3].x * 3.7 + MODEL_MATRIX[3].z * 5.3;
	float base = VERTEX.y;
	VERTEX.y += max(0.0, sin(TIME * (3.0 + fract(ph) * 2.5) + ph)) * 0.05;
	VERTEX.x += sin(TIME * 1.3 + ph * 1.7) * 0.025 * (base + 0.4);
}
vec3 to_lin(vec3 c) {
	return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, lessThan(c, vec3(0.04045)));
}
void fragment() {
	vec3 c = to_lin(COLOR.rgb);
	if (skin > 0.5) c = skin > 1.4 ? vec3(0.035, 0.026, 0.02) : vec3(0.62, 0.4, 0.28);
	ALBEDO = c;
	ROUGHNESS = 1.0;
	SPECULAR = 0.0;   // specular_disabled でも空の映り込みは残る（草と葉が灰色の膜を張ったように沈んだ）
}
