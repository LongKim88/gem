/* =========================================================================
   쇼케이스 — 고객 화면
   화면 2종: 피드(#/) → 상품 상세(#/p/:id)
   ========================================================================= */
(function () {
  "use strict";

  const app = document.getElementById("app");
  const state = { meta: null, tag: "", cat: "", items: [], cursor: null, loading: false };

  /* ---------- 유틸 ---------- */
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  async function api(path, opts) {
    const r = await fetch(path, opts);
    const d = await r.json().catch(() => null);
    if (!r.ok) throw new Error((d && d.error) || "오류 " + r.status);
    return d;
  }
  function imgOr(url, alt) {
    return url && String(url).trim()
      ? `<img src="${esc(url)}" alt="${esc(alt || "")}" loading="lazy" decoding="async"
           onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'ph'}))" />`
      : `<div class="ph"></div>`;
  }
  function toast(msg) {
    let t = document.getElementById("toast");
    if (!t) { t = document.createElement("div"); t.id = "toast"; document.body.appendChild(t); }
    t.textContent = msg;
    t.className = "toast show";
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (t.className = "toast"), 2400);
  }
  function loading() {
    app.innerHTML = `<div class="view"><div class="empty">불러오는 중…</div></div>`;
  }
  async function ensureMeta() {
    if (!state.meta) state.meta = await api("/api/meta");
    return state.meta;
  }
  function kakaoBtn(label) {
    const k = state.meta && state.meta.kakao;
    return k
      ? `<a class="btn btn-kakao" href="${esc(k)}" target="_blank" rel="noopener" style="text-align:center;text-decoration:none;display:block">${label}</a>`
      : `<button class="btn btn-kakao" onclick="window.__noKakao()">${label}</button>`;
  }
  window.__noKakao = () => toast("카톡 채널은 준비 중입니다. 아래 문의 폼을 이용해 주세요.");

  /* ---------- 화면 1: 피드 ---------- */
  async function renderFeed(reset) {
    await ensureMeta();
    if (reset) { state.items = []; state.cursor = null; }

    if (!state.items.length) {
      app.innerHTML = `
        <div class="view">
          <header class="hero">
            <h1>${esc(state.meta.title)}</h1>
            <p>새로 들어온 상품을 먼저 보여드립니다.</p>
          </header>
          <div class="chips" id="chips"></div>
          <div class="chips" id="cats"></div>
          <div class="feed" id="feed"></div>
          <div id="more-wrap"></div>
          <div class="footer">문의는 상품을 눌러 남겨주세요.</div>
        </div>`;
      drawChips();
      drawCats();
    }
    await loadMore();
  }

  function drawChips() {
    const chips = [{ id: "", name: "전체" }].concat(state.meta.tags || []);
    document.getElementById("chips").innerHTML = chips
      .map((c) => `<button class="chip${c.id === state.tag ? " on" : ""}" data-tag="${esc(c.id)}">${esc(c.name)}</button>`)
      .join("");
    document.querySelectorAll(".chip").forEach((b) => {
      b.onclick = () => {
        state.tag = b.getAttribute("data-tag");
        state.items = []; state.cursor = null;
        renderFeed(true);
      };
    });
  }

  /* 카테고리 줄 — 관리자가 설정에서 켠 경우에만 서버가 목록을 내려준다 */
  function drawCats() {
    const box = document.getElementById("cats");
    if (!box) return;
    const cats = state.meta.categories || [];
    if (!cats.length) { box.style.display = "none"; return; }
    box.style.display = "";
    box.innerHTML = [{ id: "", name: "전체" }].concat(cats)
      .map((c) => `<button class="chip${String(c.id) === String(state.cat) ? " on" : ""}" data-cat="${esc(c.id)}">${esc(c.name)}</button>`)
      .join("");
    box.querySelectorAll("[data-cat]").forEach((b) => {
      b.onclick = () => {
        state.cat = b.getAttribute("data-cat");
        state.items = []; state.cursor = null;
        renderFeed(true);
      };
    });
  }

  async function loadMore() {
    if (state.loading) return;
    state.loading = true;
    const q = new URLSearchParams();
    if (state.tag) q.set("tag", state.tag);
    if (state.cat) q.set("cat", state.cat);
    if (state.cursor) q.set("cursor", state.cursor);
    let d;
    try { d = await api("/api/feed?" + q); }
    catch (e) { state.loading = false; return; }

    state.items = state.items.concat(d.items);
    state.cursor = d.nextCursor;
    drawItems();
    state.loading = false;
  }

  function drawItems() {
    const feed = document.getElementById("feed");
    if (!feed) return;
    feed.innerHTML = state.items.length
      ? state.items.map((p) => `
        <button class="item" onclick="location.hash='#/p/${p.id}'">
          ${imgOr(p.thumb || p.image, p.title)}
          <div class="body">
            ${p.pinned ? `<div class="pin">고정</div>` : ""}
            ${p.brand ? `<div class="brand">${esc(p.brand)}</div>` : ""}
            <div class="name">${esc(p.title)}</div>
            ${p.summary ? `<div class="sum">${esc(p.summary)}</div>` : ""}
            <div class="price">${esc(p.price || "문의")}</div>
          </div>
        </button>`).join("")
      : `<div class="empty" style="grid-column:1/-1">아직 올라온 상품이 없습니다.</div>`;

    const wrap = document.getElementById("more-wrap");
    wrap.innerHTML = state.cursor ? `<button class="more" id="btn-more">더 보기</button>` : "";
    if (state.cursor) document.getElementById("btn-more").onclick = loadMore;
  }

  /* ---------- 화면 2: 상품 상세 ---------- */
  async function renderProduct(id) {
    loading();
    await ensureMeta();
    let d;
    try { d = await api("/api/products/" + encodeURIComponent(id)); }
    catch (e) {
      app.innerHTML = `<div class="view"><div class="empty">상품을 찾을 수 없습니다.</div></div>`;
      return;
    }
    const p = d.product;
    let blocks = [];
    try { blocks = p.detail ? JSON.parse(p.detail) : []; } catch (e) {}

    app.innerHTML = `
      <div class="view">
        <header class="topbar">
          <button class="back" onclick="location.hash='#/'" aria-label="뒤로">‹</button>
          <div class="title">${esc(p.brand || state.meta.title)}<small>${esc(p.title)}</small></div>
        </header>

        <div class="p-hero">${imgOr(p.image || p.thumb, p.title)}</div>

        <section class="section">
          ${p.brand ? `<div class="p-brand">${esc(p.brand)}</div>` : ""}
          <h1 class="p-name">${esc(p.title)}</h1>
          <div class="p-price">${esc(p.price || "문의")}</div>
          ${p.summary ? `<p class="p-sum">${esc(p.summary)}</p>` : ""}
        </section>

        ${blocks.length ? `
        <section class="section p-detail">
          <h2>상품 상세</h2>
          ${blocks.map((b) => `
            <div class="p-block">
              ${b.image ? `<img src="${esc(b.image)}" alt="" loading="lazy" decoding="async" />` : ""}
              ${b.text ? `<p>${esc(b.text)}</p>` : ""}
            </div>`).join("")}
        </section>` : ""}

        <section class="section p-ask">
          <h2>이 상품 문의하기</h2>
          <div class="card" id="ask-card">
            <form id="ask-form">
              <div class="field">
                <label>이름 *</label>
                <input name="name" type="text" autocomplete="name" placeholder="성함" />
              </div>
              <div class="field">
                <label>연락처 * (카톡 ID · 전화 · 이메일 중 편한 것)</label>
                <input name="contact" type="text" placeholder="예: 010-0000-0000" />
              </div>
              <div class="field">
                <label>문의 내용</label>
                <textarea name="message" placeholder="사이즈, 재고, 가격 등 궁금한 점을 남겨주세요."></textarea>
              </div>
              <button class="btn" type="submit">문의 남기기</button>
              <div class="err" id="ask-err"></div>
            </form>
          </div>
        </section>

        <div class="book-bar">${kakaoBtn("카카오톡으로 문의하기")}</div>
        <div class="footer">© ${esc(state.meta.title)}</div>
      </div>`;

    const form = document.getElementById("ask-form");
    form.onsubmit = async (e) => {
      e.preventDefault();
      const err = document.getElementById("ask-err");
      err.textContent = "";
      const fd = new FormData(form);
      const body = {
        productId: p.id,
        name: String(fd.get("name") || "").trim(),
        contact: String(fd.get("contact") || "").trim(),
        message: String(fd.get("message") || "").trim(),
      };
      if (!body.name) { err.textContent = "이름을 입력하세요."; return; }
      if (!body.contact) { err.textContent = "연락처를 입력하세요."; return; }
      const btn = form.querySelector('button[type="submit"]');
      btn.disabled = true; btn.textContent = "보내는 중…";
      try {
        await api("/api/inquiries", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        document.getElementById("ask-card").innerHTML =
          `<div class="ok">문의가 접수되었습니다<br/><span style="color:var(--muted);font-weight:400;font-size:13.5px">확인 후 남겨주신 연락처로 답변 드리겠습니다.</span></div>`;
      } catch (e2) {
        err.textContent = e2.message;
        btn.disabled = false; btn.textContent = "문의 남기기";
      }
    };
    window.scrollTo(0, 0);
  }

  /* ---------- 라우터 ---------- */
  function route() {
    const parts = (location.hash || "#/").replace(/^#\//, "").split("/").filter(Boolean);
    if (parts[0] === "p" && parts[1]) return renderProduct(parts[1]);
    return renderFeed(true);
  }
  window.addEventListener("hashchange", route);
  route();
})();
