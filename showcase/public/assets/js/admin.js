/* =========================================================================
   쇼케이스 — 관리자
   탭 5종: 상품 · 카테고리 · 문의함 · 설정 · 비밀번호
   ========================================================================= */
(function () {
  "use strict";

  const root = document.getElementById("admin");
  const state = {
    me: null, tab: "products",
    tags: [], cats: [], products: [], inquiries: [], newCount: 0,
    editing: null, blocks: [],
    qFilter: "new",
  };

  /* ---------- 유틸 ---------- */
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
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
  async function jform(url, fd, method) {
    const r = await fetch(url, { method: method || "POST", body: fd });
    const d = await r.json().catch(() => null);
    if (!r.ok) throw new Error((d && d.error) || "오류 " + r.status);
    return d;
  }
  function toast(msg, isErr) {
    let t = document.getElementById("toast");
    if (!t) { t = document.createElement("div"); t.id = "toast"; document.body.appendChild(t); }
    t.textContent = msg;
    t.className = "toast show";
    t.style.background = isErr ? "#4a2222" : "#2c2522";
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (t.className = "toast"), 2600);
  }
  function imgOr(url, alt) {
    return url ? `<img src="${esc(url)}" alt="${esc(alt || "")}" />` : `<div class="ph"></div>`;
  }
  function when(s) { return String(s || "").slice(0, 16).replace("T", " "); }

  /* ---------- 부트 ---------- */
  async function boot() {
    try { state.tags = (await jget("/api/meta")).tags || []; } catch (e) {}
    try { state.me = await jget("/api/auth/me"); } catch (e) { state.me = null; }
    render();
  }
  function render() { state.me ? renderShell() : renderLogin(); }

  /* ---------- 로그인 ---------- */
  function renderLogin() {
    root.innerHTML = `
      <div class="a-root"><div class="login-wrap">
        <h1>쇼케이스 관리자</h1>
        <div class="sub">상품을 올리고 문의를 확인합니다</div>
        <form class="card" id="lf">
          <div class="field"><label>아이디</label><input id="u" name="username" type="text" autocomplete="username" /></div>
          <div class="field"><label>비밀번호</label><input id="p" name="password" type="password" autocomplete="current-password" /></div>
          <button class="btn" type="submit">로그인</button>
          <div class="err" id="e"></div>
        </form>
      </div></div>`;
    /* form 으로 감싸야 어느 칸에서 엔터를 쳐도 제출되고, 비밀번호 관리자도 저장을 제안한다 */
    document.getElementById("lf").onsubmit = async (ev) => {
      ev.preventDefault();
      const e = document.getElementById("e");
      e.textContent = "";
      try {
        state.me = await jsend("/api/auth/login", "POST", {
          username: document.getElementById("u").value,
          password: document.getElementById("p").value,
        });
        render();
      } catch (err) { e.textContent = err.message; }
    };
    document.getElementById("u").focus();
  }

  /* ---------- 셸 ---------- */
  const TABS = [
    { id: "products", label: "상품" },
    { id: "categories", label: "카테고리" },
    { id: "inquiries", label: "문의함" },
    { id: "settings", label: "설정" },
    { id: "password", label: "비밀번호" },
  ];

  function renderShell() {
    root.innerHTML = `
      <div class="a-root">
        <div class="a-top">
          <div class="brand">쇼케이스 Admin</div>
          <div><span class="who">${esc(state.me.username)}</span><button class="logout" id="out">로그아웃</button></div>
        </div>
        <div class="a-body">
          <nav class="a-nav">${TABS.map((t) => `
            <button data-tab="${t.id}" class="${t.id === state.tab ? "on" : ""}">
              ${t.label}
              ${t.id === "inquiries" && state.newCount ? `<span class="badge">${state.newCount}</span>` : ""}
            </button>`).join("")}</nav>
          <main class="a-main" id="main"><div class="empty">불러오는 중…</div></main>
        </div>
      </div>`;
    document.getElementById("out").onclick = async () => {
      await fetch("/api/auth/logout", { method: "POST" });
      state.me = null; render();
    };
    root.querySelectorAll(".a-nav button").forEach((b) => {
      b.onclick = () => { state.tab = b.getAttribute("data-tab"); state.editing = null; renderShell(); };
    });

    if (state.tab === "products") loadProducts();
    else if (state.tab === "categories") loadCategories();
    else if (state.tab === "inquiries") loadInquiries();
    else if (state.tab === "settings") loadSettings();
    else renderPassword();
  }

  /* ---------- 상품 ---------- */
  /* 이미 등록된 브랜드를 목록으로 — 고르거나, 새 이름을 그냥 쳐도 된다 (datalist) */
  function brandOptions() {
    const names = [...new Set(state.products.map((p) => p.brand).filter(Boolean))].sort();
    return names.map((n) => `<option value="${esc(n)}"></option>`).join("");
  }

  async function loadProducts() {
    const c = document.getElementById("main");
    let d;
    try {
      const [pd, cd] = await Promise.all([jget("/api/admin/products"), jget("/api/admin/categories")]);
      d = pd; state.cats = cd.categories;
    }
    catch (e) { c.innerHTML = `<div class="card"><div class="empty">${esc(e.message)}</div></div>`; return; }
    state.products = d.products;
    const edit = state.products.find((x) => x.id === state.editing) || null;
    if (state.editing && !edit) state.editing = null;

    const list = state.products.length
      ? state.products.map((p) => `
        <div class="p-item">
          <div class="p-thumb">${imgOr(p.thumb || p.image, p.title)}</div>
          <div class="p-main">
            <div class="t">${esc(p.title)}</div>
            <div class="m">${[p.pinned ? "고정" : "", tagName(p.tag), catName(p.category_id), p.brand, when(p.created_at)].filter(Boolean).map(esc).join(" · ")}</div>
          </div>
          <div class="p-price">${esc(p.price || "문의")}</div>
          <button class="btn-ghost" data-edit="${p.id}">수정</button>
          <button class="btn-ghost" data-del="${p.id}">삭제</button>
        </div>`).join("")
      : `<div class="empty">아직 등록한 상품이 없습니다.</div>`;

    c.innerHTML = `
      <div class="card">
        <h2 class="sec">${edit ? "상품 수정" : "상품 등록"}</h2>
        <form id="f">
          <div class="field"><label>상품명 *</label><input name="title" type="text" placeholder="예: 스판 골프 팬츠" /></div>
          <div class="row-2">
            <div class="field"><label>분류</label>
              <select name="tag"><option value="">선택 안 함</option>
                ${state.tags.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join("")}
              </select>
            </div>
            <div class="field"><label>브랜드</label>
              <input name="brand" type="text" list="brands" placeholder="예: PXG" autocomplete="off" />
              <datalist id="brands">${brandOptions()}</datalist>
            </div>
          </div>
          <div class="field">
            <label>카테고리</label>
            <select name="categoryId">
              <option value="">선택 안 함</option>
              ${state.cats.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join("")}
            </select>
            <div class="note" style="margin-top:6px">카테고리 탭에서 직접 만들고 고칠 수 있습니다. 지금은 고객 화면에 안 보이고, 설정에서 켜면 그때 분류별로 보입니다.</div>
          </div>
          <div class="field"><label>가격</label><input name="price" type="text" placeholder="예: 162,000원 / 문의" /></div>
          <div class="field"><label>한 줄 설명 (카드에 표시)</label><input name="summary" type="text" placeholder="예: 냉감 · 4color" /></div>

          <div class="field">
            <label>상세 내용 — 이미지 + 설명을 순서대로 쌓습니다</label>
            <div id="blk-list" class="blk-list"></div>
            <button type="button" class="btn-ghost" id="blk-add">블록 추가</button>
          </div>

          <div class="field">
            <label>대표 사진 ${edit ? "(바꿀 때만 선택 — 비워두면 기존 사진 유지)" : "(선택)"}</label>
            <input name="cover" type="file" accept="image/*" />
          </div>
          <div class="field"><label class="check"><input type="checkbox" name="pinned" value="1" /> 피드 맨 위에 고정</label></div>

          <button class="btn" type="submit">${edit ? "수정 저장" : "상품 등록"}</button>
          ${edit ? `<button class="btn-ghost" type="button" id="cancel" style="margin-top:8px">취소</button>` : ""}
          <div class="err" id="fe"></div>
        </form>
      </div>

      <div class="card">
        <h2 class="sec">등록한 상품 (${state.products.length})</h2>
        ${list}
      </div>`;

    mountBlocks(edit);
    const form = document.getElementById("f");
    if (edit) {
      form.title.value = edit.title || "";
      form.tag.value = edit.tag || "";
      form.categoryId.value = edit.category_id || "";
      form.brand.value = edit.brand || "";
      form.price.value = edit.price || "";
      form.summary.value = edit.summary || "";
      form.pinned.checked = !!edit.pinned;
      document.getElementById("cancel").onclick = () => { state.editing = null; loadProducts(); };
      form.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    c.querySelectorAll("[data-edit]").forEach((b) => {
      b.onclick = () => { state.editing = Number(b.getAttribute("data-edit")); loadProducts(); };
    });
    c.querySelectorAll("[data-del]").forEach((b) => {
      b.onclick = async () => {
        if (!confirm("이 상품을 삭제할까요?")) return;
        try {
          await fetch("/api/admin/products/" + b.getAttribute("data-del"), { method: "DELETE" });
          toast("삭제되었습니다"); state.editing = null; loadProducts();
        } catch (e) { toast(e.message, true); }
      };
    });

    form.onsubmit = async (e) => {
      e.preventDefault();
      const fe = document.getElementById("fe");
      fe.textContent = "";
      const fd = new FormData(form);
      if (!String(fd.get("title") || "").trim()) { fe.textContent = "상품명을 입력하세요."; return; }
      fd.set("detail", JSON.stringify(state.blocks));
      if (!form.pinned.checked) fd.delete("pinned");
      const btn = form.querySelector('button[type="submit"]');
      btn.disabled = true; btn.textContent = "저장 중…";
      try {
        if (edit) await jform("/api/admin/products/" + edit.id, fd, "PATCH");
        else await jform("/api/admin/products", fd);
        toast(edit ? "수정되었습니다" : "등록되었습니다");
        state.editing = null; loadProducts();
      } catch (e2) {
        fe.textContent = e2.message;
        btn.disabled = false; btn.textContent = edit ? "수정 저장" : "상품 등록";
      }
    };
  }
  function tagName(id) { const t = state.tags.find((x) => x.id === id); return t ? t.name : ""; }
  function catName(id) { const c = state.cats.find((x) => x.id === id); return c ? c.name : ""; }

  /* ---------- 카테고리 ---------- */
  async function loadCategories() {
    const c = document.getElementById("main");
    let d;
    try { d = await jget("/api/admin/categories"); }
    catch (e) { c.innerHTML = `<div class="card"><div class="empty">${esc(e.message)}</div></div>`; return; }
    state.cats = d.categories;

    const rows = state.cats.length
      ? state.cats.map((x) => `
        <div class="p-item">
          <input class="cat-name" data-id="${x.id}" type="text" value="${esc(x.name)}" />
          <div class="p-main"><div class="m">상품 ${x.count}개</div></div>
          <button class="btn-ghost" data-save="${x.id}">이름 저장</button>
          <button class="btn-ghost" data-cdel="${x.id}">삭제</button>
        </div>`).join("")
      : `<div class="empty">아직 만든 카테고리가 없습니다.</div>`;

    c.innerHTML = `
      <div class="card">
        <h2 class="sec">카테고리 추가</h2>
        <form id="cf">
          <div class="field"><input name="name" type="text" placeholder="예: 골프 클럽 / 가방 / 아우터" /></div>
          <button class="btn" type="submit">추가</button>
          <div class="err" id="ce"></div>
        </form>
        <div class="note" style="margin-top:12px">
          상품을 올릴 때 여기서 만든 카테고리를 고르게 됩니다.
          고객 화면에는 설정 탭에서 켜기 전까지 보이지 않습니다.
        </div>
      </div>

      <div class="card">
        <h2 class="sec">만든 카테고리 (${state.cats.length})</h2>
        ${rows}
      </div>`;

    document.getElementById("cf").onsubmit = async (e) => {
      e.preventDefault();
      const ce = document.getElementById("ce");
      ce.textContent = "";
      const name = String(new FormData(e.target).get("name") || "").trim();
      if (!name) { ce.textContent = "카테고리 이름을 입력하세요."; return; }
      try {
        await jsend("/api/admin/categories", "POST", { name });
        toast("추가되었습니다"); loadCategories();
      } catch (err) { ce.textContent = err.message; }
    };

    c.querySelectorAll("[data-save]").forEach((b) => {
      b.onclick = async () => {
        const id = b.getAttribute("data-save");
        const input = c.querySelector(`.cat-name[data-id="${id}"]`);
        try {
          await jsend("/api/admin/categories/" + id, "PATCH", { name: input.value.trim() });
          toast("이름을 바꿨습니다"); loadCategories();
        } catch (err) { toast(err.message, true); }
      };
    });

    c.querySelectorAll("[data-cdel]").forEach((b) => {
      b.onclick = async () => {
        const x = state.cats.find((v) => String(v.id) === b.getAttribute("data-cdel"));
        const warn = x && x.count
          ? `"${x.name}" 을 지울까요?\n상품 ${x.count}개는 그대로 남고 카테고리만 비워집니다.`
          : `"${x ? x.name : ""}" 을 지울까요?`;
        if (!confirm(warn)) return;
        try {
          await jsend("/api/admin/categories/" + b.getAttribute("data-cdel"), "DELETE");
          toast("삭제되었습니다"); loadCategories();
        } catch (err) { toast(err.message, true); }
      };
    });
  }

  /* ---------- 상세 블록 에디터 ---------- */
  function mountBlocks(edit) {
    const list = document.getElementById("blk-list");
    if (!list) return;
    try { state.blocks = edit && edit.detail ? JSON.parse(edit.detail) : []; }
    catch (e) { state.blocks = []; }

    function draw() {
      list.innerHTML = state.blocks.map((b, i) => `
        <div class="blk" data-i="${i}">
          <div class="blk-head"><b>${i + 1}</b>
            <div class="blk-tools">
              <button type="button" class="icon-btn" data-blk="up" ${i === 0 ? "disabled" : ""}>↑</button>
              <button type="button" class="icon-btn" data-blk="down" ${i === state.blocks.length - 1 ? "disabled" : ""}>↓</button>
              <button type="button" class="icon-btn" data-blk="del" title="삭제">×</button>
            </div>
          </div>
          <div class="blk-drop${b.image ? " has" : ""}" data-blk="drop">
            ${b.image
              ? `<img src="${esc(b.image)}" alt="" /><span class="blk-swap">클릭 또는 드래그해서 교체</span>`
              : `<span>이미지를 여기로 끌어다 놓거나 클릭해서 선택</span>`}
          </div>
          <textarea data-blk="text" placeholder="이 이미지에 대한 설명">${esc(b.text || "")}</textarea>
        </div>`).join("")
        || `<div class="blk-empty">블록 추가를 눌러 이미지와 설명을 쌓으세요.</div>`;
      wire();
    }

    async function up(file, i) {
      if (!file || !/^image\//.test(file.type)) { toast("이미지 파일만 올릴 수 있습니다.", true); return; }
      const drop = list.querySelector(`.blk[data-i="${i}"] [data-blk="drop"]`);
      if (drop) drop.innerHTML = `<span>올리는 중…</span>`;
      const fd = new FormData(); fd.append("image", file);
      try { state.blocks[i].image = (await jform("/api/admin/upload", fd)).image; }
      catch (e) { toast(e.message, true); }
      draw();
    }

    function wire() {
      list.querySelectorAll(".blk").forEach((el) => {
        const i = Number(el.getAttribute("data-i"));
        el.querySelector('[data-blk="text"]').oninput = (e) => { state.blocks[i].text = e.target.value; };
        el.querySelector('[data-blk="del"]').onclick = () => { state.blocks.splice(i, 1); draw(); };
        el.querySelector('[data-blk="up"]').onclick = () => { state.blocks.splice(i - 1, 0, state.blocks.splice(i, 1)[0]); draw(); };
        el.querySelector('[data-blk="down"]').onclick = () => { state.blocks.splice(i + 1, 0, state.blocks.splice(i, 1)[0]); draw(); };
        const drop = el.querySelector('[data-blk="drop"]');
        drop.onclick = () => {
          const f = document.createElement("input");
          f.type = "file"; f.accept = "image/*";
          f.onchange = () => up(f.files[0], i);
          f.click();
        };
        drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
        drop.ondragleave = () => drop.classList.remove("over");
        drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("over"); up(e.dataTransfer.files[0], i); };
      });
    }

    document.getElementById("blk-add").onclick = () => { state.blocks.push({ image: "", text: "" }); draw(); };
    draw();
  }

  /* ---------- 문의함 ---------- */
  async function loadInquiries() {
    const c = document.getElementById("main");
    let d;
    try { d = await jget("/api/admin/inquiries"); }
    catch (e) { c.innerHTML = `<div class="card"><div class="empty">${esc(e.message)}</div></div>`; return; }
    state.inquiries = d.inquiries; state.newCount = d.newCount;

    const items = state.inquiries.filter((q) => state.qFilter === "all" || q.status === state.qFilter);
    const list = items.length
      ? items.map((q) => `
        <div class="q-item">
          <div class="q-head">
            <span class="q-name">${esc(q.name)}</span>
            <span class="q-tag${q.status === "done" ? " done" : ""}">${q.status === "done" ? "처리됨" : "새 문의"}</span>
            <span class="q-when">${when(q.created_at)}</span>
          </div>
          <div class="q-contact">${esc(q.contact)}${q.product_title ? ` · <span style="color:var(--gold)">${esc(q.product_title)}</span>` : ""}</div>
          ${q.message ? `<div class="q-msg">${esc(q.message)}</div>` : ""}
          <div class="q-tools">
            <button class="btn-ghost" data-done="${q.id}" data-to="${q.status === "done" ? "new" : "done"}">
              ${q.status === "done" ? "새 문의로" : "처리 완료"}
            </button>
            <button class="btn-ghost" data-qdel="${q.id}">삭제</button>
          </div>
        </div>`).join("")
      : `<div class="empty">${state.qFilter === "new" ? "새 문의가 없습니다." : "문의가 없습니다."}</div>`;

    c.innerHTML = `
      <div class="card">
        <div class="chips" style="padding:0 0 14px">
          ${[["new", "새 문의"], ["done", "처리됨"], ["all", "전체"]].map(([id, name]) =>
            `<button class="chip${state.qFilter === id ? " on" : ""}" data-q="${id}">${name}</button>`).join("")}
        </div>
        ${list}
      </div>`;

    c.querySelectorAll("[data-q]").forEach((b) => {
      b.onclick = () => { state.qFilter = b.getAttribute("data-q"); loadInquiries(); };
    });
    c.querySelectorAll("[data-done]").forEach((b) => {
      b.onclick = async () => {
        try {
          await jsend("/api/admin/inquiries/" + b.getAttribute("data-done"), "PATCH", { status: b.getAttribute("data-to") });
          loadInquiries(); renderBadge();
        } catch (e) { toast(e.message, true); }
      };
    });
    c.querySelectorAll("[data-qdel]").forEach((b) => {
      b.onclick = async () => {
        if (!confirm("이 문의를 삭제할까요? 되돌릴 수 없습니다.")) return;
        try {
          await fetch("/api/admin/inquiries/" + b.getAttribute("data-qdel"), { method: "DELETE" });
          toast("삭제되었습니다"); loadInquiries(); renderBadge();
        } catch (e) { toast(e.message, true); }
      };
    });
    renderBadge();
  }
  function renderBadge() {
    const btn = root.querySelector('.a-nav button[data-tab="inquiries"]');
    if (!btn) return;
    btn.innerHTML = `문의함${state.newCount ? `<span class="badge">${state.newCount}</span>` : ""}`;
  }

  /* ---------- 설정 ---------- */
  async function loadSettings() {
    const c = document.getElementById("main");
    let s;
    try { s = await jget("/api/admin/settings"); }
    catch (e) { c.innerHTML = `<div class="card"><div class="empty">${esc(e.message)}</div></div>`; return; }

    c.innerHTML = `
      <div class="card">
        <h2 class="sec">사이트 설정</h2>
        <form id="sf">
          <div class="field"><label>사이트 이름</label><input name="title" type="text" value="${esc(s.title)}" /></div>
          <div class="field">
            <label>카카오톡 오픈채팅 링크</label>
            <input name="kakao" type="text" value="${esc(s.kakao)}" placeholder="https://open.kakao.com/o/..." />
            <div class="note" style="margin-top:6px">비워두면 상품 페이지의 카톡 버튼이 안내 문구만 띄웁니다. 문의 폼은 그대로 동작합니다.</div>
          </div>
          <div class="field">
            <label class="check"><input type="checkbox" name="showCategories" ${s.showCategories ? "checked" : ""} /> 고객 화면에 카테고리 보이기</label>
            <div class="note" style="margin-top:6px">켜면 피드 위에 카테고리 버튼이 생기고 분류별로 걸러 볼 수 있습니다. 상품이 적을 때는 꺼두는 편이 보기 좋습니다.</div>
          </div>
          <button class="btn" type="submit">저장</button>
          <div class="err" id="se"></div>
        </form>
      </div>`;

    document.getElementById("sf").onsubmit = async (e) => {
      e.preventDefault();
      const se = document.getElementById("se");
      se.textContent = "";
      const fd = new FormData(e.target);
      try {
        await jsend("/api/admin/settings", "PATCH", {
          title: fd.get("title"), kakao: fd.get("kakao"),
          showCategories: fd.get("showCategories") === "on",
        });
        toast("저장되었습니다");
      } catch (err) { se.textContent = err.message; }
    };
  }

  /* ---------- 비밀번호 ---------- */
  function renderPassword() {
    document.getElementById("main").innerHTML = `
      <div class="card">
        <h2 class="sec">비밀번호 변경</h2>
        <form id="pf">
          <div class="field"><label>현재 비밀번호</label><input name="current" type="password" autocomplete="current-password" /></div>
          <div class="field"><label>새 비밀번호 (8자 이상)</label><input name="next" type="password" autocomplete="new-password" /></div>
          <div class="field"><label>새 비밀번호 확인</label><input name="confirm" type="password" autocomplete="new-password" /></div>
          <button class="btn" type="submit">변경</button>
          <div class="err" id="pe"></div>
        </form>
      </div>`;
    document.getElementById("pf").onsubmit = async (e) => {
      e.preventDefault();
      const pe = document.getElementById("pe");
      pe.textContent = "";
      const fd = new FormData(e.target);
      const next = String(fd.get("next") || "");
      if (next.length < 8) { pe.textContent = "새 비밀번호는 8자 이상이어야 합니다."; return; }
      if (next !== String(fd.get("confirm") || "")) { pe.textContent = "새 비밀번호가 서로 다릅니다."; return; }
      try {
        await jsend("/api/auth/password", "PATCH", { current: fd.get("current"), next });
        toast("변경되었습니다");
        e.target.reset();
      } catch (err) { pe.textContent = err.message; }
    };
  }

  boot();
})();
