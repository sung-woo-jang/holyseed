# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

- 항상 한국말을 할 것
- 존댓말을 사용할 것
- AskUserQuestion 도구로 선택형 질문을 적극 활용할 것

---

## 프로젝트 개요

**Asset Diary (자산일기)**는 가구 단위 자산 스냅샷·거래·정기지출을 관리하는 서비스입니다. Vite 기반 웹앱과 NestJS 백엔드로 구성되어 있습니다.

---

## 모노레포 구조

```
holyseed/
├── ad-native/                # 자산일기 RN 앱 (Expo, Android 사이드로드 + OTA + 웹 익스포트)
│
├── wedding-front/           # 결혼식 아카이브 웹앱 (Vite + React)
│
├── dashboard/               # 다목적 대시보드(잡기능 모음, Vite + React) — dash.holyseed.p-e.kr
│
└── holyseed-backend/    # API 서버 (NestJS)
    └── CLAUDE.md            # Backend 프로젝트 가이드
```

---

## 개발 환경 = 배포 환경 (맥미니 겸용)

이 맥미니는 로컬 개발 환경이면서 동시에 self-hosted GitHub Actions runner로서 실제 배포(빌드·`pm2 restart`)까지 담당합니다. `deploy-*.yml` 워크플로우는 master push 시 **지금 개발 중인 이 저장소 경로(`/Users/jangseong-u/project/holyseed`)에서 그대로** `git reset --hard origin/master`를 실행합니다.

⚠️ **따라서 커밋되지 않은 로컬 변경은 언제든 덮어써져 유실될 수 있습니다.** 작업을 중단하거나 자리를 비울 때는 항상 커밋(또는 최소한 `git stash`)해두고, uncommitted 상태로 방치하지 않을 것.

---

## 서브프로젝트 개요

### 1. wedding-front (결혼식 아카이브)

- Vite 6 + React 19 + CSS Modules, FSD 구조
- 개발 서버: localhost:3600

### 1-1. dashboard (다목적 대시보드)

- Vite 6 + React 19 + TypeScript, 개발 서버 localhost:3700. 소유자 전용 — AD 이메일 로그인(`/api/ad/auth/login`) 후 `isOwner`가 아니면 접근 거부
- 도구: **유튜브 받기**(`src/tools/youtube-download`) — 백엔드 `ad/modules/ytdl/`(`/api/ad/ytdl/*`, 소유자 전용)가 `yt-dlp`·`ffmpeg`(둘 다 `/opt/homebrew/bin`, arm64 brew로 설치 — `/usr/local`의 brew는 Intel Tier3라 쓰지 말 것)를 실행. 받은 파일은 `~/ytdl-downloads/`에 1시간 보관 후 삭제. 유튜브 변경으로 깨지면 `/opt/homebrew/bin/brew upgrade yt-dlp`
- 잡기능은 `src/tools/<이름>/index.tsx`에서 `Tool`을 default export하고 `src/tools/registry.ts`의 `TOOLS`에 한 줄 추가
- 배포: master push 시 `deploy-dashboard.yml`이 이 저장소 경로에서 `npm ci && npm run build`, nginx가 `dashboard/dist`를 직접 서빙(`/api`는 8000 프록시, 같은 오리진). VR·라오어(8001)를 쓰는 도구를 넣을 땐 nginx에 `/api/ad/vr`·`/api/laofus` → 8001 location 추가 필요

### 1-2. ad-native (자산일기 React Native 앱)

- Expo(managed) + React Native. 데이터 레이어(auth store, TanStack Query 훅, API 클라이언트)·화면 구성(홈/자산/거래장부/더보기 4탭)을 갖춘 개인용 Android 사이드로드 앱. Expo 웹 익스포트로 `ad.holyseed.p-e.kr` 웹 서비스도 동일 코드베이스에서 서빙 (구 ad-front 대체, 2026-09-09)
- 개발 서버: `cd ad-native && npx expo start` (Expo Go로 QR 스캔) — 임의로 백그라운드 실행 금지, 필요할 때마다 확인 후 포그라운드로 실행
- 로컬 프록시 없이 실기기에서 항상 `https://ad.holyseed.p-e.kr/api/ad`를 직접 호출 (`app.json`의 `extra.apiBaseUrl`)
- **⚠️ 자동 업데이트(OTA) 배포 — ad-native 코드를 수정했다면 반드시 세트로 실행할 것, 사용자에게 재확인 없이 진행**:
  1. `cd ad-native && npm run typecheck`
  2. `npm run publish-update` — `expo export`로 뽑은 JS 번들을 자체 호스팅 Expo Updates 서버(`holyseed-backend`의 `/api/ad-native/updates/manifest`)에 등록. 사용자는 앱을 완전히 껐다 켜기만 하면 재설치 없이 반영됨(핫스왑 아님, 다음 실행부터 적용)
  - 네이티브 모듈 추가·권한 변경·`app.json`의 `scheme`/`updates`/`android.package` 등 네이티브 설정 변경처럼 OTA로 반영 안 되는 경우만 예외 — **앱 내 자동 설치(APK 셀프 업데이트)** 절차:
    1. `app.json`의 `expo.version`과 `expo.android.versionCode`를 둘 다 올릴 것 (runtimeVersion = version이라, 올리지 않으면 새 네이티브 모듈이 없는 구 APK가 새 JS를 받아 시작하자마자 크래시)
    2. `npx expo prebuild -p android --clean` (끝나면 `android/local.properties`의 `sdk.dir`가 지워지므로 복원) → `cd android && ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a` (arm64 전용이라 빌드·용량이 1/3 수준. 4 ABI 풀빌드는 50분). 서명은 템플릿 debug.keystore 그대로라 기존 앱 위에 덮어 설치됨 — 바꾸지 말 것
    3. `cd ad-native && npm run publish-apk -- --notes "변경 요약"` — APK를 `~/ad-native-updates/apk/`에 올리고 `latest.json` 갱신 (app.json과 APK 버전이 다르면 거부). 앱(≥1.2.0)은 실행/복귀 시 이를 확인해 "받아서 설치" 창을 띄우고, 설정/더보기의 "업데이트 확인"도 APK를 먼저 확인함
    4. 자동 설치 기능이 없는 구 APK(≤1.1.0)는 한 번은 수동 설치 필요: 그때는 `~/ad-native-updates/dl/`에 임의 이름으로 복사해 `https://ad.holyseed.p-e.kr/ad-native-updates/dl/<이름>.apk` 링크를 전달하고, 설치 확인 후 삭제
    - 백그라운드(`run_in_background`) 빌드는 턴이 끝나면 죽는 경우가 있어, 오래 걸리는 빌드는 `python3 subprocess.Popen(start_new_session=True)`로 분리 실행하고 로그를 폴링할 것
- 백엔드 쪽 구현: `holyseed-backend/src/projects/ad-native/modules/updates/` (Expo Updates 프로토콜 v1, 코드 서명 없음). 관련 env: `AD_NATIVE_UPDATES_DIR`(업데이트 번들 저장 위치, 기본 `~/ad-native-updates` — 배포 시 git clean에 안 지워지도록 레포 밖 경로), `AD_NATIVE_UPDATES_PUBLIC_URL`(에셋 다운로드 URL 베이스, 기본 `https://ad.holyseed.p-e.kr` — 공유 `PUBLIC_BASE_URL`과 실제 라우팅 도메인이 달라 재사용하면 404 남, 절대 재사용하지 말 것)

### 2. holyseed-backend (API 서버)

**기술 스택:**

- **프레임워크**: NestJS
- **데이터베이스**: PostgreSQL + TypeORM (synchronize: true)
- **인증**: JWT
- **API 문서**: Swagger

**프로젝트 구조:**

- **AD 프로젝트**: `src/projects/ad/` - Asset Diary 모듈 (`ad` 스키마, `/api/ad/*`)
- **WEDDING 프로젝트**: `src/projects/wedding/` (`wedding` 스키마, `/api/wedding/*`)
- **LAOFUS 프로젝트**: `src/projects/laofus/` - SOXL 무한매수법 자동매매 (`laofus` 스키마, `/api/laofus/*`)
  - 토스증권 Open API로 미국 장마감 65분 전(KST 03:55/04:55 cron — 소수점 주문 당일 체결 컷오프 대응) LOC 에뮬레이션 매매
  - **⚠️ LIVE 운용 중 (2026-07-15~)**: pm2 `laofus-backend`가 상시 가동하며 실주문 담당. `.env`는 항상 `LAOFUS_LIVE=false`/`LAOFUS_SCHEDULER=false`(안전 기본값) — LIVE는 `ecosystem.local.config.js`의 pm2 env 주입으로만
  - `laofus-backend`는 8001 포트 전용(holyseed-backend 8000과 분리, 2026-07-23 포트충돌 크래시 수정). ad-hoc `nest dev`(8000)는 `holyseed-backend`와 충돌하니 그쪽을 `pm2 stop`. 백엔드 수정 반영은 `yarn workspace @holyseed/backend build && pm2 delete laofus-backend && pm2 start ecosystem.local.config.js --only laofus-backend` (단순 `pm2 restart`는 pm2가 캐싱한 구 env를 재사용해 LIVE/SCHEDULER가 조용히 꺼진 채 남을 수 있음 — 2026-07-23 실제 발생)
  - **주의**: 무매 잔금은 `laofus.engine_state.cash` 기준 (계좌 예수금 아님). 계좌-DB 보유수량 불일치 시 엔진이 주문 중단
  - **앱 운영 화면 (2026-12-07)**: 앱 무한매수 개요 [운영 ›]에서 일시정지/재개·사이클 종료·새 사이클 시작·지금 실행(실주문). `/api/laofus/ops/*`(소유자 전용, `services/ops.service.ts`) — 미리보기(계좌 점검) → 확인 창 → 실행, 실행 때 점검 재검사. 일시정지 = `engine_state.paused`(체결 회수만). 새 사이클 최소 원금 = SOXL 현재가 × 48, 예수금 − 원금이 VR Pool 아래면 거부. VR은 앱 "지금 실행" 없음(예약 실행 + V 갱신만)
  - 방법론 문서·운용 규칙: `docs/laofus/README.md` 필독. 시드: `yarn laofus:seed`. (웹 대시보드는 2026-10-01 초기화됨 — 무한매수법은 앱 라오어 탭에서 확인)
- **lab은 ad로 합쳐짐 (2026-10-01)**: 예전 `lab` 프로젝트(`/api/lab/*`, `lab` 스키마, lab 로그인)는 없어지고 모듈이 AD 프로젝트로 이동
  - `src/projects/ad/modules/`의 `vr`(TQQQ 밸류 리밸런싱, **실주문 엔진 — laofus-backend :8001에서 LIVE**), `worklog`(근무일지·급여), `expense`(지출, Claude MCP로만 사용), `spacex`(스페이스X 매수 기록)
  - 경로 `/api/ad/vr·worklog·expense·spacex`, DB `ad` 스키마(마이그레이션 `MergeLabIntoAd`로 이동), 인증은 AD JWT 하나. `/api/lab/*`·`lab.holyseed.p-e.kr`은 제거됨
  - MCP: `/api/ad/mcp/:token`에 소유자 계정(`MCP_OWNER_EMAIL`)일 때만 VR·근무일지·지출 도구가 추가로 노출 (`ad/modules/mcp/owner-tools.service.ts`)
  - 자산관리 MCP 기본 도구(`mcp.service.ts`)는 조회·추가·**수정**(`update_asset/transaction/recurring/category`)까지이고, **삭제 도구는 의도적으로 제외**(되돌릴 수 없어서 앱에서 직접). POST 외 GET/DELETE 요청은 405 (세션리스 서버)
  - **현장 자재 메모 (잡기능, 2026-12-02)**: `ad/modules/site-memo/`(`/api/ad/site-memo/*`, 계정별 데이터라 소유자 전용 아님). MCP 도구 19개(`site_memo_*`, 조회·등록·수정·사용/입고·나누기·보정·기록 되돌리기, 삭제·사진 업로드 제외)는 소유자 게이트 없이 모든 토큰에 노출 (`ad/modules/mcp/site-memo-tools.service.ts`)
  - **수량 모델 (2026-12-06 구조 변경)**: 자재는 **현장 단위**로 등록(`site_memo_site_materials`) → 처음 수량은 '현장 보관'(`storage`) → 구역에 나눔(`site_memo_slots`, 구역별 남은 수량). 기록은 `site_memo_logs`(USE/RESTOCK/ADJUST/MOVE + 칸 `zone_id`·`from_zone_id`, null = 현장 보관). 사용은 칸별 차감, 입고는 늘 보관으로, 총 = 보관 + 구역 남음 + 사용. 구역 삭제 시 남은 양은 보관으로 복귀. 예전 구역별 자재 테이블(`site_memo_materials`·`site_memo_usages`)은 기동 시 1회 정리됨(테스트 데이터라 이관 없음)
  - **nginx(ad 도메인)**: `/api/ad/vr`·`/api/laofus`는 :8001(실주문 프로세스), 나머지 `/api`는 :8000
- **소유자 전용 영역 (2026-10-03)**: AD는 이메일·구글 첫 로그인으로 **누구나 가입**할 수 있어서, 개인 영역(VR·근무일지·지출·스페이스X REST, 라오어 조회 `/api/laofus/*`)은 `@OwnerOnly()` 가드(`common/guards/jwt-auth.guard.ts`, 판별 `common/utils/owner.ts`)로 소유자 계정만 허용(그 외 403)
  - 소유자 = `OWNER_USER_ID`(계정 번호, 쉼표로 여러 개). 비어 있으면 `MCP_OWNER_EMAIL` 이메일로 폴백, 둘 다 비면 전부 거부. 이메일은 인증 없이 가입돼 선점 위험이 있어 번호가 기본
  - `OWNER_ONLY=false`면 검사 해제(롤아웃·비상용) — 라오어는 이때만 예전처럼 익명 조회 허용. **운영은 true(또는 미설정)**. 값을 바꾸면 `holyseed-backend` + `laofus-backend`(delete+start 절차) 둘 다 재시작
  - `/vr/run`은 소유자 + `X-Laofus-Key`, `/laofus/run`은 서버 키만. JWT는 `aud=ad`만 인정(`/api/laofus` 포함). `/users/me`·로그인 응답의 `isOwner`로 앱이 라오어·근무일지 모드를 숨김
  - id로 직접 수정하는 경로(정기 항목·카테고리·초대 취소·스냅샷 조회·자산 상세)는 서비스에서 가구 멤버십/권한 확인
- **공유 모듈**: `src/shared/` - 파일 업로드, 헬스체크, 주소 검색

**개발 환경:**

- Docker Compose로 PostgreSQL 관리
- 개발 서버: localhost:8000
- Swagger: localhost:8000/ad/docs, localhost:8000/wedding/docs

**자세한 내용**: `holyseed-backend/CLAUDE.md` 참조

---

## 공통 명령어

| 작업    | holyseed-backend |
|-------|---------------------|
| 개발 서버 | `npm run start:dev` |
| 빌드    | `npm run build`     |
| 린트    | `npm run lint`      |
| 테스트   | `npm run test`      |

루트에서: `yarn dev:back`, `yarn dev:ad-native`, `yarn typecheck:ad-native`

---

## API 개발 규칙

### HTTP 메서드 제약사항

⚠️ **중요**: 이 프로젝트에서는 **GET과 POST만 사용**하며, **조회에도 POST를 우선 사용**합니다.

- ✅ **GET**: 전체 데이터 조회만 (필터 없음)
- ✅ **POST**: 모든 데이터 요청 (필터/검색/페이지네이션 포함), 생성/수정/삭제
- ❌ **PUT, PATCH, DELETE**: 사용 금지

### 공통 응답 형식

```typescript
interface SuccessResponse<T> {
    success: true;
    message: string;
    data: T;
    timestamp: string; // ISO 8601
}
```
