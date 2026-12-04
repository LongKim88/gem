/* 관리자 비밀번호 초기화
     node showcase/reset-pw.js              새 비밀번호를 만들어서 보여준다
     node showcase/reset-pw.js 새비밀번호     그 값으로 바꾼다 (8자 이상)
   배포 서버에서는 Render → Shell 에서 같은 명령을 그대로 실행하면 된다.
   DATA_DIR 을 보고 DB 를 찾으므로 로컬·배포 모두 동작한다.                  */
"use strict";
const bcrypt = require("bcryptjs");
const { db } = require("./db");

const pw = process.argv[2] || require("node:crypto").randomBytes(9).toString("base64url");
if (pw.length < 8) {
  console.error("비밀번호는 8자 이상이어야 합니다.");
  process.exit(1);
}

const { changes } = db
  .prepare("UPDATE users SET password_hash=? WHERE username='admin'")
  .run(bcrypt.hashSync(pw, 10));

if (!changes) {
  console.error("admin 계정이 없습니다. 서버를 한 번 켜면 생성됩니다.");
  process.exit(1);
}
console.log(`admin 비밀번호를 바꿨습니다 → ${pw}`);
