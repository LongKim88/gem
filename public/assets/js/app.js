/* =========================================================================
   JEM · 공개(소비자) SPA — API 연동 버전
   화면: 홈(#/) → 카테고리(#/cat/:catId) → 상품 상세(#/p/:id)
   데이터는 서버 API(/api/...)에서 가져옵니다.
   ========================================================================= */
(function () {
  "use strict";

  const app = document.getElementById("app");
  let CATS = [];               // 카테고리 캐시
  const catMap = {};           // id → {name, icon}

  /* ---------- 유틸 ---------- */
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function real(v) {
    return v && String(v).indexOf("여기에") === -1 ? v : "";
  }
  async function api(path) {
    const r = await fetch(path, { headers: { Accept: "application/json" } });
    if (!r.ok) throw new Error("API " + r.status);
    return r.json();
  }
  function contactBtn(cls, url, label) {
    return url
      ? `<a class="${cls}" href="${esc(url)}" target="_blank" rel="noopener">${label}</a>`
      : `<button class="${cls}" type="button" onclick="window.__soon()">${label}</button>`;
  }
  function imgOrPlaceholder(url, icon, alt) {
    if (url && url.trim()) {
      return `<img src="${esc(url)}" alt="${esc(alt || "")}" loading="lazy" decoding="async"
                onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'ph',textContent:'${esc(icon)}'}))" />`;
    }
    return `<div class="ph">${esc(icon)}</div>`;
  }
  function topbar(title, sub, backHash) {
    const back = backHash
      ? `<button class="back" onclick="location.hash='${backHash}'" aria-label="뒤로">‹</button>`
      : "";
    return `<header class="topbar">
      ${back}
      <div class="title">${esc(title)}${sub ? `<small>${esc(sub)}</small>` : ""}</div>
    </header>`;
  }
  function loading() {
    app.innerHTML = `<div class="view"><div class="empty">불러오는 중…</div></div>`;
  }
  function catIcon(id) { return (catMap[id] && catMap[id].icon) || "🛍️"; }
  function catName(id) { return (catMap[id] && catMap[id].name) || id; }
  function brandOf(p) {
    const b = ((catMap[p.category] || {}).brands || []).find((x) => x.id === p.brand);
    return b ? b.name : "";
  }
  /* 상품 카드 한 장 — 목록과 검색 결과가 같은 모양을 쓴다 */
  function prodCard(p) {
    return `
      <div class="prod-card" onclick="location.hash='#/p/${p.id}'">
        <div class="prod-thumb">${imgOrPlaceholder(p.thumb || p.image, catIcon(p.category), p.title)}</div>
        <div class="prod-body">
          ${brandOf(p) ? `<div class="prod-brand">${esc(brandOf(p))}</div>` : ""}
          <div class="prod-title">${esc(p.title)}</div>
          ${p.description ? `<div class="prod-desc">${esc(p.description)}</div>` : ""}
          <div class="prod-price">${esc(p.price || "문의")}</div>
        </div>
      </div>`;
  }

  /* ---------- 카테고리 로드 ---------- */
  async function ensureCats() {
    if (CATS.length) return;
    CATS = await api("/api/categories");
    CATS.forEach((c) => (catMap[c.id] = c));
  }

  /* ---------- 화면 1: 홈 ---------- */
  async function renderHome() {
    await ensureCats();
    const shown = CATS.filter((c) => !c.hidden);
    const buttons = shown.map(function (c) {
      const bg = c.image ? ` style="background-image:url('${esc(c.image)}')"` : "";
      const hasImg = c.image ? " has-img" : "";
      return `
      <button class="cat-btn${hasImg}"${bg} onclick="location.hash='#/cat/${esc(c.id)}'">
        <span class="cat-overlay"></span>
        <span class="cat-text">
          ${c.image ? "" : `<span class="emoji">${esc(c.icon || "▪️")}</span>`}
          <span class="label">${esc(c.name)}</span>
        </span>
      </button>`;
    }).join("");

    app.innerHTML = `
      <div class="view">
        <section class="home-hero">
          <span class="brand"><span class="logo">B</span>베플리카</span>
          <p class="hero-en">Golf &amp; Luxury Collection</p>
          <p>${esc(shown.map((c) => c.name).join(" · "))}<br/>원하는 카테고리를 선택해 문의하세요.</p>
        </section>
        <form class="searchbar" onsubmit="return window.__search(this)">
          <input type="search" name="q" placeholder="상품명 · 브랜드로 검색" aria-label="상품 검색"
                 inputmode="search" enterkeyhint="search" autocomplete="off" />
          <button type="submit" aria-label="검색">🔍</button>
        </form>
        <div class="grid grid-stack">${buttons}</div>
        <div class="home-note">
          💬 상품 문의·주문은 <b>카카오톡 오픈채팅</b>으로 바로 연결됩니다.
        </div>
        <a class="admin-link" href="/admin">🔑 가게 관리자 로그인</a>
        <div class="footer">© 베플리카</div>
      </div>`;
    window.scrollTo(0, 0);
  }

  /* ---------- 화면 2: 카테고리(샵 목록) ---------- */
  async function renderCategory(catId, p1, p2) {
    await ensureCats();
    if (!catMap[catId] || catMap[catId].hidden) return renderHome();
    return renderDirectCategory(catMap[catId], p1, p2);
  }

  /* ---------- 하위 카테고리 타일(홈과 동일한 형태) ---------- */
  function renderSubcatGrid(cat, subs, brand) {
    const base = "#/cat/" + esc(cat.id) + (brand ? "/" + esc(brand) : "");
    const brandName = ((cat.brands || []).find((b) => b.id === brand) || {}).name || "";
    const buttons = subs.map((s2) => {
      const bg = s2.image ? ` style="background-image:url('${esc(s2.image)}')"` : "";
      return `
      <button class="cat-btn sub-tile${s2.image ? " has-img" : ""}"${bg} aria-label="${esc(s2.name)}" onclick="location.hash='${base}/${esc(s2.id)}'">
        <span class="cat-overlay"></span>
        <span class="cat-text">
          <span class="sub-tile-name">${esc(s2.name)}</span>
        </span>
      </button>`;
    }).join("");

    app.innerHTML = `
      <div class="view">
        ${topbar(brandName || cat.name, brandName ? cat.name : "직영 스토어", brand ? "#/cat/" + cat.id : "#/")}
        ${buttons ? `<div class="grid">${buttons}</div>`
                  : `<div class="empty" style="padding:40px 20px">상품이 준비 중입니다.</div>`}
        <div class="footer">© 베플리카</div>
      </div>`;
    markButtonArt();
    window.scrollTo(0, 0);
  }

  /* 올린 사진이 '버튼 아트'(가로로 넓은 판)면 — 브랜드 버튼처럼 사진만 보여준다.
     덧씌운 어둠과 이름 글자를 걷어낸다. 정사각 상품 사진은 그대로 이름이 남는다. */
  function markButtonArt() {
    app.querySelectorAll(".sub-tile.has-img").forEach((el) => {
      const url = (el.style.backgroundImage.match(/url\(["']?(.*?)["']?\)/) || [])[1];
      if (!url) return;
      const probe = new Image();
      probe.onload = () => {
        if (probe.naturalWidth / probe.naturalHeight >= 1.4) el.classList.add("as-btn");
      };
      probe.src = url;
    });
  }

  /* ---------- 화면 2-B': 구매대행 상담 페이지 ---------- */
  async function renderConsult(cat, subcat) {
    const sub = (cat.subcats || []).find((s) => s.id === subcat) || {};
    loading();
    let store = {};
    try {
      const d = await api("/api/direct/" + encodeURIComponent(cat.id) + "/products");
      store = d.store || {};
    } catch (e) {}
    const kakao = real(store.kakao);
    const phone = real(store.phone);

    const steps = [
      ["원하는 상품 알려주기", "브랜드·모델명, 또는 사진·상품 링크를 보내주세요."],
      ["견적 안내", "상품가 · 수수료 · 배송비를 포함한 총 금액을 안내드립니다."],
      ["결제 후 구매 진행", "확인해 주시면 현지에서 정품으로 구매를 진행합니다."],
      ["배송 및 수령", "진행 상황을 단계별로 안내드리고 국내로 배송합니다."],
    ];

    app.innerHTML = `
      <div class="view detail">
        ${topbar(sub.name || cat.name, cat.name, "#/cat/" + cat.id)}

        <section class="section consult-hero">
          <h2>💬 ${esc(sub.name || "")} 구매대행 상담</h2>
          <p>찾으시는 상품을 알려주시면 <b>대신 구매해서 배송</b>해 드립니다.<br/>
             매장에 없는 모델도 문의해 주세요.</p>
        </section>

        <section class="section">
          <h2>📋 진행 절차</h2>
          <ol class="steps">
            ${steps.map(([t, d]) => `
              <li>
                <div class="s-title">${esc(t)}</div>
                <div class="s-desc">${esc(d)}</div>
              </li>`).join("")}
          </ol>
        </section>

        <section class="section">
          <h2>📝 문의 시 알려주시면 빠릅니다</h2>
          <ul class="tips">
            <li>브랜드 / 모델명 (또는 상품 사진·링크)</li>
            <li>사이즈 · 색상 등 옵션</li>
            <li>희망 수량, 필요하신 시기</li>
          </ul>
        </section>

        <section class="section consult-cta">
          <a class="kakao-big" ${kakao ? `href="${esc(kakao)}" target="_blank" rel="noopener"` : `href="#" onclick="event.preventDefault();window.__soon()"`}>
            💬 카카오톡 오픈채팅으로 상담하기
          </a>
          <p class="cta-note">${kakao ? "버튼을 누르면 오픈채팅으로 연결됩니다." : "상담 채널 준비 중입니다. 곧 오픈 예정입니다."}</p>
        </section>

        <div class="footer">© 베플리카 · 구매대행</div>
      </div>
      <div class="book-bar">
        ${contactBtn("kakao", kakao, "💬 카카오 상담")}
        ${phone ? `<a class="phone" href="tel:${esc(phone)}">📞 전화</a>` : ""}
      </div>`;
    window.scrollTo(0, 0);
  }

  /* ---------- 브랜드 타일 — 대분류 다음 단계 ---------- */
  function renderBrandGrid(cat) {
    const buttons = (cat.brands || []).map((b) => `
      <button class="cat-btn brand-tile${b.logo ? " has-btn" : ""}" onclick="location.hash='#/cat/${esc(cat.id)}/${esc(b.id)}'" aria-label="${esc(b.name)}">
        <span class="cat-text">
          ${b.logo
            ? `<img class="brand-logo" src="${esc(b.logo)}" alt="${esc(b.name)}" loading="lazy" decoding="async"
                 onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'brand-tile-name',textContent:'${esc(b.name)}'}))" />`
            : `<span class="brand-tile-name">${esc(b.name)}</span>`}
        </span>
      </button>`).join("");

    app.innerHTML = `
      <div class="view">
        ${topbar(cat.name, "브랜드 선택", "#/")}
        <div class="grid">${buttons}</div>
        <div class="footer">© 베플리카</div>
      </div>`;
    window.scrollTo(0, 0);
  }

  /* ---------- 상품 목록 — 대분류 › 브랜드 › 하위분류 ---------- */
  async function renderDirectCategory(cat, p1, p2) {
    const brands = cat.brands || [];
    const useBrand = brands.length > 0 && !cat.consult;
    const brand = useBrand ? p1 : "";
    const subcat = useBrand ? p2 : p1;

    // 1단계: 브랜드 선택
    if (useBrand && !brands.some((b) => b.id === brand)) return renderBrandGrid(cat);
    // 구매대행: 하위분류 타일 → 상담 페이지
    if (cat.consult) {
      const subs = cat.subcats || [];
      if (subs.length && !subs.some((x) => x.id === subcat)) return renderSubcatGrid(cat, subs, "");
      return renderConsult(cat, subcat);
    }

    loading();
    let data;
    try { data = await api("/api/direct/" + encodeURIComponent(cat.id) + "/products"); }
    catch (e) { data = { products: [], store: null }; }
    const mine = (data.products || []).filter((p) => !useBrand || p.brand === brand);
    // 2단계: 이 브랜드에 실제 상품이 있는 하위분류만 보여준다 (빈 칸 없음)
    const subs = (cat.subcats || []).filter((x) => mine.some((p) => p.subcat === x.id));
    if (!subs.some((x) => x.id === subcat)) return renderSubcatGrid(cat, subs, brand);

    const items = mine.filter((p) => p.subcat === subcat);
    const store = data.store || {};
    const kakao = real(store.kakao);
    const phone = real(store.phone);
    const subName = (subs.find((x) => x.id === subcat) || {}).name || "";
    const brandName = (id) => (brands.find((b) => b.id === id) || {}).name || "";

    // 상단 브랜드 이동 칩 — 이 하위분류에 상품이 있는 브랜드만 (빈 화면으로 가는 칩 없음)
    const navBrands = brands.filter((b) =>
      (data.products || []).some((p) => p.brand === b.id && p.subcat === subcat));
    const brandNav = useBrand
      ? `<div class="brandnav">
           ${navBrands.map((b) =>
             `<button class="brand-chip ${b.id === brand ? "on" : ""}" onclick="location.hash='#/cat/${esc(cat.id)}/${esc(b.id)}/${esc(subcat)}'">${esc(b.name)}</button>`
           ).join("")}
         </div>`
      : "";

    const grid = items.length
      ? `<div class="prod-grid">${items.map((p) => prodCard(Object.assign({ category: cat.id }, p))).join("")}</div>`
      : `<div class="empty" style="padding:40px 20px">해당 상품이 준비 중입니다.</div>`;

    const bookBar = (kakao || phone)
      ? `<div class="book-bar">
          ${contactBtn("kakao", kakao, "💬 카카오 문의")}
          ${phone ? `<a class="phone" href="tel:${esc(phone)}">📞 전화</a>` : ""}
        </div>`
      : "";

    app.innerHTML = `
      <div class="view detail">
        ${topbar(
          subName || cat.name,
          [cat.name, brandName(brand)].filter(Boolean).join(" · "),
          "#/cat/" + cat.id + (brand ? "/" + brand : "")
        )}
        ${brandNav}
        <section class="section">
          <h2>${esc(subName)} <small style="color:var(--muted);font-weight:600;font-size:12px">${items.length}개</small></h2>
          ${grid}
        </section>
        <div class="footer">© 베플리카 · 직영 판매 상품</div>
      </div>
      ${bookBar}`;
    window.scrollTo(0, 0);
  }

  /* ---------- 검색 ---------- */
  window.__search = function (form) {
    const q = String(form.q.value || "").trim();
    if (q) location.hash = "#/q/" + encodeURIComponent(q);
    return false;
  };

  async function renderSearch(q0) {
    await ensureCats();
    app.innerHTML = `
      <div class="view">
        ${topbar("검색", "상품명 · 브랜드", "#/")}
        <form class="searchbar in-view" onsubmit="return false">
          <input type="search" id="q-input" value="${esc(q0)}" placeholder="상품명 · 브랜드로 검색" aria-label="상품 검색"
                 inputmode="search" enterkeyhint="search" autocomplete="off" />
          <button type="button" aria-label="검색">🔍</button>
        </form>
        <section class="section"><div id="q-results"><div class="empty">찾는 중…</div></div></section>
        <div class="footer">© 베플리카</div>
      </div>`;
    const input = document.getElementById("q-input");
    const out = document.getElementById("q-results");

    async function run() {
      const q = input.value.trim();
      // 주소도 같이 바꿔둔다 — 상세를 보고 뒤로 와도 찾던 말이 남도록 (다시 그리지는 않는다)
      history.replaceState(null, "", "#/q/" + encodeURIComponent(q));
      if (!q) return (out.innerHTML = `<div class="empty">상품명이나 브랜드를 입력해 주세요.</div>`);
      let items = [];
      try { items = (await api("/api/search?q=" + encodeURIComponent(q))).products || []; }
      catch (e) { return (out.innerHTML = `<div class="empty">검색에 실패했습니다.</div>`); }
      out.innerHTML = items.length
        ? `<h2>검색 결과 <small style="color:var(--muted);font-weight:600;font-size:12px">${items.length}개</small></h2>
           <div class="prod-grid">${items.map(prodCard).join("")}</div>`
        : `<div class="empty" style="padding:40px 20px">“${esc(q)}” 결과가 없습니다.</div>`;
    }

    let t;
    input.oninput = () => { clearTimeout(t); t = setTimeout(run, 250); };
    input.form.querySelector("button").onclick = run;
    run();
    window.scrollTo(0, 0);
    if (!q0) input.focus();
  }

  /* ---------- 화면 3: 상품 상세 ---------- */
  async function renderProduct(id) {
    loading();
    await ensureCats();
    let d;
    try { d = await api("/api/products/" + encodeURIComponent(id)); }
    catch (e) {
      app.innerHTML = `<div class="view"><div class="empty">상품을 찾을 수 없습니다.</div></div>`;
      return;
    }
    const p = d.product;
    const store = d.store || {};
    const cat = catMap[p.category] || {};
    const sub = (cat.subcats || []).find((x) => x.id === p.subcat) || {};
    const brand = (cat.brands || []).find((x) => x.id === p.brand) || {};
    const kakao = real(store.kakao);
    const phone = real(store.phone);
    let blocks = [];
    try { blocks = p.detail ? JSON.parse(p.detail) : []; } catch (e) {}
    // 뒤로: 온 경로가 있으면 그 목록으로, 없으면 홈
    const back = p.category
      ? "#/cat/" + p.category + (p.brand ? "/" + p.brand : "") + (p.subcat ? "/" + p.subcat : "")
      : "#/";

    app.innerHTML = `
      <div class="view detail">
        ${topbar(brand.name || sub.name || cat.name || "상품", [cat.name, sub.name].filter(Boolean).join(" · "), back)}

        <div class="p-hero">${imgOrPlaceholder(p.image || p.thumb, cat.icon || "🛍️", p.title)}</div>

        <section class="section p-info">
          ${brand.name ? `<div class="prod-brand">${esc(brand.name)}</div>` : ""}
          <h1 class="p-name">${esc(p.title)}</h1>
          <div class="p-price">${esc(p.price || "문의")}</div>
          ${p.description ? `<p class="p-desc">${esc(p.description)}</p>` : ""}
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

        <section class="section">
          <div class="p-meta">
            ${[["카테고리", cat.name], ["분류", sub.name], ["브랜드", brand.name]]
              .filter(([, v]) => v)
              .map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join("")}
          </div>
        </section>

        <div class="book-bar">
          ${contactBtn("kakao", kakao, "💬 이 상품 문의")}
          ${phone ? `<a class="phone" href="tel:${esc(phone)}">📞 전화</a>` : ""}
        </div>
        <div class="footer">© 베플리카 · 직영 판매 상품</div>
      </div>`;
    window.scrollTo(0, 0);
  }

  /* ---------- 라우터 ---------- */
  function route() {
    const hash = location.hash || "#/";
    const parts = hash.replace(/^#\//, "").split("/").filter(Boolean);
    if (parts[0] === "cat" && parts[1]) return renderCategory(parts[1], parts[2], parts[3]);
    if (parts[0] === "p" && parts[1]) return renderProduct(parts[1]);
    if (parts[0] === "q") return renderSearch(decodeURIComponent(parts[1] || ""));
    return renderHome();
  }
  window.addEventListener("hashchange", route);
  window.addEventListener("DOMContentLoaded", route);
  if (document.readyState !== "loading") route();
})();
