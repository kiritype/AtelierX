# 서드파티 고지

한국어 | [English](THIRD_PARTY_NOTICES.en.md)

아래 라이선스 표기는 각 프로젝트가 공개한 정보를 기록한 것입니다. 구성 요소 목록은 소스 저장소의 국문 README에서 확인할 수 있습니다.
`tools/collect_licenses.py`는 Windows 패키징에 쓰인 Python 배포판과 잠금 파일에 기록된 프런트엔드 실행 의존성의 라이선스 정보를 수집합니다.
배포 ZIP에는 생성된 목록과 수집한 라이선스 원문을 함께 넣습니다. 메타데이터나 원문이 누락된 항목은 배포 전에 확인합니다.

## MCP Python SDK

- 출처: [MCP Python SDK v1.30.0](https://github.com/modelcontextprotocol/python-sdk/tree/v1.30.0)
- 라이선스: [MIT](https://github.com/modelcontextprotocol/python-sdk/blob/v1.30.0/LICENSE)
- AtelierX의 원격 MCP 통신에 사용합니다. Windows 배포 ZIP에 Python 배포판의 라이선스 정보와 원문을 포함합니다.

## Danbooru 태그 목록

- 파일: `defaults/tags/danbooru.csv`
- 출처: [Danbooru 태그 목록 아카이브](https://github.com/DraconicDragon/dbr-e621-lists-archive) (2025-09-01 스냅숏)
- 라이선스: The Unlicense (퍼블릭 도메인 공개)
- Danbooru에서 공개한 태그 데이터로 만든 목록입니다. 태그 이름과 게시물 수의 출처는 해당 데이터를 공개한 곳입니다.

## anima_lora 설정과 패치

`trainer/anima_lora/methods/*.toml`은 anima_lora의 학습 설정을 바탕으로 작성했습니다.
`trainer/anima_lora/preprocess-model-paths.patch`는 전처리가 설정에서 선택한 모델 파일을 읽도록 anima_lora의
`scripts/tasks/preprocess.py`를 수정합니다.

- 프로젝트: [anima_lora](https://github.com/sorryhyun/anima_lora)
- Copyright (c) 2026 Seunghyun Ji
- 라이선스: MIT. 아래에 원문을 싣습니다.

```
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

anima_lora에는 Apache-2.0으로 배포되는 [kohya-ss/sd-scripts](https://github.com/kohya-ss/sd-scripts)에서 가져온 코드가 있습니다.
설치할 때 anima_lora의 NOTICE를 함께 확인하세요.

## 별도로 설치하는 실행 구성 요소

ComfyUI, 확장 노드, LoRA 학습 도구와 모델은 Windows 앱 ZIP과 별도로 설치합니다.
AtelierX는 HTTP로 ComfyUI에 연결합니다. `tools/install_comfy_nodes.py`가 `comfy_nodes/nodes.json`에 기록된 커밋을
각 프로젝트 저장소에서 받아 사용자의 ComfyUI에 설치합니다. 구성 요소마다 자체 라이선스가 적용됩니다.

| 프로젝트 | 라이선스 | 용도 |
|---|---|---|
| [ComfyUI](https://github.com/Comfy-Org/ComfyUI) | GPL-3.0 | 이미지 생성과 처리 |
| [ComfyUI-WD14-Tagger](https://github.com/pythongosssss/ComfyUI-WD14-Tagger) | MIT | WD14 태깅 |
| [ComfyUI_essentials](https://github.com/cubiq/ComfyUI_essentials) | MIT | 배경 제거 (rembg) |
| [ComfyUI-Impact-Pack](https://github.com/ltdrdata/ComfyUI-Impact-Pack) | GPL-3.0 | 디테일러 |
| [ComfyUI-Impact-Subpack](https://github.com/ltdrdata/ComfyUI-Impact-Subpack) | AGPL-3.0 | 감지. [Ultralytics](https://github.com/ultralytics/ultralytics) (AGPL-3.0) 설치 |
| [ComfyUI-Anima-Ref-Adapter](https://github.com/ArcAnima/ComfyUI-Anima-Ref-Adapter) | Apache-2.0 | Anima 참조 이미지 BETA. ElectronGirl 및 ArcAnima 프로젝트 기여자 |
| [MossRef](https://github.com/Neon3579/MossRef/releases/tag/v2.0.0) | 노드와 워크플로 Apache-2.0 | MOSS 참조 이미지 BETA |
| [anima_lora](https://github.com/sorryhyun/anima_lora), [anime_tools](https://github.com/sorryhyun/anime_tools) | MIT (일부 Apache-2.0) | LoRA 학습. `tools/install_trainer.py`로 전용 Python 환경에 설치 |

AtelierX 자체 노드 묶음(`comfy_nodes/atelierx_nodes`)은 AtelierX와 같은 MIT 라이선스를 따릅니다.
이 노드는 ComfyUI 안에서 위 확장 노드를 호출하며 해당 확장 노드의 코드는 포함하지 않습니다.

별도 릴리스 자산인 `AtelierX-<버전>-anima-ref-adapter.zip`에는
[ArcAnima의 지정 커밋](https://github.com/ArcAnima/ComfyUI-Anima-Ref-Adapter/tree/f02d54dd34593b4d4ce27b38de2a996049aeac58)의
수정하지 않은 노드 실행용 파일과 예제 워크플로, Apache-2.0 라이선스 원문, 출처 고지가 들어 있습니다. 이 노드의
[`snapref.py`](https://github.com/ArcAnima/ComfyUI-Anima-Ref-Adapter/blob/f02d54dd34593b4d4ce27b38de2a996049aeac58/snapref.py)는
[SnapRef 원본 코드](https://github.com/ArcAnima/SnapRef)를 바탕으로 작성됐으며 [Apache-2.0](https://github.com/ArcAnima/SnapRef/blob/main/LICENSE)이 적용됩니다.

[Anima Ref Adapter v2 가중치](https://huggingface.co/ElectronGirl/anima-ref-adapter)와
[SnapRef v2a 가중치](https://huggingface.co/0ppxnhximxr/snapref-v2a/tree/e6d6a21e4d56faae4454a1cc9bfd065d87358bf2)는 별도로 내려받습니다.
두 가중치에는 [CircleStone Labs Non-Commercial License v1.2](https://huggingface.co/0ppxnhximxr/snapref-v2a/blob/e6d6a21e4d56faae4454a1cc9bfd065d87358bf2/LICENSE.md)가 적용됩니다.

[MossRef v2.0.0 릴리스](https://github.com/Neon3579/MossRef/releases/tag/v2.0.0)에 있는
`anime_textref_v2_bf16.safetensors` 가중치는 CC BY-NC 4.0입니다.
별도로 내려받는 파일의 이용 조건은 [Moss-Image-Edit 배포처](https://huggingface.co/chinoll/Moss-Image-Edit/tree/3be9c40037e1b89b17aa85ff6f8ee805872aa558)에서 확인하세요.

## 모델

AtelierX Windows 패키지에는 모델 파일이 들어 있지 않습니다. 체크포인트, LoRA, 업스케일러, 감지 모델,
태거, 비전 LLM에는 각 배포처의 라이선스가 적용됩니다. Anima처럼 비상업 용도로 제한되는 가중치가 있으며,
그 가중치로 학습한 LoRA에는 해당 라이선스의 파생물 조건이 적용됩니다.
