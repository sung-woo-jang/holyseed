module.exports = {
  apps: [
    {
      name: 'holyseed-backend',
      script: 'dist/main.js',
      instances: 2, // CPU 코어 수에 맞게 조정 (Mac Mini 성능에 따라 1~4)
      exec_mode: 'cluster',
      autorestart: true,
      watch: false,
      max_memory_restart: '500M',

      // 환경 변수 설정
      env_production: {
        NODE_ENV: 'production',
        PORT: 8000,
        CORS_ORIGINS: 'https://holyseed.p-e.kr,https://ad.holyseed.p-e.kr,https://wedding.holyseed.p-e.kr,http://localhost:8081',
      },

      // 로그 설정
      error_file: '/Users/jangseong-u/production/logs/backend-error.log',
      out_file: '/Users/jangseong-u/production/logs/backend-out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',

      // 재시작 정책
      min_uptime: '10s',
      max_restarts: 10,

      // 프로세스 시작 대기 시간
      listen_timeout: 10000,
      kill_timeout: 5000,
    },
    {
      // 라오어+VR 실주문 엔진. holyseed-backend와 같은 dist/main.js를 8001 포트 + LIVE env로 띄운다.
      // 이 정의가 유일한 원본이다: CI(deploy-backend.yml, `startOrRestart … --env production`)도,
      // 수동 재기동(ecosystem.local.config.js, 이 값을 그대로 가져다 씀)도 같은 env로 뜬다(2026-12-12 통일).
      // - instances는 1, fork로 둔다. 여러 개면 cron이 인스턴스마다 울려 실주문이 중복된다.
      // - LIVE/SCHEDULER는 여기서만 켠다. .env.production은 안전 기본값(false)이라야 holyseed-backend(8000,
      //   조회 전용)가 그 값을 물려받는다. 여기를 false로 두면 배포 때마다 라이브가 꺼진다(2026-07-23~24 발생).
      // - VR도 라오어와 같은 토스 계좌·토큰을 써서 이 프로세스 안에서 함께 돈다(따로 띄우면 토큰 경합).
      name: 'laofus-backend',
      cwd: __dirname, // .env 로드 기준 경로
      script: 'dist/main.js',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_memory_restart: '500M',
      min_uptime: '10s',
      max_restarts: 20,
      env_production: {
        NODE_ENV: 'production',
        PORT: 8001,
        // 실계좌와 대조되는 원장이 걸려 있어 DB를 고정한다. .env 쪽 DB_DATABASE가 바뀌어도(2026-07-25
        // 로컬 .env가 holyseed_dev로 바뀌어 오래된 DB로 뜰 뻔함) 이 프로세스는 영향받지 않게.
        DB_DATABASE: 'holyseed',
        CORS_ORIGINS: 'https://holyseed.p-e.kr,https://ad.holyseed.p-e.kr,https://wedding.holyseed.p-e.kr',
        LAOFUS_LIVE: 'true',
        LAOFUS_SCHEDULER: 'true',
        // 20분할 스탠딩 LOC — 하루 한 번, 미국 동부 20:00(KST 여름 09:00·겨울 10:00, 토스 주문 시작 시각).
        // ET 일~목 = KST 월~금. 토스 market-calendar의 today.date가 KST 날짜 그대로
        // 그날 미국 정규장을 가리켜서, KST 화~토로 잡으면 월요일 장이 빠진다(2026-09-14 발생).
        LAOFUS_LEGS_CRON_ET: '0 20 * * 0-4',
        VR_LIVE: 'true',
        VR_SCHEDULER: 'true',
        VR_RUN_CRON: '* * * * *', // 1분마다: 체결 회수 → 예약주문 계단 보충 → 안전장치
        VR_EXTENDED_LIMIT_BUFFER_PCT: '0.3',
      },
      error_file: '/Users/jangseong-u/production/logs/laofus-error.log',
      out_file: '/Users/jangseong-u/production/logs/laofus-out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
    },
  ],
};
