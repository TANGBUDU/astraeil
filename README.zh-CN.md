# Astraeil

[English](README.md) · **简体中文**

**在浏览器里用摄像头驱动虚拟形象，说普通话、日语、英语都能实时跟口型。**

[打开面捕](https://tangbudu.github.io/astraeil/?lang=zh) · [从第 26 秒看口型特写](https://tangbudu.github.io/astraeil/demo/?lang=zh&t=26) · [看完整演示](https://tangbudu.github.io/astraeil/demo/?lang=zh) · [制作自己的角色](docs/make-your-own-character.zh-CN.md)

GitHub 打不开时，用[国内镜像（AtomGit）](https://atomgit.com/astraeil/astraeil)。

我想试试，能不能变成画里的人去开视频会。最费工夫的地方，是让她在我闭嘴的时候也闭嘴。

试着用差不多的音量先说“呜”，再说“咿”。你会看到她先拢圆嘴唇，再把嘴角拉开。摄像头看你的嘴张多大，麦克风帮她分辨元音。你合上嘴，哪怕旁边还有人说话，她也会跟着合上嘴。画面和声音都在本机处理。

![左边是一段真人说话的视频，右边是跟着她动的 Astraeil](docs/media/hero.webp)

<sub>左侧节选自 Wikitongues 的[《Emily speaking Norwegian》](https://commons.wikimedia.org/wiki/File:WIKITONGUES-_Emily_speaking_Norwegian.webm)，按 [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) 使用，画面有裁剪和缩放。右侧是同一段录像逐帧驱动的 Astraeil。</sub>

## 口型跟得有多准？

在一段 127 秒的普通话录像回放里，角色嘴巴的开合幅度与面捕测到的上下唇距离，相关系数为 **0.93**。另一组测试中，真人始终合唇，背景人声分别用三档音量播放。每档测了 **629 帧，角色误张嘴 0 帧**。

开合跟得上，具体元音的嘴形还会有偏差。用 356 个普通话音节测试，仅看角色的嘴形区分开口、圆唇和展唇，平衡准确率为 60.8%。实时效果还受光线和摄像头帧率影响。[查看测法、结果和局限](docs/benchmarks.zh-CN.md)

## 先试这几件事

- **一句话里换种语言。** “口型语言”默认选中“中日英混说”，也可以单独指定普通话、日语或英语。
- **转一下头，再停住。** 头发、耳坠和丝带会多晃一下。绑定脚本从这张立绘里找出了 25 条骨骼链，共 100 节骨骼。
- **按 `R` 掉眼泪，再按一次收回去。** 接着按 `9`，瞧她得意的。面板里有 14 个表情和 5 种漫画符号，前 10 个表情用数字键，符号用 `Q W E R T`。
- **让她替你出镜。** 选半身或特写，换成绿幕或透明背景，再[接入 OBS 虚拟摄像机](#接-obs用在会议软件里)。网页里也能直接录制。

![其中十个表情](docs/media/expressions.jpg)

<img src="docs/media/physics.webp" width="360" alt="风吹头发和薄纱，随后是同一段动作的网格和骨骼链">

## 跑起来

```
git clone https://github.com/TANGBUDU/astraeil
cd astraeil
python tools/serve.py
```

连不上 GitHub 就把第一行换成 `git clone https://atomgit.com/astraeil/astraeil`。

Windows 上也可以双击 `start.bat`。本地服务器需要 Python 3.8 或更高版本，无须安装额外的包。也可以用其他静态服务器托管 `web/`。

1. 打开[中文界面](http://127.0.0.1:8765/?lang=zh)或 [English](http://127.0.0.1:8765/?lang=en)。想先看看效果，可以直接看[本机演示视频](http://127.0.0.1:8765/demo/?lang=zh)，英文旁白，中英文字幕可切换，无需打开摄像头。
2. 点 **开始捕捉**，允许使用摄像头和麦克风。校准时放松表情、自然合唇，看着屏幕约一秒。
3. 如果手头有录像，展开 **幅度和平滑**，选 **用一段视频代替摄像头**。

面板顶部的 **English / 中文** 可以随时切换界面，面捕会继续运行。第一次打开时跟随浏览器语言，之后会记住你在这台设备上的选择。链接里指定的 `lang` 优先。

**口型语言** 单独控制语音模型，可以选普通话、日语、英语，也能用默认的“中日英混说”。想用英文界面说普通话，可以打开[这个组合](http://127.0.0.1:8765/?lang=en&lipLang=zh)。

## 地址栏参数

| 参数 | 作用 |
|---|---|
| `?lang=en`、`zh` | 界面语言 |
| `?live=1` | 打开页面就开始捕捉 |
| `?clean=1` | 只留角色，不显示面板 |
| `?frame=full`、`bust`、`face` | 全身、半身、特写 |
| `?bg=terrace`、`observatory`、`meadow` | 三张场景背景 |
| `?bg=bg-green`、`bg-none`、`bg-dark`、`bg-light` | 绿幕、透明、纯色 |
| `?lipLang=auto`、`zh`、`ja`、`en` | 口型语言 |
| `?lips=14` | 用回早先的口型逻辑：嘴形看你嘴唇的宽度 |
| `?mirror=0` | 不镜像 |
| `?mic=0` | 只用摄像头 |
| `?delegate=CPU` | 人脸识别不用显卡 |
| `?mdir=/__work/<名字>/model/` | 加载你自己生成的模型（见下） |

多个参数用 `&` 连起来：`?live=1&clean=1&frame=bust`。

## 接 OBS、用在会议软件里

1. 启动本地服务器（`python tools/serve.py`）。
2. 启动 OBS 时加上 `--enable-media-stream --use-fake-ui-for-media-stream`，浏览器源才能用摄像头和麦克风。
3. 添加“浏览器”源，1280 × 720，地址填 `http://127.0.0.1:8765/?live=1&clean=1&frame=bust`。要透明背景就再加 `&bg=bg-none`。
4. 点“启动虚拟摄像机”，在会议软件里选“OBS Virtual Camera”。

## 做自己的角色

[docs/make-your-own-character.zh-CN.md](docs/make-your-own-character.zh-CN.md) 介绍了整条流程，附有英文提示词原文的链接。画一张母图，让图像模型拆成图层、重画口型和闭眼，再跑一个脚本裁贴片、找骨骼链、写出模型。目前只在一个角色上完整跑过，换角色要做些调整。

做出来的是本项目自己的格式，导不进 Live2D Cubism 和 VTube Studio。

## 原理

```
摄像头 ──► MediaPipe Face Landmarker（在 worker 里）──► 头部姿态 + 52 个表情分数
       ──► 减去你放松时的脸 ──► One Euro 滤波 ──► 绑定参数
麦克风 ──► 每 16 毫秒 40 个梅尔频带 ──► 13 类口型网络 ──► 圆唇 / 展唇
绑定参数 ──► 在 CPU 上移动网格（伪 3D 的头、眼睑、每帧重画的嘴）
         ──► 头发和布料的摆锤链 ──► WebGL2
```

详见[实现原理](docs/how-it-works.zh-CN.md)和[口型测试](docs/benchmarks.zh-CN.md)。

## 做不到的

- 开着摄像头时，嘴张多大只看你的嘴唇，训练的网络只决定圆还是扁。说话时嘴唇动得少，她的嘴也动得少。
- 转头是伪 3D：约 ±16° 以内自然，没有侧脸的画。
- 身体只有摆动和呼吸，一只手腕会转。手臂和手不跟着你动。
- 只有一个角色。生成脚本里还有两条针对她的颜色规则。
- 角色立绘和口型权重不可商用，代码是 MIT。见下。

## 授权和致谢

代码：[MIT](LICENSE)。角色、背景、口型权重：CC BY-NC 4.0。人脸识别：MediaPipe（Apache-2.0）。
口型权重为什么不可商用、完整的致谢名单，见 [授权和素材出处](LICENSES.zh-CN.md)。

本项目与 Live2D Inc. 无关，没有使用 Live2D Cubism SDK 及其文件格式。
