// 접속 정보. 키는 공개해도 되는 anon 키이고, 표는 setup.sql 이 모두 잠가 둔다.
(() => {
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  window.DBB = local
    ? { url: location.origin, key: 'local' } // 내 컴퓨터 시험용 서버
    : {
        url: 'https://hmzklbrksfdhzsgwzfyg.supabase.co',
        key: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhtemtsYnJrc2ZkaHpzZ3d6ZnlnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzk1MTY4NDcsImV4cCI6MjA5NTA5Mjg0N30.LuTEeJyu-mtkNzUTNaA8IigmdtWPWXS2ucVgXDeevPA',
      };
  // 학교 안에서 기기끼리 바로 연결할 때 주소를 찾는 데만 쓴다
  window.DBB.ice = local ? [] : [{ urls: 'stun:stun.cloudflare.com:3478' }];
})();
