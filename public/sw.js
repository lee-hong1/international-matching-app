// 설치 가능한 앱(PWA)을 위한 최소 서비스 워커. 네트워크 요청은 가로채지 않는다
// (번역·로그인 응답이 캐시되어 오래된 내용이 보이는 일을 막기 위해).
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))
self.addEventListener('fetch', () => {})
