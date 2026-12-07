-- ═══════════════════════════════════════════════════════════════════
-- 🧠 해누리 공지 — 암기 카드 종류 (OX · 4지선다) 학생 저장 함수 (MEMO_CARD_TYPES.sql)
-- -------------------------------------------------------------------
-- 암기 카드에 문제칸·답칸이 따로 생기고, 카드 종류(단답 · OX · 4지선다)를 고를 수 있게 되었습니다.
--   단답     { "q":"문제", "a":"답" }                                    ← 예전 카드와 같은 모양
--   OX       { "t":"ox", "q":"문장", "a":"O" 또는 "X" }
--   4지선다  { "t":"mc", "q":"문제", "c":["보기1","보기2","보기3","보기4"], "a":"1"~"4" }
--
-- ① 선생님이 올리는 카드 : 표에 바로 쓰므로 이 SQL 이 없어도 됩니다.
-- ② 학생이 올리는 카드   : 학생은 표에 직접 못 쓰고 서버 함수로만 씁니다.
--    예전 함수(student_save_memo)는 q·a 두 칸만 저장해서 OX·4지선다 정보가 지워집니다.
--    그래서 종류를 확인하고 저장하는 새 함수(student_save_memo_v2)를 추가합니다.
--    예전 함수는 그대로 둡니다 (학생 페이지가 새 함수가 없을 때 단답만 예전 방식으로 올림).
--
-- 데이터·권한 규칙은 건드리지 않습니다. 여러 번 실행해도 같은 결과입니다.
-- 먼저 STUDENT_HELPER.sql 이 실행되어 있어야 합니다 (class_codes · class_code_check 필요).
-- ⚠️ 붙여넣기 전 브라우저 자동번역을 꺼 주세요
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION student_save_memo_v2(
  p_grade int, p_class int, p_code text, p_name text,
  p_id bigint, p_subject text, p_title text, p_cards jsonb, p_end date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $fn$
DECLARE
  s       text  := class_code_check(p_grade, p_class, p_code);
  v_name  text  := btrim(COALESCE(p_name, ''));
  v_title text  := btrim(COALESCE(p_title, ''));
  v_cards jsonb := '[]'::jsonb;
  c       jsonb;
  v_t     text;
  v_q     text;
  v_a     text;
  v_id    bigint;
BEGIN
  IF s <> 'ok' THEN RETURN jsonb_build_object('ok', false, 'err', s); END IF;
  IF length(v_name)  NOT BETWEEN 1 AND 20 THEN RETURN jsonb_build_object('ok', false, 'err', 'name');  END IF;
  IF length(v_title) NOT BETWEEN 1 AND 60 THEN RETURN jsonb_build_object('ok', false, 'err', 'title'); END IF;
  IF jsonb_typeof(p_cards) <> 'array' OR jsonb_array_length(p_cards) NOT BETWEEN 1 AND 100 THEN
    RETURN jsonb_build_object('ok', false, 'err', 'cards'); END IF;

  -- 카드마다 종류를 확인하고, 허용된 칸만 골라 새로 만듭니다 (그 밖의 칸은 버림)
  FOR c IN SELECT * FROM jsonb_array_elements(p_cards) LOOP
    IF jsonb_typeof(c) <> 'object' THEN RETURN jsonb_build_object('ok', false, 'err', 'card_type'); END IF;
    v_t := COALESCE(NULLIF(c->>'t', ''), 'sa');
    v_q := btrim(COALESCE(c->>'q', ''));
    v_a := btrim(COALESCE(c->>'a', ''));
    IF length(v_q) NOT BETWEEN 1 AND 120 THEN RETURN jsonb_build_object('ok', false, 'err', 'card_len'); END IF;

    IF v_t = 'sa' THEN                                              -- 단답: 답은 없어도 됨
      IF length(v_a) > 200 THEN RETURN jsonb_build_object('ok', false, 'err', 'card_len'); END IF;
      v_cards := v_cards || jsonb_build_array(jsonb_build_object('q', v_q, 'a', v_a));

    ELSIF v_t = 'ox' THEN                                           -- OX: 정답은 O 또는 X
      IF v_a NOT IN ('O', 'X') THEN RETURN jsonb_build_object('ok', false, 'err', 'card_type'); END IF;
      v_cards := v_cards || jsonb_build_array(jsonb_build_object('t', 'ox', 'q', v_q, 'a', v_a));

    ELSIF v_t = 'mc' THEN                                           -- 4지선다: 보기 4개(글자) + 정답 1~4
      IF jsonb_typeof(c->'c') <> 'array' OR jsonb_array_length(c->'c') <> 4
         OR v_a NOT IN ('1', '2', '3', '4') THEN
        RETURN jsonb_build_object('ok', false, 'err', 'card_type'); END IF;
      IF EXISTS (SELECT 1 FROM jsonb_array_elements(c->'c') e WHERE jsonb_typeof(e) <> 'string') THEN
        RETURN jsonb_build_object('ok', false, 'err', 'card_type'); END IF;
      IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(c->'c') x WHERE length(btrim(x)) NOT BETWEEN 1 AND 60) THEN
        RETURN jsonb_build_object('ok', false, 'err', 'card_len'); END IF;
      v_cards := v_cards || jsonb_build_array(jsonb_build_object(
        't', 'mc', 'q', v_q, 'a', v_a,
        'c', (SELECT jsonb_agg(btrim(x.v) ORDER BY x.n) FROM jsonb_array_elements_text(c->'c') WITH ORDINALITY AS x(v, n))));

    ELSE
      RETURN jsonb_build_object('ok', false, 'err', 'card_type');
    END IF;
  END LOOP;

  IF p_end IS NOT NULL AND (p_end < current_date OR p_end > current_date + 60) THEN
    RETURN jsonb_build_object('ok', false, 'err', 'end'); END IF;

  IF p_id IS NULL THEN
    IF (SELECT count(*) FROM memo_decks WHERE grade = p_grade AND class_no = p_class AND by_student) >= 15 THEN
      RETURN jsonb_build_object('ok', false, 'err', 'too_many'); END IF;
    INSERT INTO memo_decks (subject, title, cards, grade, class_no, end_at, author_name, by_student)
    VALUES (NULLIF(left(btrim(COALESCE(p_subject, '')), 20), ''), v_title, v_cards, p_grade, p_class,
            COALESCE(p_end, current_date + 30), '학생 ' || v_name, true)
    RETURNING id INTO v_id;
  ELSE
    UPDATE memo_decks
       SET subject = NULLIF(left(btrim(COALESCE(p_subject, '')), 20), ''), title = v_title, cards = v_cards,
           end_at = COALESCE(p_end, current_date + 30), author_name = '학생 ' || v_name
     WHERE id = p_id AND grade = p_grade AND class_no = p_class AND by_student
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'err', 'not_yours'); END IF;
  END IF;

  INSERT INTO audit_log (table_name, action, row_id, summary, actor_name)
  VALUES ('memo_decks', CASE WHEN p_id IS NULL THEN 'student_insert' ELSE 'student_update' END, v_id,
          v_title, '학생 ' || v_name || ' (' || p_grade || '-' || p_class || ')');
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END
$fn$;

REVOKE ALL ON FUNCTION student_save_memo_v2(int, int, text, text, bigint, text, text, jsonb, date) FROM public;
GRANT EXECUTE ON FUNCTION student_save_memo_v2(int, int, text, text, bigint, text, text, jsonb, date) TO anon, authenticated;

-- ═══ 확인 ═════════════════════════════════════════════════════════
SELECT
  (SELECT count(*) FROM pg_proc WHERE proname = 'student_save_memo_v2')           AS 새함수_1이면_정상,
  (SELECT count(*) FROM pg_proc WHERE proname = 'student_save_memo')              AS 예전함수_1이면_정상;
