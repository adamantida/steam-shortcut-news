# Аудит 0.9.6 — безопасность, баги, производительность, мусор

**Коммит:** b706b0a · **Версия:** 0.9.6 · **Дата:** 2026-12-01
**Метод:** 5 агентов (backend, frontend-core, frontend-ui, rust, build/docs), read-only, CodeGraph + чтение Markdown. Индекс синхронизирован перед стартом.
**Baseline (до аудита):** Lua 282/0, Node 159/0, typecheck OK, build OK. Аудит не менял tracked-файлы.

## Сводка

| Severity | A1 backend | A2 core | A3 ui | A4 rust | A5 build | Всего |
|---|---|---|---|---|---|---|
| critical | 0 | 0 | 0 | 1 | 0 | **1** |
| high | 2 | 1 | 1 | 4 | 1 | **9** |
| medium | 11 | 8 | 3 | 4 | 8 | **34** |
| low | 7 | 16 | 11 | 13 | 13 | **60** |
| **итого** | 20 | 25 | 15 | 22 | 22 | **104** |

## Critical и High — детали

- **A4-1 (critical, overlay/src/dx12.rs:176-184, 254-262, 492-503).** D3D12-рендер создаёт собственный `ID3D12Device`, затем требует, чтобы очередь и back buffer принадлежали именно ему, — но они принадлежат устройству игры. Условия взаимоисключающие: рендер не инициализируется (или пересобирается каждый кадр). Нарушает инвариант «никогда не создавать второе устройство». Фикс: брать устройство из back buffer/очереди, убрать `D3D12CreateDevice`.
- **A1-1 (high, backend/main.lua:1225-1233, 1690).** DLL оверлея копируется через UTF-8-хелперы с проверкой только по размеру — возможна тихая порча DLL. Фикс: `copy_binary_file` без round-trip.
- **A1-2 (high, backend/main.lua:682-737, 725-727).** `find_emulator_dll` может вернуть DLL из соседней папки библиотеки; «Исправить» запишет схему в чужую игру. Фикс: убрать «голый» fallback, требовать доказательства владения папкой.
- **A2-1 (high, frontend/core/context.ts:84-93, 102-111).** Неудачный `get_context` кэшируется как «аккаунт неизвестен» на всю сессию — владение и прогресс отключаются до перезапуска. Фикс: не кэшировать `steamid_known=false`.
- **A3-1 (high, frontend/components/page.tsx:575-585, 379-446, 894).** Клик по уже выбранному ярлыку обнуляет `newsOwner`, но эффект не перезапускается — вкладка «Новости» навсегда в спиннере. Фикс: ранний выход при `appid === selected`.
- **A4-2 (high, overlay/src/hook.rs:197-205, 287-294, 381-388).** Detour включается до публикации трамплина: первый Present может вернуть `E_FAIL`, первый `ExecuteCommandLists` — потеряться. Фикс: публиковать `original` до `enable()`.
- **A4-3 (high, overlay/src/hook.rs:325-338).** `ThreadFreeze` из-за `continue` не вызывает `Thread32Next` — каждый поток приостанавливается до 127 раз. Фикс: переставить вызов.
- **A4-4 (high, overlay/src/hook.rs:90-102, 435-464).** `QUEUES` хранит сырые указатели на очереди без проверки живости: после пересоздания устройства — use-after-free. Фикс: держать COM-ссылки/переучивать очередь.
- **A4-5 (high, overlay/src/render.rs:240-253, 274-278).** D3D11-рендер не пересоздаётся после `D2DERR_RECREATE_TARGET` — оверлей молча умирает до конца сессии. Фикс: сбрасывать рендер по device-loss.
- **A5-01 (high, install.ps1:140-141, 296-315).** Staging и backup лежат внутри `millennium\plugins`; прерывание между `Move-Item` оставляет вторую копию плагина — документированный сценарий 0.7.3. Фикс: staging/backup вне scan path + атомарный перенос.

## Medium (по зонам)

**A1:** A1-3 `write_text` врёт об успехе при `nil` от `handle.write` · A1-4 запись `steam_appid.txt` вне разрешённого набора · A1-5 безусловная правка `configs.overlay.ini` · A1-6 `prune_games` удаляет папку с одним `version.json` · A1-7 «атомарная» запись JSON может потерять оба файла · A1-8 запись стора неатомарна · A1-9 16 из 25 callable без `safe_call` · A1-10 TTL кэша (10 с) меньше опроса панели (15 с) · A1-11 двойное чтение 18-МБ DLL в `overlay_status` · A1-12 HTTP-кэш не разделён по ключу · A1-13 `ini_get/set` регистрозависимы по секциям.

**A2:** A2-2 `saveConfig` глотает ошибки localStorage · A2-3 `game_count` без `games` → «игры нет в библиотеке» · A2-4 нет generation-токена в `loadAchievementsFor` · A2-5 version-watch без лимита/дедлайна · A2-6 пустая коллекция → `[]` вместо `null` · A2-7 `unlocked=false` при неизвестном прогрессе · A2-8 таймауты только в `api.ts` · A2-9 ключ в localStorage (принятый риск, но без предупреждения в UI).

**A3:** A3-2 эффект панели зависит от всего `config`/`mappingTable` — мигание и лишние запросы · A3-3 async-действия пишут состояние без проверки appid · A3-4 плавающая карточка перекрывает тост (один z-index).

**A4:** A4-6 `DllMain` запускает поток с `LoadLibrary`-работой под loader lock · A4-7 `install_flip` требует D3D12-устройство даже для D3D11-игр · A4-8 `icon_path` берёт путь из стора без нормализации (выход за папку) · A4-9 forward-заглушка на 4 аргумента для 6-аргументных `DXGID3D10*`.

**A5:** A5-02 нет `-Uninstall` и раздела в README · A5-03 `contents: write` на всех джобах · A5-04 CI не парсит `install.ps1` · A5-05 бейдж README не в version guard · A5-06 ARCHITECTURE устарел на 10 callable · A5-07 ROADMAP отстал на 3 релиза, ноты только в gitignored `build/` · A5-08 установка по README без оверлея · A5-11 «strict mode» не включён в tsconfig.

## Low (60)

A1-14…A1-20, A2-10…A2-25, A3-5…A3-15, A4-10…A4-22, A5-09,10,12…22 — полные формулировки с `file:line`, доказательствами и фиксами есть в отчётах агентов (в сессии). Классы: мёртвые экспорты (`interpret`, `fetchContext`, `overlayNeedsExperimental`, `resetAnnouncedUnlocks`), дублирование (`isActivationKey` ×3, глиф ×3, два `decodeEntities`), доступность (радиогруппа звуков, табы без `aria-controls`, очередь тостов), диагностика (лог «один раз на сессию»), мелкие утечки/лишние аллокации на кадр, `NEXT.txt` и `build/` в репозитории.

## Проверено и чисто

Callable-таблица (28) и AGENTS §3 · нормализация AppID (32-бит) · отсутствие path traversal в `%APPDATA%\shcut-news` · редактирование ключа в логах/кэше · TTL/eviction/negative cache · парсеры GSE/RUNE/INI · `data_restore` guard rails · `sanitizeConfig`/`sanitizeMapping` · allowlist схем `openExternal` · `redactSecrets` · `requestRaw` dedup · `compareBuildIds` · шина unlock/update · один route-watcher · таймеры watchers · vtable-индексы и отсутствие перезаписи vtable · отсутствие секретов в логах оверлея/лоадера · host allowlist иконок · UTF-16/пути · D3D12 не блокирует present · `install.ps1` rollback-ядро · архив и version guard (кроме A5-05) · оба lockfile и `--frozen-lockfile` в CI · `.gitignore` (нет DLL/бандла/zip в git).

## Бэклог 0.9.7 (предложение)

1. **Security:** A4-1, A1-2, A4-4, A4-8, A1-12, A5-03, A5-12.
2. **Correctness:** A1-1, A1-3, A1-6, A1-7, A2-1, A2-3, A2-4, A3-1, A3-3, A4-2, A4-3, A4-5, A5-01.
3. **Performance:** A1-10, A1-11, A3-2, A3-11, A4-15, A4-16, A5-13.
4. **Cleanup/docs:** A5-02, A5-04, A5-05, A5-06, A5-07, A5-08, A5-11, A2-19, A3-7, A3-9.

Порядок: сначала critical/high, затем medium по зонам; каждая правка — с тестом (Lua/Node/Rust) и обновлением docs.

## Не проверяется без живого клиента

D3D12-путь в реальной игре (A4-1: нужен `overlay.log`), гонка enable→publish (A4-2), `ThreadFreeze` (A4-3), device-reset (A4-5), поведение Millennium при `.new/.old` (A5-01), доступность `fs.list_recursive` (A1-6/A1-10), порча бинарников UTF-8-хелперами (A1-1), реальные тайминги SteamDB (A2-5), порядок событий `Focusable` (A3-6), paint order карточка/тост (A3-4).

## Реестр находок

Подробности по каждой находке — точные `file:line`, доказательство, вердикт (`real` / `partly` / `not-a-bug`), фикс, тест и риск — лежат в `docs/audit-0.9.6/` (`A1`…`A5`). Сводка ниже остаётся оглавлением.
