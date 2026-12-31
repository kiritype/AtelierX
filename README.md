# AtelierX 웹 설명서

[공개 설명서](https://atelierx.cftm.net/)의 운영 브랜치는 `manual`입니다. 웹에서 공개할 원고와 캡처만 이 브랜치에 둡니다. 앱에 동봉되는 오프라인 설명서는 [앱 브랜치](https://github.com/kiritype/AtelierX/tree/main/docs/manual)에서 따로 빌드합니다.

## 수정과 검증

Node.js 24와 npm을 사용합니다. 처음에는 전용 작업 폴더에서 아래 명령으로 시작하세요.

```sh
git clone --single-branch --branch manual https://github.com/kiritype/AtelierX.git atelierx-manual
cd atelierx-manual
npm ci
npm run manual:check
npm run manual:preview
```

- 원고는 `docs/manual/`에서 편집합니다. 새 페이지는 `pages.json`에 한 번만 등록합니다. 링크에는 상대 Markdown 경로를 사용합니다.
- 캡처는 `screenshots/`에 넣고, 가상 데이터와 공개할 수 있는 화면만 사용하세요. 원본 캡처도 웹에서 열립니다.
- `npm run manual:build`는 VitePress로 `dist/manual-site/`를 만들고 버전·목차·사이트맵·내부 링크·캡처를 검사합니다.
- `npm run manual:check`는 같은 빌드와 Wrangler 배포 구성을 검사합니다. 공개 사이트는 바뀌지 않습니다.
- `npm run manual:preview`로 [로컬 사이트](http://127.0.0.1:8787/)를 열어 검색, 이동, 원본 이미지와 모바일 목차를 확인합니다. 기존 `.html` 주소로도 같은 페이지가 열려야 합니다.

## 공개와 앱 릴리스

Cloudflare Workers Builds에서 `kiritype/AtelierX`를 `atelierx-manual`에 연결하고 운영 브랜치를 `manual`로 지정합니다. 미리보기 빌드는 끕니다. 루트는 `/`, 빌드 명령은 공란, 배포 명령은 `npx wrangler deploy`입니다. [Wrangler 설정](wrangler.jsonc)에서 빌드하고 정적 파일만 게시합니다. 도메인은 Cloudflare에서 관리합니다.

**연결 후 `git push origin manual`을 실행하면 운영 배포가 시작됩니다.** 해당 커밋의 Workers Builds 성공과 [변경 기록](https://atelierx.cftm.net/changelog), 검색, 이미지, 404 응답을 확인하세요. 문제가 생기면 해당 변경을 되돌린 커밋을 검증한 뒤 다시 게시합니다.

앱과 웹의 Git 이력은 독립적입니다. 초기 원고는 [v0.8.8](https://github.com/kiritype/AtelierX/tree/6c05c947aeec3200fe812dae659998e2b8702f21/docs/manual) 기준입니다. 릴리스 시 앱 저장소에서 두 버전의 차이를 확인하세요.

```sh
git fetch origin main manual
git diff origin/main origin/manual -- docs/manual/index.md docs/manual/changelog.md docs/manual/pages.json docs/manual/guide docs/manual/tutorial docs/manual/screenshots docs/manual/public
```

1. 앱 출시가 확정되면 해당 버전의 변경 사항과 웹에서 먼저 고친 내용을 대조합니다. 필요한 원고와 캡처만 반영합니다. 앱 브랜치 전체를 병합하지 않습니다.
2. 설명서 기준 버전을 바꿀 때는 `npm version X.Y.Z --no-git-tag-version`으로 루트 패키지와 잠금 파일을 갱신하고 `docs/manual/changelog.md`의 첫 버전과 맞춥니다.
3. 웹에서 먼저 고친 사용법은 다음 앱 릴리스에 포함되도록 앱의 `dev` 브랜치에도 반영합니다. 웹용 VitePress 설정과 오프라인 렌더러는 따로 유지합니다.
