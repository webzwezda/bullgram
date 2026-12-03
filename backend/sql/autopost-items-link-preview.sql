-- Миграция 20261204000001 (применена через Supabase MCP 2026-12-04).
-- SQL-копия по конвенции backend/sql/ — схема не должна жить только в проде.
-- link_preview: показывать ли webpage-preview (og-карточку ссылки) у текстового
-- поста. Исторически sender.js хардкодил disable_web_page_preview: true —
-- тикерам/сводкам превью источника не нужно. Рецензиям «Новостей дня»
-- (bullrun) превью с og:image статьи нужно, поэтому флаг — per-post
-- через post_create(link_preview), дефолт false = прежнее поведение.
alter table public.autopost_items add column if not exists link_preview boolean not null default false;

comment on column public.autopost_items.link_preview is
    'Разрешить webpage-preview у текстового поста (sendMessage без disable_web_page_preview). По умолчанию false. Превью строится из последней URL-сущности в caption (markdown-гиперссылки считаются).';
