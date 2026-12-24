# CLAUDE.md

- 한국말, 존댓말로 대답한다. 선택지가 있는 질문은 AskUserQuestion으로 묻는다.
- 답은 결론부터 짧게 쓰되, 조사나 문장을 생략하지 않고 완전한 문장으로 쓴다.

## 작업 방식과 검증
- 시킨 일만 한다. 다른 할 일이 보이면 손대지 말고 마지막에 목록으로만 알린다.
- 검증은 묻지 않고 스스로 하되 아래 수준에 맞춘다. 통과한 검사는 다시 돌리지 않고, 성능 측정이나 전후 비교는 요청받았을 때만 한다.
- 확인하지 못한 것(실기기 화면, 로그인한 운영 화면 등)은 못 했다고 적는다.

| 변경 | 검증 |
|---|---|
| 문구·색·여백·문서 | 해당 폴더 typecheck 한 번. 문서만 바꾸면 생략 |
| 보통 기능·버그 수정 | typecheck + 바꾼 파일의 관련 테스트 한 번. 화면이면 휴대폰(390px)과 PC 크기를 둘 다 본다 |
| 위험한 변경 | 전체 테스트와 린트를 돌리고, 충분하다고 판단될 때까지 확인한다. 배포 뒤 실제 상태도 본다 |

위험한 변경: 엔티티 수정(`synchronize: true`라 곧 운영 DB 변경), 라오어·VR 주문 로직, 인증·`@OwnerOnly`, nginx·pm2·배포 설정, 재현이 어려운 버그(먼저 재현하거나 실패하는 테스트를 만든다).

확인 명령(각 폴더 안에서 실행):
- `holyseed-backend`: `npm run typecheck`, `npm run lint`, 관련 테스트 `NODE_PATH=../node_modules/jest/node_modules npx jest --findRelatedTests <파일>`, 전체는 뒤의 옵션 없이 `npx jest`(약 5초). jest는 타입을 검사하지 않으므로 typecheck를 함께 돌린다. `NODE_PATH`를 빼면 `jest-util` 오류로 죽는다.
- `dashboard`: `npm run typecheck`. 시험 빌드는 `npx vite build --outDir <임시 폴더>`로 한다. `npm run build`는 운영 중인 `dist`를 바로 바꾼다. 화면은 임시 빌드와 가짜 API를 헤드리스 Chrome으로 본다.
- `ad-native`: `npm run typecheck`. `src/lib/laofus-*.ts`를 고치면 `holyseed-backend`에서 `npx jest app-parity`(앱 계산이 엔진과 같은지)도 돌린다. 앱만 푸시하면 CI는 이 테스트를 돌리지 않는다.
- `wedding-front`: `npm run typecheck`. `npm run lint`는 기존 오류가 1,200개라 판단 기준으로 쓰지 않는다.
- GitHub CI는 `holyseed-backend`와 `packages/*`만 검사한다. 나머지는 위 명령이 유일한 검사다.
- 배포: `gh run list -c <커밋>`이 success인지 보고, 백엔드면 `curl localhost:8000/health`와 `curl localhost:8001/health`가 200인지 본다. 백엔드 푸시는 8001도 다시 띄우므로 주문 시각(KST 겨울 10:00·23:40, 여름 09:00·22:40) 앞뒤는 피한다.

## 저장소 구성

```
holyseed/
├── ad-native/         # 자산일기 앱 (Expo RN, 안드로이드 사이드로드 + OTA + 웹 익스포트 ad.holyseed.p-e.kr)
├── wedding-front/     # 결혼식 아카이브 웹 (Vite + React, localhost:3600)
├── dashboard/         # 소유자 전용 잡기능 대시보드 (Vite + React, dash.holyseed.p-e.kr)
├── holyseed-backend/  # API 서버 (NestJS) — 자세한 건 holyseed-backend/CLAUDE.md
└── packages/          # 공유 타입·유틸 (shared-types, shared-utils)
```

## 이 맥미니는 개발 환경이자 운영 서버다
- self-hosted GitHub Actions runner가 master push마다 이 저장소 경로(`/Users/jangseong-u/project/holyseed`)에서 그대로 `git reset --hard origin/master` 후 빌드·`pm2` 재시작을 한다.
- 그래서 커밋하지 않은 로컬 변경은 누가 푸시하든 배포 때 사라질 수 있다. 자리를 비우거나 작업을 멈출 땐 커밋(최소한 `git stash`)해 둔다.
- pm2로 상시 떠 있는 `holyseed-backend`(8000)는 운영 프로세스(DB `holyseed`)다. "로컬 테스트"로 8000을 부르면 운영 데이터가 바뀐다.
- 도메인: `ad.holyseed.p-e.kr`, `dash.holyseed.p-e.kr`, `wedding.holyseed.p-e.kr`. 옛 `holyseed.p-e.kr`은 2026-12에 DNS 레코드가 없어져 접속되지 않는다(공유 env `PUBLIC_BASE_URL`이 아직 이 값이라 외부에 주는 URL을 만들 때 쓰지 않는다).

## dashboard
- 소유자 전용: AD 이메일 로그인(`/api/ad/auth/login`) 후 `isOwner`가 아니면 거부. 개발 서버 localhost:3700.
- 잡기능 추가: `src/tools/<이름>/index.tsx`에서 `Tool`을 default export하고 `src/tools/registry.ts`의 `TOOLS`에 한 줄 추가.
- 배포: `deploy-dashboard.yml`이 `npm ci && npm run build`, nginx가 `dashboard/dist`를 직접 서빙하고 `/api`는 8000으로 보낸다. VR·라오어(8001)를 쓰는 도구를 넣으려면 nginx에 `/api/ad/vr`·`/api/laofus` → 8001 location을 추가해야 한다.
- 유튜브 받기 도구: 백엔드 `ad/modules/ytdl/`이 `/opt/homebrew/bin`의 `yt-dlp`·`ffmpeg`를 실행한다(`/usr/local` brew는 Intel용이라 쓰지 않는다). 받은 파일은 `~/ytdl-downloads/`에 1시간 보관. 유튜브 변경으로 깨지면 `/opt/homebrew/bin/brew upgrade yt-dlp`.
- 여행 일정표 도구(`tools/trip-planner`, 백엔드 `ad/modules/trip/`): 이 저장소는 공개라 여행 내용(날짜·숙소·항공·항목·사진·영상)을 커밋하지 않는다. 내용은 `~/trip-planner/current`(지금 여행 폴더를 가리키는 링크, `TRIP_DIR`로 변경)의 `trip.json`·`items.json`·`order.json`과 `thumbs/`·`photos/`·`videos/`에서 읽고, 파일이 바뀌면 재시작 없이 반영된다. 배치·찜·메모·일정은 DB `ad.trip_states`. 상태 규칙은 화면 `lib/state.ts`와 백엔드 `trip-state.ts`에 같은 내용으로 있으니 함께 고친다. 항목 번호 `no`는 저장된 기록과 이어지므로 바꾸지 않는다.

## ad-native
- Expo(managed). 4탭(홈/자산/거래장부/더보기). 같은 코드를 웹으로 익스포트해 `ad.holyseed.p-e.kr`도 서빙한다.
- 실기기·웹 모두 `https://ad.holyseed.p-e.kr/api/ad`를 직접 부른다(`app.json`의 `extra.apiBaseUrl`).
- 개발 서버 `npx expo start`는 필요할 때 사용자에게 확인하고 포그라운드로 띄운다(배포 서버를 겸하는 맥이라 백그라운드로 남기지 않는다).
- 코드를 바꾸면 사용자 확인 없이 `npm run typecheck` 후 `npm run publish-update`까지 한다. JS 번들을 자체 Expo Updates 서버(`/api/ad-native/updates/manifest`)에 올리는 것이고, 앱을 완전히 껐다 켜면 반영된다.
- OTA로 안 되는 변경(네이티브 모듈 추가, 권한, `app.json`의 `scheme`/`updates`/`android.package`)은 APK 셀프 업데이트로 낸다. 순서가 중요하다:
  1. `app.json`의 `expo.version`과 `expo.android.versionCode`를 둘 다 올린다. runtimeVersion = version이라, 안 올리면 구 APK가 새 JS를 받아 시작하자마자 죽는다.
  2. `npx expo prebuild -p android --clean` 후 `android/local.properties`의 `sdk.dir`를 복원하고, `cd android && ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a`(4 ABI 풀빌드는 50분). 서명은 템플릿 debug.keystore 그대로 둔다(바꾸면 덮어 설치가 안 된다).
  3. `npm run publish-apk -- --notes "변경 요약"` — `~/ad-native-updates/apk/`에 올리고 `latest.json` 갱신. 앱(≥1.2.0)이 실행·복귀 때 확인해 설치 창을 띄운다.
  4. 자동 설치가 없는 구 APK(≤1.1.0)는 `~/ad-native-updates/dl/<임의이름>.apk`로 복사해 `https://ad.holyseed.p-e.kr/ad-native-updates/dl/<이름>.apk` 링크를 주고, 설치 확인 후 지운다.
  - 오래 걸리는 빌드는 `run_in_background`가 턴 종료 때 죽을 수 있어 `python3 subprocess.Popen(start_new_session=True)`로 띄우고 로그를 본다.
- 업데이트 서버: `holyseed-backend/src/projects/ad-native/modules/updates/`(Expo Updates 프로토콜 v1, 코드 서명 없음). `AD_NATIVE_UPDATES_DIR`(기본 `~/ad-native-updates`, git clean에 안 지워지게 레포 밖), `AD_NATIVE_UPDATES_PUBLIC_URL`(기본 `https://ad.holyseed.p-e.kr`).

## holyseed-backend
- NestJS + TypeORM(PostgreSQL, `synchronize: true`), JWT, Swagger(localhost:8000/ad/docs, /wedding/docs).
- 프로젝트: `ad`(자산일기, `/api/ad/*`), `wedding`(`/api/wedding/*`), `laofus`(라오어, `/api/laofus/*`), `ad-native`(OTA 서버). 공유 모듈은 `src/shared/`.
- nginx(ad 도메인): `/api/ad/vr`·`/api/laofus`는 8001(laofus-backend, 실주문 프로세스), 나머지 `/api`는 8000. 그래서 VR·라오어 응답을 바꾸면 laofus-backend도 다시 띄워야 반영된다.

### 라오어 (SOXL 무한매수법) — 2026-07-15부터 LIVE
- pm2 `laofus-backend`(8001)가 토스증권 Open API로 실주문을 낸다. 평일 미국 동부 20:00(`LAOFUS_LEGS_CRON_ET`, KST 여름 09:00·겨울 10:00 — 토스 주문 시작 시각) 하루 한 번 스탠딩 LOC 주문을 접수한다. 접수 뒤 가격이 크게 움직여 증권사가 취소한 주문은 개장 10분 뒤부터 마감 30분 전까지 30분마다(`laofus-reconcile-open`, `laofus-recheck-1`·`-2`) 확인해 다시 건다(매수는 현재가 +20% 이하, 매도는 −20% 이상). 토스 앱에서 직접 취소한 주문도 다시 걸리므로, 정말 취소하려면 먼저 앱 운영에서 일시정지한다. 접수가 실패했거나 모드 확인을 기다리느라 넘어간 날은 `laofus-catch-up-1`·`-2`가 30분마다 확인해 다시 접수한다(`runIfMissed`).
- VR(TQQQ 밸류 리밸런싱, `ad/modules/vr`)도 같은 토스 계좌·토큰을 쓰므로 같은 프로세스에서 돈다(별도 pm2 앱으로 나누면 토큰이 경합한다).
- `.env`는 늘 `LAOFUS_LIVE=false`/`LAOFUS_SCHEDULER=false`(안전 기본값)이고, LIVE는 pm2 env로만 켠다. 원본 정의는 `ecosystem.config.js`의 laofus-backend 하나다. CI 배포는 이걸 `--env production`으로, 수동 재기동용 `ecosystem.local.config.js`는 이걸 그대로 가져와 같은 env(production, `DB_DATABASE=holyseed` 고정)로 띄운다. 로그는 `~/production/logs/laofus-out-<pm2 id>.log`·`laofus-error-<pm2 id>.log`(가장 최근 파일).
- 수동 재기동은 `cd holyseed-backend` 안에서 `yarn workspace @holyseed/backend build && pm2 delete laofus-backend && pm2 start ecosystem.local.config.js --only laofus-backend`. 단순 `pm2 restart`는 캐시된 옛 env를 재사용해 LIVE가 조용히 꺼질 수 있고(2026-07-23 발생), 저장소 루트에서 실행하면 start가 실패해 엔진이 내려간다.
- 완료 기준: `curl localhost:8001/health` 200, `pm2 env <id>`에서 `LAOFUS_LIVE`·`LAOFUS_SCHEDULER`가 `true`.
- 잔금은 `laofus.engine_state.cash` 기준(계좌 예수금 아님). 계좌와 DB 보유수량이 다르면 엔진이 주문을 멈춘다.
- 앱 운영 화면(2026-12-07): 무한매수 개요 [운영 ›]에서 일시정지/재개·사이클 종료·새 사이클·지금 실행. `/api/laofus/ops/*`(소유자 전용, `services/ops.service.ts`)가 미리보기(계좌 점검) → 확인 → 실행 순으로 돌고 실행 때 다시 점검한다. 일시정지 = `engine_state.paused`(체결 회수만). 새 사이클 최소 원금 = SOXL 현재가 × 48, 예수금 − 원금이 VR Pool보다 작으면 거부. VR은 앱 "지금 실행"이 없다(예약 실행 + V 갱신만). V 갱신은 종료일 종가가 확정되는 종료 다음 날 KST 10:00부터 된다.
- 리버스모드(2026-12-21, `core/reverse.ts`): T>19 소진 시 마감 직후 회수(ET 16:10)에서 `engine_state.mode_prompt='enter-reverse'`를 남기고 주문을 멈춘다. 앱 운영 [모드 전환 확인]으로 `mode='reverse'`가 되면(첫매도 체결 전에는 [리버스모드 전환 취소]로 주문까지 취소하고 확인 대기로 되돌릴 수 있다) 첫날 보유÷10을 기준가×0.8 LOC로 매도(토스에 장마감 시장가가 없어 대용), 이후 직전 5거래일 종가 평균 별지점 LOC로 ÷10 매도 + 잔금÷4 쿼터매수. 직전 종가 > 평단×0.8이면 `exit-reverse`로 다시 멈추고 확인 후 일반모드(T 유지). 끝낸 사이클은 [사이클 이어가기]로 T·보유·평단 그대로 잔금만 다시 넣어 연다.
- 실제 사이클 적용·실주문 버튼은 사용자가 앱에서 직접 누른다.
- 방법론·운용 규칙·원문과 다른 점·지난 사고: `docs/laofus/README.md`. `yarn laofus:seed`는 사이클·체결·엔진 상태를 모두 지우고 2026-07 데이터를 넣으므로 운영 DB에 쓰지 않는다.

### AD에 합쳐진 개인 모듈 (예전 lab, 2026-10-01 통합)
- `ad/modules/`의 `vr`, `worklog`(근무일지·급여), `expense`(지출, MCP로만 사용), `spacex`(스페이스X 매수 기록). 경로 `/api/ad/<모듈>`, DB `ad` 스키마, 인증은 AD JWT 하나. `/api/lab/*`·`lab.holyseed.p-e.kr`은 없다.
- 현장 자재 메모(`ad/modules/site-memo/`, 2026-12-02): 계정별 데이터라 소유자 전용이 아니다. 수량 모델(2026-12-06): 자재는 현장 단위로 등록(`site_memo_site_materials`), 처음 수량은 현장 보관, 구역에 나눔(`site_memo_slots`). 기록은 `site_memo_logs`(USE/RESTOCK/ADJUST/MOVE, `zone_id`·`from_zone_id`, null = 현장 보관). 총량 = 보관 + 구역 남음 + 사용. 구역을 지우면 남은 양은 보관으로 돌아간다.

### MCP (`/api/ad/mcp/:token`)
- 커넥터 주소는 `https://ad.holyseed.p-e.kr/api/ad/mcp/<토큰>`(`AD_MCP_PUBLIC_URL`로 변경 가능). 세션리스라 POST만 받고 GET/DELETE는 405.
- 기본 도구(`mcp.service.ts`)는 조회·추가·수정까지다. 삭제 도구는 되돌릴 수 없어서 일부러 뺐다(앱에서 직접).
- 소유자 토큰에만 VR·근무일지·지출 도구가 붙는다(`owner-tools.service.ts`). 현장 자재 도구 19개(`site-memo-tools.service.ts`, 삭제·사진 업로드 제외)는 모든 토큰에 붙는다.
- 도구 `name`은 영문만 된다(Claude API 규칙). 한국어는 `title`·`description`에 쓴다.

### 소유자 전용 영역 (2026-10-03)
- AD는 이메일·구글로 누구나 가입할 수 있다. 그래서 VR·근무일지·지출·스페이스X REST와 라오어 조회 `/api/laofus/*`는 `@OwnerOnly()`(`common/guards/jwt-auth.guard.ts`, 판별 `common/utils/owner.ts`)로 소유자만 허용한다(그 외 403).
- 소유자 = `OWNER_USER_ID`(계정 번호, 쉼표로 여러 개). 비면 `MCP_OWNER_EMAIL`로 폴백, 둘 다 비면 전부 거부. 이메일은 인증 없이 가입돼 선점될 수 있어 번호가 기본이다.
- `OWNER_ONLY=false`면 검사를 끈다(롤아웃·비상용, 라오어는 이때만 익명 조회 허용). 운영은 true(또는 미설정). 바꾸면 holyseed-backend와 laofus-backend 둘 다 재시작한다.
- `/vr/run`은 소유자 + `X-Laofus-Key`, `/laofus/run`은 서버 키만. JWT는 `aud=ad`만 인정. `/users/me`·로그인 응답의 `isOwner`로 앱이 라오어·근무일지 모드를 숨긴다.
- id로 직접 수정하는 경로(정기 항목·카테고리·초대 취소·스냅샷 조회·자산 상세)는 서비스에서 가구 멤버십·권한을 확인한다.

## 명령어
- holyseed-backend: `npm run start:dev`, `npm run build`. 검증 명령은 위 "작업 방식과 검증" 참고.
- 루트: `yarn dev:back`, `yarn dev:ad-native`, `yarn typecheck:ad-native`.

## API 규칙
- HTTP 메서드는 GET과 POST만 쓴다. GET은 필터 없는 전체 조회에만, 필터·검색·페이지네이션이 있는 조회와 생성·수정·삭제는 모두 POST(`/:id/update`, `/:id/delete`처럼). PUT·PATCH·DELETE는 쓰지 않는다.
- 응답 형식:

```typescript
interface SuccessResponse<T> {
  success: true;
  message: string;
  data: T;
  timestamp: string; // ISO 8601
}
```
