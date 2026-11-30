-- ═════════════════════════════════════════════════
-- 📣 해누리 공지 — 학생 호출(calls) 잠그기 (CALLS_PRIVATE.sql)
-- -------------------------------------------------------------------
-- 지금까지 교실 화면은 공개 키로 calls 표를 통째로 읽었습니다.
-- 그래서 화면에는 「지금 호출 중」만 보여도, 밖에서는 지난 호출 전체와
-- 학생 학번(student_id)까지 누구나 가져갈 수 있었습니다.
--
-- 이 SQL 을 실행하면
--   ① calls_board() 함수: 교실 화면은 이 함수로만 읽음
--      → 진행 중이고 4시간 안인 호출만, 화면에 쓰는 칸만(반·이름·선생님·장소·사유)
--   ② 호출이 바뀌면 DB가 「바뀜」 신호만 보냄(내용 없음) → 교실 화면이 ①로 다시 불러옴
--   ③ 지금 바로: 누구나 읽기 → 「진행 중이고 4시간 안인 호출만」 읽기로 줄임
--      (이미 켜져 있는 교실 TV의 옛 화면도 그대로 돌아감. 지난 기록·끝난 호출은 바로 안 보임)
--   ④ 2026-12-01(화) 새벽 4:30 자동: 표 직접 읽기를 완전히 막음
--      (교실 화면은 새벽 4시에 새로고침하며 새 코드를 받음. 예약은 한 번 돌고 스스로 지워짐)
-- 선생님 화면(admin.html)은 지금처럼 승인된 선생님 규칙(calls_staff)으로 그대로 씁니다.
-- 데이터는 그대로 둡니다. 여러 번 실행해도 같은 결과입니다.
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

-- ③ 지금 바로: 누구나 읽기 → 진행 중·4시간 안만 ──────────
DROP POLICY IF EXISTS calls_read ON calls;
DROP POLICY IF EXISTS calls_read_active ON calls;
CREATE POLICY calls_read_active ON calls FOR SELECT
  USING (status = 'active' AND created_at > now() - interval '4 hours');

-- ④ 내일 새벽 4:30(한국) = 19:30(GMT) 에 한 번만: 표 직접 읽기 완전히 막기 ─────
DO $sch$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'calls-lock-once') THEN
    PERFORM cron.unschedule('calls-lock-once');
  END IF;
END
$sch$;

SELECT cron.schedule('calls-lock-once', '30 19 30 11 *', $job$
DO $lock$
BEGIN
  DROP POLICY IF EXISTS calls_read_active ON public.calls;
  REVOKE SELECT, INSERT, UPDATE, DELETE ON public.calls FROM anon;
  BEGIN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.calls;   -- 교실 화면은 ②의 신호를 씀
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  PERFORM cron.unschedule('calls-lock-once');                     -- 한 번 돌고 스스로 지움
END
$lock$;
$job$);


-- ═══ 확인 ══════════════════════════════════════════
SELECT
  (SELECT count(*) FROM pg_proc WHERE proname = 'calls_board')                            AS 함수_1이면_정상,
  (SELECT count(*) FROM pg_trigger WHERE tgname = 'calls_ping')                            AS 신호_1이면_정상,
  (SELECT count(*) FROM pg_policies WHERE tablename = 'calls' AND policyname = 'calls_read') AS 옛_읽기규칙_0이면_정상,
  (SELECT count(*) FROM cron.job WHERE jobname = 'calls-lock-once')                        AS 내일새벽_예약_1이면_정상;
