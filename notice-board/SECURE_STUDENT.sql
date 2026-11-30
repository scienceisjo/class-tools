-- ═══════════════════════════════════════════════════════════════════
-- 🔒 해누리 공지 — 학생 권한 좁히기 (SECURE_STUDENT.sql)
-- -------------------------------------------------------------------
-- 점검에서 나온 두 가지를 막고, 반장·1인1역 학생이 「우리 반 공지」만 올리는 길을 엽니다.
--
--  ① 스스로 담임 되기 막기
--     지금은 승인된 계정이 자기 담임 학년·반을 마음대로 바꿀 수 있고, 바꾸면 그 반의
--     공지·일정·영상·암기 카드를 고치고 지울 수 있었습니다. 이제 담임 학년·반은
--     관리 담당자(또는 SQL 편집기)만 바꿉니다. 가입할 때 적은 담임 반은 그대로입니다.
--  ② 가입 코드는 관리 담당자만 읽기
--     지금은 승인된 선생님(공동계정 포함) 누구나 가입 코드를 읽을 수 있었습니다.
--     ⚠️ 가입 코드가 공개 저장소(school.js · guide.html · SET_CODE.sql)에도 적혀 있습니다.
--        코드를 바꾸려면 SET_CODE.sql 로 새 값을 넣고, 위 세 파일에서 옛 코드를 지워 주세요.
--  ③ 학생 반 공지 (반마다 선생님이 켜야 쓸 수 있음 — 기본은 꺼짐)
--     · 학생은 표에 직접 못 쓰고 코드를 확인하는 함수로만 씁니다 (지금의 학생 도우미와 같은 방식)
--     · 우리 반에만 · 「일반」 공지만 · 링크·고정·긴급 없음 · 제목 40자 · 내용 200자
--     · 보여 주는 기간 1~7일(끝나면 저절로 사라짐) · 우리 반 학생 공지는 동시에 5개까지
--     · 학생 이름이 기록에 남고, 선생님은 관리 화면 공지 목록에서 지울 수 있음
--     · 기존 코드의 권한은 늘어나지 않습니다 (공지는 선생님이 반마다 따로 켤 때만)
--
-- 먼저 MEMO_CARDS.sql 과 STUDENT_HELPER.sql 이 실행되어 있어야 합니다.
-- 데이터는 그대로 둡니다. 여러 번 실행해도 같은 결과입니다.
-- ⚠️ 붙여넣기 전 브라우저 자동번역을 꺼 주세요
-- ═══════════════════════════════════════════════════════════════════

-- 먼저 필요한 것이 다 있는지 확인 (없으면 아무것도 바꾸지 않고 멈춤)
DO $chk$
BEGIN
  IF to_regclass('public.class_codes') IS NULL
     OR to_regprocedure('public.class_code_check(integer,integer,text)') IS NULL THEN
    RAISE EXCEPTION '먼저 STUDENT_HELPER.sql 을 실행해 주세요 (학생 도우미가 아직 없습니다)';
  END IF;
  IF to_regprocedure('public.is_notice_owner()') IS NULL
     OR to_regprocedure('public.is_notice_staff()') IS NULL THEN
    RAISE EXCEPTION '먼저 MEMO_CARDS.sql 을 실행해 주세요 (권한 판별 함수가 없습니다)';
  END IF;
END
$chk$;


-- ───────────────────────────────────────────────────────────────────
-- ① 스스로 담임 되기 막기
--    (관리 담당자와 SQL 편집기는 그대로 바꿀 수 있습니다)
-- ───────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION notice_admins_guard()
RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT is_notice_owner() THEN
    NEW.auth_id   := OLD.auth_id;
    NEW.approved  := OLD.approved;
    NEW.is_owner  := OLD.is_owner;
    NEW.is_shared := OLD.is_shared;
    NEW.hr_grade  := OLD.hr_grade;      -- 담임 학년·반은 스스로 못 바꿈
    NEW.hr_class  := OLD.hr_class;
  END IF;
  RETURN NEW;
END
$fn$;
DROP TRIGGER IF EXISTS trg_notice_admins_guard ON notice_admins;
CREATE TRIGGER trg_notice_admins_guard BEFORE UPDATE ON notice_admins
  FOR EACH ROW EXECUTE FUNCTION notice_admins_guard();


-- ───────────────────────────────────────────────────────────────────
-- ② 가입 코드는 관리 담당자만 읽기 (가입 화면은 check_admin_code 함수를 쓰므로 영향 없음)
-- ───────────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS display_config_read ON display_config;
CREATE POLICY display_config_read ON display_config FOR SELECT
  USING (key <> 'admin_code' OR is_notice_owner());


-- ───────────────────────────────────────────────────────────────────
-- ③ 학생 반 공지
-- ───────────────────────────────────────────────────────────────────
ALTER TABLE notices      ADD COLUMN IF NOT EXISTS by_student   boolean NOT NULL DEFAULT false;
ALTER TABLE class_codes  ADD COLUMN IF NOT EXISTS allow_notice boolean NOT NULL DEFAULT false;   -- 반마다 켜야 함

-- 선생님: 이 반 학생이 공지를 올리게 켜기·끄기
CREATE OR REPLACE FUNCTION set_class_notice(p_grade int, p_class int, p_on boolean)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
  IF NOT is_notice_staff() THEN RETURN 'not_staff'; END IF;
  UPDATE class_codes SET allow_notice = COALESCE(p_on, false) WHERE grade = p_grade AND class_no = p_class;
  IF NOT FOUND THEN RETURN 'no_code'; END IF;      -- 먼저 학생 도우미 코드를 만들어야 함
  RETURN CASE WHEN COALESCE(p_on, false) THEN 'on' ELSE 'off' END;
END
$fn$;

-- 선생님: 코드가 켜진 반 목록 — 「공지 허용」 칸이 늘었습니다 (반환 모양이 달라 새로 만듭니다)
DROP FUNCTION IF EXISTS list_class_codes();
CREATE FUNCTION list_class_codes()
RETURNS TABLE (grade int, class_no int, updated_by text, updated_at timestamptz, locked boolean, allow_notice boolean)
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public AS $fn$
  SELECT c.grade, c.class_no, c.updated_by, c.updated_at,
         (c.locked_until IS NOT NULL AND c.locked_until > now()), c.allow_notice
    FROM class_codes c WHERE is_notice_staff() ORDER BY c.grade, c.class_no;
$fn$;

-- 학생: 들어가기 — 이 반에 공지가 켜져 있는지도 알려 줌 (학생 화면이 공지 탭을 보일지 정함)
CREATE OR REPLACE FUNCTION student_login(p_grade int, p_class int, p_code text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $fn$
DECLARE s text := class_code_check(p_grade, p_class, p_code);
BEGIN
  IF s <> 'ok' THEN RETURN jsonb_build_object('ok', false, 'err', s); END IF;
  RETURN jsonb_build_object('ok', true,
    'notice', COALESCE((SELECT c.allow_notice FROM class_codes c WHERE c.grade = p_grade AND c.class_no = p_class), false));
END
$fn$;

-- 학생: 우리 반 공지 올리기
CREATE OR REPLACE FUNCTION student_post_notice(
  p_grade int, p_class int, p_code text, p_name text, p_title text, p_body text, p_days int)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $fn$
DECLARE
  s       text := class_code_check(p_grade, p_class, p_code);
  v_name  text := btrim(COALESCE(p_name, ''));
  v_title text := btrim(COALESCE(p_title, ''));
  v_body  text := btrim(COALESCE(p_body, ''));
  v_days  int  := COALESCE(p_days, 3);
  v_today date := (now() AT TIME ZONE 'Asia/Seoul')::date;     -- 한국 날짜 기준
  v_n     int;
  v_id    bigint;
BEGIN
  IF s <> 'ok' THEN RETURN jsonb_build_object('ok', false, 'err', s); END IF;
  IF NOT COALESCE((SELECT c.allow_notice FROM class_codes c WHERE c.grade = p_grade AND c.class_no = p_class), false) THEN
    RETURN jsonb_build_object('ok', false, 'err', 'no_notice'); END IF;
  IF length(v_name)  NOT BETWEEN 1 AND 20 THEN RETURN jsonb_build_object('ok', false, 'err', 'name');  END IF;
  IF length(v_title) NOT BETWEEN 1 AND 40 THEN RETURN jsonb_build_object('ok', false, 'err', 'title_notice'); END IF;
  IF length(v_body) > 200                  THEN RETURN jsonb_build_object('ok', false, 'err', 'body');  END IF;
  IF v_days NOT BETWEEN 1 AND 7            THEN RETURN jsonb_build_object('ok', false, 'err', 'days');  END IF;

  SELECT count(*) INTO v_n FROM notices n
   WHERE n.grade = p_grade AND n.class_no = p_class AND n.by_student
     AND (n.end_at IS NULL OR n.end_at >= v_today);
  IF v_n >= 5 THEN RETURN jsonb_build_object('ok', false, 'err', 'too_many_notice'); END IF;

  -- 학생이 정할 수 있는 것은 제목·내용·기간뿐. 종류는 「일반」, 링크·고정·부서·교과는 비움
  INSERT INTO notices (category, title, body, grade, class_no, pinned, start_at, end_at, author_name, by_student)
  VALUES ('일반', v_title, NULLIF(v_body, ''), p_grade, p_class, false, v_today, v_today + v_days - 1,
          '학생 ' || v_name, true)
  RETURNING id INTO v_id;

  INSERT INTO audit_log (table_name, action, row_id, summary, actor_name)
  VALUES ('notices', 'student_insert', v_id, v_title, '학생 ' || v_name || ' (' || p_grade || '-' || p_class || ')');
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END
$fn$;

-- 학생: 우리 반 학생 공지 내리기 (학생이 올린 것만 — 선생님 공지는 못 지움)
CREATE OR REPLACE FUNCTION student_delete_notice(p_grade int, p_class int, p_code text, p_name text, p_id bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $fn$
DECLARE
  s       text := class_code_check(p_grade, p_class, p_code);
  v_title text;
BEGIN
  IF s <> 'ok' THEN RETURN jsonb_build_object('ok', false, 'err', s); END IF;
  DELETE FROM notices WHERE id = p_id AND grade = p_grade AND class_no = p_class AND by_student
  RETURNING title INTO v_title;
  IF v_title IS NULL THEN RETURN jsonb_build_object('ok', false, 'err', 'not_yours'); END IF;
  INSERT INTO audit_log (table_name, action, row_id, summary, actor_name)
  VALUES ('notices', 'student_delete', p_id, v_title,
          '학생 ' || left(btrim(COALESCE(p_name, '')), 20) || ' (' || p_grade || '-' || p_class || ')');
  RETURN jsonb_build_object('ok', true);
END
$fn$;

REVOKE ALL ON FUNCTION set_class_notice(int, int, boolean)                              FROM public;
REVOKE ALL ON FUNCTION list_class_codes()                                               FROM public;
REVOKE ALL ON FUNCTION student_login(int, int, text)                                    FROM public;
REVOKE ALL ON FUNCTION student_post_notice(int, int, text, text, text, text, int)       FROM public;
REVOKE ALL ON FUNCTION student_delete_notice(int, int, text, text, bigint)              FROM public;
GRANT EXECUTE ON FUNCTION set_class_notice(int, int, boolean)                           TO authenticated;
GRANT EXECUTE ON FUNCTION list_class_codes()                                            TO authenticated;
GRANT EXECUTE ON FUNCTION student_login(int, int, text)                                 TO anon, authenticated;
GRANT EXECUTE ON FUNCTION student_post_notice(int, int, text, text, text, text, int)    TO anon, authenticated;
GRANT EXECUTE ON FUNCTION student_delete_notice(int, int, text, text, bigint)           TO anon, authenticated;


-- ═══ 확인 ═════════════════════════════════════════════════════════
SELECT
  (SELECT count(*) FROM pg_trigger WHERE tgname = 'trg_notice_admins_guard'
      AND pg_get_functiondef(tgfoid) LIKE '%hr_grade%')                         AS 담임잠금_1이면_정상,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'display_config'
      AND cmd = 'SELECT')                                                       AS 설정읽기규칙_1이면_정상,
  (SELECT count(*) FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'notices' AND column_name = 'by_student')       AS 공지학생표시_1이면_정상,
  (SELECT count(*) FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'class_codes' AND column_name = 'allow_notice') AS 공지허용칸_1이면_정상,
  (SELECT count(*) FROM pg_proc WHERE proname IN ('set_class_notice','student_post_notice','student_delete_notice')) AS 새함수_3이면_정상,
  (SELECT count(*) FROM class_codes WHERE allow_notice)                         AS 공지가_켜진_반_처음엔_0;
