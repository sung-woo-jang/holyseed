# 인프라

맥미니 한 대가 개발 환경이자 운영 서버다. 배포 규칙과 주의할 점은 루트 `CLAUDE.md`에 있고, 여기에는 구성과 문제 확인 방법만 적는다.

이 저장소는 공개다. 비밀번호, 공인 IP, 포트포워딩 정보는 적지 않는다. DB 비밀번호는 커밋하지 않는 `.env` 계열 파일에만 둔다.

## 구성

| 도메인 | 화면 | `/api` |
|---|---|---|
| `ad.holyseed.p-e.kr` | `/var/www/ad-front` | `/api/laofus`·`/api/ad/vr`·`/api/ad/spacex`는 8001, 나머지는 8000 |
| `wedding.holyseed.p-e.kr` | `/var/www/wedding-front` | 8000 |
| `dash.holyseed.p-e.kr` | `dashboard/dist`를 직접 서빙 | 8000 |

옛 `holyseed.p-e.kr`은 DNS 레코드가 없다.

| 프로세스 | 관리 | 역할 |
|---|---|---|
| nginx (80, 443) | launchd `homebrew.mxcl.nginx` | 설정은 `infra/nginx/holyseed.conf`(`/usr/local/etc/nginx/servers/`에 링크) |
| `holyseed-backend` (8000) | pm2, cluster 2개 | API |
| `laofus-backend` (8001) | pm2, 1개 | 라오어·VR 실주문. 재기동은 `CLAUDE.md`의 명령만 쓴다 |
| `laofus-caffeinate` | pm2 | 맥이 잠들지 않게 한다 |
| `holyseed_postgres` (5432) | Docker | 이 맥에서만 접속된다(127.0.0.1). DB는 `holyseed`(운영)와 `holyseed_dev`(로컬) |
| Actions runner | launchd `actions.runner.sung-woo-jang-holyseed.Mac-mini` | `~/actions-runner` |

## 배포

master에 푸시하면 바뀐 폴더에 맞는 워크플로가 돈다.

| 워크플로 | 조건 | 하는 일 |
|---|---|---|
| `deploy-backend.yml` | `holyseed-backend/**` | 빌드, 마이그레이션, 8000·8001 재시작, 헬스체크 |
| `deploy-ad-web.yml` | `ad-native/**` | 웹 익스포트를 `/var/www/ad-front`로 복사 |
| `deploy-wedding-front.yml` | `wedding-front/**` | 빌드해 `/var/www/wedding-front`로 복사 |
| `deploy-dashboard.yml` | `dashboard/**` | `dashboard/dist` 빌드 |
| `nginx-reload.yml` | `infra/nginx/**` | 설정 검사 후 reload |

되돌릴 때는 `git revert` 후 푸시한다. 강제 푸시나 `git reset`은 다른 세션의 커밋을 지울 수 있어 쓰지 않는다.

DB 스키마는 `synchronize: true`로 맞춘다. 마이그레이션은 스키마 생성처럼 synchronize가 못 하는 일에만 쓴다.

## 인증서

Let's Encrypt를 webroot(`/var/www/letsencrypt`) 방식으로 쓴다. 매일 03:17에 launchd `com.holyseed.certbot-renew`가 `certbot renew`를 돌린다.

- 인증서는 둘이다: `holyseed.p-e.kr-0001`(ad·wedding)과 `dash.holyseed.p-e.kr`.
- 한 인증서에 든 도메인 가운데 하나라도 DNS가 없으면 그 인증서 전체가 갱신되지 않는다. 도메인을 없앨 때는 인증서에서도 뺀다.
- 갱신한 뒤 `nginx -s reload`를 해야 새 인증서가 쓰인다.
- 만료일 확인: `echo | openssl s_client -servername ad.holyseed.p-e.kr -connect ad.holyseed.p-e.kr:443 2>/dev/null | openssl x509 -noout -enddate`

## 문제 확인

| 증상 | 확인 |
|---|---|
| API가 응답하지 않음 | `curl localhost:8000/health`, `curl localhost:8001/health`, `pm2 ls`, `pm2 logs holyseed-backend --lines 100` |
| 라오어 로그 | `~/production/logs/laofus-out-<pm2 id>.log`, `laofus-error-<pm2 id>.log` |
| 화면이 안 열림 | `nginx -t`, `/usr/local/var/log/nginx/<ad·wedding·dash>-error.log` |
| 인증서 오류 | 위 만료일 확인, `/var/log/certbot-renew.log` |
| DB 연결 실패 | `docker ps`, `docker logs holyseed_postgres --tail 100` |
| 배포가 대기 상태로 멈춤 | `launchctl list \| grep actions.runner`(첫 칸에 PID가 있어야 한다) |
