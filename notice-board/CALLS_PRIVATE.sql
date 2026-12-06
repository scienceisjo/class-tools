-- ═════════════════════════════════════════════════
-- 📣 해누리 공지 — 학생 호출(calls) 잠그기 (CALLS_PRIVATE.sql)
-- -------------------------------------------------------------------
-- 예전에는 교실 화면이 공개 키로 calls 표를 통째로 읽었습니다.
-- 그래서 화면에는 「지금 호출 중」만 보여도, 밖에서는 지난 호출 전체와
-- 학생 학번(student_id)까지 누구나 가져갈 수 있었습니다.
--
-- 이 SQL 을 실행하면
--   ① calls_board() 함수: 교실 화면은 이 함수로만 읽음
--      → 진행 중이고 4시간 안인 호출만, 화면에 쓰는 칸만(반·이름·선생님·장소·사유)
--   ② 호출이 바뀌면 DB가 「바뀜」 신호만 보냄(내용 없음) → 교실 화면이 ①로 다시 불러옴
--   ③ 표 직접 읽기는 막음: 누구나 읽기 규칙 삭제, 공개 키 권한 회수, 실시간 목록에서 뺌
-- 선생님 화면(admin.html)은 지금처럼 승인된 선생님 규칙(calls_staff)으로 그대로 씁니다.
-- 데이터는 그대로 둡니다. 여러 번 실행해도 같은 결과입니다.
-- (2026-11-30 첫 적용 때는 켜져 있던 교실 TV 때문에 이틀에 나눠 잠갔고,
--  2026-12-06 에 새 화면 코드를 올리면서 한 번에 잠그는 지금 모양으로 바꿨습니다.)
-- ⚠️ 붙여넣기 전 브라우저 자동번역을 꺼 주세요
-- ═════════════════════════════════════════════════

-- ① 교실 화면용 함수 ──────────────────────────────
CREATE OR REPLACE FUNCTION calls_board()
RETURNS TABLE (id bigint, grade int, class_no int, student_name text,
               teacher_name text, location text, reason text, created_at timestamptz)
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public AS $fn$
  SELECT c.id, c.grade, c.class_no, c.student_name, c.teacher_name, c.location, c.reason, c.created_at
    FROM calls c
   WHERE c.status = 'active'
     AND c.created_at > now() - interval '4 hours'
   ORDER BY c.created_at DESC
   LIMIT 100;
$fn$;
REVOKE ALL ON FUNCTION calls_board() FROM public;
GRANT EXECUTE ON FUNCTION calls_board() TO anon, authenticated;

-- ② 바뀜 신호 (내용 없이 'changed' 만) ─────────────────
CREATE OR REPLACE FUNCTION calls_ping()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
  BEGIN
    PERFORM realtime.send('{}'::jsonb, 'changed', 'calls-board', false);
  EXCEPTION WHEN OTHERS THEN NULL;      -- 신호가 실패해도 호출 저장은 그대로 (화면은 30초마다도 다시 읽음)
  END;
  RETURN NULL;
END
$fn$;
REVOKE ALL ON FUNCTION calls_ping() FROM public, anon, authenticated;

DROP TRIGGER IF EXISTS calls_ping ON calls;
CREATE TRIGGER calls_ping AFTER INSERT OR UPDATE OR DELETE ON calls
  FOR EACH STATEMENT EXECUTE FUNCTION calls_ping();

-- ③ 표 직접 읽기 막기 ─────────────────────────────
DROP POLICY IF EXISTS calls_public_read ON calls;
DROP POLICY IF EXISTS calls_read        ON calls;
DROP POLICY IF EXISTS calls_read_active ON calls;
REVOKE SELECT, INSERT, UPDATE, DELETE ON calls FROM anon;
DO $rt$
BEGIN
  ALTER PUBLICATION supabase_realtime DROP TABLE calls;
EXCEPTION WHEN OTHERS THEN NULL;        -- 이미 빠져 있으면 그냥 넘어감
END
$rt$;

-- 첫 적용 때 만든 「새벽 자동 잠금」 예약이 남아 있으면 지움
DO $sch$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'calls-lock-once') THEN
    PERFORM cron.unschedule('calls-lock-once');
  END IF;
END
$sch$;


-- ═══ 확인 ══════════════════════════════════════════
SELECT
  (SELECT count(*) FROM pg_proc WHERE proname = 'calls_board')                       AS 함수_1이면_정상,
  (SELECT count(*) FROM pg_trigger WHERE tgname = 'calls_ping')                       AS 신호_1이면_정상,
  (SELECT count(*) FROM pg_policies WHERE tablename = 'calls'
      AND policyname IN ('calls_public_read','calls_read','calls_read_active'))       AS 누구나읽기_0이면_정상,
  (SELECT count(*) FROM cron.job WHERE jobname = 'calls-lock-once')                   AS 남은예약_0이면_정상;
