# holyseed-backend

NestJS + TypeORM(PostgreSQL) API 서버. 여러 프로젝트를 한 서버에서 돌린다.

| 프로젝트 | 경로 | 내용 |
|---|---|---|
| `ad` | `/api/ad/*` | 자산일기, VR·근무일지·지출 등 개인 모듈, MCP |
| `wedding` | `/api/wedding/*` | 결혼식 아카이브 |
| `laofus` | `/api/laofus/*` | 라오어 자동매매. `docs/laofus/README.md` 참고 |
| `ad-native` | `/api/ad-native/*` | 앱 OTA 업데이트 서버 |

## 로컬 실행

8000은 이 맥미니에서 운영 프로세스가 쓰고 있다. 로컬 서버를 띄울 때는 다른 포트를 쓰고, `.env`의 DB가 `holyseed_dev`인지 먼저 확인한다.

```bash
npm run docker:up     # PostgreSQL
npm run start:dev
```

Swagger는 `/ad/docs`, `/wedding/docs`에 있다. 운영 데이터를 로컬 DB로 복사하는 방법은 `docs/local-dev-db-sync.md`에 있다.

## 더 볼 곳

- 구조·DB·코드 관례: `holyseed-backend/CLAUDE.md`
- 검증 명령·API 규칙·배포·라오어 운영: 루트 `CLAUDE.md`
- 서버 구성과 문제 확인: `infra/README.md`
