/* =========================================================================
   JEM — API 서버 (Express + node:sqlite)
   실행: npm start  →  http://localhost:4600
   - 공개(소비자): 가게/상품 조회
   - 가게 관리자: 로그인, 내 상품 업로드(10개 제한)/삭제, B2B 피드, 주문
   - 플랫폼(본사): 전체 가게/주문 관리, 계정 발급
   ========================================================================= */
"use strict";

const express = require("express");
const session = require("express-session");
const multer = require("multer");
const bcrypt = require("bcryptjs");
const sharp = require("sharp");
const path = require("path");
const fs = require("fs");

const { db, getCategories, setCategories, seedIfEmpty } = require("./db");

seedIfEmpty();   // 비어있으면 샘플 시드

const app = express();
const PORT = process.env.PORT || 4600;
app.set("trust proxy", 1); // Render/프록시 뒤 HTTPS 인식
app.disable("x-powered-by");

// 업로드 저장 위치: 배포 환경 영구 디스크(DATA_DIR)/uploads, 로컬은 프로젝트 uploads/
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : __dirname;
const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

/* ---------- 미들웨어 ---------- */
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(
  session({
    secret: process.env.SESSION_SECRET || "jem-dev-secret-change-me",
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: "lax", secure: "auto", maxAge: 1000 * 60 * 60 * 24 * 7 },
  })
);

/* 정적 파일.
   HTML 은 항상 재검증(no-cache)해야 한다. HTML 이 캐시되면 그 안의 ?v= 번호도 함께 굳어서
   CSS/JS 를 아무리 올려도 옛 버전을 계속 요청하게 된다. (ETag 가 있어 대개 304 로 끝난다)
   버전이 붙은 css/js 와 이미지는 1시간 캐시 그대로. */
app.use(
  express.static(path.join(__dirname, "public"), {
    maxAge: "1h",
    setHeaders: (res, filePath) => {
      if (filePath.endsWith(".html")) res.setHeader("Cache-Control", "no-cache");
    },
  })
);
// 업로드 이미지: 파일명이 고유(불변)하므로 1년 강력 캐시
app.use(
  "/uploads",
  express.static(UPLOAD_DIR, {
    immutable: true,
    maxAge: "365d",
    setHeaders: (res) => res.setHeader("Cache-Control", "public, max-age=31536000, immutable"),
  })
);

// 이미지 업로드 (multer — 메모리 버퍼로 받아 sharp로 후처리)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 }, // 원본 8MB까지 허용(어차피 압축해서 저장)
  fileFilter: (req, file, cb) => {
    if (/^image\//.test(file.mimetype)) cb(null, true);
    else cb(new Error("이미지 파일만 업로드할 수 있습니다."));
  },
});

/* 업로드 이미지 최적화
   - 상세용: 최대 1200px, WebP q78
   - 목록/피드 썸네일: 500x500 커버 크롭, WebP q72
   결과 파일명은 고유 → 장기 캐시 안전 */
async function processImage(buffer) {
  const base = "p_" + Date.now() + "_" + Math.round(Math.random() * 1e6);
  const detailName = base + ".webp";
  const thumbName = base + "_thumb.webp";
  await sharp(buffer)
    .rotate() // EXIF 방향 자동 보정 (폰 사진 대응)
    .resize({ width: 1200, height: 1200, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 78 })
    .toFile(path.join(UPLOAD_DIR, detailName));
  await sharp(buffer)
    .rotate()
    // 자르지 않는다 — 500 안에 통째로 넣는다 (목록 칸에서 사진 전체가 보이도록)
    .resize({ width: 500, height: 500, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 72 })
    .toFile(path.join(UPLOAD_DIR, thumbName));
  return { image: "/uploads/" + detailName, thumb: "/uploads/" + thumbName };
}

/* 가게 커버(대표) 이미지 — 상세 히어로용 가로형 1장 */
async function processCover(buffer) {
  const name = "c_" + Date.now() + "_" + Math.round(Math.random() * 1e6) + ".webp";
  await sharp(buffer)
    .rotate()
    .resize({ width: 1200, height: 750, fit: "cover", position: "attention" })
    .webp({ quality: 80 })
    .toFile(path.join(UPLOAD_DIR, name));
  return "/uploads/" + name;
}

/* ---------- 헬퍼 ---------- */
function currentShop(req) {
  if (!req.session || !req.session.shopId) return null;
  return db.prepare("SELECT * FROM shops WHERE id = ? AND active = 1").get(req.session.shopId) || null;
}
function publicShop(s) {
  return {
    id: s.id, name: s.name, category: s.category, area: s.area,
    tagline: s.tagline, intro: s.intro, kakao: s.kakao, telegram: s.telegram,
    phone: s.phone, address: s.address, mapUrl: s.map_url, image: s.image,
  };
}
function requireAuth(req, res, next) {
  const s = currentShop(req);
  if (!s) return res.status(401).json({ error: "로그인이 필요합니다.", code: "AUTH" });
  req.shop = s;
  next();
}
function requireShop(req, res, next) {
  requireAuth(req, res, () => {
    // 'official'(직영 스토어) = 우리가 직접 파는 상품의 주인. 'shop' = 추후 입점 가게.
    if (req.shop.role !== "shop" && req.shop.role !== "official")
      return res.status(403).json({ error: "가게 또는 직영 계정만 사용할 수 있습니다.", code: "ROLE" });
    next();
  });
}
function activeProductCount(shopId) {
  return db.prepare("SELECT COUNT(*) AS n FROM products WHERE shop_id = ? AND active = 1").get(shopId).n;
}
/* 직영 상품이 고객 화면의 어느 칸에 걸릴지 — 잘못된 값이면 throw.
   입점 가게 상품은 가게 카테고리를 그대로 따라가므로 전부 NULL. */
function productPlace(req) {
  if (req.shop.role !== "official") return { category: null, subcat: null, brand: null };
  const cat = catalogCat(String(req.body.category || "").trim());
  if (!cat) throw new Error("카테고리를 선택하세요.");
  const brand = String(req.body.brand || "").trim();
  if (brand && !(cat.brands || []).some((x) => x.id === brand)) throw new Error("브랜드 값이 올바르지 않습니다.");
  if (!brand && (cat.brands || []).length) throw new Error("브랜드를 선택하세요.");
  const subcat = subcatId(cat, String(req.body.subcat || "").trim());
  return { category: cat.id, subcat, brand: brand || null };
}
/* 하위분류(의류·용품…)는 상품 등록 화면에서 바로 만든다 —
   이미 있는 이름이면 그걸 쓰고, 처음 보는 이름이면 카테고리에 추가한다. */
function subcatId(cat, raw) {
  if (!raw) throw new Error("하위분류를 입력하세요.");
  const subs = cat.subcats || [];
  const hit = subs.find((x) => x.id === raw || x.name.toLowerCase() === raw.toLowerCase());
  if (hit) return hit.id;
  if (raw.length > 20) throw new Error("하위분류 이름은 20자까지입니다.");
  if (subs.length >= 30) throw new Error("하위분류가 30개를 넘었습니다. 카테고리 탭에서 정리해주세요.");
  const id = "s" + Date.now().toString(36);
  setCategories(getCategories().map((c) =>
    c.id === cat.id ? Object.assign({}, c, { subcats: subs.concat([{ id, name: raw }]) }) : c));
  return id;
}
/* 상세 블록 [{image,text}] — 폼에서 JSON 문자열로 온다. 빈 블록은 버림. */
function parseDetail(raw) {
  if (raw == null || raw === "") return null;
  let arr;
  try { arr = JSON.parse(raw); } catch (e) { throw new Error("상세 내용 형식이 올바르지 않습니다."); }
  if (!Array.isArray(arr)) throw new Error("상세 내용 형식이 올바르지 않습니다.");
  const blocks = arr
    .map((b) => ({ image: String((b && b.image) || "").trim(), text: String((b && b.text) || "").trim() }))
    .filter((b) => b.image || b.text);
  if (blocks.length > 30) throw new Error("상세 블록은 30개까지입니다.");
  // 업로드 경로 또는 http(s) URL 만 허용 (javascript: 등 차단)
  for (const b of blocks)
    if (b.image && !/^(\/uploads\/|https?:\/\/)/.test(b.image))
      throw new Error("이미지 주소가 올바르지 않습니다.");
  return blocks.length ? JSON.stringify(blocks) : null;
}
/* 상품을 걸 수 있는 카테고리인지 (직판 + 상담 전용 제외) */
function catalogCat(catId) {
  const c = getCategories().find((x) => x.id === catId);
  return c && c.mode === "direct" && !c.consult ? c : null;
}

/* =======================================================================
   공개(소비자) API
   ======================================================================= */
/* /api/meta 는 쇼케이스가 쓰던 헬스체크 경로 — 배포 설정을 안 고쳐도 통과하도록 같이 받는다 */
app.get(["/api/categories", "/api/meta"], (req, res) => res.json(getCategories()));

// 직판(우리샵) 카테고리 상품 — role 'official' 상점의 상품을 하위카테고리(subcat)와 함께 반환
// (업체가 아니라 우리가 직접 파는 형태. 소비자 shop 목록/피드엔 안 나옴)
app.get("/api/direct/:catId/products", (req, res) => {
  const cat = getCategories().find((c) => c.id === req.params.catId);
  if (!cat || cat.mode !== "direct")
    return res.status(404).json({ error: "직판 카테고리가 아닙니다." });
  const rows = db
    .prepare(
      `SELECT p.id, p.title, p.description, p.price, p.image, p.thumb, p.subcat, p.brand, p.created_at
       FROM products p JOIN shops s ON s.id = p.shop_id
       WHERE s.role='official' AND s.active=1 AND p.active=1
         AND COALESCE(p.category, s.category) = ?
       ORDER BY p.subcat, p.sort, p.id DESC`
    )
    .all(req.params.catId);
  // 직영 스토어: 해당 카테고리 전담 스토어가 있으면 그것, 없으면 공용 직영 스토어
  const store =
    db.prepare("SELECT name, kakao, phone FROM shops WHERE role='official' AND category=? AND active=1 LIMIT 1").get(req.params.catId) ||
    db.prepare("SELECT name, kakao, phone FROM shops WHERE role='official' AND active=1 ORDER BY id LIMIT 1").get();
  res.json({ products: rows, store: store || null });
});

/* 상품 검색 — 상품명·설명으로 찾고, 브랜드/분류는 이름(한글·영문)을 id 로 바꿔 함께 찾는다.
   예: "샤넬" → chanel, "가방" → bag */
app.get("/api/search", (req, res) => {
  const q = String(req.query.q || "").trim();
  if (q.length < 1) return res.json({ products: [] });
  // 숨긴 대분류와 상담(구매대행)은 검색에서도 빼둔다 — 고객이 둘러볼 수 없는 자리라서
  const cats = getCategories().filter((c) => !c.hidden && !c.consult);

  /* 띄어쓴 말은 따로따로 찾아서 전부 맞는 것만 — "샤넬 가방" 처럼 브랜드와 종류를 같이 적어도 나온다 */
  const where = [];
  const args = [];
  for (const word of q.split(/\s+/).filter(Boolean).slice(0, 5)) {
    const like = "%" + word.replace(/[\\%_]/g, "\\$&") + "%";
    const low = word.toLowerCase();
    const ids = []; // 브랜드·하위분류 이름(또는 한글 검색어)으로 찾은 경우
    const hitCats = []; // 대분류 이름으로 찾은 경우 — 그 안의 상품 전부
    for (const c of cats) {
      if (String(c.name).toLowerCase().includes(low)) hitCats.push(c.id);
      for (const key of ["brands", "subcats"])
        for (const o of c[key] || [])
          if ((o.name + " " + (o.alias || "")).toLowerCase().includes(low)) ids.push(o.id);
    }
    const holes = ids.map(() => "?").join(",") || "NULL";
    const hitHoles = hitCats.map(() => "?").join(",") || "NULL";
    where.push(`(p.title LIKE ? ESCAPE '\\' OR p.description LIKE ? ESCAPE '\\'
                 OR p.brand LIKE ? ESCAPE '\\' OR p.brand IN (${holes}) OR p.subcat IN (${holes})
                 OR COALESCE(p.category, s.category) IN (${hitHoles}))`);
    args.push(like, like, like, ...ids, ...ids, ...hitCats);
  }

  const catHoles = cats.map(() => "?").join(",") || "NULL";
  const rows = db
    .prepare(
      `SELECT p.id, p.title, p.description, p.price, p.thumb, p.image, p.category, p.subcat, p.brand
       FROM products p JOIN shops s ON s.id = p.shop_id
       WHERE s.role='official' AND s.active=1 AND p.active=1
         AND COALESCE(p.category, s.category) IN (${catHoles})
         AND ${where.join(" AND ")}
       ORDER BY p.sort, p.id DESC LIMIT 200`
    )
    .all(...cats.map((c) => c.id), ...args);
  res.json({ products: rows });
});

// 상품 상세 — 링크 공유용. 직영 스토어의 노출 중인 상품만.
app.get("/api/products/:id", (req, res) => {
  const p = db
    .prepare(
      `SELECT p.id, p.title, p.description, p.price, p.image, p.thumb, p.category, p.subcat, p.brand, p.detail
       FROM products p JOIN shops s ON s.id = p.shop_id
       WHERE p.id=? AND s.role='official' AND s.active=1 AND p.active=1`
    )
    .get(req.params.id);
  if (!p) return res.status(404).json({ error: "상품을 찾을 수 없습니다." });
  const store =
    db.prepare("SELECT name, kakao, phone FROM shops WHERE role='official' AND category=? AND active=1 LIMIT 1").get(p.category) ||
    db.prepare("SELECT name, kakao, phone FROM shops WHERE role='official' AND active=1 ORDER BY id LIMIT 1").get();
  res.json({ product: p, store: store || null });
});

/* =======================================================================
   인증
   ======================================================================= */
/* 로그인 시도 제한 — 아이디+IP 조합으로 5회 실패 시 10분 잠금.
   상태는 login_locks 테이블에 있으므로 SQL 로 직접 조회·해제할 수 있다.
     SELECT * FROM login_locks;                        -- 잠긴 계정 보기
     DELETE FROM login_locks WHERE username='store';   -- 특정 계정 풀기 */
const LOGIN_MAX = 5;
const LOGIN_LOCK = "+10 minutes";

function loginKey(req, username) {
  return String(username).trim().toLowerCase() + "|" + req.ip;
}
/* 잠금이 걸려 있으면 남은 밀리초, 아니면 0 */
function loginLockedFor(key) {
  const row = db
    .prepare("SELECT fails, locked_until FROM login_locks WHERE key=? AND locked_until > datetime('now')")
    .get(key);
  if (!row || row.fails < LOGIN_MAX) return 0;
  return Math.max(0, new Date(row.locked_until.replace(" ", "T") + "Z") - Date.now());
}
function noteLoginFail(req, key, username) {
  // 유효기간이 지난 행은 카운트를 1부터 다시 시작 (INSERT ... ON CONFLICT 로 한 번에)
  db.prepare(
    `INSERT INTO login_locks (key, username, ip, fails, locked_until, updated_at)
     VALUES (?, ?, ?, 1, datetime('now', ?), datetime('now'))
     ON CONFLICT(key) DO UPDATE SET
       fails = CASE WHEN locked_until > datetime('now') THEN fails + 1 ELSE 1 END,
       locked_until = datetime('now', ?),
       updated_at = datetime('now')`
  ).run(key, String(username).trim(), req.ip || "", LOGIN_LOCK, LOGIN_LOCK);
  db.prepare("DELETE FROM login_locks WHERE locked_until <= datetime('now')").run();
}
function clearLoginFails(key) {
  db.prepare("DELETE FROM login_locks WHERE key=?").run(key);
}

app.post("/api/auth/login", (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password)
    return res.status(400).json({ error: "아이디와 비밀번호를 입력하세요." });

  const key = loginKey(req, username);
  const left = loginLockedFor(key);
  if (left > 0)
    return res.status(429).json({
      error: `로그인 시도가 너무 많습니다. ${Math.ceil(left / 60000)}분 후 다시 시도하세요.`,
      code: "LOCKED",
    });

  const s = db.prepare("SELECT * FROM shops WHERE username=? AND active=1").get(String(username).trim());
  if (!s || !bcrypt.compareSync(String(password), s.password_hash)) {
    noteLoginFail(req, key, username);
    return res.status(401).json({ error: "아이디 또는 비밀번호가 올바르지 않습니다." });
  }
  clearLoginFails(key);
  req.session.shopId = s.id;
  res.json({ id: s.id, name: s.name, role: s.role, category: s.category, username: s.username });
});

// 비밀번호 변경 — 역할 무관, 로그인한 본인 계정
app.patch("/api/auth/password", requireAuth, (req, res) => {
  const { current, next } = req.body || {};
  if (!bcrypt.compareSync(String(current || ""), req.shop.password_hash))
    return res.status(401).json({ error: "현재 비밀번호가 올바르지 않습니다." });
  if (String(next || "").length < 8)
    return res.status(400).json({ error: "새 비밀번호는 8자 이상이어야 합니다." });
  db.prepare("UPDATE shops SET password_hash=? WHERE id=?").run(bcrypt.hashSync(String(next), 10), req.shop.id);
  res.json({ ok: true });
});

app.post("/api/auth/logout", (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

app.get("/api/auth/me", (req, res) => {
  const s = currentShop(req);
  if (!s) return res.json(null);
  res.json({ id: s.id, name: s.name, role: s.role, category: s.category, username: s.username });
});

/* =======================================================================
   관리자 — 내 상품
   ======================================================================= */
app.get("/api/my/profile", requireShop, (req, res) => {
  res.json({
    ...publicShop(req.shop),
    username: req.shop.username,
    productCount: activeProductCount(req.shop.id),
  });
});

// 연락처/소개 수정
app.patch("/api/my/profile", requireShop, (req, res) => {
  const b = req.body || {};
  db.prepare(
    "UPDATE shops SET name=?, tagline=?, area=?, intro=?, kakao=?, telegram=?, phone=?, address=?, map_url=? WHERE id=?"
  ).run(
    String(b.name ?? req.shop.name).trim().slice(0, 60) || req.shop.name,
    b.tagline ?? req.shop.tagline, b.area ?? req.shop.area, b.intro ?? req.shop.intro,
    b.kakao ?? req.shop.kakao, b.telegram ?? req.shop.telegram, b.phone ?? req.shop.phone,
    b.address ?? req.shop.address, b.mapUrl ?? req.shop.map_url, req.shop.id
  );
  res.json({ ok: true });
});

// 커버(대표) 이미지 업로드
app.post("/api/my/cover", requireShop, upload.single("image"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "이미지를 선택하세요." });
  try {
    const image = await processCover(req.file.buffer);
    db.prepare("UPDATE shops SET image=? WHERE id=?").run(image, req.shop.id);
    res.json({ ok: true, image });
  } catch (e) {
    res.status(400).json({ error: "이미지 처리 중 오류: " + e.message });
  }
});

// 상세 블록용 이미지 1장 업로드 — 저장은 상품 저장 시점에 JSON 으로
app.post("/api/my/upload", requireShop, upload.single("image"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "이미지를 선택하세요." });
  try {
    const out = await processImage(req.file.buffer);
    res.json({ image: out.image, thumb: out.thumb });
  } catch (e) {
    res.status(400).json({ error: "이미지 처리 중 오류: " + e.message });
  }
});

app.get("/api/my/products", requireShop, (req, res) => {
  const rows = db
    // 고객 화면과 같은 순서로 — 자리(카테고리›브랜드›하위분류)끼리 묶고, 그 안은 정한 순서대로
    .prepare("SELECT * FROM products WHERE shop_id=? AND active=1 ORDER BY category, brand, subcat, sort, id DESC")
    .all(req.shop.id);
  res.json({ products: rows, count: rows.length });
});

// 상품 업로드 (이미지 선택)
app.post("/api/my/products", requireShop, upload.single("image"), async (req, res) => {
  const { title, description, price } = req.body || {};
  let { kind } = req.body || {};
  if (!title || !String(title).trim())
    return res.status(400).json({ error: "상품명을 입력하세요." });
  kind = kind === "signature" ? "signature" : "new";

  let place;
  try { place = productPlace(req); }
  catch (e) { return res.status(400).json({ error: e.message }); }
  const { category, subcat, brand } = place;

  // 이미지: 업로드 파일이 있으면 리사이즈·압축(WebP) + 썸네일 생성, 없으면 URL 사용
  let image = req.body.imageUrl || null;
  let thumb = null;
  if (req.file) {
    try {
      const out = await processImage(req.file.buffer);
      image = out.image;
      thumb = out.thumb;
    } catch (e) {
      return res.status(400).json({ error: "이미지 처리 중 오류: " + e.message });
    }
  }

  let detail;
  try { detail = parseDetail(req.body.detail); }
  catch (e) { return res.status(400).json({ error: e.message }); }

  const info = db
    .prepare("INSERT INTO products (shop_id, title, description, price, image, thumb, kind, category, subcat, brand, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(req.shop.id, String(title).trim(), description || null, price || null, image, thumb, kind, category, subcat, brand, detail);
  const product = db.prepare("SELECT * FROM products WHERE id=?").get(Number(info.lastInsertRowid));
  res.status(201).json({ product, count: activeProductCount(req.shop.id) });
});

// 상품 수정 — 사진은 새로 올릴 때만 교체, 안 올리면 기존 사진 유지
app.patch("/api/my/products/:id", requireShop, upload.single("image"), async (req, res) => {
  const p = db.prepare("SELECT * FROM products WHERE id=? AND shop_id=? AND active=1").get(req.params.id, req.shop.id);
  if (!p) return res.status(404).json({ error: "상품을 찾을 수 없습니다." });

  const { title, description, price } = req.body || {};
  if (!title || !String(title).trim())
    return res.status(400).json({ error: "상품명을 입력하세요." });
  const kind = req.body.kind === "signature" ? "signature" : "new";

  let place;
  try { place = productPlace(req); }
  catch (e) { return res.status(400).json({ error: e.message }); }

  let { image, thumb } = p;
  if (req.file) {
    try {
      const out = await processImage(req.file.buffer);
      image = out.image;
      thumb = out.thumb;
    } catch (e) {
      return res.status(400).json({ error: "이미지 처리 중 오류: " + e.message });
    }
  }

  let detail;
  try { detail = parseDetail(req.body.detail); }
  catch (e) { return res.status(400).json({ error: e.message }); }

  db.prepare(
    "UPDATE products SET title=?, description=?, price=?, image=?, thumb=?, kind=?, category=?, subcat=?, brand=?, detail=? WHERE id=?"
  ).run(String(title).trim(), description || null, price || null, image, thumb, kind,
        place.category, place.subcat, place.brand, detail, p.id);
  res.json({ product: db.prepare("SELECT * FROM products WHERE id=?").get(p.id) });
});

/* 진열 순서 한 칸 옮기기 — 같은 자리(카테고리·브랜드·하위분류) 안에서만 움직인다 */
app.post("/api/my/products/:id/move", requireShop, (req, res) => {
  const p = db.prepare("SELECT * FROM products WHERE id=? AND shop_id=? AND active=1").get(req.params.id, req.shop.id);
  if (!p) return res.status(404).json({ error: "상품을 찾을 수 없습니다." });
  const group = db
    .prepare(
      `SELECT id FROM products WHERE shop_id=? AND active=1
         AND IFNULL(category,'')=IFNULL(?,'') AND IFNULL(brand,'')=IFNULL(?,'') AND IFNULL(subcat,'')=IFNULL(?,'')
       ORDER BY sort, id DESC`
    )
    .all(req.shop.id, p.category, p.brand, p.subcat);
  const i = group.findIndex((x) => x.id === p.id);
  const j = i + (req.body && req.body.dir === "down" ? 1 : -1);
  if (i < 0 || j < 0 || j >= group.length) return res.json({ ok: true });
  group.splice(j, 0, group.splice(i, 1)[0]);
  const up = db.prepare("UPDATE products SET sort=? WHERE id=?");
  group.forEach((x, k) => up.run(k + 1, x.id)); // 1부터 다시 매긴다 (새 상품의 0 은 늘 맨 위)
  res.json({ ok: true });
});

app.delete("/api/my/products/:id", requireShop, (req, res) => {
  const p = db.prepare("SELECT * FROM products WHERE id=? AND shop_id=?").get(req.params.id, req.shop.id);
  if (!p) return res.status(404).json({ error: "상품을 찾을 수 없습니다." });
  db.prepare("UPDATE products SET active=0 WHERE id=?").run(p.id);
  res.json({ ok: true, count: activeProductCount(req.shop.id) });
});

/* =======================================================================
   카테고리 관리 — 본사(platform)·직영(official) 계정이 직접 고친다.
   목록은 settings 테이블에 JSON 한 줄로 저장된다 (db.js).
   ======================================================================= */
function requireOwner(req, res, next) {
  requireAuth(req, res, () => {
    if (req.shop.role !== "platform" && req.shop.role !== "official")
      return res.status(403).json({ error: "본사 또는 직영 계정만 사용할 수 있습니다.", code: "ROLE" });
    next();
  });
}

/* 이미지 주소는 사이트 안 경로나 http(s) 만 (javascript: 등 차단) */
function catImage(v) {
  const u = String(v == null ? "" : v).trim();
  if (!u) return null;
  if (!/^(assets\/|\/assets\/|\/uploads\/|https?:\/\/)/.test(u))
    throw new Error("이미지 주소가 올바르지 않습니다.");
  return u;
}
/* 하위분류·브랜드 공통 정리 (imgKey: 'image' | 'logo') */
function catOptions(raw, label, imgKey) {
  const list = Array.isArray(raw) ? raw : [];
  if (list.length > 60) throw new Error(label + "은(는) 60개까지입니다.");
  const seen = new Set();
  return list.map((o) => {
    const id = String((o && o.id) || "").trim();
    const name = String((o && o.name) || "").trim();
    if (!/^[a-z0-9_-]{1,32}$/.test(id)) throw new Error(label + " 값이 올바르지 않습니다.");
    if (!name) throw new Error(label + " 이름을 입력하세요.");
    if (seen.has(id)) throw new Error(label + " 가 중복됐습니다: " + name);
    seen.add(id);
    const out = { id, name };
    // 검색용 다른 이름 (예: CHANEL → 샤넬) — 화면에는 안 보이고 검색에서만 쓴다
    const alias = String((o && o.alias) || "").trim().slice(0, 60);
    if (alias) out.alias = alias;
    const img = catImage(o && o[imgKey]);
    if (img) out[imgKey] = img;
    return out;
  });
}
function cleanCategories(raw) {
  if (!Array.isArray(raw) || !raw.length) throw new Error("카테고리가 비어 있습니다.");
  if (raw.length > 20) throw new Error("대분류는 20개까지입니다.");
  const seen = new Set();
  return raw.map((c) => {
    const id = String((c && c.id) || "").trim();
    const name = String((c && c.name) || "").trim();
    if (!/^[a-z0-9_-]{1,32}$/.test(id)) throw new Error("대분류 값이 올바르지 않습니다.");
    if (!name) throw new Error("대분류 이름을 입력하세요.");
    if (seen.has(id)) throw new Error("대분류가 중복됐습니다: " + name);
    seen.add(id);
    const out = {
      id, name, mode: "direct",
      icon: String((c && c.icon) || "").trim() || null,
      subcats: catOptions(c && c.subcats, "하위분류", "image"),
      brands: catOptions(c && c.brands, "브랜드", "logo"),
    };
    const img = catImage(c && c.image);
    if (img) out.image = img;
    if (c && c.consult) out.consult = true;
    if (c && c.hidden) out.hidden = true;   // 고객 첫 화면에서 숨김 (상품·설정은 그대로)
    return out;
  });
}
/* 상품이 걸려 있는 칸은 못 지운다 — 지우면 그 상품이 고객 화면에서 사라지기 때문 */
function countProducts(where, args) {
  return db.prepare(`SELECT COUNT(*) AS n FROM products WHERE active=1 AND ${where}`).get(...args).n;
}
function blockIfUsed(oldList, next) {
  const byId = new Map(next.map((c) => [c.id, c]));
  for (const old of oldList) {
    const now = byId.get(old.id);
    if (!now) {
      const n = countProducts("category=?", [old.id]);
      if (n) throw new Error(`'${old.name}' 에 상품 ${n}개가 있어 지울 수 없습니다. 상품을 먼저 옮기거나 지워주세요.`);
      continue;
    }
    for (const sub of old.subcats || [])
      if (!(now.subcats || []).some((x) => x.id === sub.id)) {
        const n = countProducts("category=? AND subcat=?", [old.id, sub.id]);
        if (n) throw new Error(`'${old.name} > ${sub.name}' 에 상품 ${n}개가 있어 지울 수 없습니다.`);
      }
    for (const br of old.brands || [])
      if (!(now.brands || []).some((x) => x.id === br.id)) {
        const n = countProducts("category=? AND brand=?", [old.id, br.id]);
        if (n) throw new Error(`'${old.name} > ${br.name}' 에 상품 ${n}개가 있어 지울 수 없습니다.`);
      }
  }
}

app.get("/api/admin/categories", requireOwner, (req, res) => {
  const counts = {};
  for (const r of db
    .prepare("SELECT category AS c, subcat AS s, brand AS b, COUNT(*) AS n FROM products WHERE active=1 AND category IS NOT NULL GROUP BY c, s, b")
    .all()) {
    const k = counts[r.c] || (counts[r.c] = { total: 0, subcats: {}, brands: {} });
    k.total += r.n;
    if (r.s) k.subcats[r.s] = (k.subcats[r.s] || 0) + r.n;
    if (r.b) k.brands[r.b] = (k.brands[r.b] || 0) + r.n;
  }
  res.json({ categories: getCategories(), counts });
});

app.put("/api/admin/categories", requireOwner, (req, res) => {
  try {
    const next = cleanCategories((req.body || {}).categories);
    blockIfUsed(getCategories(), next);
    setCategories(next);
    res.json({ categories: next });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

/* 나이스 URL: /admin → 관리자 페이지 */
app.get("/admin", (req, res) => {
  res.setHeader("Cache-Control", "no-cache"); // 위와 같은 이유
  res.sendFile(path.join(__dirname, "public", "admin.html"));
});

/* multer/기타 에러 핸들러 */
app.use((err, req, res, next) => {
  if (err) return res.status(400).json({ error: err.message || "요청 처리 중 오류" });
  next();
});

/* 한 번만 도는 보수 작업 — 예전에 정사각으로 잘라 저장한 썸네일을 원본 비율로 다시 만든다.
   상세용 원본(image)이 그대로 남아 있어서 거기서 다시 뽑는다. 끝나면 표시해 두고 다신 안 한다. */
async function rebuildThumbs() {
  if (db.prepare("SELECT value FROM settings WHERE key='thumbs_rebuilt'").get()) return;
  const rows = db.prepare("SELECT id, image FROM products WHERE active=1 AND image LIKE '/uploads/%'").all();
  let done = 0;
  for (const r of rows) {
    const src = path.join(UPLOAD_DIR, path.basename(r.image));
    try {
      if (!fs.existsSync(src)) continue;
      const m = await sharp(src).metadata();
      if (m.width === m.height) continue; // 원본이 정사각이면 잘린 적이 없다
      const name = path.basename(r.image).replace(/\.webp$/i, "") + "_thumb.webp";
      await sharp(src)
        .resize({ width: 500, height: 500, fit: "inside", withoutEnlargement: true })
        .webp({ quality: 72 })
        .toFile(path.join(UPLOAD_DIR, name));
      db.prepare("UPDATE products SET thumb=? WHERE id=?").run("/uploads/" + name, r.id);
      done++;
    } catch (e) { /* 한 장이 실패해도 나머지는 계속 */ }
  }
  db.prepare("INSERT INTO settings (key, value) VALUES ('thumbs_rebuilt', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .run(String(done));
  console.log(`썸네일 ${done}장을 원래 비율로 다시 만들었습니다.`);
}

/* 한 번만 도는 보수 작업 — 가격 칸에 '공식 홈 참고'로 들어간 상품을 '가격 문의'로 바꾼다.
   끝나면 표시해 두고 다신 안 한다. */
function renameShops() {
  if (db.prepare("SELECT value FROM settings WHERE key='shop_renamed'").get()) return;
  const up = db.prepare("UPDATE shops SET name=? WHERE role=? AND name LIKE '베플리카%'");
  const n = up.run("명품이야기", "official").changes + up.run("명품이야기 본사", "platform").changes;
  db.prepare("INSERT INTO settings (key, value) VALUES ('shop_renamed', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .run(String(n));
  console.log(`가게명 ${n}개를 바꿨습니다.`);
}

function relabelPrices() {
  if (db.prepare("SELECT value FROM settings WHERE key='price_relabel'").get()) return;
  const n = db.prepare("UPDATE products SET price='가격 문의' WHERE price='공식 홈 참고'").run().changes;
  db.prepare("INSERT INTO settings (key, value) VALUES ('price_relabel', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .run(String(n));
  console.log(`가격 ${n}개를 '가격 문의'로 바꿨습니다.`);
}

app.listen(PORT, () => {
  console.log(`JEM 서버 실행 → http://localhost:${PORT}`);
  console.log(`관리자 페이지 → http://localhost:${PORT}/admin`);
  renameShops();
  relabelPrices();
  rebuildThumbs().catch((e) => console.error("썸네일 재생성 실패:", e.message));
});
