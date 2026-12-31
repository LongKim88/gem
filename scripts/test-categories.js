/* 카테고리 편집 기능 자가검사 — node scripts/test-categories.js
   임시 폴더에 새 DB를 만들어 서버를 띄우고, 중요한 약속 4가지만 확인한다. */
"use strict";

const assert = require("node:assert");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "jem-test-"));
const PORT = 4e3 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const srv = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
  env: { ...process.env, DATA_DIR, PORT: String(PORT) },
  stdio: "ignore",
});

let cookie = "";
async function call(method, url, body) {
  const r = await fetch(BASE + url, {
    method,
    headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const set = r.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  return { status: r.status, body: await r.json().catch(() => null) };
}

const getJson = (u) => call("GET", u).then((r) => r.body);

(async () => {
  for (let i = 0; i < 50; i++) {
    try { await fetch(BASE + "/api/categories"); break; } catch (e) { await new Promise((r) => setTimeout(r, 200)); }
  }

  // 1. 로그인 안 하면 못 고친다
  assert.equal((await call("PUT", "/api/admin/categories", { categories: [] })).status, 401);

  await call("POST", "/api/auth/login", { username: "store", password: "store1234" });
  const { body: got } = await call("GET", "/api/admin/categories");
  assert.ok(got.categories.length >= 3, "기본 카테고리가 있어야 한다");

  // 2. 상품이 걸린 대분류는 못 지운다
  const minusGolf = got.categories.filter((c) => c.id !== "golf");
  const del = await call("PUT", "/api/admin/categories", { categories: minusGolf });
  assert.equal(del.status, 400);
  assert.match(del.body.error, /상품 \d+개/);

  // 3. 추가한 대분류가 고객 화면 API에도 바로 나온다
  const added = got.categories.concat([{ id: "testcat", name: "테스트", subcats: [{ id: "t1", name: "하위" }], brands: [] }]);
  assert.equal((await call("PUT", "/api/admin/categories", { categories: added })).status, 200);
  const pub = (await call("GET", "/api/categories")).body;
  assert.ok(pub.some((c) => c.id === "testcat"), "고객 API에 반영돼야 한다");

  // 4. 위험한 이미지 주소는 막는다
  const bad = await call("PUT", "/api/admin/categories", {
    categories: [{ id: "x", name: "X", image: "javascript:alert(1)" }],
  });
  assert.equal(bad.status, 400);

  // 5. 빈 대분류는 못 지우는 게 아니라 지워진다 (상품이 없으므로)
  assert.equal((await call("PUT", "/api/admin/categories", { categories: got.categories })).status, 200);

  // 6. 상품 등록 때 하위분류를 새로 만들고, 같은 이름은 다시 쓴다
  const mk = (subcat, brand) =>
    call("POST", "/api/my/products", { title: "검사상품", category: "golf", brand, subcat });
  assert.equal((await mk("용품", "")).status, 400, "브랜드가 있는 카테고리면 브랜드는 필수");
  const p1 = await mk("용품", "pxg");
  assert.equal(p1.status, 201);
  const golf = () => (getJson("/api/categories")).then((l) => l.find((c) => c.id === "golf"));
  const subs1 = (await golf()).subcats;
  assert.ok(subs1.some((x) => x.name === "용품"), "새 하위분류가 만들어져야 한다");
  const p2 = await mk("용품", "malbon");
  assert.equal(p2.body.product.subcat, p1.body.product.subcat, "같은 이름이면 같은 하위분류");
  assert.equal((await golf()).subcats.length, subs1.length, "중복으로 늘어나면 안 된다");

  // 7. 순서 바꾸기 / 첫 화면에서 숨기기
  const now = (await getJson("/api/admin/categories")).categories;
  const swapped = [now[1], Object.assign({}, now[0], { hidden: true })].concat(now.slice(2));
  assert.equal((await call("PUT", "/api/admin/categories", { categories: swapped })).status, 200);
  const pub2 = await getJson("/api/categories");
  assert.equal(pub2[0].id, now[1].id, "바꾼 순서가 고객 API에 그대로 나와야 한다");
  assert.equal(pub2[1].hidden, true, "숨김 표시가 남아야 한다");
  assert.equal((await call("PUT", "/api/admin/categories", { categories: now })).status, 200);
  assert.ok(!(await getJson("/api/categories"))[0].hidden, "숨김을 풀면 사라져야 한다");

  // 8. 진열 순서 — 새 상품이 맨 위, ▲▼ 로 자리를 바꾸면 고객 화면에도 그대로
  const inAcc = () =>
    getJson("/api/direct/golf/products").then((d) =>
      d.products.filter((p) => p.brand === "pxg" && p.subcat === "acc").map((p) => p.id));
  const fresh = await call("POST", "/api/my/products", { title: "검사신상", category: "golf", brand: "pxg", subcat: "소품" });
  assert.equal(fresh.status, 201);
  const ids = await inAcc();
  assert.equal(ids[0], fresh.body.product.id, "새 상품이 맨 위에 와야 한다");
  const move = (id, dir) => call("POST", "/api/my/products/" + id + "/move", { dir });
  assert.equal((await move(ids[0], "up")).status, 200); // 이미 맨 위면 아무 일도 없어야 한다
  assert.deepEqual(await inAcc(), ids, "맨 위에서 더 올려도 그대로");
  await move(ids[0], "down");
  assert.deepEqual(await inAcc(), [ids[1], ids[0]].concat(ids.slice(2)), "한 칸 내려가야 한다");
  await move(ids[0], "up");
  assert.deepEqual(await inAcc(), ids, "다시 올리면 원래대로");

  // 9. 검색 — 상품명·브랜드로 찾고, 숨긴 대분류와 상담 카테고리는 빠진다
  const find = (q) => getJson("/api/search?q=" + encodeURIComponent(q)).then((d) => d.products);
  assert.ok((await find("검사신상")).some((p) => p.id === fresh.body.product.id), "상품명으로 찾아야 한다");
  assert.ok((await find("pxg")).length, "브랜드로 찾아야 한다");
  assert.ok((await find("골프")).length, "대분류 이름으로도 찾아야 한다");
  assert.equal((await find("피엑스지")).length, 0, "별명을 넣기 전엔 안 나와야 한다");
  const withAlias = (await getJson("/api/admin/categories")).categories.map((c) =>
    c.id !== "golf" ? c : Object.assign({}, c, {
      brands: c.brands.map((b) => (b.id === "pxg" ? Object.assign({}, b, { alias: "피엑스지" }) : b)),
    }));
  assert.equal((await call("PUT", "/api/admin/categories", { categories: withAlias })).status, 200);
  assert.ok((await find("피엑스지")).length, "검색용 한글 이름으로 찾아야 한다");
  const keptAlias = (await getJson("/api/categories")).find((c) => c.id === "golf")
    .brands.find((b) => b.id === "pxg").alias;
  assert.equal(keptAlias, "피엑스지", "저장 뒤에도 남아 있어야 한다");
  // 띄어쓴 말 — 낱말이 전부 맞아야 나온다 ("샤넬 가방"처럼 브랜드+종류로 찾는 경우)
  assert.ok((await find("피엑스지 소품")).length, "브랜드와 분류를 같이 적어도 찾아야 한다");
  assert.ok((await find("소품 피엑스지")).length, "적은 순서는 상관없어야 한다");
  assert.equal((await find("피엑스지 없는말")).length, 0, "한 낱말이라도 안 맞으면 빠져야 한다");
  assert.equal((await find("%")).length, 0, "와일드카드는 글자 그대로 다뤄야 한다");
  assert.equal((await find("")).length, 0, "빈 검색은 결과 없음");
  const hidGolf = (await getJson("/api/admin/categories")).categories
    .map((c) => (c.id === "golf" ? Object.assign({}, c, { hidden: true }) : c));
  await call("PUT", "/api/admin/categories", { categories: hidGolf });
  assert.equal((await find("검사신상")).length, 0, "숨긴 대분류의 상품은 검색에도 안 나와야 한다");

  console.log("카테고리 검사 통과");
})()
  .catch((e) => { console.error("실패:", e.message); process.exitCode = 1; })
  .finally(() => { srv.kill(); fs.rmSync(DATA_DIR, { recursive: true, force: true }); });
