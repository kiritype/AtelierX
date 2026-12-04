# 데이터 구조

모든 데이터 형식은 이 문서에서만 정의한다. 기능 문서는 여기를 참조한다.

## 업데이트 정리 기록

`state/update/cleanup/<32자리 hex ID>/manifest.json`은 `schema_version: 1`,
`state: staging|queued`, `backup_id: <32자리 hex ID>|null`, `temporary: string[]`를 담는다.
`backup_id`는 업데이트 스크립트가 만든 `state/update/backups/<ID>`만 가리킨다.
`temporary`는 해당 업데이트의 `new`와 `AtelierX-x.y.z-windows-x64.zip` 이름을 기록한다.
기존 `pending.json`에는 이동 시작 전에 `cleanup_id`와 원래 `result`를 추가한다.

정상 교체를 확인하면 임시 파일을 정리 기록 옆 `temporary/`로 같은 볼륨 안에서 이동하고
`queued`로 바꾼 뒤 `pending.json`을 지운다. 다음 업데이트와 경로가 겹치지 않도록 이동을
완료하기 전에는 새 다운로드를 막는다. 창 로드 후 백그라운드에서 삭제하고, 모두 끝나야 기록을 지운다.
중단·실패하면 기록을 유지해 다음 실행에 재시도한다. 성공 알림을 지워도 정리 기록은 남는다.
이전 형식의 `pending.json`·`result.json`도 읽어 새 정리 기록을 만들며 데이터 백업 ZIP은 포함하지 않는다.

## 원칙

- 사람이 읽고 고칠 수 있는 파일로 저장한다: 본문은 Markdown, 구조 데이터는 JSON(UTF-8, 들여쓰기 2칸).
  예외는 인증 정보뿐이며, 금고에 암호화해 둔다([금고](#금고)).
- 파일마다 `schema_version`을 둔다(Markdown·JSX는 메타데이터 머리에). 형식이 바뀌면 변환 도구를 함께 낸다([버전](#버전)).
- **화면의 파일 트리 = 디스크 = 내보내기.** 작품 폴더 안의 폴더 구조와 파일 이름은 사용자가 정하고, 그 이름이 표시 이름이다.
  권장 구성은 배포에 포함하는 샘플 작품으로 보여 준다.
- **항목의 종류는 위치가 아니라 메타데이터로 정한다**([항목](#항목)). 파일을 어느 폴더로 옮겨도 동작이 바뀌지 않는다.
- **참조는 ID로 한다.** 작품과 항목은 바뀌지 않는 ID를 가진다([ID](#id)). 다른 데이터(관계도, 이미지 데이터,
  JSX 예시 props, 출력 경로)는 파일 경로가 아니라 ID로 가리키므로, 파일 이름을 바꾸거나 옮겨도 연결이 유지된다.
- **사용자 파일과 앱 데이터를 나눈다.** 앱이 관리하는 데이터는 작품마다 `.atelierx/` 폴더 하나에 모은다. 그 밖의 작품 폴더는
  모두 사용자의 트리다.
- 같은 사실은 한 곳에만 적는다. 파일·폴더 이름이 곧 식별자인 경우(플랫폼 프리셋, 스냅샷 등) 파일 안에 같은 값을
  다시 적지 않는다.
- 본문에는 플랫폼에 그대로 붙여 넣을 수 있는 내용만 둔다. 앱이 알아야 할 정보는 메타데이터 머리나 `.atelierx/`에 둔다.
- 이 버전이 모르는 필드는 읽고 다시 쓸 때 지우지 않는다.
- 파생 데이터(캐시, 색인, 토큰 수)는 지워도 다시 만들 수 있는 곳에만 둔다.
- 쓰기는 임시 파일에 쓴 뒤 바꿔 넣는다(쓰다가 끊겨도 원본이 깨지지 않게).
- 앱에서 지우는 것은 모두 휴지통을 거친다([휴지통](#휴지통)). 예외는 금고의 인증 정보뿐이다(평문으로 남기지 않도록 바로 지운다).

### 저장 충돌

화면이 연 뒤 다른 곳(다른 창, 채택한 초안, 에이전트 제안)에서 바뀐 데이터를 화면의 옛 내용으로 덮어쓰지 않는다.

- 화면은 불러올 때 받은 리비전을 저장 요청에 함께 보낸다. 서버는 지금 저장된 것의 리비전과 다르면 409로 거절하고, 화면은 다시
  불러온 뒤 알린다. 저장에 성공하면 응답의 새 리비전으로 다음 저장을 한다.
- 작품의 파일(항목 본문)은 본문의 SHA-256(`base_hash`), JSON 문서 하나로 두는 앱 데이터는 내용의 리비전(`revision`, 키 순서와
  무관한 JSON의 SHA-256)을 쓴다. 요청에서는 `base_revision`으로 보내며, 불러온 문서를 그대로 돌려보내면 그 안의 `revision`을 쓴다.

| 데이터 | 기준 |
|---|---|
| 항목 저장, 텍스트 초안 채택, 에이전트 제안 → 초안 | `base_hash` |
| 관계도, 용어집, 페르소나 목록, 테스트 세트, 지침, 캐릭터 이미지 디자인, 작품 커버 | `base_revision` |

- 앱이 스스로 바꾸는 저장(초안 채택이 관계도에 행을 더하는 경우 등)은 지금 저장된 것을 읽어 고친 뒤 바로 쓴다.
- 여러 파일을 함께 바꾸는 작업(초안 채택, 이름 바꾸기, 뼈대 파일 만들기, 스냅샷 복원)은 시작 전에 스냅샷을 남긴다. 중간에 실패하면
  기록에서 그 스냅샷으로 되돌린다([스냅샷](#스냅샷)).

- 이미지 프롬프트 라이브러리는 항목별 `revision`을 응답하고, 저장 요청과 삭제 쿼리에 같은 값을 받는다. 새 항목은
  리비전이 없다. 해당 ID의 전역·작품 원본을 함께 해시하므로 scope 이동의 목적지가 변경되어도 409로 거절하며,
  다른 ID의 변경은 충돌하지 않는다. 충돌한 편집기의 입력과 기존 리비전은 보존하며, 사용자가 명시적으로 변경을 버리고 최신 항목을 다시 열 때 리비전을 갱신한다. 가져오기 미리보기의 항목별 리비전은 적용 요청의 `revisions` 맵으로 보낸다.
  이 값은 API에서만 계산하며 라이브러리 JSON과 공유 파일에는 저장하지 않는다. 읽기·수정·쓰기와 scope 이동은
  프로세스 내 공용 잠금으로 직렬화한다. 이동의 원본 삭제가 실패하면 목적지 변경을 되돌린다.

## 위치

프로그램, 설정, 데이터, 출력을 모두 **앱 폴더 하나** 안에 둔다. 앱 폴더를 통째로 복사하면 다른 위치나 다른 PC에서도
그대로 쓸 수 있다. 사용자 프로필 폴더(`%APPDATA%`, `문서` 등)에는 아무것도 쓰지 않는다.

```text
<앱 폴더>/
├── app/                          프로그램. 업데이트할 때 이 폴더만 바꾼다
│   ├── defaults/                 기본 가이드라인·이미지 라이브러리 (처음 실행 때 data/로 복사)
│   └── samples/                  샘플 작품 (읽기 전용 원본. "샘플 작품"은 복사본을 data/works/에 만든다)
├── config/
│   ├── settings.json             화면 언어, 테마, 창 상태, 기본 플랫폼 프리셋, LoRA 폴더, 이미지 생성·학습 연결
│   ├── mcp.json                  외부 MCP 연결 설정과 작품별 권한
│   └── vault.json                금고: API 키 등 인증 정보 (마스터 비밀번호로 암호화)
├── state/                        작업 대기열, GPU 상태, 화면 상태 (작품 데이터가 아니다)
├── data/                         데이터 루트 (아래 "데이터 루트")
└── output/                       출력 루트: 생성 이미지·학습 로그 같은 큰 파일 ([큰 파일](#큰-파일))
    └── loras/                    LoRA 폴더 기본 위치
```

| 무엇 | 위치 | 비고 |
|---|---|---|
| 프로그램 | `app/` | 업데이트는 `app/`만 교체하고 나머지는 건드리지 않는다 |
| 앱 설정 | `config/settings.json` | 경로는 앱 폴더 기준 상대 경로로 적는다(앱 폴더를 옮겨도 유지) |
| 외부 MCP 연결 | `config/mcp.json` | 공개 URL, 사용 여부, 연결별 작품 읽기 권한 |
| 금고 | `config/vault.json` | API 키 등 인증 정보. 마스터 비밀번호로 암호화하며 OS에 의존하지 않는다([금고](#금고)). `data/`와 분리해 두어 데이터만 공유할 때 키가 섞이지 않게 한다 |
| 앱 상태 | `state/` | 작업 대기열(`queue.json`), GPU 상태, 화면 상태(`ui.json`: 마지막 작품, 열린 탭, 패널 너비, 작품별로 고른 페르소나 `persona_by_work`, 작품별 마지막 내보내기 경로 `works[작품 ID].last_export_target`). 지워도 작품 데이터에는 영향이 없다 |
| 데이터 루트 | `data/` | 개발 중에는 저장소의 `data/`(git 제외) |
| 출력 루트 | `output/` | 큰 파일 |
| LoRA 폴더 | `output/loras/` | 학습한 LoRA의 원본. 설정에서 다른 폴더로 바꿀 수 있다(앱 밖을 가리키는 유일한 경로). 이미지 생성 서버에는 그 LoRA 폴더 안의 `atelierx` 폴더 링크로 보인다([결정 0025](decisions/0025-lora-folder-link.md)) |

- 앱 폴더는 쓰기 가능한 위치에 둬야 한다(예: `Program Files` 아래는 쓰기 제한이 있어 맞지 않는다).
- `settings.json`의 `theme` 값은 `system`(기본값), `light`, `dark` 중 하나다. `schema_version: 1` 또는 버전 필드가 없는
  설정은 읽을 때 2로 변환한다. 테마 값이 없거나 알 수 없는 값이면 `system`으로 읽는다.
- `settings.json`의 `default_platform_preset`: 새 작품에 자동으로 붙일 플랫폼 프리셋 ID. 비어 있으면 새 작품은 어떤 프리셋에도
  연결되지 않는다([플랫폼 프리셋](#플랫폼-프리셋)).


### 작업 상태

오래 걸리는 작업(LLM 작업, 이미지 대기열, 설치, LoRA 학습, 이미지 변환)은 같은 상태 이름을 쓴다. 실행 방식(스레드·asyncio)은 종류마다 다르다.

| 상태 | 뜻 |
|---|---|
| `queued` | 시작 전 |
| `running` | 실행 중. `phase`가 단계를 알린다(예: LoRA 학습의 `waiting_gpu`·`preprocessing`·`training`) |
| `cancelling` | 취소를 받았고 실제로 멈추기를 기다리는 중 |
| `done` | 끝남 |
| `failed` | 실패. `error`에 이유 |
| `cancelled` | 사용자가 취소함 |
| `interrupted` | 앱이 꺼지며 끊김. 다시 시도할 수 있다 |

- 앱이 꺼지면 진행 중인 작업은 멈추고, 다시 켜면 `interrupted`로 보인다. 결과를 서비스가 들고 있는 인터넷 이미지 작업(PixAI)만 같은 작업을
  이어서 받는다.
- 이전 이름은 읽을 때 바꿔 본다: 이미지 대기열의 `completed` → `done`, LoRA 학습의 `waiting_gpu` → `queued`(+`phase`),
  `preprocessing`·`training` → `running`(+`phase`).

## 외부 MCP 연결

위치: `config/mcp.json`

- `schema_version`은 `1`이다. `public_url`은 `/mcp`로 끝나는 공개 HTTPS URL이고 `enabled`는 연결 사용 여부다.
- `access`는 연결 ID를 키로 하는 객체다. 각 연결에 서비스 이름(`client_name`), 작품 코드와 표시 이름(`work_id`, `work_name`), 승인 당시 작품 디렉터리의 파일 시스템 식별 정보와 작품 생성 시각(`identity`)을 저장한다. 작품 복사본이나 같은 코드로 새로 만든 작품에는 별도 승인이 필요하다.
- `pairing`, `authorization_code`, `access_token`, `refresh_token`은 SHA-256 해시로 저장한다. 각 필드의 `_until` 값은 유닉스 초 단위 만료 시각이다. `challenge`는 교환이 끝날 때까지 저장하는 PKCE 값이다.
- 공개 URL을 바꾸거나 앱 인증을 초기화할 때 연결 권한을 지운다. 잠금 상태에서는 외부 호출과 토큰 교환을 거절한다.

## 금고

마스터 비밀번호 하나로 **앱 실행 인증**과 **인증 정보 암호화**를 함께 한다. 첫 실행 때 비밀번호를 정하고, 이후 실행할
때마다 입력한다. 금고를 열 수 있으면 인증 통과다(비밀번호 해시를 따로 저장하지 않는다).

### 대상

| 암호화한다 (금고 안) | 암호화하지 않는다 |
|---|---|
| LLM API 키, 이미지·모델 서비스 토큰, 원격 서버 인증 정보, 그 밖에 사용자가 등록하는 비밀 값 | 작품 전체, 플랫폼 프리셋, 가이드라인, 이미지 라이브러리, LLM 연결 목록(주소·모델 이름), 테스트 기록, 임시 항목, 앱 설정, 출력 파일 |

- 기준: 그것만 있으면 남이 계정을 쓰거나 비용을 쓸 수 있는 것.
- 실행 인증은 앱 화면과 서버 API 진입을 막는 것이다. `data/`의 파일은 사람이 읽을 수 있는 평문 원칙을 따르므로 앱 밖에서는
  비밀번호 없이 읽힌다. 디스크 보호가 필요하면 OS 기능(BitLocker 등)이나 암호화 폴더 도구로 앱 폴더를 감싼다.

### 형식

위치: `config/vault.json`

```json
{
  "schema_version": 1,
  "kdf": {"name": "scrypt", "n": 131072, "r": 8, "p": 1, "salt": "…"},
  "wrapped_key": {"cipher": "AES-256-GCM", "nonce": "…", "data": "…"},
  "secrets": {"cipher": "AES-256-GCM", "nonce": "…", "data": "…"}
}
```

- 열쇠는 두 겹이다. 무작위 데이터 열쇠(DEK)로 `secrets`를 암호화하고, 비밀번호에서 scrypt로 만든 열쇠(KEK)로 DEK를
  감싸 `wrapped_key`에 둔다. 비밀번호를 바꾸면 `wrapped_key`만 다시 만든다.
- 저장할 때마다 nonce를 새로 만든다. 비밀번호가 틀리면 복호화가 실패한다.
- 복호화한 `secrets`는 이름 → 값 목록이다: `{"openai": {"kind": "llm_api_key", "value": "…", "note": "개인 계정"}}`.
  `kind`는 `llm_api_key`, `service_token`, `server_auth`, `other`.
- scrypt 매개변수는 파일에 함께 적으므로 나중에 강도를 올려도 기존 금고를 읽을 수 있다.

### 다른 파일에서 참조

평문 파일에는 값 대신 금고 항목 이름을 적는다.

```json
{"name": "OpenAI", "base_url": "https://api.openai.com/v1", "key": "secret:openai"}
```

### 규칙

- 복호화한 값은 서버 프로세스 메모리에만 두고, 앱을 끄면(또는 잠그면) 지운다. API 호출은 서버가 한다.
- 화면에는 가린 값(`sk-…abcd`)만 보낸다. 값을 다시 보려면 비밀번호를 다시 입력한다.
- 인증 정보를 로그, 오류 메시지, 테스트 기록, 스냅샷, 내보내기에 남기지 않는다. 요청 헤더는 기록하지 않고,
  응답이나 오류에 키 모양 문자열이 있으면 가린다.
- 연결 주소에 토큰이 들어 있으면(`?api_key=…` 등) 경고하고 금고로 옮기도록 안내한다.
- 비밀번호 입력이 틀리면 다시 시도할 때까지의 간격을 점점 늘린다.
- 일정 시간 쓰지 않으면 잠그는 기능을 둔다(기본은 꺼 둠).
- **비밀번호를 잊으면** 금고는 복구할 수 없다. "금고 초기화"로 새 비밀번호를 정하고 인증 정보를 다시 입력한다. 작품
  데이터는 암호화돼 있지 않으므로 잃는 것이 없다. 비밀번호를 정하는 화면에서 이를 안내한다.
- 개발 모드에서만 환경 변수 `ATELIERX_DEV_PASSWORD`로 자동 인증할 수 있다. 배포판에서는 동작하지 않는다.
- 서버 쪽 인증(세션 토큰, `127.0.0.1`에서만 받기)은 architecture.md에서 정한다.

## 데이터 루트

```text
<데이터 루트>/
├── atelierx.json                 데이터 루트 구조 버전 (layout_version)
├── platforms/<프리셋 ID>/        플랫폼 프리셋 (설정 화면에서 만든다)
│   ├── preset.json               플랫폼 규칙
│   └── guidelines/*.md           프리셋 가이드라인
├── guidelines/                   전역 가이드라인
│   ├── platform.md               (정해진 이름 → [가이드라인](#정해진-이름))
│   ├── compression.md
│   ├── image-prompt.md
│   ├── consistency.md
│   ├── jsx.md
│   └── authoring/<규모>.md       뼈대 작성 템플릿 (single, ensemble, simulation …)
├── providers.json                LLM 연결 목록과 작업별 모델 ([LLM 연결](#llm-연결))
├── personas.json                 테스트의 사용자 페르소나 목록 ([페르소나](#페르소나))
├── tokenizers/<이름>/            토크나이저 파일 (앱 포함분 + 사용자 추가)
├── usage/<연-월>.jsonl           LLM 사용량 기록 (내용 없이 토큰·비용만)
├── image/                        전역 이미지 라이브러리 (compose.json, expressions.json …, presets/)
├── tags/<이름>.csv               태그 사전 (기본 danbooru.csv + 사용자가 더한 것. 양식: defaults/tags/README.md)
├── cache/                        파생 데이터 (지워도 됨)
├── .trash/                       지운 작품·플랫폼 프리셋 ([휴지통](#휴지통))
└── works/<작품 폴더>/            작품 하나 = 챗봇 하나. 폴더 이름은 사용자가 정한다
```

### 페르소나

위치: `<데이터 루트>/personas.json`. 테스트 화면([08-chat-test](features/08-chat-test.md))에서 `{{user}}`가 될 인물의 목록이다.
모든 작품이 함께 쓰고, 작품마다 어느 것을 쓸지는 `state/ui.json`의 `persona_by_work`(작품 ID → 페르소나 ID)에 둔다. 작품 파일이
아니므로 내보내기·스냅샷에 들어가지 않는다.

```json
{
  "schema_version": 1,
  "personas": [
    {"id": "p-3fa2c1d0", "name": "소연", "description": "{{char}}의 대학 후배.\n말이 빠르고 존댓말을 쓴다.", "updated_at": "…"}
  ]
}
```

- `name`은 100자, `description`은 20,000자까지. 목록은 통째로 저장하고, 화면이 읽은 뒤 다른 곳에서 바뀌었으면 저장을 막는다.

## 작품 폴더

작품 폴더는 **사용자 트리**와 **앱 데이터 폴더(`.atelierx/`)**로 나뉜다. `.atelierx/`가 있는 폴더가 작품이다.

```text
works/청원고/
├── 메인.md                       ┐
├── 메인 (압축).md                │
├── 인물/                         │
│   ├── 한서윤.md                 │ 사용자 트리 — 구조·이름 자유
│   └── 김도현.md                 │ 항목 종류는 각 파일의 메타데이터로 정한다
├── 세계관/학교.md                │
├── UI/상태창.jsx                 │
├── 메모/떡밥 정리.md             ┘
└── .atelierx/                    앱 데이터 (트리에 보이지 않음)
    ├── work.json                 작품 정보·설정 (작품 ID 포함)
    ├── covers.zip                작품 카드용 커버 사본·순서·대표
    ├── relations.json            관계도 (참고용)
    ├── glossary.json             용어집
    ├── consistency.json          모순 검사에서 무시한 문제
    ├── guidelines/*.md           작품별 가이드라인 (전역·플랫폼 프리셋을 덮어씀)
    ├── image/                    이미지 데이터 ([이미지 데이터](#이미지-데이터))
    │   ├── *.json                작품 공용 이미지 라이브러리 (전역을 덮어씀)
    │   └── characters/<캐릭터 ID>/
    ├── jsx/<JSX ID>/props/       JSX 예시(컴포넌트 호출)
    ├── tests/runs/<시각>.jsonl   테스트 화면의 대화 기록
    ├── agent/<대화 ID>.jsonl     에이전트 대화 기록
    ├── drafts/                   검토 대기 중인 임시 항목
    ├── trash/                    작품 안에서 지운 것
    └── history/                  스냅샷 저장소
```

- 화면 왼쪽 파일 트리는 `.atelierx/`를 뺀 작품 폴더 전체를 보여 준다. 관계도, 용어집, 이미지 데이터, 임시 항목, 휴지통은
  각 전용 화면에서 다룬다.
- 트리에서 **항목**은 `.md`와 `.jsx` 파일이다. 그 밖의 파일은 트리에 보이지만 앱이 처리하거나 내보내지 않는다.
- 파일·폴더 이름에는 Windows에서 쓸 수 없는 문자(`\ / : * ? " < > |`)를 쓸 수 없다. 같은 폴더에 같은 이름(대소문자 무시)은
  둘 수 없다. 사용자 트리에 `.atelierx`라는 이름은 쓸 수 없다.
- 스냅샷에 들어가는 것: 사용자 트리의 **항목**(`.md`·`.jsx`)과 `.atelierx/`의 파일(빼는 것: `tests/runs/`, `agent/`, `drafts/`,
  `trash/`, `history/`). 항목이 아닌 파일(이미지, 빌드 결과, 스크립트 등)은 이력에 넣지 않는다.

### work.json

위치: `.atelierx/work.json`

```json
{
  "schema_version": 1,
  "layout_version": 1,
  "id": "W001",
  "tags": ["학원물"],
  "scale": "ensemble",
  "language": "ko",
  "overrides": {},
  "char": null,
  "llm_consent": ["openrouter"],
  "order": {
    "": ["메인.md", "인물", "세계관", "UI"],
    "인물": ["한서윤.md", "김도현.md"]
  },
  "created_at": "2026-10-02T14:00:00+09:00",
  "updated_at": "2026-10-02T14:00:00+09:00"
}
```

| 필드 | 뜻 |
|---|---|
| `layout_version` | 작품 폴더 구조의 버전([버전](#버전)). |
| `id` | 작품 ID([ID](#id)). 출력 경로, LoRA 파일 이름 등에 쓴다. 작품 이름은 폴더 이름이다. |
| `tags` | 작품 태그. 플랫폼 프리셋 ID와 같은 태그는 그 프리셋을 연결해 설정을 상속받는다([플랫폼 프리셋](#플랫폼-프리셋)). 나머지는 분류용 자유 태그. 새 작품에는 설정의 `default_platform_preset`이 있으면 그 ID가 들어간다. |
| `scale` | 챗봇 규모: `single`(주인공 1명), `ensemble`(고정 인물 여럿), `simulation`(다수 NPC·시스템 중심). 작성 지원과 검사 기준이 달라진다. |
| `language` | 본문 언어. LLM 지시문, 검사 기준, 섹션 이름 기본값에 쓴다. |
| `overrides` | 상속받은 플랫폼 프리셋 값 중 이 작품만 바꿀 값. `preset.json`과 같은 키 구조이고, 비어 있으면 상속값 그대로. |
| `char` | `{{char}}`가 가리킬 캐릭터 ID([예약 참조](#예약-참조)). 주로 `single` 작품에서 쓴다. |
| `llm_consent` | 이 작품의 내용을 보내도 된다고 동의한 외부 LLM 연결 ID 목록([LLM 연결](#llm-연결)). |
| `order` | 파일 트리의 순서. 키는 작품 폴더 기준 폴더 경로(`""`는 최상위), 값은 그 안의 이름 순서. 없는 폴더나 목록에 없는 이름은 이름순으로 뒤에 둔다. 내보내기 순서에도 쓴다. |

### 작품 커버

`.atelierx/covers.zip`에 저장한다. 커버가 없는 작품에는 파일이 없어도 된다. ZIP의 `manifest.json`은
`{schema_version: 1, items: [{id, name}], primary_id}`를 담는다. `items`의 배열 순서가 표시 순서다.
`id`는 정규화된 WebP 사본의 SHA-256(64자리 소문자 16진수)이며, 각 파일은 `<id>.webp`로 보관한다.
`name`은 원래 파일 이름을 표시하는 데 쓴다. 첫 사본을 대표로 정하고, 대표를 지우면 남은 첫 사본을 사용한다.

로컬 파일과 현재 작품의 갤러리(캐릭터 결과·작품 안 단일 결과)에서 최대 16장을 추가할 수 있다. 입력은 32MiB 이하의
정지 PNG·WebP·JPEG이며, 사본은 방향을 보정하고 긴 변이 최대 960px인 메타데이터 없는 WebP로 저장한다. 같은 사본은
중복 저장하지 않는다. ZIP은 원자적으로 교체하며 추가·수정에는 manifest 리비전(`base_revision`)을 검사한다.

커버는 작품 데이터로 복제·휴지통 복원·꾸러미·스냅숏에 포함된다. 생성 이미지를 제외하는 꾸러미에도 사본은 포함된다.
스냅숏에서는 커버 파일 전체를 한 단위로 복원한다.

### 항목

사용자 트리의 `.md`·`.jsx` 파일이 항목이다. 파일을 만드는 방법은 하나다(트리에서 "새 파일"). 종류는 만든 뒤 편집기 상단
폼의 **종류** 드롭다운에서 고른다.

| 종류 (`kind`) | 파일 | 내보내기 | ID 권유 형식 | 상단 폼 | 넘어갈 화면 |
|---|---|---|---|---|---|
| `lorebook` (기본) | `.md` | 로어북 항목 | `L001` | ID, 키워드, 우선순위, 항상 넣기, 사용 | — |
| `character` | `.md` | 로어북 항목 | `C001` | 위와 같음 | 이미지 디자인(이미지 프롬프트 변환) |
| `main` | `.md` | 메인 프롬프트 | `M001` | ID, 사용 | — |
| `start` | `.md` | 시작 상황 | `S001` | ID, 사용 | — |
| `jsx` | `.jsx` | 컴포넌트 | `J001` | ID, 기본 예시 props, 사용 | JSX 미리보기·props 테스트 |
| `note` | `.md` | 내보내지 않음 | (선택) | ID(선택) | — |

- 새 `.md` 파일은 `lorebook`으로 시작한다.
- `.md` 종류끼리는 자유롭게 바꾼다. `jsx`로 바꾸거나 `jsx`에서 다른 종류로 바꾸면 확장자도 바뀌며, 본문이 비어 있지 않으면
  확인을 받는다.
- **사용(`enabled`)**: `false`면 내보내기·테스트·용량 합계에서 뺀다. 원본과 압축본을 함께 두는 경우처럼 같은 내용의
  여러 판을 보관할 때 쓴다. 기본은 `true`.
- **메인 프롬프트**는 여러 개 둘 수 있지만 사용 중(`enabled: true`)인 것은 하나여야 한다. 0개이거나 둘 이상이면 규칙 검사에서
  알린다.
- **시작 상황**은 대화가 시작되는 장면으로, 챗봇이 첫 턴에 보내는 글이다. 여러 개를 둘 수 있고 사용 중인 것이 여럿이어도
  된다(플랫폼에서 사용자가 하나를 골라 시작).
  테스트는 사용 중인 시작 상황 중 하나를 골라 봇의 첫 응답으로 쓴다(없으면 사용자가 먼저 말한다).

#### `.md` 항목의 메타데이터

본문 앞에 YAML 메타데이터(front matter)를 둔다. 읽을 때는 표준 YAML로 읽고, 앱이 쓸 때는 문자열·숫자·참/거짓·목록만
쓴다. 다시 쓸 때 키 순서와 모르는 필드를 보존한다. 화면에서는 메타데이터를 편집기 상단 폼으로 보여 주고, 폼에 없는
필드는 "기타" 칸에 원문으로 보여 준다.

```markdown
---
schema_version: 1
id: C001
kind: character
keywords: [서윤, 한서윤, 반장]
priority: 100
always: false
---
## 식별
…
## 외모
…
## 의상
### 평상복
…
### 교복
…
```

| 필드 | 대상 종류 | 뜻 |
|---|---|---|
| `id` | 전부 (`note`는 선택) | 항목 ID([ID](#id)). |
| `kind` | 전부 | 종류. 없으면 `lorebook`. |
| `enabled` | 전부 (`note` 제외) | 사용 여부. 없으면 `true`. |
| `keywords` | `lorebook`, `character` | 활성화 키워드 목록(여러 개). 테스트와 내보내기에서 쓴다. |
| `priority` | `lorebook`, `character` | 활성화된 항목이 예산을 넘을 때 남길 순서(높을수록 먼저). [로어북 활성화](#로어북-활성화) 참조. |
| `always` | `lorebook`, `character` | 키워드와 관계없이 항상 넣을지. |
| `activation` | `lorebook`, `character` | 항목별 활성화 옵션. **예약된 구조이며 아직 쓰지 않는다**. [로어북 활성화 옵션](#로어북-활성화-옵션-예약) 참조. |

- 용량은 **메타데이터를 뺀 본문**으로 센다. 세는 방식은 플랫폼 프리셋이 정한다.
- 로어북의 기본 구성은 **이름(파일 이름)**, **내용(본문, Markdown)**, **활성화 키워드** 세 가지다. 나머지 필드는 선택이다.
- 키워드는 본문이 아니라 상단 폼의 키워드 입력란에서 따로 입력한다. 입력하고 엔터를 누르면 하나가 확정되어 칩으로
  표시되고 다음 키워드를 이어서 입력한다. 저장은 YAML 목록이므로 키워드 안에 쉼표가 있어도 된다. 앞뒤 공백은 지우고,
  같은 키워드(대소문자 구분은 플랫폼 프리셋 `lorebook.case_sensitive`를 따름)는 한 번만 넣는다.

#### `.jsx` 항목의 메타데이터

`.jsx` 파일에는 YAML 머리를 둘 수 없으므로 파일 맨 앞 주석 블록에 같은 형식으로 둔다. 내보낼 때는 이 블록을 뗀다.

```jsx
/*---
schema_version: 1
id: J001
kind: jsx
default_props: basic
---*/
function StatusPanel(props) {
  …
}
```

| 필드 | 뜻 |
|---|---|
| `default_props` | 미리보기에서 처음 열 예시 이름. 대화 테스트는 이 예시의 첫 호출에서 기본 props를 읽는다. |

- 예시 props는 `.atelierx/jsx/<JSX ID>/props/`에 둔다([JSX 예시 props](#jsx-예시-props)). 파일을 옮기거나
  이름을 바꿔도 ID로 따라온다.
- 플랫폼 규칙(가져오기 금지 등)은 플랫폼 프리셋의 `jsx` 항목으로 검사한다. 검사와 미리보기는 [07-jsx](features/07-jsx.md).

### ID

| 대상 | 저장 위치 | 권유 형식 |
|---|---|---|
| 작품 | `.atelierx/work.json`의 `id` | `W001` |
| 항목 | 항목 메타데이터의 `id` | 종류별: `M001`, `S001`, `L001`, `C001`, `J001` ([항목](#항목)) |
| 로어북 없는 인물 | `.atelierx/relations.json`의 `people` | `N01` |

- 편집기 상단 폼에서 입력한다. 입력란에는 종류에 맞는 다음 번호를 placeholder로 보여 주고, 비워 두면 저장할 때 그 값을 쓴다.
  권유 형식과 다른 값을 직접 넣어도 된다. 종류를 바꿔도 이미 정한 ID는 바뀌지 않는다.
- 쓸 수 있는 문자: 영문, 숫자, `_`, `-`, 1~32자. 폴더 이름·출력 파일 이름·LoRA 파일 이름에 쓰이기 때문이다.
- 작품 ID는 데이터 루트 안에서, 항목 ID는 작품 안에서 유일하다. 대소문자만 다른 ID는 같은 것으로 본다.
- **ID 바꾸기**는 연결 갱신 작업이다. 영향받는 곳(관계도, 이미지 데이터, JSX 예시 props, 출력 폴더, 데이터셋·학습
  기록, 임시 항목)을 보여 주고 확인을 받은 뒤, `before_bulk` 스냅샷을 만들고 한꺼번에 바꾼다. 이미 만든 LoRA 파일은 이름을
  바꾸지 않고 참조만 갱신한다.
- **작품 복제**: 새 작품 ID를 정한다(placeholder로 다음 번호 권유). 항목 ID는 작품 안에서만 유일하면 되므로 그대로 둔다.
  `.atelierx/`의 `history/`, `drafts/`, `trash/`, `tests/runs/`는 복사하지 않는다. 출력 루트의 파일은 복사하지 않으며, 복제본의
  이미지 데이터에 있는 큰 파일 참조는 원본 작품의 파일을 그대로 가리킨다.

### 예약 참조

챗봇 플랫폼에서 널리 쓰는 두 이름을 예약 참조로 고정한다. 항목 ID가 아니므로 ID 규칙을 따르지 않고, 사용자가 만들거나 지울 수 없다.

| 참조 | 뜻 |
|---|---|
| `{{user}}` | 챗봇을 쓰는 사람(사용자). 모든 작품에서 쓸 수 있다 |
| `{{char}}` | 1:1 대화(`scale: single`)에서 사용자가 대화하는 상대 캐릭터. `work.json`의 `char`가 가리키는 캐릭터 항목이다 |

- 본문, 시작 상황, 키워드, 관계도(`from`, `to`, `subject`)에서 쓸 수 있다.
- `work.json`의 `char`: `{{char}}`가 가리킬 캐릭터 ID. `single` 작품에서 캐릭터가 하나뿐이면 앱이 그 캐릭터로 채운다. `single`이
  아닌 작품에서 본문에 `{{char}}`가 있으면 규칙 검사가 알린다(누구인지 정할 수 없음).
- 테스트는 맥락을 보낼 때 `{{user}}`를 페르소나 이름으로, `{{char}}`를 그 캐릭터의 이름(파일 이름)으로 바꾼다
  ([08](features/08-chat-test.md)). 내보내기는 바꾸지 않고 그대로 둔다(플랫폼이 바꾼다).
- 압축의 누락 검사와 이름 일괄 변경은 예약 참조를 이름으로 다룬다(지우거나 바꾸지 않는다).
- 예약 참조 바로 뒤에 조사를 붙이면(`{{user}}는`) 바뀔 이름의 받침에 따라 어색해진다. "사용자({{user}})는"처럼 조사가 예약 참조에
  붙지 않게 쓰는 것을 권한다. 규칙 검사는 예약 참조 바로 뒤의 조사를 정보 수준으로 알린다.

### 섹션

캐릭터 본문은 2단계 제목(`##`)으로 섹션을 나눈다. 섹션 안의 3단계 제목(`###`)은 소제목이다(예: 의상 여러 벌).
앱은 섹션을 **키**로 다루고, 키에 맞는 제목 글자는 작품 언어로 정한다.

| 키 | 기본 제목 (`ko`) | 기본 제목 (`en`) | 쓰는 곳 |
|---|---|---|---|
| `identity` | 식별 | Identity | 작성 지원 |
| `appearance` | 외모 | Appearance | 작성 지원 |
| `outfit` | 의상 | Outfit | 작성 지원 |

- 섹션은 권장 구성일 뿐 필수가 아니다. 이미지 프롬프트 변환은 0.3.0부터 섹션을 읽지 않고 본문 전체나 고른 범위를 쓴다(#150).
- 기본 제목은 앱이 언어별로 가진다. 작성 도우미가 뼈대를 만들 때 이 제목을 권한다.
- 0.3.0 전의 `work.json`에 있던 `character_sections`(섹션 제목 바꾸기)는 작품 설정에서 빠졌다. 값이 남아 있으면 예전 형식
  디자인의 상태를 판단할 때만 읽는다.
- 앱은 새 파일에 섹션 뼈대를 자동으로 넣지 않는다. 권장 구성은 샘플 작품으로 보여 준다.

### JSX 예시 props

위치: `.atelierx/jsx/<JSX ID>/props/<예시>.txt`

예시 이름은 파일 이름이다. 내용은 **응답에 쓰는 그대로의 컴포넌트 호출**이다. props는 작품에 연결된 플랫폼 프리셋의
`jsx.response`로 읽는다(실제 응답과 같은 방식). 호출을 여러 개 쓰거나 응답 문장째 적어도 되며, props가 필요한 곳(대화 테스트의
기본 props, 프롬프트용 문구 만들기)은 첫 번째 호출을 쓴다. 미리보기에서 전환하며 쓰고, 테스트 응답에서 꺼낸 props와 비교할 때
기본 예시(`default_props`)를 기준으로 쓴다.

```text
<StatusPanel data='{"location": "교실", "time": "08:40", "affinity": {"C001": 12}}' />
```

- 이전 형식(`<예시>.json`, props 그대로의 JSON)도 읽는다. 화면에는 호출로 바꿔 보여 주고, 저장하면 `.txt`로 바뀐다.

- 챗봇 응답에 컴포넌트를 넣는 형식은 메인 프롬프트·로어북 본문에 사용자가 쓴 문구가 원본이다. 앱은 컴포넌트별 형식 정보를 따로
  저장하지 않는다. 응답 속 표기를 읽는 규칙은 플랫폼 프리셋의 `jsx.response`([구성](#구성)).

### 관계도

위치: `.atelierx/relations.json`

인물 사이의 관계·호칭과 기준 사실을 모아 보는 **참고용** 데이터다. 관계의 원본은 각 캐릭터 로어북과 메인 프롬프트의 본문이고,
관계도는 내보내기·테스트 맥락에 들어가지 않는다. 화면은 그림(인물 노드와 방향 있는 관계 화살표)과 표 두 가지로 보여 준다.

```json
{
  "schema_version": 1,
  "people": [
    {"id": "N01", "name": "담임 선생님", "note": "로어북 없는 인물"}
  ],
  "relations": [
    {"from": "C001", "to": "C002", "kind": "친구", "calls": "도현아", "note": "초등학교부터"},
    {"from": "C001", "to": "{{user}}", "kind": "반 친구", "calls": "전학생"}
  ],
  "facts": [
    {"subject": "C001", "key": "나이", "value": "17"}
  ],
  "layout": {"C001": {"x": 120, "y": 80}}
}
```

- 인물은 `{{user}}`, 작품의 캐릭터 항목 전부(자동, 이름은 파일 이름), `people`에 적은 로어북 없는 인물(`N##`, 이 경우에만
  `name`을 적음) 순으로 보인다. `{{user}}`와 `{{char}}`는 적지 않아도 쓸 수 있는 예약 참조다([예약 참조](#예약-참조)).
- `relations`는 방향이 있다(`calls`는 from이 to를 부르는 호칭). 서로 다른 관계는 두 줄로 쓴다.
- `facts`는 인물별 기준 사실(나이, 학년, 소속 등)이다. 모순 검사가 본문과 비교하는 기준으로 쓴다.
- `layout`은 그림 보기에서 사용자가 옮긴 노드 위치다. 없으면 원형으로 자동 배치한다.
- 관계·사실이 없는 인물 ID를 가리키면 규칙 검사가 오류로 알린다.

### 용어집

위치: `.atelierx/glossary.json`

```json
{
  "schema_version": 1,
  "terms": [
    {"use": "청원고", "avoid": ["청원고등학교", "청원 고교"], "note": "학교 이름은 줄여 쓴다"}
  ]
}
```

- `use`는 쓸 표기, `avoid`는 피할 표기. 규칙 기반 검사가 본문에서 `avoid`를 찾아 알린다([04-authoring](features/04-authoring.md)).
- 용어집의 `use`와 관계도의 이름·호칭은 압축의 누락 검사에서 "이름"으로 쓰인다.

### 모순 검사 기록

위치: `.atelierx/consistency.json`

```json
{
  "schema_version": 1,
  "ignored": [
    {"hash": "…", "items": ["C001", "L003"], "quote": "열여덟 살", "note": "작중 1년 뒤 시점이라 맞음", "at": "2026-10-03T10:00:00+09:00"}
  ]
}
```

- 사용자가 "무시"한 문제. `hash`는 문제 종류·관련 항목·근거 인용으로 만든다. 다음 검사에서 같은 해시의 문제는 접어서 보여 준다.

### 테스트 기록

위치: `.atelierx/tests/runs/<시각>.jsonl`

테스트 화면([08-chat-test](features/08-chat-test.md))의 대화를 한 줄에 한 턴으로 남긴다: 보낸 맥락 요약(불러온 메인 프롬프트·로어북,
예산 때문에 빠진 항목, 크기), 응답 속 컴포넌트 호출, 모델, 응답, 걸린 시간. 스냅샷에 넣지 않는다. 최근 100개를 남긴다.

### 테스트 세트

위치: `.atelierx/tests/sets.json`, 실행 기록 `.atelierx/tests/runs/<시각>-<세트 ID>.json`

```json
{"schema_version": 1, "sets": [{"id": "a1b2c3d4", "name": "첫 만남", "start": "시작 상황.md",
  "persona": {"name": "도윤", "description": "…"}, "inputs": ["안녕하세요", "…"], "updated_at": "…"}]}
```

- 실행 기록: `set`(실행 때의 세트), `model {provider, name, model}`, `snapshot {id, created_at, label}`(원고 시점), `started_at`,
  `finished_at`, `status`(`running`·`done`·`stopped`·`error`), `turns [{input, reply, error}]`. 세트마다 최근 50개.
- 세트·실행 기록은 스냅샷에 넣지 않는다(`tests/runs/`는 빼고, `sets.json`은 작품 앱 데이터로 들어감).

### 에이전트 대화

위치: `.atelierx/agent/<대화 ID>.jsonl` (대화 ID는 `<시각>-<무작위 4자>`)

에이전트 패널([11-agent](features/11-agent.md))의 대화 하나가 파일 하나다. 한 줄에 사건 하나를 덧붙여 쓰고, 읽을 때 차례로 적용한다.
스냅샷·내보내기에 넣지 않고 자동으로 지우지 않는다.

```jsonl
{"type": "meta", "mode": "character", "title": "말투 다듬기", "scope": {"kind": "file", "paths": ["인물/한서윤.md"]}, "at": "…"}
{"type": "user", "text": "말투를 조금 더 건조하게", "attachments": [{"path": "인물/한서윤.md", "from": 12, "to": 30}], "at": "…"}
{"type": "assistant", "text": "…<<<file path=\"인물/한서윤.md\">>>…<<<end>>>", "model": {"provider": "local", "name": "…"},
 "finish_reason": "stop", "context": {"files": 1, "tokens": 1820, "omitted": []},
 "proposals": [{"n": 1, "path": "인물/한서윤.md", "new": false, "truncated": false, "base_hash": "…", "warnings": []}], "at": "…"}
{"type": "proposal", "turn": 2, "n": 1, "draft_id": "20261005T142233-agent_file-a1b2"}
{"type": "meta", "title": "한서윤 말투"}
```

| 사건 | 뜻 |
|---|---|
| `meta` | 대화 정보. 첫 줄은 모드·범위·만든 시각, 뒤의 `meta`는 바뀐 필드만(이름·범위 바꾸기). |
| `user` | 사용자 메시지와 첨부(경로, 줄 범위 `from`·`to`; 없으면 파일 전체). |
| `assistant` | 응답 원문, 쓴 모델, 끝난 이유(`stop`·`length` 등), 보낸 맥락 요약, 응답에서 읽은 제안 목록. `base_hash`는 응답을 받은 때의 원본 해시(새 파일이면 없음). |
| `proposal` | 제안을 검토로 보냄. `turn`은 0부터 센 줄 순서가 아니라 `user`·`assistant` 턴 번호(1부터). |

- 제안의 `warnings`: `shrunk`(원본의 60% 미만), `omission`(생략 표시), `id_changed`, `kind_changed`.
- 인증 정보는 남기지 않는다.

### 임시 항목

위치: `.atelierx/drafts/<시각>-<종류>.json`

LLM 결과처럼 사람이 확인하기 전의 임시 항목을 보관한다. 원본에 반영하기 전까지는 여기에만 있다. 작품 폴더 안에 두어
작품과 함께 옮겨지지만, 파일 트리·내보내기·스냅샷에는 넣지 않는다.

```json
{
  "schema_version": 1,
  "kind": "compression",
  "target": {"id": "C001", "path": "인물/한서윤.md", "base_hash": "…"},
  "guidelines": [
    {"name": "platform.md", "from": "preset:cafe-bot", "hash": "…"},
    {"name": "compression.md", "from": "global", "hash": "…"}
  ],
  "model": {"provider": "local", "name": "…"},
  "request": {"target_size": 4275, "keep": [5, 6], "feedback": []},
  "blocks": [{"n": 1, "start": 0, "end": 12, "hash": "…"}],
  "candidates": [
    {"round": 1, "note": "어투 유지, 배경 일화 축약", "size": 3820,
     "blocks": [{"from": 1, "to": 1, "text": "…"}, {"from": 3, "to": 4, "text": "…"}, {"from": 7, "to": 7, "text": null}],
     "checks": {"missing": [{"kind": "number", "value": "17", "block": 2}]}}
  ],
  "composition": null,
  "status": "pending",
  "cost": {"input_tokens": 0, "output_tokens": 0, "usd": 0},
  "created_at": "2026-10-02T15:00:00+09:00"
}
```

| 필드 | 뜻 |
|---|---|
| `kind` | 종류: `compression`(압축 후보), `image_prompt`(이미지 프롬프트 변환), `jsx_prompt`(JSX 프롬프트용 문구), `authoring`(뼈대 작성 초안), `relations`(본문에서 찾은 관계 후보), `consistency`(모순 검사 결과), `agent_file`(에이전트의 파일 전체 교체 제안: `candidates[0].text`가 새 내용 전체, `request`에 대화 ID·턴·경고와 응답 때의 원본 `original`, 새 파일이면 `target.new: true`). 종류마다 검토 화면이 다르다. |
| `target` | 대상. `id`로 찾고 `path`는 표시용. `base_hash`는 만들 때의 대상 본문 해시. |
| `guidelines` | 사용한 가이드라인 목록: 이름, 찾은 위치(`work`, `preset:<ID>`, `global`), 그때의 해시. |
| `model` | 사용한 LLM 연결과 모델. |
| `request` | 작업 설정(종류마다 다름). 압축은 목표 용량, 잠근 블록 번호(`keep`), 다시 만들기 때 덧붙인 요청 목록. |
| `blocks` | 압축에서 원본을 나눈 블록 목록: 번호, 본문 안 시작·끝 위치, 해시. 원본이 바뀌었을 때 그대로인 블록을 알아낸다. |
| `candidates` | 후보 목록. `round`는 몇 번째 만들기에서 나왔는지(다시 만들기도 같은 임시 항목에 쌓임), `size`는 플랫폼 세는 방식의 용량, `blocks`는 원본 블록 범위(`from`~`to`)별 결과(`null`은 삭제), `checks`는 누락 검사 결과. 블록 단위가 아닌 작업은 `text` 하나로 둔다. |
| `composition` | 검토 중인 채택안(블록별 선택과 직접 수정한 내용). 검토 탭을 닫았다 열어도 이어서 할 수 있게 저장한다. |
| `status` | `pending`(검토 대기), `applied`(채택), `discarded`(버림). |
| `cost` | 외부 API를 쓴 경우의 사용량·비용. |

- 채택할 때 대상 본문이 `base_hash`와 다르면 "만든 뒤 원본이 바뀜"을 경고한다.
- 본문 후보(압축 등)는 **원본에 덮어쓰기** 또는 **새 파일로 저장** 중 고른다. 새 파일로 저장하면 같은 종류의 새 항목이 원본
  옆에 생기고, 원본과 새 항목 중 어느 쪽을 사용(`enabled`)할지 고른다.
- 원본에 쓰기 직전에 `before_llm` 스냅샷을 만들고 `status`를 `applied`로 바꾼다.
- `applied`·`discarded`는 30일 뒤 자동으로 지운다. `pending`은 지우지 않는다.

## 이미지 데이터

캐릭터의 정체(ID, 이름)는 캐릭터 항목에만 있다. 이미지 데이터는 "이 캐릭터를 어떻게 그리나"만 담고 캐릭터 ID로
연결한다. 캐릭터 본문(글)과 이미지 프롬프트(태그)는 같은 내용의 다른 표현이며, 태그의 바탕이 된 본문 조각(원문)으로 연결한다.

```text
인물/한서윤.md  (id: C001, kind: character)
  ▼ 이미지 프롬프트 변환 (본문 전체 또는 고른 범위, 원문 조각을 source로 남김) → 임시 항목에서 검토·채택
.atelierx/image/characters/C001/design.json
  ▼ 생성 (의상 × 표정 × 그림체 프리셋)
<출력 루트>/W001/C001/images/…  (이미지마다 생성 기록 .json) + <출력 루트>/reviews.json (검수)
  ▼ 검수 통과 이미지 선택
.atelierx/image/characters/C001/datasets/D001.json
  ▼ 학습
.atelierx/image/characters/C001/lora/runs/R001.json  →  <LoRA 폴더>/W001_C001_R001-e40.safetensors
  ▼ 등록
.atelierx/image/characters/C001/lora/models.json  →  다음 생성에 적용
```

```text
.atelierx/image/
├── *.json                        작품 공용 라이브러리 (전역을 덮어씀)
├── board.json                    완성도 보드: 캐릭터별로 필요 없다고 표시한 조합
└── characters/<캐릭터 ID>/
    ├── design.json               캐릭터 디자인: 외모·의상 프롬프트
    ├── datasets/<D###>.json      학습 데이터셋
    └── lora/
        ├── runs/<R###>.json      학습 기록
        └── models.json           쓸 LoRA 목록
```

### 완성도 보드

캐릭터마다 필요한 조합은 디자인의 의상 × 작품에서 쓰는 표정 라이브러리다. 필요 없는 조합만 `board.json`에 적는다.

```json
{"schema_version": 1, "characters": {"C001": {"excluded": ["o02/angry", "o02/sad"]}}}
```

- 조합은 `<의상 ID>/<표정 ID>`. 상태(미생성·생성됨·채택·제외, 대기열 장수)는 갤러리·검수 기록·생성 대기열에서 그때그때 계산하고 저장하지 않는다.
- 제외한 조합은 진행률과 채택 이미지 내보내기의 누락 목록에서 빠진다.

### 범위와 덮어쓰기

이미지 프롬프트 재료는 세 범위에 둘 수 있다. 같은 종류·같은 id면 **캐릭터 → 작품 → 전역** 순서로 먼저 찾은 것을 쓴다
(가이드라인과 같은 규칙).

| 범위 | 위치 |
|---|---|
| 전역 | `<데이터 루트>/image/` |
| 작품 | `<작품 폴더>/.atelierx/image/` |
| 캐릭터 | `<작품 폴더>/.atelierx/image/characters/<캐릭터 ID>/design.json` (외모·의상만) |

### 캐릭터 디자인

위치: `design.json`

```json
{
  "schema_version": 1,
  "trigger": "w001_c001",
  "appearance": {
    "prompt": ["1girl", "black hair", "long hair", "brown eyes"],
    "negative": [],
    "source": {"spans": [{"text": "허리까지 오는 검은 생머리, 갈색 눈.", "by": "auto"}]}
  },
  "outfits": {
    "o01": {
      "name": "평상복",
      "code": "casual",
      "slots": {
        "top": {"prompt": ["white blouse"]},
        "bottom": {"prompt": ["black pencil skirt"]},
        "shoes": {"ref": "work:loafers"}
      },
      "negative": ["necklace"],
      "source": {"spans": [{"text": "흰 블라우스와 검은 펜슬 스커트, 로퍼.", "by": "pick"}]}
    }
  },
  "default_outfit": "o01"
}
```

| 필드 | 뜻 |
|---|---|
| `trigger` | LoRA 학습·생성에 쓰는 캐릭터 고유 단어. 기본 제안값은 `<작품 ID>_<캐릭터 ID>`(소문자), 수정 가능. |
| `appearance` | 외모 태그와 negative. |
| `outfits` | 의상. 키가 의상 id(앱이 `o01`, `o02` …로 제안, 고칠 수 있음). `name`은 표시 이름(보통 본문의 소제목). `code`는 배포 경로에 쓰는 코드(선택, [배포 코드](#배포-코드)). `slots`의 부위 이름과 순서는 `compose.json`의 `slots`. |
| `slots.<부위>` | 프롬프트를 바로 적거나(`prompt`), 공용 의상 부위를 참조한다(`ref`: `work:<id>` 또는 `global:<id>`). |
| `source` | 태그의 바탕이 된 본문 조각(원문) 목록 `spans: [{text, by}]`. `by`는 `auto`(본문 전체 변환이 근거로 옮긴 문장) 또는 `pick`(사람이 고른 범위). 없으면 직접 편집한 부분이다. 아래 상태 판단에 쓴다. |
| `default_outfit` | 의상을 고르지 않았을 때 쓸 의상. |

- 프롬프트가 특정 모델 계열용이면 해당 항목에 `"model_family": "<이름>"`을 둔다(선택).
- 상태(#150): 원문 조각이 모두 지금 본문에 그대로 있으면 **최신**(줄바꿈·공백 차이는 무시), 하나라도 바뀌었거나 없으면 **본문 바뀜**,
  `source`가 없으면 **직접 편집**, 변환은 했지만 본문에서 찾은 근거 문장이 없으면(`spans`가 빔) **근거 없음**.
- `pick` 조각이 있거나 직접 편집한 부분은 본문 전체 변환을 다시 해도 검토에서 기본으로 기존 값을 유지한다. 채택할 때 사람이 바꿀 수 있다.
- 본문 전체 변환은 의상을 이름으로 짝짓는다. 같은 이름의 의상은 같은 id를 유지하고, 새 이름만 새 의상이 된다. 변환 결과에 없는 의상은 지우지 않는다.
- 예전 형식(0.3.0 전): `source`가 `{section, heading?, hash}`(섹션 키, 소제목, 그때의 섹션 해시)다. 읽을 때 그 섹션을 찾아 해시를 비교해
  최신·본문 바뀜·연결 끊김(섹션을 찾지 못함)을 보여 준다. 다시 변환하면 새 형식으로 바뀐다. 해시를 알 수 없는 예전 디자인(값이
  `"sample"`처럼 해시가 아님)은 샘플 설치·작품 가져오기 때 지금 본문으로 다시 계산한다.

### 배포 코드

표정과 의상은 내부 id(`smile`, `o01`)와 별도로 **배포 코드**(`code`)를 가질 수 있다. 채택 이미지를 배포 대상에 올릴 때 경로에
쓰는 값이다([배포 대상](#배포-대상)).

- 사용자가 정한다. 자릿수·문자 종류 제한이 없고(예: `001`, `smile_a`), 경로에 쓸 수 없는 문자(`/ \ : * ? " < > |`, 앞뒤 공백,
  `.`·`..`)만 막는다.
- 같은 코드를 막지 않는다. 표정은 같은 범위(전역·작품 라이브러리를 합친 것)에서, 의상은 같은 캐릭터 안에서 겹치면 편집 화면에
  알린다. 겹친 코드로 배포 경로가 같아지면 업로드 미리보기의 충돌 검사에서 다시 막는다.
- 비어 있을 수 있다. 내부 id로 대신 채우지 않고, 업로드 미리보기에서 코드가 없는 이미지로 표시한다.
- 기본 라이브러리의 표정은 `001`부터 순서대로 코드를 갖는다.
- id를 바꾸지 않으므로 출력 폴더, 검수·채택 기록, 완성도 보드는 그대로다.

### 라이브러리

위치: `image/*.json`, 전역·작품 공통

종류마다 파일 하나다. 항목 id는 `items`의 키다.

| 파일 | 내용 | 항목의 주요 필드 |
|---|---|---|
| `compose.json` | 조합 규칙 (전역만) | `order`(조합 순서), `slots`(의상 부위와 순서), `ratings`(표정 등급과 순서), `targets`(사용 대상 목록) |
| `expressions.json` | 표정 | `name`, `code`(배포 코드, 선택), `rating`, `prompt`, `negative`, `composition`(어울리는 구도 id) |
| `compositions.json` | 구도·배경 | `name`, `prompt`(프레이밍·배경 태그), `negative`, `suggest_slots`(이 구도에서 보이는 의상 부위, 비면 전부), `hide_outfit`(선택, `true`면 의상 칸과 의상 negative를 넣지 않음) |
| `common.json` | 공통 프롬프트 | `name`, `target`(`positive`·`negative`), `prompt` |
| `outfits.json` | 공용 의상 부위 | `name`, `slot`, `prompt`, `negative` |
| `presets/<id>.json` | 그림체 프리셋 (전역만) | 서비스·모델 계열, 생성 설정, artist 태그, 태그, 기본 공통 id. [아래](#그림체-프리셋) |
| `workflows/<이름>.json` | 워크플로 틀 (전역만) | 이미지 생성 서버의 워크플로. 자리표시(프롬프트, negative, 시드, 크기, 모델, LoRA 목록)를 앱이 채운다. 모델 계열마다 하나 |

```json
{
  "schema_version": 2,
  "items": {
    "7d9546be-d620-5d58-a411-7d7553167200": {"name": "무표정", "code": "001", "rating": "general", "prompt": ["expressionless", "closed mouth"],
                "negative": [], "composition": "6e4e4826-8825-4d30-bf6f-9f306dbf90bb"}
  }
}
```

0.5.0부터 라이브러리 항목 키와 그림체 프리셋 파일 이름은 UUID다. 이름은 화면에 표시하는 별도 필드이며 중복될 수 있다. 기본 라이브러리 항목은 고정 namespace `49b40af4-7a73-548b-a7d2-737c7d09d84a`와 `image-library/<종류>/<기존 ID>`를 사용한 UUIDv5로 앱 폴더 사이에서 동일하게 정한다. 사용자 항목은 UUIDv4를 발급하고 기존 정상 UUID는 보존한다. 전역 항목을 작품이 덮어쓰면 UUID를 공유하되 `global:`·`work:` 범위는 유지한다. 작품끼리 우연히 같은 옛 ID를 쓴 독립 항목은 별개 UUID가 된다.

첫 시작 변환은 `data/image/uuid-map.json`에 종류·범위·작품별 옛 ID 대응을 저장한다. 옛 형식의 API 입력과 과거 이미지 경로는 이 대응으로 해석하지만 목록의 활성 키는 UUID만 반환한다. 매핑 파일은 앱 폴더 전용 상태이므로 설정 꾸러미에 싣지 않는다. 변환 완료 상태에서는 시작 시 라이브러리·프리셋만 빠르게 검사하고, 꾸러미 가져오기나 복원은 전체 참조를 다시 검사한다.

| 참조 위치 | 변환 대상 | 보존 대상 |
|---|---|---|
| `image/{expressions,compositions,common,outfits}.json`, `image/presets/*.json` | 항목 키, 프리셋 파일명, 표정의 구도 참조, 프리셋의 공통 참조 | 이름·프롬프트·배포 코드·미리보기 그림 바이트 |
| 작품 `design.json`, `board.json`, LoRA 데이터셋·실행 기록 | `global:`·`work:` 의상 참조, 제외 조합의 표정, 기록의 표정·구도·프리셋 참조 | 작품 ID·캐릭터 ID·의상 ID·학습 이미지 경로 |
| 생성 대기열·검수 라운드·검수/채택 기록·이미지 JSON 곁파일 | 표현 ID, 프리셋 ID, 공통 목록, 4요소 조합의 표정 ID | 이미지·마스크 파일과 기존 출력 경로·해시·검수 결과 |
| 꾸러미/공유 파일 | 가져온 옛 참조를 대상 앱에서 정규화, 공유 종속 조각 전달 | 원본 꾸러미 파일과 다른 PC의 앱 전용 매핑 |

변경 파일은 교체 전 `state/image/uuid-migration/<실행 ID>/`에 원본 바이트를 남기고 `journal.json`에 기록한다. 중단되면 다음 시작에서 먼저 원본을 복원한 뒤 다시 변환한다. 백업은 최초 변환 후에도 남겨 사용자가 원본을 확인할 수 있다. 변환할 것이 없으면 새 백업을 만들지 않는다. 손상된 원본·매핑·백업은 추측해서 고치지 않고 시작을 멈춘다.

이미 삭제되어 현재 라이브러리에서 찾을 수 없는 참조는 임의 UUID를 만들거나 지우지 않고 원문을 보존한다. 이런 참조는 기존과 같이 해당 항목을 사용할 때 누락으로 처리하며, 다른 정상 데이터의 시작·변환은 계속된다.

모든 종류의 항목은 다음 두 필드를 더 가질 수 있다(선택).

| 필드 | 뜻 |
|---|---|
| `group` | 묶음 이름(최대 40자). 라이브러리와 생성 화면에서 같은 묶음끼리 모아 보인다. 없으면 "묶음 없음". |
| `targets` | 이 항목을 쓰는 대상 id 목록(`compose.json`의 `targets`). 여러 개 고를 수 있고, 없거나 비면 모든 대상에 쓴다. |

- 생성할 때 대상은 생성 설정의 모델 계열(`anima`, `sdxl`, `moss`)이나 이미지 서비스(`novelai`, `pixai`)다. 대상에 맞지 않는 공통·구도
  항목은 프롬프트에서 빠지고 미리보기 경고에 이름이 나온다. 표정은 빠지지 않고 경고만 한다.
- 이전 형식의 `model_family`(`anima`·`sdxl`·`shared`)는 읽을 때 `targets`로 바꿔 본다(`anima` → `["anima"]`, `sdxl` → `["sdxl"]`,
  `shared` → 모든 대상). 항목을 저장하면 `targets`로 쓴다.
- 목록에 없는 대상 id는 무시한다. 대상을 목록에서 지우면 그 대상만 고른 항목은 모든 대상용이 된다.
  단, `moss_layout`이 있는 배치 템플릿은 목록과 관계없이 `moss` 전용이다. 기존 사용자 대상 목록에 새 대상을 강제로 추가하지 않는다.

`compose.json`은 `items`가 아니라 조합 규칙 자체를 담는다.

```json
{
  "schema_version": 1,
  "order": ["common", "style", "composition", "trigger", "appearance", "expression", "outfit"],
  "slots": [{"id": "full", "name": "전체"}, {"id": "top", "name": "상의"}],
  "targets": [{"id": "sdxl", "name": "SDXL·IL"}, {"id": "anima", "name": "Anima"},
              {"id": "novelai", "name": "NovelAI"}, {"id": "pixai", "name": "PixAI"}],
  "ratings": [{"id": "general", "name": "일반"}]
}
```

- `order`: 최종 프롬프트를 합치는 순서. `common`(공통 positive, negative는 negative 쪽으로), `style`, `composition`, `trigger`
  (캐릭터의 트리거 단어), `appearance`, `expression`, `outfit`.
- `slots`: 의상 부위와 그 순서. `ratings`: 표정 등급과 그 순서. 사용자가 더하거나 바꿀 수 있다.
- `targets`: 라이브러리 항목의 사용 대상(모델 계열·이미지 서비스). SDXL·IL, Anima, PixAI는 같은 SDXL 계열 태그 프롬프트를 쓴다.
  사용자가 더하거나 지울 수 있고, 하나 이상 있어야 한다. 없으면 위 기본 네 가지를 쓴다.

- 모델·LoRA는 **파일 이름**으로 적는다. 실제 경로는 `config/settings.json`의 모델·LoRA 폴더 설정에서 찾는다(데이터 루트에
  절대 경로를 넣지 않음).
- "그림체 프리셋"은 이미지 생성 설정과 artist 태그의 묶음이고, [플랫폼 프리셋](#플랫폼-프리셋)과는 다른 것이다.

#### 라이브러리 공유 파일

라이브러리 항목을 다른 PC로 옮기는 파일(#154). 종류 하나의 항목 일부 또는 전부를 담는다.

```json
{
  "kind": "atelierx-prompt-library",
  "schema_version": 1,
  "app_version": "0.3.0",
  "library": "expressions",
  "exported_at": "2026-10-08T01:00:00",
  "items": {
    "neutral": {"name": "무표정", "code": "001", "rating": "general", "prompt": ["expressionless"], "negative": [],
                "composition": "upper_front", "scope": "global"}
  }
}
```

- `library`: `expressions`·`compositions`·`common`·`outfits` 중 하나. 항목 필드는 위 라이브러리 파일과 같고, 내보낼 때의 범위 `scope`가 더해진다.
- 가져올 때 `scope`는 넣을 곳의 기본값을 정하는 데만 쓴다(모두 `work`면 이 작품). 이 PC에 없는 `targets`·`slot`·`rating` 값은 그대로 저장한다. 0.5.0 공유 파일은 표정이 참조하는 구도 항목을 선택적 `dependencies.compositions`에 함께 담아 다른 앱 폴더에서도 참조를 복원한다.

#### 그림체 프리셋

위치: `data/image/presets/<id>.json` (전역만, [결정 0026](decisions/0026-style-presets.md))

```json
{
  "schema_version": 4,
  "name": "먹선 Anima",
  "service": "comfyui",
  "family": "anima",
  "tags": ["선화", "흑백"],
  "settings": {"model": "…", "sampler": "er_sde", "scheduler": "simple", "steps": 32, "cfg": 5,
               "width": 1536, "height": 1536, "loras": []},
  "artist": {"positive": "(@ink artist:1.2), @sketchy, year 2025", "negative": "@bad artist"},
  "common": ["61b0e4f4-8a89-5848-aa8f-722aac8f2b68"]
}
```

- `service`: `comfyui`·`novelai`·`pixai`. 그 서비스의 생성 화면에서만 고를 수 있다.
- `family`: ComfyUI면 `anima`·`sdxl`, 인터넷 서비스면 서비스 id와 같다.
- `settings`: 그 서비스의 생성 설정(ComfyUI는 [생성 기록](#생성-기록)의 `settings`와 같은 형식, 시드 제외). 비어 있으면 생성 화면의 값을
  쓴다. 샘플러·스케줄러는 이미지 생성 서버의 기본 목록에서만 고른다.
- `artist`: 그림체를 정하는 작가·앞머리 태그(positive)와 피할 작가(negative). 글 그대로이고, 서비스의 문법(NovelAI 가중치 등)을 따른다.
  `#` 주석은 생성 요청에서 빠진다. 조합 순서의 `artist` 자리에 들어간다.
- `tags`: 사용자 태그(최대 20개, 각 40자). `common`: 기본으로 켤 공통 프롬프트 id(비면 "기본으로 켬" 항목).
- `preview`: 미리보기를 만든 때의 `{seed, hash, created_at}`(서버가 씀). 그림은 같은 폴더의 `<id>.webp`(긴 변 1024).
  `hash`는 서비스·계열·설정(시드 제외)·artist 태그·공통 id·미리보기 시드에서 나오고, 지금 값과 다르면 "오래됨"이다.
  미리보기 시드는 `config/image/presets.json`의 `preview_seed`(기본 1234567, `-1` 랜덤 또는 `0~4294967295` 고정).
  랜덤 모드에서는 실행 시 실제 시드를 뽑아 `preview.seed`와 생성 기록에 저장한다. 한 번의 UI 일괄 생성은 요청의 선택적 `seed`(비음수 32비트 정수)를 공유하며 고정 모드는 저장값을 우선한다.
  `hash`에는 실제 난수 대신 설정값 `-1`을 사용해 완료된 랜덤 미리보기가 즉시 오래됨이 되지 않게 한다. 기존 필드 구조와 고정 시드 해시는 유지한다. 프롬프트는 공통 + artist 태그 + `1girl, solo, safe`,
  negative에 노출 제외 태그가 붙는다.
- 공유 꾸러미(ZIP): `atelierx-presets.json`(`{kind: "atelierx-style-presets", schema_version: 3, app_version, common: [id], presets: [{id, name,
  service, family, preview, resources: [{kind: model·text_encoder·vae·lora·upscale_model, name, sha256?, civitai?}]}]}`),
  `presets/<id>.json`, `presets/<id>.webp`(있으면). 모델·LoRA 파일은 넣지 않는다. 가져오기는 먼저 읽어 보여 주고(30분 동안 유효한
  토큰), 프리셋마다 넣기·덮어쓰기·다른 id·건너뛰기를 고른 뒤 쓴다. 미리보기는 그 기록(`preview`)과 함께 옮긴다.
- 이전 형식(schema 1, 서비스·artist 없음, `styles` 화풍 id 목록)은 앱을 켤 때 옮긴다: 고른 화풍의 프롬프트가 `artist`가 되고, 쓰이지 않은
  화풍(`styles.json`, 작품 범위 포함)은 각각 프리셋이 된다. 옛 `styles.json`은 `styles.migrated.json`으로 남긴다.
- 앱은 최소한의 기본 항목(표정·구도 몇 가지, 조합 규칙)을 `app/` 안에 갖고 있다가 데이터 루트를 처음 만들 때 전역 라이브러리로
  복사한다.

### 이미지 모듈 데이터

위치: `.atelierx/image/characters/<캐릭터 ID>/`, 출력 루트

생성·검수·데이터셋·학습 기능의 데이터다. 동작은 features 20번대([20](features/20-generation.md), [21](features/21-review.md),
[22](features/22-datasets.md), [23](features/23-lora-training.md)).

| 위치 | 내용 | 스냅샷 |
|---|---|---|
| `datasets/<D###>.json` | 학습 데이터셋: 이미지 참조 목록, 항목별 캡션(수정 여부 포함), 의상 | 포함 |
| `lora/runs/<R###>.json` | 학습 기록: 데이터셋, 학습 설정, 상태, 에폭별 결과 참조 | 포함 |
| `lora/models.json` | 쓸 LoRA 목록: 결과 참조, 출처(학습·에폭), 기본 강도, 자동 적용 여부 | 포함 |
| 출력 루트 `images/…/<번호>.json` | 이미지 하나의 생성 기록 | 제외 |
| 출력 루트 `reviews.json` | 검수 결과와 채택 | 제외 |

- 데이터셋과 학습 기록은 사람이 고른 선택과 수정한 캡션이라 다시 만들 수 없으므로 작품 폴더에 두고 스냅샷으로 지킨다.
- 생성 기록과 검수 결과는 이미지에 대한 기록이라 이미지와 함께 출력 루트에 둔다.


- schema 4의 `resources`는 현재 `settings`의 파일 필드에 대응하는 목록이다. `slot`은 `model`, `text_encoder`, `vae`,
  `loras.<인덱스>.name`, `upscale.model`이고 `kind`, `name`은 필수다. 선택 필드는 `sha256`(64자리),
  `model_id`, `version_id`, `file_id`, `size`(바이트), `civitai`(공식 모델 페이지)다. 모델의 `model_type`은
  설정의 `checkpoint::` 유무에서 파생한 `checkpoint` 또는 `diffusion_model`이며 서로 바꾸어 판별하지 않는다. 계열은 프리셋의 `family`를 따른다.
  절대 경로·다운로드 인증 정보는 보존하지 않는다. 파일 설정이 바뀌면 이전 파일의 출처는 해제한다.
- 이전 schema 1~3 프리셋은 설정에서 의존 목록을 만들며, 공유 ZIP schema 1~2의 manifest resources도 보존한다.
  새 ZIP은 프리셋 본문과 manifest에 출처를 보존하고 연결된 `common/<id>.json`을 포함한다.
- `/api/image/presets/resources/{check,status,download,link}`는 인증된 POST다. 검사 결과는 30분 유효한 서버 토큰으로
  식별하며, 다운로드 요청은 그 토큰의 파일 ID 목록만 받는다. 실제 URL·파일 정보는 Civitai에서 확인한 서버 계획을 쓴다.
  이름만 같은 파일은 자동 연결하지 않는다. SHA256을 실제 확인한 로컬 파일은 상대 경로로 다시 연결하고, 출처 미상 파일은
  사용자가 카탈로그 파일을 지정해야 한다. 생성 직전에는 알려진 해시의 파일이 검증됐는지도 확인한다.
- 다운로드 상태·부분 파일·재시작 복구는 기존 `state/model-downloads.json`을 재사용한다. 전송 완료와 서버 인식 완료는
  구분하며, 다운로드 완료 시와 확인 화면에서 인식된 파일을 연결한다. 그동안 달라진 프리셋 파일 선택은 덮어쓰지 않는다.

#### 생성 기록

##### MOSS Beta Layout (#307)

ComfyUI `settings.family: "moss"`는 네이티브 diffusion 모델, `clip_type: "moss_image"`,
Qwen3.5 9B 인코더, Flux2 VAE와 128채널 잠재 이미지를 사용한다. 기본값은 1024², 50 steps,
CFG 3, Euler/simple, shift 5, `moss_slg: true`다. SLG는 negative 분기의 0부터 센 22번 층을
생략한다. `moss_slg: false`로 끌 수 있다. 가속 LoRA의 스텝·CFG·SLG는 별도로 지정한다.
생성 뒤 재생성 업스케일·디테일러·CLIP skip은 Beta에서 거절한다. 실제 적용 파일·설정은 기존
`settings`에 고정한다. 모델과 그림체 프리셋의 계열에 `moss`를 허용한다. 캐릭터 LoRA 등록의
`model_family: "moss"`도 허용하며 CLIP 강도는 0으로 적용한다. 예전 Anima/SDXL `shared` 항목을
MOSS에 자동 적용하지 않는다. 학습 계열을 추가하는 변경은 아니다.

단일·일괄 요청의 선택적 `moss_layout`은 다음 편집 문서다. 기존 요청에는 필드가 없어도 된다.

```json
{
  "schema_version": 1, "mode": "layout", "width": 1024, "height": 1024,
  "scene": "A quiet cafe, soft daylight",
  "items": [
    {"id": "stable-box-id", "label": "character", "name": "주인공", "caption": "sitting",
     "binding": "target", "rect": [0.1, 0.2, 0.3, 0.5]},
    {"id": "sign-id", "label": "text", "name": "간판", "caption": "white lettering",
     "text": "# OPEN", "binding": "manual", "rect": [0.5, 0.05, 0.4, 0.2]}
  ]
}
```

- `mode`: `general` 또는 `layout`. 비활성 입력도 보존한다. 일반 문구는 기존 positive/negative에 유지한다.
- `width`·`height`: 256~3072의 16 배수. `rect`는 왼쪽 위 기준 정규화 `[x, y, width, height]`다.
  캔버스 해상도·종횡비가 달라져도 상대 위치·크기를 유지하고 생성 직전 실제 설정 크기를 적용한다.
  크기는 양수, 좌표는 유한수이고 박스 전체가 0~1 안이어야 한다. 겹침은 허용한다.
- `items`: 최대 32개. `id`는 문서 안에서 유일한 안정적 문자열(최대 100자), `name`은 200자 이내다.
  `label`은 character/object/text. `scene`·`caption`은 각각 10,000자, `text`는 4,000자 이내다.
  초안·템플릿은 미완성 설명을 허용하지만 Layout 생성은 장면·최소 1개 요소·요소 설명·문자 문구를 요구한다.
- `binding`: manual/target. target은 인물에만 허용한다. 단일 생성은 명시적으로 연결한 당시 설명을
  `resolved: {caption, negative, character_id, outfit_id, expression_id, name}`에 복사한다.
  일괄 생성은 각 조합의 trigger/appearance/outfit/expression으로 resolved를 채운다.
  직접 연결하지 않은 라이브러리 항목을 이후 생성·재시도에서 다시 조회하지 않는다.
- `summary.caption`에는 scene과 공통/그림체/구도 문구, 인물 item.caption에는 resolved.caption과
  추가 설명을 넣는다. text는 별도 문자열이고 negative는 모델의 별도 입력이다. Layout 문구에 태그
  주석 제거를 적용하지 않는다. 앱의 ID·연결·이름은 모델 JSON에 포함하지 않는다.
- 모델 JSON은 `summary`, `items`, `bbox_coord_space: "abs_centralized"`, `bbox_format: "yxyx"`다.
  bbox는 `[floor(y*H)-H/2, floor(x*W)-W/2, ceil((y+h)*H)-H/2, ceil((x+w)*W)-W/2]`이다.
  경계 계산은 소수점 9자리로 안정화한 뒤 floor/ceil한다. 최종 프롬프트는 30,000자 이내다.
- 생성 기록은 편집 문서와 컴파일한 실제 positive를 함께 보존한다. Layout 필드를 가진 단일 기록은
  v5, 일괄 기록은 v2다. 단일 request 및 목록 actual에도 moss_layout을 보존한다. 이전 버전은
  필드가 없는 일반 입력으로 읽으며 기존 기록을 다시 쓰지 않는다.
- 구도 라이브러리 `compositions.json`은 저장 시 v3로 승격하며 항목에 moss_layout을 선택적으로 둔다.
  v1/v2 항목은 배치 없는 태그 구도로 읽는다. 저장된 배치는 targets=[moss]이며 resolved를 제거해
  특정 인물 대신 현재 생성 대상을 가리킨다. 기존 범위·UUID·revision 충돌 검사·공유 경로를 재사용한다.
- 단일 초안은 v4로 선택적 moss_layout을 더한다. v3은 일반 입력으로 읽고 화면 저장 시 v4로 승격한다.
  작품 없는 초안은 기존 서버 경로, 작품 초안은 기존 작품별 브라우저 키를 사용한다. 일괄 배치 초안은
  `atelierx-moss-batch-v1-<작품 ID>`에 같은 편집 문서를 보존한다. 대기열은 입력을 깊은 복사해
  고정하므로 템플릿·디자인·프리셋 수정 및 삭제가 이미 접수한 작업·재시도에 영향을 주지 않는다.

좌표 계약 참고: [ComfyUI MOSSImageLayoutPrompt](https://github.com/Comfy-Org/ComfyUI/blob/master/comfy_extras/nodes_moss_image.py),
[공식 Layout 규격](https://github.com/OpenMOSS/MOSS-Image/blob/main/skills/moss-image-prompt-enhancer/references/layout.md).

위치: `<출력 루트>/<작품 ID>/<캐릭터 ID>/images/<의상>/<표정>/<번호>.json` (이미지 `<번호>.png` 옆)

```json
{
  "schema_version": 1,
  "created_at": "…",
  "job_id": "…",
  "work_id": "W001", "character_id": "C001",
  "outfit_id": "o01", "outfit_name": "근무복",
  "expression_id": "smile", "expression_name": "미소", "rating": "general",
  "composition_id": "upper_front", "composition_name": "상반신 정면", "outfit_slots": ["top", "full"], "outfit_hidden": false,
  "service": "comfyui",
  "common_ids": ["quality"], "artist": {"positive": "…", "negative": "…"}, "trigger": "w001_c001", "model_family": "anima",
  "parts": {"common": "…", "style": "", "composition": "…", "trigger": "", "appearance": "…",
            "expression": "…", "outfit": "…", "negative": "…"},
  "positive": "…", "negative": "…",
  "settings": {"family": "anima", "model": "…", "steps": 32, "cfg": 5, "sampler": "er_sde",
               "scheduler": "simple", "width": 1536, "height": 1536, "seed": 471458691,
               "loras": [{"name": "W001_C001_R002-e30.safetensors", "strength_model": 0.8, "strength_clip": 0.8},
                         {"name": "boldline.safetensors", "strength_model": -0.25, "strength_clip": -0.25, "enabled": false}],
               "shift": 4.0,
               "upscale": {"model": "2x-AnimeSharpV4_Fast_RCAN_PU.safetensors", "scale": 1.5, "steps": 12,
                           "denoise": 0.3, "cfg": 4.0},
               "detailer": {"stages": {"face": 0.35, "hand": 0.4}, "steps": 20}},
  "generation_preset": {"id": "default", "name": "기본"},
  "seed": 471458691,
  "image_size": [1536, 1536],
  "workflow": {"…": "이미지 생성 서버에 보낸 그래프"},
  "postprocessing": {"applied": false, "source_image": null}
}
```

- 같은 이미지를 다시 만들 수 있는 정보를 모두 남긴다. 갤러리의 "새 시드로 다시 생성"은 이 기록에서 시드만 바꿔 대기열에 넣는다.
- 시각 샷의 생성 기록에는 선택적 `shot: {framing, direction, height}`가 들어간다. 각각
  `face|upper|cowboy|full`, `front|three_quarter|side|back`, `eye|high|low` 중 하나다. 적용한 문구는
  `parts.composition`에, 라이브러리 구도의 Negative 기여분은 `composition_negative`에 남긴다.
  기존 라이브러리 구도 기록은 `composition_id`와 `composition_name`으로 읽는다.
- `artist`: 그때 쓴 artist 태그. 이전 기록은 `style_ids`(화풍 id)와 `parts.style`을 가진다.
- 생성 설정의 뒷단계(#168, 그림체 프리셋의 `settings`도 같은 형식, 모두 선택):
  - `loras[].enabled`: `false`면 목록에 남기되 그래프에서 뺀다(켜진 것은 쓰지 않음).
  - `shift`: Anima 모델의 ModelSamplingAuraFlow 값(0.5~20). 없거나 `null`이면 넣지 않는다. SDXL은 쓰지 않는다.
  - `upscale`: 1차 생성 뒤 업스케일 모델로 키워 `scale`(1~4)에 맞추고, 같은 모델·프롬프트·시드로 `steps`·`denoise`(0.05~1)만큼
    다시 그린다. `cfg`가 없으면 1차 CFG. `null`이면 하지 않는다.
  - `detailer`: `stages`의 부위(`face`·`eye`·`mouth`·`hand`)를 부위별 denoise(0.05~1)로 얼굴 → 눈 → 입 → 손 순서로 다시 그린다.
    `null`이거나 부위가 없으면 하지 않는다.
  - 순서는 LoRA → shift → 1차 생성 → 업스케일 → 디테일러이고, 모두 이미지 생성 서버의 작업 하나다. 이미지 도구의 디테일러·인페인트는
    기록의 1차 생성 부분만 다시 쓴다.
- PNG에도 같은 정보를 넣는다: `prompt`(서버용 그래프), `workflow`(편집기용 그래프), `atelierx`(이 기록에서 `workflow`를 뺀 것).
- 기록이 없거나 깨진 이미지도 갤러리에는 보인다(다시 생성만 안 됨).
- `service`: 이미지를 만든 생성 서비스(`comfyui`, `novelai`, `pixai`). 일반 생성 기록에서 없으면 안전한 재생성을 위해
  서비스를 임의로 정하지 않고 거절한다. 인터넷 서비스의 `settings`는 그 서비스의
  설정이고 `model_family`는 서비스 id다(라이브러리 사용 대상과 같은 값). `workflow`에는 그 서비스에 보낸 요청이 들어간다.

캐릭터 등록이 필요 없는 **단일 이미지 생성**은 `<출력 루트>/_single/<작품 ID>/<날짜>/<작업 ID>.png`와 같은 이름의
`.json`에 저장한다. 이 기록은 `schema_version: 2`, `kind: "single"`, `work_id`, `service`, 최종 `positive`·`negative`,
실제 `settings`·`seed`, `request: {positive, negative, service, settings, preset_id}`, `job_id`, `created_at`,
`run_created_at`, `image_size`, `workflow`, `postprocessing`을 가진다. `request`는 원래 화면 입력을 기록하며,
복원·재생성은 프리셋이 바뀌거나 삭제되어도 결과의 최종 프롬프트·설정·시드를 사용한다. 캐릭터·의상·표정 필드는 없다. 기존 `schema_version: 1` 조합 및
생성·비교 기록은 그대로 읽는다. 큐 작업은 기존 `state/image/queue.json` 형식에 `kind: "single"`과 작품·요청
스냅샷을 더하며, 완료 작업을 큐에서 지운 뒤에도 출력 파일에서 단일 생성 이력을 다시 만든다.

작품 없는 단일 생성은 `POST /api/image/single`, `GET /api/image/single/runs`를 사용한다.
기존 작품별 API의 요청·목록 형식을 재사용하되 작품을 만들거나 임시 ID를 부여하지 않는다.
큐 작업과 스냅샷의 `work_id`는 `null`, 출력은 `<출력 루트>/_standalone/<날짜>/<작업 ID>.png`와
같은 이름의 JSON에 저장한다. 이 기록은 `schema_version: 4`이며 v2/v3의 필드를 유지하고
`work_id: null`을 허용한다. `prompt_sources`는 요청에 있을 때 보존한다.
작품별 v2/v3 기록과 저장 위치는 바꾸지 않는다. 단일 생성 목록은 자신의 출력 경로·작품 ID와
일치하는 기록만 읽는다. 독립 생성 완료 이력도 큐 정리·재시작 후 출력 파일에서 최대 100개를 복구한다.
독립 생성 초안은 `state/image/single-draft.json`에 저장한다. 현재 초안은 `schema_version: 4`이며 v3도 읽는다.
`GET/PUT /api/image/single/draft`는 `{draft, revision}`을 읽고 저장한다. 최초 draft는 null이며,
오래된 revision의 저장은 409로 거절한다. 저장 실패 시 입력을 유지하고 명시적인 다시 불러오기를 제공한다.
브라우저의 `atelierx-single-standalone-v1`은 보조 캐시이며 서버 기록이 우선한다.
서버 기록이 없을 때만 캐시를 사용하므로 데스크톱 비공개 웹뷰의 저장소 초기화와 관계없이 앱 재시작 후 복원된다.
전역 공통 문구·구도·표정·그림체만 사용하며 작품별 오버라이드를 합치지 않는다.

출처를 분리한 단일 생성 기록은 `schema_version: 3`이며 위 필드를 그대로 유지하고 `prompt_sources`를 추가한다.
`request.prompt_sources`와 단일 생성 목록 API의 `actual.prompt_sources`에도 같은 적용 당시 값을 둔다.
각 항목은 `{kind, id, name, positive, negative}`이고 `kind`는 `common`, `direct`, `character`, `expression`,
`composition`, `style` 중 하나다. 출처마다 최대 한 항목이며 이 순서로 비어 있지 않은 문구를 `, `로 연결한다.
`common`은 선택한 그림체의 공통 문구, `style`은 artist 문구이며 둘의 ID·이름은 그림체를 가리킨다. 캐릭터는 외형 문구만
포함하고 의상·LoRA를 추측해 추가하지 않는다. 문구는 가중치나 태그를 다시 분해하지 않은 최종 문자열이다.
시각 샷의 `composition` ID는 `shot:<framing>:<direction>:<height>`이고, 라이브러리 구도는 프리셋 ID를 사용한다.

단일 생성 API에서 `prompt_sources`를 주면 직접 입력의 주석을 정리해 `direct`로 기록하고 다른 출처는 이미 주석을 처리한
문자열로 사용한다. `direct`를 함께 보냈다면 정리된 직접 입력과 일치해야 한다. 이 계약에서는 `preset_id`로 현재 라이브러리를
다시 조회하지 않으며 전달한 생성 설정을 사용한다. 직접 입력이 비어도 재료를 합친 Positive가 있으면 생성할 수 있다.
목록은 최대 6개, ID는 256자, 이름은 1,000자, 개별 문구와 최종 Positive·Negative는 각각 30,000자 이내다.
기존 출처 없는 요청은 기존 프리셋 합성 경로와 v2 기록을 유지한다. v1/v2 기록은 다시 쓰지 않는다.

브라우저의 작품별 단일 생성 초안은 기존 `atelierx-single-v2-<작품 ID>` 키에서 `schema_version: 3`과 `sources`를 추가해
읽고 쓴다. `sources`에는 `direct`를 제외한 당시 재료가 들어가고 직접 입력은 기존 `positive`·`negative`에 남는다.
출처 없는 이전 초안은 직접 입력·서비스별 설정을 유지하고, ID만 남은 그림체는 `legacyPreset` 안내와 함께 재선택하게 한다.
새 결과 복원은 기록된 출처와 직접 입력을 복원하고, 예전 결과는 최종 문구 전체를 직접 입력으로 옮긴다. 복원할 때 실제 `#`는
주석으로 재해석되지 않도록 입력용 이스케이프를 되돌린다. 재료 변경·삭제는 과거 기록과 저장된 초안을 자동 갱신하지 않는다.

갤러리에서 단일 이미지를 새 시드로 재생성할 때도 `kind: "single"`과 작품 연결을 작업에 복원한다. 새 결과는
같은 `_single/<작품 ID>/` 계열에 별도 파일로 남고 원본 파일은 유지된다. 단일 이미지에는 자동 검수 라운드를 열지 않는다.

#### 참조 이미지로 생성 (#336, #358)

- 원본 바이트는 작품의 `.atelierx/image/references/<SHA-256>.<png|jpg|webp>`에 보관한다. 같은 이름의 JSON에는 표시 이름과 이미지 형식이 있다. 큐에서 쓰는 식별자는 SHA-256이며 갤러리에서 참조를 골라도 작품에 사본을 저장한다.
- 새 Anima 대기열 요청의 `reference.engine`은 `anima_v2`(기본 어댑터) 또는 `snapref`다. `reference.subjects`의
  각 항목은 `{slot, id, position, description?}`이다. `slot`은 `a` 또는 `b`, `id`는 참조 원본의 SHA-256이다.
  한 명은 슬롯 `a`에 `center`를, 두 명은 슬롯 `a`와 `b`에 `left`와 `right`를 하나씩 지정한다. `description`에는 인물의 특징이나 행동을 적는다.
  `guidance`는 `anima_v2`의 선택값(기본 4.5)이다. `snapref_mode`는 `snapref`의 선택값으로 `cs`(기본, 캐릭터와 그림체)
  또는 `char`(캐릭터)다.
- 결과는 같은 작품의 `_single` 경로에 저장한다. 기록은 `kind: "single"`이며 이전 Anima 단일 참조 형식은 `schema_version: 6`,
  MossRef 형식은 `schema_version: 7`, 새 Anima 인물별 형식은 `schema_version: 8`을 쓴다. `reference`에 노드 클래스
  `node`, 가중치 파일명 `weights`, 배포본의 기준인 `expected_node_commit`·`expected_weights_sha256`을 남긴다.
- v8의 `reference.subjects`에는 원본 `id`·`name`·`sha256`과 인물의 `slot`·`position`·설명을 남긴다. 이미지 `url`은
  API 응답에서 제공한다. `reference.scene`은 주석을 제거한 공통 장면 입력이며, 최상위 `positive`는 실제 전달한 프롬프트다.
  프리셋 등으로 공통 장면이 바뀌면 `reference.scene_prompt`에 좌우 지시를 붙이기 전 프롬프트를 저장해 편집에 복원한다.
  두 명을 선택하면 `position`으로 원본의 합성 순서를 정하고 프롬프트에도 해당 위치를 적는다.
- v6의 `reference`는 `id`·`name`·`sha256`과 실제 `guidance`를 저장한다. 이전 요청은 `{id, guidance?}`로 한 장을
  지정할 수 있다. v7의 `reference`는 한 장의 `id`·`name`·`sha256`과 `engine: "mossref"`를 저장한다. MossRef v2의
  `foundation`·`foundation_revision`·`expected_foundation_weights_sha256`·`edit_node`와 `role`·`cfg_reference`·
  `ref_edge`·`ref_attn_bias`·`target_strength`·`edit_format`·`image_strength`도 남긴다.
- PNG의 `prompt`와 `workflow`는 같은 실행 그래프에서 만든다. 원본은 `input/atelierx-reference-<SHA-256>.<확장자>`로
  연결한다. 재현용 ZIP은 `result.png`, `prompt.json`, `workflow.json`, `generation.json`을 담고, 사용자가 원본 첨부를
  고르면 사용한 원본을 각각 같은 `input/` 경로로 더한다. 두 명일 때는 실행 그래프의 `ImageStitch`가 두 원본을 합친다.
- 작품의 `/image/reference/runs`에는 참조 생성 이력을, `/image/single/runs`에는 일반 단일 생성 이력을 표시한다. 참조 생성 재시도는 접수 당시의 원본 해시와 어댑터·생성 설정을 사용한다.
- 작품 없는 참조 생성의 큐 작업과 결과 기록은 `work_id: null`을 쓴다. `kind: "single"`, `schema_version: 9`이며 어댑터별 v6·v7·v8의 `reference` 필드와 그래프 형식을 유지한다. 출력은 `<출력 루트>/_standalone/<날짜>/`에 PNG와 JSON으로 저장한다. `/api/image/reference/runs`와 `/api/image/single/runs`는 `reference` 유무로 결과를 구분한다. 기존 v6·v7·v8 작품 기록과 v4 일반 독립 기록은 기존 형식으로 읽는다.
- 이미지 전용 **감정 일괄 생성** 기록은 v9에 `reference_batch`를 더한 `schema_version: 10`이다. `reference_batch`는 `{id, expression_id, expression_name, composition_id, composition_name, index, count}`를 담는다. `id`는 같은 접수의 UUIDv4 32자리 hex, `index`는 0부터 시작하는 선택 순서, `count`는 원래 접수한 감정 수다. 선택한 구도가 없거나 적용할 수 없는 연결 구도면 `composition_id`와 `composition_name`은 `null`이다. 스냅샷·PNG·JSON의 최종 Positive와 Negative는 그때 합성한 감정 및 구도 문구다. 결과 이력과 재시도·재생성은 스냅샷의 묶음과 표시 이름을 재사용한다. v9의 일반 참조 결과는 이 필드 없이 읽는다.
- 독립 원본은 포터블 `data/image/references/` 아래에 SHA-256 파일명과 동일 이름 JSON(`name`, `format`)으로 저장한다. 원본 조회와 선택은 `/api/image/reference/assets` 범위에서 처리한다. 작품 참조 원본은 기존 **작품** 경로에서 읽는다.
- 독립 초안은 `state/image/reference-draft.json`에 `schema_version: 1`로 저장한다. `positive`·`negative`·`description`·`guidance`, `family`, `animaEngine`·`snaprefMode`, `firstOnRight`, 계열별 `parameters`(`settings`, `preset`), `reference`와 `second`(각 원본의 메타데이터와 두 번째 인물 설명)를 담는다. 원본 객체의 `id`로 저장 위치를 확인하고 `url`은 독립 원본 API를 가리킨다. `/api/image/reference/draft`의 `revision`으로 동시 저장 충돌을 확인한다.

이미지 도구가 단일 이미지·생성 비교 결과를 후처리하면 `_tools/<날짜>/`의 `kind: "postprocess"` 기록에
`source.path`로 직전 이미지를 가리킨다. 생성 출처가 확인되면 기존 `service`·`work_id` 필드를 결과 기록에도 남긴다.
후처리 자체가 다시 그린 프롬프트·설정은 기록 최상위 `positive`·`settings`에 남는다.
갤러리의 새 시드 재생성은 `source.path` 연결을 따라 원본 생성 기록을 읽어 원래 생성을 반복하며 후처리는 반복하지 않는다.
원본 기록이나 생성 서비스를 확인할 수 없으면 묵시적으로 다른 서비스를 택하지 않고 거절한다. 기존 파일은 변경하거나 이동하지 않는다.
생성·비교는 ComfyUI 전용이므로 새 기록에는 `service: "comfyui"`를 명시한다. 이전 생성·비교 기록에서 이 필드만 빠진 경우에는
작업 종류로 서비스를 확정할 수 있어 ComfyUI로 복원한다.
생성·비교 결과를 갤러리에서 새 시드로 재생성할 때 `lab_group`, `lab_index`, `lab_row`, `lab_column`,
`lab_variant`, `lab_sweep`, `lab_source`를 작업 최상위에 복원한다. 새 결과의 기존 `source_path`는 선택한 원본 이미지를
가리킨다. 생성·비교 목록은 같은 실행·셀의 원본을 유지하고 `source_path`가 있는 결과를 그 셀의 재생성 시도로 보여 준다.
행·열이 없는 기록은 (0, 0)으로 추측하지 않고 재생성을 거절한다. 파일을 옮기거나 원본 기록을 고치지 않는다.

#### 그림체 탐색

위치: `state/image/explorer/<id>.json`. `id`는 UUIDv4의 32자리 hex다. 현재 형식은 `schema_version: 4`이다.
탐색은 작품과 독립적이고, 앱 폴더를 옮기면 함께 이동한다.

- 최상위: `id`, `name`, `service`, `family`, `created_at`, `revision`, `config`, `budget`, `used`, `candidates`, `pair`, `votes`.
- `config`: 생성 시 확정한 이름·서비스·계열, 장면 `positive`·`negative`, 실제 `seed`, 서비스별 `settings`, `models` 후보,
  `materials`, `artist_format`, `rules`, `budget`. 생성 후에는 이 설정을 변경하지 않는다.
- 모델은 이미지마다 `models`에서 하나 뽑아 실제 생성 설정에 넣는다. ComfyUI와 PixAI 생성 요청에서 모델 후보를 보내면 이
  목록이 모델을 결정한다. 후보가 비어 있으면 기본 모델 한 개를 쓴다. ComfyUI 후보는 현재 계열에서 사용할 수 있어야 하고,
  PixAI 후보는 지원하는 모델의 버전 ID여야 한다. PixAI는 선택한 모델의 종류에 맞는 생성 옵션을 전송한다.
- `materials`의 행은 `{kind, name, id?, role?, mode, weight, trigger_words?}`다. `kind`는 `tag` 또는 `lora`다.
  `name`은 태그, ComfyUI LoRA 파일명, PixAI LoRA 표시 이름 중 하나다. PixAI LoRA에는 버전 `id`가 필요하다.
  생성 요청에서 `mode`를 생략하면 `candidate`로 저장한다. 화면의 새 탐색은 태그 목록과 LoRA 목록에 각각 설정한 무작위
  가중치 범위를 해당 목록의 각 행에 보낸다. 요청에 용도 `role`(`style`·`character`·`other`)이 있으면 그대로 보존한다.
  `mode`가 `always`인 행은 매번 포함하고 `candidate`에서 남은 자리를 뽑는다. `exclude`는 생성에 쓰지 않는다.
  `weight`는 고정 `{mode: "fixed", value}` 또는 무작위 `{mode: "random", low, high, step, include_high?}`다.
  무작위 가중치는 `low + n * step <= high`인 음이 아닌 정수 `n`에서 고른다. 새 화면의 `include_high: true`는
  이 간격에 맞지 않는 상한 `high`도 같은 확률의 후보에 추가한다. 필드가 생략되면 기존 간격으로 뽑는다.
  가중치 범위는 태그 및 ComfyUI LoRA가 0~10, PixAI LoRA가 0~1이다. NovelAI에서는 태그만 쓴다.
- `artist_format`이 `anima`인 탐색에서 역할 없이 추가한 작가 태그는 프롬프트로 보낼 때 `@` 접두사, 소문자, 밑줄 대신
  공백을 사용한다. 이름의 괄호는 문자로 이스케이프하고 선택한 세기는 바깥 가중치 구문에 넣는다. `literal` 형식이나
  이전 역할이 있는 재료 행은 저장된 이름을 사용한다. 태그 목록에는 입력한 이름을 보존한다.
- `rules.artist_min`·`artist_max`와 `rules.lora_min`·`lora_max`는 각각 이미지에 포함할 태그와 LoRA의 총개수 범위다.
  각 개수에는 `always`가 포함된다. 이미지당 LoRA 최대 개수는 ComfyUI 16개, PixAI 5개다. `materials`로 생성한 탐색은
  LoRA 후보군을 이 목록에 저장한다. 생성 요청에 함께 들어온 `settings.loras`, `artists`, 이전 전역 가중치 규칙은
  재료 선택에 쓰지 않는다. 단, 형식 4의 선택적 `base_preset: {id, name, artist: {positive, negative}}`가
  있으면 `settings.loras`는 고정 기준 목록이다. 순서·개별 모델/CLIP 강도를 유지하고 선택한 추가 LoRA를
  뒤에 붙인다. 개수 범위는 추가 목록에만 적용하며 기준과 추가분의 합계 한도 및 중복을 검사한다.
  기준 artist 양쪽은 레시피의 `style_positive`·`style_negative`에 포함된다. `id`·`name`은 출처이며
  원본 프리셋을 다시 조회하지 않는다. 따라서 기존 프리셋 변경·삭제가 탐색에 영향을 주지 않는다.
- 형식 1을 읽을 때 `artists`를 같은 포함 방식의 태그로, `settings.loras`를 LoRA 후보로 옮긴다.
  각 행에는 이전 `rules`의 `artist_low`·`artist_high`·`artist_step` 또는 `lora_low`·`lora_high`·`lora_step`을
  무작위 가중치로 복사한다. 이전 생성 요청도 이 방식으로 받으며 두 기존 필드를 호환용으로 유지한다.
  형식 1과 2는 이후에도 동일한 레시피를 뽑도록 `artist_format: "literal"`로 읽는다. 읽기에서는 변환한 구성을
  응답에만 보여 주며, 이후 탐색에 기록을 저장할 때 형식 4로 저장한다. 형식 3은 `artist_format`을 유지하고
  기준 프리셋 없이 읽는다. 기존 후보의 실제 생성 설정과 프롬프트,
  평가와 비교 쌍, 기존 요청 지문과 대기열 스냅샷은 변환하지 않는다.
- `budget`은 최대 생성 시도 수(최대 200), `used`는 대기열에 접수한 시도 수다. 재시도도 증가하며 실패·취소해도 돌려주지 않는다.
  한 번의 생성은 최대 16개다. 시드 `-1`은 탐색 생성 때 한 번 실제 시드로 확정한다.
- 후보: `id`, 1부터 시작하는 `index`, 실제 `positive`·`negative`·`seed`·`settings`, `artists: [{name, weight}]`,
  `materials`(포함된 행과 확정한 숫자 `weight`), `style_positive`·`style_negative`, `status`, `job_id`, 결과가 있으면
  `image_url`·`path`, 오류면 `error`, 저장하면 `preset_id`. 형식 1에서 생성한 후보에는 `materials`가 없을 수 있다.
  `_signature`는 조합 중복 검사용 해시, `_session`은 결과 파일 복구용 탐색 ID다. 이미지가 사라지면 `status: "failed"`와
  `image_missing: true`로 표시한다. 각 후보는 고정된 레시피이며 재시도는 동일한 설정과 시드로 새 작업을 만든다.
  평가가 남아 있는 누락 이미지는 재시도하지 못하며, 평가를 되돌리거나 새 탐색을 만들어야 한다.
  PixAI의 `_resume`은 이미 제출된 원격 작업 ID를 보관한다. 대기열 정리 후에도 불명확한 조회·다운로드 실패의 재시도는
  기존 작업을 이어받는다. 원격 작업 실패·결과 만료·결과 없음이 확정된 경우에는 명시적 재시도로 새 작업을 제출할 수 있다.
- `pair`: 없으면 `null`, 있으면 `{id, a, b}`. `a`·`b`는 실제 이미지가 있는 서로 다른 후보 ID다.
- `votes`: `{id, pair_id, a, b, result, created_at, undone?}`의 시간순 기록이다. 결과는 `a`·`b`·`tie`·`neither`·`skip`.
  되돌리기는 마지막 유효 기록에 `undone: true`를 남기고 그 쌍을 복원한다. Elo는 초기 1000, K=24로 기록을 재생해 계산한다.
  `tie`는 0.5점 결과, `neither`는 비선호 횟수만, `skip`은 평가 점수를 바꾸지 않는다. 파생 점수는 저장하지 않는다.
- `revision`은 1부터 시작하는 정수이며 사용자 변경마다 증가한다. 작업 진행 상태 갱신은 리비전을 올리지 않는다.
  변경 요청은 현재 `revision`을 보내고 오래된 요청은 409로 거절한다. GET은 쌍 선택이나 작업 접수를 수행하지 않는다.
- `_create_request`·`_create_fingerprint` 및 `_requests`는 요청 ID와 내용 지문을 기록해 응답 유실 후 같은 요청을
  재전송해도 중복 생성·평가·프리셋 저장을 막는다. 같은 ID로 다른 내용을 보내면 409다. 밑줄 필드는 API 응답에서 제외한다.

생성 대기열은 `kind: "style_explorer"`, `explorer_session`, `explorer_candidate`로 연결한다. `snapshot`에는 실제 프롬프트·
설정과 `explorer_recipe`를 담는다. 출력은 `output/_explorer/<탐색 ID>/`에 생성 작업 ID 이름으로 저장하며, 기존 이미지의
sidecar 형식에 같은 연결을 남긴다. 작업 종료 및 대기열 정리 전에 결과 연결을 탐색 파일로 보존한다. 탐색을 다시 열어도
자동 생성하지 않으며, 기존 PixAI 작업의 결과 수신만 공용 재시작 규칙을 따른다. 재시도는 탐색 API를 거쳐 상한을 확인한다.

프리셋 저장은 매번 새 UUID로 기존 그림체 프리셋 형식을 사용한다. 후보의 서비스·계열·생성 설정과 재료 프롬프트를 저장하며
시드와 탐색 장면 프롬프트는 제외한다. 선택된 ComfyUI LoRA의 트리거 단어는 재료 프롬프트에 들어간다. 선택된 PixAI LoRA의
트리거 단어는 LoRA 설정에 보존되며 생성 요청의 `triggerWords`가 된다. 탐색의 후보에 저장한 프리셋 ID를 연결한다.
ComfyUI 프리셋은 선택한 모델 ID를 유지하고 생성할 때 카탈로그에서 로더와 파일명을 다시 찾는다. 이전 프리셋에 들어 있는
파생 `model_loader`·`model_filename` 필드는 프리셋을 읽고 저장할 때 제거한다.

#### 인터넷 이미지 서비스 설정 (`<데이터 루트>/image/services.json`)

```json
{
  "schema_version": 1,
  "max_images_per_run": 50,
  "services": {
    "novelai": {"key": "secret:image-novelai", "interval": 3.0},
    "pixai": {"key": "secret:image-pixai", "interval": 3.0,
              "loras": [{"id": "1700000000000000002", "name": "부드러운 빛", "weight": 1.0, "trigger_words": ""}]}
  }
}
```

- `max_images_per_run`: 인터넷 서비스로 대기열에 한 번 넣을 때의 최대 장수. 0이면 제한 없음. 이 PC의 ComfyUI에는 적용하지 않는다.
- `key`: 금고 항목 참조(`secret:<이름>`)만 둔다. 키 자체는 금고에만 있다(결정 0011).
- `interval`: 같은 서비스로 보내는 요청 사이에 기다리는 초.
- `loras`(PixAI): PixAI 모델 마켓 주소에서 읽은 LoRA 버전 ID, 표시 이름, 기본 강도(0~1), 트리거 단어(비우면 LoRA 기본값). PixAI
  API에는 LoRA 목록을 받는 기능이 없어서 사용자가 등록한다.
- 결과를 나중에 다시 물을 수 있는 서비스(PixAI)의 작업은 보낸 작업 ID(`prompt_id`)를 갖는다. 앱이 다시 시작되거나 받기만 실패하면
  작업에 `resume`(그 ID)이 붙고, 실행·다시 시도할 때 새로 요청하지 않고 그 결과를 받는다.
- 대기열 작업(`state/image/queue.json`)과 생성 기록에는 `service`가 붙는다. 이 PC의 GPU를 쓰는 서비스(ComfyUI)의 작업만 GPU 차례를
  기다리고, LoRA 학습·로컬 LLM도 그 작업만 기다린다.

#### 배포 기록 (`<작품>/.atelierx/deploy-log.jsonl`)

새로운 추가 전용 JSONL 형식이며 각 행의 `schema_version`은 1이다. 기존 버전은 기록이 없으므로 빈 이력으로 읽는다. 기존 작품/배포 설정 형식은 바뀌지 않는다. 앱은 잘린 마지막 행과 알 수 없는 버전의 행을 건너뛴다.

```json
{"schema_version":1,"at":"2026-10-13T12:00:00","run":"abc123","target":"r2-main","target_name":"이미지","destination":{"account_id":"example","bucket":"images"},"path":"W001/C001/o01/002.webp","source":"W001/C001/o01/smile/a.png","source_sha256":"sha256","md5":"webp-md5","bytes":12345,"url":"https://img.example.com/W001/C001/o01/002.webp","status":"uploaded","ok":true,"overwrote":false}
```

- `status`: `uploaded`, `overwritten`, `unchanged`, `failed`. 실패는 `error` 메시지 객체(`key`, `text`, `values`; 일반 오류는 문자열)를 추가하며 아직 읽기/변환하지 못한 해시·크기는 null이다.
- `destination`은 대상 ID를 다른 계정/버킷에 재사용할 때 오판하지 않기 위한 식별값이다. 인증 정보는 기록하지 않는다.
- 최신 동일 대상/목적지/경로 기록의 원본 경로·SHA256과 WebP MD5를 현재 원본·ETag에 비교한다. 실패 기록은 변경 없음 판단에 쓰지 않는다.
- API/UI는 최신 100건을 돌려준다. 파일은 전체 기록을 보존한다. 원격 업로드 후 기록 저장 실패는 실행 응답의 `log_error`로 따로 알린다.
- 취소로 처리하지 않은 파일은 완료 기록을 만들지 않는다. 새 실행 상태는 메모리에 있으며 완료 파일 기록만 영구 보존한다.

#### 배포 대상 (`<데이터 루트>/image/deploy.json`)

채택 이미지를 올릴 곳이다. 지금은 Cloudflare R2(S3 호환 API)만 있다. 동작은 [25](features/25-deployment.md).

```json
{
  "schema_version": 1,
  "targets": {
    "r2-main": {
      "name": "내 R2",
      "kind": "r2",
      "account_id": "…",
      "bucket": "rp-images",
      "access_key_id": "secret:deploy-r2-main-id",
      "secret_access_key": "secret:deploy-r2-main-secret",
      "public_url": "https://img.example.com",
      "path_format": "{work}/{character}/{outfit}/{expression}"
    }
  }
}
```

- `access_key_id`·`secret_access_key`: 금고 항목 참조(`secret:<이름>`)만 둔다(결정 0011).
- `public_url`: 공개 URL의 기준 주소. 올린 파일의 URL은 `<public_url>/<경로>`.
- `path_format`: 기본 경로 형식. 자리표시 `{work}`(작품 ID), `{character}`(캐릭터 ID), `{outfit}`(의상 코드), `{expression}`(표정 코드).
  확장자 `.webp`는 앱이 붙인다. 없으면 `{work}/{character}/{outfit}/{expression}`.
- 작품은 `.atelierx/image/deploy.json`에 쓰는 대상과 작품만의 경로 형식(선택)을 둔다:
  `{"schema_version": 1, "target": "r2-main", "path_format": null}`.
- 업로드 결과는 저장하지 않는다. 새 파일·덮어쓰기·변경 없음은 올릴 때마다 버킷의 목록과 비교해 정한다.

#### 검수 결과 (`<출력 루트>/reviews.json`)

```json
{
  "schema_version": 1,
  "revision": 12,
  "records": {
    "W001/C001/images/o01/smile/002.png\u0000<sha256>": {
      "path": "W001/C001/images/o01/smile/002.png", "sha256": "…",
      "human": "pass", "note": "손", "reviewed_at": "…", "human_revision": 12,
      "auto": "fail", "auto_reason": "…", "auto_at": "…"}
  },
  "adopted": {"[\"W001\",\"C001\",\"o01\",\"smile\"]": {"path": "W001/C001/images/o01/smile/002.png", "sha256": "…"}},
  "history": [{"at": "…", "path": "…", "from": "unreviewed", "to": "pass"}]
}
```

- 검수 결과는 경로와 해시에 묶는다. 같은 경로라도 내용이 바뀌면 미검수로 돌아간다.
- `human`은 사람의 판정(`pass`, `fail`, `unreviewed`), `auto`는 비전 LLM의 판정(`pending`, `pass`, `fail`, `uncertain`, `error`).
  둘은 따로 두고, 채택은 사람의 판정만 따른다.
- `adopted`: 조합(작품, 캐릭터, 의상, 표정)마다 채택 이미지 하나. 사람이 통과시킨 이미지가 채택되고, 같은 조합에서 나중에 통과한
  이미지가 앞의 것을 바꾼다. 채택 이미지를 실패·미검수로 바꾸면 채택이 풀린다.
- `history`는 최근 20,000건만 남긴다. 쓸 때마다 하나 전의 사본을 `reviews.json.bak`으로 남긴다. 판정마다 다시 쓰므로 들여쓰기 없이 쓴다.
- 이미지의 해시는 `state/image/hashes.json`(`{"files": {경로: [수정 시각(ns), 크기, sha256]}}`)에 캐시한다. 수정 시각과 크기가
  같으면 파일을 다시 읽지 않는다. 지워도 필요할 때 다시 계산한다.

#### 데이터셋 (`datasets/<D###>.json`)

```json
{
  "schema_version": 1,
  "name": "근무복",
  "outfits": ["o01"],
  "triggers": {"character": "w001_c001", "outfit": "w001_c001_o01"},
  "items": [
    {"image": {"root": "output", "path": "W001/C001/images/o01/smile/002.png", "sha256": "…", "size": 0},
     "outfit_id": "o01", "expression_id": "smile",
     "caption": "safe, 1girl, w001_c001, w001_c001_o01, solo, upper body, smile",
     "edited": false}
  ]
}
```

- `triggers.outfit`이 비어 있으면 의상 트리거를 쓰지 않는다. `edited`가 true인 캡션은 다시 만들 때 바뀌지 않는다.

#### 학습 기록 (`lora/runs/<R###>.json`)

```json
{
  "schema_version": 1,
  "work_id": "W001",
  "character_id": "C001",
  "dataset": "D001",
  "dataset_name": "근무복",
  "dataset_hash": "…",
  "outfits": ["o01"],
  "triggers": {"character": "w001_c001", "outfit": "w001_c001_o01"},
  "output_name": "W001_C001_R002",
  "base_model": "anima-base-v1.0",
  "settings": {"method": "atelierx_tlora", "base": "official", "preset": "atelierx_base",
               "epochs": 40, "save_every": 10, "learning_rate": "1e-4"},
  "status": "done",
  "created_at": "…",
  "started_at": "…",
  "finished_at": "…",
  "outputs": [{"epoch": 10, "file": {"root": "lora", "path": "W001_C001_R002-e10.safetensors", "sha256": "…", "size": 0}}],
  "log": {"root": "output", "path": "W001/C001/lora/R002/logs/train.log"},
  "error": null
}
```

- `status`: `waiting_gpu`, `preprocessing`, `training`, `done`, `failed`, `cancelled`, `interrupted`(앱이 꺼져 따라갈 수 없게 됨).
- `dataset_hash`는 학습에 쓴 이미지 해시와 캡션으로 만든다. 데이터셋이 그 뒤에 바뀌었는지 알 수 있다.

#### 쓸 LoRA 목록 (`lora/models.json`)

```json
{
  "schema_version": 1,
  "models": [
    {"id": "W001_C001_R002-e30", "name": "근무복 · e30", "file": "anima\\W001_C001_R002-e30.safetensors",
     "sha256": "…", "strength": 0.8, "auto_apply": true, "apply_to": "outfit", "outfit_id": "o01",
     "model_family": "anima", "enabled": true,
     "source": {"run": "R002", "epoch": 30, "dataset": "D001"},
     "triggers": {"character": "w001_c001", "outfit": "w001_c001_o01"}, "base_model": "anima-base-v1.0"}
  ]
}
```

- `file`은 이미지 생성 서버가 부르는 LoRA 이름(LoRA 폴더 안 하위 폴더 포함, 학습한 LoRA는 `atelierx\<파일 이름>`). 외부 파일은 `source: {"external": true}`.
- `apply_to`: `character`(그 캐릭터 전체) 또는 `outfit`(`outfit_id`의 의상만). `model_family`: `anima`, `sdxl`, `shared`.
- 자동 적용은 (대상, 의상, 계열)마다 하나다. 하나를 켜면 같은 대상의 다른 항목은 꺼진다.
- 쓰는(`enabled`) 항목이 하나라도 있으면 생성 때 이미지 디자인의 트리거 단어가 프롬프트에 들어간다.

### 모델 정보 (`data/image/model-info.json`)

모델 화면([26](features/26-models.md))이 Civitai에서 조회한 정보. 파일이 아니라 해시로 기억해, 이름을 바꾸거나 옮겨도 정보가 남는다.

```json
{
  "schema_version": 1,
  "files": {"c:\…\lora\anima\ink.safetensors": {"size": 138663776, "mtime": 1790000000000000000, "sha256": "…"}},
  "info": {"<sha256>": {"source": "civitai", "model_id": 2718862, "version_id": 3055236, "model_name": "…",
                        "version_name": "v1_Anima", "base_model": "Anima", "trained_words": ["v0q1d"], "author": "…",
                        "nsfw": false, "license": {"allowCommercialUse": ["Image"], "allowDerivatives": false},
                        "from": "lookup"}}
}
```

- `files`: 파일 경로(소문자)마다 크기·수정 시각·SHA256. 크기나 수정 시각이 바뀌면 다시 계산한다.
- `info`: 해시마다 Civitai 정보. Civitai에 없으면 `{"source": "unknown", "not_found": true}`.
- 모델 폴더의 Stability Matrix `<파일>.cm-info.json`은 읽기만 하고, 조회한 정보가 있으면 그쪽을 쓴다.

### 큰 파일

생성 이미지·학습 로그 같은 큰 파일은 데이터 루트(`data/`) 밖의 **출력 루트**(`output/`)에, LoRA 파일은 **LoRA 폴더**(기본 `output/loras/`,
설정 → 이미지 → LoRA 학습에서 바꿀 수 있음)에 둔다. 이미지 생성 서버는 `atelierx` 폴더 링크로 읽는다([결정 0025](decisions/0025-lora-folder-link.md)). 작품 데이터(`data/`)만 따로 백업·공유하기 쉽게 하고, 스냅샷이 무거워지지 않게 하기 위해서다.
경로와 파일 이름은 ID로만 만든다.

```text
<출력 루트>/<작품 ID>/<캐릭터 ID>/
├── images/<의상>/<표정>/<번호>.png  이미지 (+ 같은 이름의 .json 생성 기록)
└── lora/<R###>/logs/             학습 로그

<LoRA 폴더>/<작품 ID>_<캐릭터 ID>_<R###>-e<에폭>.safetensors

<출력 루트>/reviews.json          검수 결과·채택
<출력 루트>/_lab/<날짜>/           생성·비교 결과
<출력 루트>/_tools/<날짜>/         이미지 도구 결과(작품 이미지가 아닌 것)
<출력 루트>/.trash/<id>/           지운 이미지와 기록 (+ .trash/index.json: 원래 경로·지운 때)
```

- 이미지 도구 목록은 `data/image/tools/tools.sqlite3`의 `items(id PRIMARY KEY, data JSON)`에 저장한다(#222).
  SQLite `user_version=2`; 기존 `tools.json`(schema_version 1)은 DB 최초 생성 시 트랜잭션으로 가져오고 원본 파일을 남긴다.
  행별 수정·삭제만 반영하며 목록 전체 JSON을 다시 쓰지 않는다. 모르는 DB 버전은 거절한다.
- 대량 도구 요청은 `data/image/batches/batches.sqlite3`(`user_version=1`, WAL/FULL)에 별도로 저장한다.
  `batches`는 ID·고유 request_id·본문 fingerprint·operation·settings JSON·created_at·cancelled,
  `items`는 (batch, ordinal) 기본키·target JSON·status·attempt·고유 job_id·result JSON,
  `history`는 job_id 기본키·batch·ordinal·전체 실행 결과 JSON이다. 재시도해도 이전 history는 남는다.
  target은 원본 ID/출처·파일/옆 JSON signature(mtime_ns,size)·seed·입력 마스크 상대 토큰·개별 오류를 담는다.
  마스크는 `data/image/batches/<batch>/<ordinal>.png`에 복사한다. 절대 경로를 영속화하지 않고 현재 앱 루트에서 해석한다.
  접수 트랜잭션 후 응답하고, stable job_id의 queued intent를 먼저 커밋한 뒤 공용 JSON 큐에 추가한다.
  완료 결과를 SQLite history에 커밋한 다음 공용 큐에서 제거한다. 큐 저장 실패는 대상 실패로 오분류하지 않고 실행을 멈춘다.
  재시작 때 intent·공용 큐·출력 job_id를 대조하며 완료를 재실행하지 않는다. 확정할 수 없는 실행은 interrupted로 보존한다.
  마스크 메타데이터의 선택적 job_id는 감지 결과 복구용이다. 기존 마스크의 이 필드 누락은 허용한다.
- 이미지 도구의 목록·올린 사본·마스크는 앱 데이터 `data/image/tools/`에 둔다([24](features/24-image-tools.md)). 제외 태그는
  `config/image/tags.json`.

- 작품 폴더에서 큰 파일을 가리킬 때는 참조를 쓴다: `{"root": "output", "path": "…", "sha256": "…", "size": 0}`.
  `root`는 `output`(출력 루트) 또는 `lora`(LoRA 폴더), `path`는 그 루트 기준 상대 경로. 절대 경로는 쓰지 않는다.
- 루트를 옮겨도 상대 경로로 다시 찾고, 해시로 같은 파일인지 확인한다.
- 스냅샷은 참조만 기록한다. 배포 표시된 스냅샷이 참조하는 파일은 자동 정리에서 지우지 않는다.

## 플랫폼 프리셋

위치: `platforms/<프리셋 ID>/preset.json`

플랫폼마다 다른 규칙(용량 제한, 세는 방식, 로어북 활성화, JSX 규칙 등)의 묶음이다. 설정 화면에서 만들고 고친다.
작품은 **태그**로 프리셋에 연결되어 그 값을 상속받는다. 폴더 이름이 프리셋 ID이자 연결 태그다.

### 연결과 상속

- `work.json`의 `tags` 중 플랫폼 프리셋 ID와 같은 태그가 연결 태그다. 나머지 태그는 분류용이다.
- 새 작품에는 `config/settings.json`의 `default_platform_preset`이 지정돼 있으면 그 ID를 태그로 넣는다. 지정돼 있지 않으면
  연결하지 않는다.
- 값은 다음 순서로 겹쳐 정해진다. 뒤의 것이 앞의 것을 덮는다(키 단위로 합침).
  1. 앱 기본값 (`generic`과 같음)
  2. 연결된 플랫폼 프리셋들 — `tags`에 적힌 순서대로
  3. 작품의 `overrides`
- 설정 화면과 작품 설정에서 각 값이 어디서 왔는지(기본값 / 어느 프리셋 / 작품) 표시한다.
- 프리셋을 고치면 그 태그가 붙은 모든 작품에 바로 반영된다. 프리셋을 지우거나 ID를 바꾸면 영향받는 작품 목록을 보여 주고
  확인을 받는다.

### 구성

아래는 제한을 둔 예시 프리셋이다. `generic` 기본값 전체와 프리셋 작성 안내는 [platforms.md](platforms.md).

```json
{
  "schema_version": 1,
  "name": "예시 플랫폼",
  "count": "utf8_bytes",
  "limits": {
    "main": {"max": 16000},
    "lorebook_entry": {"max": 4500},
    "total": {"max": null}
  },
  "lorebook": {
    "keywords": true,
    "max_keywords": null,
    "match": "substring",
    "case_sensitive": false,
    "scan": {"messages": 2, "roles": ["user", "assistant"]},
    "budget": {"max": null},
    "max_active": null
  },
  "jsx": {
    "globals": [],
    "forbid": ["import", "export"],
    "hooks": ["useState", "useEffect", "useMemo", "useRef"],
    "response": {"syntax": "element", "attribute_format": "json_lenient", "decode": []}
  }
}
```

| 묶음 | 내용 |
|---|---|
| `name` | 화면에 보일 이름. |
| `count` | 용량을 세는 방식 — `utf8_bytes`, `chars`, `tokens:<토크나이저>`. |
| `limits` | **작성할 때의** 용량 제한(메인 프롬프트, 로어북 항목, 전체). 사용 중(`enabled`)인 항목만 센다. |
| `lorebook` | 키워드 사용 여부·개수 제한과 [로어북 활성화](#로어북-활성화) 규칙. |
| `jsx` | 플랫폼이 제공하는 함수(`globals`: 이름, 형식 설명, 미리보기 대역 동작 `log`·`return:<값>`·`random`), 금지 문법(`forbid`), 쓸 수 있는 훅(`hooks`), 응답 속 컴포넌트 표기(`response`: 표기 방식 `element`, 속성 값 읽기 `text`(쓴 그대로 문자열)·`json_lenient`(JSON으로 읽되 작은따옴표·끝 쉼표를 허용하고, JSON 모양이 아닌 값은 쓴 그대로)·`json`(엄격한 JSON), 특수 문자 치환 표 `decode`(`[원래, 바꿀 것]` 또는 `{"from", "to"}` 목록)). 기본값은 `json_lenient`. 동작은 [07-jsx](features/07-jsx.md). |
| (가이드라인) | 목록 필드를 두지 않는다. `platforms/<프리셋 ID>/guidelines/` 안의 `.md` 파일이 이 프리셋의 가이드라인이다([가이드라인](#가이드라인)). |

- 기본 제공은 `generic` 하나이며 읽기 전용이다(앱 기본값과 같음). 특정 플랫폼 프리셋은 사용자가 만들거나(기존 프리셋 복제) 가져온다.
- 섹션 이름은 플랫폼이 아니라 작품 언어에 따르므로 플랫폼 프리셋에 두지 않는다([섹션](#섹션)).

### 로어북 활성화

플랫폼마다 다르므로 플랫폼 프리셋의 `lorebook`에서 정한다. 테스트 화면의 맥락 조립과
편집기의 키워드 검사가 이 규칙을 쓴다. 실제 플랫폼의 활성화와 똑같지는 않고, 프리셋 규칙으로 근사한 것이다. 대상은 사용 중인 `lorebook`·`character` 항목이다.

| 필드 | 뜻 | `generic` 기본값 |
|---|---|---|
| `keywords` | 키워드 활성화를 쓰는지 | `true` |
| `max_keywords` | 항목당 키워드 수 제한 | 제한 없음 |
| `match` | 키워드 비교: `substring`(부분 일치), `word`(단어 단위) | `substring` |
| `case_sensitive` | 대소문자 구분 | `false` |
| `scan.messages` | 키워드를 찾을 최근 메시지 수 | `2` |
| `scan.roles` | 볼 메시지 쪽: `user`, `assistant` | 둘 다 |
| `budget.max` | **대화할 때** 한 턴에 넣을 로어북 총량. 단위는 `count` | 제한 없음 |
| `max_active` | 한 턴에 넣을 최대 항목 수 | 제한 없음 |

선택 순서:

1. `always` 항목을 넣는다.
2. 키워드가 맞은 항목을 `priority` 높은 순(같으면 트리 순서)으로 넣는다.
3. `budget.max`나 `max_active`를 넘는 항목은 뺀다. 테스트는 "키워드는 맞았지만 예산 때문에 빠진 항목"을 따로 보여 준다.

- 이 틀로 표현하기 어려운 규칙(여러 키워드 동시 일치, 넣는 위치 등)은 필요해질 때 필드를 추가한다.

#### 로어북 활성화 옵션 (예약)

플랫폼에 따라 로어북 항목마다 활성화 방식을 따로 정할 수 있다. 나중에 이런 설정을 받을 수 있도록 항목 메타데이터의
`activation` 아래 자리만 정해 둔다. **지금은 편집기가 값을 그대로 보존할 뿐이고, 테스트·검사·내보내기는 읽지 않는다.**
상단 폼에도 아직 나오지 않으며 "기타" 칸에 원문으로 보인다.

```yaml
activation:
  in_start: true        # 시작 상황 안의 키워드로도 활성화할지
  scan_depth: 2         # 키워드를 찾을 범위: 최근 0~5턴 또는 all. 0이면 현재 입력만
  mode: on_match        # on_match: 키워드가 있으면 켬 / off_match: 항상 넣기 항목인데 키워드가 있으면 끔
  group: 날씨           # 같은 그룹에서 활성화된 항목 중 priority가 가장 높은 하나만 남김
  requires: [L002]      # 이 ID의 항목들이 활성화돼 있을 때만 활성화
```

| 필드 | 값 | 없을 때 |
|---|---|---|
| `in_start` | 참/거짓 | `true` |
| `scan_depth` | `0`~`5` 또는 `all` | 플랫폼 프리셋의 `lorebook.scan` |
| `mode` | `on_match`, `off_match` | `on_match` |
| `group` | 문자열 | 그룹 없음 |
| `requires` | 항목 ID 목록 | 조건 없음 |

- 모든 필드는 선택이다. 값이 잘못되면 없는 것으로 본다(서버 `core/lorebook.py`의 `activation_of`).
- 적용할 때 정할 것: 플랫폼 프리셋이 어떤 옵션을 지원하는지 적는 방법, 턴 단위와 프리셋 `scan.messages`(메시지 단위)의 관계,
  `group`·`requires`와 예산(`budget.max`)의 적용 순서, 내보내기 표(`_keywords.md`)에 열을 더할지.

## LLM 연결

위치: `<데이터 루트>/providers.json`

**기본은 로컬 LLM이다.** 데이터 루트를 처음 만들 때 로컬 OpenAI 호환 서버 연결 하나(`local`, `http://127.0.0.1:1234/v1`)를
넣고, 모든 작업의 기본 연결로 정한다. 외부 서비스는 사용자가 직접 추가했을 때만 쓰며, 작품 내용을 외부로 보내는 일을 최소화한다.

```json
{
  "schema_version": 1,
  "providers": {
    "local": {
      "name": "로컬 LLM",
      "type": "openai_compatible",
      "base_url": "http://127.0.0.1:1234/v1",
      "key": null,
      "trusted": false,
      "models": {"qwen3-32b": {"context": 32768, "tokenizer": null}}
    },
    "openrouter": {
      "name": "OpenRouter",
      "type": "openai_compatible",
      "base_url": "https://openrouter.ai/api/v1",
      "key": "secret:openrouter",
      "trusted": false,
      "models": {"some-model": {"context": 131072, "price": {"input_per_mtok": 1.0, "output_per_mtok": 4.0}}}
    }
  },
  "tasks": {
    "compression": {"provider": "local", "model": "qwen3-32b", "params": {"temperature": 0.3}},
    "image_prompt": {"provider": "local", "model": "qwen3-32b", "params": {"temperature": 0.2}}
  }
}
```

| 필드 | 뜻 |
|---|---|
| `providers` | 연결 목록. 키가 연결 ID. |
| `type` | 연결 방식. 처음 범위는 `openai_compatible` 하나다(LM Studio·llama.cpp·vLLM 같은 로컬 서버, 그리고 같은 형식을 쓰는 외부 서비스). 다른 방식은 필요해질 때 추가한다. `mock`은 서버 없이 정해진 답을 내는 모의 연결이다(테스트·오프라인 확인용). |
| `default_model` | 이 연결의 기본 모델. 작업에 모델을 정하지 않으면 이것을 쓴다. |
| `key` | 금고 항목 참조(`secret:<이름>`). 필요 없으면 `null`. |
| `local_gpu` | 선택. 이 연결의 모델이 이 PC의 GPU에서 도는지. `true`면 요청이 이미지 작업과 GPU를 번갈아 쓴다. 없으면 주소가 이 PC일 때 `true`로 본다. |
| `trusted` | 같은 네트워크의 "내 서버"로 표시. `true`거나 주소가 이 PC(`127.0.0.1`, `localhost`, `::1`)면 로컬로 보고 외부 전송 확인을 하지 않는다. |
| `models` | 쓸 모델. `context`(맥락 길이, 토큰), `max_output`(선택, 최대 출력 토큰), `context_source`(`manual`·`service`·`table`, 값을 어디서 얻었는지), `tokenizer`(토크나이저 이름, 없으면 추정), `price`(선택, 100만 토큰당 가격. 사용자가 입력하며, 없으면 비용 대신 토큰 수만 보여 준다). 토큰 수는 0보다 큰 정수. |
| `context_cap` | 선택. 에이전트가 한 요청에 쓸 맥락의 상한(토큰). 없으면 131,072. |
| `tasks` | 작업별 기본 연결·모델·생성 설정. 작업: `compression`, `image_prompt`, `jsx_prompt`, `authoring`, `consistency`, `chat_test`, `agent`. 정하지 않은 작업은 `local`의 `default_model`을 쓴다. |

- 사용량 기록(`usage/<연-월>.jsonl`)은 요청 하나에 한 줄: 시각, 연결 ID, 모델, 작업, 작품 ID, 입력·출력 토큰, 비용(가격이 있을 때).
  요청·응답 내용은 남기지 않는다.
- 토크나이저(`tokenizers/<이름>/`)는 Hugging Face 형식 `tokenizer.json` 또는 앱이 아는 형식의 파일을 둔다. 플랫폼 프리셋의
  `count: "tokens:<이름>"`과 모델의 `tokenizer`가 이 이름을 가리킨다. 앱에 함께 넣을 토크나이저는 구현 단계에서 정한다.

## 가이드라인

가이드라인은 세 곳의 `guidelines/` 폴더에 둔다: 전역(`<데이터 루트>/guidelines/`), 플랫폼 프리셋
(`platforms/<프리셋 ID>/guidelines/`), 작품(`<작품 폴더>/.atelierx/guidelines/`). **폴더 안의 `.md` 파일이 곧 목록**이며,
따로 목록을 적지 않는다.

- 같은 이름의 가이드라인은 **작품 → 연결된 플랫폼 프리셋(`tags`의 뒤쪽부터) → 전역** 순서로 먼저 찾은 것을 쓴다.
  덮어쓴 파일이 있으면 화면에서 "작품용으로 바꿈"을 표시하고 원래 것과 비교할 수 있게 한다.
- 기능은 아래 정해진 이름으로 가이드라인을 찾는다. 같은 이름을 전역에 두면 모든 작품의 기본이 되고, 플랫폼 프리셋에 두면
  그 플랫폼용 규칙이, 작품에 두면 그 작품만의 규칙이 된다.
- 정해진 이름이 아닌 파일은 사람이 읽는 참고 문서다. LLM 작업을 할 때 추가 지침으로 골라 넣을 수 있다.
- 앱은 정해진 이름의 기본 가이드라인을 `app/` 안에 갖고 있다가, 데이터 루트를 처음 만들 때 전역 `guidelines/`에 복사한다.
  사용자가 고친 뒤에도 설정 화면에서 기본값으로 되돌릴 수 있다.

### 정해진 이름

| 이름 | 쓰는 곳 | 내용 예 |
|---|---|---|
| `platform.md` | 챗봇에 들어갈 글을 만드는 LLM 작업: 압축(05), 뼈대 작성(04), JSX 프롬프트용 문구(07). 앞부분에 함께 넣음 | 플랫폼 공통 규칙: 형식 제약, 금지 표현, 출력 방식 |
| `compression.md` | 압축(05) | 프롬프트 압축 규칙: 지킬 것, 줄일 것, 문체 |
| `image-prompt.md` | 이미지 프롬프트 변환(06) | 태그 작성 규칙, 모델 계열별 주의점 |
| `authoring/<규모>.md` | 뼈대 작성(04) | 규모별(`single`, `ensemble`, `simulation`) 뼈대 질문(`## 질문` 아래 목록을 앱이 양식으로 씀)과 구성 원칙 |
| `consistency.md` | 모순 검사(04) | 검사할 항목과 판단 기준 |
| `jsx.md` | JSX 프롬프트용 문구 만들기(07)와 JSX 편집 화면의 참고 | 플랫폼 JSX 사용 규칙: 제공 함수, 금지 사항, 권장 패턴, 응답에 넣는 방식 |
| `agent/<모드>.md` | 에이전트 패널(11)의 모드 하나 | 모드 카드 정보(머리 메타데이터)와 대화 방식 |

- 이름은 기능 문서를 쓰면서 늘어날 수 있다. 새 이름은 이 표에 추가한다.

### 에이전트 모드 지침

`agent/` 폴더의 `.md` 파일 하나가 모드 하나다. 파일 이름(확장자 뺌)이 모드 ID다. 같은 ID는 작품 → 플랫폼 프리셋 → 전역 순서로
먼저 찾은 것을 쓰고, 목록은 세 곳을 합친다.

```markdown
---
name: 캐릭터 다듬기
description: 캐릭터 파일의 말투와 설정을 대화로 다듬고 파일 전체를 제안합니다.
scope: file
order: 30
uses: [consistency.md]
---
(대화 방식: 먼저 물을 것, 정리 순서, 끝에 내놓을 것)
```

| 필드 | 뜻 |
|---|---|
| `name` | 카드 이름. 없으면 모드 ID. |
| `description` | 카드 설명 한 줄. |
| `scope` | 기본 범위: `file`(현재 파일), `work`(작품 전체). 없으면 `file`. |
| `order` | 카드 순서(작은 것부터). 없으면 100. |
| `uses` | 선택. 이 모드와 함께 에이전트에 보낼 지침 이름 목록(`[jsx.md, consistency.md]`). 이름마다 작품 → 플랫폼 프리셋 → 전역 → 기본값 순서로 찾은 파일 전체를 모드 지침 뒤에 넣는다. 모드(`agent/…`), `platform.md`(늘 들어감), 잘못된 이름은 무시, 최대 8개. 찾지 못한 이름은 요청 요약에 "없음"으로 남는다. |

- 앱 고정 지시는 파일이 아니라 앱 안에 있고 설정 화면에서 읽기만 할 수 있다.
- 요청 조립 순서와 앱 고정 지시와의 관계는 [03-llm](features/03-llm.md)의 "요청 조립".

## 내보내기

플랫폼에 올릴 파일을 만든다. 사용자 트리와 같은 경로·이름으로 내보내므로 화면에 보이는 그대로 나간다.

```text
<내보낼 폴더>/
├── 메인.md                       사용 중인 메인 프롬프트
├── 인물/
│   ├── 한서윤.md
│   └── 김도현.md
├── 세계관/학교.md
├── UI/상태창.jsx
└── _keywords.md                  로어북·캐릭터 항목별 ID·키워드·우선순위·항상 넣기 표
```

- 내보내는 것: 사용 중(`enabled`)인 `main`·`start`·`lorebook`·`character`·`jsx` 항목. 빼는 것: `note`, 사용하지 않는 항목, 항목이 아닌
  파일, `.atelierx/`.
- 각 파일에는 메타데이터 머리(`.md`의 앞부분 메타데이터, `.jsx`의 머리 주석)를 뗀 본문만 들어간다. 본문은 저장된 그대로다
  (용량 게이지와 내보낸 분량이 같다).
- 키워드처럼 플랫폼에 따로 입력하는 값은 `_keywords.md` 표 하나에 모은다(메타데이터 머리를 떼므로 활성화 설정을 여기로 옮긴다).
  순서는 `work.json`의 `order`를 따른다. `_keywords.md`는 내보내기 최상위의 예약 이름이다. 내보낼 항목 중 최상위에 같은 이름
  (대소문자 무시)이 있으면 검사가 경고하고, 이름을 바꾸기 전에는 내보내지 않는다.
- `_keywords.md`의 표 형식. 열 제목과 `항상 넣기` 값은 작품 언어(`work.json`의 `language`)를 따른다(이후 일반 폴더 가져오기를
  만들면 두 언어 모두 읽는다):

  ```markdown
  | 경로 | ID | 이름 | 키워드 | 우선순위 | 항상 넣기 |
  |---|---|---|---|---|---|
  | 인물/한서윤.md | C001 | 한서윤 | 서윤, 한서윤, 반장 | 100 | 아니요 |
  ```

  영어 작품의 열 제목은 `| Path | ID | Name | Keywords | Priority | Always |`이다.

  `경로`는 내보낸 폴더 기준 상대 경로이고 항목을 찾는 열쇠다. `ID`는 플랫폼에 옮길 때 대조용이며 없으면 빈칸이다. 키워드는
  쉼표와 공백(`, `)으로 나눈다. 키워드 안에 쉼표가 있으면 그 키워드를 큰따옴표로 감싼다. 칸 안의 `|`는 `\|`로 쓴다.
  `항상 넣기`는 `예`/`아니요`(영어 작품은 `yes`/`no`).
- 이미 파일이 있는 폴더로 내보낼 때는 덮어쓰기 전에 확인을 받고, 작품에 없는 항목의 파일이 남아 있으면 목록으로 보여 준다. 내보내기는 그 파일들을 지우지 않는다.
- 내보낼 때 `export` 스냅샷을 만들 수 있다. 배포 표시는 사용자가 붙인다.

## 낱개 파일 가져오기

파일 트리의 폴더에 `.md`·`.jsx` 파일을 들여올 때의 규칙이다. 작품 통째로 옮기기는 [꾸러미](#꾸러미). 화면은
[02-editor](features/02-editor.md).

- 앱은 종류를 짐작하지 않는다.
  - 메타데이터 머리가 있는 파일: 머리 그대로(종류·ID·키워드·모르는 필드 포함).
  - 머리 없는 `.jsx`: `jsx`(확장자로 정해짐).
  - 머리 없는 `.md`: 종류가 정해지지 않은 채로 두고, 사용자가 고르기 전에는 들여오지 않는다. `.md`는 `jsx`가 될 수 없다.
  - 머리를 읽을 수 없는 파일: 기본으로 빼고, 사용자가 고르면 파일 전체를 본문으로 한 `note`로 들인다.
- ID: 사용자가 적은 값 → 머리의 ID → 키워드 표의 ID → 종류의 다음 번호 순서. 작품에 이미 있거나 함께 들이는 파일과 겹치면
  다음 번호를 제안하고 바뀐 것을 보여 준다. 본문은 바꾸지 않는다(항목 사이의 ID 연결은 본문이 아니라 `.atelierx/` 쪽에 있다).
- 사용(`enabled`): 머리의 값, 없으면 `true`. 사용 중인 메인 프롬프트가 둘이 되면 알리기만 하고 바꾸지 않는다.
- 이름이 겹치면 새 파일 이름 뒤에 ` (2)`, ` (3)` …을 붙인다. 기존 파일은 바꾸지 않는다.
- 함께 고른 `_keywords.md`([내보내기](#내보내기)의 키워드 표)는 파일로 들이지 않고 표로 읽는다. 한국어·영어 열 제목을 모두 읽는다.
  경로 열이 같은 파일(없으면 파일 이름이 하나뿐인 행)에 키워드·우선순위·항상 넣기를 채운다(`lorebook`·`character`만, 끌 수 있음).
  종류는 채우지 않는다.
- 들이기 전에 `import` 스냅샷을 만든다. 한 번에 200개, 파일마다 2MB까지.

## 꾸러미

작품·설정을 옮기거나 백업하는 ZIP 파일(01-works "작품 꾸러미", 10-settings "꾸러미·백업"). 플랫폼용 내보내기와 다르다.

```text
atelierx-package.json            {format: "atelierx-package", schema_version, kind: works|settings, app_version, created_at, …}
works/<n>/work/…                 작품 폴더(.atelierx 포함, history는 고를 때만, trash는 빼고)
works/<n>/output/<작품 ID>/…     출력 루트의 이미지와 기록(채택한 것만·전부·없음)
works/<n>/reviews.json           그 이미지들의 검수 기록·채택 {records, adopted}
works/<n>/lora/<파일>            캐릭터가 참조하는 LoRA 파일(고를 때만)
settings/<영역>/…                설정 영역별 파일(settings, platforms, guidelines, providers, personas, image_library,
                                 image_presets, image_review, image_tags, vault)
```

- `works` 꾸러미의 `atelierx-package.json`에는 `options {images, history, lora}`와 작품마다 `{id, name, files, bytes, images, loras}`.
- ZIP 안 경로는 상대 경로만 받는다(`..`, 절대 경로, 드라이브는 거부).
- 올린 꾸러미와 받을 꾸러미는 `state/packages/`에 잠깐 두고 하루가 지나면 지운다.

## 휴지통

앱에서 지우는 것은 모두 휴지통으로 옮긴다. 휴지통에서 되살리거나 완전 삭제할 수 있다. 자동으로 비우지 않는다.

```text
<작품 폴더>/.atelierx/trash/<시각>-<짧은 id>/   작품 안에서 지운 것 (항목·폴더, 이미지 데이터 …)
├── entry.json
└── <원래 상대 경로 그대로의 파일들>

<데이터 루트>/.trash/<시각>-<작품·프리셋 ID>/   지운 작품 전체, 지운 플랫폼 프리셋
├── entry.json
└── <작품 폴더 전체 (.atelierx 포함) 또는 프리셋 폴더>
```

```json
{
  "schema_version": 1,
  "kind": "item",
  "deleted_at": "2026-10-02T16:00:00+09:00",
  "paths": ["인물/한서윤.md", ".atelierx/image/characters/C001/"],
  "ids": ["C001"],
  "size": 48213
}
```

| 필드 | 뜻 |
|---|---|
| `kind` | 지운 것의 종류: `item`, `folder`, `image`, `work`, `platform_preset` 등. |
| `paths` | 원래 경로(작품 폴더 기준. `work`·`platform_preset`은 데이터 루트 기준). 함께 지운 것은 한 묶음으로 둔다. |
| `ids` | 묶음에 들어 있는 항목 ID. 되살릴 때 충돌 검사에 쓴다. |
| `size` | 차지하는 크기. 휴지통 화면에 보여 준다. |

- 한 번에 지운 것은 한 묶음이다. 캐릭터를 지울 때는 이미지 데이터(`.atelierx/image/characters/<ID>/`)를, JSX를 지울 때는
  예시 props(`.atelierx/jsx/<ID>/`)를 함께 지울지 묻고, 함께 지우면 같은 묶음에 넣는다. 함께 지우지 않은 이미지 데이터는
  이미지 화면에 "항목 없는 이미지 데이터"로 보인다.
- **되살리기**: 묶음 전체를 원래 경로로 옮긴다. 같은 경로에 파일이 있으면 새 이름을, 같은 ID가 이미 있으면 새 ID를
  고르게 한다([ID](#id)의 ID 바꾸기와 같은 절차). 되살리기 전에 `before_bulk` 스냅샷을 만든다.
- **완전 삭제**: 휴지통 화면에서 묶음 하나 또는 전체를 확인을 받은 뒤 지운다. 이것만이 앱에서 데이터를 영구히 지우는
  방법이다. 지우기 전 시점의 스냅샷에 남아 있는 내용은 그대로 둔다(이력의 일부).
- 출력 루트의 파일(생성 이미지·로그)은 앱에서 지우면 **출력 휴지통**(`<출력 루트>/.trash/`)으로 간다. 같은 휴지통 화면에서
  되살리기·완전 삭제를 한다. 캐릭터 이미지 데이터를 완전 삭제할 때 출력 루트의 해당 캐릭터 폴더도 출력 휴지통으로 옮길지 따로 묻는다.
- LoRA 폴더의 파일은 이미지 생성 서버도 읽으므로 앱이 지우지 않는다. 서버 쪽 `atelierx` 폴더에서 지우면 원본이 지워진다.
- 휴지통은 파일 트리·내보내기·스냅샷에 넣지 않는다. 설정 화면에서 전체 크기를 보여 준다.

## 스냅샷

위치: `<작품 폴더>/.atelierx/history/`

```text
history/
├── objects/<해시 앞 2자>/<sha256>     파일 내용 (같은 내용은 한 번만 저장)
└── snapshots/<시각>-<짧은 id>.json    파일 이름(확장자 제외)이 스냅샷 id
```

- `<시각>`은 밀리초까지 쓴다(`20261002T150000123`). 이름 순서가 곧 만든 순서다. 밀리초가 없는 옛 id도 같은 초 안에서는 앞에 온다.

```json
{
  "schema_version": 1,
  "parent": "20261002T143000-9f8e",
  "created_at": "2026-10-02T15:00:00+09:00",
  "reason": "before_llm",
  "label": "압축 후보 채택 전",
  "release": null,
  "files": {"메인.md": "sha256…", "인물/한서윤.md": "sha256…", ".atelierx/work.json": "sha256…"}
}
```

- 대상: 사용자 트리의 항목(`.md`·`.jsx`)과 `.atelierx/`의 파일. 제외: `.atelierx/`의 `history/`, `trash/`, `drafts/`, `tests/runs/`,
  그리고 항목이 아닌 파일(이미지, 빌드 결과, 스크립트 등 — 크고 자주 바뀌어 이력을 부풀림).
- `reason`: `manual`(직접), `save`(저장 묶음), `before_llm`(LLM 결과 채택 직전), `before_restore`(되돌리기 직전),
  `before_bulk`(여러 파일을 한꺼번에 바꾸기 직전: ID 바꾸기, 이름 일괄 변경, 폴더 이동, 휴지통에서 되살리기, 형식 변환 등),
  `import`(가져오기 직후), `export`(내보낼 때, 선택).
- 지우기는 휴지통이 맡으므로 지우기 직전 스냅샷은 따로 만들지 않는다.
- `release`: 배포 표시. 예: `{"note": "1.2 배포", "at": "…"}`. 배포 표시된 스냅샷, `manual`, `before_bulk`는 자동 정리하지 않는다.
- 되돌리기는 파일 하나 또는 작품 전체. 되돌리기 전에 항상 `before_restore` 스냅샷을 만든다.
- 자동 정리: 오래된 `save` 스냅샷만 정리(기본: 최근 200개 + 하루 하나씩 30일). 어느 스냅샷에서도 쓰지 않는 객체를 지운다.
- `save` 스냅샷은 저장할 때마다가 아니라 일정 간격(기본 10분)으로 묶어서 만든다.

## 버전

| 버전 | 위치 | 무엇의 버전 |
|---|---|---|
| `layout_version` | `<데이터 루트>/atelierx.json` | 데이터 루트의 폴더 구조(`platforms/`, `image/`, `guidelines/` 등의 배치) |
| `layout_version` | `.atelierx/work.json` | 작품의 `.atelierx/` 구조. 작품 폴더가 다른 데이터 루트로 옮겨져도 스스로 판단할 수 있게 작품마다 둔다 |
| `schema_version` | 각 파일 | 그 파일 하나의 형식 |

- 앱보다 오래된 버전이면 변환을 제안한다. 변환 전에 작품마다 `before_bulk` 스냅샷을 만들고, 데이터 루트 단위 변환이면
  백업 폴더를 만든다.
- 앱보다 새 버전이면 해당 작품·파일을 읽기 전용으로 연다(새 앱이 만든 데이터를 옛 앱이 망가뜨리지 않게).


### 공식 기본 콘텐츠 배포와 가져오기 (#328)

- 배포원: `defaults/content-source.json`의 `{schema_version: 1, catalog_url: ""}`. 운영자가 정한 공개 HTTPS
  카탈로그 URL을 넣는다. 사용자 앱의 `config/image/content-source.json`에 같은 필드를 두면 우선한다. 비어 있으면 준비 중이다.
- 카탈로그: `{kind: "atelierx-default-content", schema_version: 1, packs: [...]}`. 팩은 최대 20개이며 각각
  `id`(영문·숫자·`_`·`-`), `kind`(`presets` 또는 `expressions`), `version`(콘텐츠 버전 문자열), `min_app_version`(세 자리 앱 버전),
  `title`, `description`, `author`, `license`, `url`, `size`(바이트), `sha256`(64자리)를 갖는다.
  팩 URL과 모든 리디렉션은 설정된 카탈로그와 같은 HTTPS 출처여야 한다. 인증 정보는 보내지 않는다.
- 카탈로그는 1 MiB, 각 전송 파일은 64 MiB까지 읽는다. 크기·SHA256·형식·최소 앱 버전을 확인한 뒤 미리보기만 만든다.
  그림체는 공유 ZIP schema 1~3, 감정 프롬프트는 `atelierx-prompt-library`의 expressions schema 1을 읽는다.
  연결된 공통 프롬프트/구도는 팩 안에 있어야 하며, 프리셋의 모델 참조는 schema 4로 보존한다.
- 적용 이력은 `data/image/content-imports.json`: `{schema_version: 1, packs: {<팩 ID>: {kind, version, items: {
  <종류:배포 항목 ID>: {target: <로컬 UUID>, source_hash, installed_hash}}}}}`. 배포본 원본과 설치 당시 내용의 해시를
  분리해 새 배포본과 사용자 수정을 구분한다. SHA256이 같은 모델의 로컬 경로 재연결은 사용자 수정으로 보지 않는다.
  사본 추가는 이력의 target을 새 UUID로 연결하고 이전 사용자 항목을 보존한다.
- `/api/image/content/status`, `/catalog`는 GET, `/preview`와 `/import`는 POST다. 조회/미리보기는 데이터를 쓰지 않는다.
  미리보기 토큰은 30분 유효하며 항목별 `new`, `same`, `update`, `modified`, 전/후 내용, 의존 항목을 돌려준다.
  적용은 `{token, choices: {<종류:배포 항목 ID>: add|replace|copy|skip}}`이며 전역에만 쓴다.
- 선택한 본 항목이 참조하는 의존 항목만 적용한다. 새 항목은 기본 포함, 기존 의존 항목은 기본 유지다. 사본으로 가져온
  의존 항목은 선택한 본 항목의 참조만 새 UUID로 바꾼다. 동일 내용은 건너뛰고 명시적으로 선택한 교체만 덮어쓴다.
- 적용 직전 현재 내용과 이력의 리비전을 비교한다. 다른 창의 변경은 409로 거절하고, 쓰기 실패는 대상 파일·미리보기·이력을
  FileCheckpoint로 복원한다. 완료 후 모델 다운로드 실패나 창 닫기는 가져온 콘텐츠를 되돌리지 않는다.

### 업데이트 확인 상태 (`state/update/notice.json`)

마지막 시도 `last_attempt`와 성공 `last_success`는 UTC epoch 밀리초다. `status`는 unchecked/latest/available/failed이며 checking은 실행 중 요청에서 계산한다.
`retries`는 자동 추가 시도 횟수(0~3), `next_retry`는 다음 재시도 시각, `server_not_before`는 서버가 허용하는 최초 시각이다.
`result`와 `available_version`은 마지막 성공 결과를 보존하며 `error`는 메시지 키·문구·값이다. `retryable`은 일시 오류 여부다.
기존 checked_at은 성공을 보장하지 않아 last_success로 이전하지 않는다. 기존 버전별 알림·설치 결과 중복 방지 필드는 유지한다.
재시도 슬롯이 진행 중이었는지는 `retry_in_progress`로 기록한다. 재시작 뒤 같은 슬롯을 다시 시도하며 횟수를 두 번 세지 않는다. 자동 확인 설정은 config/settings.json의 기존 필드를 사용한다.
