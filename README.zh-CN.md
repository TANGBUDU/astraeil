# Astraeil

[English](README.md)

一张 AI 立绘，用脚本拆层、绑定，在浏览器里跟着你的脸动。

摄像头带动她的头、眼睛、眉毛和嘴，麦克风听出你在发哪个元音。全部在网页里完成：不用 Live2D 运行库，不用游戏引擎，不用安装，画面和声音不离开这个页面。

![左边是一段真人说话的视频，右边是跟着她动的 Astraeil](docs/media/hero.webp)

<sub>左：Wikitongues《Emily speaking Norwegian》（CC BY 3.0），有裁剪。右：本仓库的网页，用这段视频代替摄像头。</sub>

**在线试用：** <https://tangbudu.github.io/astraeil/>（需要摄像头，手机也能用）

## 能做什么

- **嘴跟着你的嘴。** 张多大看你的嘴唇；一个用普通话、日语、英语语音训练的小网络听麦克风，按元音把嘴唇收圆或展平。
- **闭着嘴就不动。** 旁边有人说话、开着电视、放着音乐，她的嘴都不动：测试的 629 帧里 0 帧张开（[怎么测的](docs/benchmarks.md)）。
- **表情跟着脸走。** 眨眼、眼神、微笑、皱眉、单边挑眉、瞪眼、大笑时眯成弯弯的眼。另有 14 个表情按钮，其中 10 个在数字键上；`Q` `W` `E` `R` `T` 加漫画符号：怒筋、汗、黑线、眼泪、脸红。
- **头发、发带、耳坠、薄纱会摆。** 25 条骨骼链、100 节骨骼，由生成脚本自己从图层里找出来。
- **可以直接拿去直播。** 半身和特写取景、绿幕或透明背景、录制按钮，下面有接 OBS 的做法。
- **手边没有摄像头？** 可以用一段视频代替。

![其中十个表情](docs/media/expressions.jpg)

<img src="docs/media/physics.webp" width="360" alt="风吹头发和薄纱，随后是同一段动作的网格和骨骼链">

## 跑起来

```
git clone https://github.com/TANGBUDU/astraeil
cd astraeil
python tools/serve.py
```

打开 <http://127.0.0.1:8765/>，点 **开始捕捉**，允许使用摄像头和麦克风。校准时放松表情、自然合唇，看着屏幕约一秒。

Windows 上双击 `start.bat` 也一样。只需要 Python 3.8 以上，不用装任何包；随便哪个静态文件服务器指向 `web/` 也能用。在 Windows 的 Chrome 和 iPhone 上测试过。

## 地址栏参数

| 参数 | 作用 |
|---|---|
| `?live=1` | 打开页面就开始捕捉 |
| `?clean=1` | 只留角色，不显示面板 |
| `?frame=full`、`bust`、`face` | 全身、半身、特写 |
| `?bg=terrace`、`observatory`、`meadow` | 三张手绘背景 |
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

[docs/make-your-own-character.zh-CN.md](docs/make-your-own-character.zh-CN.md) 写了整条流程和全部提示词：画一张母图，让图像模型拆成图层、重画口型和闭眼，再跑一个脚本裁贴片、找骨骼链、写出模型。目前只在一个角色上完整跑过，换角色要做些调整。

做出来的是本项目自己的格式，导不进 Live2D Cubism 和 VTube Studio。

## 原理

```
摄像头 ──► MediaPipe Face Landmarker（在 worker 里）──► 头部姿态 + 52 个表情分数
       ──► 减去你放松时的脸 ──► One Euro 滤波 ──► 绑定参数
麦克风 ──► 每 16 毫秒 40 个梅尔频带 ──► 13 类口型网络 ──► 圆唇 / 展唇
绑定参数 ──► 在 CPU 上移动网格（伪 3D 的头、眼睑、每帧重画的嘴）
         ──► 头发和布料的摆锤链 ──► WebGL2
```

细节见 [docs/how-it-works.md](docs/how-it-works.md)，数字和测法见 [docs/benchmarks.md](docs/benchmarks.md)（英文）。

## 做不到的

- 界面目前只有中文。
- 开着摄像头时，嘴张多大只看你的嘴唇，训练的网络只决定圆还是扁。说话时嘴唇动得少，她的嘴也动得少。
- 转头是伪 3D：约 ±16° 以内自然，没有侧脸的画。
- 身体只有摆动和呼吸，一只手腕会转。手臂和手不跟着你动。
- 只有一个角色。生成脚本里还有两条针对她的颜色规则。
- 角色立绘和口型权重不可商用，代码是 MIT。见下。

## 授权和致谢

代码：[MIT](LICENSE)。角色、背景、口型权重：CC BY-NC 4.0。人脸识别：MediaPipe（Apache-2.0）。
口型权重为什么不可商用、完整的致谢名单，见 [LICENSES.md](LICENSES.md)。

本项目与 Live2D Inc. 无关，没有使用 Live2D Cubism SDK 及其文件格式。
