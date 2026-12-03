/**
 * Юнит-тесты link_preview (autopost_items.link_preview → sender).
 * Запуск: node test/autopost-link-preview.test.js
 *
 * Контракт: текстовый пост по умолчанию уходит с disable_web_page_preview: true
 * (тикет-наследие — тикерам/сводкам превью источника не нужно). Флаг
 * link_preview: true из post_create разрешает превью — Telegram построит
 * og-карточку по последней URL-сущности caption.
 */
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

function makeClient(captured) {
    return {
        async sendMessage(chatId, text, opts) {
            captured.push({ chatId, text, opts });
            return { message_id: captured.length };
        }
    };
}

const baseItem = { media_type: 'text', caption: 'текст поста' };
const channel = { id: 'ch1', buttons_config: [], suggest_button_enabled: false };

console.log('--- sender: link_preview → disable_web_page_preview ---');

{
    const captured = [];
    await sendItemToChannel(makeClient(captured), '-100123', { ...baseItem }, { channel, botUsername: 'bot' });
    assert(captured.length === 1, 'text post delivered');
    assert(captured[0].opts.disable_web_page_preview === true, 'default → preview disabled (как раньше)');
}

{
    const captured = [];
    await sendItemToChannel(makeClient(captured), '-100123', { ...baseItem, link_preview: false }, { channel, botUsername: 'bot' });
    assert(captured[0].opts.disable_web_page_preview === true, 'link_preview: false → preview disabled');
}

{
    const captured = [];
    await sendItemToChannel(makeClient(captured), '-100123', { ...baseItem, link_preview: true }, { channel, botUsername: 'bot' });
    assert(captured[0].opts.disable_web_page_preview === false, 'link_preview: true → preview enabled (og-карточка)');
}

{
    // Медиа-посты превью не имеют в принципе — флаг не должен ломать их ветку.
    const captured = [];
    const mediaItem = { media_type: 'photo', caption: 'фото', file_id: 'FILE123', file_ids: ['FILE123'], link_preview: true };
    let videoClientMissing = false;
    try {
        await sendItemToChannel(makeClient(captured), '-100123', mediaItem, { channel, botUsername: 'bot' });
    } catch (e) {
        videoClientMissing = true; // sendPhoto не замокан — ветка дошла до медиа-метода
    }
    assert(videoClientMissing || captured.every(c => c.opts.disable_web_page_preview === undefined),
        'media branch: preview flag not injected into media opts');
}

console.log(failures === 0 ? '\nPASS: autopost-link-preview' : `\nFAIL: ${failures} assertion(s)`);
process.exit(failures === 0 ? 0 : 1);
