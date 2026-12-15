# 실시간 카메라 번역 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** `/translate` 페이지에서 카메라 글자(OCR)와 음성을 실시간 번역해 보여준다.
**Architecture:** 클라이언트가 프레임이 안정될 때만 서버 라우트로 이미지를 보내고, 서버가 Google Vision OCR → Google Translate 순서로 처리해 좌표와 번역문을 돌려준다. 음성은 Web Speech API 결과를 텍스트 번역 라우트로 보낸다.
**Tech Stack:** Next.js 15 App Router, Google Vision/Translate REST(서버 키), Web Speech API, `node --test`(의존성 추가 없음)
**Spec:** docs/superpowers/specs/2026-12-15-camera-translate-design.md

## Global Constraints
- API 키는 서버 전용 환경변수 `GOOGLE_CLOUD_API_KEY` (`NEXT_PUBLIC_` 금지).
- 프레임 캡처 1초 간격, 안정 판단 1초, 이미지 가로 최대 1024px.
- 호출 비용 보호: 두 API 라우트는 Supabase 로그인 토큰(Bearer)이 없으면 401, 텍스트 최대 1000자, 이미지 최대 1.5MB(base64).

## Review Focus
- 글자가 없는 프레임 → 빈 목록, 오류 아님.
- 음성/카메라 권한 거부 → 안내 문구, 앱은 계속 동작.
- 같은 원문 반복 → 번역 API 재호출 없음.

---
### Task 1: 순수 로직 `lib/camera-translate.ts`
**Files:** Create `lib/camera-translate.ts`, Test `lib/camera-translate.test.ts`
**Produces:** `frameDifference(a: Uint8ClampedArray, b: Uint8ClampedArray): number`(0~1), `class StabilityGate { constructor(threshold: number, holdMs: number); push(diff: number, now: number): boolean }`(diff<threshold가 holdMs 이상 이어지면 true 한 번 반환 후 변화가 있을 때까지 false), `class TranslationCache { get(key: string): string|undefined; set(key: string, v: string): void }`(최대 200개, 오래된 것부터 제거)
- [ ] 테스트: 동일 배열 diff=0, 반대 배열 diff=1; 게이트는 1000ms 안정 시 정확히 한 번 true, 변화 후 다시 안정되면 다시 true; 캐시는 201번째 삽입 시 첫 항목 제거
- [ ] `node --experimental-strip-types --test lib/camera-translate.test.ts` 실패 확인 → 구현 → 통과
- [ ] 커밋

### Task 2: 서버 라우트
**Files:** Create `lib/server-translate.ts`, `src/app/api/translate-text/route.ts`, `src/app/api/translate-frame/route.ts`
**Produces:** `translateTexts(texts: string[], target: string): Promise<string[]>`; `POST /api/translate-text {text,target} → {translated}`; `POST /api/translate-frame {image(base64 jpeg),target} → {blocks:{original,translated,box:{x,y,w,h}}[]}` (box는 0~1 비율)
- [ ] 인증 검사 헬퍼(Bearer → `supabase.auth.getUser`), 크기 제한, 키 없을 때 503
- [ ] Vision `DOCUMENT_TEXT_DETECTION` 블록 단위 텍스트·박스 추출 후 한 번에 일괄 번역
- [ ] `npx tsc --noEmit` 통과, 커밋

### Task 3: 페이지 `src/app/translate/page.tsx`
**Consumes:** Task 1·2
- [ ] 후면 카메라, 1초 캡처→축소 캔버스 비교→게이트 통과 시 전송, 캐시 적중 시 재전송 안 함
- [ ] 박스 위에 번역문 오버레이, 도착 언어 선택(`lib/translation.ts`의 지원 언어), 음성 버튼(Web Speech 확정 결과만 번역해 자막)
- [ ] 로그인 필요, 권한 거부/미지원 안내 문구
- [ ] `npx tsc --noEmit`, `npm run lint`, `npm run build`, 커밋
