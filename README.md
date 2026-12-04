# AtelierX

AtelierX는 **Windows용 포터블 RP 챗봇 제작 도구**입니다. 시작 상황과 로어북을 작품 파일로 쓰고 대화로 확인하세요.
같은 작품에서 캐릭터의 의상·표정 이미지를 일괄 생성하고, 채택한 이미지를 ZIP으로 내보낼 수 있습니다.

**[Windows용 다운로드](https://github.com/kiritype/AtelierX/releases/latest)** · **[샘플로 시작하기](#샘플로-시작하기)** · [웹 사용 설명서](https://atelierx.cftm.net/) · [English](README.en.md)

[![Discord 커뮤니티](https://img.shields.io/badge/Discord%20%EC%BB%A4%EB%AE%A4%EB%8B%88%ED%8B%B0-5865F2?style=flat&logo=discord&logoColor=white)](https://discord.gg/WVBzAu3FET)

## 샘플로 시작하기

1. 최신 릴리스에서 Windows용 ZIP을 받아 쓰기 가능한 폴더에 풉니다.
2. `AtelierX.exe`를 실행하고 마스터 비밀번호를 정합니다.
3. **작품으로 시작 → 샘플**에서 **ensemble** 옆의 **설치**를 누릅니다. 아래 두 데모는 이 샘플의 한서윤을 사용합니다.

Windows 10/11 x64, Microsoft Edge WebView2 Runtime, .NET Framework 4.8이 필요합니다.
원고를 직접 편집하고 내보내는 작업은 외부 서비스 연결 없이 시작할 수 있습니다.

[설치와 첫 실행](https://atelierx.cftm.net/tutorial/first-run.html) · [포터블 패키지 안내](packaging/PORTABLE_README.txt) · [검증 범위와 출시 상태](https://atelierx.cftm.net/guide/release-status.html)

## 프롬프트 제작

메인 프롬프트, 시작 상황, 로어북, 캐릭터 설정, JSX 컴포넌트를 작품별 Markdown·JSX 파일로 관리합니다.

![시작 상황 수정 제안의 변경 부분을 선택하고 대화 테스트에서 불러온 로어북을 확인하는 화면](docs/assets/atelierx-prompt-creation.gif)

시작 상황 수정안에서 원하는 부분을 골라 적용하고, `F5` 대화 테스트에서 불러온 로어북을 확인합니다.
[에이전트로 원고 쓰기](https://atelierx.cftm.net/tutorial/write-with-agent.html) · [대화 테스트와 내보내기](https://atelierx.cftm.net/tutorial/test-and-export.html)

- **플랫폼 프리셋**으로 용량 제한과 로어북 활성화 규칙을 관리합니다.
- **대화 테스트**에서 시작 상황과 페르소나를 바꿔 보며, 어떤 로어북 항목이 어떤 키워드로 불러와졌는지 확인합니다.
- 완성된 원고는 **작품 → 내보내기**에서 내보낼 수 있습니다. 메모, 비활성 항목과 지원 형식 밖의 파일은 내보내기에서 제외합니다.

에이전트와 대화 테스트에는 로컬 또는 외부 LLM 연결이 필요합니다. 외부 서비스에 연결할 때는 해당 서비스의 인증 정보와 모델을 준비합니다. [LLM 연결](https://atelierx.cftm.net/tutorial/connect-llm.html)

## 이미지 제작

캐릭터 × 의상 × 표정 조합과 최종 프롬프트를 미리 확인하고 한꺼번에 생성합니다.

![한서윤의 교복과 미소·웃음 표정을 일괄 생성하고 갤러리에서 검수하는 화면](docs/assets/atelierx-image-creation.gif)

한서윤의 교복에 미소·웃음 표정을 조합해 만들고, 갤러리에서 사용할 이미지를 골라 채택합니다.
[캐릭터 이미지 만들기](https://atelierx.cftm.net/tutorial/character-images.html) · [갤러리와 내보내기](https://atelierx.cftm.net/guide/gallery-export.html)

- **완성도 보드**에서 빠진 조합을 찾고, 업스케일·배경 제거·인페인트 등으로 결과를 다듬습니다.
- **채택 이미지**를 ZIP으로 내보내거나 LoRA 학습용 데이터셋으로 만들 수 있습니다.

이미지를 생성하려면 로컬 ComfyUI 또는 NovelAI·PixAI에 연결합니다. 온라인 서비스는 사용자 계정과 API 키가 필요합니다.
[이미지 환경 준비](https://atelierx.cftm.net/guide/image-setup.html)

[참조 이미지로 생성](https://atelierx.cftm.net/guide/reference-generation.html)에서 Anima Ref Adapter v2·SnapRef v2a·MossRef와 감정 일괄 생성 사용법을 확인할 수 있습니다.

## 작품 관리와 보안

스냅숏으로 변경 이력을 비교하고 이전 상태를 복원할 수 있습니다. 작품 꾸러미(ZIP)로 백업하거나 다른 PC로 옮길 수 있으며,
설정·작품·출력은 앱 폴더에 저장됩니다.

마스터 비밀번호로 앱을 잠그고 API 키를 암호화합니다. 작품 파일은 평문으로 저장됩니다.

## 제보와 기여

- 오류 제보, 기능 제안, 질문은 [GitHub Discussions](https://github.com/kiritype/AtelierX/discussions)에 남겨 주세요.
- 보안 취약점은 [보안 정책](SECURITY.md)에 따라 비공개로 제보해 주세요.
- 개발 환경과 PR 절차는 [기여 안내](CONTRIBUTING.md), 앱 설계는 [설계 문서](docs/README.md)에서 확인할 수 있습니다.

## 서드파티 구성 요소

### 이미지 생성과 처리

| 구성 요소 | 용도 | 설치·연동 |
| --- | --- | --- |
| [ComfyUI](https://github.com/Comfy-Org/ComfyUI) | 이미지 생성·후처리 | 사용자가 설치한 서버에 연결 |
| [ComfyUI-WD14-Tagger](https://github.com/pythongosssss/ComfyUI-WD14-Tagger) | WD14 이미지 태깅 | 설정 → 설치 |
| [ComfyUI_essentials](https://github.com/cubiq/ComfyUI_essentials) | 배경 제거 노드 | 설정 → 설치 |
| [ComfyUI-Impact-Pack](https://github.com/ltdrdata/ComfyUI-Impact-Pack) | 얼굴·손 등 디테일러 | 설정 → 설치 |
| [ComfyUI-Impact-Subpack](https://github.com/ltdrdata/ComfyUI-Impact-Subpack) | 객체 감지·세그멘테이션 | 설정 → 설치 |
| [ComfyUI-Anima-Ref-Adapter](https://github.com/ArcAnima/ComfyUI-Anima-Ref-Adapter) | Anima·SnapRef 참조 이미지 생성 | 선택 설치 또는 별도 ZIP |
| [SnapRef](https://github.com/ArcAnima/SnapRef) | SnapRef 참조 생성의 원본 코드 | Anima Ref Adapter 통합 노드에서 사용 |
| [MossRef](https://github.com/Neon3579/MossRef) | MOSS 참조 이미지 생성 | ComfyUI에 직접 설치 |
| [rembg](https://github.com/danielgatis/rembg) | 배경 제거 라이브러리 | ComfyUI 확장 노드 의존성 |
| [ONNX Runtime](https://github.com/microsoft/onnxruntime) | 배경 제거 모델 추론 | ComfyUI 확장 노드 의존성 |
| [Ultralytics](https://github.com/ultralytics/ultralytics) | 인물 마스크와 검열 영역 감지 | ComfyUI 확장 노드 의존성 |

### 모델 및 가중치

| 모델·출처 | 용도 | 파일 |
| --- | --- | --- |
| [Anima](https://huggingface.co/circlestone-labs/Anima) | LoRA 학습용 기반 모델·인코더·VAE | `anima-base-v1.0.safetensors`<br>`qwen_3_06b_base.safetensors`<br>`qwen_image_vae.safetensors` |
| [Anima Ref Adapter v2](https://huggingface.co/ElectronGirl/anima-ref-adapter) | Anima 참조 이미지 생성 | `anima_ref_adapter_v2_r64.safetensors` |
| [SnapRef v2a](https://huggingface.co/0ppxnhximxr/snapref-v2a) | SnapRef 참조 이미지 생성 | `snapref_v2a.safetensors` |
| [MossRef](https://github.com/Neon3579/MossRef/releases/tag/v2.0.0) | MOSS 참조 이미지 생성 | `anime_textref_v2_bf16.safetensors` |
| [Moss-Image-Edit](https://huggingface.co/chinoll/Moss-Image-Edit) | MOSS 편집 어댑터 | `adapter_config.json`<br>`adapter_model.safetensors` |
| [adetailer](https://huggingface.co/Bingsu/adetailer) | 얼굴·손·인물 감지 | `face_yolov8m.pt`<br>`hand_yolov8s.pt`<br>`person_yolov8m-seg.pt`<br>`person_yolov8n-seg.pt` |
| [Segment Anything](https://github.com/facebookresearch/segment-anything) | 마스크 생성 | `sam_vit_b_01ec64.pth` |
| [Civitai](https://civitai.com/) | 눈·검열 영역 감지 모델 (직접 받기) | `PitEyeDetailer-v2-seg.pt`<br>`ntd11_anime_nsfw_segm_v5-variant1.pt` |
| [2x-AnimeSharpV4](https://huggingface.co/Kim2091/2x-AnimeSharpV4) | 2배 업스케일 | `2x-AnimeSharpV4_Fast_RCAN_PU.safetensors`<br>`2x-AnimeSharpV4_RCAN.safetensors` |
| [UltraSharp](https://huggingface.co/Kim2091/UltraSharp) | 4배 업스케일 | `4x-UltraSharp.safetensors` |

### 학습·설치 도구와 데이터

| 구성 요소 | 용도 |
| --- | --- |
| [anima_lora](https://github.com/sorryhyun/anima_lora) | Anima LoRA 학습 |
| [anime_tools](https://github.com/sorryhyun/anime_tools) | 학습 데이터 전처리 보조 |
| [kohya-ss/sd-scripts](https://github.com/kohya-ss/sd-scripts) | anima_lora가 사용하는 원본 코드 |
| [uv](https://github.com/astral-sh/uv) | 학습용 Python 환경 준비 |
| [Git for Windows (MinGit)](https://github.com/git-for-windows/git) | 확장 노드와 학습 도구 설치 |
| [Danbooru tag list archive](https://github.com/DraconicDragon/dbr-e621-lists-archive) | 기본 태그 데이터 (`defaults/tags/danbooru.csv`) |

### 온라인 연동 및 배포처

| 서비스 | 용도 |
| --- | --- |
| [NovelAI](https://novelai.net/) | 온라인 이미지 생성 |
| [PixAI](https://pixai.art/) | 온라인 이미지 생성 |
| [Ollama Cloud](https://ollama.com/) | 외부 LLM 연결 프리셋 |
| [Google Gemini API](https://ai.google.dev/) | 외부 LLM 연결 프리셋 |
| [Google Vertex AI](https://cloud.google.com/vertex-ai) | 외부 LLM 연결 프리셋 |
| [OpenRouter](https://openrouter.ai/) | 외부 LLM 연결 프리셋 |
| [DeepSeek](https://www.deepseek.com/) | 외부 LLM 연결 프리셋 |
| [MCP Python SDK](https://github.com/modelcontextprotocol/python-sdk) | 외부 AI에 작품 조회용 MCP 서버 제공 |
| [Cloudflare R2](https://www.cloudflare.com/developer-platform/products/r2/) | 채택 이미지 배포 |
| [Civitai](https://civitai.com/) | 모델 검색과 다운로드 |
| [Hugging Face](https://huggingface.co/) | 모델·가중치 배포처 |

<details>
<summary>Windows 패키징과 웹 화면 의존성</summary>

| 구분 | 구성 요소 |
| --- | --- |
| 런타임 및 GUI | CPython · Microsoft.Web.WebView2 SDK |
| Python 패키징 환경 ([고정 목록](packaging/requirements-windows.txt)) | `altgraph`, `annotated-types`, `anyio`, `attrs`, `bottle`, `certifi`, `cffi`<br>`click`, `clr-loader`, `cryptography`, `h11`, `httpcore`, `httpx`, `httpx-sse`<br>`idna`, `jsonschema`, `jsonschema-specifications`, `mcp`, `packaging`, `pefile`, `pillow`<br>`proxy-tools`, `pycparser`, `pydantic`, `pydantic-core`, `pydantic-settings`, `pyinstaller`, `pyinstaller-hooks-contrib`<br>`pyjwt`, `python-dotenv`, `python-multipart`, `pythonnet`, `pywebview`, `pywin32`, `pywin32-ctypes`<br>`referencing`, `rpds-py`, `ruamel-yaml`, `setuptools`, `sse-starlette`, `starlette`, `typing-extensions`<br>`typing-inspection`, `uvicorn`, `watchfiles` |
| 웹 화면 실행 의존성 ([잠금 파일](web/package-lock.json)) | `@codemirror/autocomplete`, `@codemirror/commands`, `@codemirror/lang-css`, `@codemirror/lang-html`, `@codemirror/lang-javascript`<br>`@codemirror/lang-markdown`, `@codemirror/language`, `@codemirror/lint`, `@codemirror/state`, `@codemirror/view`<br>`@jridgewell/gen-mapping`, `@jridgewell/resolve-uri`, `@jridgewell/sourcemap-codec`, `@jridgewell/trace-mapping`, `@lezer/common`<br>`@lezer/css`, `@lezer/highlight`, `@lezer/html`, `@lezer/javascript`, `@lezer/lr`<br>`@lezer/markdown`, `@marijn/find-cluster-break`, `@tanstack/query-core`, `@tanstack/react-query`, `@types/d3-color`<br>`@types/d3-drag`, `@types/d3-interpolate`, `@types/d3-selection`, `@types/d3-transition`, `@types/d3-zoom`<br>`@types/react`, `@types/react-dom`, `@xyflow/react`, `@xyflow/system`, `any-promise`<br>`classcat`, `commander`, `crelt`, `csstype`, `d3-color`<br>`d3-dispatch`, `d3-drag`, `d3-ease`, `d3-interpolate`, `d3-selection`<br>`d3-timer`, `d3-transition`, `d3-zoom`, `fdir`, `lines-and-columns`<br>`lucide-react`, `marked`, `mz`, `object-assign`, `picomatch`<br>`pirates`, `pretendard`, `react`, `react-dom`, `scheduler`<br>`style-mod`, `sucrase`, `thenify`, `thenify-all`, `tinyglobby`<br>`ts-interface-checker`, `use-sync-external-store`, `w3c-keyname`, `zustand` |

Windows 배포 ZIP의 `THIRD_PARTY_NOTICES.md`와 `THIRD_PARTY_NOTICES.en.md`에서 실제 빌드 환경의 버전, 라이선스 메타데이터와 라이선스 원문 위치를 확인할 수 있습니다.

</details>

ComfyUI, 확장 노드, 모델과 학습 도구는 필요할 때 별도로 설치합니다. 설치 방법과 버전은
[외부 구성 요소 안내](https://atelierx.cftm.net/guide/external.html)에서 확인하세요. Anima 참조 확장 노드와 예제 워크플로는
[릴리스](https://github.com/kiritype/AtelierX/releases)의 `AtelierX-<버전>-anima-ref-adapter.zip`으로도 받을 수 있습니다.

## 라이선스

[AtelierX MIT 라이선스](LICENSE) · [서드파티 고지 (한국어)](THIRD_PARTY_NOTICES.md) · [서드파티 고지 (English)](THIRD_PARTY_NOTICES.en.md)
