# holyseed-backend

NestJS + TypeORM(PostgreSQL) 백엔드. 여러 프로젝트를 한 서버에서 돌린다. 저장소 전체 규칙(API는 GET/POST만, 응답 형식, 배포 방식)은 루트 `../CLAUDE.md`에 있다.

## 구조
- `src/projects/<프로젝트>/` 아래에 프로젝트별 모듈이 있고, 프로젝트마다 DB 스키마가 따로 있다.
  - `ad`(자산일기, `ad` 스키마, `/api/ad/*`), `wedding`(`wedding`), `laofus`(라오어·`laofus`), `ad-native`(앱 OTA 업데이트 서버).
  - 엔티티에는 `@Entity('이름', { schema: '<프로젝트>' })`처럼 스키마를 꼭 적는다. 빠지면 `public` 스키마에 테이블이 생긴다.
- `src/shared/`는 공유 모듈(파일 업로드, 헬스체크, 주소 검색), `src/common/`은 가드·필터·데코레이터다.
- 경로 별칭: `@/`, `@common/`, `@config/`, `@ad/`, `@shared/`, `@wedding/` (tsconfig `paths`).

## DB
- TypeORM `synchronize: true`를 개발·운영 모두에서 쓴다. 1인 운영이라 마이그레이션 관리보다 편의를 택했다. 그래서 엔티티 수정이 곧 운영 스키마 변경이다. 컬럼을 지우거나 이름을 바꾸면 그 데이터가 사라진다.
- 같은 Postgres 컨테이너(`holyseed_postgres`, localhost:5432) 안에 DB가 둘 있다: `holyseed`(운영, pm2 프로세스가 사용)와 `holyseed_dev`(로컬 `.env`). 이름만 달라 혼동하기 쉽다.

## 코드 관례
- 기존 모듈 구조(`dto/request`, `dto/response`, `entities`, `*.controller.ts`, `*.service.ts`, `*.module.ts`)를 따른다. 새 기능은 가장 비슷한 기존 모듈을 참고한다.
- 사용자에게 보이는 에러 메시지는 한국어로 쓴다. 전역 `HttpExceptionFilter`가 응답 형식을 맞춘다.
- 컨트롤러에는 Swagger 데코레이터(`@ApiTags`, `@ApiOperation`)를 붙인다.

## 확인 방법
- 타입: `npx tsc --noEmit` (또는 `npm run typecheck`).
- 테스트: `NODE_PATH=../node_modules/jest/node_modules npx jest <경로>`. 이 맥미니에선 NODE_PATH 없이 돌리면 `Cannot find module 'jest-util'`로 죽는다(모노레포 호이스팅 문제).
- 배포 후: `curl localhost:8000/health`(holyseed-backend), `curl localhost:8001/health`(laofus-backend).
