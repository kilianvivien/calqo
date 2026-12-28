//! JSON-Schema-only mirrors of the webview MCP contract.
//!
//! Runtime payloads remain `serde_json::Value` and are validated by the Zod
//! source of truth in `src/editor/mcp/operationSchemas.ts`. These types exist so
//! `tools/list` describes operation and layer payloads instead of advertising
//! the old unconstrained `operations.items: true` schema.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct LayerCommon {
    /// Stable handle chosen by the agent; Calqo remaps collisions and returns `idMap`.
    pub id: String,
    pub name: String,
    /// Artboard-pixel position, origin at the top left.
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rotation: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opacity: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub visible: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub locked: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blend_mode: Option<BlendMode>,
    /// Non-destructive mask. Keep it separate from an image's own `mask`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layer_mask: Option<LayerMaskParam>,
    /// Pose in space: `{ tiltX, tiltY, pivotX?, pivotY?, perspective?, backface? }`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub space: Option<Value>,
    /// Inside a group: on its back, which makes the group a card.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub back: Option<bool>,
    /// How the layer reflows when its artboard is resized.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resize_hints: Option<ResizeHintsParam>,
    /// Optional shadow/blur object; see `calqo_get_guide` for advanced effects.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effects: Option<Value>,
    /// Optional editable sticker-outline object.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sticker: Option<Value>,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "kebab-case")]
pub enum BlendMode {
    Normal,
    Multiply,
    Screen,
    Overlay,
    Darken,
    Lighten,
    ColorDodge,
    ColorBurn,
    HardLight,
    SoftLight,
    Difference,
    Exclusion,
    Hue,
    Saturation,
    Color,
    Luminosity,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(
    tag = "kind",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
pub enum LayerMaskParam {
    Shape {
        shape: MaskShape,
        /// Corner radius in px, for `rounded`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        radius: Option<f64>,
        #[serde(flatten)]
        options: MaskOptions,
    },
    Linear {
        /// Degrees.
        angle: f64,
        #[serde(flatten)]
        options: MaskOptions,
    },
    Radial {
        /// Fraction of the larger side, 0.01 to 2.
        radius: f64,
        #[serde(flatten)]
        options: MaskOptions,
    },
    Brush {
        mask_strokes: Vec<MaskStrokeParam>,
        #[serde(flatten)]
        options: MaskOptions,
    },
    /// Clip to the alpha of a sibling layer. Clips cannot be chained.
    Clip {
        source_id: String,
        #[serde(flatten)]
        options: MaskOptions,
    },
}

#[derive(Deserialize, Serialize, JsonSchema)]
pub struct MaskOptions {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub disabled: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub invert: Option<bool>,
    /// Integer from 0 to 100.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub feather: Option<u32>,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum MaskShape {
    Rounded,
    Circle,
    Ellipse,
    Triangle,
    Star,
    Hexagon,
}

#[derive(Deserialize, Serialize, JsonSchema)]
pub struct MaskStrokeParam {
    pub mode: MaskStrokeMode,
    /// Brush size in px.
    pub size: f64,
    pub hardness: f64,
    pub opacity: f64,
    /// Flat x,y pairs from 0 to 1.
    pub points: Vec<f64>,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum MaskStrokeMode {
    Erase,
    Restore,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct ResizeHintsParam {
    pub horizontal: ResizeAnchor,
    pub vertical: ResizeAnchor,
    pub keep_aspect: bool,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum ResizeAnchor {
    Start,
    Center,
    End,
    Scale,
}

/// One cubic anchor. Positions are fractions of the layer box and handles are
/// relative to the anchor.
#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct PathSegmentParam {
    pub x: f64,
    pub y: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub in_x: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub in_y: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub out_x: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub out_y: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub smooth: Option<bool>,
    /// Starts a new contour.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub r#move: Option<bool>,
    /// Closes the contour on its last anchor.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub close: Option<bool>,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum LayerRole {
    Headline,
    Supporting,
    Photo,
    Logo,
    Button,
    Background,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum ThemeVariant {
    Light,
    Dark,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum FillRule {
    Nonzero,
    Evenodd,
}

/// Editable text effects. Sending this replaces all of them.
#[derive(Deserialize, Serialize, JsonSchema)]
pub struct TextEffectsParam {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill: Option<FillParam>,
    /// Up to 4 outlines behind the glyphs, innermost first.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub outlines: Option<Vec<TextOutlineParam>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub highlight: Option<TextHighlightParam>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shape: Option<TextShapeParam>,
}

#[derive(Deserialize, Serialize, JsonSchema)]
pub struct TextOutlineParam {
    pub color: String,
    pub width: f64,
}

#[derive(Deserialize, Serialize, JsonSchema)]
pub struct TextHighlightParam {
    pub color: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub padding: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub radius: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opacity: Option<f64>,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(
    tag = "kind",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
pub enum TextShapeParam {
    Arc {
        radius: f64,
        direction: ArcDirection,
    },
    Circle {
        radius: f64,
        direction: CircleDirection,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        start_angle: Option<f64>,
    },
    Path {
        segments: Vec<PathSegmentParam>,
    },
    Warp {
        preset: WarpPreset,
        /// From -1 to 1.
        bend: f64,
    },
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum ArcDirection {
    Up,
    Down,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum CircleDirection {
    Clockwise,
    Counterclockwise,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum WarpPreset {
    Arch,
    Bulge,
    Wave,
    Flag,
    Rise,
}

/// Photo adjustments. Sending this replaces all of them.
#[derive(Deserialize, Serialize, JsonSchema)]
pub struct ImageFiltersParam {
    /// -1 to 1, like `saturation`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub brightness: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub saturation: Option<f64>,
    /// -100 to 100.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub contrast: Option<f64>,
    /// 0 to 40.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blur: Option<f64>,
    /// -4 to 4 EV.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exposure: Option<f64>,
    /// -100 to 100, like the channels down to `clarity`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub temperature: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tint: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub highlights: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shadows: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub whites: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blacks: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vibrance: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clarity: Option<f64>,
    /// 0 to 100, like `vignette` and `grain`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sharpen: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vignette: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grain: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub curves: Option<CurvesParam>,
    /// Eight entries: red, orange, yellow, green, aqua, blue, purple, magenta.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hsl: Option<Vec<HslParam>>,
    /// A LUT the user already imported into this project.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lut: Option<LutParam>,
}

/// Five outputs (0 to 100) per channel, at 0, 25, 50, 75 and 100 percent.
#[derive(Deserialize, Serialize, JsonSchema)]
pub struct CurvesParam {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rgb: Option<Vec<f64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub r: Option<Vec<f64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub g: Option<Vec<f64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub b: Option<Vec<f64>>,
}

/// Each value from -100 to 100.
#[derive(Deserialize, Serialize, JsonSchema)]
pub struct HslParam {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hue: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub saturation: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lightness: Option<f64>,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct LutParam {
    pub asset_id: String,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(
    tag = "type",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
pub enum FillParam {
    Solid {
        color: String,
    },
    Linear {
        angle: f64,
        stops: Vec<GradientStop>,
    },
    Radial {
        stops: Vec<GradientStop>,
    },
    Pattern {
        pattern: PatternKind,
        color: String,
        background: String,
        scale: f64,
        angle: f64,
    },
    Image {
        asset_id: String,
        fit: ImageFit,
    },
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(
    tag = "type",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
pub enum BackgroundFillParam {
    Solid {
        color: String,
    },
    Linear {
        angle: f64,
        stops: Vec<GradientStop>,
    },
    Radial {
        stops: Vec<GradientStop>,
    },
    Image {
        asset_id: String,
        fit: ImageFit,
    },
}

#[derive(Deserialize, Serialize, JsonSchema)]
pub struct GradientStop {
    /// Position from 0 to 1.
    pub offset: f64,
    pub color: String,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "kebab-case")]
pub enum PatternKind {
    Dots,
    Grid,
    Hatch,
    CrossHatch,
    Checker,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct StrokeParam {
    pub color: String,
    pub width: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dash: Option<Vec<f64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style: Option<StrokePattern>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cap: Option<LineCap>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub join: Option<LineJoin>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dash_len: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gap: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub look: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alt_color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub intensity: Option<f64>,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum StrokePattern {
    Solid,
    Dashed,
    Dotted,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum LineCap {
    Butt,
    Round,
    Square,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum LineJoin {
    Miter,
    Round,
    Bevel,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct TextStyleParam {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_family: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_size: Option<f64>,
    /// Number (for example 700) or a CSS weight string.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_weight: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_style: Option<FontStyle>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_decoration: Option<TextDecoration>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub align: Option<TextAlign>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vertical_align: Option<VerticalAlign>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line_height: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub letter_spacing: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke: Option<StrokeParam>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shadow: Option<Value>,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum FontStyle {
    Normal,
    Italic,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum TextDecoration {
    None,
    Underline,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum TextAlign {
    Left,
    Center,
    Right,
    Justify,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum VerticalAlign {
    Top,
    Middle,
    Bottom,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(
    tag = "type",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
pub enum LayerParam {
    Text {
        #[serde(flatten)]
        common: LayerCommon,
        /// Copy keyed by locale, for example `{ "en": "Launch day" }`.
        text: BTreeMap<String, String>,
        style: TextStyleParam,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        auto_fit: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        text_effects: Option<TextEffectsParam>,
    },
    Shape {
        #[serde(flatten)]
        common: LayerCommon,
        shape: ShapeKind,
        /// Optional for line/arrow/freehand; Calqo supplies a transparent fill.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        fill: Option<FillParam>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        stroke: Option<StrokeParam>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        corner_radius: Option<f64>,
        /// Coordinates relative to the layer box, all within 0..w / 0..h.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        points: Option<Vec<f64>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        tension: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        arrow: Option<Value>,
        /// 2 to 20000 anchors, for `shape: "path"`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        path_segments: Option<Vec<PathSegmentParam>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        fill_rule: Option<FillRule>,
    },
    Image {
        #[serde(flatten)]
        common: LayerCommon,
        asset_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        fit: Option<ImageFit>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        crop: Option<Value>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        focal_point: Option<Value>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        mask: Option<Value>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        filters: Option<ImageFiltersParam>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        frame: Option<Value>,
    },
    Svg {
        #[serde(flatten)]
        common: LayerCommon,
        /// An SVG asset already in the project. To add new SVG markup, call
        /// calqo_insert_svg instead.
        asset_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        color: Option<String>,
    },
    List {
        #[serde(flatten)]
        common: LayerCommon,
        items: Vec<ListItemParam>,
        marker: ListMarkerParam,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        marker_gap: Option<f64>,
        style: TextStyleParam,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        auto_fit: Option<bool>,
    },
    /// A chart, progress bars, a counter or a countdown over a small table.
    Chart {
        #[serde(flatten)]
        common: LayerCommon,
        chart: ChartKindParam,
        data: ChartDataParam,
        /// {"style":"number"|"percent"|"currency"|"time","currency":"EUR","decimals":0,"compact":true,"prefix":"","suffix":""}
        #[serde(default, skip_serializing_if = "Option::is_none")]
        format: Option<Value>,
        /// Hex colors: one per column, or per row for parts of a whole.
        colors: Vec<String>,
        style: TextStyleParam,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        max: Option<f64>,
        /// Where a counter starts.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        from: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        show_values: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        show_labels: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        show_legend: Option<bool>,
    },
    Group {
        #[serde(flatten)]
        common: LayerCommon,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        expanded: Option<bool>,
        /// Blend children only with each other.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        isolated: Option<bool>,
        children: Vec<LayerParam>,
    },
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum ShapeKind {
    Rect,
    Ellipse,
    Line,
    Polygon,
    Arrow,
    Freehand,
    Path,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum ImageFit {
    Cover,
    Contain,
    Stretch,
}

#[derive(Deserialize, Serialize, JsonSchema)]
pub struct ListItemParam {
    pub id: String,
    pub text: BTreeMap<String, String>,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum ChartKindParam {
    Column,
    Bar,
    Line,
    Pie,
    Donut,
    Progress,
    Counter,
    Countdown,
}

#[derive(Deserialize, Serialize, JsonSchema)]
pub struct ChartDataParam {
    pub columns: Vec<ChartColumnParam>,
    pub rows: Vec<ChartRowParam>,
}

#[derive(Deserialize, Serialize, JsonSchema)]
pub struct ChartColumnParam {
    pub id: String,
    pub name: BTreeMap<String, String>,
}

#[derive(Deserialize, Serialize, JsonSchema)]
pub struct ChartRowParam {
    pub id: String,
    pub label: BTreeMap<String, String>,
    /// One value for each column.
    pub values: Vec<Option<f64>>,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct ListMarkerParam {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<MarkerKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub character: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<f64>,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum MarkerKind {
    Bullet,
    Dash,
    Arrow,
    None,
    Character,
    Asset,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct LayerPatchParam {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// What themes take the layer for. `null` goes back to automatic.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<LayerRole>,
    /// Animation themes leave the layer still.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub still: Option<bool>,
    /// Pose in space: `{ tiltX, tiltY, pivotX?, pivotY?, perspective?, backface? }`. `null` lays it flat.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub space: Option<Value>,
    /// Inside a group: on its back, which makes the group a card.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub back: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub x: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub y: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub w: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub h: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rotation: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opacity: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub visible: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub locked: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blend_mode: Option<BlendMode>,
    /// `null` removes the mask.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layer_mask: Option<LayerMaskParam>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resize_hints: Option<ResizeHintsParam>,
    /// Groups only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub isolated: Option<bool>,
    /// Images only. `null` resets the photo.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub filters: Option<ImageFiltersParam>,
    /// Text only. `null` removes the effects.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_effects: Option<TextEffectsParam>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path_segments: Option<Vec<PathSegmentParam>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill_rule: Option<FillRule>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<BTreeMap<String, String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style: Option<TextStyleParam>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill: Option<FillParam>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke: Option<StrokeParam>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub corner_radius: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub points: Option<Vec<f64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tension: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fit: Option<ImageFit>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub items: Option<Vec<ListItemParam>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub marker: Option<ListMarkerParam>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub marker_gap: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chart: Option<ChartKindParam>,
    /// The whole table of a chart, with the ids it has.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data: Option<ChartDataParam>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub format: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub colors: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub show_values: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub show_labels: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub show_legend: Option<bool>,
    /// Nullable advanced effects/sticker objects are detailed in the guide.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effects: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sticker: Option<Value>,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(tag = "type", rename_all_fields = "camelCase")]
pub enum McpOperationParam {
    #[serde(rename = "addLayer")]
    AddLayer {
        layer: LayerParam,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        index: Option<u32>,
    },
    #[serde(rename = "updateLayer")]
    UpdateLayer {
        layer_id: String,
        patch: LayerPatchParam,
    },
    #[serde(rename = "deleteLayers")]
    DeleteLayers { layer_ids: Vec<String> },
    #[serde(rename = "reorderLayer")]
    ReorderLayer { layer_id: String, to_index: u32 },
    #[serde(rename = "groupLayers")]
    GroupLayers {
        layer_ids: Vec<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        name: Option<String>,
    },
    #[serde(rename = "ungroupLayer")]
    UngroupLayer { layer_id: String },
    #[serde(rename = "addArtboard")]
    AddArtboard {
        preset: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        name: Option<String>,
    },
    /// Copy an artboard to other formats, reflowing its layers.
    #[serde(rename = "resizeArtboard")]
    ResizeArtboard {
        presets: Vec<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        artboard_id: Option<String>,
    },
    /// Group same-size artboards into a carousel; `null` ungroups them.
    #[serde(rename = "setCarousel")]
    SetCarousel {
        artboard_ids: Vec<String>,
        carousel: Option<CarouselParam>,
    },
    /// Restyle every artboard, or `artboardIds`, with a built-in design theme:
    /// minimal, editorial, bold, pastel, neon, retro, brutalist, luxe, organic,
    /// tech, playful, institutional, sport, food, festival or handmade.
    #[serde(rename = "applyTheme")]
    ApplyTheme {
        theme: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        variant: Option<ThemeVariant>,
        /// Another arrangement of the theme's own colors.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        shuffle: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        artboard_ids: Option<Vec<String>>,
    },
    /// Animate by layer role. The guide lists the themes.
    #[serde(rename = "applyMotionTheme")]
    ApplyMotionTheme {
        theme: String,
        /// % of the theme's own durations, 40-250.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pace: Option<f64>,
        /// % of the theme's own movement, 30-200.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        intensity: Option<f64>,
        /// Replace motion set by hand. Ask the user first.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        replace_custom: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        artboard_ids: Option<Vec<String>>,
    },
    #[serde(rename = "setActiveArtboard")]
    SetActiveArtboard { artboard_id: String },
    #[serde(rename = "setArtboardBackground")]
    SetArtboardBackground {
        background: BackgroundFillParam,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        artboard_id: Option<String>,
    },
    #[serde(rename = "addContentLocale")]
    AddContentLocale {
        locale: String,
        /// Optionally seed missing text/list values from this locale.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        copy_from: Option<String>,
    },
    #[serde(rename = "setActiveContentLocale")]
    SetActiveContentLocale { locale: String },
    #[serde(rename = "setLayerPreset")]
    SetLayerPreset {
        layer_id: String,
        slot: PresetSlotParam,
        /// `{ kind, duration, delay, easing?, direction?, distance?, split?, strength? }`, or `null`.
        /// `easing` takes the same values as in `setLayerMotionKeyframe`.
        preset: Option<Value>,
    },
    #[serde(rename = "setLayerCustomWindows")]
    SetLayerCustomWindows {
        layer_id: String,
        windows: Vec<BTreeMap<String, Value>>,
    },
    #[serde(rename = "setLayerMotionKeyframe")]
    SetLayerMotionKeyframe {
        layer_id: String,
        time_ms: f64,
        /// Any of dx, dy, scaleX, scaleY, rotation and opacity.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pose: Option<BTreeMap<String, f64>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        easing: Option<EasingParam>,
    },
    #[serde(rename = "deleteLayerMotionKeyframe")]
    DeleteLayerMotionKeyframe { layer_id: String, time_ms: f64 },
    #[serde(rename = "setLayerPropertyKeyframe")]
    SetLayerPropertyKeyframe {
        layer_id: String,
        /// Such as color, stroke-color, gradient, draw, corner-radius, path,
        /// letter-spacing, blur, tiltX, tiltY, depth, mask-size or photo-brightness. The guide lists all.
        prop: String,
        time_ms: f64,
        /// A number, a hex color, a gradient fill or path segments. Omit to hold.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        value: Option<Value>,
        /// For `path`: `{ shape }` (rect, ellipse, triangle, hexagon, star) or `{ layerId }`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        morph_to: Option<BTreeMap<String, String>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        easing: Option<EasingParam>,
    },
    #[serde(rename = "deleteLayerPropertyKeyframe")]
    DeleteLayerPropertyKeyframe {
        layer_id: String,
        prop: String,
        time_ms: f64,
    },
    #[serde(rename = "removeLayerPropertyTrack")]
    RemoveLayerPropertyTrack { layer_id: String, prop: String },
    #[serde(rename = "clearLayerAnimation")]
    ClearLayerAnimation { layer_id: String },
    /// Moves the camera during the scene, or keeps it still with `null`.
    #[serde(rename = "setCamera")]
    SetCamera {
        /// `{ from, to, easing?, back?, lens? }`. Poses take x, y, z, tiltX and tiltY.
        camera: Option<Value>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        artboard_id: Option<String>,
    },
    /// px in front of the board, or behind it when negative.
    #[serde(rename = "setLayerDistance")]
    SetLayerDistance { layer_id: String, distance: f64 },
    #[serde(rename = "setSceneDuration")]
    SetSceneDuration {
        duration_ms: f64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        artboard_id: Option<String>,
    },
    /// 24, 30 or 60.
    #[serde(rename = "setClipFps")]
    SetClipFps { fps: u32 },
    #[serde(rename = "setClipScenes")]
    SetClipScenes { scenes: Vec<SceneParam> },
    #[serde(rename = "reorderScene")]
    ReorderScene { from: u32, to: u32 },
    #[serde(rename = "setSceneTransition")]
    SetSceneTransition {
        index: u32,
        transition: SceneTransition,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        transition_duration_ms: Option<f64>,
    },
}

#[derive(Deserialize, Serialize, JsonSchema)]
pub struct CarouselParam {
    /// Stretch the first page's background across all pages.
    pub continuous: bool,
    /// Show the safe margin while editing.
    pub safe: bool,
}

/// `linear`, `ease-in`, `ease-out`, `ease-in-out`, `overshoot`, `bounce`, or a
/// custom curve, spring or steps.
#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(untagged)]
pub enum EasingParam {
    Name(String),
    Custom(CustomEasingParam),
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum CustomEasingParam {
    /// The handles of a CSS `cubic-bezier()`: x in 0–1, y in -1–2.
    Bezier { x1: f64, y1: f64, x2: f64, y2: f64 },
    /// `bounce` goes from 0 (no overshoot) to 0.8.
    Spring { bounce: f64 },
    /// Moves in `count` jumps, from 2 to 24.
    Steps { count: u32 },
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum PresetSlotParam {
    Enter,
    Emphasis,
    Exit,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SceneParam {
    pub artboard_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transition: Option<SceneTransition>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transition_duration_ms: Option<f64>,
}

#[derive(Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum SceneTransition {
    Cut,
    Fade,
    Slide,
    Flip,
    Cube,
    Stack,
    Match,
}
