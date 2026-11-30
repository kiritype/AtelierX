# AtelierX

AtelierX is a **portable Windows tool for creating role-play chatbots**. Write opening scenes and lorebook entries as work
files and test them in chat. Generate character images in bulk across outfits and expressions, then export adopted images as a ZIP.

**[Download for Windows](https://github.com/kiritype/AtelierX/releases/latest)** · **[Start with a sample](#start-with-a-sample)** · [Web manual (Korean)](https://atelierx.cftm.net/) · [한국어](README.md)

[![Discord Community](https://img.shields.io/badge/Discord%20Community-5865F2?style=flat&logo=discord&logoColor=white)](https://discord.gg/WVBzAu3FET)

## Start with a sample

1. Download the Windows ZIP from the latest release and extract it to a writable folder.
2. Run `AtelierX.exe` and set a master password.
3. Open **Start with a work → Samples** and select **Install** next to **ensemble**. Both demos below feature Han Seoyun from this sample.

You need Windows 10/11 x64, Microsoft Edge WebView2 Runtime, and .NET Framework 4.8.
You can edit and export a manuscript without connecting to an external service.

[Installation and first run](https://atelierx.cftm.net/tutorial/first-run.html) · [Portable package guide](packaging/PORTABLE_README.txt) · [Verification scope and release status](https://atelierx.cftm.net/guide/release-status.html)

## Prompt authoring

Manage main prompts, opening scenes, lorebooks, character settings, and JSX components as Markdown and JSX files in each work.

![Selecting parts of a proposed opening-scene revision and checking activated lorebook entries in a chat test](docs/assets/atelierx-prompt-creation.gif)

Choose which parts of a proposed opening-scene revision to apply, then press `F5` to see which lorebook entries activate in a chat test.
[Write with the agent](https://atelierx.cftm.net/tutorial/write-with-agent.html) · [Test and export](https://atelierx.cftm.net/tutorial/test-and-export.html)

- Use **platform presets** to manage size limits and lorebook activation rules.
- In **chat tests**, switch opening scenes or personas and see which keywords activated each lorebook entry.
- Use **Work → Export** to export the manuscript. Notes, disabled entries, and files outside the supported item types are excluded.

The agent and chat tests require a local or external LLM connection. For external services, prepare the credentials and model you plan to use. [Connect an LLM](https://atelierx.cftm.net/tutorial/connect-llm.html)

## Image creation

Preview combinations of characters, outfits, and expressions alongside their final prompts, then generate them in bulk.

![Generating smiling and laughing expressions for Han Seoyun in uniform and reviewing them in the gallery](docs/assets/atelierx-image-creation.gif)

Generate smiling and laughing expressions for Han Seoyun in her school uniform, then adopt the images you want in the gallery.
[Create character images](https://atelierx.cftm.net/tutorial/character-images.html) · [Gallery and export](https://atelierx.cftm.net/guide/gallery-export.html)

- Use the **completion board** to find missing combinations, then refine results with upscaling, background removal, or inpainting.
- Export **adopted images** as a ZIP or build a LoRA training dataset from them.

Connect to local ComfyUI, NovelAI, or PixAI to generate images. Online services require your own account and API key.
[Set up image generation](https://atelierx.cftm.net/guide/image-setup.html)

See [reference image generation](https://atelierx.cftm.net/guide/reference-generation.html) for Anima Ref Adapter v2, SnapRef v2a, MossRef, and emotion batches.

## Work management and security

Use snapshots to compare changes and restore earlier versions. Use work packages (ZIP) to back up works or move them to another PC.
Settings, works, and output are stored in the app folder.

The master password locks the app and protects its encrypted API keys. Work files are stored in plain text.

## Feedback and contributing

- Submit bug reports, suggestions, and questions in [GitHub Discussions](https://github.com/kiritype/AtelierX/discussions).
- Report security vulnerabilities privately as described in the [security policy](SECURITY.md).
- See the [contributing guide](CONTRIBUTING.en.md) for development and PR procedures and the [design documents](docs/README.md) for project design.

## Third-party components

### Image generation and processing

- [ComfyUI](https://github.com/Comfy-Org/ComfyUI)
- [ComfyUI-WD14-Tagger](https://github.com/pythongosssss/ComfyUI-WD14-Tagger)
- [ComfyUI_essentials](https://github.com/cubiq/ComfyUI_essentials)
- [ComfyUI-Impact-Pack](https://github.com/ltdrdata/ComfyUI-Impact-Pack)
- [ComfyUI-Impact-Subpack](https://github.com/ltdrdata/ComfyUI-Impact-Subpack)
- [ComfyUI-Anima-Ref-Adapter](https://github.com/ArcAnima/ComfyUI-Anima-Ref-Adapter)
- [SnapRef](https://github.com/ArcAnima/SnapRef)
- [MossRef](https://github.com/Neon3579/MossRef)
- [rembg](https://github.com/danielgatis/rembg) · [ONNX Runtime](https://github.com/microsoft/onnxruntime) · [Ultralytics](https://github.com/ultralytics/ultralytics)

### Models and weights

- [Anima](https://huggingface.co/circlestone-labs/Anima): `anima-base-v1.0.safetensors`, `qwen_3_06b_base.safetensors`, `qwen_image_vae.safetensors`
- [Anima Ref Adapter v2](https://huggingface.co/ElectronGirl/anima-ref-adapter): `anima_ref_adapter_v2_r64.safetensors`
- [SnapRef v2a](https://huggingface.co/0ppxnhximxr/snapref-v2a): `snapref_v2a.safetensors`
- [MossRef](https://github.com/Neon3579/MossRef/releases/tag/v2.0.0): `anime_textref_v2_bf16.safetensors`
- [Moss-Image-Edit](https://huggingface.co/chinoll/Moss-Image-Edit): `adapter_config.json`, `adapter_model.safetensors`
- [adetailer](https://huggingface.co/Bingsu/adetailer): `face_yolov8m.pt`, `hand_yolov8s.pt`, `person_yolov8m-seg.pt`, `person_yolov8n-seg.pt`
- [Segment Anything](https://github.com/facebookresearch/segment-anything): `sam_vit_b_01ec64.pth`
- [Civitai](https://civitai.com/): `PitEyeDetailer-v2-seg.pt`, `ntd11_anime_nsfw_segm_v5-variant1.pt`
- [2x-AnimeSharpV4](https://huggingface.co/Kim2091/2x-AnimeSharpV4): `2x-AnimeSharpV4_Fast_RCAN_PU.safetensors`, `2x-AnimeSharpV4_RCAN.safetensors`
- [UltraSharp](https://huggingface.co/Kim2091/UltraSharp): `4x-UltraSharp.safetensors`

### Training tools, installers, and data

- [anima_lora](https://github.com/sorryhyun/anima_lora) · [anime_tools](https://github.com/sorryhyun/anime_tools) · [kohya-ss/sd-scripts](https://github.com/kohya-ss/sd-scripts)
- [uv](https://github.com/astral-sh/uv) · [Git for Windows (MinGit)](https://github.com/git-for-windows/git)
- [Danbooru tag list archive](https://github.com/DraconicDragon/dbr-e621-lists-archive) (`defaults/tags/danbooru.csv`)

### Online integrations and distribution sources

- [NovelAI](https://novelai.net/) · [PixAI](https://pixai.art/)
- [Ollama Cloud](https://ollama.com/) · [Google Gemini API](https://ai.google.dev/) · [Google Vertex AI](https://cloud.google.com/vertex-ai) · [OpenRouter](https://openrouter.ai/) · [DeepSeek](https://www.deepseek.com/)
- [Cloudflare R2](https://www.cloudflare.com/developer-platform/products/r2/) · [Civitai](https://civitai.com/) · [Hugging Face](https://huggingface.co/)

<details>
<summary>Windows packaging and frontend dependencies</summary>

- Runtime and GUI components: CPython, Microsoft.Web.WebView2 SDK
- Python packaging environment ([pinned requirements](packaging/requirements-windows.txt))
  `altgraph`, `anyio`, `bottle`, `certifi`, `cffi`, `click`, `clr-loader`, `cryptography`, `h11`,
  `httpcore`, `httpx`, `idna`, `packaging`, `pefile`, `pillow`, `proxy-tools`, `pycparser`, `pyinstaller`,
  `pyinstaller-hooks-contrib`, `pythonnet`, `pywebview`, `pywin32-ctypes`, `ruamel-yaml`, `setuptools`, `starlette`, `typing-extensions`, `uvicorn`,
  `watchfiles`
- Frontend production dependencies ([lockfile](web/package-lock.json))
  `@codemirror/autocomplete`, `@codemirror/commands`, `@codemirror/lang-css`, `@codemirror/lang-html`, `@codemirror/lang-javascript`, `@codemirror/lang-markdown`, `@codemirror/language`, `@codemirror/lint`, `@codemirror/state`,
  `@codemirror/view`, `@jridgewell/gen-mapping`, `@jridgewell/resolve-uri`, `@jridgewell/sourcemap-codec`, `@jridgewell/trace-mapping`, `@lezer/common`, `@lezer/css`, `@lezer/highlight`, `@lezer/html`,
  `@lezer/javascript`, `@lezer/lr`, `@lezer/markdown`, `@marijn/find-cluster-break`, `@tanstack/query-core`, `@tanstack/react-query`, `@types/d3-color`, `@types/d3-drag`, `@types/d3-interpolate`,
  `@types/d3-selection`, `@types/d3-transition`, `@types/d3-zoom`, `@types/react`, `@types/react-dom`, `@xyflow/react`, `@xyflow/system`, `any-promise`, `classcat`,
  `commander`, `crelt`, `csstype`, `d3-color`, `d3-dispatch`, `d3-drag`, `d3-ease`, `d3-interpolate`, `d3-selection`,
  `d3-timer`, `d3-transition`, `d3-zoom`, `fdir`, `lines-and-columns`, `lucide-react`, `marked`, `mz`, `object-assign`,
  `picomatch`, `pirates`, `pretendard`, `react`, `react-dom`, `scheduler`, `style-mod`, `sucrase`, `thenify`,
  `thenify-all`, `tinyglobby`, `ts-interface-checker`, `use-sync-external-store`, `w3c-keyname`, `zustand`

The Windows ZIP includes `THIRD_PARTY_NOTICES.md` and `THIRD_PARTY_NOTICES.en.md` with the versions and license metadata collected for that build and the locations of the license texts.

</details>

Install ComfyUI, extensions, models, and training tools separately as needed. See the
[external components guide (Korean)](https://atelierx.cftm.net/guide/external.html) for versions and installation instructions.
The Anima reference node and sample workflow are also available as `AtelierX-<version>-anima-ref-adapter.zip` in the
[release downloads](https://github.com/kiritype/AtelierX/releases).

## License

[AtelierX MIT License](LICENSE) · [Third-party notices (English)](THIRD_PARTY_NOTICES.en.md) · [Third-party notices (한국어)](THIRD_PARTY_NOTICES.md)
