# 授权和素材出处

[English](LICENSES.md) · [返回项目首页](README.zh-CN.md)

| 内容 | 位置 | 授权 |
|---|---|---|
| 项目代码 | 源码 | [MIT](LICENSE) |
| Astraeil 的图层、纹理、模型数据与图片 | `web/model/`、`web/og.jpg`、`docs/media/`、`examples/astraeil/`、`web/demo/` 中的角色美术 | [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/) |
| 背景 | `web/backgrounds/` | [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/) |
| 口型权重 | `web/voice_multi.json` | [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/) |
| Google MediaPipe Face Landmarker 的程序和模型 | `web/vendor/mediapipe/` | [Apache-2.0](web/vendor/mediapipe/LICENSE) |
| 参考 HeadAudio 的滤波、窗函数、FFT 和梅尔滤波器组 | `web/voice-front.js` 的部分代码 | MIT，© 2025 Mika Suominen，声明见源文件 |

## 角色、背景与口型权重

Astraeil 和三张背景使用项目自己的提示词，通过 Nano Banana 3 生成，再由本项目的工具裁剪、测量和绑定。[制作流程](docs/make-your-own-character.zh-CN.md)附有提示词原文的链接。在项目拥有的权利范围内，这些美术素材按 CC BY-NC 4.0 提供，使用时需署名并遵守非商业用途限制。

口型网络使用公开录音训练。普通话音节的时间标记用过 torchaudio 的 `MMS_FA`，它的权重采用 CC BY-NC 4.0。这个授权对下游模型的影响仍有不确定性，因此项目选择按非商业条款提供现有口型权重。商用项目可以按 MIT 使用代码，自备角色、背景和口型权重。

## 训练数据和工具

口型权重文件只含参数。训练录音和转写文本不随项目分发。完整清单见[语音素材致谢](web/voice-credits.txt)。

- Google FLEURS 的普通话、日语、美式英语部分采用 CC BY 4.0。
- LibriSpeech 和 Montreal Forced Aligner 音素对齐结果采用 CC BY 4.0。
- 日语读音使用 `pyopenjtalk-plus`，时间标注使用 `prj-beatrice/japanese-hubert-base-phoneme-ctc-v2`（Apache-2.0）。
- 普通话时间标注使用 torchaudio `MMS_FA`（CC BY-NC 4.0）。

## 演示片段

首页动图左侧和[演示视频](web/demo/Astraeil.mp4)第 16 至 32 秒的真人片段来自 Wikitongues 的[《WIKITONGUES- Emily speaking Norwegian》](https://commons.wikimedia.org/wiki/File:WIKITONGUES-_Emily_speaking_Norwegian.webm)，由 Wikimedia Commons 提供，采用 [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)。

动图经过节选、裁剪和缩放。演示片增加了面部网格和文字标注，并重新混音。此处使用录像离线逐帧驱动角色。出镜者与本项目无关。

封面和演示片使用 Astraeil 角色美术。配乐和音效由脚本合成，英文旁白由 Kokoro（af_heart）在本机合成。原片中的出镜者没有为项目配音。

## 名称

Live2D 是 Live2D Inc. 的商标。本项目与该公司无关，没有使用 Live2D Cubism SDK 或其文件格式。
