// Сценарий: терминально удалённый аккаунт (USER_DEACTIVATED / «deleted by the
// user») — пурж как в отстойнике restricted (решение владельца 2026-12-17,
// план docs/plans/2026-12-17-dead-cleanup.md). Покрывает: детектор вердикта,
// полный пурж через applyStockVerdict (событие + витрина/прокси/restore/inbox +
// строка аккаунта + release managed-слота на заглушке), тот же путь через
// runIntakeRestingCheck, и фейл-сейв: живая покупка на лот откладывает пурж.
import { applyStockVerdict } from '../../services/intake-stock.service.js';
import { runIntakeRestingCheck } from '../../jobs/intake-resting.job.js';
import {
    assert, makeMockSupabase, restingTables, ME_ONLINE, noSleep, UB_ID, PROXY_ID, OWNER
} from './shared.js';

const DELETED_REASON = 'The current account was deleted by the user. (caused by users.GetUsers)';
const deletedResult = {
    status: 'error',
    reason: DELETED_REASON,
    details: { botfather_reason: 'USER_DEACTIVATED', restriction_reason: DELETED_REASON },
    me: ME_ONLINE
};

function makeProxyStub() {
    const released = [];
    return {
        released,
        async releaseManagedProxy(record) {
            released.push(record);
            return true;
        }
    };
}

export async function runRestingDeletedPurge() {
console.log('— applyStockVerdict: deleted (USER_DEACTIVATED) → пурж отстойника —');

// 1. Прямой вызов applyStockVerdict со стабом прокси-сервиса: полный пурж.
{
    const tables = restingTables();
    // В проде у restore-источника заполнен owner_id — пурж фильтрует по нему.
    tables.userbot_restore_sources[0] = { ...tables.userbot_restore_sources[0], owner_id: OWNER };
    const supabase = makeMockSupabase(tables);
    const proxyStub = makeProxyStub();
    const verdict = await applyStockVerdict(supabase, {}, {
        account: restingTables().tg_accounts[0],
        result: deletedResult,
        checkedAt: new Date().toISOString(),
        eventSource: 'intake_resting',
        managedProxyService: proxyStub
    });

    assert(verdict.verdictStatus === 'deleted' && verdict.purged === true && verdict.quarantined === true, 'вердикт deleted/purged');
    assert(supabase._tables.tg_accounts.length === 0, 'строка аккаунта удалена');
    assert(supabase._tables.proxies.length === 0, 'прокси удалён');
    assert(supabase._tables.userbot_restore_sources.length === 0, 'restore-источник удалён');
    const events = supabase._tables.telegram_error_events;
    assert(events.length === 1, 'одно событие в аудит');
    assert(events[0].restriction_kind === 'account_deleted' && events[0].is_restriction === true, 'event kind account_deleted/is_restriction');
    assert(events[0].event_source === 'intake_resting', 'event_source из вызова');
    assert(proxyStub.released.length === 1
        && proxyStub.released[0].port === 45817
        && proxyStub.released[0].username === 'mp_test', 'release managed-слота вызван с реквизитами прокси');
}

// 2. Тот же путь через runIntakeRestingCheck (прокси без manual_admin —
//    release не зовётся, реальный ManagedProxyService не трогает файлы).
{
    const tables = restingTables();
    tables.proxies[0] = { ...tables.proxies[0], provision_source: 'stock_admin' };
    const supabase = makeMockSupabase(tables);
    await runIntakeRestingCheck(supabase, {}, {
        checkFn: async () => ({ ...deletedResult }),
        sleepFn: noSleep
    });

    assert(supabase._tables.tg_accounts.length === 0, 'джоба: строка аккаунта удалена');
    assert(supabase._tables.proxies.length === 0, 'джоба: прокси удалён');
    const events = supabase._tables.telegram_error_events;
    assert(events.length === 1 && events[0].restriction_kind === 'account_deleted', 'джоба: одно account_deleted-событие');
}

// 3. Фейл-сейв отстойника: живая покупка на лот — пурж откладывается,
//    аккаунт остаётся в карантине как error.
{
    const tables = restingTables({
        shop_item_assets: [{ shop_item_id: 'item-1', asset_type: 'userbot', asset_id: UB_ID }],
        shop_purchases: [{ id: 'p-1', shop_item_id: 'item-1', status: 'paid', ownership_transfer_status: 'pending' }]
    });
    const supabase = makeMockSupabase(tables);
    const verdict = await applyStockVerdict(supabase, {}, {
        account: restingTables().tg_accounts[0],
        result: deletedResult,
        checkedAt: new Date().toISOString(),
        eventSource: 'intake_resting',
        managedProxyService: makeProxyStub()
    });

    assert(verdict.verdictStatus === 'error' && !verdict.purged, 'пурж отложен — обычный error-вердикт');
    assert(supabase._tables.tg_accounts.length === 1, 'аккаунт сохранён до закрытия покупки');
    assert(supabase._tables.tg_accounts[0].runtime_status === 'error', 'статус error');
    assert(supabase._tables.tg_accounts[0].runtime_error === DELETED_REASON, 'причина записана');
    assert(supabase._tables.proxies.length === 1, 'прокси сохранён (пурж отложен)');
    assert(supabase._tables.telegram_error_events.length === 0, 'без account_deleted-события при отложенном пурже');
}

// 4. Мёртвая сессия живого аккаунта (AUTH_KEY_INVALID) — НЕ терминальная
//    смерть: expired-путь, ничего не удаляется.
{
    const supabase = makeMockSupabase(restingTables());
    await applyStockVerdict(supabase, {}, {
        account: restingTables().tg_accounts[0],
        result: { status: 'expired', reason: 'AUTH_KEY_INVALID: сессия отозвана.', details: null, me: null },
        checkedAt: new Date().toISOString(),
        eventSource: 'intake_resting',
        managedProxyService: makeProxyStub()
    });

    assert(supabase._tables.tg_accounts.length === 1, 'expired: аккаунт сохранён');
    assert(supabase._tables.proxies.length === 1, 'expired: прокси сохранён');
}
}
