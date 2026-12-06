/* =========================================================================
   쇼케이스 — 데이터베이스
   기존 사이트(jem.db)와 완전히 분리된 showcase.db 를 쓴다.
   ========================================================================= */
"use strict";

const { DatabaseSync } = require("node:sqlite");
const path = require("path");
const fs = require("fs");
const bcrypt = require("bcryptjs");

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, "data");
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, "showcase.db"));
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");

/* 묶음(태그) — 피드 상단 필터 칩. 카테고리 트리가 아니라 평면 구조다. */
const TAGS = [
  { id: "golf", name: "골프" },
  { id: "luxury", name: "명품" },
  { id: "apparel", name: "의류" },
];

function init() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      username      TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at    TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS products (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      title       TEXT NOT NULL,
      brand       TEXT,
      price       TEXT,                           -- "289,000원" / "문의" 등 자유 텍스트
      summary     TEXT,                           -- 카드에 뜨는 한 줄
      tag         TEXT,                           -- golf | luxury (NULL 가능)
      image       TEXT,                           -- 대표 이미지 (상세용 1200px)
      thumb       TEXT,                           -- 카드용 500x500
      detail      TEXT,                           -- 상세 블록 JSON [{image,text}]
      pinned      INTEGER NOT NULL DEFAULT 0,     -- 1이면 피드 맨 위 고정
      active      INTEGER NOT NULL DEFAULT 1,
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS inquiries (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id  INTEGER REFERENCES products(id) ON DELETE SET NULL,
      product_title TEXT,                         -- 문의 시점 스냅샷(상품이 지워져도 남게)
      name        TEXT NOT NULL,
      contact     TEXT NOT NULL,                  -- 연락처(카톡 ID/전화/이메일 자유)
      message     TEXT,
      status      TEXT NOT NULL DEFAULT 'new',    -- new | done
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );

    /* 카테고리 — 관리자가 직접 만들고 고친다.
       고객 화면에는 설정(show_categories)을 켜야 보인다. */
    CREATE TABLE IF NOT EXISTS categories (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS settings (
      key   TEXT PRIMARY KEY,
      value TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_products_feed ON products(active, pinned, id);
    CREATE INDEX IF NOT EXISTS idx_inquiries_new ON inquiries(status, id);
  `);
  /* 이미 돌고 있는 DB 에 컬럼을 더한다. 두 번 실행해도 안전하게 먼저 확인한다. */
  const cols = db.prepare("PRAGMA table_info(products)").all().map((c) => c.name);
  if (!cols.includes("category_id"))
    db.exec("ALTER TABLE products ADD COLUMN category_id INTEGER");
  // 인덱스는 컬럼이 생긴 뒤에 만든다
  db.exec("CREATE INDEX IF NOT EXISTS idx_products_cat ON products(category_id);");
}
init();

/* ---------- 카테고리 ---------- */
const listCategories = () =>
  db.prepare("SELECT id, name FROM categories ORDER BY id").all();

/* ---------- 설정 (카톡 링크 등) ---------- */
function getSetting(key, fallback = "") {
  const r = db.prepare("SELECT value FROM settings WHERE key=?").get(key);
  return r ? r.value : fallback;
}
function setSetting(key, value) {
  db.prepare(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value"
  ).run(key, value == null ? "" : String(value));
}

/* ---------- 최초 1회: 관리자 계정 ---------- */
function seedIfEmpty() {
  const { n } = db.prepare("SELECT COUNT(*) AS n FROM users").get();
  if (n > 0) return false;
  /* 저장소가 공개라 고정 비밀번호를 쓰면 배포 즉시 남이 로그인할 수 있다.
     ADMIN_PASSWORD 를 주면 그 값, 없으면 매번 다른 임시값을 만들어 로그에만 찍는다. */
  const pw = process.env.ADMIN_PASSWORD
    || require("node:crypto").randomBytes(9).toString("base64url");
  db.prepare("INSERT INTO users (username, password_hash) VALUES (?, ?)").run(
    "admin",
    bcrypt.hashSync(pw, 10)
  );
  setSetting("kakao", "");
  setSetting("site_title", "베플리카 쇼케이스");
  console.log(`관리자 계정 생성 — admin / ${pw} (로그인 후 바로 변경하세요)`);
  return true;
}

module.exports = { db, TAGS, seedIfEmpty, getSetting, setSetting, listCategories };

if (require.main === module) seedIfEmpty();
