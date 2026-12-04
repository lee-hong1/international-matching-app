-- event_boosts 동시 생성 레이스 컨디션 방지
-- 동일 event_id에 대해 pending 상태 부스트가 하나만 존재하도록 unique 제약 추가
-- 결제 완료 후 status가 'paid'로 변경되면 제약 해제되어 재결제 가능

-- 1) pending 상태 중복 방지 (결제 진행 중 동시 요청 차단)
CREATE UNIQUE INDEX IF NOT EXISTS event_boosts_pending_unique
  ON event_boosts (event_id)
  WHERE status = 'pending';

-- 2) paid 상태 활성 부스트 중복 방지 (결제 완료 후 중복 활성화 차단)
CREATE UNIQUE INDEX IF NOT EXISTS event_boosts_active_unique
  ON event_boosts (event_id)
  WHERE status = 'paid' AND expires_at > NOW();
