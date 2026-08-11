#!/usr/bin/env node
/**
 * نقل مفاتيح Redis من حساب Upstash إلى حساب آخر (عبر REST API)
 *
 * الإعداد:
 *   export SRC_URL="https://old-xxxx.upstash.io"
 *   export SRC_TOKEN="AX...."
 *   export DST_URL="https://new-yyyy.upstash.io"
 *   export DST_TOKEN="AY...."
 *
 * الاستخدام:
 *   node migrate.js --dry-run              # معاينة بدون كتابة (ابدأ بهذا)
 *   node migrate.js --prefix guess:        # ينقل المفاتيح اللي تبدأ بـ guess: فقط
 *   node migrate.js --prefix guess: --go   # التنفيذ الفعلي
 *   node migrate.js --go --overwrite       # يمسح المفتاح في الوجهة قبل النسخ
 */

const SRC = { url: trim(process.env.SRC_URL), token: process.env.SRC_TOKEN };
const DST = { url: trim(process.env.DST_URL), token: process.env.DST_TOKEN };

function trim(u) {
  return (u || "").replace(/\/$/, "");
}

for (const [name, db] of [["SRC", SRC], ["DST", DST]]) {
  if (!db.url || !db.token) {
    console.error(`❌ ناقص ${name}_URL أو ${name}_TOKEN`);
    process.exit(1);
  }
}

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const val = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);

const PREFIX = val("--prefix", "*") === "*" ? "*" : val("--prefix") + "*";
const GO = flag("--go");
const OVERWRITE = flag("--overwrite");
const CHUNK = 400; // عدد العناصر في كل دفعة كتابة

// ── تنفيذ أمر واحد ────────────────────────────────────────────
async function cmd(db, command) {
  const res = await fetch(db.url, {
    method: "POST",
    headers: { Authorization: `Bearer ${db.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(command.map(String)),
  });
  const json = await res.json();
  if (json.error) throw new Error(`${command[0]}: ${json.error}`);
  return json.result;
}

// ── تنفيذ عدة أوامر دفعة واحدة ───────────────────────────────
async function pipeline(db, commands) {
  if (!commands.length) return [];
  const res = await fetch(`${db.url}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${db.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(commands.map((c) => c.map(String))),
  });
  const json = await res.json();
  if (json.error) throw new Error(json.error);
  const failed = (json || []).filter((r) => r && r.error);
  if (failed.length) throw new Error(failed.map((f) => f.error).join(" | "));
  return json;
}

// ── جلب كل المفاتيح عبر SCAN ─────────────────────────────────
async function scanAll(db, match) {
  const keys = [];
  let cursor = "0";
  do {
    const [next, batch] = await cmd(db, ["SCAN", cursor, "MATCH", match, "COUNT", 200]);
    keys.push(...batch);
    cursor = next;
  } while (cursor !== "0");
  return [...new Set(keys)];
}

function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

// ── بناء أوامر الكتابة حسب نوع المفتاح ───────────────────────
async function buildWrites(key, type) {
  const writes = [];

  if (type === "string") {
    writes.push(["SET", key, await cmd(SRC, ["GET", key])]);
  } else if (type === "list") {
    const items = await cmd(SRC, ["LRANGE", key, 0, -1]);
    for (const part of chunk(items, CHUNK)) writes.push(["RPUSH", key, ...part]);
  } else if (type === "set") {
    const items = await cmd(SRC, ["SMEMBERS", key]);
    for (const part of chunk(items, CHUNK)) writes.push(["SADD", key, ...part]);
  } else if (type === "zset") {
    const flat = await cmd(SRC, ["ZRANGE", key, 0, -1, "WITHSCORES"]);
    const pairs = [];
    for (let i = 0; i < flat.length; i += 2) pairs.push([flat[i + 1], flat[i]]); // score, member
    for (const part of chunk(pairs, CHUNK)) writes.push(["ZADD", key, ...part.flat()]);
  } else if (type === "hash") {
    const h = await cmd(SRC, ["HGETALL", key]);
    const flat = Array.isArray(h) ? h : Object.entries(h).flat();
    for (const part of chunk(flat, CHUNK * 2)) writes.push(["HSET", key, ...part]);
  } else {
    return null; // نوع غير مدعوم
  }

  // الحفاظ على مدة الانتهاء
  const pttl = await cmd(SRC, ["PTTL", key]);
  if (pttl > 0) writes.push(["PEXPIRE", key, pttl]);

  return writes;
}

// ── التشغيل ──────────────────────────────────────────────────
async function main() {
  console.log(`🔎 البحث عن المفاتيح: ${PREFIX}`);
  const keys = await scanAll(SRC, PREFIX);
  console.log(`   وُجد ${keys.length} مفتاح\n`);

  if (!GO) console.log("⚠️  وضع المعاينة — ما راح يُكتب شيء. أضف --go للتنفيذ.\n");

  let done = 0, skipped = 0, failed = 0;

  for (const key of keys) {
    const type = await cmd(SRC, ["TYPE", key]);

    try {
      const writes = await buildWrites(key, type);
      if (!writes) {
        console.log(`⏭️  ${key} — نوع غير مدعوم (${type})`);
        skipped++;
        continue;
      }

      const count = writes.filter((w) => w[0] !== "PEXPIRE").reduce((n, w) => n + w.length - 2, 0);

      if (!GO) {
        console.log(`   ${key} (${type}) — ${count} عنصر`);
        continue;
      }

      const exists = await cmd(DST, ["EXISTS", key]);
      if (exists) {
        if (!OVERWRITE) {
          console.log(`⏭️  ${key} — موجود في الوجهة (استخدم --overwrite)`);
          skipped++;
          continue;
        }
        await cmd(DST, ["DEL", key]);
      }

      await pipeline(DST, writes);
      console.log(`✅ ${key} (${type}) — ${count} عنصر`);
      done++;
    } catch (e) {
      console.log(`❌ ${key} — ${e.message}`);
      failed++;
    }
  }

  console.log(`\n${GO ? "انتهى" : "المعاينة انتهت"}: ${done} منقول، ${skipped} متخطى، ${failed} فشل`);
  if (GO) console.log("👉 تحقق من الوجهة: LLEN guess:entries");
}

main().catch((e) => {
  console.error("❌", e.message);
  process.exit(1);
});
