/**
 * Юнит-тесты photo_url (post_create → фото-пост).
 * Запуск: node test/autopost-photo-url.test.js
 *
 * Контракт: photo_url (публичный https-URL ≤ 2048) превращает пост в фото
 * (file_id = URL, media_type = 'photo') — Telegram скачивает картинку сам при
 * sendPhoto. Медиа-капшен жёстче текстового: ≤ 1024 знаков, иначе INVALID_PARAMS.
 */
import { createPostHandler } from '../mcp/tools/autopost/create-post.js';
import { sendItemToChannel } from '../services/autopost/sender.js';

let failures = 0;
function assert(condition, label) {
    if (condition) {
        console.log(`  ✓ ${label}`);
    } else {
        console.error(`  ✗ ${label}`);
        failures++;
    }
}

const ARGS_BASE = {
    bot_id: '86a1c9df-6b49-40ad-a670-6505062e8cb2',
    target_channel_id: '-100123',
    caption: 'текст',
    publish_now: true
};
// supabase не должен понадобиться: валидация photo_url идёт до обращения к БД.
const supabase = {
    from() { throw new Error('DB-REACHED'); }
};

console.log('--- createPostHandler: photo_url validation ---');

{
    let code = null, msg = '';
    try {
        await createPostHandler({ supabase, req: { user: { id: 'u1' } }, args: { ...ARGS_BASE, photo_url: 'http://insecure.example/x.png' } });
    } catch (e) {
        code = e.code; msg = e.message || '';
    }
    assert(code === -32602 && /public https URL/.test(msg), 'http:// → отклонён (нужен https)');
}

{
    let code = null, msg = '';
    try {
        await createPostHandler({ supabase, req: { user: { id: 'u1' } }, args: { ...ARGS_BASE, photo_url: 'https://x/' + 'a'.repeat(2100) } });
    } catch (e) {
        code = e.code; msg = e.message || '';
    }
    assert(code === -32602 && /2048/.test(msg), 'URL > 2048 → отклонён');
}

{
    let code = null, msg = '';
    try {
        await createPostHandler({ supabase, req: { user: { id: 'u1' } }, args: { ...ARGS_BASE, caption: 'ж'.repeat(1100), photo_url: 'https://ok.example/zec.png' } });
    } catch (e) {
        code = e.code; msg = e.message || '';
    }
    assert(code === -32602 && /1024/.test(msg), 'капшен 1100 при фото → отклонён (лимит медиа 1024)');
}

{
    let reachedDb = false;
    try {
        await createPostHandler({ supabase, req: { user: { id: 'u1' } }, args: { ...ARGS_BASE, photo_url: 'https://ok.example/zec.png' } });
    } catch (e) {
        reachedDb = e.message === 'DB-REACHED';
    }
    assert(reachedDb, 'валидный photo_url проходит валидацию (дошли до БД)');
}

console.log('--- sender: photo branch passes URL to sendPhoto ---');

{
    const calls = [];
    const client = {
        async sendPhoto(chatId, photo, opts) { calls.push({ chatId, photo, opts }); return { message_id: 1 }; }
    };
    const item = { media_type: 'photo', caption: 'текст', file_id: 'https://ok.example/zec.png', file_ids: ['https://ok.example/zec.png'] };
    const ids = await sendItemToChannel(client, '-100123', item, { channel: { id: 'ch', buttons_config: [], suggest_button_enabled: false }, botUsername: 'bot' });
    assert(Array.isArray(ids) && ids.length === 1, 'photo post delivered, один message_id');
    assert(calls.length === 1 && calls[0].photo === 'https://ok.example/zec.png', 'sendPhoto получил URL как photo');
    assert(calls[0].opts.caption === 'текст', 'капшен передан');
}

console.log(failures === 0 ? '\nPASS: autopost-photo-url' : `\nFAIL: ${failures} assertion(s)`);
process.exit(failures === 0 ? 0 : 1);
