/* Display strings only. Rig identifiers and the lip-language setting never change. */
(() => {
'use strict';
const en = {
  "移动鼠标让她看过来 · 单击跳跃 · 滚轮缩放 · 右键拖动画面 · 双击复位": "Move to guide her gaze · Click to jump · Scroll to zoom · Right-drag to pan · Double-click to reset",
  "拖动引导视线 · 轻点跳跃 · 双指缩放": "Drag to guide her gaze · Tap to jump · Pinch to zoom",
  "看演示（52 秒）": "52s demo",
  "口型特写": "Lip sync",
  "摄像头驱动": "Face tracking",
  "开始捕捉": "Start capture",
  "重新校准": "Recalibrate",
  "镜像": "Mirror",
  "麦克风辅助口型": "Mic lip sync",
  "显示摄像头画面": "Show camera",
  "大笑时眯眼": "Smile with eyes",
  "口型语言": "Lip-sync language",
  "中日英混说": "Auto (ZH / JA / EN)",
  "中文（普通话）": "Mandarin",
  "日语（日本語）": "Japanese",
  "英语（English）": "English",
  "幅度和平滑": "Sensitivity and smoothing",
  "用一段视频代替摄像头": "Use a video instead of the camera",
  "画面": "Framing",
  "只留角色（全屏）": "Full screen",
  "录制": "Record",
  "背景": "Background",
  "月夜露台": "Moonlit terrace",
  "星象书房": "Observatory",
  "黄昏花海": "Meadow at dusk",
  "深色": "Dark",
  "浅色": "Light",
  "棋盘格": "Checkerboard",
  "绿幕(直播抠像)": "Green screen",
  "透明(OBS 叠加)": "Transparent (OBS)",
  "表情": "Expressions",
  "(键盘 1–0)": "(keys 1–0)",
  "符号": "Effects",
  "(键盘 Q W E R T)": "(keys Q W E R T)",
  "动作": "Motions",
  "开关": "Options",
  "参数": "Rig controls",
  "全部复位": "Reset all",
  "面板": "Panel",
  "退出全屏": "Exit full screen",
  "头 X (左右转)": "Head turn (X)",
  "头 Y (抬头/低头)": "Head pitch (Y)",
  "头 Z (歪头)": "Head tilt (Z)",
  "左眼 开闭 (画面左)": "Left eye (screen left)",
  "右眼 开闭 (画面右)": "Right eye (screen right)",
  "笑眼 (闭眼变成 ^ 形)": "Smiling eyes",
  "瞪眼": "Eyes wide",
  "眼睑斜度 (+凶 / -垂)": "Eyelid tilt (+ fierce / − droopy)",
  "瞳孔大小": "Pupil size",
  "视线 X": "Gaze X",
  "视线 Y": "Gaze Y",
  "眉 高低": "Brow height",
  "眉 角度 (+生气 / -困扰)": "Brow angle (+ angry / − worried)",
  "眉 往中间皱": "Brow furrow",
  "单边挑眉 (+左眉 / -右眉)": "Raised brow (+ left / − right)",
  "嘴 张开 (闭→半开→张开)": "Mouth opening",
  "嘴 笑 (张开时变成大笑)": "Smile",
  "嘴 圆 (小开 u / 大开 o)": "Round lips (oo / oh)",
  "嘴 扁 (小开 i / 大开 e)": "Wide lips (ee / eh)",
  "嘴角 下撇": "Frown",
  "脸红": "Blush",
  "符号 怒筋": "Effect · Anger",
  "符号 汗": "Effect · Sweat",
  "符号 黑线": "Effect · Gloom",
  "符号 眼泪": "Effect · Tears",
  "身体 X (重心)": "Body shift (X)",
  "身体 Z (倾斜)": "Body tilt (Z)",
  "呼吸幅度": "Breathing",
  "头发/丝带/耳坠 摆动强度": "Hair, ribbon and earrings",
  "薄纱 摆动强度": "Sheer fabric sway",
  "胸部摇动强度": "Chest motion",
  "风": "Wind",
  "待机动作幅度": "Idle motion strength",
  "界面语言": "Interface language",
  "麦克风音量": "Microphone level",
  "嘴唇控制开合，麦克风辅助判断圆唇、展唇": "Your lips control the opening. The mic helps distinguish rounded and spread vowels.",
  "摄像头": "Camera",
  "麦克风": "Microphone",
  "场景": "Scenes",
  "预览底色": "Plain backgrounds",
  "全身": "Full body",
  "半身": "Bust",
  "特写": "Close-up",
  "通常": "Neutral",
  "开心": "Happy",
  "生气": "Angry",
  "难过": "Sad",
  "惊讶": "Surprised",
  "害羞": "Shy",
  "哭": "Crying",
  "嫌弃": "Disgusted",
  "得意": "Smug",
  "震惊": "Shocked",
  "尴尬": "Awkward",
  "俏皮": "Playful",
  "温柔": "Gentle",
  "睡着": "Asleep",
  "怒筋": "Anger",
  "汗": "Sweat",
  "黑线": "Gloom",
  "眼泪": "Tears",
  "点头": "Nod",
  "歪头": "Tilt",
  "说话": "Talk",
  "微风": "Breeze",
  "跳一下": "Jump",
  "自动演示": "Auto demo",
  "自动眨眼": "Auto blink",
  "待机动作": "Idle motion",
  "鼠标跟随": "Follow pointer",
  "刘海阴影": "Hair shadow",
  "显示网格": "Show mesh",
  "显示骨骼链": "Show bones",
  "键盘 {key}": "Shortcut {key}",
  "{layers} 层 · {vertices} 顶点 · {chains} 条骨骼链": "{layers} layers · {vertices} vertices · {chains} bone chains",
  "加载中…": "Loading…",
  "背景加载失败，已切回深色": "Couldn’t load the background. Switched to dark.",
  "头部幅度": "Head movement",
  "眼神幅度": "Gaze range",
  "嘴的灵敏度": "Mouth sensitivity",
  "口型防抖": "Lip stabilization",
  "头部和表情平滑": "Head and expression smoothing",
  "越高越稳，快速说话时也会稍慢。默认 0.70": "Higher values reduce jitter but may lag during fast speech. Default 0.70.",
  "摄像头：": "Camera · ",
  "麦克风：": "Mic · ",
  "只说一种语言时可选对应语言": "Choose a language if you’ll be speaking just one.",
  "请先打开「麦克风辅助口型」": "Enable mic lip sync first.",
  "启动中…": "Starting…",
  "停止捕捉": "Stop capture",
  "停止录制": "Stop recording",
  "点“开始捕捉”并允许使用摄像头。画面只在本机处理，不上传。": "Choose Start capture and allow camera access. Tracking runs on this device.",
  "这个页面缺少人脸识别模型（vendor/mediapipe），用不了摄像头驱动。": "Face tracking needs the missing model in vendor/mediapipe.",
  "麦克风已断开，口型暂时只看摄像头": "Mic disconnected. Using camera only.",
  "这个地址不是 https，浏览器不给用摄像头。": "Open this page over HTTPS or on localhost to use your camera.",
  "摄像头没有被允许。请在浏览器地址栏里允许摄像头后再点一次（页面要是 https 或本机地址）。": "Allow camera access in your browser’s site settings, then try again.",
  "没有找到摄像头。": "No camera found.",
  "摄像头被别的程序占用了，关掉那个程序再试。": "Close other apps that may be using the camera and try again.",
  "启动失败：": "Couldn’t start capture. ",
  "麦克风没开（口型只看摄像头）": "Mic unavailable. Using camera only.",
  "正在加载人脸模型（第一次要下载约 8 MB）…": "Loading face model (about 8 MB on first use)…",
  "这个浏览器不支持摄像头。": "This browser doesn’t support camera capture.",
  "摄像头断开了，再点一次“开始捕捉”。": "Camera disconnected. Select Start capture to reconnect.",
  "这个视频打不开": "Couldn’t open this video.",
  "这个麦克风打不开": "Couldn’t open this microphone.",
  "人脸识别在这个浏览器里跑不起来：": "Face tracking failed in this browser. ",
  "人脸模型加载失败：": "Couldn’t load the face model. ",
  "没在捕捉": "Capture off",
  "跟随中": "Tracking",
  "摄像头每秒 {fps} 张": "{fps} fps",
  "识别一次 {ms} 毫秒": "{ms} ms per detection",
  "校准中，请自然合唇，看着屏幕约一秒…": "Calibrating… Relax your lips, close your mouth and look at the screen for a second.",
  "没看到脸：画面几乎全黑（镜头被挡住了，或者太暗）": "No face detected. Check the lens and lighting.",
  "没看到脸": "No face detected",
  "光线暗：已把曝光调短，保持每秒 30 张": "Low light. Shortened exposure for 30 fps.",
  "光线暗时摄像头会变慢，脸前补点光更跟手": "Low light can slow the camera. Try lighting your face from the front.",
  "普通话": "Mandarin",
  "日语": "Japanese",
  "英语": "English",
  "{language}口型": "{language} lip sync",
  "语音模型不可用，暂用音量和面捕": "Voice model unavailable. Using volume and face tracking.",
  "图片加载失败: ": "Couldn’t load image ",
  "图片解码失败: ": "Couldn’t decode image ",
  "加载失败: ": "Couldn’t load ",
  "这个浏览器不支持 WebGL2": "This browser doesn’t support WebGL2.",
  "绑定数据和网格对不上: ": "Rig and mesh differ for ",
  "保存失败 ": "Couldn’t save frame ",
  "一张立绘 → Nano Banana 3 免费拆成 10 层 + 6 张表情图": "Nano Banana 3 separates the drawing into layers.",
  "转头：整个头带位移，五官 / 刘海 / 后发按深度错开": "As she turns, her hair and features shift at different depths.",
  "表情：闭眼是画好的形状，嘴按原画的八个嘴型连续变形": "Drawn eyelids and eight mouth shapes drive her expressions.",
  "表情：嘴型和闭眼是画好的形状，不靠拉扯网格": "Separate drawings for the eyes and mouth.",
  "说话：同一张嘴连续变形，张多大、圆扁笑都是连续的": "Her lips open, round, spread and smile as she speaks.",
  "说话：闭 / 半开 / 张开 / 圆嘴，手绘口型切换": "The mouth switches between four drawings.",
  "跳一下：整个人刚体起落，不压扁、不拉长": "Her whole body moves together when she jumps.",
  "风：每缕头发、丝带、薄纱各是一条骨骼链": "Hair, ribbons and fabric swing on separate chains.",
  "同一套绑定：网格 + 骨骼链": "The mesh and bones behind the motion."
};

const KEY = 'astraeil.uiLanguage';
function normalize(value) {
  return /^(zh|en)(?:-|$)/i.test(value || '') ? value.slice(0, 2).toLowerCase() : '';
}
let saved;
try { saved = localStorage.getItem(KEY); } catch { /* storage can be blocked */ }
let language = normalize(new URLSearchParams(location.search).get('lang')) ||
  normalize(saved) || normalize(navigator.language) || 'en';

function translate(source, vars) {
  const s = language === 'en' && Object.hasOwn(en, source) ? en[source] : source;
  return vars ? s.replace(/\{(\w+)\}/g, (_, key) => vars[key]) : s;
}
// Keep the browser or device error intact after the translated prefix.
function problem(message) {
  const cut = message.indexOf('：') + 1;
  return cut && !Object.hasOwn(en, message)
    ? translate(message.slice(0, cut)) + translate(message.slice(cut)) : translate(message);
}

const updates = [];
function onChange(update) { updates.push(update); }
function bind(el, source, property = 'textContent', vars) {
  const update = () => { el[property] = translate(source, vars); };
  update();
  onChange(update);
}

// Bind the original text nodes once, before the app creates sliders and live counters.
// Replacing the panel itself would reset the video input, focus and selected options.
const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
while (walker.nextNode()) {
  const node = walker.currentNode;
  const key = node.data.trim();
  if (!Object.hasOwn(en, key)) continue;
  const original = node.data;
  onChange(() => { node.data = original.replace(key, () => translate(key)); });
}
for (const el of document.querySelectorAll('[title], [aria-label], optgroup[label]')) {
  for (const attr of ['title', 'aria-label', 'label']) {
    const key = el.getAttribute(attr);
    if (key && Object.hasOwn(en, key)) onChange(() => el.setAttribute(attr, translate(key)));
  }
}
const buttons = document.querySelectorAll('#ui-language [data-lang]');
const description = document.querySelector('meta[name="description"]');
const titleZH = document.title, descriptionZH = description.content;
function render() {
  document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en';
  document.getElementById('demo-link').href = 'demo/?lang=' + language;
  document.getElementById('lip-link').href = 'demo/?lang=' + language + '&t=26';
  document.title = language === 'zh' ? titleZH : 'Astraeil · A 2D webcam avatar';
  description.content = language === 'zh' ? descriptionZH :
    'A 2D webcam avatar with real-time lip sync for Mandarin, Japanese and English. Face tracking runs in your browser.';
  for (const button of buttons) button.setAttribute('aria-pressed', String(language === button.dataset.lang));
  for (const update of updates) update();
}
for (const button of buttons) button.addEventListener('click', () => {
  language = button.dataset.lang;
  try { localStorage.setItem(KEY, language); } catch { /* the switch still works */ }
  const url = new URL(location.href);
  if (url.searchParams.has('lang')) {
    url.searchParams.set('lang', language);
    history.replaceState(history.state, '', url);
  }
  render();
});
window.AstraeilUI = { translate, problem, bind, onChange };
render();
})();
