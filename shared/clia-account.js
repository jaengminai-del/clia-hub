/* clia-account.js — 내 계정 (2026-12-02 피드백, auth/)
   위 오른쪽 동그라미(.tb-avatar)를 누르면 작은 창: 이름 · 메일(= ID) · 역할 · 소속 · 팀 · 담당 법인 · 가입한 날 · 마지막 로그인
   + [비밀번호 바꾸기](/auth/?view=password — 지금 비밀번호 + 메일 인증 코드) · [로그아웃].
   프로필 사진: [사진 넣기 · 바꾸기 · 지우기] — 브라우저가 가운데를 256×256 으로 잘라 보낸다 (서버는 300KB · JPEG · PNG · WebP 만).
   [AI로 만들기] (OPENAI_API_KEY 가 있을 때만): 스타일 + 몇 단어 → 2장 → 하나 고르면 위와 같이 올린다 (auth/ai-avatar.js · 하루 한도).
   메일(= ID) · 이름 · 팀 · 소속 · 역할은 여기서 바꾸지 않는다 (관리자에게 — 계정 관리 화면). 모양은 clia-ui.css (.clia-acc*) 만.
   쓰는 곳: 허브(clia/clia-auth.js) · 계정 관리(accounts/). CliaAccount.mount(avatarEl, me, { lang, onLogout }) */
(function () {
  const TX = {
    en: { ai: 'Make one with AI', aiStyle: 'Style', aiWords: 'A few words (optional)', aiPh: 'e.g. cat, coffee, hiking', aiGo: 'Make 2 pictures', aiLeft: (n) => `${n} left today`, aiWait: 'Making your pictures… about 20 seconds', aiPick: 'Pick one to use', aiLimit: 'That is all for today. Try again tomorrow.', aiBlocked: 'That one cannot be drawn. Try other words.', aiErr: 'Could not make pictures. Try again.', st: { '3d': '3D character', watercolor: 'Watercolor', pixel: 'Pixel art', line: 'Line art', clay: 'Clay' }, photo: 'Change photo', photoAdd: 'Add photo', photoRm: 'Remove photo', photoBad: 'Use a JPEG, PNG or WebP image.', photoErr: 'Could not save the photo. Try again.', title: 'My account', role: 'Role', org: 'Corporation', team: 'Team', access: 'Corporation access', all: 'All corporations', since: 'Member since', last: 'Last sign-in', pw: 'Change password', out: 'Log out',
      note: 'To change your name, team, corporation or role, ask a CLIA admin.', hsad: 'HSAD', other: 'Production company' },
    ko: { ai: 'AI로 만들기', aiStyle: '스타일', aiWords: '몇 단어 (선택)', aiPh: '예: 고양이, 커피, 등산', aiGo: '2장 만들기', aiLeft: (n) => `오늘 ${n}번 남았어요`, aiWait: '그리는 중… 20초쯤 걸려요', aiPick: '쓸 그림을 골라 주세요', aiLimit: '오늘은 다 썼어요. 내일 다시 해 주세요.', aiBlocked: '그 말로는 그릴 수 없어요. 다른 말로 해 주세요.', aiErr: '그림을 만들지 못했어요. 다시 해 주세요.', st: { '3d': '3D 캐릭터', watercolor: '수채화', pixel: '픽셀 아트', line: '라인 아트', clay: '클레이' }, photo: '사진 바꾸기', photoAdd: '사진 넣기', photoRm: '사진 지우기', photoBad: 'JPEG · PNG · WebP 그림을 골라 주세요.', photoErr: '사진을 저장하지 못했어요. 다시 해 주세요.', title: '내 계정', role: '역할', org: '소속', team: '팀', access: '담당 법인', all: '모든 법인', since: '가입한 날', last: '마지막 로그인', pw: '비밀번호 바꾸기', out: '로그아웃',
      note: '이름 · 팀 · 소속 · 역할을 바꾸려면 CLIA 관리자에게 요청해 주세요.', hsad: 'HSAD', other: '외부 제작사' },
    th: { ai: 'สร้างด้วย AI', aiStyle: 'สไตล์', aiWords: 'คำสั้นๆ (ไม่บังคับ)', aiPh: 'เช่น แมว กาแฟ เดินป่า', aiGo: 'สร้าง 2 รูป', aiLeft: (n) => `เหลือ ${n} ครั้งวันนี้`, aiWait: 'กำลังสร้างรูป… ประมาณ 20 วินาที', aiPick: 'เลือกรูปที่จะใช้', aiLimit: 'วันนี้ใช้ครบแล้ว ลองใหม่พรุ่งนี้', aiBlocked: 'สร้างรูปจากคำนี้ไม่ได้ ลองคำอื่น', aiErr: 'สร้างรูปไม่ได้ ลองอีกครั้ง', st: { '3d': 'ตัวละคร 3D', watercolor: 'สีน้ำ', pixel: 'พิกเซลอาร์ต', line: 'ลายเส้น', clay: 'ดินปั้น' }, photo: 'เปลี่ยนรูป', photoAdd: 'เพิ่มรูป', photoRm: 'ลบรูป', photoBad: 'ใช้รูป JPEG, PNG หรือ WebP', photoErr: 'บันทึกรูปไม่ได้ ลองอีกครั้ง', title: 'บัญชีของฉัน', role: 'บทบาท', org: 'บริษัท', team: 'ทีม', access: 'บริษัทที่ดูแล', all: 'ทุกบริษัท', since: 'เป็นสมาชิกตั้งแต่', last: 'เข้าสู่ระบบล่าสุด', pw: 'เปลี่ยนรหัสผ่าน', out: 'ออกจากระบบ',
      note: 'หากต้องการเปลี่ยนชื่อ ทีม บริษัท หรือบทบาท โปรดติดต่อผู้ดูแล CLIA', hsad: 'HSAD', other: 'บริษัทผลิตงาน' },
    de: { ai: 'Mit KI erstellen', aiStyle: 'Stil', aiWords: 'Ein paar Wörter (optional)', aiPh: 'z. B. Katze, Kaffee, Wandern', aiGo: '2 Bilder erstellen', aiLeft: (n) => `Heute noch ${n}`, aiWait: 'Bilder werden erstellt … etwa 20 Sekunden', aiPick: 'Eines auswählen', aiLimit: 'Für heute aufgebraucht. Morgen wieder.', aiBlocked: 'Das lässt sich nicht zeichnen. Andere Wörter versuchen.', aiErr: 'Bilder konnten nicht erstellt werden. Bitte erneut versuchen.', st: { '3d': '3D-Figur', watercolor: 'Aquarell', pixel: 'Pixel-Art', line: 'Strichzeichnung', clay: 'Knete' }, photo: 'Foto ändern', photoAdd: 'Foto hinzufügen', photoRm: 'Foto entfernen', photoBad: 'Bitte ein JPEG-, PNG- oder WebP-Bild wählen.', photoErr: 'Foto konnte nicht gespeichert werden. Bitte erneut versuchen.', title: 'Mein Konto', role: 'Rolle', org: 'Gesellschaft', team: 'Team', access: 'Zugriff auf Gesellschaften', all: 'Alle Gesellschaften', since: 'Mitglied seit', last: 'Letzte Anmeldung', pw: 'Passwort ändern', out: 'Abmelden',
      note: 'Um Name, Team, Gesellschaft oder Rolle zu ändern, wenden Sie sich an einen CLIA-Admin.', hsad: 'HSAD', other: 'Produktionsfirma' },
    ar: { ai: 'إنشاء بالذكاء الاصطناعي', aiStyle: 'النمط', aiWords: 'بضع كلمات (اختياري)', aiPh: 'مثل: قطة، قهوة، مشي', aiGo: 'إنشاء صورتين', aiLeft: (n) => `متبقٍ اليوم: ${n}`, aiWait: 'جارٍ إنشاء الصور… نحو 20 ثانية', aiPick: 'اختر صورة', aiLimit: 'انتهت محاولات اليوم. حاول غدًا.', aiBlocked: 'لا يمكن رسم ذلك. جرّب كلمات أخرى.', aiErr: 'تعذّر إنشاء الصور. حاول مرة أخرى.', st: { '3d': 'شخصية ثلاثية الأبعاد', watercolor: 'ألوان مائية', pixel: 'فن البكسل', line: 'رسم خطي', clay: 'صلصال' }, photo: 'تغيير الصورة', photoAdd: 'إضافة صورة', photoRm: 'إزالة الصورة', photoBad: 'استخدم صورة JPEG أو PNG أو WebP.', photoErr: 'تعذّر حفظ الصورة. حاول مرة أخرى.', title: 'حسابي', role: 'الدور', org: 'الشركة', team: 'الفريق', access: 'الشركات التابعة', all: 'كل الشركات التابعة', since: 'عضو منذ', last: 'آخر دخول', pw: 'تغيير كلمة المرور', out: 'تسجيل الخروج',
      note: 'لتغيير الاسم أو الفريق أو الشركة أو الدور، تواصل مع مسؤول CLIA.', hsad: 'HSAD', other: 'شركة إنتاج' },
  };
  const ROLE = { en: { admin: 'Admin (HSAD HQ)', operator: 'Operator', approver: 'Approver (corporation)', channel: 'Channel', viewer: 'Viewer (LGE HQ)' }, ko: { admin: '관리자 (HSAD HQ)', operator: '운영', approver: '승인자 (법인)', channel: '채널', viewer: '보기 (LGE HQ)' },
    th: { admin: 'ผู้ดูแล (HSAD HQ)', operator: 'ผู้ปฏิบัติงาน', approver: 'ผู้อนุมัติ (บริษัท)', channel: 'ช่องทาง', viewer: 'ผู้ดู (LGE HQ)' }, de: { admin: 'Admin (HSAD HQ)', operator: 'Betrieb', approver: 'Freigabe (Unternehmen)', channel: 'Kanal', viewer: 'Lesen (LGE HQ)' },
    ar: { admin: 'مسؤول (HSAD HQ)', operator: 'تشغيل', approver: 'معتمِد (الشركة)', channel: 'القناة', viewer: 'مشاهد (LGE HQ)' } };   // auth/roles.js ROLE_LABEL 과 같은 말
  const ALL = ['admin', 'viewer'];
  const CORPS = { uk: ['🇬🇧', 'United Kingdom'], de: ['🇩🇪', 'Germany'], th: ['🇹🇭', 'Thailand'], sg: ['🇸🇬', 'Singapore'], sa: ['🇸🇦', 'Saudi Arabia'] };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const initials = (u) => { const n = (u.firstName && u.lastName) ? u.firstName[0] + u.lastName[0] : (u.name || u.email || '').replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2); return n.toUpperCase() || '?'; };

  const face = (u) => (u.avatar ? `<img src="${esc(u.avatar)}" alt="">` : esc(initials(u)));
  // 사진: 가운데 정사각형 → 256×256 WebP (안 되는 브라우저는 JPEG)
  async function shrink(file) {
    const bmp = await createImageBitmap(file), s = Math.min(bmp.width, bmp.height), c = document.createElement('canvas');
    c.width = c.height = 256; c.getContext('2d').drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, 256, 256);
    let b = await new Promise((r) => c.toBlob(r, 'image/webp', 0.86));
    if (!b || b.type !== 'image/webp') b = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.86));
    return b;
  }
  function mount(av, me, opt = {}) {
    const u = me && me.user;
    if (!av || !u || u.status !== 'active') return;
    const L = TX[opt.lang] ? opt.lang : 'en', t = TX[L], R = ROLE[L];
    av.innerHTML = face(u); av.title = `${u.name || u.email} · ${t.title}`;
    av.setAttribute('role', 'button'); av.tabIndex = 0; av.setAttribute('aria-haspopup', 'dialog'); av.setAttribute('aria-expanded', 'false'); av.setAttribute('aria-label', t.title);
    let w = av.closest('.clia-acc');
    if (!w) { w = document.createElement('span'); w.className = 'clia-acc'; av.before(w); w.appendChild(av); }
    const old = w.querySelector('.clia-acc-pop'); if (old) old.remove();
    const ai = (me && me.aiAvatar) || { on: false, left: 0, styles: [] };
    const fmt = new Intl.DateTimeFormat(L, { year: 'numeric', month: 'short', day: 'numeric' });
    const org = u.corporation === 'other' ? (u.company || t.other) : u.corporation === 'hsad' ? t.hsad : CORPS[u.corporation] ? CORPS[u.corporation].join(' ') : '—';
    const access = ALL.includes(u.role) ? t.all : (u.corps || []).map((c) => (CORPS[c] ? CORPS[c][0] + ' ' + CORPS[c][1] : c)).join(', ') || '—';
    const rows = [[t.role, R[u.role] || u.role || '—'], [t.org, org], [t.team, u.team || '—'], [t.access, access], [t.since, u.createdAt ? fmt.format(new Date(u.createdAt)) : '—'], [t.last, u.lastLoginAt ? fmt.format(new Date(u.lastLoginAt)) : '—']];
    const pop = document.createElement('div');
    pop.className = 'clia-acc-pop'; pop.id = 'cliaAccPop'; pop.hidden = true; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', t.title);
    pop.innerHTML = `<div class="clia-acc-hd"><span class="clia-acc-av" aria-hidden="true">${face(u)}</span><div><b>${esc(u.name || u.email)}</b><span>${esc(u.email)}</span>`
      + `<span class="clia-acc-photo"><button class="clia-link" type="button" id="cliaAccPh">${esc(u.avatar ? t.photo : t.photoAdd)}</button>${u.avatar ? `<button class="clia-link" type="button" id="cliaAccPhRm">${esc(t.photoRm)}</button>` : ''}${ai.on ? `<button class="clia-link" type="button" id="cliaAccAi" aria-expanded="false">${esc(t.ai)}</button>` : ''}`
      + `<input type="file" id="cliaAccFile" accept="image/jpeg,image/png,image/webp" hidden></span></div></div><p class="clia-err" id="cliaAccErr" role="alert" hidden></p>`
      + (ai.on ? `<div class="clia-acc-ai" id="cliaAccAiBox" hidden><div class="clia-field"><label for="cliaAiSt">${esc(t.aiStyle)}</label><select class="clia-input clia-select" id="cliaAiSt">${(ai.styles || []).map((k) => `<option value="${esc(k)}">${esc(t.st[k] || k)}</option>`).join('')}</select></div>`
        + `<div class="clia-field"><label for="cliaAiW">${esc(t.aiWords)}</label><input class="clia-input" id="cliaAiW" type="text" maxlength="40" autocomplete="off" placeholder="${esc(t.aiPh)}"></div>`
        + `<div class="clia-row"><button class="clia-btn primary" type="button" id="cliaAiGo"${ai.left ? '' : ' disabled'}>${esc(t.aiGo)}</button><span class="clia-acc-left" id="cliaAiLeft">${esc(t.aiLeft(ai.left))}</span></div>`
        + `<p class="clia-ok" id="cliaAiMsg" role="status" hidden></p><div class="clia-acc-picks" id="cliaAiPicks" hidden></div></div>` : '')
      + `<dl class="clia-kv">${rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>`
      + `<p class="clia-acc-note">${esc(t.note)}</p>`
      + `<div class="clia-acc-acts"><a class="clia-btn" id="cliaAccPw" href="/auth/?view=password&lang=${L}">${esc(t.pw)}</a><button class="clia-btn" type="button" id="cliaAccOut">${esc(t.out)}</button></div>`;
    w.appendChild(pop);
    // 화면 안에 들어오게 (동그라미가 오른쪽 끝이든 RTL 에서 가운데쯤이든): 열고 나서 재어 보고 옆으로 민다
    const fit = () => { pop.style.transform = ''; const r = pop.getBoundingClientRect(), m = 16; let dx = 0; if (r.right > innerWidth - m) dx = innerWidth - m - r.right; if (r.left + dx < m) dx = m - r.left; if (dx) pop.style.transform = `translateX(${Math.round(dx)}px)`; };
    const show = (on) => { pop.hidden = !on; av.setAttribute('aria-expanded', String(on)); if (on) { fit(); pop.querySelector('a,button').focus(); } };
    av.onclick = (e) => { e.stopPropagation(); show(pop.hidden); };
    av.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); show(pop.hidden); } };
    pop.addEventListener('click', (e) => e.stopPropagation());
    // 사진 넣기 · 바꾸기 · 지우기 → 다시 그리고 창은 연 채로
    const again = (user) => { mount(av, { ...me, user }, opt); const p = w.querySelector('.clia-acc-pop'); p.hidden = false; av.setAttribute('aria-expanded', 'true'); const f = p.querySelector('#cliaAccPh'); if (f) f.focus(); if (opt.onChange) opt.onChange(user); };
    const fail = (m) => { const e = pop.querySelector('#cliaAccErr'); e.textContent = m; e.hidden = false; };
    pop.querySelector('#cliaAccPh').onclick = () => pop.querySelector('#cliaAccFile').click();
    pop.querySelector('#cliaAccFile').onchange = async (e) => {
      const f = e.target.files && e.target.files[0]; if (!f) return;
      if (!/^image\/(jpeg|png|webp)$/.test(f.type)) return fail(t.photoBad);
      try {
        const b = await shrink(f);
        const r = await fetch('/api/v1/auth/avatar', { method: 'POST', headers: { 'Content-Type': b.type }, body: b });
        const d = await r.json().catch(() => ({})); if (!r.ok) return fail(d.code === 'bad_image' ? t.photoBad : t.photoErr);
        again(d.user);
      } catch (_) { fail(t.photoErr); }
    };
    // AI 로 만들기: 스타일 + 몇 단어 → 2장 (서버는 저장하지 않는다) → 고른 것을 256×256 으로 잘라 위와 같이 올린다
    const aiB = pop.querySelector('#cliaAccAi');
    if (aiB) {
      const box = pop.querySelector('#cliaAccAiBox'), msg = pop.querySelector('#cliaAiMsg'), picks = pop.querySelector('#cliaAiPicks'), go = pop.querySelector('#cliaAiGo');
      aiB.onclick = () => { box.hidden = !box.hidden; aiB.setAttribute('aria-expanded', String(!box.hidden)); if (!box.hidden) pop.querySelector('#cliaAiSt').focus(); };
      go.onclick = async () => {
        const e = pop.querySelector('#cliaAccErr'); e.hidden = true; picks.hidden = true; go.disabled = true; msg.className = 'clia-ok'; msg.textContent = t.aiWait; msg.hidden = false;
        try {
          const r = await fetch('/api/v1/auth/avatar/ai', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ style: pop.querySelector('#cliaAiSt').value, words: pop.querySelector('#cliaAiW').value }) });
          const d = await r.json().catch(() => ({}));
          if (typeof d.left === 'number') ai.left = d.left; else if (d.code === 'ai_limit') ai.left = 0;
          pop.querySelector('#cliaAiLeft').textContent = t.aiLeft(ai.left); go.disabled = !ai.left;
          if (!r.ok) { msg.hidden = true; return fail(d.code === 'ai_limit' ? t.aiLimit : d.code === 'ai_blocked' ? t.aiBlocked : t.aiErr); }
          msg.textContent = t.aiPick;
          picks.innerHTML = d.images.map((src, i) => `<button class="clia-acc-pick" type="button" data-i="${i}" aria-label="${esc(t.aiPick)} ${i + 1}"><img src="${src}" alt=""></button>`).join(''); picks.hidden = false;
          picks.querySelectorAll('[data-i]').forEach((pb) => { pb.onclick = async () => {
            picks.querySelectorAll('button').forEach((x) => { x.disabled = true; });
            try {
              const b = await shrink(await (await fetch(d.images[+pb.dataset.i])).blob());
              const u2 = await fetch('/api/v1/auth/avatar', { method: 'POST', headers: { 'Content-Type': b.type }, body: b });
              const j = await u2.json().catch(() => ({})); if (!u2.ok) { picks.querySelectorAll('button').forEach((x) => { x.disabled = false; }); return fail(t.photoErr); }
              me = { ...me, aiAvatar: ai }; again(j.user);
            } catch (_) { picks.querySelectorAll('button').forEach((x) => { x.disabled = false; }); fail(t.photoErr); }
          }; });
        } catch (_) { msg.hidden = true; go.disabled = !ai.left; fail(t.aiErr); }
      };
    }
    const rm = pop.querySelector('#cliaAccPhRm');
    if (rm) rm.onclick = async () => { try { const r = await fetch('/api/v1/auth/avatar', { method: 'DELETE' }); const d = await r.json(); if (!r.ok) return fail(t.photoErr); again(d.user); } catch (_) { fail(t.photoErr); } };
    pop.querySelector('#cliaAccOut').onclick = async () => {
      show(false);
      if (opt.onLogout) return opt.onLogout();
      try { await fetch('/api/v1/auth/logout', { method: 'POST' }); } catch (_) {}
      location.href = '/clia/';
    };
    if (!window.__cliaAccDoc) {   // 밖을 누르거나 Esc → 닫기 (한 번만 건다)
      window.__cliaAccDoc = 1;
      document.addEventListener('click', () => { const p = document.getElementById('cliaAccPop'); if (p && !p.hidden) { p.hidden = true; const a = p.parentNode.querySelector('.tb-avatar'); if (a) a.setAttribute('aria-expanded', 'false'); } });
      document.addEventListener('keydown', (e) => { const p = document.getElementById('cliaAccPop'); if (e.key === 'Escape' && p && !p.hidden) { p.hidden = true; const a = p.parentNode.querySelector('.tb-avatar'); if (a) { a.setAttribute('aria-expanded', 'false'); a.focus(); } } });
    }
  }
  // 로그아웃한 뒤: 창을 없애고 동그라미는 원래대로
  function unmount(av) {
    if (!av) return;
    const w = av.closest('.clia-acc'), p = w && w.querySelector('.clia-acc-pop'); if (p) p.remove();
    av.onclick = null; av.onkeydown = null; ['role', 'tabindex', 'aria-haspopup', 'aria-expanded', 'aria-label'].forEach((k) => av.removeAttribute(k));
  }
  window.CliaAccount = { mount, unmount };
})();
