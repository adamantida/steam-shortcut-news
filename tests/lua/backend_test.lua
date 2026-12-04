---Contract tests for the backend modules that carry real state (0.6.0).
---
---Every check runs on stubbed modules, so no Steam install or user folder is
---touched. Covered here:
---* steam.lua: negative TTL for 401 (60 s, no HTTP call inside it), per-key
---  cache entries with ?key= redaction in logs/failure bodies, the 64-bit
---  cache fingerprint, eviction at MAX_ENTRIES and the cache-generation guard
---  from #11.
---* emulators.lua: newest store wins, priority tie-break, unknown file times
---  (missing fs.last_write_time, errors, zero/negative), paths with mtimeKnown
---  and the change stamp (#15, #17, #19).
---* main.lua: get_context only reports a proven account (#16), emulator_probe
---  names a store only from parsed entries (#17), the utils/io layer keeps
---  non-ASCII paths working with an old-Millennium fallback (#15), and the
---  nested Unity/Unreal layouts only answer when a folder proves ownership.
---* main.lua/data.lua (0.9.7): the overlay DLL is copied byte for byte, a
---  failed handle write is reported, a version-only game folder survives
---  pruning without fs.list_recursive, and a failed JSON replace keeps the
---  previous file.
---* main.lua/emulators.lua (0.9.7 medium): steam_appid.txt is only added while
---  the schema is created, the GSE overlay.ini edit is gated and checked, the
---  store write is atomic, every callable answers instead of raising, the
---  store cache outlives the 15 s panel poll, steam_api64.dll is read once per
---  status call and INI sections compare case-insensitively.
---
---Run through the main suite:   lua tests/lua/run.lua
---Run alone from the repo root: lua tests/lua/backend_test.lua

package.path = "backend/?.lua;" .. package.path

local M = {}

---Backend dependencies each test world replaces.
local MODULES = {
    "main",
    "steam",
    "emulators",
    "base64",
    "data",
    "fs",
    "json",
    "logger",
    "millennium",
    "http",
    "utils",
}

local function snapshot()
    local saved = { loaded = {}, preload = {} }
    for _, name in ipairs(MODULES) do
        saved.loaded[name] = package.loaded[name]
        saved.preload[name] = package.preload[name]
    end
    return saved
end

local function restore(saved)
    for _, name in ipairs(MODULES) do
        package.loaded[name] = saved.loaded[name]
        package.preload[name] = saved.preload[name]
    end
end

---Fresh world: every backend dependency is unloaded, only the given stubs are
---visible, and run.lua's package.preload entries are shadowed. Returns the
---snapshot that restore() needs.
local function world(stubs)
    local saved = snapshot()
    for _, name in ipairs(MODULES) do
        package.loaded[name] = nil
        package.preload[name] = nil
    end
    for name, value in pairs(stubs or {}) do
        package.loaded[name] = value
    end
    return saved
end

local function contains(text, needle)
    return type(text) == "string" and string.find(text, needle, 1, true) ~= nil
end

local function count_of(text, needle)
    local total = 0
    local start = 1
    while true do
        local found = string.find(text, needle, start, true)
        if not found then
            return total
        end
        total = total + 1
        start = found + #needle
    end
end

local function quiet_logger(sink)
    local function push(_, ...)
        if not sink then
            return
        end
        local parts = {}
        for index = 1, select("#", ...) do
            parts[index] = tostring(select(index, ...))
        end
        sink[#sink + 1] = table.concat(parts, " ")
    end
    return { info = push, error = push, warn = push, debug = push }
end

---steam.lua owns the production redaction; main.lua now shares that helper.
---Test worlds that stub the transport still need the same seam, so this mirrors
---the two query/JSON patterns the backend redacts.
local REDACT_NAMES = { "key", "access_token", "token" }
local function redact_stub(value)
    local text = tostring(value or "")
    for _, name in ipairs(REDACT_NAMES) do
        text = string.gsub(text, "([?&]" .. name .. "=)[^&%s\"']*", "%1REDACTED")
        text = string.gsub(text, "(%f[%w]" .. name .. "\"?%s*[:=]%s*\"?)[^&%s\",}]*", "%1REDACTED")
    end
    return text
end

---Minimal JSON decoder for the plugin-data tests. Production uses
---Millennium's json module; this parser only needs the shapes the backend and
---the tests write (objects, arrays, strings, numbers, booleans, null).
local function json_decode(text)
    if type(text) ~= "string" then
        return nil
    end
    local position = 1
    local length = #text

    local function skip_space()
        while position <= length do
            local char = string.sub(text, position, position)
            if char == " " or char == "\t" or char == "\r" or char == "\n" then
                position = position + 1
            else
                return
            end
        end
    end

    local parse_value

    local function parse_string()
        position = position + 1
        local out = {}
        while position <= length do
            local char = string.sub(text, position, position)
            if char == '"' then
                position = position + 1
                return table.concat(out)
            end
            if char == "\\" then
                local escaped = string.sub(text, position + 1, position + 1)
                local map = {
                    ['"'] = '"',
                    ["\\"] = "\\",
                    ["/"] = "/",
                    b = "\b",
                    f = "\f",
                    n = "\n",
                    r = "\r",
                    t = "\t",
                }
                if map[escaped] then
                    out[#out + 1] = map[escaped]
                    position = position + 2
                elseif escaped == "u" then
                    local code = tonumber(string.sub(text, position + 2, position + 5), 16) or 0
                    out[#out + 1] = string.char(code % 256)
                    position = position + 6
                else
                    return nil
                end
            else
                out[#out + 1] = char
                position = position + 1
            end
        end
        return nil
    end

    local function parse_number()
        local start = position
        while position <= length do
            local char = string.sub(text, position, position)
            if string.find(char, "[-+0-9.eE]") then
                position = position + 1
            else
                break
            end
        end
        return tonumber(string.sub(text, start, position - 1))
    end

    local function parse_object()
        position = position + 1
        local object = {}
        skip_space()
        if string.sub(text, position, position) == "}" then
            position = position + 1
            return object
        end
        while position <= length do
            skip_space()
            if string.sub(text, position, position) ~= '"' then
                return nil
            end
            local key = parse_string()
            if not key then
                return nil
            end
            skip_space()
            if string.sub(text, position, position) ~= ":" then
                return nil
            end
            position = position + 1
            local value = parse_value()
            object[key] = value
            skip_space()
            local char = string.sub(text, position, position)
            if char == "," then
                position = position + 1
            elseif char == "}" then
                position = position + 1
                return object
            else
                return nil
            end
        end
        return nil
    end

    local function parse_array()
        position = position + 1
        local array = {}
        skip_space()
        if string.sub(text, position, position) == "]" then
            position = position + 1
            return array
        end
        while position <= length do
            local value = parse_value()
            array[#array + 1] = value
            skip_space()
            local char = string.sub(text, position, position)
            if char == "," then
                position = position + 1
            elseif char == "]" then
                position = position + 1
                return array
            else
                return nil
            end
        end
        return nil
    end

    parse_value = function()
        skip_space()
        local char = string.sub(text, position, position)
        if char == "{" then
            return parse_object()
        elseif char == "[" then
            return parse_array()
        elseif char == '"' then
            return parse_string()
        elseif char == "t" and string.sub(text, position, position + 3) == "true" then
            position = position + 4
            return true
        elseif char == "f" and string.sub(text, position, position + 4) == "false" then
            position = position + 5
            return false
        elseif char == "n" and string.sub(text, position, position + 3) == "null" then
            position = position + 4
            return nil
        else
            return parse_number()
        end
    end

    local ok, value = pcall(parse_value)
    if not ok then
        return nil
    end
    skip_space()
    if position <= length then
        return nil
    end
    return value
end

---Small JSON encoder so wire-shape assertions read real JSON text. Only the
---types the backend emits are supported.
local function json_stub(options)
    options = options or {}
    local function encode(value)
        local kind = type(value)
        if kind == "nil" then
            return "null"
        end
        if kind == "boolean" then
            return value and "true" or "false"
        end
        if kind == "number" then
            return tostring(value)
        end
        if kind == "string" then
            local text = string.gsub(value, "\\", "\\\\")
            text = string.gsub(text, '"', '\\"')
            return '"' .. text .. '"'
        end
        if kind ~= "table" then
            return "null"
        end

        local count = #value
        local is_array = count > 0
        if is_array then
            local seen = 0
            for key in pairs(value) do
                if type(key) ~= "number" or key < 1 or key > count or key ~= math.floor(key) then
                    is_array = false
                    break
                end
                seen = seen + 1
            end
            if seen ~= count then
                is_array = false
            end
        end
        if is_array then
            local parts = {}
            for index = 1, count do
                parts[index] = encode(value[index])
            end
            return "[" .. table.concat(parts, ",") .. "]"
        end

        local keys = {}
        for key in pairs(value) do
            keys[#keys + 1] = key
        end
        table.sort(keys, function(left, right)
            return tostring(left) < tostring(right)
        end)
        local parts = {}
        for _, key in ipairs(keys) do
            parts[#parts + 1] = encode(tostring(key)) .. ":" .. encode(value[key])
        end
        return "{" .. table.concat(parts, ",") .. "}"
    end

    return {
        encode = encode,
        decode = options.decode or function()
            return nil
        end,
    }
end

local function join_forward(...)
    local parts = {}
    for index = 1, select("#", ...) do
        parts[index] = tostring(select(index, ...))
    end
    return table.concat(parts, "/")
end

local function fs_stub(options)
    options = options or {}
    return {
        join = options.join or join_forward,
        exists = options.exists or function()
            return false
        end,
        is_directory = options.is_directory or function()
            return false
        end,
        list = options.list or function()
            return {}
        end,
        list_recursive = options.list_recursive or function()
            return {}
        end,
        last_write_time = options.last_write_time or function()
            return nil
        end,
        create_directories = options.create_directories or function()
            return true
        end,
        create_directory = options.create_directory,
        remove = options.remove,
    }
end

local function utils_stub(options)
    options = options or {}
    return {
        read_file = function(path)
            if type(options.read_file) == "function" then
                return options.read_file(path)
            end
            return nil
        end,
        write_file = function(path, contents)
            if type(options.write_file) == "function" then
                return options.write_file(path, contents)
            end
            return true
        end,
        getenv = function(name)
            if type(options.getenv) == "function" then
                return options.getenv(name)
            end
            return os.getenv(name)
        end,
    }
end

local function new_http_stub()
    local stub = { calls = 0, urls = {} }
    stub.get = function(url, options)
        stub.calls = stub.calls + 1
        stub.urls[#stub.urls + 1] = url
        stub.options = options
        if type(stub.handler) == "function" then
            return stub.handler(url, options)
        end
        return { status = 200, body = "{}" }
    end
    return stub
end

local function make_store_paths(appdata, public, appid)
    return {
        gse = appdata .. "\\GSE Saves\\" .. appid .. "\\achievements.json",
        goldberg = appdata .. "\\Goldberg SteamEmu Saves\\" .. appid .. "\\achievements.json",
        onlinefix = public .. "\\Documents\\OnlineFix\\" .. appid .. "\\Stats\\Achievements.ini",
        rune = public .. "\\Documents\\Steam\\RUNE\\" .. appid .. "\\achievements.ini",
        codex = public .. "\\Documents\\Steam\\CODEX\\" .. appid .. "\\achievements.ini",
    }
end

local function env_stub(appdata, public)
    return function(name)
        if name == "APPDATA" then
            return appdata
        end
        if name == "PUBLIC" then
            return public
        end
        return nil
    end
end

-- 1. Steam negative cache: 401 is remembered for exactly 60 s per API key,
-- and logs / bodies stay redacted (#19, #11-adjacent).
local function test_steam_negative_ttl(report, support)
    support.use_clock(1000)
    local clock = support.clock
    local http = new_http_stub()
    local logs = {}
    local saved = world({ http = http, json = json_stub(), logger = quiet_logger(logs) })
    local loaded, steam = pcall(require, "steam")
    if not loaded then
        restore(saved)
        support.restore_clock()
        report("loads: backend/steam.lua for the negative-cache test", false, steam)
        return
    end

    local url = "https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=730&key=FIRSTSECRET"
    http.handler = function()
        return { status = 401, body = '{"error":"bad key=SECRETBODY"}' }
    end

    report("a 401 is reported as unauthorized", steam.negative_ttl(401) == 60, tostring(steam.negative_ttl(401)))
    report("the news TTL stays 10 minutes", steam.ttl_for("/ISteamNews/GetNewsForApp/v2/") == 600, tostring(steam.ttl_for("/ISteamNews/GetNewsForApp/v2/")))

    local first = steam.request(url)
    report(
        "the first request surfaces the 401",
        first.ok == false and first.status == 401 and first.error == "unauthorized",
        tostring(first.error)
    )
    report("the 401 is fetched exactly once", http.calls == 1, "calls=" .. tostring(http.calls))
    report(
        "a failure body is redacted before it is returned",
        type(first.body) == "string" and not string.find(first.body, "SECRETBODY", 1, true),
        first.body
    )

    local second = steam.request(url)
    report(
        "a second request inside the negative TTL makes no HTTP call",
        http.calls == 1 and second.cached == true and second.status == 401,
        "calls=" .. tostring(http.calls)
    )

    local other_key = "https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=730&key=OTHERSECRET"
    local third = steam.request(other_key)
    report(
        "another API key is a cache miss, so one account never sees another's 401",
        http.calls == 2 and third.cached == false and third.status == 401,
        "calls=" .. tostring(http.calls) .. " cached=" .. tostring(third.cached)
    )

    local fourth = steam.request(other_key)
    report(
        "the 401 entry is remembered per key",
        http.calls == 2 and fourth.cached == true and fourth.status == 401,
        "calls=" .. tostring(http.calls) .. " cached=" .. tostring(fourth.cached)
    )

    clock.now = 1060
    local fifth = steam.request(url)
    report(
        "a 401 entry expires after exactly 60 s",
        http.calls == 3 and fifth.cached == false,
        "calls=" .. tostring(http.calls) .. " cached=" .. tostring(fifth.cached)
    )

    -- The owned-games answer is the security-relevant case: account A's cache
    -- entry must never be served to account B.
    http.handler = function(request_url)
        return { status = 200, body = request_url }
    end
    local owned_a = "https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?key=KEYA&steamid=1"
    local owned_b = "https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?key=KEYB&steamid=1"
    local first_owned = steam.request(owned_a)
    local before_owned = http.calls
    local second_owned = steam.request(owned_b)
    report(
        "a positive answer is cached per key as well",
        first_owned.ok == true
            and second_owned.ok == true
            and http.calls == before_owned + 1
            and second_owned.body ~= first_owned.body,
        "calls=" .. tostring(http.calls - before_owned)
    )

    local leaked = false
    for _, line in ipairs(logs) do
        if string.find(line, "SECRET", 1, true) then
            leaked = true
        end
    end
    report("logs never contain an API key", not leaked, "a log line contains SECRET")
    report(
        "redact() covers query, token and JSON forms",
        steam.redact("x?key=ABC&a=1") == "x?key=REDACTED&a=1"
            and steam.redact("x?access_token=ABC&a=1") == "x?access_token=REDACTED&a=1"
            and steam.redact('{"token": "ABC"}') == '{"token": "REDACTED"}',
        steam.redact("x?key=ABC&a=1")
    )

    restore(saved)
    support.restore_clock()
end

-- 1a. The per-key cache fingerprint is 64 bits from two 32-bit passes, stable
-- and hex-only; the raw key never reaches the cache key.
local function test_cache_fingerprint(report)
    local saved = world({ http = new_http_stub(), json = json_stub(), logger = quiet_logger() })
    local loaded, steam = pcall(require, "steam")
    if not loaded then
        restore(saved)
        report("loads: backend/steam.lua for the fingerprint test", false, steam)
        return
    end

    local fingerprint = steam.fingerprint
    report(
        "the cache fingerprint is exposed for the partition tests",
        type(fingerprint) == "function",
        type(fingerprint)
    )
    if type(fingerprint) == "function" then
        local first = fingerprint("KEYA")
        local second = fingerprint("KEYB")
        report(
            "the fingerprint is 64 bits (16 lowercase hex digits)",
            type(first) == "string" and #first == 16 and string.match(first, "^[0-9a-f]+$") ~= nil,
            tostring(first)
        )
        report(
            "the fingerprint stays stable for the same key",
            fingerprint("KEYA") == first and first == "7c87612fc3d26be2",
            tostring(fingerprint("KEYA"))
        )
        report(
            "different keys change both 32-bit halves",
            first ~= second
                and string.sub(first, 1, 8) ~= string.sub(second, 1, 8)
                and string.sub(first, 9, 16) ~= string.sub(second, 9, 16),
            tostring(first) .. " vs " .. tostring(second)
        )
    end

    restore(saved)
end

-- 2. Eviction: at most MAX_ENTRIES cached answers, oldest insertion leaves first.
local function test_steam_eviction(report, support)
    support.use_clock(2000)
    local clock = support.clock
    local http = new_http_stub()
    local saved = world({ http = http, json = json_stub(), logger = quiet_logger() })
    local loaded, steam = pcall(require, "steam")
    if not loaded then
        restore(saved)
        support.restore_clock()
        report("loads: backend/steam.lua for the eviction test", false, steam)
        return
    end

    local function news(index)
        return "https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=" .. tostring(index)
    end

    report("the cache ceiling is 256 entries", steam.MAX_ENTRIES == 256, tostring(steam.MAX_ENTRIES))
    for index = 1, 257 do
        clock.now = clock.now + 1
        steam.request(news(index))
    end
    report("257 distinct answers are fetched and stored", http.calls == 257, "calls=" .. tostring(http.calls))

    local before = http.calls
    steam.request(news(2))
    report("the second entry is still cached after the eviction", http.calls == before, "calls=" .. tostring(http.calls - before))

    before = http.calls
    local refetched = steam.request(news(1))
    report(
        "the oldest entry was evicted",
        http.calls == before + 1 and refetched.cached == false,
        "calls=" .. tostring(http.calls - before)
    )

    restore(saved)
    support.restore_clock()
end

-- 3. #11 backend half: a response started before cache_clear() never refills it.
local function test_steam_generation(report, support)
    support.use_clock(3000)
    local clock = support.clock
    local http = new_http_stub()
    local saved = world({ http = http, json = json_stub(), logger = quiet_logger() })
    local loaded, steam = pcall(require, "steam")
    if not loaded then
        restore(saved)
        support.restore_clock()
        report("loads: backend/steam.lua for the generation test", false, steam)
        return
    end

    local url = "https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=730"
    local cleared = false
    http.handler = function()
        if not cleared then
            cleared = true
            steam.clear_cache()
        end
        return { status = 200, body = '{"ok":true}' }
    end

    local first = steam.request(url)
    report(
        "a success started before cache_clear is still returned",
        first.ok == true and first.cached == false,
        tostring(first.error)
    )
    report("cache_clear during the request keeps the answer out of the cache", http.calls == 1, "calls=" .. tostring(http.calls))

    steam.request(url)
    report("the next request after the clear fetches again", http.calls == 2, "calls=" .. tostring(http.calls))

    local cached_again = steam.request(url)
    report(
        "once the clear is over the answer is cached again",
        http.calls == 2 and cached_again.cached == true,
        "calls=" .. tostring(http.calls) .. " cached=" .. tostring(cached_again.cached)
    )

    clock.now = clock.now + 5
    local fail_url = "https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=731"
    local cleared_failure = false
    http.handler = function()
        if not cleared_failure then
            cleared_failure = true
            steam.clear_cache()
        end
        return { status = 503, body = "unavailable" }
    end

    local failed = steam.request(fail_url)
    report(
        "a 503 started before cache_clear is still reported",
        failed.ok == false and failed.status == 503 and failed.error == "server_error",
        tostring(failed.error)
    )
    local before = http.calls
    steam.request(fail_url)
    report("a 503 started before cache_clear is not remembered", http.calls == before + 1, "calls=" .. tostring(http.calls - before))

    restore(saved)
    support.restore_clock()
end

-- 4. Store choice: newest wins, ties keep priority, unknown times never crash (#15, #17).
local function test_emulator_read(report, support)
    local APPID = "730"
    local APPDATA = "C:/Users/Test/AppData/Roaming"
    local PUBLIC = "C:/Users/Public"
    local paths = make_store_paths(APPDATA, PUBLIC, APPID)
    local contents = {
        [paths.gse] = "GSE-JSON",
        [paths.goldberg] = "GOLDBERG-JSON",
        [paths.onlinefix] = "[ACH_ONLINE]\nachieved=1\ntimestamp=20\n",
        [paths.rune] = "[ACH_RUNE_A]\nAchieved=1\nUnlockTime=30\n[ACH_RUNE_B]\nAchieved=0\nUnlockTime=0\n",
        [paths.codex] = "[ACH_CODEX_A]\nAchieved=1\nUnlockTime=10\n[ACH_CODEX_B]\nAchieved=0\nUnlockTime=0\n[ACH_CODEX_C]\nAchieved=1\nUnlockTime=40\n",
    }
    local decode_map = {
        ["GSE-JSON"] = { ACH_GSE = { earned = true, earned_time = 10 } },
        ["GOLDBERG-JSON"] = { ACH_GOLDBERG = { earned = false } },
    }
    local mtimes = {}
    local reads = 0
    local saved = world({
        fs = fs_stub({
            last_write_time = function(path)
                return mtimes[path]
            end,
        }),
        json = json_stub({
            decode = function(text)
                return decode_map[text]
            end,
        }),
        logger = quiet_logger(),
        utils = utils_stub({
            getenv = env_stub(APPDATA, PUBLIC),
            read_file = function(path)
                reads = reads + 1
                return contents[path]
            end,
        }),
    })
    local loaded, emulators = pcall(require, "emulators")
    if not loaded then
        restore(saved)
        report("loads: backend/emulators.lua for the store tests", false, emulators)
        return
    end

    local function reset(times)
        mtimes = times
        emulators.clear_cache()
    end

    reset({
        [paths.gse] = 100,
        [paths.goldberg] = 150,
        [paths.onlinefix] = 50,
        [paths.rune] = 200,
        [paths.codex] = 300,
    })
    local newest = emulators.read(APPID)
    report("the newest store wins", newest.source == "codex" and newest.entries == 3, newest.source .. "/" .. tostring(newest.entries))
    report(
        "sources are ordered newest first",
        table.concat(newest.sources, ",") == "codex,rune,goldberg,gse,onlinefix",
        table.concat(newest.sources, ",")
    )
    report("the winner's own entries are returned", newest.earned["ACH_CODEX_A"] ~= nil and newest.earned["ACH_CODEX_B"].earned == false)

    reset({
        [paths.gse] = 500,
        [paths.goldberg] = 500,
        [paths.onlinefix] = 500,
        [paths.rune] = 500,
        [paths.codex] = 500,
    })
    local tie = emulators.read(APPID)
    report("equal file times keep the fixed priority", tie.source == "gse", tie.source)
    report(
        "tie-break order is gse>goldberg>onlinefix>rune>codex",
        table.concat(tie.sources, ",") == "gse,goldberg,onlinefix,rune,codex",
        table.concat(tie.sources, ",")
    )

    reset({})
    local unknown = emulators.read(APPID)
    report("unknown file times fall back to priority without crashing", unknown.source == "gse" and unknown.entries == 1, unknown.source)
    report(
        "unknown-time sources keep the priority order",
        table.concat(unknown.sources, ",") == "gse,goldberg,onlinefix,rune,codex",
        table.concat(unknown.sources, ",")
    )

    reset({ [paths.rune] = 200, [paths.goldberg] = 100, [paths.onlinefix] = 100 })
    local mixed = emulators.read(APPID)
    report("a known time outranks an unknown higher-priority store", mixed.source == "rune", mixed.source)
    report(
        "known times sort before unknown ones",
        table.concat(mixed.sources, ",") == "rune,goldberg,onlinefix,gse,codex",
        table.concat(mixed.sources, ",")
    )

    -- A1-10: the panel polls every 15 s, so the cache must stay warm across
    -- one poll and only then expire.
    support.use_clock(1700000000)
    emulators.clear_cache()
    reads = 0
    local warm = emulators.read(APPID)
    report("the first read fills the store cache", reads > 0, "reads=" .. tostring(reads))
    support.clock.now = support.clock.now + 15
    reads = 0
    local cached = emulators.read(APPID)
    report(
        "the store cache survives the 15 s panel poll",
        reads == 0 and cached.source == warm.source and cached.entries == warm.entries,
        "reads=" .. tostring(reads) .. " source=" .. tostring(cached.source)
    )
    support.clock.now = support.clock.now + 6
    reads = 0
    emulators.read(APPID)
    report("the store cache expires after its own TTL", reads > 0, "reads=" .. tostring(reads))
    support.restore_clock()

    restore(saved)
end

-- 5. paths()/stamp() with known and unknown file times, including a build where
-- fs.last_write_time is missing, throws or returns a non-positive value (#15).
local function test_emulator_paths_and_stamp(report)
    local APPDATA = "C:/Users/Test/AppData/Roaming"
    local PUBLIC = "C:/Users/Public"
    local paths = make_store_paths(APPDATA, PUBLIC, "730")
    local mtimes = {}
    local existing = {}
    local directories = {}
    local saved = world({
        fs = fs_stub({
            exists = function(path)
                return existing[path] == true
            end,
            is_directory = function(path)
                return directories[path] == true
            end,
            last_write_time = function(path)
                return mtimes[path]
            end,
        }),
        json = json_stub(),
        logger = quiet_logger(),
        utils = utils_stub({ getenv = env_stub(APPDATA, PUBLIC) }),
    })
    local loaded, emulators = pcall(require, "emulators")
    if not loaded then
        restore(saved)
        report("loads: backend/emulators.lua for the paths test", false, emulators)
        return
    end

    local function by_key(list, key)
        for _, item in ipairs(list) do
            if item.key == key then
                return item
            end
        end
        return nil
    end

    local listed = emulators.paths(730)
    report("paths lists every fixed store", #listed == 5, tostring(#listed))
    local gse = by_key(listed, "gse")
    report(
        "an unknown file time is reported as mtime 0 with mtimeKnown false",
        gse.mtime == 0 and gse.mtimeKnown == false and gse.exists == false,
        "mtime=" .. tostring(gse.mtime) .. " known=" .. tostring(gse.mtimeKnown)
    )

    existing[paths.gse] = true
    local by_exists = by_key(emulators.paths(730), "gse")
    report(
        "fs.exists marks a store as existing without claiming a file time",
        by_exists.exists == true and by_exists.mtimeKnown == false,
        tostring(by_exists.exists)
    )

    mtimes[paths.rune] = 500
    local by_time = by_key(emulators.paths(730), "rune")
    report(
        "a known file time marks the store as existing and known",
        by_time.exists == true and by_time.mtime == 500 and by_time.mtimeKnown == true,
        "mtime=" .. tostring(by_time.mtime) .. " known=" .. tostring(by_time.mtimeKnown)
    )

    directories[paths.codex] = true
    local by_dir = by_key(emulators.paths(730), "codex")
    report("fs.is_directory marks a store as existing", by_dir.exists == true and by_dir.mtimeKnown == false, tostring(by_dir.exists))

    report("paths returns no entry for an invalid AppID", #emulators.paths("nope") == 0)

    mtimes = {}
    local empty_stamp = emulators.stamp(730)
    report(
        "stamp is empty when no file time is known",
        empty_stamp.mtime == 0 and empty_stamp.source == "" and #empty_stamp.sources == 0,
        tostring(empty_stamp.mtime) .. "/" .. tostring(empty_stamp.source)
    )

    mtimes[paths.gse] = 100
    mtimes[paths.rune] = 300
    mtimes[paths.codex] = 250
    local stamp = emulators.stamp(730)
    report("stamp reports the newest store", stamp.mtime == 300 and stamp.source == "rune", tostring(stamp.mtime) .. "/" .. tostring(stamp.source))
    report("stamp sources are newest first", table.concat(stamp.sources, ",") == "rune,codex,gse", table.concat(stamp.sources, ","))

    mtimes[paths.gse] = 400
    mtimes[paths.rune] = 400
    mtimes[paths.codex] = 400
    local stamp_tie = emulators.stamp(730)
    report("stamp ties keep the fixed priority", stamp_tie.source == "gse" and stamp_tie.mtime == 400, stamp_tie.source)

    restore(saved)

    -- A build without fs.last_write_time: paths/stamp stay honest, read keeps priority.
    local variants = {
        { name = "without fs.last_write_time", fs = { join = join_forward, exists = function() return false end } },
        {
            name = "when fs.last_write_time throws",
            fs = fs_stub({
                last_write_time = function()
                    error("no file times here")
                end,
            }),
        },
        {
            name = "when fs.last_write_time is zero or negative",
            fs = fs_stub({
                last_write_time = function()
                    return 0
                end,
            }),
        },
    }
    for _, variant in ipairs(variants) do
        local variant_saved = world({
            fs = variant.fs,
            json = json_stub({
                decode = function()
                    return { ACH = { earned = true, earned_time = 1 } }
                end,
            }),
            logger = quiet_logger(),
            utils = utils_stub({
                getenv = env_stub(APPDATA, PUBLIC),
                read_file = function(path)
                    return "GSE"
                end,
            }),
        })
        local variant_loaded, variant_emulators = pcall(require, "emulators")
        if variant_loaded then
            local stamp_nil = variant_emulators.stamp(730)
            local paths_nil = variant_emulators.paths(730)
            local read_nil = variant_emulators.read(730)
            report(
                "no file time is reported as unknown " .. variant.name,
                stamp_nil.mtime == 0 and stamp_nil.source == "" and paths_nil[1].mtimeKnown == false and paths_nil[1].mtime == 0,
                tostring(stamp_nil.mtime)
            )
            report(
                "stores are still ranked by priority " .. variant.name,
                read_nil.source == "gse" and read_nil.entries == 1,
                tostring(read_nil.source)
            )
        else
            report("loads: backend/emulators.lua " .. variant.name, false, variant_emulators)
        end
        restore(variant_saved)
    end

    -- A negative file time is clamped to unknown, not rounded to 0.
    local negative_saved = world({
        fs = fs_stub({
            last_write_time = function()
                return -42
            end,
        }),
        json = json_stub(),
        logger = quiet_logger(),
        utils = utils_stub({ getenv = env_stub(APPDATA, PUBLIC) }),
    })
    local negative_loaded, negative_emulators = pcall(require, "emulators")
    if negative_loaded then
        report("a negative file time is unknown", negative_emulators.paths(730)[1].mtimeKnown == false)
        report("stamp ignores a negative file time", negative_emulators.stamp(730).mtime == 0)
    else
        report("loads: backend/emulators.lua with a negative file time", false, negative_emulators)
    end
    restore(negative_saved)
end

-- 6. #16: get_context reports a proven account or an explicit unknown.
local function test_get_context(report)
    local STEAM = "C:/Игры/Steam"
    local LOGINUSERS = STEAM .. "/config/loginusers.vdf"
    local logs = {}
    local files = {}
    local steam_path = STEAM

    local millennium = {
        ready = function() end,
        steam_path = function()
            return steam_path
        end,
    }
    local saved_io_open = io.open
    io.open = function()
        return nil
    end
    local saved = world({
        fs = fs_stub({ join = join_forward }),
        json = json_stub(),
        logger = quiet_logger(logs),
        millennium = millennium,
        steam = {
            request = function()
                return {}
            end,
            clear_cache = function()
                return 0
            end,
            redact = redact_stub,
        },
        emulators = {
            read = function()
                return { source = "", entries = 0, earned = {}, sources = {} }
            end,
            paths = function()
                return {}
            end,
            stamp = function()
                return { mtime = 0, source = "", sources = {} }
            end,
            clear_cache = function()
                return 0
            end,
        },
        utils = utils_stub({
            read_file = function(path)
                return files[path]
            end,
        }),
    })
    local loaded, main = pcall(require, "main")
    if not loaded then
        io.open = saved_io_open
        restore(saved)
        report("loads: backend/main.lua for the context test", false, main)
        return
    end

    files[LOGINUSERS] = table.concat({
        '"users"',
        "{",
        '\t"76561198000000001"',
        "\t{",
        '\t\t"AccountName"\t\t"first"',
        '\t\t"MostRecent"\t\t"0"',
        "\t}",
        '\t"76561198000000002"',
        "\t{",
        '\t\t"AccountName"\t\t"second"',
        '\t\t"MostRecent"\t\t"1"',
        "\t}",
        "}",
    }, "\n")

    local proven = main.get_context()
    report(
        "get_context reports the account whose block has MostRecent 1",
        contains(proven, '"steamid64":"76561198000000002"')
            and contains(proven, '"steamid_known":true')
            and contains(proven, '"steam_path":"C:/Игры/Steam"')
            and contains(proven, '"userdata_path":"C:/Игры/Steam/userdata"'),
        proven
    )

    files[LOGINUSERS] = table.concat({
        '"users"',
        "{",
        '\t"76561198000000001"',
        "\t{",
        '\t\t"MostRecent"\t\t"0"',
        "\t}",
        '\t"76561198000000002"',
        "\t{",
        '\t\t"AccountName"\t\t"second"',
        "\t}",
        "}",
    }, "\n")
    local unknown = main.get_context()
    report(
        "without MostRecent 1 the SteamID is not guessed from the last block",
        contains(unknown, '"steamid64":""') and contains(unknown, '"steamid_known":false'),
        unknown
    )
    report("userdata_path is still reported when the account is unknown", contains(unknown, '"userdata_path":"C:/Игры/Steam/userdata"'), unknown)

    files[LOGINUSERS] = '"users"\n{\n\t"76561198000000009"\n}\n'
    local numeric_only = main.get_context()
    report("a numeric line alone is not proof of the current account", contains(numeric_only, '"steamid_known":false'), numeric_only)

    files[LOGINUSERS] = table.concat({
        '"users"',
        "{",
        '\t"MostRecent"\t\t"1"',
        '\t"76561198000000001"',
        "\t{",
        '\t\t"AccountName"\t\t"x"',
        "\t}",
        '\t"76561198000000002"',
        "\t{",
        '\t\t"AccountName"\t\t"y"',
        "\t}",
        "}",
    }, "\n")
    local outside = main.get_context()
    report('MostRecent "1" outside an account block is not proof', contains(outside, '"steamid_known":false'), outside)

    -- Newer clients can omit MostRecent entirely; one account is still proof.
    files[LOGINUSERS] = table.concat({
        '"users"',
        "{",
        '\t"76561198028437038"',
        "\t{",
        '\t\t"AccountName"\t\t"matarkulovviktor"',
        '\t\t"AutoLogin"\t\t"1"',
        '\t\t"timestamp"\t\t"1796295712"',
        "\t}",
        "}",
    }, "\n")
    local single = main.get_context()
    report(
        "a single account without MostRecent is still the signed-in account",
        contains(single, '"steamid64":"76561198028437038"') and contains(single, '"steamid_known":true'),
        single
    )

    files[LOGINUSERS] = table.concat({
        '"users"',
        "{",
        '\t"76561198000000001"',
        "\t{",
        '\t\t"timestamp"\t\t"100"',
        "\t}",
        '\t"76561198000000002"',
        "\t{",
        '\t\t"timestamp"\t\t"200"',
        "\t}",
        "}",
    }, "\n")
    local newest = main.get_context()
    report(
        "without MostRecent the newest timestamp picks the account",
        contains(newest, '"steamid64":"76561198000000002"') and contains(newest, '"steamid_known":true'),
        newest
    )

    files[LOGINUSERS] = table.concat({
        '"users"',
        "{",
        '\t"76561198000000001"',
        "\t{",
        '\t\t"AutoLogin"\t\t"1"',
        "\t}",
        '\t"76561198000000002"',
        "\t{",
        '\t\t"AutoLogin"\t\t"0"',
        "\t}",
        "}",
    }, "\n")
    local auto = main.get_context()
    report(
        "without MostRecent or timestamps AutoLogin picks the account",
        contains(auto, '"steamid64":"76561198000000001"') and contains(auto, '"steamid_known":true'),
        auto
    )

    files[LOGINUSERS] = table.concat({
        '"users"',
        "{",
        '\t"76561198000000001"',
        "\t{",
        '\t\t"MostRecent"\t\t"1"',
        '\t\t"timestamp"\t\t"100"',
        "\t}",
        '\t"76561198000000002"',
        "\t{",
        '\t\t"timestamp"\t\t"200"',
        "\t}",
        "}",
    }, "\n")
    local marked = main.get_context()
    report(
        "MostRecent still wins over a newer timestamp",
        contains(marked, '"steamid64":"76561198000000001"'),
        marked
    )

    files[LOGINUSERS] = nil
    local missing = main.get_context()
    report(
        "a missing loginusers.vdf answers unknown instead of erroring",
        contains(missing, '"steamid64":""') and contains(missing, '"steamid_known":false'),
        missing
    )
    local grieved = false
    for _, line in ipairs(logs) do
        if string.find(line, "get_context failed", 1, true) then
            grieved = true
        end
    end
    report("an unknown account is logged without an error and without secrets", not grieved, table.concat(logs, " | "))

    steam_path = ""
    local no_steam = main.get_context()
    report(
        "no Steam path answers the documented empty payload",
        contains(no_steam, '"steamid64":""') and contains(no_steam, '"steamid_known":false') and contains(no_steam, '"steam_path":""'),
        no_steam
    )

    steam_path = STEAM
    io.open = saved_io_open
    restore(saved)
end

-- 7. #17: only a store with parsed entries names the emulator; evidence is data,
-- not file existence.
local function test_emulator_probe(report)
    local STEAM_ID = "730"
    local SHORTCUT_ID = "123456"
    local EXE = "C:/Games/Game/game.exe"
    local DLL = "C:/Games/Game\\steam_api64.dll"
    local SETTINGS = "C:/Games/Game\\steam_settings"
    local SCHEMA = SETTINGS .. "\\achievements.json"
    local APPID_FILE = SETTINGS .. "\\steam_appid.txt"
    local SCHEMA_JSON = '[{"name":"A"},{"name":"B"}]'

    local state = {
        exists = { [EXE] = true, [DLL] = true },
        dirs = {},
        files = {},
        reads = {},
        read_calls = {},
        store_paths = {},
        store_files = {},
    }
    local logs = {}
    local saved = world({
        fs = fs_stub({
            exists = function(path)
                return state.exists[path] == true
            end,
            list = function(dir)
                return state.dirs[dir] or {}
            end,
        }),
        json = json_stub({
            decode = function(text)
                if text == SCHEMA_JSON then
                    return { { name = "A" }, { name = "B" } }
                end
                return nil
            end,
        }),
        logger = quiet_logger(logs),
        millennium = {
            ready = function() end,
            steam_path = function()
                return "C:/Steam"
            end,
        },
        steam = {
            request = function()
                return {}
            end,
            clear_cache = function()
                return 0
            end,
            redact = redact_stub,
        },
        emulators = {
            read = function(appid)
                state.read_calls[#state.read_calls + 1] = tostring(appid)
                local value = state.reads[tostring(appid)]
                if value then
                    return value
                end
                return { source = "", entries = 0, earned = {}, sources = {} }
            end,
            paths = function(appid)
                return state.store_paths[tostring(appid)] or {}
            end,
            store_path = function(store_key, appid)
                return state.store_files[store_key .. ":" .. tostring(appid)]
            end,
            stamp = function()
                return { mtime = 0, source = "", sources = {} }
            end,
            clear_cache = function()
                return 0
            end,
        },
        utils = utils_stub({
            getenv = env_stub("C:/App", "C:/Pub"),
            read_file = function(path)
                return state.files[path]
            end,
        }),
    })
    local loaded, main = pcall(require, "main")
    if not loaded then
        restore(saved)
        report("loads: backend/main.lua for the probe test", false, main)
        return
    end

    local emulators = package.loaded["emulators"]

    local function probe(shortcut_appid, steam_appid, exe_path)
        return main.emulator_probe({
            shortcutAppId = shortcut_appid,
            steamAppId = steam_appid,
            exePath = exe_path,
        })
    end

    local stale_store = {
        { key = "gse", path = "C:/App\\GSE Saves\\730\\achievements.json", exists = true, mtime = 0, mtimeKnown = false },
    }

    -- A stale, empty store file exists; no progress anywhere.
    state.store_paths = { [STEAM_ID] = stale_store, [SHORTCUT_ID] = {} }
    state.reads = {
        [STEAM_ID] = { source = "", entries = 0, earned = {}, sources = {} },
        [SHORTCUT_ID] = { source = "", entries = 0, earned = {}, sources = {} },
    }
    state.read_calls = {}
    local stale = probe(SHORTCUT_ID, STEAM_ID, EXE)
    report("a store that only exists does not name the emulator", contains(stale, '"emulator":""'), stale)
    report("a store that only exists is not evidence", contains(stale, '"evidence":false'), stale)
    report("no evidence never suggests a fix", contains(stale, '"suggested":false'), stale)
    report(
        "existing stores stay in the payload for the UI",
        contains(stale, '"realStores":[{') and contains(stale, '"key":"gse"') and contains(stale, '"exists":true'),
        stale
    )

    -- A store with parsed entries names itself.
    state.reads = {
        [STEAM_ID] = { source = "goldberg", entries = 5, earned = {}, sources = { "goldberg", "gse" } },
    }
    state.read_calls = {}
    local data = probe(SHORTCUT_ID, STEAM_ID, EXE)
    report("a store with entries names the emulator", contains(data, '"emulator":"goldberg"'), data)
    report("real progress is evidence", contains(data, '"evidence":true'), data)
    report("a missing schema is suggested when evidence exists", contains(data, '"suggested":true'), data)
    report(
        "the real AppID is probed first and alone",
        #state.read_calls == 1 and state.read_calls[1] == STEAM_ID,
        table.concat(state.read_calls, ",")
    )

    -- An empty real store falls back to the shortcut AppID.
    state.reads = {
        [STEAM_ID] = { source = "", entries = 0, earned = {}, sources = {} },
        [SHORTCUT_ID] = { source = "rune", entries = 2, earned = {}, sources = { "rune" } },
    }
    state.read_calls = {}
    local by_shortcut = probe(SHORTCUT_ID, STEAM_ID, EXE)
    report(
        "an empty real store falls back to the shortcut AppID",
        contains(by_shortcut, '"emulator":"rune"') and contains(by_shortcut, '"evidence":true'),
        by_shortcut
    )
    report(
        "both AppIDs are probed when the real store is empty",
        #state.read_calls == 2 and state.read_calls[1] == STEAM_ID and state.read_calls[2] == SHORTCUT_ID,
        table.concat(state.read_calls, ",")
    )

    -- steam_settings alone is evidence but must not name a store.
    state.reads = {}
    state.store_paths = {}
    state.exists[SETTINGS] = true
    local settings_only = probe(SHORTCUT_ID, STEAM_ID, EXE)
    report(
        "steam_settings is evidence but names no emulator",
        contains(settings_only, '"evidence":true') and contains(settings_only, '"emulator":""')
            and contains(settings_only, '"emulatorType":"settings"'),
        settings_only
    )
    -- A1-15: a steam_settings-only folder is an emulator the writer accepts.
    local settings_write = main.emulator_write_schema({
        exePath = EXE,
        achievements = { { name = "ACH_1" } },
    })
    report(
        "the schema writer accepts a steam_settings-only folder",
        contains(settings_write, '"ok":true') and not contains(settings_write, "emulator-ignores-schema"),
        settings_write
    )

    -- An existing schema is evidence and is never suggested again.
    state.exists[SCHEMA] = true
    state.files[SCHEMA] = SCHEMA_JSON
    local with_schema = probe(SHORTCUT_ID, STEAM_ID, EXE)
    report("an existing schema is evidence", contains(with_schema, '"evidence":true'), with_schema)
    report("an existing schema is never suggested again", contains(with_schema, '"suggested":false'), with_schema)
    report("schemaCount counts the decoded achievements", contains(with_schema, '"schemaCount":2'), with_schema)
    state.exists[SCHEMA] = nil
    state.files[SCHEMA] = nil

    -- steam_appid.txt states stay visible and count as evidence.
    state.exists[APPID_FILE] = true
    state.files[APPID_FILE] = "999"
    local other_appid = probe(SHORTCUT_ID, STEAM_ID, EXE)
    report(
        "a steam_appid.txt for another game is evidence and stays visible",
        contains(other_appid, '"appidState":"other:999"') and contains(other_appid, '"evidence":true'),
        other_appid
    )
    state.files[APPID_FILE] = "730"
    local correct_appid = probe(SHORTCUT_ID, STEAM_ID, EXE)
    report("a matching steam_appid.txt is reported as correct", contains(correct_appid, '"appidState":"correct"'), correct_appid)
    state.exists[APPID_FILE] = nil
    state.exists[SETTINGS] = nil

    local same = probe(STEAM_ID, STEAM_ID, EXE)
    report("the probe still refuses the same AppID", contains(same, '"reason":"same-appid"'), same)
    local missing = probe(SHORTCUT_ID, STEAM_ID, "C:/Games/Missing/game.exe")
    report("the probe still refuses a missing exe", contains(missing, '"reason":"exe-missing"'), missing)

    -- A RUNE game whose store declares Count=0 will never record an achievement.
    local RUNE_INI = "C:/Games/Game\\steam_emu.ini"
    local RUNE_STORE = "C:/Pub/Documents/Steam/RUNE/" .. STEAM_ID .. "\\achievements.ini"
    state.exists[RUNE_INI] = true
    state.files[RUNE_INI] = "### -RUNE-\n[Settings]\nAppId=" .. STEAM_ID .. "\n"
    state.exists[RUNE_STORE] = true
    state.files[RUNE_STORE] = "[SteamAchievements]\nCount=0\n"
    state.store_files["rune:" .. STEAM_ID] = RUNE_STORE
    state.reads = {}
    state.store_paths = {}
    local rune_empty = probe(SHORTCUT_ID, STEAM_ID, EXE)
    report(
        "the probe reports a RUNE store that declares zero achievements",
        contains(rune_empty, '"emulatorType":"rune"') and contains(rune_empty, '"declaredCount":0'),
        rune_empty
    )
    state.files[RUNE_STORE] = "[SteamAchievements]\nCount=3\n"
    local rune_counted = probe(SHORTCUT_ID, STEAM_ID, EXE)
    report(
        "the probe reports the RUNE declared count",
        contains(rune_counted, '"declaredCount":3'),
        rune_counted
    )
    state.files[RUNE_STORE] = nil
    state.exists[RUNE_STORE] = nil
    local rune_missing = probe(SHORTCUT_ID, STEAM_ID, EXE)
    report(
        "a missing RUNE store declares nothing",
        not contains(rune_missing, "declaredCount"),
        rune_missing
    )
    state.exists[RUNE_INI] = nil
    state.store_files = {}

    -- A game root's parent is the library: a sibling game's DLL must not be adopted.
    local LIB = "C:/Library"
    local GAME = LIB .. "\\MyGame"
    local GAME_EXE = GAME .. "\\MyGame.exe"
    local OTHER = LIB .. "\\OtherGame"
    state.exists = { [GAME_EXE] = true }
    state.dirs = {
        [LIB] = { { path = OTHER, is_directory = true } },
        [GAME] = {},
    }
    state.exists[OTHER .. "\\steam_api64.dll"] = true
    state.exists[OTHER .. "\\steam_settings"] = true
    state.reads = {}
    state.store_paths = {}
    local stolen = probe(SHORTCUT_ID, STEAM_ID, GAME_EXE)
    report(
        "a sibling game's emulator DLL is never adopted",
        contains(stolen, '"dllExists":false'),
        stolen
    )
    -- The game's own Unity plugin folder is found instead.
    local DATA = GAME .. "\\MyGame_Data"
    local PLUGINS = DATA .. "\\Plugins\\x86_64"
    state.dirs[GAME] = { { path = DATA, is_directory = true } }
    state.exists[PLUGINS .. "\\steam_api64.dll"] = true
    state.exists[PLUGINS .. "\\steam_settings"] = true
    local own = probe(SHORTCUT_ID, STEAM_ID, GAME_EXE)
    report(
        "the game's own nested emulator DLL is found",
        contains(own, '"dllExists":true') and contains(own, "MyGame_Data"),
        own
    )
    state.dirs = {}

    -- A1-18: a raising store read logs the pcall error text, with secrets redacted.
    local saved_read = emulators.read
    emulators.read = function()
        error("boom-key=SECRET")
    end
    main.read_emulator_achievements({ appid = STEAM_ID })
    emulators.read = saved_read
    local saved_stamp = emulators.stamp
    emulators.stamp = function()
        error("stamp-boom")
    end
    main.emulator_stamp({ appid = STEAM_ID })
    emulators.stamp = saved_stamp
    local function logged(needle)
        for _, line in ipairs(logs) do
            if contains(line, needle) then
                return true
            end
        end
        return false
    end
    report(
        "read_emulator_achievements logs the pcall error text",
        logged("read_emulator_achievements failed") and logged("boom") and not logged("SECRET"),
        table.concat(logs, " | ")
    )
    report(
        "emulator_stamp logs the pcall error text",
        logged("emulator_stamp failed") and logged("stamp-boom"),
        table.concat(logs, " | ")
    )

    restore(saved)
end

-- 8. The emulator DLL may live in a sibling folder (KCD2's RUNE build keeps
-- steam_api64.dll in Bin\Win64Shared while the exe is in Bin\Win64Master...).
-- The probe and the schema write must follow the DLL, not the exe.
local function test_emulator_schema_location(report)
    local STEAM_ID = "1771300"
    local SHORTCUT_ID = "999001"
    local EXE = "C:\\Games\\KCD\\Bin\\Win64MasterMasterSteamPGO\\KingdomCome.exe"
    local EXE_DIR = "C:\\Games\\KCD\\Bin\\Win64MasterMasterSteamPGO"
    local BIN_DIR = "C:\\Games\\KCD\\Bin"
    local SHARED = "C:\\Games\\KCD\\Bin\\Win64Shared"
    local DLL = SHARED .. "\\steam_api64.dll"
    local EMU_INI = SHARED .. "\\steam_emu.ini"
    local SETTINGS = SHARED .. "\\steam_settings"
    local SCHEMA = SETTINGS .. "\\achievements.json"

    local state = {
        exists = { [EXE] = true, [DLL] = true, [EMU_INI] = true },
        entries = {
            { path = DLL, is_file = true },
            { path = EXE_DIR .. "\\WHGame.dll", is_file = true },
        },
        created = {},
        writes = {},
        files = {},
    }

    local saved = world({
        fs = fs_stub({
            exists = function(path)
                return state.exists[path] == true
            end,
            list_recursive = function(root)
                if root == BIN_DIR then
                    return state.entries
                end
                return {}
            end,
            create_directories = function(path)
                state.created[#state.created + 1] = path
                state.exists[path] = true
                return true
            end,
        }),
        json = json_stub(),
        logger = quiet_logger(),
        millennium = {
            ready = function() end,
            steam_path = function()
                return "C:/Steam"
            end,
        },
        steam = {
            request = function()
                return {}
            end,
            clear_cache = function()
                return 0
            end,
            redact = redact_stub,
        },
        emulators = {
            read = function()
                return { source = "rune", entries = 2, earned = {}, sources = { "rune" } }
            end,
            paths = function()
                return {}
            end,
            stamp = function()
                return { mtime = 0, source = "", sources = {} }
            end,
            clear_cache = function()
                return 0
            end,
        },
        data = {
            install_for_path = function()
                return nil
            end,
            find_game = function()
                return nil
            end,
            game_dir = function()
                return nil
            end,
            read_json = function()
                return nil
            end,
            write_json = function()
                return false
            end,
            update_meta = function()
                return nil
            end,
            meta = function()
                return nil
            end,
        },
        utils = utils_stub({
            getenv = env_stub("C:/App", "C:/Pub"),
            read_file = function(path)
                return state.files[path]
            end,
            write_file = function(path, contents)
                state.writes[#state.writes + 1] = { path = path, contents = contents }
                state.exists[path] = true
                return true
            end,
        }),
    })

    local loaded, main = pcall(require, "main")
    if not loaded then
        restore(saved)
        report("loads: backend/main.lua for the schema location test", false, main)
        return
    end

    local probe = main.emulator_probe({
        shortcutAppId = SHORTCUT_ID,
        steamAppId = STEAM_ID,
        exePath = EXE,
    })
    report(
        "a sibling emulator DLL is found",
        contains(probe, '"dllExists":true') and contains(probe, "Win64Shared"),
        probe
    )
    report(
        "the schema path follows the DLL, not the exe",
        contains(probe, "Win64Shared") and contains(probe, "achievements.json") and not contains(probe, "Win64MasterMasterSteamPGO\\\\steam_settings"),
        probe
    )

    local write = main.emulator_write_schema({
        exePath = EXE,
        achievements = { { name = "ACH_1", displayName = "One" } },
    })
    report(
        "the schema is written next to the DLL",
        contains(write, '"ok":true') and #state.writes == 1 and state.writes[1].path == SCHEMA,
        tostring(write) .. " writes=" .. tostring(#state.writes)
    )
    report(
        "the emulator's own steam_settings folder is created",
        #state.created == 1 and state.created[1] == SETTINGS,
        table.concat(state.created, ",")
    )

    -- A1-4: an existing schema must not add steam_appid.txt on its own.
    state.writes = {}
    local exists = main.emulator_write_schema({
        exePath = EXE,
        steamAppId = STEAM_ID,
        achievements = { { name = "ACH_1", displayName = "One" } },
    })
    report(
        "an existing schema adds no steam_appid.txt",
        contains(exists, '"reason":"exists"') and contains(exists, '"appidWrote":false') and #state.writes == 0,
        tostring(exists) .. " writes=" .. tostring(#state.writes)
    )

    -- Creating the schema is the one moment the missing AppID file is added.
    state.exists[SCHEMA] = nil
    state.writes = {}
    local created = main.emulator_write_schema({
        exePath = EXE,
        steamAppId = STEAM_ID,
        achievements = { { name = "ACH_1", displayName = "One" } },
    })
    local appid_path = SETTINGS .. "\\steam_appid.txt"
    local appid_write = nil
    for _, item in ipairs(state.writes) do
        if item.path == appid_path then
            appid_write = item
        end
    end
    report(
        "creating the schema adds the missing AppID file",
        contains(created, '"appidWrote":true') and appid_write ~= nil and appid_write.contents == STEAM_ID .. "\r\n",
        tostring(created) .. " writes=" .. tostring(#state.writes)
    )
    report(
        "the schema is written before the AppID file",
        #state.writes == 2 and state.writes[1].path == SCHEMA and state.writes[2].path == appid_path,
        tostring(state.writes[1] and state.writes[1].path) .. "," .. tostring(state.writes[2] and state.writes[2].path)
    )

    -- An AppID file that already exists is never overwritten.
    state.exists[SCHEMA] = nil
    state.writes = {}
    local kept = main.emulator_write_schema({
        exePath = EXE,
        steamAppId = STEAM_ID,
        achievements = { { name = "ACH_1", displayName = "One" } },
    })
    report(
        "an existing steam_appid.txt is left alone",
        contains(kept, '"appidWrote":false') and #state.writes == 1 and state.writes[1].path == SCHEMA,
        tostring(kept) .. " writes=" .. tostring(#state.writes)
    )

    -- A1-15: the shared detector keeps the writer's RUNE refusal.
    state.files[EMU_INI] = "[Emulator]\nRUNE\n"
    local rune_write = main.emulator_write_schema({
        exePath = EXE,
        achievements = { { name = "ACH_1", displayName = "One" } },
    })
    report(
        "the schema writer still refuses a RUNE folder",
        contains(rune_write, '"reason":"emulator-ignores-schema"') and contains(rune_write, '"emulator":"rune"'),
        rune_write
    )

    restore(saved)
end

-- 9. A bare steam_api64.dll in a sibling library folder does not prove that
-- the emulator owns it: returning it would write the schema into another game.
-- A sibling that carries steam_settings still wins when the exe sits in an
-- engine bin folder (KCD2's Bin\Win64Shared); a sibling at the library level
-- never wins, because that is another game.
local function test_emulator_dll_ownership(report)
    local STEAM_ID = "1771300"
    local SHORTCUT_ID = "999002"
    local LIBRARY = "C:\\Library"
    local GAME_BIN = LIBRARY .. "\\MyGame\\Bin"
    local GAME_DIR = GAME_BIN .. "\\Win64MasterMasterSteamPGO"
    local EXE = GAME_DIR .. "\\Game.exe"
    local SIBLING = GAME_BIN .. "\\Win64Shared"
    local SIBLING_DLL = SIBLING .. "\\steam_api64.dll"
    local SIBLING_SETTINGS = SIBLING .. "\\steam_settings"
    local SIBLING_SCHEMA = SIBLING_SETTINGS .. "\\achievements.json"

    local state = {
        exists = { [EXE] = true, [SIBLING_DLL] = true },
        created = {},
        writes = {},
    }

    local saved = world({
        fs = fs_stub({
            exists = function(path)
                return state.exists[path] == true
            end,
            list = function(dir)
                if dir == GAME_BIN then
                    return {
                        { path = GAME_DIR, is_directory = true },
                        { path = SIBLING, is_directory = true },
                    }
                end
                return {}
            end,
            create_directories = function(path)
                state.created[#state.created + 1] = path
                state.exists[path] = true
                return true
            end,
        }),
        json = json_stub(),
        logger = quiet_logger(),
        millennium = {
            ready = function() end,
            steam_path = function()
                return "C:/Steam"
            end,
        },
        steam = {
            request = function()
                return {}
            end,
            clear_cache = function()
                return 0
            end,
            redact = redact_stub,
        },
        emulators = {
            read = function()
                return { source = "", entries = 0, earned = {}, sources = {} }
            end,
            paths = function()
                return {}
            end,
            stamp = function()
                return { mtime = 0, source = "", sources = {} }
            end,
            clear_cache = function()
                return 0
            end,
        },
        utils = utils_stub({
            getenv = env_stub("C:/App", "C:/Pub"),
            read_file = function()
                return nil
            end,
            write_file = function(path, contents)
                state.writes[#state.writes + 1] = { path = path, contents = contents }
                state.exists[path] = true
                return true
            end,
        }),
    })

    local loaded, main = pcall(require, "main")
    if not loaded then
        restore(saved)
        report("loads: backend/main.lua for the DLL ownership test", false, main)
        return
    end

    local bare = main.emulator_probe({
        shortcutAppId = SHORTCUT_ID,
        steamAppId = STEAM_ID,
        exePath = EXE,
    })
    report(
        "a bare DLL in a sibling game folder is not the emulator",
        contains(bare, '"dllExists":false') and not contains(bare, "Win64Shared"),
        bare
    )

    local refused = main.emulator_write_schema({
        exePath = EXE,
        achievements = { { name = "ACH_1", displayName = "One" } },
    })
    report(
        "the repair writes nothing when no folder proves ownership",
        contains(refused, '"reason":"no-emulator"') and #state.writes == 0 and #state.created == 0,
        tostring(refused) .. " writes=" .. tostring(#state.writes)
    )

    -- The same sibling is a valid target once it proves ownership.
    state.exists[SIBLING_SETTINGS] = true
    local owned = main.emulator_probe({
        shortcutAppId = SHORTCUT_ID,
        steamAppId = STEAM_ID,
        exePath = EXE,
    })
    report(
        "a sibling folder with steam_settings is still found",
        contains(owned, '"dllExists":true') and contains(owned, "Win64Shared"),
        owned
    )

    local written = main.emulator_write_schema({
        exePath = EXE,
        achievements = { { name = "ACH_1", displayName = "One" } },
    })
    report(
        "the schema is written into the owned sibling folder",
        contains(written, '"ok":true')
            and #state.writes == 1
            and state.writes[1].path == SIBLING_SCHEMA,
        tostring(written) .. " writes=" .. tostring(#state.writes)
    )

    restore(saved)
end

-- 9a. Nested Unity and Unreal layouts answer only when the scanned ancestor,
-- the DLL's own folder or the exe's folder proves ownership (steam_emu.ini or
-- steam_settings). A deep exe must not resolve a DLL outside its game folder,
-- where the schema write would land in another game.
local function test_emulator_nested_layouts(report)
    local STEAM_ID = "1771300"
    local SHORTCUT_ID = "999003"

    ---Load main.lua against one nested-layout scenario.
    ---@param scenario table { exists, dirs, writes, created }
    ---@return table|nil main
    ---@return table|nil saved
    local function load_main(scenario)
        local saved = world({
            fs = fs_stub({
                exists = function(path)
                    return scenario.exists[path] == true
                end,
                list = function(dir)
                    return scenario.dirs[dir] or {}
                end,
                create_directories = function(path)
                    scenario.created[#scenario.created + 1] = path
                    scenario.exists[path] = true
                    return true
                end,
            }),
            json = json_stub({
                decode = function(text)
                    if scenario.decode then
                        return scenario.decode(text)
                    end
                    return nil
                end,
            }),
            logger = quiet_logger(),
            millennium = {
                ready = function() end,
                steam_path = function()
                    return "C:/Steam"
                end,
            },
            steam = {
                request = function()
                    return {}
                end,
                clear_cache = function()
                    return 0
                end,
                redact = redact_stub,
            },
            emulators = {
                read = function()
                    return { source = "", entries = 0, earned = {}, sources = {} }
                end,
                paths = function()
                    return {}
                end,
                stamp = function()
                    return { mtime = 0, source = "", sources = {} }
                end,
                clear_cache = function()
                    return 0
                end,
            },
            utils = utils_stub({
                getenv = env_stub("C:/App", "C:/Pub"),
                read_file = function(path)
                    if scenario.reads and scenario.reads[path] ~= nil then
                        return scenario.reads[path]
                    end
                    return nil
                end,
                write_file = function(path, contents)
                    scenario.writes[#scenario.writes + 1] = { path = path, contents = contents }
                    scenario.exists[path] = true
                    return true
                end,
            }),
        })
        local loaded, main = pcall(require, "main")
        if not loaded then
            restore(saved)
            return nil
        end
        return main, saved
    end

    -- Unity: <Game>\<Name>_Data\Plugins\x86_64\steam_api64.dll with
    -- steam_settings in the game root.
    local UNITY_ROOT = "C:\\Games\\UnityGame"
    local UNITY_EXE = UNITY_ROOT .. "\\UnityGame.exe"
    local UNITY_DATA = UNITY_ROOT .. "\\UnityGame_Data"
    local UNITY_PLUGINS = UNITY_DATA .. "\\Plugins\\x86_64"
    local UNITY_DLL = UNITY_PLUGINS .. "\\steam_api64.dll"
    local UNITY_ROOT_SETTINGS = UNITY_ROOT .. "\\steam_settings"
    local UNITY_SETTINGS = UNITY_PLUGINS .. "\\steam_settings"
    local UNITY_SCHEMA = UNITY_SETTINGS .. "\\achievements.json"
    local unity = {
        exists = { [UNITY_EXE] = true, [UNITY_DLL] = true, [UNITY_ROOT_SETTINGS] = true },
        dirs = { [UNITY_ROOT] = { { path = UNITY_DATA, is_directory = true } } },
        writes = {},
        created = {},
        reads = {},
    }

    local unity_main, unity_saved = load_main(unity)
    if not unity_main then
        report("loads: backend/main.lua for the Unity nested layout", false, "unity")
        return
    end

    local unity_probe = unity_main.emulator_probe({
        shortcutAppId = SHORTCUT_ID,
        steamAppId = STEAM_ID,
        exePath = UNITY_EXE,
    })
    report(
        "the Unity _Data\\Plugins layout is found when the game root owns it",
        contains(unity_probe, '"dllExists":true') and contains(unity_probe, "UnityGame_Data"),
        unity_probe
    )
    report(
        "the Unity schema target is the DLL's own steam_settings",
        contains(unity_probe, "Plugins") and contains(unity_probe, "steam_settings"),
        unity_probe
    )

    local unity_write = unity_main.emulator_write_schema({
        exePath = UNITY_EXE,
        achievements = { { name = "ACH_1", displayName = "One" } },
    })
    report(
        "the Unity schema is written next to the DLL",
        contains(unity_write, '"ok":true')
            and #unity.writes == 1
            and unity.writes[1].path == UNITY_SCHEMA,
        tostring(unity_write) .. " writes=" .. tostring(#unity.writes)
    )
    report(
        "the Unity steam_settings folder is created next to the DLL",
        #unity.created == 1 and unity.created[1] == UNITY_SETTINGS,
        table.concat(unity.created, ",")
    )

    -- The panel reads this schema when Steam has no API key or network.
    unity.exists[UNITY_SCHEMA] = true
    unity.reads[UNITY_SCHEMA] = "\239\187\191" .. "[{\"name\":\"ACH_1\"}]"
    unity.decode = function(text)
        if string.sub(text, 1, 1) == "\239" then
            return nil
        end
        return {
            {
                name = "ACH_1",
                displayName = "One",
                description = "First",
                hidden = false,
                icon = "images/aaa.jpg",
                icongray = "images/bbb.jpg",
            },
            {
                name = "ACH_2",
                displayName = "Two",
                description = "",
                hidden = true,
                icon = "images/ccc.jpg",
            },
        }
    end

    local local_schema = unity_main.read_local_schema({ exePath = UNITY_EXE })
    report(
        "read_local_schema reads the schema next to the emulator DLL",
        contains(local_schema, '"ok":true')
            and contains(local_schema, '"count":2')
            and contains(local_schema, '"displayName":"One"')
            and contains(local_schema, '"icon":"images/aaa.jpg"'),
        local_schema
    )
    report(
        "read_local_schema strips a UTF-8 BOM",
        contains(local_schema, '"ok":true'),
        local_schema
    )
    report(
        "read_local_schema keeps the hidden flag",
        contains(local_schema, '"hidden":true') and contains(local_schema, '"hidden":false'),
        local_schema
    )

    unity.decode = function()
        return nil
    end
    local broken_schema = unity_main.read_local_schema({ exePath = UNITY_EXE })
    report(
        "read_local_schema refuses unparsable JSON",
        contains(broken_schema, '"reason":"parse-failed"'),
        broken_schema
    )

    unity.decode = function()
        return { { displayName = "no name" } }
    end
    local nameless = unity_main.read_local_schema({ exePath = UNITY_EXE })
    report(
        "read_local_schema refuses an entry without a name",
        contains(nameless, '"reason":"invalid-schema"'),
        nameless
    )

    unity.exists[UNITY_SCHEMA] = nil
    local missing_schema = unity_main.read_local_schema({ exePath = UNITY_EXE })
    report(
        "read_local_schema reports a missing schema",
        contains(missing_schema, '"reason":"no-schema"') and contains(missing_schema, "Plugins"),
        missing_schema
    )
    unity.exists[UNITY_SCHEMA] = true

    local no_dll_exe = "C:\\Games\\NoEmulator\\NoEmulator.exe"
    unity.exists[no_dll_exe] = true
    local no_emulator = unity_main.read_local_schema({ exePath = no_dll_exe })
    report(
        "read_local_schema refuses a game without an emulator",
        contains(no_emulator, '"reason":"no-emulator"'),
        no_emulator
    )

    restore(unity_saved)

    -- Unreal: <Game>\Engine\Binaries\ThirdParty\Steamworks\<version>\Win64 with
    -- steam_emu.ini in the game root.
    local UNREAL_ROOT = "C:\\Games\\UnrealGame"
    local UNREAL_EXE = UNREAL_ROOT .. "\\Binaries\\Win64\\UnrealGame.exe"
    local UNREAL_ENGINE = UNREAL_ROOT .. "\\Engine\\Binaries\\ThirdParty\\Steamworks"
    local UNREAL_VERSION = UNREAL_ENGINE .. "\\Steamv157"
    local UNREAL_DLL_DIR = UNREAL_VERSION .. "\\Win64"
    local UNREAL_DLL = UNREAL_DLL_DIR .. "\\steam_api64.dll"
    local UNREAL_ROOT_INI = UNREAL_ROOT .. "\\steam_emu.ini"
    local UNREAL_SETTINGS = UNREAL_DLL_DIR .. "\\steam_settings"
    local UNREAL_SCHEMA = UNREAL_SETTINGS .. "\\achievements.json"
    local unreal = {
        exists = { [UNREAL_EXE] = true, [UNREAL_DLL] = true, [UNREAL_ROOT_INI] = true },
        dirs = { [UNREAL_ENGINE] = { { path = UNREAL_VERSION, is_directory = true } } },
        writes = {},
        created = {},
    }

    local unreal_main, unreal_saved = load_main(unreal)
    if not unreal_main then
        report("loads: backend/main.lua for the Unreal nested layout", false, "unreal")
        return
    end

    local unreal_probe = unreal_main.emulator_probe({
        shortcutAppId = SHORTCUT_ID,
        steamAppId = STEAM_ID,
        exePath = UNREAL_EXE,
    })
    report(
        "the Unreal Engine Steamworks layout is found when the game root owns it",
        contains(unreal_probe, '"dllExists":true') and contains(unreal_probe, "Steamv157"),
        unreal_probe
    )
    report(
        "the Unreal schema target is the DLL's own steam_settings",
        contains(unreal_probe, "Steamv157") and contains(unreal_probe, "steam_settings"),
        unreal_probe
    )

    local unreal_write = unreal_main.emulator_write_schema({
        exePath = UNREAL_EXE,
        achievements = { { name = "ACH_1", displayName = "One" } },
    })
    report(
        "the Unreal schema is written next to the DLL",
        contains(unreal_write, '"ok":true')
            and #unreal.writes == 1
            and unreal.writes[1].path == UNREAL_SCHEMA,
        tostring(unreal_write) .. " writes=" .. tostring(#unreal.writes)
    )
    report(
        "the Unreal steam_settings folder is created next to the DLL",
        #unreal.created == 1 and unreal.created[1] == UNREAL_SETTINGS,
        table.concat(unreal.created, ",")
    )
    restore(unreal_saved)

    -- Negative: the only DLL sits under a library-level Engine folder, outside
    -- the game folder, and no folder in the chain proves ownership.
    local LIBRARY = "C:\\Library"
    local LIBRARY_ROOT = LIBRARY .. "\\MyGame"
    local LIBRARY_EXE = LIBRARY_ROOT .. "\\Win64\\Game.exe"
    local LIBRARY_ENGINE = LIBRARY .. "\\Engine\\Binaries\\ThirdParty\\Steamworks"
    local LIBRARY_VERSION = LIBRARY_ENGINE .. "\\Steamv157"
    local LIBRARY_DLL = LIBRARY_VERSION .. "\\Win64\\steam_api64.dll"
    local negative = {
        exists = { [LIBRARY_EXE] = true, [LIBRARY_DLL] = true },
        dirs = { [LIBRARY_ENGINE] = { { path = LIBRARY_VERSION, is_directory = true } } },
        writes = {},
        created = {},
    }

    local negative_main, negative_saved = load_main(negative)
    if not negative_main then
        report("loads: backend/main.lua for the nested ownership test", false, "negative")
        return
    end

    local refused_probe = negative_main.emulator_probe({
        shortcutAppId = SHORTCUT_ID,
        steamAppId = STEAM_ID,
        exePath = LIBRARY_EXE,
    })
    report(
        "a nested DLL outside the game folder needs ownership proof",
        contains(refused_probe, '"dllExists":false') and not contains(refused_probe, "Engine"),
        refused_probe
    )

    local refused_write = negative_main.emulator_write_schema({
        exePath = LIBRARY_EXE,
        achievements = { { name = "ACH_1", displayName = "One" } },
    })
    report(
        "the repair refuses a nested DLL with no ownership proof",
        contains(refused_write, '"reason":"no-emulator"')
            and #negative.writes == 0
            and #negative.created == 0,
        tostring(refused_write) .. " writes=" .. tostring(#negative.writes) .. " created=" .. tostring(#negative.created)
    )
    restore(negative_saved)
end

-- 10. #15: utils first, CRT io/os fallback for old builds and non-ASCII paths.
local function test_io_fallback(report)
    local STEAM = "C:/Игры/Steam"
    local LOGINUSERS = STEAM .. "/config/loginusers.vdf"
    local PROVEN = table.concat({
        '"users"',
        "{",
        '\t"76561198000000007"',
        "\t{",
        '\t\t"MostRecent"\t\t"1"',
        "\t}",
        "}",
    }, "\n")
    local real_io_open = io.open
    local real_getenv = os.getenv
    local opened = {}

    local function fake_read_open(path, mode)
        opened[#opened + 1] = tostring(path) .. ":" .. tostring(mode)
        if tostring(path) == LOGINUSERS and tostring(mode) == "rb" then
            return {
                read = function()
                    return PROVEN
                end,
                close = function()
                    return true
                end,
            }
        end
        return nil
    end

    local function main_stubs(options)
        options = options or {}
        return {
            fs = fs_stub({ join = join_forward }),
            json = json_stub(),
            logger = quiet_logger(),
            millennium = {
                ready = function() end,
                steam_path = function()
                    return STEAM
                end,
            },
            steam = {
                request = function()
                    return {}
                end,
                clear_cache = function()
                    return 0
                end,
                redact = redact_stub,
            },
            emulators = {
                read = function()
                    return { source = "", entries = 0, earned = {}, sources = {} }
                end,
                paths = function()
                    return {}
                end,
                stamp = function()
                    return { mtime = 0, source = "", sources = {} }
                end,
                clear_cache = function()
                    return 0
                end,
            },
            utils = options.utils,
        }
    end

    -- 8a. No utils module: io.open carries a non-ASCII path.
    local saved = world(main_stubs())
    io.open = fake_read_open
    local loaded, main = pcall(require, "main")
    report("loads: backend/main.lua without a utils module", loaded, main)
    if loaded then
        local context = main.get_context()
        report(
            "the io fallback reads loginusers.vdf on a non-ASCII path",
            contains(context, '"steamid64":"76561198000000007"') and contains(context, '"steamid_known":true'),
            context
        )
        report("the io fallback actually opened the UTF-8 path", #opened > 0, table.concat(opened, ","))
    end
    io.open = real_io_open
    restore(saved)

    -- 8b. utils exists but throws: io.open still serves the file.
    opened = {}
    saved = world(main_stubs({
        utils = utils_stub({
            read_file = function()
                error("no utf8 reader")
            end,
        }),
    }))
    io.open = fake_read_open
    local fallback_loaded, fallback_main = pcall(require, "main")
    if fallback_loaded then
        local context = fallback_main.get_context()
        report(
            "a throwing utils.read_file falls back to io.open",
            contains(context, '"steamid64":"76561198000000007"') and #opened > 0,
            context
        )
    else
        report("loads: backend/main.lua with a throwing utils", false, fallback_main)
    end
    io.open = real_io_open
    restore(saved)

    -- 8c. emulators without utils: os.getenv + io.open carry the store.
    local APPDATA = "C:/App"
    local STORE = APPDATA .. "\\GSE Saves\\730\\achievements.json"
    opened = {}
    saved = world({
        fs = fs_stub({
            last_write_time = function(path)
                if path == STORE then
                    return 700
                end
                return nil
            end,
        }),
        json = json_stub({
            decode = function()
                return { ACH = { earned = true, earned_time = 1 } }
            end,
        }),
        logger = quiet_logger(),
    })
    os.getenv = function(name)
        if name == "APPDATA" then
            return APPDATA
        end
        return nil
    end
    io.open = function(path, mode)
        opened[#opened + 1] = tostring(path)
        if tostring(path) == STORE and tostring(mode) == "rb" then
            return {
                read = function()
                    return "GSE"
                end,
                close = function()
                    return true
                end,
            }
        end
        return nil
    end
    local emu_loaded, emulators = pcall(require, "emulators")
    report("loads: backend/emulators.lua without a utils module", emu_loaded, emulators)
    if emu_loaded then
        local result = emulators.read(730)
        report(
            "emulators reads a store through os.getenv + io.open when utils is missing",
            result.source == "gse" and result.entries == 1,
            tostring(result.source) .. "/" .. tostring(result.entries)
        )
    end
    io.open = real_io_open
    os.getenv = real_getenv
    restore(saved)

    -- 8d. utils.getenv is preferred over os.getenv.
    opened = {}
    saved = world({
        fs = fs_stub(),
        json = json_stub(),
        logger = quiet_logger(),
        utils = utils_stub({ getenv = env_stub("C:/Utf8 App", "C:/Utf8 Pub") }),
    })
    os.getenv = function()
        error("os.getenv must not be used when utils.getenv works")
    end
    local prefer_loaded, prefer_emulators = pcall(require, "emulators")
    report("loads: backend/emulators.lua with utils.getenv", prefer_loaded, prefer_emulators)
    if prefer_loaded then
        local prefer_paths = prefer_emulators.paths(730)
        report(
            "utils.getenv builds every store path without os.getenv",
            #prefer_paths == 5 and prefer_paths[1].path == "C:/Utf8 App\\GSE Saves\\730\\achievements.json",
            tostring(#prefer_paths)
        )
    end
    os.getenv = real_getenv
    restore(saved)

end

-- 9. Overlay migration: old RUNE saves and achievements move into the Goldberg
-- store with backups; the sources are never changed.
local function test_overlay_migration(report)
    local APPDATA = "C:/Users/Test/AppData/Roaming"
    local PUBLIC = "C:/Users/Public"
    local APPID = "2054970"
    local rune_root = PUBLIC .. "\\Documents\\Steam\\RUNE\\" .. APPID .. "\\remote"
    local goldberg_root = APPDATA .. "\\Goldberg SteamEmu Saves\\" .. APPID .. "\\remote"
    local rune_ini = PUBLIC .. "\\Documents\\Steam\\RUNE\\" .. APPID .. "\\achievements.ini"
    local goldberg_json = APPDATA .. "\\Goldberg SteamEmu Saves\\" .. APPID .. "\\achievements.json"
    local goldberg_fresh = '{"3":{"earned":true,"earned_time":50}}'

    local files = {
        [rune_ini] = "[1]\nAchieved=1\nUnlockTime=100\n\n[2]\nAchieved=1\nUnlockTime=200\n\n[3]\nAchieved=0\nUnlockTime=0\n",
        [goldberg_json] = goldberg_fresh,
        [rune_root .. "\\win64_save\\data00-1.bin"] = "rune-profile",
        [rune_root .. "\\win64_save\\data000.bin"] = "rune-slot",
        [goldberg_root .. "\\win64_save\\data00-1.bin"] = "goldberg-fresh",
    }
    local listed = {
        [rune_root] = {
            { path = rune_root .. "\\win64_save\\data00-1.bin", is_file = true },
            { path = rune_root .. "\\win64_save\\data000.bin", is_file = true },
        },
        [goldberg_root] = {
            { path = goldberg_root .. "\\win64_save\\data00-1.bin", is_file = true },
        },
    }

    local saved = world({
        fs = fs_stub({
            list_recursive = function(root)
                return listed[root] or {}
            end,
            is_directory = function(path)
                return listed[path] ~= nil
            end,
            last_write_time = function(path)
                return files[path] and 100 or nil
            end,
        }),
        json = json_stub({
            decode = function(text)
                if text == goldberg_fresh then
                    return { ["3"] = { earned = true, earned_time = 50 } }
                end
                return nil
            end,
        }),
        logger = quiet_logger(),
        utils = utils_stub({
            getenv = env_stub(APPDATA, PUBLIC),
            read_file = function(path)
                return files[path]
            end,
        }),
    })

    local fail_writes = {}
    local saved_io_open = io.open
    io.open = function(path, mode)
        if mode == "rb" then
            local data = files[path]
            if not data then
                return nil
            end
            return {
                read = function(_, fmt)
                    if fmt == "*a" then
                        return data
                    end
                    return nil
                end,
                seek = function(_, whence)
                    if whence == "end" then
                        return #data
                    end
                    return 0
                end,
                close = function() end,
            }
        end
        if mode == "wb" then
            local failed = false
            return {
                write = function(_, value)
                    if fail_writes[path] then
                        failed = true
                        return nil, "disk full"
                    end
                    files[path] = value
                    return #value
                end,
                close = function()
                    if failed then
                        files[path] = nil
                    end
                    return true
                end,
            }
        end
        return nil
    end

    -- A1-8: the Windows CRT refuses to rename over an existing store; the
    -- virtual rename mirrors the successful first attempt.
    local saved_rename = os.rename
    os.rename = function(source, destination)
        if files[source] == nil then
            return nil, "missing"
        end
        files[destination] = files[source]
        files[source] = nil
        return true
    end

    local ok, problem = pcall(function()
        local loaded, emulators = pcall(require, "emulators")
        if not loaded then
            report("loads: backend/emulators.lua for the overlay migration", false, emulators)
            return
        end

        local function by_key(list, key)
            for _, item in ipairs(list) do
                if item.key == key then
                    return item
                end
            end
            return nil
        end

        local dirs = emulators.save_dirs(APPID)
        report("save_dirs lists every save root", #dirs == 4, tostring(#dirs))
        local rune_dir = by_key(dirs, "rune")
        report(
            "save_dirs points at the RUNE remote folder",
            rune_dir ~= nil and rune_dir.path == rune_root and rune_dir.files == 2,
            rune_dir and (rune_dir.path .. "/" .. tostring(rune_dir.files)) or "missing"
        )
        local goldberg_dir = by_key(dirs, "goldberg")
        report(
            "save_dirs points at the Goldberg remote folder",
            goldberg_dir ~= nil and goldberg_dir.path == goldberg_root and goldberg_dir.files == 1,
            goldberg_dir and goldberg_dir.path or "missing"
        )

        local saved_result = emulators.migrate_saves(APPID, "rune", "goldberg")
        report(
            "migrate_saves copies every source file",
            saved_result.ok == true and saved_result.copied == 2,
            tostring(saved_result.copied)
        )
        report("migrate_saves backs up the overwritten file", saved_result.backups == 1, tostring(saved_result.backups))
        report(
            "migrate_saves writes the RUNE bytes",
            files[goldberg_root .. "\\win64_save\\data000.bin"] == "rune-slot",
            tostring(files[goldberg_root .. "\\win64_save\\data000.bin"])
        )
        report(
            "migrate_saves keeps the source untouched",
            files[rune_root .. "\\win64_save\\data00-1.bin"] == "rune-profile",
            tostring(files[rune_root .. "\\win64_save\\data00-1.bin"])
        )
        local no_files = emulators.migrate_saves(APPID, "codex", "goldberg")
        report(
            "migrate_saves refuses a store without files",
            no_files.ok == false and no_files.reason == "no-files",
            no_files.reason
        )

        local merged = emulators.migrate_achievements(APPID, "rune", "goldberg")
        report(
            "migrate_achievements merges the RUNE unlocks",
            merged.ok == true and merged.migrated == 2,
            tostring(merged.migrated)
        )
        local written = files[goldberg_json] or ""
        report(
            "migrate_achievements keeps the existing Goldberg unlock",
            contains(written, '"3":{"earned":true,"earned_time":50}'),
            written
        )
        report(
            "migrate_achievements writes the RUNE unlock time",
            contains(written, '"1":{"earned":true,"earned_time":100}'),
            written
        )
        report("migrate_achievements skips locked entries", not contains(written, '"earned":false'), written)
        local backed_up = false
        for key in pairs(files) do
            if string.find(key, "achievements%.json%.bak%-%d+$") then
                backed_up = true
            end
        end
        report("migrate_achievements backs up the old JSON", backed_up, "no backup")
        report(
            "migrate_achievements leaves no temporary store",
            files[goldberg_json .. ".tmp"] == nil,
            tostring(files[goldberg_json .. ".tmp"])
        )

        -- A1-8: a failed temporary write must leave the store byte-identical.
        local store_before_failure = files[goldberg_json]
        fail_writes[goldberg_json .. ".tmp"] = true
        local failed_write = emulators.write_earned(goldberg_json, {
            ["9"] = { earned = true, earned_time = 9 },
        })
        fail_writes[goldberg_json .. ".tmp"] = nil
        report("write_earned reports a failed temporary write", failed_write == false, tostring(failed_write))
        report(
            "a failed store write leaves the previous bytes",
            files[goldberg_json] == store_before_failure,
            tostring(files[goldberg_json])
        )
        report(
            "a failed store write removes the temporary",
            files[goldberg_json .. ".tmp"] == nil,
            tostring(files[goldberg_json .. ".tmp"])
        )
    end)

    io.open = saved_io_open
    os.rename = saved_rename
    restore(saved)
    if not ok then
        error(problem)
    end
end

---2.x The dxgi loader: RUNE keeps the genuine steam_api64.dll and substitutes
---Steam\steamclient64.dll, so there is no load_dlls hook. A dxgi.dll next to
---the exe loads the overlay instead. No real game folder is touched.
local function test_overlay_loader(report)
    local game = "C:\\Games\\TestGame"
    local exe = game .. "\\TestGame.exe"
    local plugin_root = "C:\\Plugins\\steam-shortcut-news"
    local overlay_src = plugin_root .. "\\overlay"
    local load_dir = game .. "\\steam_settings\\load_dlls"
    local loader = game .. "\\dxgi.dll"
    local marker = "shortcut-news-dxgi-loader"
    local rune_ini = game .. "\\steam_settings\\configs.overlay.ini"
    local lower_game = "C:\\Games\\LowerGame"
    local lower_exe = lower_game .. "\\LowerGame.exe"
    local gse_game = "C:\\Games\\GseGame"
    local gse_exe = gse_game .. "\\GseGame.exe"
    local gse_ini = gse_game .. "\\steam_settings\\configs.overlay.ini"

    local SCHEMA_JSON = '[{"name":"ACH_1","displayName":"One","icon":"images/0123456789abcdef0123456789abcdef01234567.jpg"}]'

    local function pe(magic)
        local header = "MZ" .. string.rep("\0", 0x3A) .. string.char(0x80, 0, 0, 0)
        header = header .. string.rep("\0", 0x80 - #header)
        header = header .. "PE\0\0" .. string.rep("\0", 20)
        return header .. string.char(0x0B, magic)
    end

    local files = {
        [exe] = pe(0x02),
        [game .. "\\Steam\\steam_emu.ini"] = "[Settings]\nAppId=2054970\nUserName=RUNE\n",
        [game .. "\\Steam\\steamclient64.dll"] = "rune-client",
        [game .. "\\steam_api64.dll"] = "MZ genuine valve dll",
        [rune_ini] = "[overlay::general]\nenable_experimental_overlay=1\n",
        [lower_game .. "\\LowerGame.exe"] = pe(0x02),
        [lower_game .. "\\Steam\\steam_emu.ini"] = "[settings]\nAppId=2054971\nUserName=lower\n",
        [lower_game .. "\\Steam\\steamclient64.dll"] = "rune-client",
        [gse_game .. "\\GseGame.exe"] = pe(0x02),
        [gse_game .. "\\steam_api64.dll"] = "MZ gse dll with load_dlls hook",
        [gse_ini] = "[OVERLAY::GENERAL]\nenable_experimental_overlay=1\n",
        [overlay_src .. "\\shortcut_news_overlay.dll"] = "overlay-dll",
        [game .. "\\steam_settings\\achievements.json"] = SCHEMA_JSON,
        [overlay_src .. "\\notification.wav"] = "wav",
        [overlay_src .. "\\dxgi.dll"] = marker .. "-payload",
    }
    local dirs = { [game] = true }
    local utils_write_fail_paths = {}

    local saved = world({
        fs = fs_stub({
            exists = function(path)
                return files[path] ~= nil or dirs[path] == true
            end,
            is_directory = function(path)
                return dirs[path] == true
            end,
            create_directories = function(path)
                dirs[path] = true
                return true
            end,
            remove = function(path)
                files[path] = nil
                return true
            end,
        }),
        json = json_stub({
            decode = function(text)
                if text == SCHEMA_JSON then
                    return {
                        {
                            name = "ACH_1",
                            displayName = "One",
                            icon = "images/0123456789abcdef0123456789abcdef01234567.jpg",
                        },
                    }
                end
                if type(text) == "string" and string.find(text, '"appid"', 1, true) then
                    return {
                        appid = string.match(text, '"appid":"([%d]+)"'),
                        icons = {},
                    }
                end
                return nil
            end,
        }),
        logger = quiet_logger(),
        millennium = { steam_path = function()
            return "C:/Steam"
        end, ready = function() end },
        steam = {
            request = function()
                return { status = 200, body = "" }
            end,
            clear_cache = function()
                return 0
            end,
            redact = redact_stub,
        },
        emulators = {
            save_dirs = function()
                return {}
            end,
            read = function()
                return { source = "", entries = 0, earned = {}, sources = {} }
            end,
            stamp = function()
                return { mtime = 0, source = "", sources = {} }
            end,
            clear_cache = function() end,
            migrate_saves = function()
                return { ok = true, copied = 0, backups = 0 }
            end,
            migrate_achievements = function()
                return { ok = true, migrated = 0 }
            end,
        },
        utils = {
            read_file = function(path)
                return files[path]
            end,
            write_file = function(path, contents)
                if utils_write_fail_paths[path] then
                    return nil
                end
                files[path] = contents
                return true
            end,
            getenv = env_stub("C:/AppData", "C:/Public"),
            get_backend_path = function()
                return plugin_root .. "\\backend"
            end,
        },
    })

    -- A1-8/A1-9: a failed flush and a short read, both like a real Lua 5.1
    -- handle, so the loader copy has to report them.
    local io_close_fails = {}
    local io_read_truncated = {}
    local io_write_fail_paths = {}
    local dll_opens = 0

    local saved_io_open = io.open
    io.open = function(path, mode)
        if mode ~= "rb" and mode ~= "wb" then
            return nil
        end
        if mode == "wb" then
            local chunks = {}
            local failed = false
            return {
                write = function(_, value)
                    if io_write_fail_paths[path] then
                        failed = true
                        return nil, "disk full"
                    end
                    chunks[#chunks + 1] = value
                    return #value
                end,
                close = function()
                    if io_close_fails[path] then
                        -- Lua 5.1: a failed flush answers nil, err, never raises.
                        return nil, "flush failed"
                    end
                    if not failed then
                        files[path] = table.concat(chunks)
                    end
                    return true
                end,
            }
        end
        if path == game .. "\\steam_api64.dll" or path == gse_game .. "\\steam_api64.dll" then
            dll_opens = dll_opens + 1
        end
        local data = files[path]
        if not data then
            return nil
        end
        local offset = 0
        return {
            read = function(_, fmt)
                if fmt == "*a" then
                    local rest = string.sub(data, offset + 1)
                    offset = #data
                    if io_read_truncated[path] then
                        -- A short read: the file's own size still says more.
                        return string.sub(rest, 1, #rest - 1)
                    end
                    return rest
                end
                local count = tonumber(fmt) or #data
                if offset >= #data then
                    return nil
                end
                local chunk = string.sub(data, offset + 1, offset + count)
                offset = offset + #chunk
                return chunk
            end,
            seek = function(_, whence)
                if whence == "end" then
                    return #data
                end
                return offset
            end,
            close = function() end,
        }
    end

    local ok, problem = pcall(function()
        local loaded, main = pcall(require, "main")
        if not loaded then
            report("loads: backend/main.lua for the dxgi loader", false, main)
            return
        end

        dll_opens = 0
        local status = main.overlay_status({ exePath = exe })
        report(
            "overlay_status reads steam_api64.dll once",
            dll_opens == 1,
            "opens=" .. tostring(dll_opens)
        )
        report("status names the RUNE emulator", contains(status, '"emulator":"rune"'), status)
        report("status reads the RUNE AppId", contains(status, '"emulatorAppId":"2054970"'), status)
        report("status offers the dxgi loader", contains(status, '"loader":"dxgi"'), status)
        report("status reports the 64-bit exe", contains(status, '"exe64":true'), status)
        report("status has no loader installed yet", contains(status, '"loaderInstalled":false'), status)

        dll_opens = 0
        local install = main.overlay_install({
            exePath = exe,
            appid = 2185555232,
            steamAppId = 2054970,
            gameName = "Test",
            language = "russian",
        })
        report(
            "overlay_install reads steam_api64.dll once",
            dll_opens == 1,
            "opens=" .. tostring(dll_opens)
        )
        report("install uses the dxgi loader", contains(install, '"loader":"dxgi"'), install)
        report(
            "install writes the loader next to the exe",
            files[loader] == marker .. "-payload",
            tostring(files[loader])
        )
        report(
            "install writes the overlay DLL",
            files[load_dir .. "\\shortcut_news_overlay.dll"] == "overlay-dll",
            tostring(files[load_dir .. "\\shortcut_news_overlay.dll"])
        )
        report(
            "install pins the host exe in the config",
            contains(files[load_dir .. "\\overlay.json"] or "", '"exe":"TestGame.exe"'),
            tostring(files[load_dir .. "\\overlay.json"])
        )
        local seeded_manifest = files[load_dir .. "\\icons.json"] or ""
        report(
            "install seeds the icon manifest from the local schema",
            contains(install, '"iconsCount":1')
                and contains(seeded_manifest, "https://shared.fastly.steamstatic.com/community_assets/images/apps/2054970/0123456789abcdef0123456789abcdef01234567.jpg"),
            tostring(install) .. " manifest=" .. seeded_manifest
        )
        report(
            "install points the overlay at the emulator schema",
            contains(files[load_dir .. "\\overlay.json"] or "", '"schemaPath"')
                and contains(files[load_dir .. "\\overlay.json"] or "", "steam_settings"),
            tostring(files[load_dir .. "\\overlay.json"])
        )
        report(
            "a non-GSE game keeps its configs.overlay.ini",
            files[rune_ini] == "[overlay::general]\nenable_experimental_overlay=1\n",
            tostring(files[rune_ini])
        )

        local after = main.overlay_status({ exePath = exe })
        report("status sees the installed loader", contains(after, '"loaderInstalled":true'), after)

        -- A1-13: [settings] is the same section as [Settings] for the AppID.
        local lower_status = main.overlay_status({ exePath = lower_exe })
        report(
            "a [settings] section still supplies the RUNE AppId",
            contains(lower_status, '"emulatorAppId":"2054971"')
                and contains(lower_status, '"emulatorUser":"lower"'),
            lower_status
        )

        local status_with_icons = main.overlay_status({ exePath = exe })
        report(
            "overlay_status reports the manifest size, time and missing names",
            contains(status_with_icons, '"expected":')
                and contains(status_with_icons, '"updated":')
                and contains(status_with_icons, '"missing":'),
            status_with_icons
        )

        local png = string.char(0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)
        local stored = main.overlay_store_icons({
            exePath = exe,
            icons = {
                { name = "ACH_1", data = "iVBORw0KGgo=" },
                { name = "bad name", data = "iVBORw0KGgo=" },
                { name = "ACH_2", data = "not-base64" },
            },
        })
        report(
            "overlay_store_icons writes a real image and rejects the rest",
            contains(stored, '"stored":1')
                and contains(stored, '"failed":2')
                and files[load_dir .. "\\icons\\ACH_1.png"] == png,
            tostring(stored) .. " icon=" .. tostring(files[load_dir .. "\\icons\\ACH_1.png"])
        )
        local mismatch = main.overlay_store_icons({
            exePath = exe,
            steamAppId = "999",
            icons = { { name = "ACH_3", data = "iVBORw0KGgo=" } },
        })
        report(
            "overlay_store_icons refuses a manifest from another appid",
            contains(mismatch, '"reason":"appid-mismatch"'),
            mismatch
        )

        local removed = main.overlay_remove({ exePath = exe })
        report("remove deletes the loader", files[loader] == nil and contains(removed, '"loaderRemoved":true'), removed)
        report(
            "remove deletes the overlay files",
            files[load_dir .. "\\shortcut_news_overlay.dll"] == nil,
            "overlay DLL left"
        )

        -- A foreign dxgi.dll (ReShade and friends) must never be overwritten.
        files[loader] = "foreign-dll"
        local conflict = main.overlay_install({ exePath = exe, steamAppId = 2054970 })
        report("install refuses a foreign dxgi.dll", contains(conflict, '"reason":"dxgi-conflict"'), conflict)
        report("install leaves the foreign dxgi.dll alone", files[loader] == "foreign-dll", tostring(files[loader]))
        files[loader] = nil

        -- A1-5/A1-13: only a GSE game's configs.overlay.ini is touched, the
        -- value is only rewritten when it still enables GSE's own overlay, and
        -- an existing [OVERLAY::GENERAL] section is edited in place.
        dll_opens = 0
        local gse_install = main.overlay_install({
            exePath = gse_exe,
            appid = 2185555233,
            steamAppId = 2054971,
            gameName = "GSE",
        })
        local gse_text = files[gse_ini] or ""
        report(
            "overlay_install reads steam_api64.dll once for GSE",
            dll_opens == 1,
            "opens=" .. tostring(dll_opens)
        )
        report(
            "a GSE game gets its own overlay disabled",
            contains(gse_text, "enable_experimental_overlay=0")
                and count_of(string.lower(gse_text), "[overlay::general]") == 1
                and count_of(string.lower(gse_text), "enable_experimental_overlay") == 1,
            gse_text
        )
        report(
            "the install reports the GSE overlay edit",
            contains(gse_install, '"gseOverlayDisabled":true'),
            gse_install
        )

        local zero_ini = "[OVERLAY::GENERAL]\nenable_experimental_overlay=0\n"
        files[gse_ini] = zero_ini
        local gse_zero = main.overlay_install({ exePath = gse_exe, appid = 2185555233, steamAppId = 2054971 })
        report(
            "an already-disabled GSE overlay.ini is not rewritten",
            files[gse_ini] == zero_ini,
            tostring(files[gse_ini])
        )
        report(
            "no edit is reported when the value is already 0",
            contains(gse_zero, '"gseOverlayDisabled":false'),
            gse_zero
        )

        files[gse_ini] = "[OVERLAY::GENERAL]\nenable_experimental_overlay=1\n"
        utils_write_fail_paths[gse_ini] = true
        io_write_fail_paths[gse_ini] = true
        local failed_ini = main.overlay_install({ exePath = gse_exe, appid = 2185555233, steamAppId = 2054971 })
        utils_write_fail_paths[gse_ini] = nil
        io_write_fail_paths[gse_ini] = nil
        report(
            "a failed GSE overlay.ini edit fails the install",
            contains(failed_ini, '"reason":"write-failed"'),
            failed_ini
        )
        report(
            "a failed GSE overlay.ini edit leaves the file",
            files[gse_ini] == "[OVERLAY::GENERAL]\nenable_experimental_overlay=1\n",
            tostring(files[gse_ini])
        )

        -- A1-8: a failed flush on the loader copy is a failed install, and no
        -- dxgi.dll reaches the game folder.
        io_close_fails[loader] = true
        local loader_close = main.overlay_install({ exePath = exe, steamAppId = 2054970 })
        io_close_fails[loader] = nil
        report(
            "install reports a failed loader close",
            contains(loader_close, '"reason":"copy-failed"'),
            loader_close
        )
        report("a failed loader close writes no dxgi.dll", files[loader] == nil, tostring(files[loader]))

        -- A1-9: a truncated read of the shipped loader is a failed copy, never
        -- a smaller dxgi.dll next to the exe.
        io_read_truncated[overlay_src .. "\\dxgi.dll"] = true
        local loader_short = main.overlay_install({ exePath = exe, steamAppId = 2054970 })
        io_read_truncated[overlay_src .. "\\dxgi.dll"] = nil
        report(
            "install reports a truncated loader source",
            contains(loader_short, '"reason":"copy-failed"'),
            loader_short
        )
        report("a truncated loader source writes no dxgi.dll", files[loader] == nil, tostring(files[loader]))

        -- The overlay is 64-bit only; a PE32 game cannot host it.
        local exe32 = "C:\\Games\\TestGame32\\TestGame32.exe"
        files[exe32] = pe(0x01)
        local blocked = main.overlay_install({ exePath = exe32 })
        report("install refuses a 32-bit game", contains(blocked, '"reason":"not-64-bit"'), blocked)

        -- RUNE saves live in the RUNE store; a Goldberg migration cannot work.
        local migrate = main.overlay_migrate_saves({ exePath = exe, steamAppId = 2054970, from = "rune" })
        report("migrate refuses a RUNE game", contains(migrate, '"reason":"emulator-not-goldberg"'), migrate)
    end)

    io.open = saved_io_open
    restore(saved)
    if not ok then
        error(problem)
    end
end

---2.y Achievement icons: the panel writes a manifest of Steam CDN URLs and the
---overlay downloads/caches the images itself. The backend only validates and
---stores the URLs, so this covers sanitising, host filtering and cleanup.
local function test_overlay_icons(report)
    local game = "C:\\Games\\IconGame"
    local exe = game .. "\\IconGame.exe"
    local load_dir = game .. "\\steam_settings\\load_dlls"
    local manifest = load_dir .. "\\icons.json"
    local icons_dir = load_dir .. "\\icons"
    local first = icons_dir .. "\\class_0_unlocked.jpg"
    local second = icons_dir .. "\\class_1_unlocked.jpg"

    local files = {
        [exe] = "MZ",
        [first] = "png-bytes",
        [second] = "jpg-bytes",
    }
    local dirs = { [game] = true, [load_dir] = true, [icons_dir] = true }

    local flat_list_calls = 0
    local recursive_list_calls = 0
    local virtual_fs = fs_stub({
        exists = function(path)
            return files[path] ~= nil or dirs[path] == true
        end,
        is_directory = function(path)
            return dirs[path] == true
        end,
        create_directories = function(path)
            dirs[path] = true
            return true
        end,
        list = function(root)
            -- Emulator detection also lists folders; only the flat listing of
            -- the icon directory is what the count assertion is about.
            if root == icons_dir then
                flat_list_calls = flat_list_calls + 1
            end
            local entries = {}
            local prefix = root .. "\\"
            for path in pairs(files) do
                local relative = string.sub(path, 1, #prefix) == prefix and string.sub(path, #prefix + 1) or ""
                if relative ~= "" and not string.find(relative, "\\", 1, true) then
                    entries[#entries + 1] = { path = path, is_file = true }
                end
            end
            return entries
        end,
        list_recursive = function(root)
            recursive_list_calls = recursive_list_calls + 1
            local entries = {}
            for path in pairs(files) do
                if string.sub(path, 1, #root + 1) == root .. "\\" then
                    entries[#entries + 1] = { path = path, is_file = true }
                end
            end
            return entries
        end,
        remove = function(path)
            files[path] = nil
            dirs[path] = nil
            return true
        end,
    })
    local saved = world({
        fs = virtual_fs,
        json = json_stub(),
        logger = quiet_logger(),
        millennium = { steam_path = function()
            return "C:/Steam"
        end, ready = function() end },
        steam = {
            request = function()
                return { status = 200, body = "" }
            end,
            clear_cache = function()
                return 0
            end,
            redact = redact_stub,
        },
        emulators = {
            save_dirs = function()
                return {}
            end,
            read = function()
                return { source = "", entries = 0, earned = {}, sources = {} }
            end,
            stamp = function()
                return { mtime = 0, source = "", sources = {} }
            end,
            clear_cache = function() end,
        },
        utils = {
            read_file = function(path)
                return files[path]
            end,
            write_file = function(path, contents)
                files[path] = contents
                return true
            end,
            getenv = env_stub("C:/AppData", "C:/Public"),
            get_backend_path = function()
                return "C:/Plugins/steam-shortcut-news\\backend"
            end,
        },
    })

    local saved_io_open = io.open
    io.open = function(path, mode)
        if mode ~= "rb" then
            return nil
        end
        local data = files[path]
        if not data then
            return nil
        end
        return {
            read = function(_, fmt)
                return data
            end,
            seek = function()
                return #data
            end,
            close = function() end,
        }
    end

    local ok, problem = pcall(function()
        local loaded, main = pcall(require, "main")
        if not loaded then
            report("loads: backend/main.lua for the icon manifest", false, main)
            return
        end

        local result = main.overlay_icons({
            exePath = exe,
            steamAppId = 3204330,
            icons = {
                {
                    name = "class_0_unlocked",
                    icon = "https://shared.fastly.steamstatic.com/community_assets/images/apps/3204330/a.jpg",
                    displayName = "First Steps",
                    description = "Finish the tutorial.",
                },
                {
                    name = "class_1_unlocked",
                    icongray = "http://cdn.akamai.steamstatic.com/steamcommunity/public/images/apps/3204330/b.jpg",
                },
                { name = "name_only", displayName = "Name Only" },
                { name = "text_control", displayName = "Line\nBreak", description = "Tab\there" },
                { name = "bad name", icon = "https://shared.fastly.steamstatic.com/a.jpg" },
                { name = "evil_host", icon = "https://evil.example.com/a.jpg" },
                { name = "not_a_url", icon = "steam_settings\\img\\x.jpg" },
            },
        })
        report("overlay_icons writes the manifest", contains(result, '"ok":true'), result)
        report("overlay_icons counts the usable URLs", contains(result, '"count":4'), result)

        local written = files[manifest] or ""
        report(
            "manifest keeps the https URL",
            contains(written, "https://shared.fastly.steamstatic.com/community_assets/images/apps/3204330/a.jpg"),
            written
        )
        report(
            "manifest upgrades the http URL",
            contains(written, "https://cdn.akamai.steamstatic.com/steamcommunity/public/images/apps/3204330/b.jpg"),
            written
        )
        report("manifest drops a bad name", not contains(written, "bad name"), written)
        report("manifest drops a foreign host", not contains(written, "evil.example.com"), written)
        report("manifest drops a relative path", not contains(written, "steam_settings"), written)
        report(
            "manifest keeps the human title and description",
            contains(written, '"displayName":"First Steps"')
                and contains(written, '"description":"Finish the tutorial."'),
            written
        )
        report(
            "manifest keeps a name-only entry",
            contains(written, '"displayName":"Name Only"'),
            written
        )
        report(
            "manifest turns control characters into spaces",
            contains(written, '"displayName":"Line Break"')
                and contains(written, '"description":"Tab here"')
                and not contains(written, "Line\\nBreak"),
            written
        )

        -- Rarity: an optional Steam global percent rides along with the entry.
        -- Only a finite number in 0..100 is written; anything else is omitted.
        local cdn = "https://shared.fastly.steamstatic.com/community_assets/images/apps/3204330/"
        local percent_result = main.overlay_icons({
            exePath = exe,
            steamAppId = 3204330,
            icons = {
                { name = "rare_unlock", icon = cdn .. "rare.jpg", percent = 4.2 },
                { name = "common_unlock", icon = cdn .. "common.jpg", percent = 72.5 },
                { name = "free_unlock", icon = cdn .. "free.jpg", percent = 0 },
                { name = "no_percent", icon = cdn .. "none.jpg" },
                { name = "nan_percent", icon = cdn .. "nan.jpg", percent = 0 / 0 },
                { name = "negative_percent", icon = cdn .. "negative.jpg", percent = -1 },
                { name = "over_percent", icon = cdn .. "over.jpg", percent = 101 },
                { name = "string_percent", icon = cdn .. "string.jpg", percent = "rare" },
            },
        })
        report("overlay_icons accepts a percent", contains(percent_result, '"ok":true'), percent_result)

        local percent_manifest = files[manifest] or ""
        report("manifest writes a valid percent", contains(percent_manifest, '"percent":4.2'), percent_manifest)
        report("manifest writes a common percent", contains(percent_manifest, '"percent":72.5'), percent_manifest)
        report("manifest keeps a zero percent", contains(percent_manifest, '"percent":0'), percent_manifest)
        report(
            "manifest drops invalid percents",
            count_of(percent_manifest, '"percent"') == 3
                and not contains(percent_manifest, '"percent":-1')
                and not contains(percent_manifest, '"percent":101')
                and not contains(percent_manifest, '"percent":"rare"'),
            percent_manifest
        )
        report(
            "manifest keeps entries whose percent was dropped",
            contains(percent_manifest, '"nan_percent"')
                and contains(percent_manifest, '"negative_percent"')
                and contains(percent_manifest, '"over_percent"')
                and contains(percent_manifest, '"string_percent"')
                and contains(percent_manifest, '"no_percent"'),
            percent_manifest
        )

        local flat_before = flat_list_calls
        local recursive_before = recursive_list_calls
        local status = main.overlay_status({ exePath = exe })
        report("status reports the manifest", contains(status, '"manifest":true'), status)
        report(
            "status counts only the manifest's icons",
            contains(status, '"count":0') and flat_list_calls == flat_before + 1 and recursive_list_calls == recursive_before,
            status .. " flat=" .. (flat_list_calls - flat_before) .. " recursive=" .. (recursive_list_calls - recursive_before)
        )
        report(
            "a new manifest prunes the previous game's cached images",
            files[first] == nil and files[second] == nil,
            "old icons left: " .. tostring(files[first]) .. "," .. tostring(files[second])
        )

        -- Older clients without fs.list still count through list_recursive.
        local saved_list = virtual_fs.list
        virtual_fs.list = nil
        local fallback = main.overlay_status({ exePath = exe })
        virtual_fs.list = saved_list
        report(
            "status falls back to the recursive listing without fs.list",
            contains(fallback, '"count":0') and recursive_list_calls > recursive_before,
            fallback
        )

        local removed = main.overlay_remove({ exePath = exe })
        report("remove deletes the manifest", files[manifest] == nil and contains(removed, '"ok":true'), removed)
        report("remove deletes the cached icons", files[first] == nil and files[second] == nil, "icons left")
    end)

    io.open = saved_io_open
    restore(saved)
    if not ok then
        error(problem)
    end
end

---2.z Base64 (#28): the custom sound crosses Millennium's JSON bridge as
---text, so the codec must be strict about garbage and keep every byte.
local function test_base64(report)
    local saved = world({})
    local loaded, codec = pcall(require, "base64")
    restore(saved)
    if not loaded or type(codec) ~= "table" then
        report("loads: backend/base64.lua", false, loaded and "no table" or codec)
        return
    end

    local bytes = "Man" .. string.char(0, 255, 128)
    report("base64 encodes binary bytes", codec.encode(bytes) == "TWFuAP+A", tostring(codec.encode(bytes)))
    report("base64 pads one leftover byte", codec.encode("M") == "TQ==")
    report("base64 pads two leftover bytes", codec.encode("Ma") == "TWE=")
    report("base64 encodes an empty string", codec.encode("") == "")
    report("base64 rejects a non-string", codec.encode(nil) == nil)
    report("base64 decodes binary bytes", codec.decode("TWFuAP+A") == bytes)
    report("base64 decodes padding", codec.decode("TQ==") == "M" and codec.decode("TWE=") == "Ma")
    report("base64 rejects broken input", codec.decode("!!!") == nil and codec.decode("TQ=") == nil)
end

---2.z Every frontend callable is wrapped: a dependency that raises must produce
---a JSON answer (or cache_clear's documented number), never an exception in
---Millennium's bridge.
local function test_callable_contract(report)
    local LIFECYCLE = { on_frontend_loaded = true, on_load = true, on_unload = true }

    local function exported_names(backend)
        local names = {}
        for name in pairs(backend) do
            if not LIFECYCLE[name] then
                names[#names + 1] = name
            end
        end
        table.sort(names)
        return names
    end

    -- A quiet world: every callable answers its empty-payload contract.
    local quiet_logs = {}
    local saved = world({
        fs = fs_stub(),
        json = json_stub({ decode = json_decode }),
        logger = quiet_logger(quiet_logs),
        millennium = { ready = function() end, steam_path = function() return "" end },
        steam = { request = function() return {} end, clear_cache = function() return 0 end, redact = redact_stub },
        utils = utils_stub({ getenv = env_stub("C:/App", "C:/Pub") }),
    })
    local loaded, main = pcall(require, "main")
    if not loaded then
        restore(saved)
        report("loads: backend/main.lua for the callable contract", false, main)
        return
    end

    local names = exported_names(main)
    report("the returned table exports 27 frontend callables", #names == 27, tostring(#names))

    for _, name in ipairs(names) do
        local called, answer = pcall(main[name], nil)
        if name == "cache_clear" then
            report(
                "cache_clear answers its documented count as text",
                called and type(answer) == "string" and tonumber(answer) ~= nil,
                called and tostring(answer) or tostring(answer)
            )
        else
            local decoded = called and type(answer) == "string" and json_decode(answer) or nil
            report(
                name .. " answers a string for an empty payload",
                called and type(answer) == "string" and (name == "log_frontend" or type(decoded) == "table"),
                called and tostring(answer) or tostring(answer)
            )
        end
    end
    local redacted = main.log_frontend({
        msg = "https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=1&key=SECRET-KEY",
    })
    local redacted_line = table.concat(quiet_logs, "\n")
    report(
        "log_frontend redacts a query-string secret",
        redacted == "ok" and contains(redacted_line, "key=REDACTED") and not contains(redacted_line, "SECRET-KEY"),
        redacted_line
    )
    restore(saved)

    -- A hostile world: the dependencies raise. Every callable still has to
    -- answer instead of letting the error escape the bridge.
    local game = "C:\\Games\\RaiseGame"
    local exe = game .. "\\RaiseGame.exe"
    local plugin_root = "C:\\Plugins\\steam-shortcut-news"
    local overlay_src = plugin_root .. "\\overlay"

    local function pe64()
        local header = "MZ" .. string.rep("\0", 0x3A) .. string.char(0x80, 0, 0, 0)
        header = header .. string.rep("\0", 0x80 - #header)
        header = header .. "PE\0\0" .. string.rep("\0", 20)
        return header .. string.char(0x0B, 0x02)
    end

    local files = {
        [exe] = pe64(),
        [overlay_src .. "\\shortcut_news_overlay.dll"] = "overlay-dll",
        [overlay_src .. "\\dxgi.dll"] = "loader-dll",
    }
    local dirs = { [game] = true }
    local logs = {}
    local base_json = json_stub()
    local saved_hostile = world({
        fs = fs_stub({
            exists = function(path)
                return files[path] ~= nil or dirs[path] == true
            end,
            is_directory = function(path)
                return dirs[path] == true
            end,
            create_directories = function(path)
                dirs[path] = true
                return true
            end,
        }),
        json = {
            encode = function(value)
                -- A success answer or the overlay config raises: the callable
                -- must catch it, not the bridge.
                if type(value) == "table" and (value.enabled ~= nil or value.ok == true) then
                    error("encode exploded")
                end
                return base_json.encode(value)
            end,
            decode = json_decode,
        },
        logger = {
            info = function()
                error("log exploded")
            end,
            error = function(_, ...)
                local parts = {}
                for index = 1, select("#", ...) do
                    parts[index] = tostring(select(index, ...))
                end
                logs[#logs + 1] = table.concat(parts, " ")
            end,
            warn = function() end,
            debug = function() end,
        },
        millennium = { ready = function() end, steam_path = function() return "" end },
        steam = { request = function() return {} end, clear_cache = function() return 0 end, redact = redact_stub },
        emulators = {
            save_dirs = function()
                error("save_dirs exploded")
            end,
            paths = function()
                error("paths exploded")
            end,
            read = function()
                return { source = "", entries = 0, earned = {}, sources = {} }
            end,
            stamp = function()
                return { mtime = 0, source = "", sources = {} }
            end,
            clear_cache = function()
                return 0
            end,
        },
        data = {
            root = function()
                error("root exploded")
            end,
        },
        utils = {
            read_file = function(path)
                return files[path]
            end,
            write_file = function(path, contents)
                files[path] = contents
                return true
            end,
            getenv = env_stub("C:/App", "C:/Pub"),
            get_backend_path = function()
                return plugin_root .. "\\backend"
            end,
        },
    })

    local saved_io_open = io.open
    io.open = function(path, mode)
        if mode == "rb" then
            local data = files[path]
            if not data then
                return nil
            end
            local offset = 0
            return {
                read = function(_, fmt)
                    if fmt == "*a" then
                        local rest = string.sub(data, offset + 1)
                        offset = #data
                        return rest
                    end
                    local count = tonumber(fmt) or #data
                    if offset >= #data then
                        return nil
                    end
                    local chunk = string.sub(data, offset + 1, offset + count)
                    offset = offset + #chunk
                    return chunk
                end,
                seek = function(_, whence)
                    if whence == "end" then
                        return #data
                    end
                    return offset
                end,
                close = function() end,
            }
        end
        if mode == "wb" then
            return {
                write = function(_, value)
                    files[path] = value
                    return #value
                end,
                close = function()
                    return true
                end,
            }
        end
        return nil
    end

    local hostile_loaded, hostile_main = pcall(require, "main")
    if not hostile_loaded then
        io.open = saved_io_open
        restore(saved_hostile)
        report("loads: backend/main.lua for the raising-callable test", false, hostile_main)
        return
    end

    local payloads = {
        log_frontend = { msg = "raise" },
        api_get = { url = "https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=1" },
        read_emulator_achievements = { appid = "730" },
        emulator_stamp = { appid = "730" },
        emulator_probe = { shortcutAppId = "999001", steamAppId = "730", exePath = exe },
        emulator_write_schema = { exePath = exe, achievements = { { name = "ACH_1" } } },
        overlay_status = { exePath = exe },
        overlay_install = { exePath = exe, appid = 2185555232, steamAppId = 730 },
        overlay_remove = { exePath = exe },
        overlay_test = { exePath = exe },
        overlay_icons = { exePath = exe, icons = {} },
        overlay_migrate_saves = { exePath = exe, steamAppId = 730, from = "rune" },
        overlay_migrate_achievements = { exePath = exe, steamAppId = 730, from = "rune" },
        overlay_refresh = { sound = true },
        sound_list = {},
        sound_select = { name = "default.wav" },
        sound_get = {},
        data_status = {},
        data_clear = {},
        data_restore = { appid = "730" },
        version_get = { appid = "730" },
        version_set = { appid = "730", label = "v1" },
        version_list = {},
    }

    local hostile_names = exported_names(hostile_main)
    report("the raising world still exports 27 callables", #hostile_names == 27, tostring(#hostile_names))
    for _, name in ipairs(hostile_names) do
        local called, answer = pcall(hostile_main[name], payloads[name])
        if name == "cache_clear" then
            report(
                name .. " answers 0 as text when its dependencies raise",
                called and type(answer) == "string" and tonumber(answer) == 0,
                called and tostring(answer) or tostring(answer)
            )
        else
            local decoded = called and type(answer) == "string" and json_decode(answer) or nil
            report(
                name .. " answers JSON when its dependencies raise",
                called and type(answer) == "string" and type(decoded) == "table",
                called and tostring(answer) or tostring(answer)
            )
        end
    end
    report(
        "a raised dependency error is logged, not thrown",
        #logs > 0 and contains(table.concat(logs, "\n"), "log exploded"),
        tostring(#logs) .. " log lines"
    )

    io.open = saved_io_open
    restore(saved_hostile)
end

---2.aa Plugin data root (#27) and custom sound (#28): the mirror under
---%APPDATA%\shcut-news, the installs registry, the cached progress fallback
---and the sound callables. The whole filesystem is virtual, so no user folder
---or game folder is touched.
local function test_plugin_data(report, support)
    local SEP = string.char(92)
    local function join(...)
        return table.concat({ ... }, SEP)
    end

    local APPDATA = join("C:", "AppData")
    local PUBLIC = join("C:", "Public")
    local ROOT = join(APPDATA, "shcut-news")
    local PLUGIN_ROOT = join("C:", "Plugins", "steam-shortcut-news")
    local BACKEND = join(PLUGIN_ROOT, "backend")
    local OVERLAY_SRC = join(PLUGIN_ROOT, "overlay")

    local game_a_dir = join("C:", "Games", "DataGame")
    local game_a_exe = join(game_a_dir, "DataGame.exe")
    local game_a_settings = join(game_a_dir, "steam_settings")
    local game_a_load = join(game_a_settings, "load_dlls")

    local game_b_dir = join("C:", "Games", "InstallGame")
    local game_b_exe = join(game_b_dir, "InstallGame.exe")
    local game_b_settings = join(game_b_dir, "steam_settings")
    local game_b_load = join(game_b_settings, "load_dlls")

    local appid = "3221911840"
    local steam_appid = "3204330"
    local b_appid = "3221911841"
    local b_steam_appid = "3204331"
    local game_dir = join(ROOT, appid)
    local b_dir = join(ROOT, b_appid)
    local store_path = join(APPDATA, "Goldberg SteamEmu Saves", appid, "achievements.json")

    local BUNDLED_WAV = "RIFF" .. string.rep(string.char(0), 4) .. "WAVE" .. string.rep(string.char(9), 32)
    local EXTRA_WAV = "RIFF" .. string.rep(string.char(0), 4) .. "WAVE" .. string.rep(string.char(7), 16)
    local LEGACY_WAV = "RIFF" .. string.rep(string.char(0), 4) .. "WAVE" .. string.rep(string.char(5), 24)

    -- A DLL fixture with NUL and 0xFF bytes: a UTF-8 round trip can replace
    -- them without changing the length, so only byte equality proves the copy.
    local OVERLAY_DLL_PATH = join(OVERLAY_SRC, "shortcut_news_overlay.dll")
    local OVERLAY_DLL_BYTES = "MZ"
        .. string.char(0, 255, 128, 0, 255)
        .. string.rep(string.char(0, 255), 8)
        .. "PE"

    local files = {
        [game_a_exe] = "MZ",
        [join(game_a_dir, "steam_api64.dll")] = "MZ genuine emulator dll",
        [game_b_exe] = "MZ",
        [join(game_b_dir, "steam_api64.dll")] = "MZ emulator with load_dlls hook",
        [OVERLAY_DLL_PATH] = OVERLAY_DLL_BYTES,
        [join(OVERLAY_SRC, "sounds", "default.wav")] = BUNDLED_WAV,
        [join(OVERLAY_SRC, "sounds", "extra.wav")] = EXTRA_WAV,
        [join(OVERLAY_SRC, "dxgi.dll")] = "MZ loader",
    }
    local dirs = {}

    local function mark_dir(path)
        local normalized = string.gsub(path, "/", SEP)
        local prefix = normalized
        dirs[prefix] = true
        while true do
            local cut = nil
            for index = #prefix, 1, -1 do
                if string.sub(prefix, index, index) == SEP then
                    cut = index
                    break
                end
            end
            if not cut or cut <= 1 then
                return
            end
            prefix = string.sub(prefix, 1, cut - 1)
            if string.match(prefix, "^[A-Za-z]:$") then
                dirs[prefix] = true
                return
            end
            dirs[prefix] = true
        end
    end

    mark_dir(APPDATA)
    mark_dir(PUBLIC)
    mark_dir(game_a_dir)
    mark_dir(game_a_settings)
    mark_dir(game_a_load)
    mark_dir(game_b_dir)
    mark_dir(game_b_settings)
    mark_dir(game_b_load)
    mark_dir(OVERLAY_SRC)
    mark_dir(join(OVERLAY_SRC, "sounds"))
    mark_dir(BACKEND)

    local function list_recursive(root)
        local entries = {}
        local prefix = root .. SEP
        local function add(path, is_file)
            if string.sub(path, 1, #prefix) == prefix then
                entries[#entries + 1] = { path = path, is_file = is_file }
            end
        end
        for path in pairs(files) do
            add(path, true)
        end
        for path in pairs(dirs) do
            add(path, false)
        end
        table.sort(entries, function(left, right)
            return left.path < right.path
        end)
        return entries
    end

    local virtual_fs = fs_stub({
        exists = function(path)
            return files[path] ~= nil or dirs[path] == true
        end,
        is_directory = function(path)
            return dirs[path] == true
        end,
        create_directories = function(path)
            mark_dir(path)
            return true
        end,
        create_directory = function(path)
            mark_dir(path)
            return true
        end,
        remove = function(path)
            if files[path] ~= nil then
                files[path] = nil
                return true
            end
            if dirs[path] then
                dirs[path] = nil
                return true
            end
            return false
        end,
        list_recursive = list_recursive,
    })

    local utils = utils_stub({
        getenv = env_stub(APPDATA, PUBLIC),
        read_file = function(path)
            local contents = files[path]
            if path == OVERLAY_DLL_PATH and type(contents) == "string" then
                -- Simulate the UTF-8 helper's byte replacement: a same-length
                -- string with different bytes, which a size-only check accepts.
                local mangled = {}
                for index = 1, #contents do
                    local byte = string.byte(contents, index)
                    mangled[index] = (byte == 0 or byte >= 128) and "?" or string.sub(contents, index, index)
                end
                return table.concat(mangled)
            end
            return contents
        end,
        write_file = function(path, contents)
            files[path] = contents
            return true
        end,
    })
    utils.get_backend_path = function()
        return BACKEND
    end

    local json_module = json_stub({ decode = json_decode })
    local function encoded(value)
        return json_module.encode(value)
    end
    local function answer(text)
        local value = json_decode(text)
        return type(value) == "table" and value or {}
    end

    local saved = world({
        fs = virtual_fs,
        json = json_module,
        logger = quiet_logger(),
        millennium = { ready = function() end, steam_path = function() return "" end },
        steam = {
            request = function()
                return { status = 200, body = "" }
            end,
            clear_cache = function()
                return 0
            end,
            redact = redact_stub,
        },
        utils = utils,
    })

    -- A1-3/A1-4/A1-6: one test can make the CRT handle's write fail, make its
    -- close fail a flush without raising, or make a read come back short.
    local io_write_fails = false
    local io_write_fail_paths = {}
    local io_close_fails = {}
    local io_read_truncated = {}

    local saved_io_open = io.open
    io.open = function(path, mode)
        if mode == "rb" then
            local contents = files[path]
            if contents == nil then
                return nil
            end
            local position = 1
            return {
                read = function(_, format)
                    if format == "*a" then
                        local rest = string.sub(contents, position)
                        position = #contents + 1
                        if io_read_truncated[path] then
                            -- A short read: the file's own size still says more.
                            rest = string.sub(rest, 1, #rest - 1)
                        end
                        return rest
                    end
                    local count = tonumber(format)
                    if not count or position > #contents then
                        return nil
                    end
                    local chunk = string.sub(contents, position, position + count - 1)
                    position = position + #chunk
                    return chunk
                end,
                seek = function(_, whence)
                    if whence == "end" then
                        position = #contents + 1
                        return #contents
                    end
                    return position - 1
                end,
                close = function()
                    return true
                end,
            }
        end
        if mode == "wb" then
            local chunks = {}
            local failed = false
            return {
                write = function(_, value)
                    if io_write_fails or io_write_fail_paths[path] then
                        failed = true
                        return nil, "disk full"
                    end
                    chunks[#chunks + 1] = value
                    return true
                end,
                close = function()
                    if io_close_fails[path] then
                        -- Lua 5.1: a failed flush answers nil, err, never raises.
                        return nil, "flush failed"
                    end
                    if not failed then
                        files[path] = table.concat(chunks)
                    end
                    return true
                end,
            }
        end
        return nil
    end

    local saved_rename = os.rename
    local saved_remove = os.remove
    os.rename = function(source, destination)
        if files[source] == nil then
            return nil, "missing"
        end
        files[destination] = files[source]
        files[source] = nil
        return true
    end
    os.remove = function(path)
        if files[path] ~= nil then
            files[path] = nil
            return true
        end
        if dirs[path] then
            dirs[path] = nil
            return true
        end
        return nil
    end
    support.use_clock(1700000000)

    local ok, problem = pcall(function()
        local data_loaded, data_module = pcall(require, "data")
        if not data_loaded or type(data_module) ~= "table" then
            report("loads: backend/data.lua", false, data_loaded and "no table" or data_module)
            return
        end
        local b64 = require("base64")
        local emulators_module = require("emulators")

        report("data.root uses utils.getenv", data_module.root() == ROOT, tostring(data_module.root()))
        local saved_utils_getenv = utils.getenv
        local saved_os_getenv = os.getenv
        utils.getenv = function()
            return nil
        end
        os.getenv = function(name)
            if name == "APPDATA" then
                return "D:\\Fallback"
            end
            return nil
        end
        report("data.root falls back to os.getenv", data_module.root() == join("D:", "Fallback", "shcut-news"))
        os.getenv = function()
            return nil
        end
        report("data.root is nil without APPDATA", data_module.root() == nil)
        utils.getenv = saved_utils_getenv
        os.getenv = saved_os_getenv

        report("data.game_dir accepts a decimal AppID", data_module.game_dir(123) == join(ROOT, "123"))
        report("data.game_dir rejects a non-numeric AppID", data_module.game_dir("12ab") == nil)

        local binary = "RIFF" .. string.char(0, 1, 0, 2) .. "WAVE" .. string.char(0, 255, 128)
        local probe = join(ROOT, "probe.bin")
        report("data.write_binary accepts bytes", data_module.write_binary(probe, binary) == true)
        report("data.write_binary keeps NUL bytes", files[probe] == binary, files[probe])
        report("data.size reports the byte count", data_module.size(probe) == #binary)
        report(
            "data.write_json round-trips",
            data_module.write_json(join(ROOT, "probe.json"), { value = 7 })
                and (data_module.read_json(join(ROOT, "probe.json")) or {}).value == 7
        )

        -- A1-7: a failed replacement must never delete the previous JSON. The
        -- stub below refuses to rename over an existing file (the Windows CRT
        -- does the same) and then fails the retry after the old file is aside.
        local atomic_path = join(ROOT, "atomic.json")
        files[atomic_path] = encoded({ value = "before" })
        local saved_rename_for_atomic = os.rename
        os.rename = function(source, destination)
            if destination == atomic_path and string.sub(source, -4) ~= ".old" then
                return nil, "locked"
            end
            return saved_rename_for_atomic(source, destination)
        end
        local atomic_written = data_module.write_json(atomic_path, { value = "after" })
        os.rename = saved_rename_for_atomic
        report("data.write_json reports a failed replacement", atomic_written == false)
        report(
            "a failed replacement keeps the previous JSON",
            (json_decode(files[atomic_path]) or {}).value == "before",
            files[atomic_path]
        )
        report("a failed replacement leaves no temporary", files[atomic_path .. ".tmp"] == nil)
        report("a failed replacement leaves no backup", files[atomic_path .. ".old"] == nil)

        report(
            "registry remembers an install",
            data_module.remember_install(appid, game_a_exe, game_a_load)
                and type(data_module.installs()[appid]) == "table"
                and data_module.installs()[appid].loadDir == game_a_load
        )
        dirs[game_a_load] = nil
        report(
            "registry prunes a dead install",
            data_module.prune_installs() == 1 and next(data_module.installs()) == nil
        )
        mark_dir(game_a_load)
        data_module.remember_install(appid, game_a_exe, game_a_load)
        report(
            "registry forgets one install",
            data_module.forget_install(appid) == true and next(data_module.installs()) == nil
        )
        data_module.remember_install(appid, game_a_exe, game_a_load)

        local loaded, main = pcall(require, "main")
        if not loaded or type(main) ~= "table" then
            report("loads: backend/main.lua for the data root", false, loaded and "no table" or main)
            return
        end

        for _, name in ipairs({
            "overlay_refresh",
            "sound_list",
            "sound_select",
            "sound_get",
            "data_status",
            "data_clear",
            "data_restore",
            "version_get",
            "version_set",
            "version_list",
        }) do
            report("main exports " .. name, type(main[name]) == "function")
        end

        -- Sound library (#28, 0.9.2): one shared folder, no per-game copies.
        local saved_status_getenv = utils.getenv
        local saved_status_os_getenv = os.getenv
        utils.getenv = function()
            return nil
        end
        os.getenv = function()
            return nil
        end
        local no_root = answer(main.sound_list("{}"))
        utils.getenv = saved_status_getenv
        os.getenv = saved_status_os_getenv
        report(
            "sound_list reports a missing data root",
            no_root.ok == false and no_root.reason == "no-appdata",
            encoded(no_root)
        )

        -- 0.9.2 cleanup: stale mirrors are deleted and empty folders pruned, but
        -- only once per backend session (A1-16). The fixtures come first so this
        -- is the call that runs the one-time migration.
        local prune_calls = { mirrors = 0, games = 0 }
        local real_prune_mirrors = data_module.prune_mirrors
        local real_prune_games = data_module.prune_games
        data_module.prune_mirrors = function(...)
            prune_calls.mirrors = prune_calls.mirrors + 1
            return real_prune_mirrors(...)
        end
        data_module.prune_games = function(...)
            prune_calls.games = prune_calls.games + 1
            return real_prune_games(...)
        end

        local stale_appid = "3221911850"
        local stale_dir = join(ROOT, stale_appid)
        data_module.write_json(join(stale_dir, "achievements.json"), { a = { earned = true, earned_time = 1 } })
        data_module.update_meta(stale_appid, { name = "Stale Game", entries = 1 })
        data_module.write_json(join(stale_dir, "version.json"), { label = "1.0", buildId = "1" })
        data_module.write_json(join(stale_dir, "overlay.json"), { enabled = true })
        data_module.write_json(join(stale_dir, "icons.json"), { icons = {} })
        data_module.write_binary(join(stale_dir, "icons", "old.png"), "old-png")

        local empty_appid = "3221911851"
        local empty_dir = join(ROOT, empty_appid)
        mark_dir(empty_dir)
        dirs[join(empty_dir, "icons")] = true

        local only_mirror_appid = "3221911852"
        local only_mirror_dir = join(ROOT, only_mirror_appid)
        data_module.write_json(join(only_mirror_dir, "overlay.json"), { enabled = true })
        data_module.write_json(join(only_mirror_dir, "icons.json"), { icons = {} })
        data_module.write_binary(join(only_mirror_dir, "icons", "a.png"), "png-bytes")

        local cleaned_state = answer(main.data_status("{}"))
        local cleaned_ids = {}
        for _, game in ipairs(cleaned_state.games or {}) do
            cleaned_ids[game.appid] = true
        end
        report(
            "data_status deletes the stale mirrors",
            files[join(stale_dir, "overlay.json")] == nil
                and files[join(stale_dir, "icons.json")] == nil
                and files[join(stale_dir, "icons", "old.png")] == nil
                and dirs[join(stale_dir, "icons")] == nil,
            encoded(cleaned_state)
        )
        report(
            "data_status keeps the real copy",
            files[join(stale_dir, "achievements.json")] ~= nil
                and files[join(stale_dir, "meta.json")] ~= nil
                and files[join(stale_dir, "version.json")] ~= nil
                and cleaned_ids[tonumber(stale_appid)] == true,
            encoded(cleaned_state)
        )
        report(
            "data_status prunes an empty game folder",
            dirs[empty_dir] == nil and cleaned_ids[tonumber(empty_appid)] == nil
        )
        report(
            "data_status prunes a mirrors-only game folder",
            dirs[only_mirror_dir] == nil and cleaned_ids[tonumber(only_mirror_appid)] == nil
        )
        report(
            "data_status runs the 0.9.1 cleanup once per backend session",
            prune_calls.mirrors == 1 and prune_calls.games == 1,
            "mirrors=" .. prune_calls.mirrors .. " games=" .. prune_calls.games
        )
        local second_status = answer(main.data_status("{}"))
        report(
            "the second data_status does not walk the data root again",
            second_status.ok == true and prune_calls.mirrors == 1 and prune_calls.games == 1,
            "mirrors=" .. prune_calls.mirrors .. " games=" .. prune_calls.games
        )
        -- Drop the fixture's version record so it does not change the version
        -- listing below; the cleanup assertions above already saw it.
        files[join(stale_dir, "version.json")] = nil

        -- Playback seeds the library even when the settings panel never opened.
        local boot_audio = answer(main.sound_get("{}"))
        report(
            "sound_get seeds the library on first playback",
            boot_audio.ok == true and boot_audio.name == "default.wav"
                and files[join(ROOT, "sounds", "default.wav")] == BUNDLED_WAV,
            encoded(boot_audio)
        )

        local listed = answer(main.sound_list("{}"))
        local names = {}
        for _, sound in ipairs(listed.sounds or {}) do
            names[#names + 1] = sound.name
        end
        report(
            "sound_list seeds the shipped presets",
            listed.ok == true and listed.dir == join(ROOT, "sounds")
                and #names == 2 and names[1] == "default.wav" and names[2] == "extra.wav",
            encoded(listed)
        )
        report(
            "sound_list reports the WAV sizes",
            listed.sounds[1].bytes == #BUNDLED_WAV and listed.sounds[2].bytes == #EXTRA_WAV,
            encoded(listed)
        )
        report("sound_list starts without a selection", listed.selected == "", encoded(listed))

        -- Seeding is one-shot: an existing folder is never touched.
        files[join(ROOT, "sounds", "default.wav")] = "user-bytes"
        answer(main.sound_list("{}"))
        report(
            "sound_list never overwrites an existing WAV",
            files[join(ROOT, "sounds", "default.wav")] == "user-bytes"
        )
        files[join(ROOT, "sounds", "default.wav")] = BUNDLED_WAV

        local selected = answer(main.sound_select(encoded({ name = "extra.wav" })))
        report(
            "sound_select stores a valid name",
            selected.ok == true and selected.selected == "extra.wav",
            encoded(selected)
        )
        local stored = json_decode(files[join(ROOT, "sound.json")]) or {}
        report("sound_select writes sound.json", stored.selected == "extra.wav", files[join(ROOT, "sound.json")])
        local listed_selected = answer(main.sound_list("{}"))
        report(
            "sound_list reports the selection",
            listed_selected.selected == "extra.wav",
            encoded(listed_selected)
        )

        local traversal = answer(main.sound_select(encoded({ name = "../x.wav" })))
        report(
            "sound_select rejects a path",
            traversal.ok == false and traversal.reason == "invalid-name",
            encoded(traversal)
        )
        local mp3 = answer(main.sound_select(encoded({ name = "x.mp3" })))
        report(
            "sound_select rejects a non-WAV",
            mp3.ok == false and mp3.reason == "invalid-name",
            encoded(mp3)
        )
        local control = answer(main.sound_select(encoded({ name = "bad" .. string.char(1) .. ".wav" })))
        report(
            "sound_select rejects control characters",
            control.ok == false and control.reason == "invalid-name",
            encoded(control)
        )
        local absent = answer(main.sound_select(encoded({ name = "gone.wav" })))
        report(
            "sound_select rejects a missing file",
            absent.ok == false and absent.reason == "not-found",
            encoded(absent)
        )
        local no_name = answer(main.sound_select("{}"))
        report(
            "sound_select rejects a missing name",
            no_name.ok == false and no_name.reason == "invalid-request",
            encoded(no_name)
        )
        report(
            "rejected selections leave the choice alone",
            (json_decode(files[join(ROOT, "sound.json")]) or {}).selected == "extra.wav"
        )

        local selected_audio = answer(main.sound_get("{}"))
        report(
            "sound_get returns the selected WAV",
            selected_audio.ok == true and selected_audio.name == "extra.wav"
                and selected_audio.bytes == #EXTRA_WAV and selected_audio.data == b64.encode(EXTRA_WAV),
            encoded(selected_audio)
        )
        local named_audio = answer(main.sound_get(encoded({ name = "default.wav" })))
        report(
            "sound_get returns a requested WAV",
            named_audio.ok == true and named_audio.name == "default.wav"
                and named_audio.data == b64.encode(BUNDLED_WAV),
            encoded(named_audio)
        )
        local fallback_audio = answer(main.sound_get(encoded({ name = "gone.wav" })))
        report(
            "sound_get falls back to the selection",
            fallback_audio.ok == true and fallback_audio.name == "extra.wav",
            encoded(fallback_audio)
        )

        -- 0.9.1 upload migration: root sound.wav plus { name, bytes, updated }.
        files[join(ROOT, "sound.wav")] = LEGACY_WAV
        files[join(ROOT, "sound.json")] = encoded({ name = "My Sound.wav", bytes = #LEGACY_WAV, updated = 1 })
        local migrated = answer(main.sound_list("{}"))
        local migrated_name = (json_decode(files[join(ROOT, "sound.json")]) or {}).selected
        report(
            "sound_list migrates the 0.9.1 upload",
            migrated.ok == true and migrated.selected == "My Sound.wav"
                and files[join(ROOT, "sounds", "My Sound.wav")] == LEGACY_WAV
                and files[join(ROOT, "sound.wav")] == nil,
            encoded(migrated)
        )
        report("the migration records the new selection", migrated_name == "My Sound.wav", tostring(migrated_name))

        files[join(ROOT, "sound.wav")] = LEGACY_WAV
        files[join(ROOT, "sound.json")] = encoded({ name = "../evil.wav", bytes = #LEGACY_WAV, updated = 2 })
        local migrated_bad = answer(main.sound_list("{}"))
        report(
            "sound_list sanitises a bad legacy name",
            migrated_bad.ok == true and migrated_bad.selected == "custom.wav"
                and files[join(ROOT, "sounds", "custom.wav")] == LEGACY_WAV
                and files[join(ROOT, "sound.wav")] == nil,
            encoded(migrated_bad)
        )

        -- A selection whose file disappears still resolves to default.wav.
        files[join(ROOT, "sounds", "custom.wav")] = nil
        files[join(ROOT, "sound.json")] = encoded({ selected = "custom.wav" })
        local default_audio = answer(main.sound_get("{}"))
        report(
            "sound_get falls back to default.wav",
            default_audio.ok == true and default_audio.name == "default.wav"
                and default_audio.data == b64.encode(BUNDLED_WAV),
            encoded(default_audio)
        )

        -- Empty library: no selection and no default.
        files[join(ROOT, "sounds", "default.wav")] = nil
        files[join(ROOT, "sounds", "extra.wav")] = nil
        files[join(ROOT, "sounds", "My Sound.wav")] = nil
        files[join(ROOT, "sound.json")] = nil
        local empty_audio = answer(main.sound_get("{}"))
        report(
            "sound_get answers empty without a library",
            empty_audio.ok == true and empty_audio.name == "" and empty_audio.bytes == 0 and empty_audio.data == "",
            encoded(empty_audio)
        )
        files[join(ROOT, "sounds", "default.wav")] = BUNDLED_WAV
        files[join(ROOT, "sounds", "extra.wav")] = EXTRA_WAV
        files[join(ROOT, "sound.json")] = encoded({ selected = "extra.wav" })

        local config_path = join(game_a_load, "overlay.json")
        files[config_path] = encoded({ enabled = true, sound = true, gameName = "Data Game", volume = 0.5, testSeq = 3 })
        local refreshed = answer(main.overlay_refresh(encoded({ sound = false })))
        local config = json_decode(files[config_path]) or {}
        report(
            "overlay_refresh rewrites the sound flag",
            refreshed.ok == true and refreshed.updated == 1 and config.sound == false,
            encoded(refreshed)
        )
        report(
            "overlay_refresh keeps every other field",
            config.enabled == true and config.gameName == "Data Game" and config.volume == 0.5 and config.testSeq == 3,
            files[config_path]
        )

        data_module.write_json(join(game_dir, "achievements.json"), {
            a = { earned = true, earned_time = 11 },
            b = { earned = false, earned_time = 0 },
            c = { earned = true, earned_time = 12 },
        })
        data_module.update_meta(appid, {
            name = "Data Game",
            steamAppId = steam_appid,
            entries = 3,
            updated = support.clock.now,
        })
        local data_state = answer(main.data_status("{}"))
        local listed = data_state.games and data_state.games[1] or {}
        report(
            "data_status lists the game",
            data_state.ok == true and listed.appid == tonumber(appid) and listed.name == "Data Game"
                and listed.entries == 3,
            encoded(data_state)
        )
        report(
            "data_status totals the bytes",
            type(data_state.total) == "number" and listed.bytes > 0 and data_state.total >= listed.bytes,
            encoded(data_state)
        )

        local cleared = answer(main.data_clear(encoded({ appid = appid })))
        report(
            "data_clear removes the game copy",
            cleared.ok == true and cleared.removed >= 2 and cleared.bytes > 0
                and files[join(game_dir, "achievements.json")] == nil,
            encoded(cleared)
        )
        report("data_clear keeps the install registry", data_module.installs()[appid] ~= nil)

        data_module.write_json(join(game_dir, "achievements.json"), {
            a = { earned = true, earned_time = 11 },
            b = { earned = false, earned_time = 0 },
            c = { earned = true, earned_time = 12 },
        })
        data_module.update_meta(appid, {
            name = "Data Game",
            steamAppId = steam_appid,
            entries = 3,
            updated = support.clock.now,
        })
        emulators_module.clear_cache()
        local fallback = answer(main.read_emulator_achievements({ appid = appid }))
        report(
            "read falls back to the plugin copy",
            fallback.source == "plugin" and fallback.cached == true and fallback.entries == 3
                and fallback.updated == support.clock.now,
            encoded(fallback)
        )
        report(
            "the cached answer keeps the earned map",
            type(fallback.earned) == "table"
                and fallback.earned.a and fallback.earned.a.earned == true
                and fallback.earned.b and fallback.earned.b.earned == false,
            encoded(fallback)
        )
        local fallback_real = answer(main.read_emulator_achievements({ appid = steam_appid }))
        report(
            "the fallback resolves the real AppID",
            fallback_real.source == "plugin" and fallback_real.entries == 3,
            encoded(fallback_real)
        )

        files[store_path] = encoded({
            m1 = { earned = true, earned_time = 21 },
            m2 = { earned = false, earned_time = 0 },
        })
        emulators_module.clear_cache()
        local mirrored = answer(main.read_emulator_achievements({ appid = appid }))
        report(
            "a real store wins over the copy",
            mirrored.source == "goldberg" and mirrored.entries == 2,
            encoded(mirrored)
        )
        local mirrored_copy = data_module.read_json(join(game_dir, "achievements.json")) or {}
        report(
            "a real read refreshes the plugin copy",
            mirrored_copy.m1 and mirrored_copy.m1.earned == true
                and mirrored_copy.m2 and mirrored_copy.m2.earned == false,
            encoded(mirrored_copy)
        )
        report("a real read refreshes meta.entries", data_module.meta(appid).entries == 2)

        files[store_path] = encoded({
            m1 = { earned = true, earned_time = 1 },
            old_locked = { earned = false, earned_time = 0 },
        })
        data_module.write_json(join(game_dir, "achievements.json"), {
            m1 = { earned = true, earned_time = 31 },
            m2 = { earned = true, earned_time = 22 },
            old_locked = { earned = true, earned_time = 23 },
        })
        data_module.update_meta(appid, { entries = 3, updated = support.clock.now })
        emulators_module.clear_cache()
        local pre_restore_read = emulators_module.read(appid)
        report(
            "the store cache holds the pre-restore answer",
            pre_restore_read.source == "goldberg" and pre_restore_read.entries == 2,
            tostring(pre_restore_read.entries)
        )
        local restored = answer(main.data_restore(encoded({ appid = appid, steamAppId = steam_appid })))
        report(
            "data_restore writes the Goldberg store",
            restored.ok == true and restored.entries == 2 and restored.path == store_path,
            encoded(restored)
        )
        report(
            "data_restore backs up the old store",
            type(restored.backup) == "string" and files[restored.backup] ~= nil,
            tostring(restored.backup)
        )
        local merged = data_module.read_json(store_path) or {}
        report(
            "data_restore keeps the existing unlock time",
            merged.m1 and merged.m1.earned == true and merged.m1.earned_time == 31,
            encoded(merged)
        )
        report(
            "data_restore adds the missing unlocks",
            merged.m2 and merged.m2.earned == true and merged.old_locked and merged.old_locked.earned == true,
            encoded(merged)
        )
        local post_restore_read = emulators_module.read(appid)
        report(
            "data_restore clears the emulator store cache",
            post_restore_read.entries == 3,
            tostring(post_restore_read.entries)
        )

        -- A1-10: the .bak copy is size-verified like every other binary copy.
        -- A short read of the store is a failed restore, never a truncated
        -- backup that would replace a good copy on a later rollback.
        data_module.write_json(join(game_dir, "achievements.json"), {
            m1 = { earned = true, earned_time = 31 },
            m2 = { earned = true, earned_time = 22 },
            m3 = { earned = true, earned_time = 44 },
        })
        data_module.update_meta(appid, { entries = 3, updated = support.clock.now })
        local store_before_short = files[store_path]
        io_read_truncated[store_path] = true
        local short_backup = answer(main.data_restore(encoded({ appid = appid, steamAppId = steam_appid })))
        io_read_truncated[store_path] = nil
        report(
            "data_restore reports a truncated backup source",
            short_backup.ok == false and short_backup.reason == "write-failed",
            encoded(short_backup)
        )
        report(
            "a truncated backup leaves the store alone",
            files[store_path] == store_before_short,
            tostring(files[store_path] and #files[store_path])
        )

        -- A1-8: a failed temporary write leaves the store byte-identical and
        -- removes the temporary; a refused rename-over is retried through the
        -- old-file swap instead of deleting the store first.
        local store_before_failed_write = files[store_path]
        io_write_fail_paths[store_path .. ".tmp"] = true
        local failed_store_write = answer(main.data_restore(encoded({ appid = appid, steamAppId = steam_appid })))
        io_write_fail_paths[store_path .. ".tmp"] = nil
        report(
            "data_restore reports a failed temporary store write",
            failed_store_write.ok == false and failed_store_write.reason == "write-failed",
            encoded(failed_store_write)
        )
        report(
            "a failed store write leaves the previous store",
            files[store_path] == store_before_failed_write,
            tostring(files[store_path] and #files[store_path])
        )
        report(
            "a failed store write leaves no temporary",
            files[store_path .. ".tmp"] == nil,
            tostring(files[store_path .. ".tmp"])
        )

        local swap_attempts = 0
        local saved_rename_swap = os.rename
        os.rename = function(source, destination)
            if destination == store_path and string.sub(source, -4) == ".tmp" then
                swap_attempts = swap_attempts + 1
                if swap_attempts == 1 then
                    return nil, "locked"
                end
            end
            return saved_rename_swap(source, destination)
        end
        local swapped = answer(main.data_restore(encoded({ appid = appid, steamAppId = steam_appid })))
        os.rename = saved_rename_swap
        report(
            "data_restore swaps the store when rename-over is refused",
            swapped.ok == true and swapped.entries == 1,
            encoded(swapped)
        )
        report(
            "the swapped store holds the new unlock",
            contains(files[store_path] or "", "m3"),
            tostring(files[store_path])
        )
        report(
            "the swap leaves no temporary or .old file",
            files[store_path .. ".tmp"] == nil and files[store_path .. ".old"] == nil,
            tostring(files[store_path .. ".tmp"]) .. "/" .. tostring(files[store_path .. ".old"])
        )

        data_module.write_json(join(game_dir, "achievements.json"), {
            m1 = { earned = true, earned_time = 31 },
            m2 = { earned = true, earned_time = 22 },
            m3 = { earned = true, earned_time = 44 },
            m4 = { earned = true, earned_time = 55 },
        })
        data_module.update_meta(appid, { entries = 4, updated = support.clock.now })
        local store_before_restore_failure = files[store_path]
        local saved_rename_fail = os.rename
        os.rename = function(source, destination)
            if destination == store_path and string.sub(source, -4) == ".tmp" then
                return nil, "locked"
            end
            return saved_rename_fail(source, destination)
        end
        local untouched = answer(main.data_restore(encoded({ appid = appid, steamAppId = steam_appid })))
        os.rename = saved_rename_fail
        report(
            "a failed swap reports write-failed",
            untouched.ok == false and untouched.reason == "write-failed",
            encoded(untouched)
        )
        report(
            "a failed swap restores the previous store",
            files[store_path] == store_before_restore_failure,
            tostring(files[store_path] and #files[store_path])
        )
        report(
            "a failed swap leaves no temporary or .old file",
            files[store_path .. ".tmp"] == nil and files[store_path .. ".old"] == nil,
            tostring(files[store_path .. ".tmp"]) .. "/" .. tostring(files[store_path .. ".old"])
        )

        -- Restore the 3-entry fixture the later schema checks expect.
        files[store_path] = encoded({
            m1 = { earned = true, earned_time = 31 },
            m2 = { earned = true, earned_time = 22 },
            old_locked = { earned = false, earned_time = 0 },
        })
        data_module.write_json(join(game_dir, "achievements.json"), {
            m1 = { earned = true, earned_time = 31 },
            m2 = { earned = true, earned_time = 22 },
            old_locked = { earned = true, earned_time = 23 },
        })
        data_module.update_meta(appid, { entries = 3, updated = support.clock.now })
        emulators_module.clear_cache()

        local no_copy = answer(main.data_restore(encoded({ appid = "3999999999" })))
        report(
            "data_restore refuses without a copy",
            no_copy.ok == false and no_copy.reason == "no-copy",
            encoded(no_copy)
        )

        local rune_appid = "3221911842"
        local rune_dir = join("C:", "Games", "RuneGame")
        local rune_load = join(rune_dir, "steam_settings", "load_dlls")
        mark_dir(rune_dir)
        mark_dir(join(rune_dir, "Steam"))
        mark_dir(join(rune_dir, "steam_settings"))
        mark_dir(rune_load)
        files[join(rune_dir, "RuneGame.exe")] = "MZ"
        files[join(rune_dir, "Steam", "steam_emu.ini")] = "[Settings]" .. string.char(10) .. "AppId=1"
        files[join(rune_dir, "Steam", "steamclient64.dll")] = "MZ"
        data_module.remember_install(rune_appid, join(rune_dir, "RuneGame.exe"), rune_load)
        data_module.write_json(join(ROOT, rune_appid, "achievements.json"), {
            x = { earned = true, earned_time = 1 },
        })
        local rune_result = answer(main.data_restore(encoded({ appid = rune_appid })))
        report(
            "data_restore refuses a RUNE game",
            rune_result.ok == false and rune_result.reason == "not-goldberg",
            encoded(rune_result)
        )

        emulators_module.clear_cache()
        local schema = answer(main.emulator_write_schema(encoded({
            exePath = game_a_exe,
            achievements = {
                { name = "a", displayName = "A", description = "d", hidden = "0" },
            },
        })))
        report(
            "emulator_write_schema writes the schema",
            schema.ok == true and schema.wrote == true
                and files[join(game_a_settings, "achievements.json")] ~= nil,
            encoded(schema)
        )
        report("emulator_write_schema mirrors meta.json", data_module.meta(appid).entries == 3)
        report(
            "emulator_write_schema mirrors achievements.json",
            data_module.read_json(join(game_dir, "achievements.json")) ~= nil
        )

        -- 0.9.2: the install no longer copies a WAV and the data mirrors are gone.
        files[join(game_b_load, "notification.wav")] = "stale-wav"
        data_module.write_json(join(b_dir, "icons.json"), { icons = {} })
        data_module.write_binary(join(b_dir, "icons", "a.png"), "png-bytes")
        local installed = answer(main.overlay_install(encoded({
            exePath = game_b_exe,
            appid = b_appid,
            steamAppId = b_steam_appid,
            gameName = "Install Game",
            sound = true,
        })))
        report(
            "overlay_install registers the game",
            installed.ok == true and data_module.installs()[b_appid] ~= nil,
            encoded(installed)
        )
        report("overlay_install deletes the stale WAV", files[join(game_b_load, "notification.wav")] == nil)
        report(
            "overlay_install leaves the data mirror alone",
            files[join(b_dir, "overlay.json")] == nil
                and files[join(b_dir, "icons.json")] ~= nil
                and files[join(b_dir, "icons", "a.png")] == "png-bytes"
        )
        report(
            "overlay_install does not restore the icon copy",
            files[join(game_b_load, "icons.json")] == nil
        )
        report("overlay_install has no soundCustom field", installed.soundCustom == nil, encoded(installed))

        -- A1-1: the overlay DLL is copied byte for byte, not through the UTF-8
        -- text helpers (the stub above deliberately mangles their reads).
        local installed_dll = join(game_b_load, "shortcut_news_overlay.dll")
        report(
            "overlay_install copies the overlay DLL byte for byte",
            files[installed_dll] == OVERLAY_DLL_BYTES,
            "len " .. tostring(files[installed_dll] and #files[installed_dll]) .. "/" .. tostring(#OVERLAY_DLL_BYTES)
        )
        files[installed_dll] = string.rep("?", #OVERLAY_DLL_BYTES)
        main.overlay_install(encoded({
            exePath = game_b_exe,
            appid = b_appid,
            steamAppId = b_steam_appid,
            gameName = "Install Game",
            sound = true,
        }))
        report(
            "overlay_install overwrites a same-size stale DLL",
            files[installed_dll] == OVERLAY_DLL_BYTES
        )

        files[join(game_b_load, "icons", "b.jpg")] = "jpg-bytes"
        local icons = answer(main.overlay_icons(encoded({
            exePath = game_b_exe,
            steamAppId = b_steam_appid,
            icons = {
                { name = "b", icon = "https://shared.fastly.steamstatic.com/b.jpg" },
            },
        })))
        report("overlay_icons writes the manifest", icons.ok == true, encoded(icons))
        report(
            "overlay_icons writes the load_dlls manifest",
            files[join(game_b_load, "icons.json")] ~= nil
        )
        report(
            "overlay_icons keeps no data mirror",
            files[join(b_dir, "icons", "b.jpg")] == nil
                and files[join(b_dir, "icons", "a.png")] == "png-bytes"
        )

        -- A1-3: a handle whose write returns nil is a failed write, not a
        -- successful install.
        local saved_write_file = utils.write_file
        utils.write_file = function()
            return nil
        end
        io_write_fails = true
        local failed_write = answer(main.overlay_icons(encoded({
            exePath = game_b_exe,
            steamAppId = b_steam_appid,
            icons = {
                { name = "c", icon = "https://shared.fastly.steamstatic.com/c.jpg" },
            },
        })))
        io_write_fails = false
        utils.write_file = saved_write_file
        report(
            "overlay_icons reports a failed handle write",
            failed_write.ok == false and failed_write.reason == "write-failed",
            encoded(failed_write)
        )

        -- A1-4: `f:close()` answers nil, err on a failed flush without raising.
        -- A discarded close result reports that failed write as success.
        local saved_write_file_for_close = utils.write_file
        utils.write_file = function()
            return nil
        end
        local manifest_path = join(game_b_load, "icons.json")
        io_close_fails[manifest_path .. ".tmp"] = true
        local close_failed = answer(main.overlay_icons(encoded({
            exePath = game_b_exe,
            steamAppId = b_steam_appid,
            icons = {
                { name = "d", icon = "https://shared.fastly.steamstatic.com/d.jpg" },
            },
        })))
        io_close_fails[manifest_path .. ".tmp"] = nil
        utils.write_file = saved_write_file_for_close
        report(
            "overlay_icons reports a failed close",
            close_failed.ok == false and close_failed.reason == "write-failed",
            encoded(close_failed)
        )

        -- A1-5: the binary copy is a success only when the handle's close says
        -- so; a failed flush must never look like an installed DLL.
        local installed_dll_path = join(game_b_load, "shortcut_news_overlay.dll")
        io_close_fails[installed_dll_path] = true
        local dll_close = answer(main.overlay_install(encoded({
            exePath = game_b_exe,
            appid = b_appid,
            steamAppId = b_steam_appid,
            gameName = "Install Game",
            sound = true,
        })))
        io_close_fails[installed_dll_path] = nil
        report(
            "overlay_install reports a failed DLL close",
            dll_close.ok == false and dll_close.reason == "copy-failed",
            encoded(dll_close)
        )
        report(
            "a failed DLL close leaves the previous DLL",
            files[installed_dll_path] == OVERLAY_DLL_BYTES,
            tostring(files[installed_dll_path] and #files[installed_dll_path])
        )

        -- A1-6: a short read of the source is a failed copy, never a truncated
        -- DLL in the game folder.
        io_read_truncated[OVERLAY_DLL_PATH] = true
        local short_copy = answer(main.overlay_install(encoded({
            exePath = game_b_exe,
            appid = b_appid,
            steamAppId = b_steam_appid,
            gameName = "Install Game",
            sound = true,
        })))
        io_read_truncated[OVERLAY_DLL_PATH] = nil
        report(
            "overlay_install reports a truncated DLL source",
            short_copy.ok == false and short_copy.reason == "copy-failed",
            encoded(short_copy)
        )
        report(
            "a truncated DLL source leaves the previous DLL",
            files[installed_dll_path] == OVERLAY_DLL_BYTES,
            tostring(files[installed_dll_path] and #files[installed_dll_path])
        )

        -- A1-7: data.write_binary shares the close contract, and write_json
        -- must stop before replace_file when the temporary close fails.
        io_close_fails[probe] = true
        local binary_close = data_module.write_binary(probe, "overwritten-bytes")
        io_close_fails[probe] = nil
        report("data.write_binary reports a failed close", binary_close == false)
        report(
            "a failed binary close keeps the previous bytes",
            files[probe] == binary,
            tostring(files[probe])
        )

        local guarded_path = join(ROOT, "close-guard.json")
        files[guarded_path] = encoded({ value = "before" })
        local renames_after_close = 0
        local saved_rename_for_close = os.rename
        os.rename = function(source, destination)
            renames_after_close = renames_after_close + 1
            return saved_rename_for_close(source, destination)
        end
        io_close_fails[guarded_path .. ".tmp"] = true
        local guarded_written = data_module.write_json(guarded_path, { value = "after" })
        io_close_fails[guarded_path .. ".tmp"] = nil
        os.rename = saved_rename_for_close
        report("data.write_json reports a failed close", guarded_written == false)
        report(
            "data.write_json does not replace the file after a failed close",
            renames_after_close == 0 and (json_decode(files[guarded_path]) or {}).value == "before",
            tostring(renames_after_close)
        )

        -- A reinstall must clean a WAV a previous version left behind.
        files[join(game_b_load, "notification.wav")] = "stale-wav"
        main.overlay_install(encoded({
            exePath = game_b_exe,
            appid = b_appid,
            steamAppId = b_steam_appid,
            gameName = "Install Game",
            sound = true,
        }))
        report("overlay_install cleans a WAV on reinstall", files[join(game_b_load, "notification.wav")] == nil)

        local removed = answer(main.overlay_remove(encoded({ exePath = game_b_exe })))
        report(
            "overlay_remove forgets the install",
            removed.ok == true and data_module.installs()[b_appid] == nil,
            encoded(removed)
        )
        report("overlay_remove deletes the stale WAV", files[join(game_b_load, "notification.wav")] == nil)

        -- A bulk refresh removes the overlay but keeps the downloaded icons:
        -- they are per achievement and re-downloading them is the expensive part.
        main.overlay_install(encoded({
            exePath = game_b_exe,
            appid = b_appid,
            steamAppId = b_steam_appid,
            gameName = "Install Game",
            sound = true,
        }))
        files[join(game_b_load, "icons.json")] = "{\"icons\":{}}"
        files[join(game_b_load, "icons", "class_0.png")] = "png"
        mark_dir(join(game_b_load, "icons"))
        local bulk_removed = answer(main.overlay_remove(encoded({ exePath = game_b_exe, keepIcons = true })))
        report(
            "overlay_remove keeps the icons when asked",
            bulk_removed.ok == true and bulk_removed.iconsKept == true
                and files[join(game_b_load, "icons.json")] ~= nil
                and files[join(game_b_load, "icons", "class_0.png")] ~= nil
                and files[join(game_b_load, "shortcut_news_overlay.dll")] == nil
                and files[join(game_b_load, "overlay.json")] == nil,
            encoded(bulk_removed)
        )

        -- The per-game remove keeps deleting them.
        main.overlay_install(encoded({
            exePath = game_b_exe,
            appid = b_appid,
            steamAppId = b_steam_appid,
            gameName = "Install Game",
            sound = true,
        }))
        local icons_removed = answer(main.overlay_remove(encoded({ exePath = game_b_exe })))
        report(
            "overlay_remove deletes the icons by default",
            icons_removed.ok == true and icons_removed.iconsKept == false
                and files[join(game_b_load, "icons.json")] == nil
                and files[join(game_b_load, "icons", "class_0.png")] == nil,
            encoded(icons_removed)
        )

        -- overlay_status adopts an existing install into the registry.
        files[join(game_b_load, "shortcut_news_overlay.dll")] = "MZ overlay dll"
        local status = answer(main.overlay_status(encoded({ exePath = game_b_exe, appid = b_appid })))
        report(
            "overlay_status registers an existing install",
            status.ok == true and status.dllPresent == true and data_module.installs()[b_appid] ~= nil,
            encoded(status)
        )

        -- Version storage (#29): one version.json per game folder.
        local version_missing = answer(main.version_get(encoded({ appid = appid })))
        report(
            "version_get returns empty values without a file",
            version_missing.ok == true and version_missing.appid == tonumber(appid)
                and version_missing.label == "" and version_missing.buildId == ""
                and version_missing.checkedAt == 0 and version_missing.notifiedBuild == "",
            encoded(version_missing)
        )

        local version_saved = answer(main.version_set(encoded({
            appid = appid,
            label = "  Season 2  ",
            buildId = "123456",
            checkedAt = support.clock.now,
        })))
        report(
            "version_set writes a version",
            version_saved.ok == true and version_saved.appid == tonumber(appid)
                and version_saved.label == "Season 2" and version_saved.buildId == "123456"
                and version_saved.checkedAt == support.clock.now
                and files[join(game_dir, "version.json")] ~= nil,
            encoded(version_saved)
        )

        local version_merged = answer(main.version_set(encoded({ appid = appid, notifiedBuild = "123456" })))
        report(
            "version_set merges without clearing other fields",
            version_merged.ok == true and version_merged.label == "Season 2"
                and version_merged.buildId == "123456" and version_merged.checkedAt == support.clock.now
                and version_merged.notifiedBuild == "123456",
            encoded(version_merged)
        )

        local version_read = answer(main.version_get(encoded({ appid = appid })))
        report(
            "version_get round-trips the record",
            version_read.ok == true and version_read.label == "Season 2"
                and version_read.buildId == "123456" and version_read.notifiedBuild == "123456",
            encoded(version_read)
        )

        local long_label = answer(main.version_set(encoded({ appid = appid, label = string.rep("x", 81) })))
        report(
            "version_set rejects an 81-character label",
            long_label.ok == false and long_label.reason == "invalid-request",
            encoded(long_label)
        )
        local bad_build = answer(main.version_set(encoded({ appid = appid, buildId = "12a" })))
        report(
            "version_set rejects a non-numeric build",
            bad_build.ok == false and bad_build.reason == "invalid-request",
            encoded(bad_build)
        )
        local bad_time = answer(main.version_set(encoded({ appid = appid, checkedAt = -1 })))
        report(
            "version_set rejects a negative check time",
            bad_time.ok == false and bad_time.reason == "invalid-request",
            encoded(bad_time)
        )
        local bad_control = answer(main.version_set(encoded({ appid = appid, label = "bad" .. string.char(1) })))
        report(
            "version_set rejects control characters",
            bad_control.ok == false and bad_control.reason == "invalid-request",
            encoded(bad_control)
        )
        report(
            "rejected versions leave the record alone",
            (data_module.version(appid) or {}).label == "Season 2"
        )

        local second_appid = "3221911843"
        data_module.update_meta(second_appid, { name = "Second Game" })
        local second_saved = answer(main.version_set(encoded({
            appid = second_appid,
            label = "Build 7",
            buildId = "7",
        })))
        report("version_set writes a second game", second_saved.ok == true, encoded(second_saved))

        local versions = answer(main.version_list("{}"))
        report(
            "version_list lists every stored version",
            versions.ok == true and type(versions.versions) == "table" and #versions.versions == 2
                and versions.versions[1].appid == tonumber(appid)
                and versions.versions[2].appid == tonumber(second_appid)
                and versions.versions[1].label == "Season 2"
                and versions.versions[2].label == "Build 7",
            encoded(versions)
        )

        local empty_appid = "3221911844"
        local empty_saved = answer(main.version_set(encoded({ appid = empty_appid, checkedAt = 42 })))
        report(
            "version_set stores nothing without a label or build",
            empty_saved.ok == true and empty_saved.label == "" and empty_saved.buildId == ""
                and files[join(ROOT, empty_appid, "version.json")] == nil,
            encoded(empty_saved)
        )

        local cleared_version = answer(main.version_set(encoded({
            appid = second_appid,
            label = "",
            buildId = "",
        })))
        report(
            "clearing the label and build removes the file",
            cleared_version.ok == true and files[join(ROOT, second_appid, "version.json")] == nil,
            encoded(cleared_version)
        )
        report("data.versions drops a cleared version", #data_module.versions() == 1)

        local bad_version_appid = answer(main.version_get(encoded({ appid = "nope" })))
        report(
            "version_get rejects an invalid appid",
            bad_version_appid.ok == false and bad_version_appid.reason == "invalid-appid",
            encoded(bad_version_appid)
        )
        report("data.version ignores an invalid appid", data_module.version("nope") == nil)
        report("data.version is nil without a file", data_module.version(empty_appid) == nil)

        local saved_version_getenv = utils.getenv
        local saved_version_os_getenv = os.getenv
        utils.getenv = function()
            return nil
        end
        os.getenv = function()
            return nil
        end
        local no_root_version = answer(main.version_list("{}"))
        utils.getenv = saved_version_getenv
        os.getenv = saved_version_os_getenv
        report(
            "version_list reports a missing data root",
            no_root_version.ok == false and no_root_version.reason == "no-appdata",
            encoded(no_root_version)
        )

        -- The cleanup fixtures above already proved the 0.9.2 prune; the direct
        -- data.prune_games calls below cover the no-op and count cases.
        report("data.prune_games is a no-op on a clean tree", data_module.prune_games() == 0)
        mark_dir(empty_dir)
        dirs[join(empty_dir, "icons")] = true
        report("data.prune_games counts removed folders", data_module.prune_games() == 1)

        -- A1-6: the old-client fallback (no fs.list_recursive) must count a
        -- stored version as game data, so a version-only folder is not pruned.
        local version_only_appid = "3221911853"
        local version_only_dir = join(ROOT, version_only_appid)
        data_module.write_json(join(version_only_dir, "version.json"), { label = "1.2", buildId = "12" })
        data_module.remember_install(version_only_appid, game_a_exe, game_a_load)
        local saved_list_recursive = virtual_fs.list_recursive
        virtual_fs.list_recursive = nil
        local version_only_pruned = data_module.prune_games()
        local version_only_versions = answer(main.version_list("{}"))
        virtual_fs.list_recursive = saved_list_recursive
        local kept_version = nil
        for _, row in ipairs(version_only_versions.versions or {}) do
            if row.appid == tonumber(version_only_appid) then
                kept_version = row
            end
        end
        report(
            "prune_games keeps a version-only folder without list_recursive",
            version_only_pruned == 0 and dirs[version_only_dir] == true,
            tostring(version_only_pruned)
        )
        report(
            "version_list still returns the kept record",
            kept_version ~= nil and kept_version.label == "1.2" and kept_version.buildId == "12",
            encoded(version_only_versions)
        )

        local cleared_all = answer(main.data_clear("{}"))
        report(
            "data_clear can remove every game",
            cleared_all.ok == true and cleared_all.removed >= 1,
            encoded(cleared_all)
        )
        report("data_clear leaves the install registry", next(data_module.installs()) ~= nil)
        report(
            "data_clear leaves the sound library",
            files[join(ROOT, "sounds", "default.wav")] == BUNDLED_WAV
                and files[join(ROOT, "sounds", "extra.wav")] == EXTRA_WAV
        )
    end)

    io.open = saved_io_open
    os.rename = saved_rename
    os.remove = saved_remove
    restore(saved)
    support.restore_clock()
    if not ok then
        error(problem)
    end
end

function M.make_support()
    local support = {
        clock = { now = 1700000000 },
        real_os_time = os.time,
    }
    function support.use_clock(now)
        if now ~= nil then
            support.clock.now = now
        end
        os.time = function()
            return support.clock.now
        end
    end
    function support.restore_clock()
        os.time = support.real_os_time
    end
    return support
end

---@param report fun(name: string, passed: boolean, detail: any)
---@param support table|nil shared clock/http support from tests/lua/run.lua
function M.run(report, support)
    support = support or M.make_support()
    local cases = {
        { name = "steam negative cache", body = test_steam_negative_ttl },
        { name = "steam cache fingerprint", body = test_cache_fingerprint },
        { name = "steam cache eviction", body = test_steam_eviction },
        { name = "steam cache generation", body = test_steam_generation },
        { name = "emulator store choice", body = test_emulator_read },
        { name = "emulator paths and stamp", body = test_emulator_paths_and_stamp },
        { name = "account context", body = test_get_context },
        { name = "emulator probe", body = test_emulator_probe },
        { name = "emulator schema location", body = test_emulator_schema_location },
        { name = "emulator dll ownership", body = test_emulator_dll_ownership },
        { name = "emulator nested layouts", body = test_emulator_nested_layouts },
        { name = "overlay migration", body = test_overlay_migration },
        { name = "overlay loader", body = test_overlay_loader },
        { name = "overlay icons", body = test_overlay_icons },
        { name = "callable contract", body = test_callable_contract },
        { name = "base64 codec", body = test_base64 },
        { name = "plugin data root and sound", body = test_plugin_data },
        { name = "utils/io fallback", body = test_io_fallback },
    }

    for _, case in ipairs(cases) do
        local ok, problem = pcall(case.body, report, support)
        support.restore_clock()
        if not ok then
            report(case.name .. " runs without an unexpected error", false, problem)
        end
    end
end

---Standalone mode: lua tests/lua/backend_test.lua
if arg and arg[0] and string.match(arg[0], "backend_test") then
    local failures = 0
    local total = 0
    local function report(name, passed, detail)
        total = total + 1
        if passed then
            print("ok - " .. name)
        else
            failures = failures + 1
            local suffix = ""
            if detail ~= nil and tostring(detail) ~= "" then
                suffix = " (" .. tostring(detail) .. ")"
            end
            print("not ok - " .. name .. suffix)
        end
    end
    M.run(report)
    print(string.format("-- %d checks, %d failed", total, failures))
    os.exit(failures == 0 and 0 or 1)
end

return M
