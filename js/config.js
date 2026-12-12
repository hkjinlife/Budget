// 클라우드 연동 설정.
// Cloudflare Worker 게이트웨이 + Google 서비스 계정(Worker Secret) + 부부 전용 접속 암호 기반 영구 동기화.
// 공개 프론트엔드 코드에는 어떤 Google API 키나 시크릿도 포함하지 않는다.
export const CONFIG = {
  appId: 'budget',
  defaultWorkerUrl: 'https://kids-health-proxy.hk-jin-life.workers.dev',
  googleClientId: '',
  googleApiKey: '',
};

try {
  const saved = JSON.parse(localStorage.getItem('budget.gdrive.config') || 'null');
  if (saved?.googleClientId) CONFIG.googleClientId = saved.googleClientId;
  if (saved?.googleApiKey) CONFIG.googleApiKey = saved.googleApiKey;
  if (saved?.defaultWorkerUrl) CONFIG.defaultWorkerUrl = saved.defaultWorkerUrl;
} catch { /* 저장소를 못 쓰는 환경 */ }
