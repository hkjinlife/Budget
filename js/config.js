// 클라우드 연동 설정.
// 1. 기본(권장): Cloudflare Worker 게이트웨이 + Google 서비스 계정 + 부부 전용 접속 암호 (1시간 만료 없는 영구 동기화)
// 2. 보조(호환): 기존 Google OAuth Picker 방식도 그대로 지원
export const CONFIG = {
  appId: 'budget',
  defaultWorkerUrl: 'https://kids-health-proxy.hk-jin-life.workers.dev',
  googleClientId: '1044656561346-irtkvvkjn6jbc2kf82pfqm2dqr4li7pg.apps.googleusercontent.com',
  googleApiKey: 'AIzaSyChfQCzgwyo3aCJIQyURiP0mpY66sxA1jw',
};

// 설정 화면에서 입력한 값이 있으면 그것을 우선 쓴다 (파일을 고치지 않고 시험해볼 때 편하다)
try {
  const saved = JSON.parse(localStorage.getItem('budget.gdrive.config') || 'null');
  if (saved?.googleClientId) CONFIG.googleClientId = saved.googleClientId;
  if (saved?.googleApiKey) CONFIG.googleApiKey = saved.googleApiKey;
  if (saved?.defaultWorkerUrl) CONFIG.defaultWorkerUrl = saved.defaultWorkerUrl;
} catch { /* 저장소를 못 쓰는 환경 */ }
