/**
 * 수동 재기동용 pm2 설정. laofus-backend 정의는 ecosystem.config.js(CI 배포가 쓰는 것)를 그대로 가져와
 * env_production을 기본 env로 쓴다. 그래서 손으로 띄워도 CI 배포와 같은 env(production, LIVE)로 뜬다.
 * 예전엔 이 파일에 따로 적은 development env가 있었는데, CI 쪽과 내용이 어긋나 2026-12-12에 통일했다.
 *
 * 쓰는 법(holyseed-backend 폴더에서 — 루트에서 하면 start가 "File not found"로 실패해 엔진이 내려간다):
 *   pm2 delete laofus-backend && pm2 start ecosystem.local.config.js --only laofus-backend
 * 단순 `pm2 restart`는 캐시된 옛 env를 재사용할 수 있어 쓰지 않는다.
 * ad-hoc `nest dev`가 필요하면 `pm2 stop laofus-backend` 후 개발하고, 끝나면 위 명령으로 다시 띄운다.
 */
const shared = require('./ecosystem.config.js').apps.find((app) => app.name === 'laofus-backend');
const { env_production: envProduction, ...laofusApp } = shared;

module.exports = {
  apps: [
    { ...laofusApp, env: envProduction },
    {
      // 새벽에도 맥이 잠들지 않게 유지(전원 연결 시). 뚜껑은 열어 둘 것.
      name: 'laofus-caffeinate',
      script: '/usr/bin/caffeinate',
      args: '-is',
      interpreter: 'none',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
    },
  ],
}
