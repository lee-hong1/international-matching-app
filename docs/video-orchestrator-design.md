# AI 동영상 생성 오케스트레이션 앱 설계 (초안)

## 1. 목표
- 여러 생성 AI·툴을 **역할별로 분담**시켜 하나의 영상 결과물을 만든다.
- **비용 최소화 / 품질 최대화**: 샷 난이도별 라우팅, 저해상도 생성 후 업스케일, 자동 품질 검사 후 재생성.
- **데이터 플라이휠**: 모든 생성 로그·점수·선호 데이터를 쌓아 훗날 오픈소스 모델 LoRA 파인튜닝에 사용.

## 2. 설계 원칙
1. **교체 가능한 어댑터**: 모델·서비스는 공통 인터페이스 뒤에 숨긴다. 단가·정책이 바뀌어도 코어는 불변.
2. **샷 단위 파이프라인**: 5초 안팎 샷으로 쪼개 병렬 생성, 실패 시 해당 샷만 재생성.
3. **로그 우선**: 입력·출력·비용·점수를 전부 기록한다. 이것이 자산이다.
4. **라이선스 게이트**: 어댑터마다 `license`, `allow_training_on_output` 플래그를 두고, 학습 데이터셋에는 허용된 출력만 포함.
5. **GPU는 외부**: 학습·추론은 서버리스 GPU 또는 상용 API. 오케스트레이터 자체는 GPU 불필요.

## 3. 전체 구조

```
[Client: Web UI / API / CLI]
          │
   ┌──────▼───────┐
   │  Gateway API │  인증, 프로젝트, 예산 한도
   └──────┬───────┘
          │ job
   ┌──────▼────────────────────────────────────────┐
   │ Orchestrator (워크플로 엔진)                     │
   │  Director → ShotPlanner → Router → Executor      │
   │     ▲                                  │         │
   │     └──── QA Loop (채점/재생성) ◄───────┘         │
   └──────┬───────────────┬────────────────┬────────┘
          │               │                │
   ┌──────▼─────┐  ┌──────▼──────┐  ┌──────▼───────┐
   │ Adapters   │  │ Asset Store │  │ Telemetry DB │
   │ (모델/툴)   │  │ (S3 호환)    │  │ (Postgres)   │
   └────────────┘  └─────────────┘  └──────┬───────┘
                                           │
                                    ┌──────▼───────┐
                                    │ Training Hub │ 데이터셋 빌드 → LoRA/DPO (외부 GPU)
                                    └──────────────┘
```

## 4. 역할 분담 (에이전트/단계)

| 단계 | 역할 | 담당 후보 |
|---|---|---|
| Director | 요청 → 컨셉·스타일·길이 결정 | Claude (Opus급) |
| ScriptWriter | 대본·내레이션 | Claude (Sonnet급) |
| ShotPlanner | 샷 분해, 샷별 프롬프트·난이도 태깅 | Claude |
| KeyframeGen | 캐릭터·장면 일관성용 첫 프레임 | Flux, Nano Banana 등 이미지 모델 |
| VideoGen | 이미지→영상 / 텍스트→영상 | 오픈소스(Wan, LTX-Video, HunyuanVideo), 상용(Veo, Kling, Runway) |
| Voice/Music/SFX | 내레이션·BGM·효과음 | ElevenLabs 등 |
| Post | 업스케일, 프레임 보간, 자막, 합성 | Real-ESRGAN, RIFE, FFmpeg, Remotion |
| QA | 프롬프트 일치·모션·아티팩트 채점 | VLM (Claude vision 등) |
| Router | 샷별 어댑터 선택 | 규칙 + 이력 기반 학습 |

## 5. Claude 연결 포인트 (플러그인/MCP)
- **Claude API**: Director/ScriptWriter/ShotPlanner/QA의 두뇌. 구조화 출력(JSON)으로 샷 리스트 생성.
- **MCP 커넥터**: ElevenLabs(음성), Canva/Figma/Adobe(썸네일·템플릿·후처리), OpusClip(클리핑), HyperFrames/Remotion(코드 기반 합성), vidIQ(제목·태그·썸네일 분석), Firecrawl(레퍼런스 리서치).
- 각 커넥터는 `ToolAdapter`로 감싸 동일 인터페이스로 호출.

## 6. 핵심 인터페이스 (TypeScript 스케치)

```ts
type Capability = "keyframe" | "i2v" | "t2v" | "tts" | "music" | "upscale" | "interp" | "qa";

interface Adapter {
  id: string;                       // "wan-2.x@runpod", "veo@api"
  capability: Capability;
  license: { commercial: boolean; allowTrainingOnOutput: boolean };
  estimateCost(req: GenRequest): Money;
  run(req: GenRequest): Promise<GenResult>;   // 비동기 job + polling/webhook
}

interface Shot {
  id: string; prompt: string; refImages: string[];
  durationSec: number; difficulty: 1 | 2 | 3 | 4 | 5;   // 얼굴/복잡모션일수록 높음
}

interface QAScore { promptMatch: number; motion: number; artifacts: number; pass: boolean }
```

## 7. 라우팅·비용 전략
- difficulty 1~2 → 오픈소스 저가 모델, 3 이상 → 고급 API.
- 항상 저해상도(예: 480p) 생성 → 합격 샷만 업스케일.
- 샷 해시 캐시(프롬프트+참조이미지+모델+시드)로 중복 비용 제거.
- 프로젝트별 예산 한도, 초과 시 자동으로 저가 경로로 강등하거나 승인 요청.
- QA 재시도 상한(예: 샷당 3회). 초과 시 다른 어댑터로 폴백.

## 8. 데이터 모델 (Postgres 핵심 테이블)
- `projects`, `jobs`, `shots`
- `generations` (shot_id, adapter_id, params, seed, cost, latency, output_uri)
- `qa_scores` (generation_id, 항목별 점수, 채점자)
- `preferences` (사용자 선택/거절, 비교 쌍)
- `datasets` (조건·라이선스 필터로 생성된 학습 스냅샷)

## 9. 학습 허브 (후속 단계)
1. `allowTrainingOnOutput=true` & 합격 점수 이상 & 권리 확인된 데이터만 추출.
2. VLM으로 캡션 재생성 → 데이터셋 스냅샷.
3. 외부 GPU에서 LoRA(스타일/인물 특화) → 필요 시 DPO 계열 선호 학습.
4. 결과 LoRA를 새 어댑터로 등록 → A/B로 라우터가 비교 평가.

## 10. 기술 스택 제안
- 언어: TypeScript (Gateway/Orchestrator), Python (학습·VLM 평가 워커)
- 워크플로: Temporal 또는 BullMQ(초기엔 BullMQ + Redis로 단순하게)
- 저장: Postgres(Supabase 가능), S3 호환 스토리지
- GPU: Modal/RunPod 서버리스
- 합성: FFmpeg + Remotion

## 11. 단계별 로드맵
- **M0 (1~2주)**: 단일 경로 MVP — 대본→키프레임→영상(어댑터 1개)→FFmpeg 합성, 전 단계 로깅.
- **M1**: 어댑터 3~4개, 라우터(규칙 기반), QA 루프, 예산 한도.
- **M2**: TTS/BGM/자막, UI(프로젝트·샷 보드), 캐시.
- **M3**: 선호 데이터 수집 UI, 데이터셋 빌더, LoRA 학습 파이프라인.
- **M4**: 이력 기반 라우터, 자체 LoRA 어댑터 A/B.

## 12. 리스크
- 상용 API 약관: 출력물의 학습 사용 금지 가능 → 라이선스 게이트 필수.
- 캐릭터·샷 연속성이 최대 품질 병목 → 참조 이미지 고정, 시드 관리.
- 상용 API 단가 변동 → 비용 추정을 어댑터 책임으로 두고 대시보드로 관찰.
- 오픈소스 모델 라이선스(상업 이용) 개별 확인.

## 13. 결정이 필요한 항목
1. 용도(숏폼/광고/교육/매칭 앱 프로필 영상 등)와 영상 길이
2. 월 예산, GPU 클라우드 계정 유무
3. 저장소 위치(이 저장소 내 패키지 vs 별도 저장소)
4. 사용자 UI 필요 여부(API만 vs 웹 UI)
