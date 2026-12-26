extends RefCounted
## 競馬場の見た目の共通部品：地面・空・葉・足もとの陰のシェーダと、質感の布。
## ゲームの src/render3d/look.js・track.js と同じ値（シェーダは shaders/look_*.gdshader、布と形は assets/look。
## tools/export-godot-look.mjs が look.js の計算の結果を書き出す）。色を変えるときはゲームの側と両方そろえる。

const DIR := "res://assets/look/"
const SH := "res://shaders/look_%s.gdshader"

# 芝は [葉の根もと, 葉先, 日焼けした所]、砂は [湿った窪み, 乾いた粒, 白く乾いた所]（track.js の COLORS）
const TURF := [Color("#2f4f1c"), Color("#86a84c"), Color("#9ca558")]
const DIRT := [Color("#614a33"), Color("#a78965"), Color("#bda584")]
const ROUGH := [Color("#2a4319"), Color("#6f8c42"), Color("#8d9150")]          # 内馬場・外の伸びた草
const WINTER_ROUGH := [Color("#6b6038"), Color("#b3a56c"), Color("#a3a062")]   # 冬枯れの野芝
## 馬場状態 → 濡れ具合（0 良〜1 不良）
const WETNESS := {"良": 0.0, "稍重": 0.3, "重": 0.65, "不良": 1.0}

## 空（raceview.js の SKY の晴・DUSK）。sun は日差し、amb は空の光の強さ
const SKY := {
	day = {top = "#2a6cc4", mid = "#7fb4e6", bot = "#d3e6f3", sun_col = "#fff0d9", cloud = "#ffffff", shade = "#9fb0c2", hill = "#6f8fa0", fog = "#c6d9e6", h_top = "#cfe2f7", h_bot = "#56683a", cover = 0.52, glow = 1.0, sun = 1.08, amb = 0.74},
	dusk = {top = "#35588f", mid = "#a9a3b0", bot = "#f4b77c", sun_col = "#ffd0a0", cloud = "#ffd9b4", shade = "#8b7f92", hill = "#6d6478", fog = "#dcae88", h_top = "#f3d3bd", h_bot = "#6a5836", cover = 0.5, glow = 1.5, sun = 1.5, amb = 0.95},
}


static func tex(nm: String) -> Texture2D:
	return load(DIR + nm + ".png")


static func mesh(nm: String) -> Mesh:
	return load(DIR + nm + ".obj")


static func shader(nm: String) -> ShaderMaterial:
	var m := ShaderMaterial.new()
	m.shader = load(SH % nm)
	return m


## 地面。kind は turf・dirt・field。track なら帯の uv（内ラチからの距離, 周回位置）で縞と筋を走路に沿わせる
static func ground(kind: String, colors: Array, track := false, wet := 0.0, stripe := 0.0, width := 0.0) -> ShaderMaterial:
	var m := shader(kind)
	m.set_shader_parameter("tex", tex("sand" if kind == "dirt" else "grass"))
	m.set_shader_parameter("noise", tex("noise"))
	for k in 3:
		m.set_shader_parameter("c%d" % k, colors[k])
	m.set_shader_parameter("use_track", track)
	m.set_shader_parameter("wet", wet)
	m.set_shader_parameter("stripe", stripe)
	m.set_shader_parameter("track_width", width)
	return m


static func leaf() -> ShaderMaterial:
	var m := shader("leaf")
	m.set_shader_parameter("noise", tex("noise"))
	return m


static var _shade_mesh: PlaneMesh
## 足もとの陰の板（半径 1）。大きさは置く側の拡大で決める
static func shade_mesh(opacity: float) -> PlaneMesh:
	if _shade_mesh == null:
		_shade_mesh = PlaneMesh.new()
		_shade_mesh.size = Vector2(2, 2)
	var pm: PlaneMesh = _shade_mesh.duplicate()
	var m := shader("shade")
	m.set_shader_parameter("opacity", opacity)
	pm.material = m
	return pm


## HSL → 色（three.js の setHSL と同じ。Godot は HSV しか持たない）
static func hsl(h: float, s: float, l: float) -> Color:
	var v := l + s * minf(l, 1.0 - l)
	return Color.from_hsv(fposmod(h, 1.0), 0.0 if v <= 0.0 else 2.0 * (1.0 - l / v), v)


## 毛の材質（horse_model.gd）。base は glb の材質（粗さと色の元）
static func fur(col: Color, face: Texture2D, rough: float) -> ShaderMaterial:
	var m := shader("fur")
	m.set_shader_parameter("albedo", col)
	m.set_shader_parameter("noise", tex("noise"))
	m.set_shader_parameter("rough", rough)
	if face != null:
		m.set_shader_parameter("tex", face)
	return m
