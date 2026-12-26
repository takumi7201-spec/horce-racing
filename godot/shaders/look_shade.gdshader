// 足もとの柔らかい陰（木・馬）。中心からの距離で薄める黒い丸。ゲームの track.js の softShade。
shader_type spatial;
render_mode unshaded, depth_draw_never, shadows_disabled;
uniform float opacity = 0.5;
varying vec2 sp;

void vertex() {
	sp = VERTEX.xz;
}
void fragment() {
	float s = max(0.0, 1.0 - dot(sp, sp));
	ALBEDO = vec3(0.0015, 0.0024, 0.0015);
	ALPHA = opacity * s * s * (3.0 - 2.0 * s);
}
