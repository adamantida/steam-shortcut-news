local logger = require("logger")
local millennium = require("millennium")
local fs = require("fs")
local json = require("json")

local steam = require("steam")
-- One redaction implementation for both modules: steam.lua owns the secret
-- patterns and every main.lua log line goes through the same helper.
local redact = steam.redact
local emulators = require("emulators")
local base64 = require("base64")
local data = require("data")

---Millennium's UTF-8-aware helpers (newer builds). Every call is guarded, so an
---older Millennium without a `utils` module still runs on the CRT fallback.
local utils = nil
do
    local called, module = pcall(require, "utils")
    if called and type(module) == "table" then
        utils = module
    end
end

---Frontend callables may pass either a bare value or a table with one field.
---@param value any
---@param field string
---@return any
local function unwrap(value, field)
    if type(value) == "table" then
        return value[field]
    end
    return value
end

---@param dir string
---@param name string
---@return string
local function path_join(dir, name)
    local last = string.sub(dir, -1)
    if last == "\\" or last == "/" then
        return dir .. name
    end
    return dir .. "\\" .. name
end

---Log a message coming from the frontend into Millennium's plugin backend log.
---@param msg string|{ msg: string }
---@return string
function log_frontend(msg)
    local text = unwrap(msg, "msg")

    if text == nil then
        local encoded_ok, encoded = pcall(json.encode, msg)
        text = encoded_ok and encoded or tostring(msg)
    elseif type(text) ~= "string" then
        text = tostring(text)
    end

    logger:info("[shortcut-news] " .. redact(text))
    return "ok"
end

---Proxy a whitelisted Steam Web API request.
---Accepts a bare URL or the table the frontend callable sends ({ url = ... }).
---@param request string|{ url: string }
---@return string JSON envelope { ok, status, body, error, cached }
function api_get(request)
    local url = unwrap(request, "url")
    if type(url) ~= "string" or url == "" then
        logger:error("[shortcut-news] api_get rejected a request without a url")
        return json.encode({
            ok = false,
            status = 0,
            error = "invalid_url",
            body = "",
            cached = false,
        })
    end

    local called, response = pcall(steam.request, url)
    if not called then
        logger:error("[shortcut-news] api_get failed: " .. redact(response))
        return json.encode({
            ok = false,
            status = 0,
            error = "internal",
            body = "",
            cached = false,
        })
    end

    if type(response) ~= "table" then
        logger:error("[shortcut-news] api_get got no envelope for " .. redact(url))
        return json.encode({
            ok = false,
            status = 0,
            error = "internal",
            body = "",
            cached = false,
        })
    end

    local encoded_ok, encoded = pcall(json.encode, response)
    if not encoded_ok or type(encoded) ~= "string" then
        logger:error("[shortcut-news] api_get could not encode a response: " .. redact(encoded))
        return json.encode({
            ok = false,
            status = 0,
            error = "internal",
            body = "",
            cached = false,
        })
    end

    return encoded
end

---Normalize the AppID a frontend callable sends: a bare number/string or the
---table form ({ appid = ... }). Returns a decimal string or nil.
---@param request number|string|{ appid: number|string }|nil
---@return string|nil
local function request_appid(request)
    local appid = request
    if type(request) == "table" then
        appid = request.appid
    end

    if type(appid) == "number" then
        if appid ~= math.floor(appid) or appid <= 0 or appid > 4294967295 then
            return nil
        end
        -- %.0f, not %d: a 32-bit Lua 5.1 build truncates shortcut AppIDs,
        -- which are above 2^31.
        return string.format("%.0f", appid)
    end

    if type(appid) == "string" then
        local text = string.gsub(appid, "^%s*(.-)%s*$", "%1")
        if not string.match(text, "^%d+$") then
            return nil
        end
        text = string.gsub(text, "^0+", "")
        local numeric = text ~= "" and tonumber(text) or nil
        if not numeric or numeric <= 0 or numeric > 4294967295 then
            return nil
        end
        return text
    end

    return nil
end

---The plugin's cached earned map for one game, resolved by the shortcut or the
---real AppID. Nil when no usable copy exists.
---@param appid string
---@return table|nil EmulatorProgress with source="plugin"
local function plugin_progress(appid)
    local key = data.find_game(appid)
    if not key then
        return nil
    end
    local dir = data.game_dir(key)
    if not dir then
        return nil
    end
    local copy = data.read_json(path_join(dir, "achievements.json"))
    if type(copy) ~= "table" then
        return nil
    end

    local earned = {}
    local entries = 0
    for name, entry in pairs(copy) do
        if type(name) == "string" and type(entry) == "table" then
            earned[name] = {
                earned = entry.earned == true,
                time = tonumber(entry.earned_time or entry.time) or 0,
            }
            entries = entries + 1
        end
    end
    if entries == 0 then
        return nil
    end

    local meta = data.meta(key)
    return {
        source = "plugin",
        entries = entries,
        earned = earned,
        sources = { "plugin" },
        cached = true,
        updated = tonumber(meta.updated) or 0,
    }
end

---Keep the plugin copy in step with a real emulator read. Only a non-empty
---result is mirrored: an empty store must never overwrite good cached data.
---@param appid string
---@param progress table
local function mirror_progress(appid, progress)
    if type(progress) ~= "table" or (tonumber(progress.entries) or 0) == 0 then
        return
    end
    if progress.source == "plugin" or type(progress.earned) ~= "table" then
        return
    end
    local key = data.find_game(appid)
    if not key then
        return
    end
    local dir = data.game_dir(key)
    if not dir then
        return
    end

    local map = {}
    for name, entry in pairs(progress.earned) do
        if type(name) == "string" and type(entry) == "table" then
            map[name] = {
                earned = entry.earned == true,
                earned_time = tonumber(entry.time) or 0,
            }
        end
    end
    if next(map) == nil then
        return
    end

    data.write_json(path_join(dir, "achievements.json"), map)
    data.update_meta(key, {
        entries = tonumber(progress.entries) or 0,
        updated = os.time(),
    })
end

---Achievement progress from a local emulator store for one real store AppID.
---Accepts a bare number/string or the table the frontend callable sends
---({ appid = ... }) and always answers with JSON, never an error. When every
---store is empty but the plugin has a copy, the copy is returned with
---source="plugin" and cached=true.
---@param request number|string|{ appid: number|string }
---@return string JSON EmulatorProgress
---The store kind the game's own emulator writes, resolved from the install
---registry. Assigned with the emulator helpers below, so it is nil until the
---module has finished loading.
local preferred_store_kind

function read_emulator_achievements(request)
    local appid = request_appid(request)

    if not appid then
        logger:error("[shortcut-news] read_emulator_achievements rejected an invalid appid")
        return json.encode({ source = "", entries = 0, earned = {}, sources = {} })
    end

    local preferred = preferred_store_kind and preferred_store_kind(appid) or nil
    local called, response = pcall(emulators.read, appid, preferred)
    if not called or type(response) ~= "table" then
        logger:error("[shortcut-news] read_emulator_achievements failed: " .. redact(tostring(response)))
        return json.encode({ source = "", entries = 0, earned = {}, sources = {} })
    end

    mirror_progress(appid, response)
    if (tonumber(response.entries) or 0) == 0 then
        local cached = plugin_progress(appid)
        if cached then
            response = cached
        end
    end

    local encoded_ok, encoded = pcall(json.encode, response)
    if not encoded_ok or type(encoded) ~= "string" then
        logger:error("[shortcut-news] read_emulator_achievements could not encode the response")
        return json.encode({ source = "", entries = 0, earned = {}, sources = {} })
    end

    return encoded
end

---Change stamp for the local emulator stores: the newest file time and its store.
---Cheap enough to poll once a minute; always answers with JSON, never an error.
---@param request number|string|{ appid: number|string }
---@return string JSON { mtime = number, source = string, sources = table }
function emulator_stamp(request)
    local appid = request_appid(request)
    local empty = { mtime = 0, source = "", sources = {} }
    if not appid then
        return json.encode(empty)
    end

    local called, response = pcall(emulators.stamp, appid)
    if not called or type(response) ~= "table" then
        logger:error("[shortcut-news] emulator_stamp failed: " .. redact(tostring(response)))
        return json.encode(empty)
    end

    local encoded_ok, encoded = pcall(json.encode, response)
    if not encoded_ok or type(encoded) ~= "string" then
        logger:error("[shortcut-news] emulator_stamp could not encode the response")
        return json.encode(empty)
    end

    return encoded
end

---Plain existence check that never throws.
---@param path string|nil
---@return boolean
local function path_exists(path)
    if type(path) ~= "string" or path == "" then
        return false
    end
    if type(fs.exists) == "function" then
        local called, value = pcall(fs.exists, path)
        if called and value == true then
            return true
        end
    end
    local called, handle = pcall(io.open, path, "rb")
    if called and handle then
        pcall(handle.close, handle)
        return true
    end
    return false
end

---Absolute Windows path validation: no traversal and no control characters.
---@param value any
---@return string|nil
local function request_path(value)
    if type(value) ~= "string" then
        return nil
    end
    local path = string.gsub(value, "^%s*(.-)%s*$", "%1")
    path = string.gsub(path, '^"', "")
    path = string.gsub(path, '"$', "")
    if path == "" or #path > 1024 then
        return nil
    end
    if string.find(path, "..", 1, true) or string.find(path, "%c") then
        return nil
    end
    if not string.match(path, "^[A-Za-z]:[\\/]") and not string.match(path, "^\\\\") then
        return nil
    end
    return path
end

---Directory part of an absolute path, nil for a drive root.
---@param path string
---@return string|nil
local function path_dirname(path)
    local cut = nil
    for index = #path, 1, -1 do
        local char = string.sub(path, index, index)
        if char == "\\" or char == "/" then
            cut = index
            break
        end
    end
    if not cut or cut <= 1 then
        return nil
    end
    local dir = string.sub(path, 1, cut - 1)
    if string.match(dir, "^[A-Za-z]:$") then
        return nil
    end
    return dir
end

---Read a whole file, nil when it cannot be read. The UTF-8-aware
---`utils.read_file` is preferred; CRT `io.open` is the fallback for old builds
---and for paths the `utils` layer refuses.
---@param path string|nil
---@return string|nil
local function read_text(path)
    if type(path) ~= "string" or path == "" then
        return nil
    end

    if utils and type(utils.read_file) == "function" then
        local called, contents = pcall(utils.read_file, path)
        if called and type(contents) == "string" then
            return contents
        end
    end

    local called, handle = pcall(io.open, path, "rb")
    if not called or not handle then
        return nil
    end
    local read_ok, contents = pcall(handle.read, handle, "*a")
    pcall(handle.close, handle)
    if not read_ok or type(contents) ~= "string" then
        return nil
    end
    return contents
end

---The bridge spreads object values into positional arguments, so requests that
---need several fields arrive as one JSON string payload.
---@param payload string|table|nil
---@return table|nil
local function decode_payload(payload)
    if type(payload) ~= "string" then
        return type(payload) == "table" and payload or nil
    end
    local decoded_ok, decoded = pcall(json.decode, payload)
    if decoded_ok and type(decoded) == "table" then
        return decoded
    end
    return nil
end

---Requests without fields arrive as nil or an empty payload; both mean {}.
local function optional_payload(payload)
    if payload == nil or payload == "" then
        return {}
    end
    local request = decode_payload(payload)
    if type(request) ~= "table" then
        return nil
    end
    return request
end

---Run a callable body so a Lua error becomes a JSON answer instead of an
---exception in Millennium's bridge. Every new callable uses this wrapper.
---@param name string
---@param body fun(payload: any): string
---@param payload any
---@return string
local function safe_call(name, body, payload)
    local called, result = pcall(body, payload)
    if not called then
        logger:error("[shortcut-news] " .. name .. " failed: " .. redact(result))
        return json.encode({ ok = false, reason = "internal" })
    end
    if type(result) ~= "string" then
        logger:error("[shortcut-news] " .. name .. " returned no JSON")
        return json.encode({ ok = false, reason = "internal" })
    end
    return result
end

---Wrap one frontend callable so a raised error becomes a JSON answer instead of
---an exception in Millennium's bridge. The table at the bottom of this file
---uses it for every callable that does not already call safe_call itself.
---@param name string
---@param body fun(payload: any): string
---@return fun(payload: any): string
local function wrap_callable(name, body)
    return function(payload)
        return safe_call(name, body, payload)
    end
end

---cache_clear answers a count, not JSON, so it cannot use safe_call. A raise
---still must not reach the bridge: answer 0, the documented "nothing cleared".
---@param name string
---@param body fun(): number
---@return number
local function safe_count(name, body)
    local called, result = pcall(body)
    if not called then
        logger:error("[shortcut-news] " .. name .. " failed: " .. redact(result))
        return "0"
    end
    -- Millennium's bridge carries strings; a numeric answer was not registered
    -- as a callable ("function not found: cache_clear"), so answer text.
    return tostring(tonumber(result) or 0)
end

---Read one value from an INI text without external parsers.
---@param contents string
---@param section string
---@param key string
---@return string|nil
local function ini_get(contents, section, key)
    contents = string.gsub(contents, "^\239\187\191", "")
    -- Section names are compared case-insensitively, like the keys below: a
    -- [settings] file is the same section as [Settings].
    local target = string.lower("[" .. section .. "]")
    local in_section = false
    for line in string.gmatch(contents .. "\n", "([^\n]*)\n") do
        local trimmed = string.gsub(line, "^%s*(.-)%s*$", "%1")
        if string.sub(trimmed, 1, 1) == "[" and string.sub(trimmed, -1) == "]" then
            in_section = (string.lower(trimmed) == target)
        elseif in_section then
            local name, value = string.match(trimmed, "^([^=]+)=(.*)$")
            if name then
                name = string.gsub(name, "%s+$", "")
                if string.lower(name) == string.lower(key) then
                    -- Parentheses drop string.gsub's second return (the count):
                    -- a caller like tonumber(ini_get(...)) would otherwise pass
                    -- the count as a numeric base.
                    return (string.gsub(value, "^%s*(.-)%s*$", "%1"))
                end
            end
        end
    end
    return nil
end

---Set one value in an INI text, preserving every other line and section.
---@param contents string
---@param section string
---@param key string
---@param value string
---@return string
local function ini_set(contents, section, key, value)
    contents = string.gsub(contents, "^\239\187\191", "")
    local lines = {}
    for line in string.gmatch(contents .. "\n", "([^\n]*)\n") do
        lines[#lines + 1] = line
    end

    -- The appended header keeps the caller's spelling, but an existing section
    -- matches regardless of case, so [OVERLAY::GENERAL] is edited in place.
    local target = "[" .. section .. "]"
    local target_lower = string.lower(target)
    local in_section = false
    local section_index = nil
    local key_index = nil
    for index, line in ipairs(lines) do
        local trimmed = string.gsub(line, "^%s*(.-)%s*$", "%1")
        if string.sub(trimmed, 1, 1) == "[" and string.sub(trimmed, -1) == "]" then
            in_section = (string.lower(trimmed) == target_lower)
            if in_section and not section_index then
                section_index = index
            end
        elseif in_section then
            local name = string.match(trimmed, "^([^=]+)=")
            if name then
                name = string.gsub(name, "%s+$", "")
                if string.lower(name) == string.lower(key) then
                    key_index = index
                    break
                end
            end
        end
    end

    if key_index then
        lines[key_index] = key .. "=" .. value
    elseif section_index then
        table.insert(lines, section_index + 1, key .. "=" .. value)
    else
        lines[#lines + 1] = ""
        lines[#lines + 1] = target
        lines[#lines + 1] = key .. "=" .. value
    end

    return table.concat(lines, "\n")
end

---Write a text file; returns true only when the bytes reached the filesystem.
---`utils.write_file` is UTF-8-aware; CRT `io.open` keeps old builds working.
---@param path string
---@param contents string
---@return boolean
local function write_text(path, contents)
    if type(path) ~= "string" or path == "" or type(contents) ~= "string" then
        return false
    end

    if utils and type(utils.write_file) == "function" then
        local called, value = pcall(utils.write_file, path, contents)
        if called and value == true then
            return true
        end
        -- A nil result does not prove the bytes reached the disk, so fall
        -- through to the CRT pass, which checks the handle's own results.
    end

    local opened, handle = pcall(io.open, path, "wb")
    if not opened or not handle then
        return false
    end
    local wrote, result = pcall(handle.write, handle, contents)
    -- `f:close()` answers nil, err on a failed flush without raising, so the
    -- pcall status alone proves nothing: the handle's own `true` is required.
    local closed_ok, closed = pcall(handle.close, handle)
    return wrote and result ~= nil and closed_ok and closed == true
end

---Parsed emulator progress for one AppID: only a store that produced real
---achievement entries counts. A store file that merely exists proves nothing.
---@param appid string
---@return table { source = string, entries = number }
local function read_emulator_progress(appid)
    local called, result = pcall(emulators.read, appid)
    if not called or type(result) ~= "table" then
        return { source = "", entries = 0 }
    end
    return {
        source = type(result.source) == "string" and result.source or "",
        entries = tonumber(result.entries) or 0,
    }
end

---A folder proves emulator ownership only when it carries the emulator's own
---config (steam_emu.ini) or its steam_settings store. A bare DLL can belong to
---another library game, so it never answers on its own.
---@param dir string|nil
---@return boolean
local function proves_ownership(dir)
    if type(dir) ~= "string" or dir == "" then
        return false
    end
    return path_exists(path_join(dir, "steam_emu.ini"))
        or path_exists(path_join(dir, "steam_settings"))
end

---Look for the emulator DLL in the layouts repacks actually use: Unity keeps
---it under <Game>_Data\Plugins\x86_64, Unreal under
---Engine\Binaries\ThirdParty\Steamworks\<version>\Win64. Both sit deeper than
---the sibling scan above. Bounded: only known folder names are tried and
---fs.list results are capped, so a huge library never turns into a full walk.
---An answer counts only when the scanned ancestor, the DLL's own folder or the
---exe's folder proves ownership; a deep exe must not resolve a DLL outside its
---game folder.
---@param exe_dir string
---@return string|nil
local function find_nested_emulator(exe_dir)
    local names = { "steam_api64.dll", "steam_api.dll" }

    local function try(dir, ancestor)
        if type(dir) ~= "string" or dir == "" then
            return nil
        end
        for _, name in ipairs(names) do
            local candidate = path_join(dir, name)
            if path_exists(candidate) then
                if proves_ownership(dir) or proves_ownership(ancestor) or proves_ownership(exe_dir) then
                    return candidate
                end
            end
        end
        return nil
    end

    local function list_dirs(dir)
        if type(fs.list) ~= "function" then
            return {}
        end
        local called, entries = pcall(fs.list, dir)
        if not called or type(entries) ~= "table" then
            return {}
        end
        local result = {}
        for _, entry in ipairs(entries) do
            local path = type(entry) == "table" and entry.path or entry
            if type(path) == "string" and path ~= "" and #result < 64 then
                result[#result + 1] = path
            end
        end
        return result
    end

    -- Unity: <root>\<Name>_Data\Plugins[\x86_64 | \x86]
    for _, child in ipairs(list_dirs(exe_dir)) do
        local base = string.match(child, "([^\\/]+)$") or child
        if string.match(base, "_Data$") then
            for _, tail in ipairs({ "Plugins\\x86_64", "Plugins\\x86", "Plugins" }) do
                local found = try(path_join(child, tail), exe_dir)
                if found then
                    return found
                end
            end
        end
    end

    -- Unreal: walk up to the game root; the engine ships Steamworks in
    -- Engine\Binaries\ThirdParty\Steamworks\<version>\Win64.
    local root = exe_dir
    for _ = 1, 3 do
        local engine = path_join(root, "Engine\\Binaries\\ThirdParty\\Steamworks")
        for _, child in ipairs(list_dirs(engine)) do
            local found = try(path_join(child, "Win64"), root) or try(child, root)
            if found then
                return found
            end
        end
        root = path_dirname(root)
        if not root then
            break
        end
    end

    return nil
end

---A folder that holds an engine binary rather than the game root: Win64,
---Bin, Binaries, x64, _storage_, Win64MasterMasterSteamPGO. Only such a folder
---may scan its parent for a sibling emulator DLL; at a game root the parent is
---the library, and adopting a sibling game's steam_api64.dll would point the
---repair and the local schema at that other game.
---@param dir string
---@return boolean
local function looks_like_bin_dir(dir)
    local base = string.match(dir, "([^\\\\/]+)$") or ""
    return base == "Bin" or base == "bin"
        or base == "Binaries" or base == "binaries"
        or base == "x64" or base == "X64"
        or base == "_storage_"
        or string.match(base, "^[Ww]in%d%d") ~= nil
end

---The emulator's steam_api64.dll (or steam_api.dll). It normally sits next to
---the executable, but some builds keep it in a sibling folder: KCD2's RUNE
---release puts steam_api64.dll in Bin\Win64Shared while the game runs from
---Bin\Win64MasterMasterSteamPGO. The DLL folder is also where that emulator
---reads steam_emu.ini and steam_settings, so the schema has to go there.
---@param exe_dir string
---@return string|nil
local function find_emulator_dll(exe_dir)
    if type(exe_dir) ~= "string" or exe_dir == "" then
        return nil
    end

    local names = { "steam_api64.dll", "steam_api.dll" }
    for _, name in ipairs(names) do
        local direct = path_join(exe_dir, name)
        if path_exists(direct) then
            return direct
        end
    end

    local storage = path_join(exe_dir, "_storage_")
    for _, name in ipairs(names) do
        local stored = path_join(storage, name)
        if path_exists(stored) then
            return stored
        end
    end

    -- Sibling folders, checked without recursing, and only from an engine bin
    -- folder: at a game root the parent is the library. A handful of candidate
    -- folders are probed. fs.list is used when the client exposes it; the fixed names cover
    -- the known layouts (Unreal Bin\Win64Shared, _storage_, plain bin folders).
    -- Only a folder that proves ownership (steam_emu.ini or steam_settings) may
    -- answer; a bare DLL can belong to a sibling game.
    local parent = path_dirname(exe_dir)
    if not parent then
        return nil
    end

    -- Only an engine bin directory may scan its parent: a game root's parent is
    -- the library, and a sibling game's DLL must never be adopted.
    local candidates = {}
    if looks_like_bin_dir(exe_dir) then
        candidates[#candidates + 1] = parent
        for _, name in ipairs({ "Win64Shared", "Win64", "x64", "Bin", "bin", "_storage_" }) do
            candidates[#candidates + 1] = path_join(parent, name)
        end
        if type(fs.list) == "function" then
            local called, entries = pcall(fs.list, parent)
            if called and type(entries) == "table" then
                local seen = 0
                for _, entry in ipairs(entries) do
                    seen = seen + 1
                    if seen > 200 then
                        break
                    end
                    local path = type(entry) == "table" and entry.path or entry
                    if type(path) == "string" and path ~= "" then
                        candidates[#candidates + 1] = path
                    end
                end
            end
        end
    end

    local checked = 0
    for _, dir in ipairs(candidates) do
        checked = checked + 1
        if checked > 260 then
            break
        end
        if dir ~= exe_dir then
            for _, name in ipairs(names) do
                local candidate = path_join(dir, name)
                if path_exists(candidate) then
                    -- A folder with steam_emu.ini or steam_settings is the one
                    -- the emulator actually owns. A bare DLL in a sibling
                    -- folder can belong to another library game, so it never
                    -- wins: the schema write would land in that game.
                    if proves_ownership(dir) then
                        return candidate
                    end
                end
            end
        end
    end
    -- Unity and Unreal hide the DLL two levels deeper than the sibling scan.
    local nested = find_nested_emulator(exe_dir)
    if nested then
        return nested
    end
    return nil
end

---The steam_settings folder the emulator itself reads. A Unity build keeps
---steam_api64.dll under <Game>_Data\Plugins\x86_64, so the exe folder is not
---where the emulator looks; the DLL's folder is. Returns the settings folder,
---the DLL's folder and the DLL path (nil when no emulator DLL was found).
---@param exe_dir string
---@return string, string, string|nil
local function emulator_settings_dir(exe_dir)
    local dll_path = find_emulator_dll(exe_dir)
    local dll_dir = dll_path and path_dirname(dll_path) or exe_dir
    return path_join(dll_dir, "steam_settings"), dll_dir, dll_path
end

---Which achievement store the player already has for this AppID. A GSE 08.x
---DLL is packed and carries no plain "GSE Saves" string, so an existing
---%APPDATA%\GSE Saves\<appid> folder is the strongest identity signal.
---@param appid any
---@param steam_appid any
---@return string|nil "gse", "goldberg" or nil
local function store_evidence(appid, steam_appid)
    local ids = {}
    if appid then
        ids[#ids + 1] = appid
    end
    if steam_appid and tostring(steam_appid) ~= tostring(appid) then
        ids[#ids + 1] = steam_appid
    end
    local gse, goldberg = false, false
    for _, id in ipairs(ids) do
        local called, stores = pcall(emulators.paths, id)
        if called and type(stores) == "table" then
            for _, store in ipairs(stores) do
                if store.key == "gse" and store.exists then
                    gse = true
                elseif store.key == "goldberg" and store.exists then
                    goldberg = true
                end
            end
        end
    end
    if gse and not goldberg then
        return "gse"
    end
    if goldberg and not gse then
        return "goldberg"
    end
    return nil
end

---The AppID written in the emulator's steam_appid.txt, if any. GSE/Goldberg
---key their stores by the AppID the game passes to SteamAPI, and the file is
---how a repack tells the game which one that is.
---@param exe_dir string
---@return string|nil
local function declared_store_appid(exe_dir)
    local settings_dir = emulator_settings_dir(exe_dir)
    local contents = read_text(path_join(settings_dir, "steam_appid.txt"))
    if not contents then
        return nil
    end
    local text = string.gsub(contents, "%s+", "")
    if text == "" or not string.match(text, "^%d+$") then
        return nil
    end
    return text
end

---Which emulator proves it owns this folder: the steam_emu.ini banner (rune,
---codex), its steam_settings store (settings) or a GOG Galaxy build (gog). The
---GOG flag is returned separately because the probe reports a settings folder
---before a Galaxy64.dll, while the schema writer refuses a GOG build even when
---a steam_settings folder is also present.
---@param dir string|nil
---@return string, boolean
local function detect_emulator_kind(dir)
    if type(dir) ~= "string" or dir == "" then
        return "", false
    end
    local ini = path_join(dir, "steam_emu.ini")
    if path_exists(ini) then
        local ini_text = read_text(ini) or ""
        if string.find(ini_text, "RUNE") then
            return "rune", false
        elseif string.find(ini_text, "CODEX") then
            return "codex", false
        end
    end
    local gog = path_exists(path_join(dir, "Galaxy64.dll"))
    if path_exists(path_join(dir, "steam_settings")) then
        return "settings", gog
    end
    if gog then
        return "gog", true
    end
    return "", false
end

---Explain how a shortcut's game talks to the local emulator and what is missing
---for achievements. Read-only: nothing is created or changed here.
---@param payload string JSON { shortcutAppId, steamAppId, exePath }
---@return string JSON
function emulator_probe(payload)
    local request = decode_payload(payload)
    if type(request) ~= "table" then
        return json.encode({
            ok = false,
            reason = "invalid-request",
            detail = "payload=" .. type(payload) .. ":" .. tostring(payload),
        })
    end

    local shortcut_appid = request_appid({ appid = request.shortcutAppId })
    local steam_appid = request_appid({ appid = request.steamAppId })
    local exe_path = request_path(request.exePath)
    if not shortcut_appid or not steam_appid or not exe_path then
        return json.encode({
            ok = false,
            reason = "invalid-request",
            detail = "shortcut="
                .. type(request.shortcutAppId)
                .. ":"
                .. tostring(request.shortcutAppId)
                .. "; steam="
                .. type(request.steamAppId)
                .. ":"
                .. tostring(request.steamAppId)
                .. "; exe="
                .. type(request.exePath)
                .. ":"
                .. tostring(request.exePath),
        })
    end
    if shortcut_appid == steam_appid then
        return json.encode({ ok = false, reason = "same-appid" })
    end
    if not path_exists(exe_path) then
        return json.encode({ ok = false, reason = "exe-missing", exePath = exe_path })
    end

    local exe_dir = path_dirname(exe_path)
    if not exe_dir then
        return json.encode({ ok = false, reason = "exe-dir-missing", exePath = exe_path })
    end

    -- The emulator DLL may live next to the exe or in a sibling folder; its
    -- directory is where the emulator reads steam_emu.ini and steam_settings.
    local dll_path = find_emulator_dll(exe_dir)
    local dll_exists = dll_path ~= nil
    local dll_dir = exe_dir
    if dll_path then
        dll_dir = path_dirname(dll_path) or exe_dir
    end

    local settings_dir = path_join(dll_dir, "steam_settings")
    local exe_settings_exists = path_exists(path_join(exe_dir, "steam_settings"))
    local settings_exists = path_exists(settings_dir)
    local schema_path = path_join(settings_dir, "achievements.json")
    local schema_exists = path_exists(schema_path)
    local schema_count = 0
    if schema_exists then
        local contents = read_text(schema_path)
        if contents then
            local decoded_ok, decoded = pcall(json.decode, contents)
            if decoded_ok and type(decoded) == "table" then
                schema_count = #decoded
            end
        end
    end

    local appid_path = path_join(settings_dir, "steam_appid.txt")
    local appid_state = "missing"
    if path_exists(appid_path) then
        local contents = read_text(appid_path) or ""
        local text = string.gsub(contents, "%s+", "")
        appid_state = (text == steam_appid) and "correct" or ("other:" .. text)
    end

    local shortcut_stores = emulators.paths(shortcut_appid)
    local real_stores = emulators.paths(steam_appid)

    -- Only a store that already parsed real achievement entries may name the
    -- emulator. A leftover OnlineFix/RUNE file with no data used to label the
    -- setup while the progress itself came from another store.
    local progress = read_emulator_progress(steam_appid)
    if progress.entries == 0 and shortcut_appid ~= steam_appid then
        progress = read_emulator_progress(shortcut_appid)
    end
    local emulator = progress.entries > 0 and progress.source or ""

    -- What the DLL's own folder says, even while the store is still empty.
    -- RUNE and CODEX take achievement names from the game itself, so a schema
    -- file next to them is useless and must not be offered.
    local dll_kind = ""
    if dll_path then
        dll_kind = detect_emulator_kind(path_dirname(dll_path) or exe_dir)
    end

    -- RUNE/CODEX declare how many achievements they know in their own store. A
    -- zero count means the emulator found no achievement list for this game and
    -- will never record one; the panel must say that instead of "wait for the
    -- first unlock".
    local declared_count = nil
    if dll_kind == "rune" or dll_kind == "codex" then
        local store_key = dll_kind == "rune" and "rune" or "codex"
        local store_file = nil
        if type(emulators.store_path) == "function" then
            store_file = emulators.store_path(store_key, steam_appid)
            if not (store_file and path_exists(store_file)) then
                store_file = emulators.store_path(store_key, shortcut_appid)
            end
        end
        local contents = store_file and read_text(store_file) or nil
        if contents then
            local count = tonumber(ini_get(contents, "SteamAchievements", "Count"))
            if count and count >= 0 then
                declared_count = count
            end
        end
    end

    -- Evidence that this folder belongs to an emulator setup: real progress, a
    -- steam_settings folder or a steam_appid.txt. A store that merely exists is
    -- not evidence. Without it the offer stays hidden: a legit Steam game can
    -- also report no progress (private profile).
    local evidence = progress.entries > 0
        or settings_exists
        or exe_settings_exists
        or schema_exists
        or appid_state ~= "missing"

    return json.encode({
        ok = true,
        exePath = exe_path,
        exeDir = exe_dir,
        emulator = emulator,
        dllPath = dll_path,
        dllExists = dll_exists,
        steamSettings = settings_dir,
        steamSettingsExists = settings_exists,
        schemaPath = schema_path,
        schemaExists = schema_exists,
        schemaCount = schema_count,
        steamAppidPath = appid_path,
        appidState = appid_state,
        shortcutStores = shortcut_stores,
        realStores = real_stores,
        evidence = evidence,
        emulatorType = dll_kind,
        storeKind = progress.source,
        storeEntries = progress.entries,
        declaredCount = declared_count,
        suggested = dll_exists
            and not schema_exists
            and evidence
            and dll_kind ~= "rune"
            and dll_kind ~= "codex"
            and dll_kind ~= "gog",
    })
end

---Remember the game a schema write belongs to and snapshot the progress the
---emulator already has. The install registry supplies the shortcut AppID; a
---caller may also pass appid/steamAppId/gameName in the payload.
---@param exe_path string
---@param request table
local function snapshot_schema_game(exe_path, request)
    local appid = request_appid({ appid = request.appid })
    if not appid then
        appid = data.install_for_path(exe_path, nil)
    end
    if not appid then
        appid = request_appid({ appid = request.steamAppId })
    end
    if not appid then
        return
    end

    data.update_meta(appid, {
        name = type(request.gameName) == "string" and request.gameName ~= "" and request.gameName or nil,
        steamAppId = request.steamAppId ~= nil and tostring(request.steamAppId) or nil,
        updated = os.time(),
    })
    local called, progress = pcall(emulators.read, appid)
    if called and type(progress) == "table" then
        mirror_progress(appid, progress)
    end
end

---Write the Steam achievement schema next to the emulator's DLL so it can answer
---GetAchievement. Creates steam_settings/achievements.json and, only while the
---schema is actually created, a missing steam_settings/steam_appid.txt; an
---existing schema is never overwritten. The plugin data copy (meta.json plus
---the earned map, when the store already has one) is written alongside, never
---instead of it.
---@param payload string JSON { exePath: string, achievements: table[], appid?, steamAppId?, gameName? }
---@return string JSON
function emulator_write_schema(payload)
    local request = decode_payload(payload)
    if type(request) ~= "table" then
        return json.encode({ ok = false, reason = "invalid-request" })
    end

    local exe_path = request_path(request.exePath)
    local list = request.achievements
    if type(list) == "string" then
        local decoded_ok, decoded = pcall(json.decode, list)
        list = decoded_ok and decoded or nil
    end
    if not exe_path or type(list) ~= "table" or #list < 1 or #list > 500 then
        return json.encode({ ok = false, reason = "invalid-request" })
    end
    if not path_exists(exe_path) then
        return json.encode({ ok = false, reason = "exe-missing" })
    end

    local exe_dir = path_dirname(exe_path)
    if not exe_dir then
        return json.encode({ ok = false, reason = "exe-dir-missing" })
    end
    local dll_path = find_emulator_dll(exe_dir)
    if not dll_path then
        return json.encode({ ok = false, reason = "no-emulator" })
    end
    local dll_dir = path_dirname(dll_path) or exe_dir

    -- RUNE and CODEX read achievement names from the game, not from a file next
    -- to them; writing a schema there would only add clutter. A GOG build ships
    -- the genuine Valve steam_api64.dll next to Galaxy64.dll and never calls
    -- Steam achievements.
    local schema_kind, gog_build = detect_emulator_kind(dll_dir)
    if schema_kind == "rune" or schema_kind == "codex" then
        return json.encode({ ok = false, reason = "emulator-ignores-schema", emulator = schema_kind })
    end
    if gog_build then
        return json.encode({ ok = false, reason = "gog-build" })
    end

    local normalized = {}
    for index = 1, #list do
        local item = list[index]
        if type(item) ~= "table" or type(item.name) ~= "string" or item.name == "" or #item.name > 256 then
            return json.encode({ ok = false, reason = "invalid-achievement" })
        end
        normalized[index] = {
            name = item.name,
            displayName = type(item.displayName) == "string" and item.displayName or item.name,
            description = type(item.description) == "string" and item.description or "",
            hidden = (item.hidden == true or item.hidden == 1 or item.hidden == "1") and "1" or "0",
        }
    end

    local settings_dir = path_join(dll_dir, "steam_settings")
    local schema_path = path_join(settings_dir, "achievements.json")

    if not path_exists(settings_dir) then
        local created = false
        if type(fs.create_directories) == "function" then
            local called, value = pcall(fs.create_directories, settings_dir)
            created = called and value ~= false
        elseif type(fs.create_directory) == "function" then
            local called, value = pcall(fs.create_directory, settings_dir)
            created = called and value ~= false
        end
        if not created and not path_exists(settings_dir) then
            return json.encode({ ok = false, reason = "mkdir-failed", path = settings_dir })
        end
    end

    local appid_path = path_join(settings_dir, "steam_appid.txt")
    if path_exists(schema_path) then
        snapshot_schema_game(exe_path, request)
        return json.encode({
            ok = true,
            wrote = false,
            reason = "exists",
            path = schema_path,
            count = #normalized,
            appidPath = appid_path,
            appidWrote = false,
        })
    end

    local encoded_ok, encoded = pcall(json.encode, normalized)
    if not encoded_ok or type(encoded) ~= "string" then
        return json.encode({ ok = false, reason = "encode-failed" })
    end

    if not write_text(schema_path, encoded) then
        return json.encode({ ok = false, reason = "write-failed", path = schema_path })
    end

    -- GSE/Goldberg only know which AppID they are when steam_settings carries
    -- one (or the game passes it). A missing steam_appid.txt is the usual reason
    -- a repack writes no store at all, so the same consent that creates the
    -- schema also lets the panel record the AppID it already knows. The file is
    -- only added while the schema is actually created and never overwrites one.
    local appid_wrote = false
    if not path_exists(appid_path) then
        local real_appid = request_appid({ appid = request.steamAppId })
            or request_appid({ appid = request.appid })
        if real_appid and write_text(appid_path, real_appid .. "\r\n") then
            appid_wrote = true
        end
    end

    snapshot_schema_game(exe_path, request)
    return json.encode({
        ok = true,
        wrote = true,
        path = schema_path,
        count = #normalized,
        appidPath = appid_path,
        appidWrote = appid_wrote,
    })
end

---Read and normalise the emulator's own achievement schema.
---@param exe_dir string
---@return table|nil { path, settingsDir, dllPath, mtime, achievements }, string|nil reason
local function read_schema(exe_dir)
    local dll_path = find_emulator_dll(exe_dir)
    if not dll_path then
        return nil, "no-emulator"
    end
    local dll_dir = path_dirname(dll_path) or exe_dir
    local settings_dir = path_join(dll_dir, "steam_settings")
    local schema_path = path_join(settings_dir, "achievements.json")
    if not path_exists(schema_path) then
        return nil, "no-schema"
    end

    local contents = read_text(schema_path)
    if not contents or contents == "" then
        return nil, "read-failed"
    end
    -- Notepad and some emulator versions save a UTF-8 BOM.
    if string.sub(contents, 1, 3) == "\239\187\191" then
        contents = string.sub(contents, 4)
    end
    local decoded_ok, decoded = pcall(json.decode, contents)
    if not decoded_ok or type(decoded) ~= "table" or #decoded < 1 then
        return nil, "parse-failed"
    end
    if #decoded > 500 then
        return nil, "too-many"
    end

    local achievements = {}
    for index = 1, #decoded do
        local item = decoded[index]
        if type(item) ~= "table" then
            return nil, "invalid-schema"
        end
        local name = type(item.name) == "string" and string.gsub(item.name, "^%s*(.-)%s*$", "%1") or ""
        if name == "" or #name > 256 then
            return nil, "invalid-schema"
        end
        achievements[#achievements + 1] = {
            name = name,
            displayName = type(item.displayName) == "string" and item.displayName or name,
            description = type(item.description) == "string" and item.description or "",
            hidden = item.hidden == true or item.hidden == 1 or item.hidden == "1",
            icon = type(item.icon) == "string" and item.icon or "",
            icongray = type(item.icongray) == "string" and item.icongray or "",
        }
    end

    local mtime = 0
    if type(fs.last_write_time) == "function" then
        local called, value = pcall(fs.last_write_time, schema_path)
        local number = called and tonumber(value) or nil
        if number and number > 0 then
            mtime = number
        end
    end

    return {
        path = schema_path,
        settingsDir = settings_dir,
        dllPath = dll_path,
        mtime = mtime,
        achievements = achievements,
    }
end

---Read the emulator's own achievement schema (steam_settings/achievements.json)
---so the panel can show the list without a Steam API key or network. Read-only:
---the file is never created or changed here. The emulator DLL may sit next to
---the exe or in a Unity/Unreal plugin folder; find_emulator_dll resolves both.
---@param payload string JSON { exePath: string }
---@return string JSON
function read_local_schema(payload)
    local request = decode_payload(payload)
    if type(request) ~= "table" then
        return json.encode({ ok = false, reason = "invalid-request" })
    end
    local exe_path = request_path(request.exePath)
    if not exe_path then
        return json.encode({ ok = false, reason = "invalid-request" })
    end
    if not path_exists(exe_path) then
        return json.encode({ ok = false, reason = "exe-missing" })
    end
    local exe_dir = path_dirname(exe_path)
    if not exe_dir then
        return json.encode({ ok = false, reason = "exe-dir-missing" })
    end

    local schema, reason = read_schema(exe_dir)
    if not schema then
        local answer = { ok = false, reason = reason }
        if reason == "no-schema" then
            local dll_path = find_emulator_dll(exe_dir)
            if dll_path then
                answer.dllPath = dll_path
                answer.settingsDir = path_join(path_dirname(dll_path) or exe_dir, "steam_settings")
            end
        end
        return json.encode(answer)
    end

    return json.encode({
        ok = true,
        path = schema.path,
        settingsDir = schema.settingsDir,
        dllPath = schema.dllPath,
        count = #schema.achievements,
        mtime = schema.mtime,
        achievements = schema.achievements,
    })
end

---Create a directory and every missing parent. Returns true when it exists.
local function ensure_directory(path)
    if type(path) ~= "string" or path == "" then
        return false
    end
    if path_exists(path) then
        return true
    end
    if type(fs.create_directories) == "function" then
        local called, value = pcall(fs.create_directories, path)
        if called and value ~= false and path_exists(path) then
            return true
        end
    end
    if type(fs.create_directory) == "function" then
        local called, value = pcall(fs.create_directory, path)
        if called and value ~= false and path_exists(path) then
            return true
        end
    end
    return path_exists(path)
end

---Last path component, or "" when the path has none.
---@param path string|nil
---@return string
local function path_basename(path)
    if type(path) ~= "string" or path == "" then
        return ""
    end
    return string.match(path, "([^\\/]+)$") or ""
end

---Read a byte range without the UTF-8 helpers: a PE header is not text.
---@param path string
---@param count integer
---@return string|nil
local function read_bytes(path, count)
    if type(path) ~= "string" or path == "" then
        return nil
    end
    local opened, handle = pcall(io.open, path, "rb")
    if not opened or not handle then
        return nil
    end
    local read_ok, data = pcall(handle.read, handle, count)
    pcall(handle.close, handle)
    if not read_ok or type(data) ~= "string" then
        return nil
    end
    return data
end

---True when a file contains a plain byte needle. Chunked so an 18 MB emulator
---DLL never lands in one Lua string.
---@param path string|nil
---@param needle string
---@return boolean
local function file_contains(path, needle)
    if type(path) ~= "string" or path == "" or type(needle) ~= "string" or needle == "" then
        return false
    end
    local opened, handle = pcall(io.open, path, "rb")
    if not opened or not handle then
        return false
    end
    local overlap = #needle - 1
    local tail = ""
    local found = false
    while true do
        local read_ok, chunk = pcall(handle.read, handle, 65536)
        if not read_ok or type(chunk) ~= "string" or chunk == "" then
            break
        end
        local haystack = tail .. chunk
        if string.find(haystack, needle, 1, true) then
            found = true
            break
        end
        tail = overlap > 0 and string.sub(haystack, -overlap) or ""
    end
    pcall(handle.close, handle)
    return found
end

---Session cache for the two markers read from the emulator DLL. The DLL does
---not change while Steam runs, and a 22 MB GSE build must not be re-read on
---every 15 s poll.
local dll_markers = {}

---@param dll_path string
---@return table { load_dlls = boolean, gse_saves = boolean }
local function read_dll_markers(dll_path)
    local cached = dll_markers[dll_path]
    if cached then
        return cached
    end
    local markers = { load_dlls = false, gse_saves = false }
    local opened, handle = pcall(io.open, dll_path, "rb")
    if opened and handle then
        local tail = ""
        local overlap = 16
        while true do
            local read_ok, chunk = pcall(handle.read, handle, 65536)
            if not read_ok or type(chunk) ~= "string" or chunk == "" then
                break
            end
            local haystack = tail .. chunk
            if not markers.load_dlls and string.find(haystack, "load_dlls", 1, true) then
                markers.load_dlls = true
            end
            if not markers.gse_saves and string.find(haystack, "GSE Saves", 1, true) then
                markers.gse_saves = true
            end
            if markers.load_dlls and markers.gse_saves then
                break
            end
            tail = string.sub(haystack, -overlap)
        end
        pcall(handle.close, handle)
    end
    dll_markers[dll_path] = markers
    return markers
end

---The emulator DLL only when it sits in a plugin folder, not next to the exe.
---The exe-dir answer is already covered by gse_has_load_dlls, and re-reading
---the same DLL for the same install would be wasteful.
---@param exe_dir string
---@return string|nil
local function nested_emulator_dll(exe_dir)
    local dll_path = find_emulator_dll(exe_dir)
    if not dll_path then
        return nil
    end
    local dll_dir = path_dirname(dll_path) or exe_dir
    if dll_dir == exe_dir then
        return nil
    end
    return dll_path
end

---The emulator DLL carrying GSE's load_dlls marker, wherever it sits. The
---loader choice still uses the exe-dir answer (our dxgi proxy installs
---load_dlls next to itself); identity and the GSE overlay edit use this.
---@param exe_dir string
---@return string|nil
local function gse_emulator_dll(exe_dir)
    local dll_path = nested_emulator_dll(exe_dir)
    if dll_path and read_dll_markers(dll_path).load_dlls then
        return dll_path
    end
    return nil
end

---Byte size without loading the file.
---@param path string|nil
---@return number
local function file_size(path)
    if type(path) ~= "string" or path == "" then
        return 0
    end
    local opened, handle = pcall(io.open, path, "rb")
    if not opened or not handle then
        return 0
    end
    local length = handle:seek("end") or 0
    handle:close()
    return tonumber(length) or 0
end

---Copy raw bytes. Used for DLLs, where a UTF-8 round trip is not acceptable:
---a text helper can replace an invalid byte without changing the length, so
---only the untouched bytes prove the copy. Every call is size-verified on
---both sides: a short read or a short write is a failed copy, never a smaller
---DLL, and `f:close()` answers nil, err on a failed flush without raising,
---so the handle's own `true` is required as well.
---@param source string
---@param destination string
---@return boolean
local function copy_binary_file(source, destination)
    if type(source) ~= "string" or type(destination) ~= "string" then
        return false
    end
    local input = io.open(source, "rb")
    if not input then
        return false
    end
    local read_ok, data = pcall(input.read, input, "*a")
    pcall(input.close, input)
    if not read_ok or type(data) ~= "string" then
        return false
    end
    -- A truncated read must not be written out as if it were the whole file.
    if #data ~= file_size(source) then
        return false
    end
    local output = io.open(destination, "wb")
    if not output then
        return false
    end
    local wrote, written = pcall(output.write, output, data)
    local closed_ok, closed = pcall(output.close, output)
    if not wrote or written == nil or not closed_ok or closed ~= true then
        return false
    end
    return file_size(destination) == #data
end

---PE32+ check: the overlay is a 64-bit DLL and cannot be loaded by a 32-bit game.
---@param path string|nil
---@return boolean
local function exe_is_64bit(path)
    local header = read_bytes(path, 4096)
    if not header or #header < 0x40 or string.sub(header, 1, 2) ~= "MZ" then
        return false
    end
    local b1, b2, b3, b4 = string.byte(header, 0x3D, 0x40)
    if not b1 then
        return false
    end
    local offset = b1 + b2 * 256 + b3 * 65536 + b4 * 16777216
    if offset <= 0 or offset + 26 > #header then
        return false
    end
    local magic_lo, magic_hi = string.byte(header, offset + 25, offset + 26)
    return magic_lo == 0x0B and magic_hi == 0x02
end

---The 'overlay' folder that ships next to the plugin backend.
---@return string|nil
local function overlay_source_dir()
    if not utils or type(utils.get_backend_path) ~= "function" then
        return nil
    end
    local called, backend = pcall(utils.get_backend_path)
    if not called or type(backend) ~= "string" or backend == "" then
        return nil
    end
    local root = path_dirname(backend)
    if not root then
        return nil
    end
    return path_join(root, "overlay")
end

local function delete_file(path)
    if not path_exists(path) then
        return true
    end
    if type(fs.remove) == "function" then
        local called, value = pcall(fs.remove, path)
        if called and value ~= false then
            return true
        end
    end
    local called, value = pcall(os.remove, path)
    return called and value ~= nil
end

local function overlay_target(request)
    local exe_path = request_path(request.exePath)
    if not exe_path or not path_exists(exe_path) then
        return nil, nil, nil, "exe-missing"
    end
    local exe_dir = path_dirname(exe_path)
    if not exe_dir then
        return nil, nil, nil, "exe-dir-missing"
    end
    local settings_dir = path_join(exe_dir, "steam_settings")
    local load_dir = path_join(settings_dir, "load_dlls")
    return exe_path, exe_dir, load_dir, nil
end

local function gse_has_load_dlls(exe_dir)
    local candidates = {
        path_join(exe_dir, "steam_api64.dll"),
        path_join(exe_dir, "steam_api.dll"),
    }
    for _, dll in ipairs(candidates) do
        if file_contains(dll, "load_dlls") then
            return true
        end
    end
    return false
end

---Which emulator owns this game folder. RUNE keeps the genuine Valve
---steam_api64.dll and substitutes Steam\steamclient64.dll instead, so the
---load_dlls marker can never appear there.
---@param exe_dir string|nil
---@param gse boolean|nil already-known load_dlls answer, to avoid re-reading the DLL
---@return table { kind = string, appid = string, user = string }
---True when the game's steam_api DLL carries the GSE store path. Some GSE
---builds have no `load_dlls` marker, so the loader check alone reports them as
---Goldberg and a restore would write into the wrong store.
local function dll_says_gse(exe_dir)
    local dll_path = find_emulator_dll(exe_dir)
    if dll_path and read_dll_markers(dll_path).gse_saves then
        return true
    end
    return false
end

local function emulator_info(exe_dir, gse, appid, steam_appid)
    local info = { kind = "none", appid = "", user = "" }
    if type(exe_dir) ~= "string" or exe_dir == "" then
        return info
    end
    local emu_dir = path_join(exe_dir, "Steam")
    local emu_ini = path_join(emu_dir, "steam_emu.ini")
    if path_exists(emu_ini) and path_exists(path_join(emu_dir, "steamclient64.dll")) then
        info.kind = "rune"
        local contents = read_text(emu_ini)
        if contents then
            info.appid = ini_get(contents, "Settings", "AppId") or ""
            info.user = ini_get(contents, "Settings", "UserName") or ""
        end
        return info
    end
    if path_exists(path_join(emu_dir, "CODEX")) then
        info.kind = "codex"
        return info
    end
    if gse == nil then
        gse = gse_has_load_dlls(exe_dir)
    end
    if gse then
        info.kind = "gse"
        return info
    end
    -- Unity keeps the emulator DLL in <Game>_Data\Plugins\x86_64; the marker is
    -- on that DLL, not next to the exe.
    if gse_emulator_dll(exe_dir) then
        info.kind = "gse"
        return info
    end
    if dll_says_gse(exe_dir) then
        info.kind = "gse"
        return info
    end
    -- A packed GSE DLL carries no plain "GSE Saves" string; the store the game
    -- already wrote is the strongest identity signal.
    local evidence = store_evidence(appid, steam_appid)
    if evidence then
        info.kind = evidence
        return info
    end
    local settings_dir = emulator_settings_dir(exe_dir)
    if path_exists(settings_dir) or path_exists(path_join(exe_dir, "steam_settings")) then
        info.kind = "goldberg"
    end
    return info
end

---The store kind the game's own emulator writes, from the install registry.
---@param appid string
---@return string|nil
preferred_store_kind = function(appid)
    local installs = data.installs()
    local install = installs[appid]
    if type(install) ~= "table" or type(install.exePath) ~= "string" then
        return nil
    end
    local info = emulator_info(path_dirname(install.exePath), nil, appid)
    if info.kind == "gse" or info.kind == "goldberg" then
        return info.kind
    end
    return nil
end

---State of the dxgi proxy loader in the game folder. `ours` is proven by the
---marker string inside the DLL, never by the file name alone.
---@param exe_dir string
---@return table { path = string, present = boolean, ours = boolean, conflict = boolean }
local function overlay_loader_state(exe_dir)
    local path = path_join(exe_dir, "dxgi.dll")
    local state = { path = path, present = false, ours = false, conflict = false }
    if path_exists(path) then
        state.present = true
        state.ours = file_contains(path, "shortcut-news-dxgi-loader")
        state.conflict = not state.ours
    end
    return state
end

---The loader the panel should use for this game: the emulator's own
---load_dlls hook when it exists, our dxgi proxy otherwise.
---@param exe_dir string
---@param exe_path string
---@param gse boolean|nil already-known load_dlls answer, to avoid re-reading the DLL
---@return string, string|nil
local function overlay_loader_kind(exe_dir, exe_path, gse)
    if gse == nil then
        gse = gse_has_load_dlls(exe_dir)
    end
    if gse then
        return "load_dlls", nil
    end
    if not exe_is_64bit(exe_path) then
        return "blocked", "not-64-bit"
    end
    local state = overlay_loader_state(exe_dir)
    if state.conflict then
        return "blocked", "dxgi-conflict"
    end
    local source_dir = overlay_source_dir()
    if not source_dir or not path_exists(path_join(source_dir, "dxgi.dll")) then
        return "blocked", "plugin-loader-missing"
    end
    return "dxgi", nil
end

---Static renderer hint for the panel: strong D3D12 markers only. The overlay
---DLL probes d3d12.dll at runtime and stays inert there, so this is UX, not a
---gate. A D3D11 game may ship DX12-only upscalers, so *_dx12.dll alone is not
---enough to call a game DX12.
local function overlay_renderer(exe_dir)
    local markers = { "D3D12", "D3D12Core.dll", "d3d12.dll" }
    for _, name in ipairs(markers) do
        local path = path_join(exe_dir, name)
        if path_exists(path) then
            return "dx12"
        end
        local called, value = pcall(fs.exists, path)
        if called and value == true then
            return "dx12"
        end
        if type(fs.is_directory) == "function" then
            local dir_ok, is_dir = pcall(fs.is_directory, path)
            if dir_ok and is_dir == true then
                return "dx12"
            end
        end
    end
    return "unknown"
end

---Save roots for the panel: the active Goldberg target and every old store
---that may still hold the player's progress.
local function overlay_saves(steam_appid, active)
    if not steam_appid then
        return nil
    end
    local target = nil
    local sources = {}
    for _, store in ipairs(emulators.save_dirs(steam_appid)) do
        if store.key == "goldberg" then
            target = store
        else
            sources[#sources + 1] = store
        end
    end
    return { active = tostring(active or ""), target = target, sources = sources }
end

---Which store currently owns the achievement progress, without the (large)
---per-entry map: the panel only needs to offer the migration.
local function overlay_achievements(steam_appid)
    if not steam_appid then
        return nil
    end
    local called, progress = pcall(emulators.read, steam_appid)
    if not called or type(progress) ~= "table" then
        return nil
    end
    return {
        source = type(progress.source) == "string" and progress.source or "",
        entries = tonumber(progress.entries) or 0,
        sources = type(progress.sources) == "table" and progress.sources or {},
    }
end

local function overlay_app_ids(request)
    local ids = {}
    local seen = {}
    local function add(value)
        local text = tostring(value or "")
        text = string.gsub(text, "^%s*(.-)%s*$", "%1")
        if text ~= "" and not seen[text] then
            seen[text] = true
            ids[#ids + 1] = text
        end
    end
    add(request.appid)
    add(request.steamAppId)
    if type(request.appids) == "table" then
        for _, value in ipairs(request.appids) do
            add(value)
        end
    end
    return ids
end

---Steam CDN hosts the overlay may download achievement art from.
local ICON_HOSTS = {
    "shared.fastly.steamstatic.com",
    "cdn.akamai.steamstatic.com",
    "cdn.cloudflare.steamstatic.com",
    "media.steampowered.com",
    "steamcdn-a.akamaihd.net",
}

---Only https URLs on a Steam CDN host reach the manifest. The overlay refuses
---anything else, so a bad URL never turns it into a general downloader.
---@param url any
---@return string
local function normalize_icon_url(url)
    if type(url) ~= "string" then
        return ""
    end
    local text = string.gsub(url, "^%s*(.-)%s*$", "%1")
    if string.match(text, "^http://") then
        text = "https://" .. string.sub(text, 8)
    end
    local host = string.match(text, "^https://([^/]+)/")
    if not host then
        return ""
    end
    for _, allowed in ipairs(ICON_HOSTS) do
        if host == allowed then
            return text
        end
    end
    return ""
end

---Steam's global unlock percentage is optional. Only a finite number in
---0..100 is written; anything else is omitted so the manifest stays valid.
---@param value any
---@return number|nil
local function normalize_percent(value)
    if type(value) ~= "number" then
        return nil
    end
    -- NaN is the only number that is not equal to itself; the range check
    -- rejects both infinities.
    if value ~= value or value < 0 or value > 100 then
        return nil
    end
    return value
end

local function overlay_icons_dir(load_dir)
    return path_join(load_dir, "icons")
end

local function overlay_icons_manifest_path(load_dir)
    return path_join(load_dir, "icons.json")
end

---Count cached icon files without loading them. The overlay writes the cache
---flat (icons\<name>.<ext>), so the non-recursive listing is enough; the
---recursive one stays as the fallback for clients without fs.list.
---@param dir string
---@return number
local function count_icon_files(dir)
    if not path_exists(dir) then
        return 0
    end
    local lister = nil
    if type(fs.list) == "function" then
        lister = fs.list
    elseif type(fs.list_recursive) == "function" then
        lister = fs.list_recursive
    end
    if not lister then
        return 0
    end
    local called, entries = pcall(lister, dir)
    if not called or type(entries) ~= "table" then
        return 0
    end
    local count = 0
    for _, entry in ipairs(entries) do
        local path = type(entry) == "table" and entry.path or entry
        local is_file = type(entry) ~= "table" or entry.is_file ~= false
        if is_file and type(path) == "string" and path ~= "" then
            count = count + 1
        end
    end
    return count
end

---Remove cached images the manifest no longer lists, so a game switch cannot
---leave the previous game's art in this cache.
---@param load_dir string
---@param icons table
local function prune_icons(load_dir, icons)
    local dir = overlay_icons_dir(load_dir)
    if not path_exists(dir) then
        return
    end
    local lister = nil
    if type(fs.list) == "function" then
        lister = fs.list
    elseif type(fs.list_recursive) == "function" then
        lister = fs.list_recursive
    end
    if not lister then
        return
    end
    local called, entries = pcall(lister, dir)
    if not called or type(entries) ~= "table" then
        return
    end
    local names = {}
    for name in pairs(icons or {}) do
        names[name] = true
    end
    for _, entry in ipairs(entries) do
        local path = type(entry) == "table" and entry.path or entry
        local is_file = type(entry) ~= "table" or entry.is_file ~= false
        if is_file and type(path) == "string" and path ~= "" then
            local base = path_dirname(path) == dir and path or path_join(dir, path)
            local file_name = path_basename(base)
            local name = file_name and string.match(file_name, "^(.+)%.([%a]+)$") or nil
            local extension = file_name and string.match(file_name, "%.([%a]+)$") or nil
            if name and extension then
                extension = string.lower(extension)
                local image = extension == "png"
                    or extension == "jpg"
                    or extension == "jpeg"
                    or extension == "webp"
                    or extension == "gif"
                if (image or extension == "tmp") and not names[name] then
                    delete_file(base)
                end
            end
        end
    end
end

---Live installs as a stable list, so the refresh does not depend on pairs()
---order.
---@return table[]
local function live_install_entries()
    local result = {}
    for appid, entry in pairs(data.live_installs()) do
        result[#result + 1] = { appid = appid, entry = entry }
    end
    table.sort(result, function(left, right)
        return left.appid < right.appid
    end)
    return result
end

---Remember the install and its meta.json. The overlay.json mirror is gone in
---0.9.2: the overlay reads the only copy in load_dlls.
---@param appid string|nil
---@param exe_path string
---@param load_dir string
---@param config table
---@param steam_appid any
local function remember_overlay_install(appid, exe_path, load_dir, config, steam_appid)
    if not appid then
        return
    end
    data.remember_install(appid, exe_path, load_dir)
    data.update_meta(appid, {
        name = type(config.gameName) == "string" and config.gameName ~= "" and config.gameName or nil,
        steamAppId = steam_appid ~= nil and tostring(steam_appid) or nil,
        updated = os.time(),
    })
end

---Trim one manifest string and drop control characters; the overlay draws it
---with DirectWrite and must never receive a line break or a NUL.
---@param value any
---@param limit number
---@return string
local function manifest_text(value, limit)
    if type(value) ~= "string" then
        return ""
    end
    local text = string.gsub(value, "%c", " ")
    text = string.gsub(text, "^%s*(.-)%s*$", "%1")
    if #text > limit then
        text = string.sub(text, 1, limit)
    end
    return text
end

---Write a manifest without ever leaving a half-written file for the overlay.
---Windows refuses rename-over-existing, so the old file is parked first and
---restored when the swap fails.
---@param path string
---@param text string
---@return boolean
local function write_manifest_atomic(path, text)
    if type(path) ~= "string" or path == "" or type(text) ~= "string" then
        return false
    end
    local temporary = path .. ".tmp"
    if not write_text(temporary, text) then
        return false
    end
    local old = path .. ".old"
    pcall(os.remove, old)
    if path_exists(path) then
        local moved, moved_ok = pcall(os.rename, path, old)
        if not moved or not moved_ok then
            pcall(os.remove, temporary)
            -- A virtual/read-only target can refuse the swap; a direct write
            -- still leaves a complete file, just not atomically.
            return write_text(path, text)
        end
    end
    local renamed, renamed_ok = pcall(os.rename, temporary, path)
    if not renamed or not renamed_ok then
        if path_exists(old) then
            pcall(os.rename, old, path)
        end
        pcall(os.remove, temporary)
        return write_text(path, text)
    end
    pcall(os.remove, old)
    return true
end

---Map a schema icon path (images/<hash>.jpg) onto the public Steam CDN.
---@param value any
---@param appid string|nil
---@return string
local function local_icon_url(value, appid)
    if type(value) ~= "string" or type(appid) ~= "string" or appid == "" then
        return ""
    end
    local text = string.gsub(value, "\\", "/")
    local hash, extension = string.match(text, "^images/([0-9a-fA-F]+)%.([%a]+)$")
    if not hash then
        hash, extension = string.match(text, "^achievement_images/([0-9a-fA-F]+)%.([%a]+)$")
    end
    if not hash or #hash ~= 40 then
        return ""
    end
    extension = string.lower(extension)
    if extension ~= "jpg" and extension ~= "jpeg" and extension ~= "png" and extension ~= "webp" then
        return ""
    end
    return "https://shared.fastly.steamstatic.com/community_assets/images/apps/"
        .. appid
        .. "/"
        .. string.lower(hash)
        .. "."
        .. extension
end

---Build the icon manifest from the emulator's own schema.
---@param exe_dir string
---@param steam_appid string|nil
---@return table|nil manifest, number count
local function build_schema_manifest(exe_dir, steam_appid)
    if type(steam_appid) ~= "string" or steam_appid == "" then
        return nil, 0
    end
    local schema = read_schema(exe_dir)
    if not schema then
        return nil, 0
    end
    local icons = {}
    local count = 0
    for _, item in ipairs(schema.achievements) do
        local icon = local_icon_url(item.icon, steam_appid)
        local gray = local_icon_url(item.icongray, steam_appid)
        local display = manifest_text(item.displayName, 200)
        local description = manifest_text(item.description, 400)
        if icon ~= "" or gray ~= "" or display ~= "" then
            local entry = { icon = icon, gray = gray }
            if display ~= "" then
                entry.displayName = display
            end
            if description ~= "" then
                entry.description = description
            end
            icons[item.name] = entry
            count = count + 1
        end
    end
    if count == 0 then
        return nil, 0
    end
    return {
        appid = steam_appid,
        updated = os.time(),
        icons = icons,
    }, count
end

---Write the manifest from the local schema; the caller still owns the install.
---@param exe_dir string
---@param steam_appid string|nil
---@param load_dir string
---@return boolean, string|nil, number
local function write_schema_manifest(exe_dir, steam_appid, load_dir)
    local manifest, count = build_schema_manifest(exe_dir, steam_appid)
    if not manifest then
        return false, "no-schema", 0
    end
    if not ensure_directory(load_dir) then
        return false, "mkdir-failed", 0
    end
    local path = overlay_icons_manifest_path(load_dir)
    if not write_manifest_atomic(path, json.encode(manifest)) then
        return false, "write-failed", 0
    end
    return true, path, count
end

---Save the achievement icon URLs for the overlay. The overlay downloads and
---caches the images itself (binary-safe); this only writes the manifest.
---@param payload string JSON { exePath, steamAppId, appid?, icons = [{ name, icon, icongray, percent }] }
---@return string JSON
function overlay_icons(payload)
    local request = decode_payload(payload)
    if type(request) ~= "table" then
        return json.encode({ ok = false, reason = "invalid-request" })
    end
    local _, _, load_dir, reason = overlay_target(request)
    if not load_dir then
        return json.encode({ ok = false, reason = reason })
    end
    if type(request.icons) ~= "table" then
        return json.encode({ ok = false, reason = "invalid-icons" })
    end

    local icons = {}
    local count = 0
    for _, item in ipairs(request.icons) do
        if count >= 500 then
            break
        end
        if type(item) == "table" then
            local name = type(item.name) == "string" and string.gsub(item.name, "^%s*(.-)%s*$", "%1") or ""
            if #name > 0 and #name <= 96 and string.match(name, "^[%w_%-%.]+$") then
                local icon = normalize_icon_url(item.icon)
                local gray = normalize_icon_url(item.icongray)
                local display = manifest_text(item.displayName, 200)
                local description = manifest_text(item.description, 400)
                if icon ~= "" or gray ~= "" or display ~= "" then
                    local entry = { icon = icon, gray = gray }
                    if display ~= "" then
                        entry.displayName = display
                    end
                    if description ~= "" then
                        entry.description = description
                    end
                    local percent = normalize_percent(item.percent)
                    if percent ~= nil then
                        entry.percent = percent
                    end
                    icons[name] = entry
                    count = count + 1
                end
            end
        end
    end

    if not ensure_directory(load_dir) then
        return json.encode({ ok = false, reason = "mkdir-failed", path = load_dir })
    end
    local manifest_path = overlay_icons_manifest_path(load_dir)
    local manifest = {
        appid = tostring(request.steamAppId or ""),
        updated = os.time(),
        icons = icons,
    }
    if not write_manifest_atomic(manifest_path, json.encode(manifest)) then
        return json.encode({ ok = false, reason = "write-failed", path = manifest_path })
    end
    prune_icons(load_dir, icons)

    return json.encode({ ok = true, count = count, path = manifest_path })
end

---Map image magic bytes to the cache extension. The page's data URL and the
---CDN response are untrusted, so only a real image is written.
---@param bytes string
---@return string|nil
local function icon_extension(bytes)
    if string.sub(bytes, 1, 4) == "\137PNG" then
        return ".png"
    end
    if string.sub(bytes, 1, 3) == "\255\216\255" then
        return ".jpg"
    end
    if string.sub(bytes, 1, 4) == "GIF8" then
        return ".gif"
    end
    if #bytes > 12 and string.sub(bytes, 1, 4) == "RIFF" and string.sub(bytes, 9, 12) == "WEBP" then
        return ".webp"
    end
    return nil
end

---Write bytes through a temporary so a half-written image is never visible.
---@param path string
---@param bytes string
---@return boolean
local function write_binary_atomic(path, bytes)
    if type(path) ~= "string" or path == "" or type(bytes) ~= "string" or bytes == "" then
        return false
    end
    local temporary = path .. ".tmp"
    if not write_text(temporary, bytes) then
        return false
    end
    local renamed, renamed_ok = pcall(os.rename, temporary, path)
    if renamed and renamed_ok then
        return true
    end
    pcall(os.remove, temporary)
    -- A virtual/read-only target can refuse the swap; a direct write still
    -- leaves a complete file, just not atomically.
    return write_text(path, bytes)
end

---Store icon bytes fetched by the Steam client. The page cannot write files,
---so this is the only binary path from the CEF into the overlay cache.
---@param payload string JSON { exePath: string, icons: { name: string, data: string }[] }
---@return string JSON
function overlay_store_icons(payload)
    local request = decode_payload(payload)
    if type(request) ~= "table" or type(request.icons) ~= "table" then
        return json.encode({ ok = false, reason = "invalid-request" })
    end
    local _, _, load_dir, reason = overlay_target(request)
    if not load_dir then
        return json.encode({ ok = false, reason = reason })
    end
    local dir = overlay_icons_dir(load_dir)
    if not ensure_directory(dir) then
        return json.encode({ ok = false, reason = "mkdir-failed" })
    end

    -- A page that switched games can still hold the previous game's list for
    -- one render; the manifest's appid is the cheap cross-check.
    local manifest_appid = ""
    local manifest_contents = read_text(overlay_icons_manifest_path(load_dir))
    if manifest_contents then
        local decoded_ok, decoded = pcall(json.decode, manifest_contents)
        if decoded_ok and type(decoded) == "table" and type(decoded.appid) == "string" then
            manifest_appid = decoded.appid
        end
    end
    local request_appid = request_appid({ appid = request.steamAppId }) or ""
    if manifest_appid ~= "" and request_appid ~= "" and manifest_appid ~= request_appid then
        return json.encode({ ok = false, reason = "appid-mismatch" })
    end

    local stored, skipped, failed = 0, 0, 0
    local seen = {}
    for index = 1, #request.icons do
        if index > 100 then
            break
        end
        local item = request.icons[index]
        local name = type(item) == "table" and type(item.name) == "string" and item.name or ""
        if name == "" or #name > 96 or not string.match(name, "^[%w_%-%.]+$") then
            failed = failed + 1
        elseif seen[name] then
            skipped = skipped + 1
        else
            seen[name] = true
            local data = type(item.data) == "string" and item.data or ""
            local bytes = base64.decode(data)
            if not bytes or #bytes == 0 or #bytes > 1024 * 1024 then
                failed = failed + 1
            else
                local extension = icon_extension(bytes)
                if not extension then
                    failed = failed + 1
                elseif write_binary_atomic(path_join(dir, name .. extension), bytes) then
                    stored = stored + 1
                else
                    failed = failed + 1
                end
            end
        end
    end
    return json.encode({ ok = true, stored = stored, skipped = skipped, failed = failed })
end

---Report whether the in-process overlay is installed for one game.
---@param payload string JSON { exePath: string }
---@return string JSON
function overlay_status(payload)
    local request = decode_payload(payload)
    if type(request) ~= "table" then
        return json.encode({ ok = false, reason = "invalid-request" })
    end
    local exe_path, exe_dir, load_dir, reason = overlay_target(request)
    if not exe_dir then
        return json.encode({ ok = false, reason = reason })
    end
    local dll_path = path_join(load_dir, "shortcut_news_overlay.dll")
    local config_path = path_join(load_dir, "overlay.json")
    local steam_appid = request_appid({ appid = request.steamAppId })
    -- steam_api64.dll is about 18 MB and both the emulator kind and the loader
    -- kind need the same load_dlls answer: read it once per call.
    local gse = gse_has_load_dlls(exe_dir)
    local emulator = emulator_info(exe_dir, gse)
    local loader, loader_reason = overlay_loader_kind(exe_dir, exe_path, gse)
    local loader_state = overlay_loader_state(exe_dir)
    local dll_present = path_exists(dll_path)

    -- What the manifest promises, so the panel can say "3 of 30 saved" instead
    -- of showing a bare count the player cannot interpret.
    local icons_expected = 0
    local icons_cached = 0
    local icons_manifest_ok = false
    local manifest_updated = 0
    local icons_missing = {}
    local icons_dir = overlay_icons_dir(load_dir)
    local manifest_contents = read_text(overlay_icons_manifest_path(load_dir))
    if manifest_contents then
        local decoded_ok, decoded = pcall(json.decode, manifest_contents)
        if decoded_ok and type(decoded) == "table" and type(decoded.icons) == "table" then
            icons_manifest_ok = true
            for name in pairs(decoded.icons) do
                icons_expected = icons_expected + 1
                if type(name) == "string" and #name <= 96 then
                    local found = false
                    for _, extension in ipairs({ ".png", ".jpg", ".jpeg", ".webp", ".gif" }) do
                        if path_exists(path_join(icons_dir, name .. extension)) then
                            found = true
                            break
                        end
                    end
                    if found then
                        icons_cached = icons_cached + 1
                    else
                        icons_missing[#icons_missing + 1] = name
                    end
                end
            end
            manifest_updated = tonumber(decoded.updated) or 0
        end
    end

    -- Older installs predate the registry. Adopt them silently so the sound
    -- library and the data panel know the game exists.
    if dll_present and not data.install_for_path(exe_path, load_dir) then
        local install_appid = request_appid({ appid = request.appid }) or steam_appid
        if install_appid then
            pcall(data.remember_install, install_appid, exe_path, load_dir)
        end
    end

    return json.encode({
        ok = true,
        installed = dll_present and path_exists(config_path),
        dllPresent = dll_present,
        configPresent = path_exists(config_path),
        gseExperimental = gse,
        loadDir = load_dir,
        renderer = overlay_renderer(exe_dir),
        emulator = emulator.kind,
        emulatorAppId = emulator.appid,
        emulatorUser = emulator.user,
        exe64 = exe_is_64bit(exe_path),
        loader = loader,
        loaderReason = loader_reason or "",
        loaderPath = loader_state.path,
        loaderInstalled = loader_state.ours,
        loaderConflict = loader_state.conflict,
        icons = {
            manifest = path_exists(overlay_icons_manifest_path(load_dir)),
            expected = icons_expected,
            updated = manifest_updated,
            missing = icons_missing,
            count = icons_manifest_ok and icons_cached or count_icon_files(icons_dir),
            dir = icons_dir,
        },
        saves = overlay_saves(steam_appid, emulator.kind),
        achievements = overlay_achievements(steam_appid),
    })
end

---Install the Rust overlay DLL and its per-game config into
---steam_settings/load_dlls, and disable the old GSE overlay so the two do not
---show duplicate notifications. The notification sound is shared from
---%APPDATA%\shcut-news, so no WAV is copied into the game folder.
---@param payload string JSON { exePath, appid, steamAppId, appids, gameName, language, sound, position }
---@return string JSON
function overlay_install(payload)
    local request = decode_payload(payload)
    if type(request) ~= "table" then
        return json.encode({ ok = false, reason = "invalid-request" })
    end
    local exe_path, exe_dir, load_dir, reason = overlay_target(request)
    if not exe_dir then
        return json.encode({ ok = false, reason = reason })
    end

    -- One load_dlls answer drives the loader choice, the GSE overlay edit and
    -- the reported flag; the DLL is large, so read it once.
    local gse = gse_has_load_dlls(exe_dir)
    local loader, loader_reason = overlay_loader_kind(exe_dir, exe_path, gse)
    if loader == "blocked" then
        return json.encode({ ok = false, reason = loader_reason or "loader-unavailable" })
    end

    local source_dir = overlay_source_dir()
    if not source_dir then
        return json.encode({ ok = false, reason = "plugin-overlay-missing" })
    end
    local source_dll = path_join(source_dir, "shortcut_news_overlay.dll")
    if not path_exists(source_dll) then
        return json.encode({ ok = false, reason = "plugin-overlay-missing", path = source_dir })
    end

    if not ensure_directory(load_dir) then
        return json.encode({ ok = false, reason = "mkdir-failed", path = load_dir })
    end

    local destination_dll = path_join(load_dir, "shortcut_news_overlay.dll")
    if not copy_binary_file(source_dll, destination_dll) then
        return json.encode({ ok = false, reason = "copy-failed", path = destination_dll })
    end

    -- 0.9.2: the overlay reads the shared sound from %APPDATA%; delete the
    -- per-game copy a previous version left behind.
    delete_file(path_join(load_dir, "notification.wav"))

    -- RUNE and other emulators have no load_dlls hook. A dxgi.dll next to the
    -- exe is loaded by Windows before the renderer starts and loads the overlay
    -- itself; the emulator's own files are never touched.
    local loader_path = nil
    if loader == "dxgi" then
        loader_path = path_join(exe_dir, "dxgi.dll")
        local source_loader = path_join(source_dir, "dxgi.dll")
        if not copy_binary_file(source_loader, loader_path) then
            return json.encode({ ok = false, reason = "copy-failed", path = loader_path })
        end
    end

    -- The emulator's own schema may sit next to its DLL (Unity
    -- _Data\Plugins\x86_64), not next to the loader. The overlay reads this
    -- path first; the loader's parent stays the fallback.
    local emu_settings = emulator_settings_dir(exe_dir)
    local config = {
        enabled = true,
        exe = path_basename(exe_path),
        language = tostring(request.language or "english"),
        appid = tostring(request.appid or ""),
        steamAppid = tostring(request.steamAppId or ""),
        appids = overlay_app_ids(request),
        gameName = tostring(request.gameName or ""),
        sound = request.sound ~= false,
        volume = tonumber(request.volume) or 0.8,
        position = tostring(request.position or "bottom-right"),
        demo = false,
        schemaPath = path_join(emu_settings, "achievements.json"),
    }
    local config_path = path_join(load_dir, "overlay.json")
    if not write_text(config_path, json.encode(config)) then
        return json.encode({ ok = false, reason = "write-failed", path = config_path })
    end

    -- The emulator's own schema can seed the icon manifest before the game
    -- launches; the panel's API sync only runs when the game page is visited.
    local manifest_ok, manifest_path, manifest_count = write_schema_manifest(
        exe_dir,
        request_appid({ appid = request.steamAppId }),
        load_dir
    )

    local appid = request_appid({ appid = request.appid })
    if not appid then
        appid = data.install_for_path(exe_path, load_dir)
    end
    if appid then
        remember_overlay_install(appid, exe_path, load_dir, config, request.steamAppId)
    end

    -- The old GSE overlay must not appear next to the new one. Only GSE reads
    -- this file: a RUNE or Goldberg folder that happens to carry it stays
    -- untouched. Its steam_settings sits next to its DLL (Unity keeps that in
    -- <Game>_Data\Plugins\x86_64), not always next to the exe. Skip the write
    -- when the value already disables the old overlay, and report a failed edit
    -- instead of claiming success.
    local gse_overlay_disabled = false
    local gse_owned = gse or gse_emulator_dll(exe_dir) ~= nil
    if gse_owned then
        local old_ini = path_join(emu_settings, "configs.overlay.ini")
        if path_exists(old_ini) then
            local original = read_text(old_ini)
            if not original then
                -- An unreadable ini would leave the old GSE overlay enabled while
                -- the install claims success, so report it like a failed edit.
                return json.encode({ ok = false, reason = "write-failed", path = old_ini })
            end
            if ini_get(original, "overlay::general", "enable_experimental_overlay") ~= "0" then
                local updated = ini_set(original, "overlay::general", "enable_experimental_overlay", "0")
                if updated ~= original then
                    if not write_text(old_ini, updated) then
                        return json.encode({ ok = false, reason = "write-failed", path = old_ini })
                    end
                    gse_overlay_disabled = true
                end
            end
        end
    end

    return json.encode({
        ok = true,
        loader = loader,
        loaderPath = loader_path,
        dll = destination_dll,
        config = config_path,
        gseExperimental = gse,
        gseOverlayDisabled = gse_overlay_disabled,
        iconsManifest = manifest_ok and manifest_path or nil,
        iconsCount = manifest_count,
        renderer = overlay_renderer(exe_dir),
    })
end

---Remove the overlay DLL, WAV and config from one game.
---@param payload string JSON { exePath: string }
---@return string JSON
function overlay_remove(payload)
    local request = decode_payload(payload)
    if type(request) ~= "table" then
        return json.encode({ ok = false, reason = "invalid-request" })
    end
    local exe_path, exe_dir, load_dir, reason = overlay_target(request)
    if not load_dir then
        return json.encode({ ok = false, reason = reason })
    end

    -- The plugin data mirror stays: it is the backup a reinstall restores from.
    local install_appid = data.install_for_path(exe_path, load_dir)
    if install_appid then
        data.forget_install(install_appid)
    end

    local loader_removed = false
    local loader_state = overlay_loader_state(exe_dir)
    if loader_state.ours then
        loader_removed = delete_file(loader_state.path)
    end
    delete_file(path_join(load_dir, "shortcut_news_overlay.dll"))
    delete_file(path_join(load_dir, "notification.wav"))
    delete_file(path_join(load_dir, "overlay.json"))
    -- A bulk refresh keeps the downloaded icons: they are per achievement, and
    -- re-downloading them is the expensive part of a reinstall.
    local icons_kept = request.keepIcons == true
    if not icons_kept then
        delete_file(overlay_icons_manifest_path(load_dir))
        local icons_dir = overlay_icons_dir(load_dir)
        if path_exists(icons_dir) and type(fs.list_recursive) == "function" then
            local called, entries = pcall(fs.list_recursive, icons_dir)
            if called and type(entries) == "table" then
                for _, entry in ipairs(entries) do
                    local path = type(entry) == "table" and entry.path or entry
                    if type(path) == "string" and path ~= "" then
                        delete_file(path)
                    end
                end
            end
        end
        if path_exists(icons_dir) and type(fs.remove) == "function" then
            pcall(fs.remove, icons_dir)
        end
    end
    return json.encode({ ok = true, loaderRemoved = loader_removed, iconsKept = icons_kept })
end

---Ask a running overlay to show a test toast by flipping demo=true in its config.
---@param payload string JSON { exePath: string }
---@return string JSON
function overlay_test(payload)
    local request = decode_payload(payload)
    if type(request) ~= "table" then
        return json.encode({ ok = false, reason = "invalid-request" })
    end
    local _, _, load_dir, reason = overlay_target(request)
    if not load_dir then
        return json.encode({ ok = false, reason = reason })
    end
    local config_path = path_join(load_dir, "overlay.json")
    if not path_exists(config_path) then
        return json.encode({ ok = false, reason = "not-installed" })
    end
    local contents = read_text(config_path)
    if not contents then
        return json.encode({ ok = false, reason = "read-failed" })
    end
    local decoded_ok, config = pcall(json.decode, contents)
    if not decoded_ok or type(config) ~= "table" then
        return json.encode({ ok = false, reason = "invalid-config" })
    end
    -- Bump a sequence instead of leaving a flag behind: the overlay consumes a
    -- rising value, so Test can be repeated and never replays on the next launch.
    config.testSeq = (tonumber(config.testSeq) or 0) + 1
    config.demo = false
    if not write_text(config_path, json.encode(config)) then
        return json.encode({ ok = false, reason = "write-failed" })
    end
    return json.encode({ ok = true })
end

---Copy old emulator saves into the Goldberg store before the game runs.
---@param payload string JSON { exePath, steamAppId, from }
---@return string JSON
function overlay_migrate_saves(payload)
    local request = decode_payload(payload)
    if type(request) ~= "table" then
        return json.encode({ ok = false, reason = "invalid-request" })
    end
    local exe_path = request_path(request.exePath)
    if not exe_path or not path_exists(exe_path) then
        return json.encode({ ok = false, reason = "exe-missing" })
    end
    local steam_appid = request_appid({ appid = request.steamAppId })
    if not steam_appid then
        return json.encode({ ok = false, reason = "invalid-appid" })
    end
    -- Copying into the Goldberg store only helps when Goldberg is the emulator
    -- the game actually runs. A RUNE game ignores that store (its profile and
    -- SteamID live in the RUNE save), so the migration would silently do nothing.
    local emulator = emulator_info(path_dirname(exe_path))
    if emulator.kind == "rune" or emulator.kind == "codex" then
        return json.encode({ ok = false, reason = "emulator-not-goldberg", emulator = emulator.kind })
    end
    local called, result = pcall(emulators.migrate_saves, steam_appid, tostring(request.from or ""), "goldberg")
    if not called or type(result) ~= "table" then
        return json.encode({ ok = false, reason = "migrate-failed" })
    end
    return json.encode(result)
end

---Merge the old emulator's unlocked achievements into the Goldberg store.
---@param payload string JSON { exePath, steamAppId, from }
---@return string JSON
function overlay_migrate_achievements(payload)
    local request = decode_payload(payload)
    if type(request) ~= "table" then
        return json.encode({ ok = false, reason = "invalid-request" })
    end
    local exe_path = request_path(request.exePath)
    if not exe_path or not path_exists(exe_path) then
        return json.encode({ ok = false, reason = "exe-missing" })
    end
    local steam_appid = request_appid({ appid = request.steamAppId })
    if not steam_appid then
        return json.encode({ ok = false, reason = "invalid-appid" })
    end
    local emulator = emulator_info(path_dirname(exe_path))
    if emulator.kind == "rune" or emulator.kind == "codex" then
        return json.encode({ ok = false, reason = "emulator-not-goldberg", emulator = emulator.kind })
    end
    local called, result = pcall(
        emulators.migrate_achievements,
        steam_appid,
        tostring(request.from or ""),
        "goldberg"
    )
    if not called or type(result) ~= "table" then
        return json.encode({ ok = false, reason = "migrate-failed" })
    end
    -- The panel re-reads the stores right after a successful merge; drop the
    -- store cache so the Goldberg store wins immediately.
    pcall(emulators.clear_cache)
    return json.encode(result)
end

---The 0.9.1 mirror cleanup is a one-time migration: both prunes walk the whole
---data root, so run them once per backend session instead of on every panel
---call. A missing %APPDATA% does not consume the one shot.
local cleanup_done = false
local function cleanup_once()
    if cleanup_done then
        return
    end
    if not data.root() then
        return
    end
    cleanup_done = true
    data.prune_mirrors()
    data.prune_games()
end

---The sound library: what is in %APPDATA%\shcut-news\sounds, which one is
---selected and the folder path for the settings panel. Seeding and the 0.9.1
---upload migration run before the listing.
---@param payload string|nil JSON {}
---@return string JSON { ok, dir, selected, sounds }
local function sound_list_body(payload)
    local request = optional_payload(payload)
    if not request then
        return json.encode({ ok = false, reason = "invalid-request" })
    end
    local root = data.root()
    if not root then
        return json.encode({ ok = false, reason = "no-appdata" })
    end

    -- A user who only opens the sound settings still gets the one-time 0.9.1
    -- mirror cleanup; cleanup_once runs it once per backend session.
    cleanup_once()

    local source = overlay_source_dir()
    local source_sounds = source and path_join(source, "sounds") or nil
    data.seed_sounds(source_sounds)
    return json.encode({
        ok = true,
        dir = data.sounds_dir() or "",
        selected = data.sound_selected(),
        sounds = data.list_sounds(),
    })
end

---Select one WAV from the library.
---@param payload string JSON { name }
---@return string JSON { ok, selected } or { ok=false, reason }
local function sound_select_body(payload)
    local request = decode_payload(payload)
    if type(request) ~= "table" or type(request.name) ~= "string" then
        return json.encode({ ok = false, reason = "invalid-request" })
    end
    local root = data.root()
    if not root then
        return json.encode({ ok = false, reason = "no-appdata" })
    end

    local selected, reason = data.select_sound(request.name)
    if not selected then
        return json.encode({ ok = false, reason = reason or "write-failed" })
    end
    return json.encode({ ok = true, selected = selected })
end

---One WAV as base64 for the client toast preview: the requested name, the
---selection, or default.wav. Empty strings when the library has no sound.
---@param payload string|nil JSON { name? }
---@return string JSON { ok, name, bytes, data }
local function sound_get_body(payload)
    local request = optional_payload(payload)
    if not request then
        return json.encode({ ok = false, reason = "invalid-request" })
    end
    if request.name ~= nil and type(request.name) ~= "string" then
        return json.encode({ ok = false, reason = "invalid-request" })
    end
    local root = data.root()
    if not root then
        return json.encode({ ok = false, reason = "no-appdata" })
    end

    -- Seeding on playback too: the client toast may run before the settings
    -- panel ever opened, and a fresh install should still have default.wav.
    local source = overlay_source_dir()
    data.seed_sounds(source and path_join(source, "sounds") or nil)

    local name = data.resolve_sound(request.name)
    if not name then
        return json.encode({ ok = true, name = "", bytes = 0, data = "" })
    end
    local raw = data.read_binary(path_join(data.sounds_dir(), name))
    if type(raw) ~= "string" then
        return json.encode({ ok = true, name = "", bytes = 0, data = "" })
    end
    return json.encode({
        ok = true,
        name = name,
        bytes = #raw,
        data = base64.encode(raw) or "",
    })
end

---Rewrite sound in every installed overlay.json, leaving every other field.
---@param payload string JSON { sound = boolean }
---@return string JSON { ok, updated }
local function overlay_refresh_body(payload)
    local request = decode_payload(payload)
    if type(request) ~= "table" or type(request.sound) ~= "boolean" then
        return json.encode({ ok = false, reason = "invalid-request" })
    end
    local root = data.root()
    if not root then
        return json.encode({ ok = false, reason = "no-appdata" })
    end

    data.prune_installs()
    local updated = 0
    for _, item in ipairs(live_install_entries()) do
        local load_dir = type(item.entry) == "table" and item.entry.loadDir or nil
        if type(load_dir) == "string" and load_dir ~= "" then
            local config_path = path_join(load_dir, "overlay.json")
            local config = data.read_json(config_path)
            if type(config) == "table" then
                config.sound = request.sound
                if data.write_json(config_path, config) then
                    updated = updated + 1
                end
            end
        end
    end
    return json.encode({ ok = true, updated = updated })
end

---What the plugin data folder holds.
---@param payload string|nil JSON {}
---@return string JSON { ok, root, games, total }
local function data_status_body(payload)
    local request = optional_payload(payload)
    if not request then
        return json.encode({ ok = false, reason = "invalid-request" })
    end
    local root = data.root()
    if not root then
        return json.encode({ ok = false, reason = "no-appdata" })
    end

    -- One-time cleanup of the 0.9.1 mirrors and the folders they leave behind;
    -- cleanup_once runs it once per backend session.
    cleanup_once()

    local games = data.games()
    local total = 0
    for _, game in ipairs(games) do
        total = total + game.bytes
    end
    return json.encode({ ok = true, root = root, games = games, total = total })
end

---Delete one game's mirror, or every game mirror. Sound and installs stay.
---@param payload string|nil JSON { appid? }
---@return string JSON { ok, removed, bytes }
local function data_clear_body(payload)
    local request = optional_payload(payload)
    if not request then
        return json.encode({ ok = false, reason = "invalid-request" })
    end
    local root = data.root()
    if not root then
        return json.encode({ ok = false, reason = "no-appdata" })
    end

    local removed = 0
    local bytes = 0
    if request.appid ~= nil then
        local appid = request_appid({ appid = request.appid })
        if not appid then
            return json.encode({ ok = false, reason = "invalid-appid" })
        end
        removed, bytes = data.clear_game(appid)
    else
        for _, appid in ipairs(data.game_ids()) do
            local game_removed, game_bytes = data.clear_game(appid)
            removed = removed + game_removed
            bytes = bytes + game_bytes
        end
    end
    return json.encode({ ok = true, removed = removed, bytes = bytes })
end

---Write the plugin's earned-map copy back into the emulator store.
---@param payload string JSON { appid, steamAppId? }
---@return string JSON { ok, entries, path, backup } or { ok=false, reason }
local function data_restore_body(payload)
    local request = decode_payload(payload)
    if type(request) ~= "table" then
        return json.encode({ ok = false, reason = "invalid-request" })
    end
    local appid = request_appid({ appid = request.appid })
    if not appid then
        return json.encode({ ok = false, reason = "invalid-appid" })
    end
    local steam_appid = request_appid({ appid = request.steamAppId })

    local key = data.find_game(appid, steam_appid)
    if not key then
        return json.encode({ ok = false, reason = "no-copy" })
    end
    local dir = data.game_dir(key)
    local copy = dir and data.read_json(path_join(dir, "achievements.json")) or nil
    if type(copy) ~= "table" then
        return json.encode({ ok = false, reason = "no-copy" })
    end

    -- The store is only writable when the game still runs GSE or Goldberg.
    local installs = data.installs()
    local install = installs[appid] or installs[key]
    local exe_path = type(install) == "table" and install.exePath or nil
    local exe_dir = type(exe_path) == "string" and path_dirname(exe_path) or nil
    local emulator = emulator_info(exe_dir, nil, appid, steam_appid)
    if emulator.kind ~= "gse" and emulator.kind ~= "goldberg" then
        return json.encode({ ok = false, reason = "not-goldberg", emulator = emulator.kind })
    end

    -- The store is keyed by the AppID the game passes to SteamAPI: the value in
    -- steam_appid.txt when the repack writes one, otherwise the shortcut AppID.
    -- An existing store still wins, but the fallback must not create the other.
    local declared = declared_store_appid(exe_dir)
    local ordered = { key }
    if steam_appid and steam_appid ~= key then
        if declared and declared == tostring(steam_appid) then
            table.insert(ordered, 1, steam_appid)
        else
            ordered[#ordered + 1] = steam_appid
        end
    end
    local target_path = nil
    for _, candidate in ipairs(ordered) do
        local path = emulators.achievements_path(emulator.kind, candidate)
        if path and path_exists(path) then
            target_path = path
            break
        end
    end
    if not target_path then
        target_path = emulators.achievements_path(emulator.kind, ordered[1])
    end
    if not target_path then
        return json.encode({ ok = false, reason = "write-failed" })
    end
    local parent = path_dirname(target_path)
    if parent then
        ensure_directory(parent)
    end

    local existing_text = read_text(target_path)
    local existing = nil
    if existing_text and existing_text ~= "" then
        local decoded_ok, decoded = pcall(json.decode, existing_text)
        if decoded_ok and type(decoded) == "table" then
            existing = decoded
        end
    end
    local merged, migrated = emulators.merge_earned(existing, copy)
    if migrated == 0 then
        return json.encode({ ok = true, entries = 0, path = target_path, backup = "" })
    end

    local backup = ""
    if existing_text and existing_text ~= "" then
        backup = target_path .. ".bak-" .. tostring(os.time())
        if not copy_binary_file(target_path, backup) then
            return json.encode({ ok = false, reason = "write-failed" })
        end
    end
    if not emulators.write_earned(target_path, merged) then
        return json.encode({ ok = false, reason = "write-failed" })
    end
    -- The panel polls the stores through the cache; drop it so the next read
    -- returns the restored store instead of the pre-restore value.
    pcall(emulators.clear_cache)
    return json.encode({ ok = true, entries = migrated, path = target_path, backup = backup })
end

---The stored version for one shortcut. Empty values when nothing is stored.
---@param payload string JSON { appid }
---@return string JSON { ok, appid, label, buildId, checkedAt, notifiedBuild }
local function version_get_body(payload)
    local request = decode_payload(payload)
    if type(request) ~= "table" then
        return json.encode({ ok = false, reason = "invalid-request" })
    end
    local appid = request_appid({ appid = request.appid })
    if not appid then
        return json.encode({ ok = false, reason = "invalid-appid" })
    end
    local root = data.root()
    if not root then
        return json.encode({ ok = false, reason = "no-appdata" })
    end

    local record = data.version(appid) or {
        label = "",
        buildId = "",
        checkedAt = 0,
        notifiedBuild = "",
    }
    return json.encode({
        ok = true,
        appid = tonumber(appid) or 0,
        label = record.label,
        buildId = record.buildId,
        checkedAt = record.checkedAt,
        notifiedBuild = record.notifiedBuild,
    })
end

---Merge a manually entered version into the plugin data folder. Only the
---fields present in the payload are changed.
---@param payload string JSON { appid, label?, buildId?, checkedAt?, notifiedBuild? }
---@return string JSON { ok, appid, label, buildId, checkedAt, notifiedBuild } or { ok=false, reason }
local function version_set_body(payload)
    local request = decode_payload(payload)
    if type(request) ~= "table" then
        return json.encode({ ok = false, reason = "invalid-request" })
    end
    local appid = request_appid({ appid = request.appid })
    if not appid then
        return json.encode({ ok = false, reason = "invalid-appid" })
    end
    local root = data.root()
    if not root then
        return json.encode({ ok = false, reason = "no-appdata" })
    end

    local values = data.version_fields({
        label = request.label,
        buildId = request.buildId,
        checkedAt = request.checkedAt,
        notifiedBuild = request.notifiedBuild,
    })
    if not values then
        return json.encode({ ok = false, reason = "invalid-request" })
    end

    local record = data.save_version(appid, values)
    if not record then
        return json.encode({ ok = false, reason = "write-failed" })
    end
    return json.encode({
        ok = true,
        appid = tonumber(appid) or 0,
        label = record.label,
        buildId = record.buildId,
        checkedAt = record.checkedAt,
        notifiedBuild = record.notifiedBuild,
    })
end

---Every shortcut that has a stored version.
---@param payload string|nil JSON {}
---@return string JSON { ok, versions } or { ok=false, reason }
local function version_list_body(payload)
    local request = optional_payload(payload)
    if not request then
        return json.encode({ ok = false, reason = "invalid-request" })
    end
    local root = data.root()
    if not root then
        return json.encode({ ok = false, reason = "no-appdata" })
    end
    return json.encode({ ok = true, versions = data.versions() })
end

---@param payload string|nil
---@return string
function sound_list(payload)
    return safe_call("sound_list", sound_list_body, payload)
end

---@param payload string|nil
---@return string
function sound_select(payload)
    return safe_call("sound_select", sound_select_body, payload)
end

---@param payload string|nil
---@return string
function sound_get(payload)
    return safe_call("sound_get", sound_get_body, payload)
end

---@param payload string|nil
---@return string
function overlay_refresh(payload)
    return safe_call("overlay_refresh", overlay_refresh_body, payload)
end

---@param payload string|nil
---@return string
function data_status(payload)
    return safe_call("data_status", data_status_body, payload)
end

---@param payload string|nil
---@return string
function data_clear(payload)
    return safe_call("data_clear", data_clear_body, payload)
end

---@param payload string|nil
---@return string
function data_restore(payload)
    return safe_call("data_restore", data_restore_body, payload)
end

---@param payload string|nil
---@return string
function version_get(payload)
    return safe_call("version_get", version_get_body, payload)
end

---@param payload string|nil
---@return string
function version_set(payload)
    return safe_call("version_set", version_set_body, payload)
end

---@param payload string|nil
---@return string
function version_list(payload)
    return safe_call("version_list", version_list_body, payload)
end

---Drop every cached HTTP and emulator response. Returns the HTTP entries removed.
---@return number
local function cache_clear_body()
    local called, cleared = pcall(steam.clear_cache)
    if not called then
        logger:error("[shortcut-news] cache_clear failed: " .. redact(cleared))
    end

    local emulators_ok, emulators_cleared = pcall(emulators.clear_cache)
    if not emulators_ok then
        logger:error("[shortcut-news] cache_clear failed for emulator stores: " .. redact(emulators_cleared))
    end

    return tonumber(cleared) or 0
end

---Clear the HTTP and emulator caches. A global function on purpose: Millennium
---registers the backend's globals as callables; an entry that only lives in the
---returned table is not reachable ("function not found: cache_clear").
function cache_clear()
    return safe_count("cache_clear", cache_clear_body)
end

---VDF tokens: quoted strings, `{` and `}`. A UTF-8 BOM and `//` comment lines
---are skipped so a stray brace inside a comment cannot bend the block tree.
---@param contents string
---@return table[] { kind = "string"|"open"|"close", value = string|nil }
local function tokenize_vdf(contents)
    local tokens = {}
    local position = 1
    local length = #contents
    if string.sub(contents, 1, 3) == "\239\187\191" then
        position = 4
    end

    while position <= length do
        local char = string.sub(contents, position, position)
        if char == "{" then
            tokens[#tokens + 1] = { kind = "open" }
            position = position + 1
        elseif char == "}" then
            tokens[#tokens + 1] = { kind = "close" }
            position = position + 1
        elseif char == '"' then
            local closing = string.find(contents, '"', position + 1, true)
            if not closing then
                break
            end
            tokens[#tokens + 1] = { kind = "string", value = string.sub(contents, position + 1, closing - 1) }
            position = closing + 1
        elseif char == "/" and string.sub(contents, position + 1, position + 1) == "/" then
            local newline = string.find(contents, "\n", position, true)
            position = newline and (newline + 1) or (length + 1)
        else
            position = position + 1
        end
    end

    return tokens
end

---SteamID64 of the account Steam is currently logged in with, or nil when no
---account block proves that it is the current one.
---A numeric account line alone is not proof: picking the last block (or a
---userdata folder) would report another account on a multi-account machine and
---fetch its achievements as if they were the user's.
---@param steam_path string
---@return string|nil
---The signed-in Steam account. `MostRecent "1"` is the canonical marker, but
---newer clients can omit the whole field from a valid loginusers.vdf. Fall back
---to the only account, then the newest timestamp, then AutoLogin.
---@param steam_path string|nil
---@return string|nil
local function most_recent_steamid(steam_path)
    if type(steam_path) ~= "string" or steam_path == "" then
        return nil
    end

    local joined = fs.join(steam_path, "config", "loginusers.vdf")
    local contents = read_text(joined)
    if not contents then
        return nil
    end

    local tokens = tokenize_vdf(contents)
    local accounts = {}
    local current = nil
    local pending = nil
    local depth = 0
    for index = 1, #tokens do
        local token = tokens[index]
        if token.kind == "string" then
            if current == nil then
                if #token.value >= 5 and string.match(token.value, "^%d+$") then
                    pending = token.value
                end
            else
                local next_token = tokens[index + 1]
                if next_token and next_token.kind == "string" then
                    if token.value == "MostRecent" then
                        current.most_recent = next_token.value == "1"
                    elseif token.value == "AutoLogin" then
                        current.auto_login = next_token.value == "1"
                    elseif token.value == "timestamp" then
                        current.timestamp = tonumber(next_token.value) or 0
                    end
                end
            end
        elseif token.kind == "open" then
            depth = depth + 1
            if depth == 2 and pending then
                current = { steamid = pending, most_recent = false, auto_login = false, timestamp = 0 }
                accounts[#accounts + 1] = current
            end
            pending = nil
        else
            if depth == 2 then
                current = nil
            end
            depth = math.max(0, depth - 1)
        end
    end

    for _, account in ipairs(accounts) do
        if account.most_recent then
            return account.steamid
        end
    end
    if #accounts == 1 then
        return accounts[1].steamid
    end
    local newest = nil
    for _, account in ipairs(accounts) do
        if account.timestamp > 0 and (newest == nil or account.timestamp > newest.timestamp) then
            newest = account
        end
    end
    if newest then
        return newest.steamid
    end
    for _, account in ipairs(accounts) do
        if account.auto_login then
            return account.steamid
        end
    end
    return nil
end

---The conventional <steam>/userdata folder. Its listing order is unspecified,
---so it is only reported as a path and never used to guess the account.
---@param steam_path string
---@return string|nil
local function userdata_folder(steam_path)
    if type(steam_path) ~= "string" or steam_path == "" then
        return nil
    end
    local joined = fs.join(steam_path, "userdata")
    if type(joined) ~= "string" or joined == "" then
        return nil
    end
    return joined
end

---Account and path information the frontend needs.
---An unknown account stays unknown: `steamid64` is "" and `steamid_known` is
---false, so the UI never shows achievements or owned games fetched for a
---different account. No secret is logged here.
---@return table
local function build_context()
    local steam_path = nil
    local called, path = pcall(millennium.steam_path)
    if not called then
        logger:error("[shortcut-news] get_context could not read the Steam path: " .. redact(path))
    end
    if called and type(path) == "string" and path ~= "" then
        steam_path = path
    end

    if not steam_path then
        logger:info("[shortcut-news] get_context: Steam path is not available")
        return {
            steamid64 = "",
            steamid_known = false,
            steam_path = "",
            userdata_path = "",
        }
    end

    local steamid = most_recent_steamid(steam_path)
    if not steamid then
        logger:info("[shortcut-news] get_context: loginusers.vdf has no usable account block; steamid64 is unknown")
    end

    return {
        steamid64 = steamid or "",
        steamid_known = steamid ~= nil,
        steam_path = steam_path,
        userdata_path = userdata_folder(steam_path) or "",
    }
end

---@return string JSON
function get_context()
    local called, context = pcall(build_context)
    if not called or type(context) ~= "table" then
        logger:error("[shortcut-news] get_context failed: " .. redact(called and context or "no table"))
        return json.encode({
            steamid64 = "",
            steamid_known = false,
            steam_path = "",
            userdata_path = "",
        })
    end
    local encoded_ok, encoded = pcall(json.encode, context)
    if not encoded_ok or type(encoded) ~= "string" then
        logger:error("[shortcut-news] get_context could not encode its answer: " .. redact(encoded))
        return '{"steamid64":"","steamid_known":false,"steam_path":"","userdata_path":""}'
    end
    return encoded
end

local function on_frontend_loaded()
    logger:info("Shortcut News: frontend loaded")
end

local function on_load()
    logger:info("Shortcut News: backend loaded")
    local called, problem = pcall(millennium.ready)
    if not called then
        logger:error("[shortcut-news] millennium.ready failed: " .. redact(problem))
    end
end

local function on_unload()
    logger:info("Shortcut News: backend unloaded")
end

---Every frontend callable is guarded: a raise becomes a JSON answer (or 0 for
---cache_clear), never an exception in Millennium's bridge. The three lifecycle
---entries are Millennium hooks, not frontend callables.
return {
    log_frontend = wrap_callable("log_frontend", log_frontend),
    api_get = wrap_callable("api_get", api_get),
    cache_clear = cache_clear,
    read_emulator_achievements = wrap_callable("read_emulator_achievements", read_emulator_achievements),
    emulator_stamp = wrap_callable("emulator_stamp", emulator_stamp),
    emulator_probe = wrap_callable("emulator_probe", emulator_probe),
    emulator_write_schema = wrap_callable("emulator_write_schema", emulator_write_schema),
    read_local_schema = wrap_callable("read_local_schema", read_local_schema),
    overlay_status = wrap_callable("overlay_status", overlay_status),
    overlay_install = wrap_callable("overlay_install", overlay_install),
    overlay_remove = wrap_callable("overlay_remove", overlay_remove),
    overlay_test = wrap_callable("overlay_test", overlay_test),
    overlay_icons = wrap_callable("overlay_icons", overlay_icons),
    overlay_store_icons = wrap_callable("overlay_store_icons", overlay_store_icons),
    overlay_migrate_saves = wrap_callable("overlay_migrate_saves", overlay_migrate_saves),
    overlay_migrate_achievements = wrap_callable("overlay_migrate_achievements", overlay_migrate_achievements),
    overlay_refresh = overlay_refresh,
    sound_list = sound_list,
    sound_select = sound_select,
    sound_get = sound_get,
    data_status = data_status,
    data_clear = data_clear,
    data_restore = data_restore,
    version_get = version_get,
    version_set = version_set,
    version_list = version_list,
    get_context = get_context,
    on_frontend_loaded = on_frontend_loaded,
    on_load = on_load,
    on_unload = on_unload,
}
