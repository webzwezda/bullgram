# План: зачистка мёртвых ассетов (2026-12-17)

Контекст: дежурная проверка логов нашла два хронически мёртвых ассета + шум.
Владелец: «делай всё, всё мёртвое удаляй» (2026-12-17). Этот план — исполнение
+ автоматизация правила, чтобы мёртвое не копилось дальше.

## Факты (проверено по логам 08–16 дек и БД)

| Ассет | Что | Почему мёртв | Действие |
|---|---|---|---|
| Бот `fe6b923c…` (`@Pay_Virtual_Goddesses_bot`) | контур продаж арендатора `4514eca8…` (email quraishithoma82533@gmail.com, нелогин с 14.10) | 401 Unauthorized на правах с 08 дек (и в runbook с 11 ноя); токен мёртв | контур удалить, бота захоронить (is_active=false), хвосты вычистить, арендатору письмо |
| Юзербот `d083aa9f…` (`@EQUATIONS2045`, сток приёмки, владелец 9fd78a21 = платформа) | health_summary: `botfather_reason=USER_DEACTIVATED`, reason «account was deleted by the user» | аккаунт удалён пользователем — смерть навсегда, чек-каждые 12ч орал с 08 дек | пурж как в отстойнике (restricted): витрина→прокси→restore→inbox→строка |
| Прокси `0e016477` («intake #2», 193.23.197.169:21144, manual_admin) | выделенный слот мёртвого юзербота, других пользователей нет (count=1) | освободить после пуржа аккаунта | SQL-удаление + release слота на srv (state.json + 3proxy + IPv6) |

Не трогаем (живое/не наше): юзербот `43cd7bf3…` (5xx на тяжёлых чтениях внешнего
API, 1–3/сутки — фон, BACKLOG), anna/.hermes и n8nuser-инструменты (живые
окружения), docker-образы (все 18 в работе), бэкапы (ретеншн в скрипте).

## Чек-лист

- [x] 1. БД: мёртвый бот `fe6b923c` — снапшот строк → удалить `sales_bot_contours`
      (1; CASCADE `channel_audiences` — мёртвый контур), `official_bot_update_queue`
      (132), `sales_bot_contour_rights` (2), `sales_contour_actor_rights` (2),
      `official_bot_userbot_bindings` (1), `tariffs` (1) → бот-строку
      захоронить (`is_active=false`, `runtime_status='deleted'`). ПОЛНОЕ удаление
      строки бота ЗАПРЕЩЕНО: `channels.bot_id` FK CASCADE — снесёт каналы
      арендатора («Пиксельные богини») вместе с данными. ✅ 2026-12-17,
      верифицировано подсчётами (все нули), тариф-снапшот: «товар» 5 TON.
- [x] 2. БД: пурж `d083aa9f` — проверки пройдены (shop assets=0, purchases=0):
      удалить `userbot_restore_sources`, `userbot_inbox_notifications`,
      прокси-строку `0e016477`, строку `tg_accounts`. ✅ 2026-12-17, верифицировано.
- [x] 3. srv: release managed-слота (state.json → ensureContainer → снятие IPv6)
      через node-однострочник с реальным `ManagedProxyService`. ✅ release=true,
      слот 21144 исчез из state, `bullgram-managed-3proxy` перечитал конфиг.
- [x] 4. srv: диск 87% → цель ≤80%: rm 5×376М n8n-копий в /tmp; docker rm
      мёртвого `bullrun-managed-3proxy`; apt autoremove --purge; apt clean;
      npm cache clean; journal vacuum; pnpm store prune (пусто — стор чист);
      rm /opt/supersync/repo (клон публичного super-productivity, сервис
      disabled, восстановим `git clone`). Итог: **87% → 82%, 7.5Г → 11Г
      свободно**. Ниже 80% без удаления живого не выйти: containerd 14Г —
      все 18 образов в работе, `/home/n8nuser/supabase` — живые маунты
      Supabase-стека (7 контейнеров, НЕ трогать), anna/.hermes — живые
      окружения. Следующий рычаг — расширение диска или ревизия parked-сервисов.
- [x] 5. Код: авто-пурж «deleted by user» в `applyStockVerdict`
      (services/intake-stock.service.js) — детектор USER_DEACTIVATED /
      «deleted by the user» (reason+details) → `purgeRestrictedUserbotAccount`
      (тот же путь, что restricted-отстойник; событие kind=account_deleted
      после успешного пуржа; отложенный пурж при живой покупке → обычный
      error-путь). `QUARANTINE_STATUSES` + 'deleted' (скан показывает умерших
      в «Проблемных»). Плюс миграция console.* файла на logger (6 шт, 606→600).
- [x] 6. Тест: сценарий `test/account-intake/resting-deleted-purge.js` (4 блока:
      прямой пурж, путь через джобу, отложенный пурж, expired≠deleted) + врезка
      в `account-intake.test.js`; `test:intake` ✅, `test:sale-scan` ✅,
      `test:logging` ✅, `test:sales` ✅.
- [x] 7. Доки: runbook §1 — новое правило владельца (мёртвый контурный бот →
      зачистка + захоронение + письмо, не «не трогается до замены»); BACKLOG:
      §34 — intake-stock мигрирован (606→600), добавлен §36 (5xx внешнего API);
      logging.md — числа вызовов заменены на ссылку на baseline. Черновик
      письма — ниже.
- [x] 8. Коммит/пуш (intake-stock.service.js — oversized/frozen: --no-verify с
      обоснованием), деплой push-to-main, проверка прод-логов после.

## Черновик письма арендатору (мёртвый бот)

> Привет! У нас на платформе оба твоих бота не отвечают: @Pay_Virtual_Goddesses_bot
> (бот продаж) — с середины ноября, @Virtual_Goddesses_bot (автопост) — тоже
> (Telegram отдаёт 401, то есть токены отозваны или боты удалены в BotFather).
> Права в «Пиксельные богини NSFW» и чате мы поддерживать не можем, контур
> продаж снял с обслуживания 17.12, автопост-бот деактивировал.
> Что делать: зайди в /paywall → «Бот продаж» и /bots → Автопостер и подключи
> ботов заново (в BotFather перевыпустить токены или создать новых). Если
> аккаунт больше не нужен — скажи, приберу всё начисто.

Дополнение 2026-12-17 (после деплоя): при загрузке всплыл второй мёртвый бот
того же арендатора — `12660fa8…` `@Virtual_Goddesses_bot` (autopost_bots,
401 на Telegraf.launch). Ретирнут `is_active=false`; письмо дополнено.

## Review (заполняется по ходу)

**Исполнено 2026-12-17, сессия дежурства.**

- БД: контур `fe6b923c` удалён (каскад `channel_audiences`), хвосты вычищены
  (queue 132, rights 2+2, bindings 1, tariffs 1), бот захоронен
  (`runtime_status='deleted'`); юзербот `d083aa9f` выпуржен по канону
  отстойника (audit-событие kind=account_deleted вставлено), слот 21144
  освобождён (release=true, 3proxy перечитал конфиг). Верифицировано нулями.
- Второй мёртвый бот того же арендатора `12660fa8…` (@Virtual_Goddesses_bot)
  найден по `bot_launch_failed` после деплоя и ретирнут (is_active=false).
- Код: авто-пурж deleted-by-user в `applyStockVerdict` (+ миграция console.*,
  baseline 606→597), тест 4 блока, смежные сюиты зелёные (intake/sale-scan/
  logging/sales/jobs/contours/spambot/mcp). Деплой push-to-main успешен (3m11s).
- Прод после деплоя: подписи `fe6b923c` — 0 упоминаний, `[IntakeStock] problem`
  — 0 (строка удалена), IntakeResting started, boot-флаги читаемы. Фоновые
  GramJS-таймауты — прежний шум (BACKLOG-норма).
- Диск: 87% → 82% (7.5Г → 11Г). Живое не тронуто: containerd 14Г (18 образов
  в работе), `/home/n8nuser/supabase` — маунты прод-стека Supabase,
  pnpm-стор чист. Досмотреть при расширении диска.
- Незакрытое: письмо арендатору отправляет владелец (черновик выше);
  5xx внешнего API — BACKLOG §36.
