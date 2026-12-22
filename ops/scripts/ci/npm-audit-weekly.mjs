// Audit Weekly: полный npm audit (prod + dev) по всем lockfiles с учётом
// задокументированного baseline (npm-audit-baseline.json).
//
// Зачем отдельно от gate-08: gate-08 (npm-audit.mjs) — блокирующий PR-гейт
// только по prod high/critical. Weekly — сигнал «посмотреть всё дерево»
// (включая dev и moderate/low), поэтому красный крестик = есть неразобранные
// находки. Исключения — те же, что в baseline (осознанные, с обоснованием:
// апстримного фикса нет). Без учёта baseline weekly вечно красный из-за
// вечного zod/@ton/ton и перестаёт быть сигналом (email-спам «all jobs failed»).
//
// Запуск: node ops/scripts/ci/npm-audit-weekly.mjs (workflow audit-weekly.yml).
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const RUNTIMES = [".", "backend", "admin-v2", "site-v2", "userbot-v2", "bots-v2", "treasury-v2", "profile-v2", "docs-site", "blog-site"];
const BASELINE_PATH = join(dirname(fileURLToPath(import.meta.url)), "npm-audit-baseline.json");

function loadBaseline() {
  try {
    return JSON.parse(readFileSync(BASELINE_PATH, "utf8"));
  } catch {
    return {};
  }
}

function ghsaIds(vuln) {
  const ids = new Set();
  for (const via of vuln.via ?? []) {
    if (typeof via === "object" && via.url) {
      const m = String(via.url).match(/GHSA-[A-Za-z0-9-]+/);
      if (m) ids.add(m[0]);
    }
  }
  return ids;
}

function viaTitles(vuln) {
  return (vuln.via ?? []).filter((v) => typeof v === "object").map((v) => v.title || v.url || "advisory");
}

const baseline = loadBaseline();
const ignored = new Set(Object.keys(baseline));
let fail = 0;
const usedIgnored = new Set();

console.log("==> Audit Weekly: npm audit (full tree, prod + dev, --package-lock-only)");

for (const rt of RUNTIMES) {
  const dir = rt === "." ? ROOT : join(ROOT, rt);
  const res = spawnSync("npm", ["audit", "--package-lock-only", "--json"], {
    cwd: dir,
    encoding: "utf8",
    timeout: 120_000,
  });
  if (res.error || !res.stdout) {
    console.error(`FAIL: ${rt}: npm audit не выполнился: ${res.error?.message ?? res.stderr?.slice(0, 200)}`);
    fail = 1;
    continue;
  }
  let report;
  try {
    report = JSON.parse(res.stdout);
  } catch {
    console.error(`FAIL: ${rt}: npm audit вернул не-json (registry недоступен?)`);
    fail = 1;
    continue;
  }

  const vulns = report.vulnerabilities ?? {};
  const memo = new Map();
  const ownBlockers = new Map();

  // Пакет может быть в отчёте «через зависимости» (via — строки с именами
  // пакетов): он покрыт baseline тогда и только тогда, когда покрыты все
  // его via-пакеты. Собственные advisory-ссылки пакета — direct.
  const evalPkg = (pkg, stack = new Set()) => {
    if (memo.has(pkg)) return memo.get(pkg);
    if (stack.has(pkg)) return { covered: true, reasons: [] };
    stack.add(pkg);
    const vuln = vulns[pkg];
    const ids = ghsaIds(vuln);
    const viaStrings = (vuln.via ?? []).filter((v) => typeof v === "string");
    const viaObjects = (vuln.via ?? []).filter((v) => typeof v === "object");

    const reasons = [];
    for (const id of ids) {
      if (ignored.has(id)) {
        usedIgnored.add(id);
      } else {
        reasons.push(`${pkg} [${vuln.severity}]: ${viaTitles(vuln).join("; ")} [${id}] fix: ${vuln.fixAvailable === true ? "npm audit fix" : typeof vuln.fixAvailable === "object" && vuln.fixAvailable ? `npm audit fix --force (${vuln.fixAvailable.version})` : "нет"}`);
      }
    }
    // Объект via без GHSA-ссылки — всё равно неразобранный advisory.
    for (const o of viaObjects) {
      if (!String(o.url || "").match(/GHSA-[A-Za-z0-9-]+/)) {
        reasons.push(`${pkg} [${vuln.severity}]: ${o.title || "advisory без GHSA"}`);
      }
    }
    // Строки via — прокси через зависимость: разбираем его покрытие.
    for (const dep of viaStrings) {
      if (!vulns[dep]) {
        reasons.push(`${pkg} [${vuln.severity}]: через ${dep} (нет в отчёте)`);
        continue;
      }
      const depEval = evalPkg(dep, stack);
      if (!depEval.covered) {
        // Не дублируем подробный блок: достаточно пометить, что причина — dep
        // (детали dep всплывут при разборе самого dep).
        reasons.push(`${pkg} [${vuln.severity}]: через ${dep}`);
      }
    }
    const covered = reasons.length === 0;
    if (!covered) ownBlockers.set(pkg, reasons);
    memo.set(pkg, { covered, reasons });
    return memo.get(pkg);
  };

  for (const pkg of Object.keys(vulns)) evalPkg(pkg);

  if (ownBlockers.size === 0) {
    const total = report.metadata?.vulnerabilities?.total ?? 0;
    console.log(`    ${rt}: OK${total > 0 ? ` (${total} закрыто baseline: ${[...usedIgnored].join(", ")})` : ""}`);
    continue;
  }

  console.error(`FAIL: ${rt}:`);
  for (const reasons of ownBlockers.values()) {
    for (const line of reasons) console.error(`  - ${line}`);
  }
  fail = 1;
}

// Исключение, которое больше не срабатывает, — повод его удалить; для
// weekly это не фейл (это прерогатива gate-08), но громко предупреждаем.
const unused = [...ignored].filter((id) => !usedIgnored.has(id));
if (unused.length > 0) {
  console.log(`NOTE: baseline-исключения без находок в этом прогоне (проверь, не пора ли удалить из npm-audit-baseline.json): ${unused.join(", ")}`);
}

if (fail) {
  console.error("Audit Weekly FAILED: есть неразобранные находки (разбор — docs/dev/security-ritual.md §7)");
  process.exit(1);
}
console.log("Audit Weekly passed: полное дерево чисто (исключения — только осознанные из baseline)");
