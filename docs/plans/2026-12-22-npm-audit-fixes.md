# План: фикс npm-audit находок (Audit Weekly 2026-12-21)

Сигнал: письмо GitHub «Audit Weekly: All jobs have failed» (run 50817140634,
21.12.2026). Воркфлоу штатный (полный `npm audit` по всем lockfiles, dev+prod,
non-blocking), но находки свежие и задевают **prod-дерево** — соответственно
`gate-08` (блокирующий гейт, PR) тоже красный: любой следующий PR не пройдёт.
Владелец: агент (дежурство 22.12.2026).

## Факты (npm audit --package-lock-only на 2026-12-22)

Prod high/critical (gate-08 FAIL):
- backend: `tar` transitive (sqlite3→node-gyp@12.4.0→tar@7.5.22) — куча high;
  `ws` 8.21.0 (direct, fix 8.23.4); `~@ton/ton→zod` — уже в baseline (GHSA-mrhx-c7xc-m3w5).
- admin-v2/userbot-v2/bots-v2/treasury-v2/profile-v2: `vite` 6.x critical
  (fix 6.4.6), `react-router-dom`/`react-router` high (fix 7.18.8 в семье 7.x),
  `cross-spawn` critical transitive (7.1.2), `ws` high (8.23.4).
- site-v2: то же + `react-router-dom` ^6.28.1 (high, фикса в 6.x нет — нужен
  переход на 7.18.8), `cross-spawn`, `vite`, `ws`.
- docs-site/blog-site: `ws` high.
Dev moderate (weekly full-audit): semver, minimatch, @ts-morph/common,
shadcn/ts-morph, css-what.

Дополнительно найдено: Weekly-воркфлоу был красным КАЖДУЮ неделю с момента
создания (09.11–21.12) — гонял сырой `npm audit`, не учитывая осознанный
baseline (zod/@ton/ton), т.е. вечный красный крестик без нового сигнала.

## Чек-лист

- [x] 1. `npm audit fix` по всем рантаймам: backend (ws 8.23.4, tar 7.5.24,
      semver 7.8.6); admin-v2/userbot-v2/bots-v2/treasury-v2/profile-v2 —
      закрыли всё дерево (vite 6.4.6, react-router-dom 7.18.5/7.18.8,
      cross-spawn 7.1.2, ws 8.23.4, семвер/minimatch/shadcn-хвосты);
      docs-site и blog-site — закрыли всё дерево.
- [x] 2. Прямые зависимости: поднял нижние границы `vite` ^6.4.6 во всех шести
      аппах, `react-router-dom` ^7.18.8 (^7.18.5 для admin-v2) в пяти v7-аппах,
      `ws` ^8.23.4 в backend. Lock-корни синхронизированы (`npm install
      --package-lock-only`).
- [x] 3. site-v2: `react-router-dom` ^6.28.1 → ^7.18.8; API в коде — только
      BrowserRouter/Routes/Route/NavLink/Navigate/Outlet/useLocation/
      useNavigate/useParams (v7 declarative-режим совместим). `build:site` ✅.
- [x] 4. backend tar: `overrides: { "tar": "^8.1.12" }` в package.json
      (sqlite3@6.0.1 требует ^7.5.10 — фиксов нет; node-gyp@13 уже на
      tar ^8.0.2, наш node-gyp@12.4.0 с tar 8 совместим). Запись в BACKLOG §44
      (пересмотреть при обновлении sqlite3/node-gyp).
- [x] 5. `node ops/scripts/ci/npm-audit.mjs` → gate-08 PASS (все 10 рантаймов;
      backend — OK через baseline zod/@ton/ton). Полный аудит: 9 рантаймов
      clean, backend — только 2 записи zod/@ton/ton по baseline.
- [x] 6. Weekly: написан `ops/scripts/ci/npm-audit-weekly.mjs` (полный аудит,
      учитывает задокументированный baseline, печатает неразобранные находки и
      exit 1; unused-baseline — NOTE). `audit-weekly.yml` переведён на него.
      Проверено: pass на текущем дереве; FAIL с перечислением zod/@ton/ton при
      пустом baseline (восстановлен). Доки: `docs/dev/security-ritual.md` §7 +
      история ритуала.
- [x] 7. Верификация: `./ops/scripts/ci/run-all-gates.sh` — ALL 8 GATES PASSED
      (вкл. все 29 сьютов backend, gate-02 docs-integrity, gate-07 ratchet,
      gate-08); `npm run build:v2` (6 SPA) ✅; docs-site build ✅; blog-site
      build ✅; sqlite3 на tar 8 работает (сьюты intake/tdata, пишущие через
      sqlite3, прошли).
- [x] 8. Коммит/пуш `c371e06` → деплой push-to-main (run 50967998113)
      успешен (smoke HTTP 200); прод: pm2 online, `npm ls tar` = 8.1.12
      (override под sqlite3/node-gyp), ws 8.23.4, app.err.jsonl пуст, все
      маршруты (`/`, `/shop`, `/create`, `/pay/*`, `/access-request` + 5 аппов)
      → 200. Audit Weekly запущен вручную после деплоя (run 50968655337) —
      **passed**, полное дерево чисто (backend: 2 записи zod/@ton/ton по baseline).

## Review

- Изменены package.json + package-lock.json всех 10 рантаймов (кроме
  blog-site package.json — только lock), `.github/workflows/audit-weekly.yml`,
  новые `ops/scripts/ci/npm-audit-weekly.mjs`, доки (`security-ritual.md`,
  `BACKLOG.md` §44, этот план).
- Остаточные находки: backend zod через @ton/ton — осознанный baseline
  (апстримного фикса нет; @ton/ton 16.3.0 latest всё ещё требует zod ^3.21.4).
- Риски: site-v2 перешёл на react-router-dom v7 (major); сборка прошла,
  поведение — post-deploy проверка прод-маршрутов `/pay`, `/shop`, `/create`,
  `/access-request` (smoke деплоя проверяет `/`).
- Риск tar 8 override: sqlite3 на чистой машине (деплой) — `npm ci` поставит
  tar 8; prebuild-install sqlite3 совместим (локальный прогон сьютов ок),
  на проде проверить `npm ls tar`/старт.
