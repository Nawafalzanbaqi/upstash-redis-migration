#!/usr/bin/env node
/**
 * تصدير مشاركات المسابقة من Upstash Redis إلى ملف CSV
 *
 * الاستخدام:
 *   export KV_REST_API_URL="https://xxxx.upstash.io"
 *   export KV_REST_API_TOKEN="AX...."
 *   node export-results.js                 # كل المشاركات
 *   node export-results.js --dedupe        # حذف المكرر حسب رقم الجوال
 *   node export-results.js --key other:key # مفتاح مختلف
 */

const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

if (!URL_ || !TOKEN) {
  console.error("❌ لازم تضبط KV_REST_API_URL و KV_REST_API_TOKEN أولاً");
  process.exit(1);
}

const args = process.argv.slice(2);
const KEY = args.includes("--key") ? args[args.indexOf("--key") + 1] : "guess:entries";
const DEDUPE = args.includes("--dedupe");
const OUT = args.includes("--out") ? args[args.indexOf("--out") + 1] : "results.csv";

function csvCell(v) {
  if (v === null || v === undefined) return "";
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

async function main() {
  const res = await fetch(`${URL_.replace(/\/$/, "")}/lrange/${encodeURIComponent(KEY)}/0/-1`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  });

  if (!res.ok) {
    console.error(`❌ فشل الطلب: ${res.status} ${await res.text()}`);
    process.exit(1);
  }

  const raw = (await res.json()).result || [];
  console.log(`📥 تم سحب ${raw.length} عنصر من ${KEY}`);

  // تحويل كل عنصر من نص JSON إلى كائن
  const rows = [];
  raw.forEach((item, i) => {
    try {
      const obj = typeof item === "string" ? JSON.parse(item) : item;
      rows.push({ _index: i, ...obj });
    } catch {
      rows.push({ _index: i, _raw: item, _error: "JSON غير صالح" });
    }
  });

  // حذف المكرر حسب رقم الجوال (يحتفظ بأول مشاركة)
  let final = rows;
  if (DEDUPE) {
    const seen = new Set();
    final = rows.filter((r) => {
      const p = (r.phone || "").trim();
      if (!p) return true;
      if (seen.has(p)) return false;
      seen.add(p);
      return true;
    });
    console.log(`🧹 تم حذف ${rows.length - final.length} مشاركة مكررة`);
  }

  // تجميع كل الأعمدة الموجودة في أي صف
  const cols = [];
  for (const r of final) for (const k of Object.keys(r)) if (!cols.includes(k)) cols.push(k);

  const lines = [cols.map(csvCell).join(",")];
  for (const r of final) lines.push(cols.map((c) => csvCell(r[c])).join(","));

  // BOM ضروري عشان العربي يظهر صح في Excel
  await require("fs/promises").writeFile(OUT, "\uFEFF" + lines.join("\r\n"), "utf8");
  console.log(`✅ تم الحفظ في ${OUT} — ${final.length} صف، ${cols.length} عمود`);
}

main().catch((e) => {
  console.error("❌", e.message);
  process.exit(1);
});
