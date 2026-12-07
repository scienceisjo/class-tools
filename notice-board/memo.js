/* ═══════════════════════════════════════════════════════════════
   🧠 암기 카드 — 문제칸·답칸을 따로 쓰고, 카드 종류(단답·OX·4지선다)를 고르는 공용 도우미
   ───────────────────────────────────────────────────────────────
   카드 한 장의 모양 (memo_decks.cards 안의 한 칸)
     단답      { q:'문제', a:'답' }                         ← 예전 카드와 같은 모양 (a 는 없어도 됨)
     OX        { t:'ox', q:'문장', a:'O' | 'X' }
     4지선다   { t:'mc', q:'문제', c:['보기1','보기2','보기3','보기4'], a:'1'~'4' }
   t 가 없으면 단답으로 읽으므로, 이미 올라가 있는 카드는 그대로 동작합니다.

   쓰는 곳
     index.html   (전자칠판)  MemoCards.normalize · answerText
     admin.html   (선생님)    MemoCards.editor · brief
     student.html (학생)      MemoCards.editor · brief
   ═══════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  var CIRC = ['①', '②', '③', '④'];
  var KIND = { sa: '단답', ox: 'OX', mc: '4지선다' };
  var OX_YES = /^(o|○|〇|⭕|true|t|참|맞|맞음|맞다|맞아요)$/i;
  var OX_NO  = /^(x|×|✕|❌|false|f|거짓|틀|틀림|틀리다|틀려요)$/i;

  function str(v) { return v == null ? '' : String(v).trim(); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function oxVal(s) { s = str(s); return OX_YES.test(s) ? 'O' : OX_NO.test(s) ? 'X' : ''; }
  function circNum(s) {                      // '2' · '②' → 0~3, 아니면 -1
    s = str(s);
    var i = CIRC.indexOf(s);
    if (i >= 0) return i;
    return /^[1-4]$/.test(s) ? Number(s) - 1 : -1;
  }

  /* ── 저장된 카드 한 장 → 화면에 쓰기 좋은 모양 (잘못된 카드는 단답으로 읽음) ── */
  function normalize(c) {
    if (!c || typeof c !== 'object') return null;
    var q = str(c.q);
    if (!q) return null;
    var a = str(c.a);
    if (c.t === 'ox') {
      var o = oxVal(a);
      if (o) return { t: 'ox', q: q, a: o, c: null };
    } else if (c.t === 'mc' && Array.isArray(c.c)) {
      var ch = c.c.slice(0, 4).map(str), n = circNum(a);
      if (ch.length === 4 && ch.every(Boolean) && n >= 0) return { t: 'mc', q: q, a: String(n + 1), c: ch };
    }
    return { t: 'sa', q: q, a: a, c: null };
  }
  function answerText(k) {                    // 정답을 글자로 (4지선다는 「② 보기 글자」)
    if (!k) return '';
    if (k.t === 'mc') { var n = Number(k.a) - 1; return CIRC[n] + ' ' + k.c[n]; }
    return k.a;
  }
  function brief(c) {                         // 목록용 한 줄 (글자 그대로 — 쓸 때 esc 하세요)
    var k = normalize(c);
    if (!k) return '';
    var a = answerText(k);
    return (k.t === 'sa' ? '' : '[' + KIND[k.t] + '] ') + k.q + (a ? ' → ' + a : '');
  }

  /* ── 여러 장 붙여넣기 ── 줄마다 한 장. 종류별 모양은 BULK_HELP 참고 */
  function parseBulk(text, kind) {
    var out = [];
    String(text || '').split(/\r?\n/).forEach(function (line) {
      if (!line.trim()) return;
      if (kind === 'mc') {                    // 문제 ⇥ 보기1 ⇥ 보기2 ⇥ 보기3 ⇥ 보기4 ⇥ 정답번호
        var f = (line.indexOf('\t') >= 0 ? line.split('\t') : line.split('|')).map(str);
        if (!f[0]) return;
        var ch = [f[1] || '', f[2] || '', f[3] || '', f[4] || ''];
        var n = circNum(f[5]);
        if (n < 0 && f[5]) n = ch.indexOf(f[5]);   // 정답을 번호 대신 보기 글자로 써도 됨
        out.push({ t: 'mc', q: f[0], c: ch, a: n >= 0 ? String(n + 1) : '' });
        return;
      }
      var q = line, a = '', tab = line.indexOf('\t');
      if (tab >= 0) { q = line.slice(0, tab); a = line.slice(tab + 1).replace(/\t+/g, ' '); }
      else {
        var eq = line.indexOf('=');           // 첫 「=」에서 나눔 (답 쪽의 F = ma 같은 식은 그대로)
        if (eq > 0) { q = line.slice(0, eq); a = line.slice(eq + 1); }
      }
      q = str(q); a = str(a);
      if (!q) return;
      out.push(kind === 'ox' ? { t: 'ox', q: q, a: oxVal(a) } : { q: q, a: a });
    });
    return out;
  }
  var BULK_HELP = {
    sa: '한 줄에 한 장 — <b>문제 = 답</b>. 엑셀·한글 표에서 두 칸을 복사해 붙여 넣어도 됩니다. 「=」가 없는 줄은 답 없이 문제만 들어갑니다.',
    ox: '한 줄에 한 장 — <b>문장 = O</b> 또는 <b>문장 = X</b>. 엑셀·한글 표에서 두 칸을 복사해 붙여 넣어도 됩니다.',
    mc: '엑셀·한글 표에서 <b>문제 · 보기1 · 보기2 · 보기3 · 보기4 · 정답번호(1~4)</b> 여섯 칸을 복사해 붙여 넣으세요.'
  };

  /* ── 편집기 ──────────────────────────────────────────────── */
  var CSS = [
    '.mm-ed{margin:0 0 12px}',
    '.mm-ed *{box-sizing:border-box}',
    '.mm-ed .mm-card{border:1.5px solid var(--line,#e3e8f4);border-radius:14px;padding:12px;margin-bottom:10px;background:var(--card,#fff)}',
    '.mm-ed .mm-card.bad{border-color:var(--red,#ef3b46);background:#fff7f7}',
    '.mm-ed .mm-top{display:flex;align-items:center;gap:8px;margin-bottom:10px}',
    '.mm-ed .mm-no{flex:0 0 auto;min-width:1.9em;height:1.9em;padding:0 7px;border-radius:99px;background:var(--accent,#3b6ef5);color:#fff;font-size:12px;display:inline-flex;align-items:center;justify-content:center}',
    '.mm-ed .mm-types{display:flex;gap:4px;flex:1 1 auto;min-width:0}',
    '.mm-ed .mm-types button{flex:1 1 0;min-width:0;padding:8px 4px;border:1.5px solid var(--line,#e3e8f4);background:#fff;color:var(--sub,#6c7894);font-size:13px;font-weight:800;border-radius:9px;cursor:pointer;font-family:inherit}',
    '.mm-ed .mm-types button.on{background:var(--accent,#3b6ef5);border-color:var(--accent,#3b6ef5);color:#fff}',
    '.mm-ed .mm-del{flex:0 0 auto;width:36px;height:36px;padding:0;border:1.5px solid var(--line,#e3e8f4);background:#fff;color:var(--sub,#6c7894);font-size:15px;font-weight:800;border-radius:9px;cursor:pointer;font-family:inherit}',
    '.mm-ed label{display:block;font-size:12.5px;font-weight:800;color:var(--sub,#6c7894);margin:0 0 4px}',
    '.mm-ed label small{font-weight:600}',
    '.mm-ed input,.mm-ed textarea{width:100%;margin:0 0 8px;padding:10px 12px;border:1.5px solid var(--line,#e3e8f4);border-radius:10px;font-size:16px;font-family:inherit;background:#fff;color:var(--txt,#1d2742);min-height:0}',
    '.mm-ed textarea{resize:vertical;min-height:3.4em;line-height:1.45}',
    '.mm-ed input:focus,.mm-ed textarea:focus{outline:none;border-color:var(--accent,#3b6ef5)}',
    '.mm-ed .mm-pane{display:none}',
    '.mm-ed [data-t=sa] .mm-sa,.mm-ed [data-t=ox] .mm-ox,.mm-ed [data-t=mc] .mm-mc{display:block}',
    '.mm-ed .mm-oxb{display:flex;gap:8px;margin-bottom:2px}',
    '.mm-ed .mm-oxb button{flex:1;padding:12px 6px;border-radius:12px;border:2px solid var(--line,#e3e8f4);background:#fff;font-size:20px;font-weight:900;color:var(--sub,#6c7894);cursor:pointer;font-family:inherit}',
    '.mm-ed .mm-oxb button.on[data-v=O]{background:#e8f7f1;border-color:var(--green,#0ea371);color:var(--green,#0ea371)}',
    '.mm-ed .mm-oxb button.on[data-v=X]{background:#fdecee;border-color:var(--red,#ef3b46);color:var(--red,#ef3b46)}',
    '.mm-ed .mm-ch{display:flex;gap:8px;align-items:flex-start}',
    '.mm-ed .mm-ch input{flex:1 1 auto;width:auto;min-width:0}',
    '.mm-ed .mm-cn{flex:0 0 auto;width:42px;height:42px;padding:0;border-radius:99px;border:2px solid var(--line,#e3e8f4);background:#fff;font-size:18px;font-weight:900;color:var(--sub,#6c7894);cursor:pointer;font-family:inherit}',
    '.mm-ed .mm-cn.on{background:var(--green,#0ea371);border-color:var(--green,#0ea371);color:#fff}',
    '.mm-ed .mm-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}',
    '.mm-ed .mm-add,.mm-ed .mm-btog,.mm-ed .mm-bgo{padding:10px 14px;border:1.5px solid var(--line,#e3e8f4);background:#fff;color:var(--accent,#3b6ef5);font-size:14px;font-weight:800;border-radius:11px;cursor:pointer;font-family:inherit;width:auto}',
    '.mm-ed .mm-btog{color:var(--sub,#6c7894)}',
    '.mm-ed .mm-count{margin-left:auto;font-size:13px;font-weight:800;color:var(--txt,#1d2742)}',
    '.mm-ed .mm-count.bad{color:#b45309}',
    '.mm-ed .mm-bulk{display:none;margin-top:10px;padding:12px;border:1.5px dashed var(--line,#e3e8f4);border-radius:12px;background:#f8fafc}',
    '.mm-ed .mm-bulk.on{display:block}',
    '.mm-ed .mm-btypes{display:flex;gap:4px;margin-bottom:8px}',
    '.mm-ed .mm-btypes button{flex:1 1 0;padding:8px 4px;border:1.5px solid var(--line,#e3e8f4);background:#fff;color:var(--sub,#6c7894);font-size:13px;font-weight:800;border-radius:9px;cursor:pointer;font-family:inherit}',
    '.mm-ed .mm-btypes button.on{background:var(--accent,#3b6ef5);border-color:var(--accent,#3b6ef5);color:#fff}',
    '.mm-ed .mm-bhelp{font-size:12.5px;color:var(--sub,#6c7894);line-height:1.6;margin-bottom:8px}',
    '.mm-ed .mm-brow{display:flex;gap:10px;align-items:center;flex-wrap:wrap}',
    '.mm-ed .mm-bmsg{font-size:13px;font-weight:800;color:var(--green,#0ea371)}',
    '.mm-ed .mm-err{display:none;margin:0 0 8px;font-size:13px;font-weight:800;color:var(--red,#ef3b46)}',
    '.mm-ed .mm-card.bad .mm-err{display:block}'
  ].join('\n');
  function injectCss() {
    if (document.getElementById('mm-style')) return;
    var s = document.createElement('style');
    s.id = 'mm-style';
    s.textContent = CSS;
    document.head.appendChild(s);
  }

  var Q_HINT = { sa: '예: photosynthesis', ox: '예: 물은 100℃에서 끓는다.', mc: '예: 다음 중 원소 기호가 Na인 것은?' };

  function editor(root, opts) {
    opts = opts || {};
    var L = { cards: opts.maxCards || 200, q: opts.maxQ || 300, a: opts.maxA || 300, c: opts.maxC || 100 };
    var onChange = opts.onChange || function () {};
    var defKind = 'sa', bulkKind = 'sa';
    injectCss();
    root.classList.add('mm-ed');
    root.innerHTML =
      '<div class="mm-list"></div>' +
      '<div class="mm-bar">' +
        '<button type="button" class="mm-add">＋ 카드 한 장 더</button>' +
        '<button type="button" class="mm-btog">📋 여러 장 붙여넣기</button>' +
        '<span class="mm-count"></span>' +
      '</div>' +
      '<div class="mm-bulk">' +
        '<div class="mm-btypes">' +
          ['sa', 'ox', 'mc'].map(function (k) {
            return '<button type="button" data-k="' + k + '"' + (k === 'sa' ? ' class="on"' : '') + '>' + KIND[k] + '</button>';
          }).join('') +
        '</div>' +
        '<div class="mm-bhelp"></div>' +
        '<textarea class="mm-btext" rows="6"></textarea>' +
        '<div class="mm-brow"><button type="button" class="mm-bgo">카드로 바꿔 넣기</button><span class="mm-bmsg"></span></div>' +
      '</div>';
    var list = root.querySelector('.mm-list'), count = root.querySelector('.mm-count');
    var bulk = root.querySelector('.mm-bulk'), btext = root.querySelector('.mm-btext');
    var bmsg = root.querySelector('.mm-bmsg'), bhelp = root.querySelector('.mm-bhelp');

    function rowHTML() {
      var ch = '';
      for (var i = 0; i < 4; i++) {
        ch += '<div class="mm-ch"><button type="button" class="mm-cn" data-i="' + i + '" title="이 보기가 정답" aria-pressed="false">' + CIRC[i] + '</button>' +
              '<input class="mm-c" maxlength="' + L.c + '" placeholder="보기 ' + (i + 1) + '" autocomplete="off"></div>';
      }
      return '<div class="mm-top"><b class="mm-no"></b>' +
          '<span class="mm-types">' + ['sa', 'ox', 'mc'].map(function (k) {
            return '<button type="button" data-k="' + k + '">' + KIND[k] + '</button>';
          }).join('') + '</span>' +
          '<button type="button" class="mm-del" title="이 카드 지우기">✕</button></div>' +
        '<label>문제</label>' +
        '<textarea class="mm-q" rows="2" maxlength="' + L.q + '"></textarea>' +
        '<div class="mm-pane mm-sa"><label>답 <small>(없어도 돼요)</small></label>' +
          '<input class="mm-a" maxlength="' + L.a + '" placeholder="예: 광합성" autocomplete="off"></div>' +
        '<div class="mm-pane mm-ox"><label>정답</label><div class="mm-oxb">' +
          '<button type="button" data-v="O" aria-pressed="false">⭕ O</button>' +
          '<button type="button" data-v="X" aria-pressed="false">❌ X</button></div></div>' +
        '<div class="mm-pane mm-mc"><label>보기 <small>— 정답인 번호를 눌러 주세요</small></label>' + ch + '</div>' +
        '<div class="mm-err"></div>';
    }

    /* 한 장의 상태는 화면 칸에 그대로 둡니다 (종류를 바꿨다 돌아와도 쓴 글이 남도록) */
    function setKind(row, t) {
      row.dataset.t = t;
      [].forEach.call(row.querySelectorAll('.mm-types button'), function (b) {
        var on = b.dataset.k === t; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
      });
      row.querySelector('.mm-q').placeholder = Q_HINT[t];
    }
    function setOx(row, v) {
      row.dataset.ox = v || '';
      [].forEach.call(row.querySelectorAll('.mm-oxb button'), function (b) {
        var on = b.dataset.v === v; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
      });
    }
    function setMc(row, i) {
      row.dataset.mc = i < 0 ? '' : String(i);
      [].forEach.call(row.querySelectorAll('.mm-cn'), function (b) {
        var on = Number(b.dataset.i) === i; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
      });
    }
    function fill(row, c) {
      c = c || {};
      var t = c.t === 'ox' || c.t === 'mc' ? c.t : 'sa';
      setKind(row, t);
      row.querySelector('.mm-q').value = str(c.q);
      if (t === 'sa') row.querySelector('.mm-a').value = str(c.a);
      if (t === 'ox') setOx(row, oxVal(c.a));
      if (t === 'mc') {
        var cs = Array.isArray(c.c) ? c.c : [];
        [].forEach.call(row.querySelectorAll('.mm-c'), function (inp, i) { inp.value = str(cs[i]); });
        setMc(row, circNum(c.a));
      }
    }
    function renumber() {
      [].forEach.call(list.children, function (r, i) { r.querySelector('.mm-no').textContent = i + 1; });
    }
    function addCard(c, focus, quiet) {      // quiet: 여러 장을 한꺼번에 넣을 때는 끝에서 한 번만 다시 셈
      var row = document.createElement('div');
      row.className = 'mm-card';
      row.innerHTML = rowHTML();
      row.dataset.ox = ''; row.dataset.mc = '';
      list.appendChild(row);
      fill(row, c || { t: defKind });
      if (!quiet) { renumber(); refresh(); }
      if (focus) {
        var q = row.querySelector('.mm-q');
        try { q.focus({ preventScroll: true }); } catch (e) { q.focus(); }
        row.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
      return row;
    }
    function isBlank(row) {
      if (str(row.querySelector('.mm-q').value) || str(row.querySelector('.mm-a').value)) return false;
      if (row.dataset.ox || row.dataset.mc !== '') return false;
      return [].every.call(row.querySelectorAll('.mm-c'), function (x) { return !str(x.value); });
    }
    function refresh() {
      var n = { sa: 0, ox: 0, mc: 0 }, total = 0;
      [].forEach.call(list.children, function (r) { if (!isBlank(r)) { n[r.dataset.t]++; total++; } });
      var over = total > L.cards;
      count.className = 'mm-count' + (over ? ' bad' : '');
      count.textContent = !total ? '카드를 써 주세요'
        : over ? '⚠️ ' + total + '장 — 한 묶음은 ' + L.cards + '장까지'
        : '✅ ' + total + '장' + (n.ox || n.mc ? ' (단답 ' + n.sa + ' · OX ' + n.ox + ' · 4지선다 ' + n.mc + ')' : '');
      onChange(total);
    }

    /* 저장 직전 확인 — 문제가 있으면 그 카드를 빨갛게 하고 { cards:null, error } */
    function getCards() {
      var out = [];
      [].forEach.call(list.children, function (r) { r.classList.remove('bad'); });
      for (var i = 0; i < list.children.length; i++) {
        var r = list.children[i];
        if (isBlank(r)) continue;
        var t = r.dataset.t, q = str(r.querySelector('.mm-q').value), card = null, err = '';
        if (!q) err = '문제를 써 주세요';
        else if (t === 'ox') {
          if (!r.dataset.ox) err = 'O인지 X인지 정답을 골라 주세요';
          else card = { t: 'ox', q: q, a: r.dataset.ox };
        } else if (t === 'mc') {
          var ch = [].map.call(r.querySelectorAll('.mm-c'), function (x) { return str(x.value); });
          if (ch.some(function (x) { return !x; })) err = '보기 네 칸을 모두 채워 주세요';
          else if (r.dataset.mc === '') err = '정답인 보기 번호(①~④)를 눌러 주세요';
          else card = { t: 'mc', q: q, c: ch, a: String(Number(r.dataset.mc) + 1) };
        } else card = { q: q, a: str(r.querySelector('.mm-a').value) };
        if (err) {
          r.classList.add('bad');
          r.querySelector('.mm-err').textContent = '⚠️ ' + err;
          r.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return { cards: null, error: (i + 1) + '번 카드: ' + err };
        }
        out.push(card);
      }
      if (!out.length) return { cards: null, error: '카드를 한 장 이상 만들어 주세요' };
      if (out.length > L.cards) return { cards: null, error: '한 묶음은 ' + L.cards + '장까지예요. 나눠서 올려 주세요' };
      return { cards: out, error: '' };
    }

    function setBulkKind(k) {
      bulkKind = k;
      [].forEach.call(root.querySelectorAll('.mm-btypes button'), function (b) { b.classList.toggle('on', b.dataset.k === k); });
      bhelp.innerHTML = BULK_HELP[k];
      btext.placeholder = k === 'mc' ? '엑셀·한글 표에서 여섯 칸을 복사해 여기에 붙여 넣으세요'
        : k === 'ox' ? '물은 100℃에서 끓는다. = O\n소금은 설탕보다 먼저 녹는다. = X'
        : 'photosynthesis = 광합성\nNa = 나트륨';
    }
    function importBulk() {
      var cards = parseBulk(btext.value, bulkKind);
      if (!cards.length) { bmsg.textContent = ''; return; }
      if (list.children.length === 1 && isBlank(list.children[0])) list.innerHTML = '';   // 빈 첫 칸은 대신 채움
      cards.forEach(function (c) { addCard(c, false, true); });
      renumber(); refresh();
      btext.value = '';
      // 정답을 못 읽은 카드는 비워 둡니다 — 저장할 때 그 카드가 빨갛게 표시됩니다
      bmsg.textContent = '✅ ' + cards.length + '장을 넣었어요' + (bulkKind === 'sa' ? '' : ' — 정답이 비어 있으면 저장할 때 알려 드려요');
    }

    root.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b || !root.contains(b)) return;
      var row = b.closest('.mm-card');
      if (b.classList.contains('mm-add')) { addCard({ t: defKind }, true); return; }
      if (b.classList.contains('mm-btog')) {
        bulk.classList.toggle('on');
        if (bulk.classList.contains('on')) { setBulkKind(bulkKind); bmsg.textContent = ''; btext.focus(); }
        return;
      }
      if (b.classList.contains('mm-bgo')) { importBulk(); return; }
      if (b.closest('.mm-btypes')) { setBulkKind(b.dataset.k); return; }
      if (!row) return;
      if (b.closest('.mm-types')) { defKind = b.dataset.k; setKind(row, b.dataset.k); refresh(); return; }
      if (b.closest('.mm-oxb')) { setOx(row, row.dataset.ox === b.dataset.v ? '' : b.dataset.v); row.classList.remove('bad'); refresh(); return; }
      if (b.classList.contains('mm-cn')) {
        var i = Number(b.dataset.i);
        setMc(row, row.dataset.mc === String(i) ? -1 : i); row.classList.remove('bad'); refresh(); return;
      }
      if (b.classList.contains('mm-del')) {
        if (!isBlank(row) && !confirm('이 카드를 지울까요?')) return;
        row.remove();
        if (!list.children.length) addCard({ t: defKind }, false);
        renumber(); refresh();
      }
    });
    root.addEventListener('input', function (e) {
      var row = e.target.closest('.mm-card');
      if (row) row.classList.remove('bad');
      refresh();
    });
    /* 답칸·마지막 보기에서 Enter → 다음 카드 (마지막 카드면 새 카드) */
    root.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' || e.isComposing) return;
      var t = e.target, row = t.closest && t.closest('.mm-card');
      if (!row) return;
      var cs = row.querySelectorAll('.mm-c');
      if (!(t.classList.contains('mm-a') || (cs.length && t === cs[cs.length - 1]))) return;
      e.preventDefault();
      var next = row.nextElementSibling;
      if (next) next.querySelector('.mm-q').focus(); else addCard({ t: defKind }, true);
    });

    function setCards(cards) {
      list.innerHTML = '';
      (Array.isArray(cards) ? cards : []).forEach(function (c) { addCard(c, false, true); });
      if (!list.children.length) addCard({ t: defKind }, false, true);
      renumber(); refresh();
    }
    function clear() {
      list.innerHTML = '';
      btext.value = ''; bmsg.textContent = ''; bulk.classList.remove('on');
      addCard({ t: defKind }, false);
    }
    clear();
    setBulkKind('sa');
    return { getCards: getCards, setCards: setCards, clear: clear };
  }

  window.MemoCards = {
    KIND: KIND, CIRC: CIRC,
    normalize: normalize, answerText: answerText, brief: brief,
    parseBulk: parseBulk, editor: editor, esc: esc
  };
})();
