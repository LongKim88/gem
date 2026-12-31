/* =========================================================================
   JEM 관리자 SPA
   - 내 상품(등록·수정·삭제) · 카테고리 · 내 정보 · 비밀번호
   ========================================================================= */
(function () {
  "use strict";

  const root = document.getElementById("admin");
  const state = {
    me: null,
    cats: [],
    catMap: {},
    tab: "products",           // products | cats | profile | password
    editing: null,             // 수정 중인 상품 id (null = 신규 등록)
    blocks: [],                // 상세 블록 [{image,text}]
  };

  /* ---------- 유틸 ---------- */

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function icon(cat) { return (state.catMap[cat] && state.catMap[cat].icon) || "🛍️"; }
  function catName(cat) { return (state.catMap[cat] && state.catMap[cat].name) || cat || ""; }
  /* 카테고리의 subcats/brands 에서 id → 표시 이름 */
  function optName(cat, key, id) {
    const c = state.catMap[cat];
    const o = c && (c[key] || []).find((x) => x.id === id);
    return o ? o.name : id || "";
  }
  /* 상품을 걸 수 있는 카테고리 (구매대행처럼 상담만 하는 칸은 제외) */
  function catalogCats() {
    return state.cats.filter((c) => c.mode === "direct" && !c.consult);
  }
  function ph(iconStr) { return `<div class="ph">${esc(iconStr)}</div>`; }
  function imgOr(url, iconStr, alt) {
    if (url && String(url).trim())
      return `<img src="${esc(url)}" alt="${esc(alt || "")}" loading="lazy" decoding="async" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'ph',textContent:'${esc(iconStr)}'}))" />`;
    return ph(iconStr);
  }

  async function jget(url) {
    const r = await fetch(url, { headers: { Accept: "application/json" } });
    const d = await r.json().catch(() => null);
    if (!r.ok) throw Object.assign(new Error((d && d.error) || "오류 " + r.status), { code: d && d.code });
    return d;
  }
  async function jsend(url, method, body) {
    const r = await fetch(url, {
      method, headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body || {}),
    });
    const d = await r.json().catch(() => null);
    if (!r.ok) throw Object.assign(new Error((d && d.error) || "오류 " + r.status), { code: d && d.code });
    return d;
  }
  async function jform(url, formData, method) {
    const r = await fetch(url, { method: method || "POST", body: formData });
    const d = await r.json().catch(() => null);
    if (!r.ok) throw Object.assign(new Error((d && d.error) || "오류 " + r.status), { code: d && d.code });
    return d;
  }

  function toast(msg, isErr) {
    let t = document.getElementById("toast");
    if (!t) { t = document.createElement("div"); t.id = "toast"; document.body.appendChild(t); }
    t.textContent = msg;
    t.className = "toast show" + (isErr ? " err" : "");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { t.className = "toast" + (isErr ? " err" : ""); }, 2400);
  }

  /* ---------- 부트 ---------- */
  async function refreshCats() {
    state.cats = await jget("/api/categories");
    state.catMap = {};
    state.cats.forEach((c) => (state.catMap[c.id] = c));
  }
  async function boot() {
    try { await refreshCats(); } catch (e) {}
    try { state.me = await jget("/api/auth/me"); } catch (e) { state.me = null; }
    render();
  }

  function render() {
    if (!state.me) return renderLogin();
    /* 유통(본사) 기능을 뺐으므로 본사 계정으로는 할 일이 없다 */
    if (state.me.role === "platform") return renderWrongAccount();
    return renderShop();
  }

  function renderWrongAccount() {
    root.innerHTML = `
      <div class="login-wrap"><div class="login-card">
        <h1>상품 등록 계정으로 로그인해 주세요</h1>
        <div class="sub">이 계정(${esc(state.me.username)})은 상품 등록용이 아닙니다.</div>
        <button class="btn-primary" id="btn-relogin">다시 로그인</button>
      </div></div>`;
    document.getElementById("btn-relogin").onclick = logout;
  }

  /* =====================================================================
     로그인
     ===================================================================== */
  function renderLogin() {
    root.innerHTML = `
      <div class="login-wrap">
        <div class="brand"><span class="logo">B</span>베플리카</div>
        <div class="sub">관리자 로그인</div>
        <div class="login-card">
          <h2>로그인</h2>
          <div class="field">
            <label>아이디</label>
            <input id="lg-user" type="text" autocomplete="username" placeholder="발급받은 아이디" />
          </div>
          <div class="field">
            <label>비밀번호</label>
            <input id="lg-pw" type="password" autocomplete="current-password" placeholder="비밀번호" />
          </div>
          <button class="btn-primary" id="lg-btn">로그인</button>
          <div class="err-msg" id="lg-err"></div>
        </div>
      </div>`;
    const btn = document.getElementById("lg-btn");
    const user = document.getElementById("lg-user");
    const pw = document.getElementById("lg-pw");
    const err = document.getElementById("lg-err");
    async function doLogin() {
      err.textContent = "";
      btn.disabled = true;
      try {
        state.me = await jsend("/api/auth/login", "POST", { username: user.value, password: pw.value });
        state.tab = "products";
        render();
      } catch (e) { err.textContent = e.message; btn.disabled = false; }
    }
    btn.onclick = doLogin;
    pw.addEventListener("keydown", (e) => { if (e.key === "Enter") doLogin(); });
    user.focus();
  }

  async function logout() {
    try { await jsend("/api/auth/logout", "POST", {}); } catch (e) {}
    state.me = null; render();
  }

  /* =====================================================================
     가게 관리자 셸
     ===================================================================== */
  function shell(contentHtml, tabs, activeTab) {
    const navBtns = tabs.map((t) =>
      `<button data-tab="${t.id}" class="nav-item ${t.id === activeTab ? "on" : ""}">
         <span class="ic">${t.icon}</span><span class="lb">${t.label}</span>
       </button>`).join("");
    const roleInfo = state.me.role === "platform"
      ? '<span class="role-pill">본사</span>'
      : ` · ${esc(catName(state.me.category))}`;
    root.innerHTML = `
      <div class="admin-shell">
        <header class="a-topbar">
          <span class="logo">B</span>
          <span class="brand-name">베플리카 <b>Admin</b></span>
          <span class="spacer"></span>
          <div class="who">
            <b>${esc(state.me.name)}</b>
            <small>${esc(state.me.username)}${roleInfo}</small>
          </div>
          <button class="logout" id="btn-logout">로그아웃</button>
        </header>
        <div class="a-body">
          <nav class="a-sidebar">${navBtns}</nav>
          <main class="a-content" id="a-content">${contentHtml}</main>
        </div>
      </div>`;
    document.getElementById("btn-logout").onclick = logout;
    root.querySelectorAll(".a-sidebar button").forEach((b) => {
      b.onclick = () => onTab(b.getAttribute("data-tab"));
    });
  }

  const PW_TAB = { id: "password", icon: "🔑", label: "비밀번호" };
  const CAT_TAB = { id: "cats", icon: "🗂️", label: "카테고리" };
  const TABS = [
    { id: "products", icon: "📦", label: "내 상품" },
    CAT_TAB,
    { id: "profile", icon: "⚙️", label: "내 정보" },
    PW_TAB,
  ];

  function onTab(tab) { state.tab = tab; renderShop(); }

  function renderShop() {
    shell(`<div class="empty">불러오는 중…</div>`, TABS, state.tab);
    if (state.tab === "cats") loadCategories();
    else if (state.tab === "profile") loadProfile();
    else if (state.tab === "password") renderPassword();
    else loadProducts();
  }

  /* ---------- 내 상품 ---------- */
  async function loadProducts() {
    const c = document.getElementById("a-content");
    let data;
    try { data = await jget("/api/my/products"); }
    catch (e) { c.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
    const { products, count } = data;
    const edit = products.find((x) => x.id === state.editing) || null;
    if (state.editing && !edit) state.editing = null;   // 삭제된 상품을 수정 중이었으면 신규 모드로

    // 같은 자리끼리 묶여 오므로, 묶음의 처음·끝에서는 ▲▼ 를 잠근다
    const where = (p) => [p.category, p.brand, p.subcat].join("|");
    const list = products.length
      ? products.map((p, i) => {
        const place = [catName(p.category), optName(p.category, "brands", p.brand), optName(p.category, "subcats", p.subcat)]
          .filter(Boolean).join(" › ");
        const first = i === 0 || where(products[i - 1]) !== where(p);
        const last = i === products.length - 1 || where(products[i + 1]) !== where(p);
        return `
        <div class="p-item">
          <div class="p-order">
            <button class="icon-btn" data-action="move-product" data-dir="up" data-id="${p.id}" ${first ? "disabled" : ""} title="위로">▲</button>
            <button class="icon-btn" data-action="move-product" data-dir="down" data-id="${p.id}" ${last ? "disabled" : ""} title="아래로">▼</button>
          </div>
          <div class="p-thumb">${imgOr(p.thumb || p.image, icon(p.category || state.me.category), p.title)}</div>
          <div class="p-main">
            <div class="t">${esc(p.title)}</div>
            ${place ? `<div class="m">${esc(place)}</div>` : ""}
            <div class="m">${esc(p.description || "")}</div>
          </div>
          <div class="p-price">${esc(p.price || "문의")}</div>
          <button class="icon-btn" data-action="edit-product" data-id="${p.id}" title="수정">✏️</button>
          <button class="icon-btn" data-action="del-product" data-id="${p.id}" title="삭제">🗑️</button>
        </div>`;
      }).join("")
      : `<div class="empty" style="padding:24px 0">아직 등록한 상품이 없습니다.</div>`;

    const countCard = `<div class="card">
      <div class="limit-note">여기 올린 상품이 <b>고객 화면에 바로 노출</b>됩니다. (현재 ${count}개)</div>
    </div>`;

    // 상품이 걸릴 위치(카테고리 › 브랜드 › 하위분류) — 고객 화면도 이 순서로 보입니다
    const placeFields = `<div class="row-2">
          <div class="field">
            <label>카테고리 *</label>
            <select name="category" id="up-cat">
              ${catalogCats().map((x) => `<option value="${esc(x.id)}">${esc(x.name)}${x.hidden ? " (숨김)" : ""}</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <label>브랜드 *</label>
            <select name="brand" id="up-brand"></select>
          </div>
        </div>
        <div class="field">
          <label>하위분류 * — 고르거나, 새 이름을 그대로 입력하면 새로 만들어집니다</label>
          <input name="subcat" type="text" list="subs" placeholder="예: 의류, 용품, 신발" autocomplete="off" />
          <datalist id="subs"></datalist>
        </div>`;

    c.innerHTML = `
      ${countCard}

      <div class="card">
        <h2 class="sec">${edit ? "✏️ 상품 수정" : "＋ 상품 등록"}</h2>
        <form id="up-form">
          <div class="field">
            <label>상품명 *</label>
            <input name="title" type="text" placeholder="예: 오버핏 니트 가디건" />
          </div>
          ${placeFields}
          <div class="field">
            <label>가격</label>
            <input name="price" type="text" placeholder="예: 38,000원 / 문의" />
          </div>
          <div class="field">
            <label>설명 (선택)</label>
            <input name="description" type="text" placeholder="예: 가을 신상 · 4color" />
          </div>
          <div class="field">
            <label>상세 내용 (선택) — 이미지 + 설명을 순서대로 쌓습니다</label>
            <div id="blk-list" class="blk-list"></div>
            <button type="button" class="btn-ghost" id="blk-add">＋ 블록 추가</button>
          </div>
          <div class="field">
            <label>대표 사진 ${edit ? "(바꿀 때만 선택 — 비워두면 기존 사진 유지)" : "(선택)"}</label>
            <input name="image" type="file" accept="image/*" />
          </div>
          <button class="btn-primary" type="submit">${edit ? "수정 저장" : "상품 등록"}</button>
          ${edit ? `<button class="btn-ghost" type="button" id="up-cancel">취소</button>` : ""}
          <div class="err-msg" id="up-err"></div>
        </form>
      </div>

      <div class="card">
        <h2 class="sec">내가 등록한 상품 (${count})</h2>
        ${list}
      </div>`;

    // 카테고리를 고르면 그에 속한 브랜드·하위분류만 남긴다
    const catSel = document.getElementById("up-cat");
    function fillPlace() {
      const cat = state.catMap[catSel.value] || {};
      const brands = cat.brands || [];
      document.getElementById("up-brand").innerHTML =
        (brands.length ? "" : `<option value="">선택 안 함</option>`) +
        brands.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join("");
      document.getElementById("subs").innerHTML =
        (cat.subcats || []).map((x) => `<option value="${esc(x.name)}"></option>`).join("");
    }
    if (catSel) { fillPlace(); catSel.onchange = fillPlace; }

    mountBlocks(edit);

    // 수정 모드: 기존 값으로 폼을 채운다 (하위분류·브랜드는 fillPlace 뒤여야 선택됨)
    const form = document.getElementById("up-form");
    if (edit) {
      form.title.value = edit.title || "";
      form.price.value = edit.price || "";
      form.description.value = edit.description || "";
      if (catSel && edit.category) { catSel.value = edit.category; fillPlace(); }
      if (form.brand) form.brand.value = edit.brand || "";
      if (form.subcat) form.subcat.value = optName(edit.category, "subcats", edit.subcat);
      document.getElementById("up-cancel").onclick = () => { state.editing = null; loadProducts(); };
      form.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    c.querySelectorAll('[data-action="edit-product"]').forEach((b) => {
      b.onclick = () => { state.editing = Number(b.getAttribute("data-id")); loadProducts(); };
    });

    // 진열 순서 — 같은 자리 안에서 위/아래로 한 칸
    c.querySelectorAll('[data-action="move-product"]').forEach((b) => {
      b.onclick = async () => {
        try {
          await jsend("/api/my/products/" + b.getAttribute("data-id") + "/move", "POST", { dir: b.getAttribute("data-dir") });
          loadProducts();
        } catch (e) { toast(e.message, true); }
      };
    });

    // 삭제
    c.querySelectorAll('[data-action="del-product"]').forEach((b) => {
      b.onclick = async () => {
        if (!confirm("이 상품을 삭제할까요?")) return;
        try {
          await fetch("/api/my/products/" + b.getAttribute("data-id"), { method: "DELETE" })
            .then((r) => { if (!r.ok) throw new Error("삭제 실패"); });
          toast("삭제되었습니다");
          loadProducts();
        } catch (e) { toast(e.message, true); }
      };
    });

    // 등록 / 수정 저장
    if (form) {
      form.onsubmit = async (e) => {
        e.preventDefault();
        const errEl = document.getElementById("up-err");
        errEl.textContent = "";
        const fd = new FormData(form);
        if (!String(fd.get("title") || "").trim()) { errEl.textContent = "상품명을 입력하세요."; return; }
        if (!String(fd.get("subcat") || "").trim()) {
          errEl.textContent = "하위분류를 고르거나 새로 입력하세요."; return;
        }
        fd.set("detail", JSON.stringify(state.blocks));
        const btn = form.querySelector('button[type="submit"]');
        btn.disabled = true; btn.textContent = "저장 중…";
        try {
          if (edit) await jform("/api/my/products/" + edit.id, fd, "PATCH");
          else await jform("/api/my/products", fd);
          toast(edit ? "수정되었습니다 ✅" : "상품이 등록되었습니다 ✅");
          state.editing = null;
          try { await refreshCats(); } catch (e3) {}   // 새로 만든 하위분류를 목록에 반영
          loadProducts();
        } catch (e2) {
          errEl.textContent = e2.message;
          btn.disabled = false; btn.textContent = edit ? "수정 저장" : "상품 등록";
        }
      };
    }
  }

  /* ---------- 상세 블록 에디터 (이미지 + 설명 반복) ---------- */
  function mountBlocks(edit) {
    const list = document.getElementById("blk-list");
    if (!list) return;
    try { state.blocks = edit && edit.detail ? JSON.parse(edit.detail) : []; }
    catch (e) { state.blocks = []; }

    function draw() {
      list.innerHTML = state.blocks.map((b, i) => `
        <div class="blk" data-i="${i}">
          <div class="blk-head">
            <b>${i + 1}</b>
            <div class="blk-tools">
              <button type="button" class="icon-btn" data-blk="up" ${i === 0 ? "disabled" : ""} title="위로">↑</button>
              <button type="button" class="icon-btn" data-blk="down" ${i === state.blocks.length - 1 ? "disabled" : ""} title="아래로">↓</button>
              <button type="button" class="icon-btn" data-blk="del" title="삭제">🗑️</button>
            </div>
          </div>
          <div class="blk-drop${b.image ? " has" : ""}" data-blk="drop">
            ${b.image
              ? `<img src="${esc(b.image)}" alt="" /><span class="blk-swap">클릭 또는 드래그해서 교체</span>`
              : `<span>이미지를 여기로 끌어다 놓거나 클릭해서 선택</span>`}
          </div>
          <textarea data-blk="text" rows="3" placeholder="이 이미지에 대한 설명">${esc(b.text || "")}</textarea>
        </div>`).join("")
        || `<div class="blk-empty">＋ 블록 추가를 눌러 이미지와 설명을 쌓으세요.</div>`;
      wire();
    }

    async function upload(file, i) {
      if (!file || !/^image\//.test(file.type)) { toast("이미지 파일만 올릴 수 있습니다.", true); return; }
      const drop = list.querySelector(`.blk[data-i="${i}"] [data-blk="drop"]`);
      if (drop) drop.innerHTML = `<span>올리는 중…</span>`;
      const fd = new FormData();
      fd.append("image", file);
      try {
        const r = await jform("/api/my/upload", fd);
        state.blocks[i].image = r.image;
      } catch (e) { toast(e.message, true); }
      draw();
    }

    function wire() {
      list.querySelectorAll(".blk").forEach((el) => {
        const i = Number(el.getAttribute("data-i"));
        el.querySelector('[data-blk="text"]').oninput = (e) => { state.blocks[i].text = e.target.value; };
        el.querySelector('[data-blk="del"]').onclick = () => { state.blocks.splice(i, 1); draw(); };
        const up = el.querySelector('[data-blk="up"]');
        const down = el.querySelector('[data-blk="down"]');
        up.onclick = () => { state.blocks.splice(i - 1, 0, state.blocks.splice(i, 1)[0]); draw(); };
        down.onclick = () => { state.blocks.splice(i + 1, 0, state.blocks.splice(i, 1)[0]); draw(); };

        const drop = el.querySelector('[data-blk="drop"]');
        drop.onclick = () => {
          const f = document.createElement("input");
          f.type = "file"; f.accept = "image/*";
          f.onchange = () => upload(f.files[0], i);
          f.click();
        };
        drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
        drop.ondragleave = () => drop.classList.remove("over");
        drop.ondrop = (e) => {
          e.preventDefault(); drop.classList.remove("over");
          upload(e.dataTransfer.files[0], i);
        };
      });
    }

    document.getElementById("blk-add").onclick = () => { state.blocks.push({ image: "", text: "" }); draw(); };
    draw();
  }

  /* ---------- 비밀번호 변경 (모든 역할 공통) ---------- */
  function renderPassword() {
    const c = document.getElementById("a-content");
    c.innerHTML = `
      <div class="card">
        <h2 class="sec">🔑 비밀번호 변경</h2>
        <form id="pw-form">
          <div class="field">
            <label>현재 비밀번호</label>
            <input name="current" type="password" autocomplete="current-password" />
          </div>
          <div class="field">
            <label>새 비밀번호 (8자 이상)</label>
            <input name="next" type="password" autocomplete="new-password" />
          </div>
          <div class="field">
            <label>새 비밀번호 확인</label>
            <input name="confirm" type="password" autocomplete="new-password" />
          </div>
          <button class="btn-primary" type="submit">변경</button>
          <div class="err-msg" id="pw-err"></div>
        </form>
      </div>`;

    const form = document.getElementById("pw-form");
    form.onsubmit = async (e) => {
      e.preventDefault();
      const errEl = document.getElementById("pw-err");
      errEl.textContent = "";
      const fd = new FormData(form);
      const next = String(fd.get("next") || "");
      if (next.length < 8) { errEl.textContent = "새 비밀번호는 8자 이상이어야 합니다."; return; }
      if (next !== String(fd.get("confirm") || "")) { errEl.textContent = "새 비밀번호가 서로 다릅니다."; return; }
      try {
        await jsend("/api/auth/password", "PATCH", { current: String(fd.get("current") || ""), next });
        toast("비밀번호가 변경되었습니다 ✅");
        form.reset();
      } catch (e2) { errEl.textContent = e2.message; }
    };
  }

  /* ---------- 내 정보 (프로필 수정) ---------- */
  async function loadProfile() {
    const c = document.getElementById("a-content");
    let p;
    try { p = await jget("/api/my/profile"); }
    catch (e) { c.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }

    c.innerHTML = `
      <div class="card">
        <h2 class="sec">대표 이미지</h2>
        <div class="cover-row">
          <div class="cover-prev">${imgOr(p.image, icon(p.category), p.name)}</div>
          <div class="cover-actions">
            <label class="btn-ghost" for="cover-file">📷 커버 사진 변경</label>
            <input id="cover-file" type="file" accept="image/*" hidden />
            <div class="hint2">가게 상세 페이지 상단에 크게 노출됩니다. (업로드 시 자동 최적화)</div>
          </div>
        </div>
      </div>

      <div class="card">
        <h2 class="sec">가게 정보</h2>
        <div class="field">
          <label>카테고리</label>
          <input value="${esc(catName(p.category))}" disabled />
          <div class="hint2">카테고리는 본사(플랫폼)에서 관리합니다.</div>
        </div>
        <form id="prof-form">
          <div class="field"><label>가게명</label><input name="name" value="${esc(p.name)}" maxlength="60" /></div>
          <div class="field"><label>한줄소개</label><input name="tagline" value="${esc(p.tagline || "")}" placeholder="예: 데일리 여성 캐주얼" /></div>
          <div class="field"><label>지역</label><input name="area" value="${esc(p.area || "")}" placeholder="예: 동대문 · 온라인" /></div>
          <div class="field"><label>소개</label><textarea name="intro" placeholder="가게 소개를 입력하세요">${esc(p.intro || "")}</textarea></div>
          <div class="row-2">
            <div class="field"><label>카카오 오픈채팅</label><input name="kakao" value="${esc(p.kakao || "")}" placeholder="https://open.kakao.com/..." /></div>
            <div class="field"><label>텔레그램</label><input name="telegram" value="${esc(p.telegram || "")}" placeholder="https://t.me/..." /></div>
          </div>
          <div class="field"><label>전화</label><input name="phone" value="${esc(p.phone || "")}" placeholder="예: 010-0000-0000" /></div>
          <div class="field"><label>매장 주소</label><input name="address" value="${esc(p.address || "")}" placeholder="예: 서울시 ..." /></div>
          <div class="field"><label>지도 링크</label><input name="mapUrl" value="${esc(p.mapUrl || "")}" placeholder="구글맵/네이버지도 URL" /></div>
          <button class="btn-primary" type="submit">저장</button>
          <div class="err-msg" id="prof-err"></div>
        </form>
      </div>`;

    // 커버 사진 업로드
    const cf = document.getElementById("cover-file");
    cf.onchange = async () => {
      if (!cf.files || !cf.files[0]) return;
      const fd = new FormData();
      fd.append("image", cf.files[0]);
      toast("커버 업로드 중…");
      try { await jform("/api/my/cover", fd); toast("커버 사진이 변경되었습니다 ✅"); loadProfile(); }
      catch (e) { toast(e.message, true); }
    };

    // 프로필 저장
    const form = document.getElementById("prof-form");
    form.onsubmit = async (e) => {
      e.preventDefault();
      const errEl = document.getElementById("prof-err");
      errEl.textContent = "";
      const body = Object.fromEntries(new FormData(form).entries());
      const btn = form.querySelector('button[type="submit"]');
      btn.disabled = true; btn.textContent = "저장 중…";
      try { await jsend("/api/my/profile", "PATCH", body); toast("프로필이 저장되었습니다 ✅"); }
      catch (e2) { errEl.textContent = e2.message; }
      btn.disabled = false; btn.textContent = "저장";
    };
  }

  /* =====================================================================
     카테고리 관리 — 대분류 / 하위분류 / 브랜드를 직접 만들고 고친다.
     이름은 입력 후 '이름 저장', 추가·삭제는 누르는 즉시 저장된다.
     ===================================================================== */
  function newCatId() { return "c" + Date.now().toString(36); }

  async function loadCategories() {
    const c = document.getElementById("a-content");
    let d;
    try { d = await jget("/api/admin/categories"); }
    catch (e) { c.innerHTML = `<div class="card"><div class="empty">${esc(e.message)}</div></div>`; return; }
    const tree = d.categories;
    const counts = d.counts || {};

    /* 저장 후엔 상품 등록 폼이 쓰는 목록도 새로 맞춘다 */
    async function save() {
      await jsend("/api/admin/categories", "PUT", { categories: tree });
      state.cats = tree;
      state.catMap = {};
      tree.forEach((x) => (state.catMap[x.id] = x));
    }
    async function saveAnd(msg) {
      try { await save(); toast(msg); }
      catch (e) { toast(e.message, true); }
      loadCategories(); // 실패했을 땐 서버 기준으로 되돌린다
    }

    /* 사진은 직영 계정에서만 올릴 수 있다 (업로드 API가 직영·가게 전용) */
    const canUpload = state.me.role === "official";
    const picBtn = (kind, catId, id, url) =>
      `${url ? `<img class="cat-pic" src="${esc(url)}" alt="" />` : ""}` +
      (canUpload
        ? `<label class="btn-ghost cat-pic-btn">${url ? "사진 교체" : "사진"}
             <input type="file" accept="image/*" hidden data-img="${kind}" data-cat="${esc(catId)}" data-id="${esc(id || "")}" />
           </label>`
        : "");

    const optRows = (cat, key, used) => (cat[key] || []).map((o) => {
      const n = used[o.id] || 0;
      return `<div class="cat-row">
        <input data-k="optname" data-cat="${esc(cat.id)}" data-key="${key}" data-id="${esc(o.id)}" value="${esc(o.name)}" />
        <input class="cat-alias" data-k="optalias" data-cat="${esc(cat.id)}" data-key="${key}" data-id="${esc(o.id)}"
               value="${esc(o.alias || "")}" placeholder="한글 검색어" title="손님이 한글로 찾을 수 있게 — 예: 샤넬 (화면에는 안 보입니다)" />
        <span class="cat-count">${n ? "상품 " + n : ""}</span>
        ${picBtn(key, cat.id, o.id, key === "brands" ? o.logo : o.image)}
        <button class="btn-ghost" data-del="${key}" data-cat="${esc(cat.id)}" data-id="${esc(o.id)}">삭제</button>
      </div>`;
    }).join("") || `<div class="hint">아직 없습니다.</div>`;

    c.innerHTML = `
      <div class="card">
        <h2 class="sec">대분류 추가</h2>
        <div class="cat-row">
          <input id="new-cat" placeholder="예: 슈즈" />
          <button class="btn-primary" id="add-cat">추가</button>
        </div>
        <div class="hint">여기서 만든 이름이 고객 첫 화면의 칸이 됩니다. 사진은 나중에 넣어도 됩니다.</div>
      </div>

      ${tree.map((cat, i) => {
        const used = counts[cat.id] || { total: 0, subcats: {}, brands: {} };
        return `
        <div class="card">
          <div class="sec-row">
            <h2 class="sec">${esc(cat.name)} ${used.total ? `<span class="badge">상품 ${used.total}</span>` : ""}${cat.hidden ? ` <span class="badge">숨김</span>` : ""}</h2>
            <div class="cat-row">
              <button class="btn-ghost" data-move="up" data-cat="${esc(cat.id)}" ${i === 0 ? "disabled" : ""} title="위로">▲</button>
              <button class="btn-ghost" data-move="down" data-cat="${esc(cat.id)}" ${i === tree.length - 1 ? "disabled" : ""} title="아래로">▼</button>
              <button class="btn-ghost" data-del="cat" data-cat="${esc(cat.id)}">대분류 삭제</button>
            </div>
          </div>
          <label class="hint2"><input type="checkbox" data-k="hidden" data-cat="${esc(cat.id)}" ${cat.hidden ? "checked" : ""} />
            첫 화면에서 숨기기 (상품은 지워지지 않습니다)</label>
          <div class="row-2">
            <div class="field"><label>이름</label>
              <input data-k="name" data-cat="${esc(cat.id)}" value="${esc(cat.name)}" /></div>
            <div class="field"><label>아이콘 (이모지, 비워도 됨)</label>
              <input data-k="icon" data-cat="${esc(cat.id)}" value="${esc(cat.icon || "")}" placeholder="예: 👜" /></div>
          </div>
          <div class="cat-row">
            <span class="cat-count">첫 화면 사진</span>
            ${picBtn("cat", cat.id, "", cat.image)}
          </div>
          <label class="hint2"><input type="checkbox" data-k="consult" data-cat="${esc(cat.id)}" ${cat.consult ? "checked" : ""} />
            상품 대신 상담 화면 연결 (구매대행처럼)</label>

          <h3 class="sec">하위분류</h3>
          ${optRows(cat, "subcats", used.subcats)}
          <div class="cat-row">
            <input data-add="subcats" data-cat="${esc(cat.id)}" placeholder="새 하위분류 이름" />
            <button class="btn-ghost" data-addbtn="subcats" data-cat="${esc(cat.id)}">추가</button>
          </div>

          <h3 class="sec">브랜드</h3>
          ${optRows(cat, "brands", used.brands)}
          <div class="cat-row">
            <input data-add="brands" data-cat="${esc(cat.id)}" placeholder="새 브랜드 이름" />
            <button class="btn-ghost" data-addbtn="brands" data-cat="${esc(cat.id)}">추가</button>
          </div>

          <button class="btn-primary" data-savecat="${esc(cat.id)}">이름 저장</button>
        </div>`;
      }).join("")}`;

    const find = (id) => tree.find((x) => x.id === id);

    /* 이름·아이콘·상담여부는 입력하는 대로 메모리에만 반영 → '이름 저장'에서 한 번에 보낸다 */
    c.querySelectorAll("[data-k]").forEach((el) => {
      const cat = find(el.getAttribute("data-cat"));
      if (!cat) return;
      const k = el.getAttribute("data-k");
      if (k === "consult") { el.onchange = () => (cat.consult = el.checked); return; }
      if (k === "hidden") {
        el.onchange = () => { cat.hidden = el.checked; saveAnd(el.checked ? "첫 화면에서 숨겼습니다" : "첫 화면에 다시 보입니다"); };
        return;
      }
      if (k === "optname" || k === "optalias") {
        const list = cat[el.getAttribute("data-key")] || [];
        const o = list.find((x) => x.id === el.getAttribute("data-id"));
        const field = k === "optname" ? "name" : "alias";
        el.oninput = () => { if (o) o[field] = el.value; };
        return;
      }
      el.oninput = () => (cat[k] = el.value);
    });

    /* 첫 화면 순서 — 위/아래로 한 칸씩 */
    c.querySelectorAll("[data-move]").forEach((b) => {
      b.onclick = () => {
        const i = tree.findIndex((x) => x.id === b.getAttribute("data-cat"));
        const j = i + (b.getAttribute("data-move") === "up" ? -1 : 1);
        if (i < 0 || j < 0 || j >= tree.length) return;
        tree.splice(j, 0, tree.splice(i, 1)[0]);
        saveAnd("순서가 바뀌었습니다 ✅");
      };
    });

    c.querySelectorAll("[data-savecat]").forEach((b) => {
      b.onclick = () => saveAnd("저장되었습니다 ✅");
    });

    document.getElementById("add-cat").onclick = () => {
      const el = document.getElementById("new-cat");
      const name = el.value.trim();
      if (!name) return toast("이름을 입력하세요.", true);
      tree.push({ id: newCatId(), name, mode: "direct", icon: null, subcats: [], brands: [] });
      saveAnd("대분류가 추가되었습니다 ✅");
    };

    c.querySelectorAll("[data-addbtn]").forEach((b) => {
      b.onclick = () => {
        const cat = find(b.getAttribute("data-cat"));
        const key = b.getAttribute("data-addbtn");
        const el = c.querySelector(`[data-add="${key}"][data-cat="${b.getAttribute("data-cat")}"]`);
        const name = el.value.trim();
        if (!name) return toast("이름을 입력하세요.", true);
        (cat[key] = cat[key] || []).push({ id: newCatId(), name });
        saveAnd("추가되었습니다 ✅");
      };
    });

    c.querySelectorAll("[data-img]").forEach((el) => {
      el.onchange = async () => {
        const f = el.files && el.files[0];
        if (!f) return;
        const cat = find(el.getAttribute("data-cat"));
        const kind = el.getAttribute("data-img");
        try {
          const fd = new FormData();
          fd.append("image", f);
          const r = await jform("/api/my/upload", fd);
          if (kind === "cat") cat.image = r.image;
          else {
            const o = (cat[kind] || []).find((x) => x.id === el.getAttribute("data-id"));
            if (o) o[kind === "brands" ? "logo" : "image"] = r.image;
          }
          saveAnd("사진이 등록되었습니다 ✅");
        } catch (e) { toast(e.message, true); loadCategories(); }
      };
    });

    c.querySelectorAll("[data-del]").forEach((b) => {
      b.onclick = () => {
        const kind = b.getAttribute("data-del");
        const catId = b.getAttribute("data-cat");
        if (kind === "cat") {
          if (!confirm("이 대분류를 지울까요? 안에 상품이 있으면 지워지지 않습니다.")) return;
          const i = tree.findIndex((x) => x.id === catId);
          if (i >= 0) tree.splice(i, 1);
        } else {
          if (!confirm("지울까요? 상품이 걸려 있으면 지워지지 않습니다.")) return;
          const cat = find(catId);
          const id = b.getAttribute("data-id");
          cat[kind] = (cat[kind] || []).filter((x) => x.id !== id);
        }
        saveAnd("삭제되었습니다");
      };
    });
  }

  boot();
})();
