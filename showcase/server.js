/* =========================================================================
   쇼케이스 — 서버
   판매(결제) 없음. 상품을 올리고, 최신순 피드로 보여주고, 문의를 받는다.
   기존 사이트(포트 4600)와 DB·업로드 폴더가 완전히 분리돼 있다.
   ========================================================================= */
"use strict";

const path = require("path");
const fs = require("fs");
const express = require("express");
const session = require("express-session");
const multer = require("multer");
const bcrypt = require("bcryptjs");
const sharp = require("sharp");

const { db, TAGS, seedIfEmpty, getSetting, setSetting, listCategories } = require("./db");
seedIfEmpty();

const app = express();
const PORT = process.env.PORT || 4700;
app.set("trust proxy", 1);
app.disable("x-powered-by");

const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : __dirname;
const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

/* ---------- 미들웨어 ---------- */
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(
  session({
    secret: process.env.SESSION_SECRET || "showcase-dev-secret-change-me",
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: "lax", secure: "auto", maxAge: 1000 * 60 * 60 * 24 * 7 },
  })
);

// HTML 은 항상 재검증 — 캐시되면 안의 ?v= 번호까지 굳어 새 CSS/JS 가 안 먹는다.
app.use(
  express.static(path.join(__dirname, "public"), {
    maxAge: "1h",
    setHeaders: (res, p) => {
      if (p.endsWith(".html")) res.setHeader("Cache-Control", "no-cache");
    },
  })
);
app.use(
  "/uploads",
  express.static(UPLOAD_DIR, {
    immutable: true,
    maxAge: "365d",
    setHeaders: (res) => res.setHeader("Cache-Control", "public, max-age=31536000, immutable"),
  })
);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024 },
  fileFilter: (req, file, cb) =>
    /^image\//.test(file.mimetype) ? cb(null, true) : cb(new Error("이미지 파일만 업로드할 수 있습니다.")),
});

/* 업로드 이미지 최적화.
   detail=true 면 썸네일을 만들지 않는다 (상세 블록은 본문용만 쓴다). */
async function processImage(buffer, { withThumb = true } = {}) {
  const base = "s_" + Date.now() + "_" + Math.round(Math.random() * 1e6);
  await sharp(buffer)
    .rotate()
    .resize({ width: 1400, height: 1400, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 80 })
    .toFile(path.join(UPLOAD_DIR, base + ".webp"));
  const out = { image: "/uploads/" + base + ".webp", thumb: null };
  if (withThumb) {
    await sharp(buffer)
      .rotate()
      .resize({ width: 600, height: 600, fit: "cover", position: "attention" })
      .webp({ quality: 74 })
      .toFile(path.join(UPLOAD_DIR, base + "_thumb.webp"));
    out.thumb = "/uploads/" + base + "_thumb.webp";
  }
  return out;
}

/* ---------- 인증 ---------- */
function currentUser(req) {
  if (!req.session || !req.session.userId) return null;
  return db.prepare("SELECT * FROM users WHERE id=?").get(req.session.userId) || null;
}
function requireAuth(req, res, next) {
  const u = currentUser(req);
  if (!u) return res.status(401).json({ error: "로그인이 필요합니다.", code: "AUTH" });
  req.user = u;
  next();
}

/* 로그인 시도 제한 — 5회 실패 시 10분. 상태는 DB 가 아닌 메모리(단일 인스턴스 전제).
   ponytail: 로컬 전용이라 메모리로 충분. 배포하게 되면 DB 로 옮긴다. */
const fails = new Map();
function lockedMs(key) {
  const f = fails.get(key);
  if (!f) return 0;
  if (Date.now() > f.until) { fails.delete(key); return 0; }
  return f.n >= 5 ? f.until - Date.now() : 0;
}

/* ---------- 공개 API ---------- */
// /api/categories 는 기존 사이트가 쓰던 헬스체크 경로 — 배포 설정을 안 고쳐도 통과하도록 같이 받는다
app.get(["/api/meta", "/api/categories"], (req, res) => {
  res.json({
    tags: TAGS,
    categories: getSetting("show_categories") === "1" ? listCategories() : [],
    kakao: getSetting("kakao", ""),
    title: getSetting("site_title", "쇼케이스"),
  });
});

// 피드 — 최신순. 고정(pinned)은 맨 위. cursor 는 마지막으로 본 id.
app.get("/api/feed", (req, res) => {
  const limit = Math.min(60, Math.max(1, Number(req.query.limit) || 24));
  const tag = String(req.query.tag || "").trim();
  const where = ["active=1"];
  const args = [];
  if (tag && TAGS.some((t) => t.id === tag)) { where.push("tag=?"); args.push(tag); }
  // 카테고리 필터는 설정이 켜져 있을 때만 받는다 (꺼둔 분류로 주소를 찔러보는 것 차단)
  const cat = Number(req.query.cat);
  if (cat && getSetting("show_categories") === "1") { where.push("category_id=?"); args.push(cat); }
  if (req.query.cursor) { where.push("id < ?"); args.push(Number(req.query.cursor)); }

  const rows = db
    .prepare(
      `SELECT id, title, brand, price, summary, tag, category_id, thumb, image, pinned, created_at
       FROM products WHERE ${where.join(" AND ")}
       ORDER BY pinned DESC, id DESC LIMIT ?`
    )
    .all(...args, limit + 1);

  const more = rows.length > limit;
  const items = rows.slice(0, limit);
  res.json({
    items,
    nextCursor: more && items.length ? items[items.length - 1].id : null,
  });
});

app.get("/api/products/:id", (req, res) => {
  const p = db.prepare("SELECT * FROM products WHERE id=? AND active=1").get(req.params.id);
  if (!p) return res.status(404).json({ error: "상품을 찾을 수 없습니다." });
  res.json({ product: p, kakao: getSetting("kakao", "") });
});

// 문의 접수 — 로그인 없이 누구나. 이름·연락처만 필수.
app.post("/api/inquiries", (req, res) => {
  const { productId, name, contact, message } = req.body || {};
  if (!String(name || "").trim()) return res.status(400).json({ error: "이름을 입력하세요." });
  if (!String(contact || "").trim()) return res.status(400).json({ error: "연락처를 입력하세요." });
  if (String(message || "").length > 2000)
    return res.status(400).json({ error: "문의 내용이 너무 깁니다." });

  const p = productId
    ? db.prepare("SELECT id, title FROM products WHERE id=?").get(productId)
    : null;
  db.prepare(
    "INSERT INTO inquiries (product_id, product_title, name, contact, message) VALUES (?, ?, ?, ?, ?)"
  ).run(
    p ? p.id : null,
    p ? p.title : null,
    String(name).trim(),
    String(contact).trim(),
    String(message || "").trim() || null
  );
  res.status(201).json({ ok: true });
});

/* ---------- 인증 ---------- */
app.post("/api/auth/login", (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password)
    return res.status(400).json({ error: "아이디와 비밀번호를 입력하세요." });
  const key = String(username).trim().toLowerCase() + "|" + req.ip;
  const left = lockedMs(key);
  if (left > 0)
    return res.status(429).json({
      error: `로그인 시도가 너무 많습니다. ${Math.ceil(left / 60000)}분 후 다시 시도하세요.`,
    });

  const u = db.prepare("SELECT * FROM users WHERE username=?").get(String(username).trim());
  if (!u || !bcrypt.compareSync(String(password), u.password_hash)) {
    const f = fails.get(key);
    const n = f && Date.now() <= f.until ? f.n + 1 : 1;
    fails.set(key, { n, until: Date.now() + 10 * 60 * 1000 });
    return res.status(401).json({ error: "아이디 또는 비밀번호가 올바르지 않습니다." });
  }
  fails.delete(key);
  req.session.userId = u.id;
  res.json({ id: u.id, username: u.username });
});

app.post("/api/auth/logout", (req, res) => req.session.destroy(() => res.json({ ok: true })));
app.get("/api/auth/me", (req, res) => {
  const u = currentUser(req);
  res.json(u ? { id: u.id, username: u.username } : null);
});
app.patch("/api/auth/password", requireAuth, (req, res) => {
  const { current, next } = req.body || {};
  if (!bcrypt.compareSync(String(current || ""), req.user.password_hash))
    return res.status(401).json({ error: "현재 비밀번호가 올바르지 않습니다." });
  if (String(next || "").length < 8)
    return res.status(400).json({ error: "새 비밀번호는 8자 이상이어야 합니다." });
  db.prepare("UPDATE users SET password_hash=? WHERE id=?").run(
    bcrypt.hashSync(String(next), 10),
    req.user.id
  );
  res.json({ ok: true });
});

/* ---------- 관리자 API ---------- */
app.post("/api/admin/upload", requireAuth, upload.single("image"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "이미지를 선택하세요." });
  try {
    const out = await processImage(req.file.buffer, { withThumb: false });
    res.json({ image: out.image });
  } catch (e) {
    res.status(400).json({ error: "이미지 처리 중 오류: " + e.message });
  }
});

/* 상세 블록 [{image,text}] 검증 */
function parseDetail(raw) {
  if (raw == null || raw === "") return null;
  let arr;
  try { arr = JSON.parse(raw); } catch (e) { throw new Error("상세 내용 형식이 올바르지 않습니다."); }
  if (!Array.isArray(arr)) throw new Error("상세 내용 형식이 올바르지 않습니다.");
  const blocks = arr
    .map((b) => ({ image: String((b && b.image) || "").trim(), text: String((b && b.text) || "").trim() }))
    .filter((b) => b.image || b.text);
  if (blocks.length > 30) throw new Error("상세 블록은 30개까지입니다.");
  for (const b of blocks)
    if (b.image && !/^(\/uploads\/|https?:\/\/)/.test(b.image))
      throw new Error("이미지 주소가 올바르지 않습니다.");
  return blocks.length ? JSON.stringify(blocks) : null;
}

function readProductBody(req) {
  const title = String((req.body || {}).title || "").trim();
  if (!title) throw new Error("상품명을 입력하세요.");
  const tag = String((req.body || {}).tag || "").trim();
  if (tag && !TAGS.some((t) => t.id === tag)) throw new Error("분류 값이 올바르지 않습니다.");
  const categoryId = Number((req.body || {}).categoryId) || null;
  if (categoryId && !db.prepare("SELECT 1 FROM categories WHERE id=?").get(categoryId))
    throw new Error("없는 카테고리입니다.");
  return {
    title,
    brand: String((req.body || {}).brand || "").trim() || null,
    price: String((req.body || {}).price || "").trim() || null,
    summary: String((req.body || {}).summary || "").trim() || null,
    tag: tag || null,
    categoryId,
    pinned: (req.body || {}).pinned === "1" ? 1 : 0,
    detail: parseDetail((req.body || {}).detail),
  };
}

app.get("/api/admin/products", requireAuth, (req, res) => {
  res.json({
    products: db
      .prepare("SELECT * FROM products WHERE active=1 ORDER BY pinned DESC, id DESC")
      .all(),
  });
});

app.post("/api/admin/products", requireAuth, upload.single("cover"), async (req, res) => {
  let b;
  try { b = readProductBody(req); } catch (e) { return res.status(400).json({ error: e.message }); }
  let image = null, thumb = null;
  if (req.file) {
    try {
      const out = await processImage(req.file.buffer);
      image = out.image; thumb = out.thumb;
    } catch (e) { return res.status(400).json({ error: "이미지 처리 중 오류: " + e.message }); }
  }
  const info = db
    .prepare(
      `INSERT INTO products (title, brand, price, summary, tag, category_id, image, thumb, detail, pinned)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(b.title, b.brand, b.price, b.summary, b.tag, b.categoryId, image, thumb, b.detail, b.pinned);
  res.status(201).json({ product: db.prepare("SELECT * FROM products WHERE id=?").get(Number(info.lastInsertRowid)) });
});

app.patch("/api/admin/products/:id", requireAuth, upload.single("cover"), async (req, res) => {
  const p = db.prepare("SELECT * FROM products WHERE id=? AND active=1").get(req.params.id);
  if (!p) return res.status(404).json({ error: "상품을 찾을 수 없습니다." });
  let b;
  try { b = readProductBody(req); } catch (e) { return res.status(400).json({ error: e.message }); }
  let { image, thumb } = p;
  if (req.file) {
    try {
      const out = await processImage(req.file.buffer);
      image = out.image; thumb = out.thumb;
    } catch (e) { return res.status(400).json({ error: "이미지 처리 중 오류: " + e.message }); }
  }
  db.prepare(
    `UPDATE products SET title=?, brand=?, price=?, summary=?, tag=?, category_id=?, image=?, thumb=?, detail=?, pinned=?
     WHERE id=?`
  ).run(b.title, b.brand, b.price, b.summary, b.tag, b.categoryId, image, thumb, b.detail, b.pinned, p.id);
  res.json({ product: db.prepare("SELECT * FROM products WHERE id=?").get(p.id) });
});

app.delete("/api/admin/products/:id", requireAuth, (req, res) => {
  const p = db.prepare("SELECT id FROM products WHERE id=? AND active=1").get(req.params.id);
  if (!p) return res.status(404).json({ error: "상품을 찾을 수 없습니다." });
  db.prepare("UPDATE products SET active=0 WHERE id=?").run(p.id);
  res.json({ ok: true });
});

app.get("/api/admin/inquiries", requireAuth, (req, res) => {
  res.json({
    inquiries: db.prepare("SELECT * FROM inquiries ORDER BY id DESC LIMIT 300").all(),
    newCount: db.prepare("SELECT COUNT(*) AS n FROM inquiries WHERE status='new'").get().n,
  });
});

app.patch("/api/admin/inquiries/:id", requireAuth, (req, res) => {
  const status = (req.body || {}).status === "done" ? "done" : "new";
  const r = db.prepare("UPDATE inquiries SET status=? WHERE id=?").run(status, req.params.id);
  if (!r.changes) return res.status(404).json({ error: "문의를 찾을 수 없습니다." });
  res.json({ ok: true });
});

app.delete("/api/admin/inquiries/:id", requireAuth, (req, res) => {
  const r = db.prepare("DELETE FROM inquiries WHERE id=?").run(req.params.id);
  if (!r.changes) return res.status(404).json({ error: "문의를 찾을 수 없습니다." });
  res.json({ ok: true });
});

/* ---------- 카테고리 (관리자 전용) ---------- */
function readCategoryName(req) {
  const name = String((req.body || {}).name || "").trim();
  if (!name) throw new Error("카테고리 이름을 입력하세요.");
  if (name.length > 30) throw new Error("카테고리 이름이 너무 깁니다.");
  return name;
}

app.get("/api/admin/categories", requireAuth, (req, res) => {
  // 분류별 상품 수를 같이 준다 — 지우기 전에 몇 개가 딸려 있는지 보이게
  res.json({
    categories: db
      .prepare(
        `SELECT c.id, c.name, COUNT(p.id) AS count
         FROM categories c
         LEFT JOIN products p ON p.category_id = c.id AND p.active = 1
         GROUP BY c.id ORDER BY c.id`
      )
      .all(),
  });
});

app.post("/api/admin/categories", requireAuth, (req, res) => {
  let name;
  try { name = readCategoryName(req); } catch (e) { return res.status(400).json({ error: e.message }); }
  try {
    const info = db.prepare("INSERT INTO categories (name) VALUES (?)").run(name);
    res.status(201).json({ id: Number(info.lastInsertRowid), name });
  } catch (e) {
    res.status(400).json({ error: "이미 같은 이름의 카테고리가 있습니다." });
  }
});

app.patch("/api/admin/categories/:id", requireAuth, (req, res) => {
  let name;
  try { name = readCategoryName(req); } catch (e) { return res.status(400).json({ error: e.message }); }
  try {
    const { changes } = db.prepare("UPDATE categories SET name=? WHERE id=?").run(name, req.params.id);
    if (!changes) return res.status(404).json({ error: "없는 카테고리입니다." });
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: "이미 같은 이름의 카테고리가 있습니다." });
  }
});

app.delete("/api/admin/categories/:id", requireAuth, (req, res) => {
  const id = Number(req.params.id);
  // 상품은 지우지 않는다. 카테고리만 떼어낸다.
  const { changes: freed } = db.prepare("UPDATE products SET category_id=NULL WHERE category_id=?").run(id);
  const { changes } = db.prepare("DELETE FROM categories WHERE id=?").run(id);
  if (!changes) return res.status(404).json({ error: "없는 카테고리입니다." });
  res.json({ ok: true, freed });
});

app.get("/api/admin/settings", requireAuth, (req, res) => {
  res.json({
    kakao: getSetting("kakao", ""),
    title: getSetting("site_title", "쇼케이스"),
    showCategories: getSetting("show_categories") === "1",
  });
});
app.patch("/api/admin/settings", requireAuth, (req, res) => {
  const { kakao, title, showCategories } = req.body || {};
  if (showCategories !== undefined) setSetting("show_categories", showCategories ? "1" : "");
  if (kakao !== undefined) {
    const v = String(kakao).trim();
    if (v && !/^https?:\/\//.test(v))
      return res.status(400).json({ error: "링크는 http:// 또는 https:// 로 시작해야 합니다." });
    setSetting("kakao", v);
  }
  if (title !== undefined) setSetting("site_title", String(title).trim() || "쇼케이스");
  res.json({ ok: true });
});

/* ---------- 페이지 ---------- */
app.get("/admin", (req, res) => {
  res.setHeader("Cache-Control", "no-cache");
  res.sendFile(path.join(__dirname, "public", "admin.html"));
});

app.use((err, req, res, next) => {
  if (err) return res.status(400).json({ error: err.message || "요청 처리 중 오류" });
  next();
});

app.listen(PORT, () => {
  console.log(`\n  쇼케이스  http://localhost:${PORT}`);
  console.log(`  관리자    http://localhost:${PORT}/admin\n`);
});
