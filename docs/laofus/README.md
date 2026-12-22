# laofus — SOXL 소수점 무한매수법 자동매매

라오어 무한매수법 V4.0(40분할)을 토스증권 Open API로 자동화. 원본 프로젝트(`~/Desktop/Project/laofus`)에서 2026-07-15 이관.

## 시스템 구성

| 부분 | 위치 |
|---|---|
| 판단 로직 (순수함수) | `packages/laofus-core/` — 백엔드·프론트 공유, 테스트 19개 |
| 엔진 + API | `holyseed-backend/src/projects/laofus/` (`laofus` DB 스키마, `/api/laofus/*`) |
| 대시보드 | `laofus-front/` (:3800) |
| 방법론 문서 | `docs/laofus/방법론/`, `docs/laofus/VR/` |
| 토스 API 스펙 | `docs/laofus/toss-openapi.json` |

## 운용 규칙 (요약 — 상세는 방법론 문서)

**LOC 에뮬레이션**: 토스 LOC(`LIMIT`+`CLS`)는 정수 수량만 지원 → 소수점 무매는 **장마감 30분 전 현재가로 조건 판단 + 시장가 주문** (`orderAmount` 금액지정 매수 / 소수점 수량 매도, 둘 다 정규장만).

⚠️ **소수점 주문 당일 체결 컷오프** (2026-07-16 실주문 사고 + 07-17 프로브로 확인): `orderAmount` 시장가 주문은 **마감 65분 전까지는 0.5초 즉시 체결**되지만, **마감 40분 전부터는 다음 세션 개장 배치로 이월**된다 (`orderedAt`이 다음 개장 시각으로 재설정, PENDING 유지). 컷오프는 40~65분 전 사이.

정상 흐름 (마감 65분 전 실행):
1. KST 03:55 — 판단 + 주문 접수 → `laofus.pending_orders` 원장 기록 → 즉시 체결 → 당일 trade·state 반영

안전망 (이월·지연 체결 시 — 휴장 단축일 등으로 컷오프에 걸린 경우):
2. 다음 세션 개장(22:30/23:30)에 토스가 체결 → 22:40/23:40 회수 크론(+ 매 실행 시작 시)이 `reconcile`로 DB 반영
3. 미회수 주문이 남아 있으면 신규 주문 스킵 (중복 매수 방지). 취소/거부면 FAILED, 부분 체결분은 반영

- **2026-07-28~31**: 하락장 장기화 대응으로 판단·매매 주기를 매 거래일 → 2거래일에 1회로 완화 시도 (`engine_state.last_decision_us_date`와 `previousBusinessDay` 비교). 그런데 KST 새벽 실행 시 `previousBusinessDay`가 이미 그날의 목표 거래일 자신을 가리키는 특성 때문에 비교가 항상 어긋나 **실제로는 한 번도 발동하지 않은 죽은 코드**였음(07-27~31 5거래일 연속 매일 매수 체결로 확인). 방법론 원문(무한매수법_V4.0_방법론_1.일반모드.md 5·6절)도 "매일 걸어놓는다"고 명시하므로, 2026-07-31 게이트를 제거하고 매일 판단으로 복원. `last_decision_us_date`는 이제 EOD와 장중 매도 감시(monitorSell) 간 당일 중복 실행 방지 용도로만 사용
- 별% = (20 − T)%, 별지점 = 평단 × (1 + 별%), 1회매수금 = 잔금/(40 − T)
- 전반전(T<20): P<평단 → 전액 매수(T+1) / 평단≤P<별지점 → 절반(T+0.5) / P≥별지점 → 매수 없음
- 후반전(20≤T<40): P<별지점 → 전액 매수(T+1)
- 매도: P≥별지점 → 쿼터매도(보유/4, T×0.75) / P≥평단×1.20 → 전량매도(나머지 3/4). 둘 다 체결돼 보유 0이면 사이클 종료, 전량매도만 체결되면 T×0.25로 계속(일부 체결은 체결 비율만큼)
- 사이클 첫 매수: 전일 종가 +10% 큰수매수(T=1) + 그 아래 분할 매수 1주씩(전일 종가 −20%까지, T 유지)
- 가격 괴리 보정(현재가 ±20%): 매수가는 내리기만, 리버스 매도가는 올리기만 한다 — 별지점보다 비싸게 사거나 싸게 팔지 않게
- T>39: 리버스모드 — 자동화 미지원, 엔진 중단 후 수동
- 사이클 종료 시 `cycleDone` — 복리 여부 사용자 확인 후 새 사이클 수동 시작
  - ⚠️ `cycleDone`은 보유수량이 **정확히 0**일 때만 true가 되는데, 정수 수량만 팔 수 있는
    특성상 전량매도 후에도 소수점 자투리가 항상 남아 **사실상 자동으로 true가 되는 일이
    없다**(2026-09-23 1차 사이클 종료 때 실제 확인 — T는 0으로 정상 리셋됐지만
    `laofus.cycles.end_date`는 계속 null로 남아있었음). 그래서 "새 사이클 시작"은 아직 UI/API가
    없고, `yarn laofus:new-cycle <원금>`(`src/projects/laofus/scripts/start-new-cycle.ts`)을
    프롬프트로 요청해서 수동 실행하는 방식으로 처리 — 열려있는 사이클을 종료 처리(원금 계산은
    아래 주의사항 참고)하고, 새 `cycle` row + `engine_state`를 만든다. **보유 자투리는 강제로
    안 팔고 새 사이클에 "이월잔고"로 그대로 들고 감**(1차 사이클 최초 시작 때 2026-06-16
    이월잔고 0.037688주를 원금 외로 들고 시작한 것과 동일 패턴) — 0으로 밀면 실제 계좌 보유수량과
    어긋나 다음날부터 "계좌 보유수량과 DB 상태 불일치"로 매매가 중단됨.
    실행은 반드시 `NODE_ENV=production yarn laofus:new-cycle <원금>`(운영 DB `holyseed` 대상 —
    `NODE_ENV` 안 주면 `holyseed_dev`로 감).
  - ⚠️ 사이클 순이익은 **"총매도 − 총매수"로 계산하면 안 됨** — 위와 같은 이유로 항상 남는
    자투리에 물린 매입원가를 손실처럼 빼먹는 오류가 생긴다(2026-09-23 실제로 이 방식은
    $250.07, 올바른 방식은 $362.06으로 $112 오차 발견). 올바른 공식:
    `순이익 = (종료 시점 cash − 원금) + (남은 보유주식의 매입원가 avgPrice×quantity)`.
    `start-new-cycle.ts`는 이 공식을 쓴다 — `engine.service.ts`의 `recordFill()` 내
    `cycleClosed` 분기(보유수량 정확히 0 전제, "총매도−총매수")와는 다른 공식이니 섞어 쓰지 말 것.

**앱 운영 화면 (2026-12-07)**: 앱 전략 탭 → 무한매수 개요 엔진 바의 [운영 ›] → `LaofusOpsScreen`.
백엔드는 `/api/laofus/ops`(GET 개요, POST `preview`·`execute` + `{action, principal?}`), `@OwnerOnly()`(익명 불가),
로직은 `services/ops.service.ts`. 모든 작업은 미리보기(계좌 직접 조회 점검) → 확인 창 → 실행이고, `execute`는 같은 점검을
다시 돌려 하나라도 ✗면 400으로 거부한다. 실행 기록은 `laofus.events`에 `[앱] …`.
- 상태: 진행 중(`cycleDone=false, paused=false`) / 일시정지(`engine_state.paused=true` — `run()`은 체결 회수만, 새 주문 없음, 스케줄러·계좌 스냅샷은 계속) / 재개 대기(`cycleDone=true`, 화면엔 "일시정지 · N차 종료")
- 작업: `pause`·`resume`(보유 일치·예수금 ≥ 잔금·LIVE) / `end-cycle`(대기 주문 0, end-cycle.ts와 같은 처리) / `start-cycle`(재개 대기에서만, 이월잔고는 기록 그대로) / `run`(미리보기 때 dry-run 줄, 실행 시 `run({live:true, force:true})`)
- 새 사이클 점검: **최소 원금 = SOXL 현재가 × 48** (1회매수금의 절반으로 별지점가(평단의 약 1.2배)에서 1주 이상 사야 `computeBuyLocLegs`의 최소 1주 강행이 예산을 넘지 않음: 20×2×1.2), **예수금 − 원금 + 모으기 지출 ≥ VR 장부 Pool**(VR 몫 침범 금지), 보유 일치, 대기 주문 0, LIVE 프로세스
- 스크립트(`laofus:end-cycle`·`laofus:new-cycle`)·서버 키 `/laofus/run`은 비상용으로 그대로 둔다

**안전장치**: 계좌-DB 보유수량 불일치 시 주문 중단 / DB 다운 시 주문 없이 중단 / 멱등키(clientOrderId) 사용 / 스킵·오류 전부 Event 기록.

⚠️ **2026-07-23 사고**: `.env.production`에 `LAOFUS_LIVE=true`/`LAOFUS_SCHEDULER=true`가 그대로 박혀 있어, 조회 전용이어야 할 `holyseed-backend`(클러스터 2인스턴스, 8000)까지 이 값을 물려받아 **자체 라이브 스케줄(기본값 04:30/05:30, 창 20~35분 전)을 독자적으로 돌리고 있었음**. `reconcile()`에 동시성 락이 없어 클러스터 두 인스턴스가 같은 pending 주문을 거의 동시에 회수 처리하면서 2026-07-21 실제로 trade가 중복 기록(DB만, 실주문은 1회)되어 보유수량 불일치가 발생 → engine_state를 실제 계좌 기준으로 수동 정정(`laofus.events`에 기록). 재발 방지: `.env.production`은 `LAOFUS_LIVE=false`/`LAOFUS_SCHEDULER=false` 유지 필수 — 라이브는 오직 로컬 전용 `laofus-backend`(fork 1개, PORT 8001) pm2 env로만 켠다.

**시간창**: cron 03:25+04:25(KST, 화~토) 이중 등록 = **마감 95분 전** (2026-07-17 프로브로 확인된 소수점 금액주문 당일 체결 컷오프는 마감 40~65분 전 사이 — 65분 전은 즉시 체결, 40분 전은 다음 개장 이월. 다만 2026-07-21 토스 앱에서 확인한 소수점 주문가능시간이 22:30~04:00 KST(EDT)/23:30~05:00 KST(EST)로, 구 설정(마감 65분 전=03:55)은 그 마감 불과 5분 전이라 타이트해 30분 더 앞당김). `checkWindow`가 마감 90~105분 전 창 검증 (서머타임 자동 대응). 시각·창은 `LAOFUS_RUN_CRON_1/2`·`LAOFUS_WINDOW_MIN/MAX` env (ecosystem.local.config.js).
주의 — 토스 캘린더 API의 `today`는 KST 날짜 기준이라 새벽엔 진행 중 세션이 `previousBusinessDay`에 있음 (2026-07-15 미체결 사고의 원인, 회귀 테스트로 고정).

**잔금 원칙**: 계좌 예수금에 무매 외 자금 섞여 있음 → 1회매수금은 반드시 `laofus.engine_state.cash` 기준. `buying-power`는 주문 전 잔액 검증에만.

## 환경변수 (holyseed-backend/.env)

```
TOSS_CLIENT_ID / TOSS_CLIENT_SECRET   # 토스 Open API 키 (live)
LAOFUS_LIVE=false                     # ⚠️ .env는 항상 false — LIVE는 pm2 env 주입으로만
LAOFUS_SCHEDULER=false                # ⚠️ .env는 항상 false — 동상 (ad-hoc nest dev 안전 기본값)
LAOFUS_API_KEY=                       # 설정 시 X-Laofus-Key 헤더 검증 (서버 배포 시 필수)
```

## 로컬 pm2 상시 가동 (2026-07-15 완전 전환, 현재 운용)

`holyseed-backend/ecosystem.local.config.js`가 3개 앱 관리:

| 앱 | 역할 |
|---|---|
| `laofus-backend` | dist/main.js :8000 — **pm2 env로 `LAOFUS_LIVE=true`+`LAOFUS_SCHEDULER=true` 주입** (fork 1개 고정 — cluster 금지, cron 중복 주문) |
| `laofus-front` | vite preview :4800 — 대시보드 상시 서빙 (`/api` → :8000 프록시) |
| `laofus-caffeinate` | `caffeinate -is` — 새벽 실행 보장(잠자기 방지). 충전기 연결+뚜껑 열기 유지 |

운용 규칙:
- **백엔드 코드 수정 후**: `yarn workspace @holyseed/backend build && pm2 delete laofus-backend && pm2 start ecosystem.local.config.js --only laofus-backend` (단순 `pm2 restart laofus-backend`는 pm2가 캐싱한 구 env를 그대로 재사용해 LIVE/SCHEDULER가 조용히 꺼진 채로 남을 수 있음 — 2026-07-23 실제로 발생해 며칠간 매매가 스킵됨)
- **프론트 수정 후**: `yarn build:laofus && pm2 restart laofus-front`
- **ad-hoc `nest dev` 필요 시**: laofus-backend는 8001 전용이라 더 이상 충돌 없음. 대신 `holyseed-backend`(8000, 클러스터)가 켜져 있으면 그것과 충돌하니 `pm2 stop holyseed-backend` 후 개발, 끝나면 `pm2 start holyseed-backend`
- 재부팅 생존: `pm2 startup`이 출력하는 sudo 명령 1회 실행 필요 (미실행 상태면 재부팅 후 `pm2 resurrect`)

## 서버 배포 체크리스트

1. 서버 postgres에 `CREATE SCHEMA IF NOT EXISTS laofus;` (TypeORM이 스키마 자체는 안 만듦)
2. 서버 `.env.production`에 위 환경변수 추가 (`LAOFUS_API_KEY` 반드시 설정 — 매매 API 공개 노출 방지)
3. 배포 후 `yarn laofus:seed` 1회 (서버에서)
4. dry-run 판단 로그 확인 후 `LAOFUS_LIVE=true` + pm2 restart
5. **로컬과 서버 동시 LIVE 금지** — 중복 주문 발생. 서버 전환 시 로컬은 `LAOFUS_SCHEDULER=false`

## 현재 상태 (2026-07-15 이관 시점)

- 1차 사이클 (6/16 시작), T=15, 보유 3.570558주, 평단 $211.44, 잔금 $1,245.06, 원금 $2,000
- 노션 "매매 히스토리" DB는 수동 병행 기록 (시드 데이터의 원본)
- 토스 앱 자동투자($25×2)는 7/14 해지 완료

## 토스 Open API 핵심 제약

- LOC = `LIMIT`+`timeInForce=CLS`, 미국주식 전용, **정수 수량만**
- 소수점 매수: `orderAmount` MARKET (US, 정규장만) / 소수점 매도: 수량 MARKET SELL (6자리, 정규장만)
- client당 유효 토큰 1개 (재발급 시 기존 무효화) → `.laofus-token-cache.json` 파일 캐시 필수
- rate limit 빡빡 — `/accounts` 반복 호출 금지 (accountSeq 캐시), 시세·계좌 조회는 서버 캐시 경유
