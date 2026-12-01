local logger = require("logger")
local millennium = require("millennium")
local fs = require("fs")
local json = require("json")

local steam = require("steam")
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

local SECRET_NAMES = { "key", "access_token", "token" }

---Remove secret values from anything that reaches the plugin log.
---Covers query strings (key=..., access_token=...) and key/value or JSON
---forms ("token": "...").
---@param value any
---@return string
local function redact(value)
    local text = tostring(value or "")
    for _, name in ipairs(SECRET_NAMES) do
        text = string.gsub(text, "([?&]" .. name .. "=)[^&%s\"']*", "%1REDACTED")
        text = string.gsub(text, "(%f[%w]" .. name .. "\"?%s*[:=]%s*\"?)[^&%s\",}]*", "%1REDACTED")
    end
    return text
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
function read_emulator_achievements(request)
    local appid = request_appid(request)

    if not appid then
        logger:error("[shortcut-news] read_emulator_achievements rejected an invalid appid")
        return json.encode({ source = "", entries = 0, earned = {}, sources = {} })
    end

    local called, response = pcall(emulators.read, appid)
    if not called or type(response) ~= "table" then
        logger:error("[shortcut-news] read_emulator_achievements failed")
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
        logger:error("[shortcut-news] emulator_stamp failed")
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

---Read one value from an INI text without external parsers.
---@param contents string
---@param section string
---@param key string
---@return string|nil
local function ini_get(contents, section, key)
    contents = string.gsub(contents, "^\239\187\191", "")
    local target = "[" .. section .. "]"
    local in_section = false
    for line in string.gmatch(contents .. "\n", "([^\n]*)\n") do
        local trimmed = string.gsub(line, "^%s*(.-)%s*$", "%1")
        if string.sub(trimmed, 1, 1) == "[" and string.sub(trimmed, -1) == "]" then
            in_section = (trimmed == target)
        elseif in_section then
            local name, value = string.match(trimmed, "^([^=]+)=(.*)$")
            if name then
                name = string.gsub(name, "%s+$", "")
                if string.lower(name) == string.lower(key) then
                    return string.gsub(value, "^%s*(.-)%s*$", "%1")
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

    local target = "[" .. section .. "]"
    local in_section = false
    local section_index = nil
    local key_index = nil
    for index, line in ipairs(lines) do
        local trimmed = string.gsub(line, "^%s*(.-)%s*$", "%1")
        if string.sub(trimmed, 1, 1) == "[" and string.sub(trimmed, -1) == "]" then
            in_section = (trimmed == target)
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
        if called then
            if value == true then
                return true
            end
            -- Some builds return nothing on success; confirm before claiming it.
            if value == nil and path_exists(path) then
                return true
            end
        end
    end

    local opened, handle = pcall(io.open, path, "wb")
    if not opened or not handle then
        return false
    end
    local wrote = pcall(handle.write, handle, contents)
    pcall(handle.close, handle)
    return wrote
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

    -- Sibling folders, checked without recursing: the game's parent directory
    -- can hold a whole library, so only a handful of candidate folders are
    -- probed. fs.list is used when the client exposes it; the fixed names cover
    -- the known layouts (Unreal Bin\Win64Shared, _storage_, plain bin folders).
    local parent = path_dirname(exe_dir)
    if not parent then
        return nil
    end

    local candidates = { parent }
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

    local fallback = nil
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
                    -- the emulator actually owns; prefer it over a stray copy.
                    if path_exists(path_join(dir, "steam_emu.ini"))
                        or path_exists(path_join(dir, "steam_settings")) then
                        return candidate
                    end
                    if not fallback and name == "steam_api64.dll" then
                        fallback = candidate
                    end
                end
            end
        end
    end
    return fallback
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
        suggested = dll_exists and not schema_exists and evidence,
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
---GetAchievement. Creates only steam_settings/achievements.json and never
---overwrites an existing schema. The plugin data copy (meta.json plus the
---earned map, when the store already has one) is written alongside, never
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
    if path_exists(schema_path) then
        snapshot_schema_game(exe_path, request)
        return json.encode({ ok = true, wrote = false, reason = "exists", path = schema_path, count = #normalized })
    end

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

    local encoded_ok, encoded = pcall(json.encode, normalized)
    if not encoded_ok or type(encoded) ~= "string" then
        return json.encode({ ok = false, reason = "encode-failed" })
    end

    if not write_text(schema_path, encoded) then
        return json.encode({ ok = false, reason = "write-failed", path = schema_path })
    end

    snapshot_schema_game(exe_path, request)
    return json.encode({ ok = true, wrote = true, path = schema_path, count = #normalized })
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

---Copy raw bytes. Used for DLLs, where a UTF-8 round trip is not acceptable.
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
    local data = input:read("*a")
    input:close()
    if type(data) ~= "string" then
        return false
    end
    local output = io.open(destination, "wb")
    if not output then
        return false
    end
    local written = output:write(data)
    output:close()
    return written ~= nil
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

---Copy one file byte for byte: the UTF-8 aware utils layer first (it handles
---non-ASCII paths), then a raw read/write when the round trip changed the size.
local function copy_file(source, destination)
    local data = read_text(source)
    if data then
        if write_text(destination, data) and file_size(destination) == file_size(source) then
            return true
        end
    end
    return copy_binary_file(source, destination)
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
---@return table { kind = string, appid = string, user = string }
local function emulator_info(exe_dir)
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
    if gse_has_load_dlls(exe_dir) then
        info.kind = "gse"
        return info
    end
    if path_exists(path_join(exe_dir, "steam_settings")) then
        info.kind = "goldberg"
    end
    return info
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
---@return string, string|nil
local function overlay_loader_kind(exe_dir, exe_path)
    if gse_has_load_dlls(exe_dir) then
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

---Report whether the in-process overlay is installed for one game.
---@param payload string JSON { exePath: string }
---@return string JSON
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

---Count cached icon files without loading them.
---@param dir string
---@return number
local function count_icon_files(dir)
    if not path_exists(dir) or type(fs.list_recursive) ~= "function" then
        return 0
    end
    local called, entries = pcall(fs.list_recursive, dir)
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

---Where the plugin's bundled notification sound lives.
---@return string|nil
local function bundled_sound_path()
    local source = overlay_source_dir()
    if not source then
        return nil
    end
    return path_join(source, "notification.wav")
end

---The custom sound and its metadata live at the root of the data folder.
---@return string|nil
local function custom_sound_path()
    local root = data.root()
    if not root then
        return nil
    end
    return path_join(root, "sound.wav")
end

---The overlay only needs the container header; the WAV body is opaque.
---@param bytes any
---@return boolean
local function wav_header_ok(bytes)
    return type(bytes) == "string"
        and #bytes >= 12
        and string.sub(bytes, 1, 4) == "RIFF"
        and string.sub(bytes, 9, 12) == "WAVE"
end

local SOUND_NAME_LIMIT = 120
local MAX_SOUND_BYTES = 2 * 1024 * 1024

---Sanitised display name for a custom sound: basename only, no controls.
---@param value any
---@return string|nil
local function normalize_sound_name(value)
    local text = "sound.wav"
    if type(value) == "string" then
        text = string.gsub(value, "^%s*(.-)%s*$", "%1")
    elseif value ~= nil then
        return nil
    end
    if text == "" then
        return "sound.wav"
    end
    local name = string.match(text, "([^\\/]+)$") or text
    if name == "" or name == "." or name == ".." or #name > SOUND_NAME_LIMIT then
        return nil
    end
    if string.find(name, "%c") then
        return nil
    end
    return name
end

---Live installs as a stable list, so the sound copies and refreshes do not
---depend on pairs() order.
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

---Copy one sound file into every live install's load_dlls folder.
---@param source string|nil
---@return number copied
local function push_sound(source)
    if type(source) ~= "string" or not path_exists(source) then
        return 0
    end
    local copied = 0
    for _, item in ipairs(live_install_entries()) do
        local load_dir = type(item.entry) == "table" and item.entry.loadDir or nil
        if type(load_dir) == "string" and load_dir ~= "" then
            if copy_binary_file(source, path_join(load_dir, "notification.wav")) then
                copied = copied + 1
            end
        end
    end
    return copied
end

---Mirror the icon manifest and every cached icon into the plugin data folder.
---@param appid string|nil
---@param load_dir string|nil
local function mirror_icons(appid, load_dir)
    if not appid or type(load_dir) ~= "string" or load_dir == "" then
        return
    end
    local dir = data.game_dir(appid)
    if not dir then
        return
    end

    local manifest = overlay_icons_manifest_path(load_dir)
    if path_exists(manifest) then
        data.copy_file(manifest, path_join(dir, "icons.json"))
    end

    local icons_dir = overlay_icons_dir(load_dir)
    if type(fs.list_recursive) ~= "function" then
        return
    end
    local called, entries = pcall(fs.list_recursive, icons_dir)
    if not called or type(entries) ~= "table" then
        return
    end
    for _, entry in ipairs(entries) do
        local path = type(entry) == "table" and entry.path or entry
        local is_file = type(entry) ~= "table" or entry.is_file ~= false
        if is_file and type(path) == "string" and path ~= "" then
            local name = path_basename(path)
            if name ~= "" then
                data.copy_file(path, path_join(path_join(dir, "icons"), name))
            end
        end
    end
end

---Put the icon manifest and art back when load_dlls lost them.
---@param appid string|nil
---@param load_dir string|nil
local function restore_icons(appid, load_dir)
    if not appid or type(load_dir) ~= "string" or load_dir == "" then
        return
    end
    local dir = data.game_dir(appid)
    if not dir then
        return
    end
    local target = overlay_icons_manifest_path(load_dir)
    local mirror = path_join(dir, "icons.json")
    if path_exists(target) or not path_exists(mirror) then
        return
    end

    local icons_target = overlay_icons_dir(load_dir)
    ensure_directory(icons_target)
    data.copy_file(mirror, target)

    if type(fs.list_recursive) ~= "function" then
        return
    end
    local called, entries = pcall(fs.list_recursive, path_join(dir, "icons"))
    if not called or type(entries) ~= "table" then
        return
    end
    for _, entry in ipairs(entries) do
        local path = type(entry) == "table" and entry.path or entry
        local is_file = type(entry) ~= "table" or entry.is_file ~= false
        if is_file and type(path) == "string" and path ~= "" then
            local name = path_basename(path)
            if name ~= "" then
                data.copy_file(path, path_join(icons_target, name))
            end
        end
    end
end

---Remember the install and mirror its overlay.json and meta.json.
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
    local dir = data.game_dir(appid)
    if not dir then
        return
    end
    data.write_json(path_join(dir, "overlay.json"), config)
    data.update_meta(appid, {
        name = type(config.gameName) == "string" and config.gameName ~= "" and config.gameName or nil,
        steamAppId = steam_appid ~= nil and tostring(steam_appid) or nil,
        updated = os.time(),
    })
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
    local exe_path, _, load_dir, reason = overlay_target(request)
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
                if icon ~= "" or gray ~= "" then
                    local entry = { icon = icon, gray = gray }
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
    if not write_text(manifest_path, json.encode(manifest)) then
        return json.encode({ ok = false, reason = "write-failed", path = manifest_path })
    end

    -- Keep a copy outside the game folder so a reinstall can restore the art.
    local appid = request_appid({ appid = request.appid })
    if not appid then
        appid = data.install_for_path(exe_path, load_dir)
    end
    mirror_icons(appid, load_dir)

    return json.encode({ ok = true, count = count, path = manifest_path })
end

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
    local emulator = emulator_info(exe_dir)
    local loader, loader_reason = overlay_loader_kind(exe_dir, exe_path)
    local loader_state = overlay_loader_state(exe_dir)
    return json.encode({
        ok = true,
        installed = path_exists(dll_path) and path_exists(config_path),
        dllPresent = path_exists(dll_path),
        configPresent = path_exists(config_path),
        gseExperimental = gse_has_load_dlls(exe_dir),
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
            count = count_icon_files(overlay_icons_dir(load_dir)),
            dir = overlay_icons_dir(load_dir),
        },
        saves = overlay_saves(steam_appid, emulator.kind),
        achievements = overlay_achievements(steam_appid),
    })
end

---Install the Rust overlay DLL, its WAV and its per-game config into
---steam_settings/load_dlls, and disable the old GSE overlay so the two do not
---show duplicate notifications.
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

    local loader, loader_reason = overlay_loader_kind(exe_dir, exe_path)
    if loader == "blocked" then
        return json.encode({ ok = false, reason = loader_reason or "loader-unavailable" })
    end

    local source_dir = overlay_source_dir()
    if not source_dir then
        return json.encode({ ok = false, reason = "plugin-overlay-missing" })
    end
    local source_dll = path_join(source_dir, "shortcut_news_overlay.dll")
    local source_wav = path_join(source_dir, "notification.wav")
    if not path_exists(source_dll) or not path_exists(source_wav) then
        return json.encode({ ok = false, reason = "plugin-overlay-missing", path = source_dir })
    end

    if not ensure_directory(load_dir) then
        return json.encode({ ok = false, reason = "mkdir-failed", path = load_dir })
    end

    local destination_dll = path_join(load_dir, "shortcut_news_overlay.dll")
    local destination_wav = path_join(load_dir, "notification.wav")
    if not copy_file(source_dll, destination_dll) then
        return json.encode({ ok = false, reason = "copy-failed", path = destination_dll })
    end

    -- A custom sound is shared by every install; without one the bundled WAV
    -- is copied exactly as before.
    local custom_sound = custom_sound_path()
    local sound_source = source_wav
    local sound_custom = false
    if custom_sound and path_exists(custom_sound) then
        sound_source = custom_sound
        sound_custom = true
    end
    if not copy_binary_file(sound_source, destination_wav) then
        return json.encode({ ok = false, reason = "copy-failed", path = destination_wav })
    end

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
    }
    local config_path = path_join(load_dir, "overlay.json")
    if not write_text(config_path, json.encode(config)) then
        return json.encode({ ok = false, reason = "write-failed", path = config_path })
    end

    local appid = request_appid({ appid = request.appid })
    if not appid then
        appid = data.install_for_path(exe_path, load_dir)
    end
    if appid then
        remember_overlay_install(appid, exe_path, load_dir, config, request.steamAppId)
        restore_icons(appid, load_dir)
    end

    -- The old GSE overlay must not appear next to the new one.
    local old_ini = path_join(path_join(exe_dir, "steam_settings"), "configs.overlay.ini")
    if path_exists(old_ini) then
        local original = read_text(old_ini) or ""
        local updated = ini_set(original, "overlay::general", "enable_experimental_overlay", "0")
        if updated ~= original then
            write_text(old_ini, updated)
        end
    end

    return json.encode({
        ok = true,
        loader = loader,
        loaderPath = loader_path,
        dll = destination_dll,
        config = config_path,
        gseExperimental = gse_has_load_dlls(exe_dir),
        renderer = overlay_renderer(exe_dir),
        soundCustom = sound_custom,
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
    return json.encode({ ok = true, loaderRemoved = loader_removed })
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
    -- 10 s cache so the Goldberg store wins immediately.
    pcall(emulators.clear_cache)
    return json.encode(result)
end

---Status of the custom notification sound and how many installs are live.
---@param payload string|nil JSON {}
---@return string JSON { ok, custom, name, bytes, installs, path }
local function sound_status_body(payload)
    local request = optional_payload(payload)
    if not request then
        return json.encode({ ok = false, reason = "invalid-request" })
    end
    local root = data.root()
    if not root then
        return json.encode({ ok = false, reason = "no-appdata" })
    end

    local wav = path_join(root, "sound.wav")
    local meta = data.read_json(path_join(root, "sound.json")) or {}
    local custom = path_exists(wav)
    local name = ""
    if custom then
        name = type(meta.name) == "string" and meta.name ~= "" and meta.name or "sound.wav"
    end

    data.prune_installs()
    local installs = 0
    for _ in pairs(data.live_installs()) do
        installs = installs + 1
    end
    return json.encode({
        ok = true,
        custom = custom,
        name = name,
        bytes = custom and file_size(wav) or 0,
        installs = installs,
        path = wav,
    })
end

---Store a custom WAV (base64 in the payload) and push it into every install.
---@param payload string JSON { data = string, name = string }
---@return string JSON { ok, custom, name, bytes, installs } or { ok=false, reason }
local function sound_set_body(payload)
    local request = decode_payload(payload)
    if type(request) ~= "table" or type(request.data) ~= "string" then
        return json.encode({ ok = false, reason = "invalid-request" })
    end
    local name = normalize_sound_name(request.name)
    if not name then
        return json.encode({ ok = false, reason = "invalid-request" })
    end
    local root = data.root()
    if not root then
        return json.encode({ ok = false, reason = "no-appdata" })
    end

    -- Validate before decoding the whole body: a 3 MB string must not be
    -- decoded just to learn that it is over the limit.
    local size = base64.decoded_length(request.data)
    if not size then
        return json.encode({ ok = false, reason = "bad-base64" })
    end
    if size > MAX_SOUND_BYTES then
        return json.encode({ ok = false, reason = "too-big" })
    end
    local bytes = base64.decode(request.data)
    if not bytes then
        return json.encode({ ok = false, reason = "bad-base64" })
    end
    if not wav_header_ok(bytes) then
        return json.encode({ ok = false, reason = "not-wav" })
    end

    local wav = path_join(root, "sound.wav")
    if not data.write_binary(wav, bytes) then
        return json.encode({ ok = false, reason = "write-failed" })
    end
    if not data.write_json(path_join(root, "sound.json"), {
        name = name,
        bytes = #bytes,
        updated = os.time(),
    }) then
        return json.encode({ ok = false, reason = "write-failed" })
    end

    return json.encode({
        ok = true,
        custom = true,
        name = name,
        bytes = #bytes,
        installs = push_sound(wav),
    })
end

---Forget the custom sound and put the bundled WAV back into every install.
---@param payload string|nil JSON {}
---@return string JSON { ok, custom=false, installs }
local function sound_reset_body(payload)
    local request = optional_payload(payload)
    if not request then
        return json.encode({ ok = false, reason = "invalid-request" })
    end
    local root = data.root()
    if not root then
        return json.encode({ ok = false, reason = "no-appdata" })
    end

    delete_file(path_join(root, "sound.wav"))
    delete_file(path_join(root, "sound.json"))
    data.prune_installs()
    return json.encode({
        ok = true,
        custom = false,
        installs = push_sound(bundled_sound_path()),
    })
end

---The effective sound as base64: the custom WAV when present, otherwise the
---bundled overlay/notification.wav. The client toast plays this data, so a
---missing bundled file answers empty strings instead of an error.
---@param payload string|nil JSON {}
---@return string JSON { ok, custom, name, bytes, data }
local function sound_get_body(payload)
    local request = optional_payload(payload)
    if not request then
        return json.encode({ ok = false, reason = "invalid-request" })
    end
    local root = data.root()
    if not root then
        return json.encode({ ok = false, reason = "no-appdata" })
    end

    local wav = path_join(root, "sound.wav")
    local custom = path_exists(wav)
    local name = ""
    local raw = nil
    if custom then
        raw = data.read_binary(wav)
        if type(raw) ~= "string" then
            return json.encode({ ok = false, reason = "read-failed" })
        end
        local meta = data.read_json(path_join(root, "sound.json")) or {}
        name = type(meta.name) == "string" and meta.name ~= "" and meta.name or "sound.wav"
    else
        local bundled = bundled_sound_path()
        if bundled and path_exists(bundled) then
            raw = data.read_binary(bundled)
            if type(raw) ~= "string" then
                raw = nil
            end
        end
    end

    return json.encode({
        ok = true,
        custom = custom,
        name = name,
        bytes = raw and #raw or 0,
        data = raw and (base64.encode(raw) or "") or "",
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
    local emulator = emulator_info(exe_dir)
    if emulator.kind ~= "gse" and emulator.kind ~= "goldberg" then
        return json.encode({ ok = false, reason = "not-goldberg", emulator = emulator.kind })
    end

    -- The game process saw the shortcut AppID; an existing real-AppID store is
    -- still preferred when that is where the progress lives.
    local target_path = nil
    local candidates = { key }
    if steam_appid and steam_appid ~= key then
        candidates[#candidates + 1] = steam_appid
    end
    for _, candidate in ipairs(candidates) do
        local path = emulators.achievements_path(emulator.kind, candidate)
        if path and path_exists(path) then
            target_path = path
            break
        end
    end
    if not target_path then
        target_path = emulators.achievements_path(emulator.kind, key)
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
function sound_status(payload)
    return safe_call("sound_status", sound_status_body, payload)
end

---@param payload string|nil
---@return string
function sound_set(payload)
    return safe_call("sound_set", sound_set_body, payload)
end

---@param payload string|nil
---@return string
function sound_reset(payload)
    return safe_call("sound_reset", sound_reset_body, payload)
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
function cache_clear()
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
    local stack = {}
    local depth = 0
    local pending = nil
    for index = 1, #tokens do
        local token = tokens[index]
        if token.kind == "string" then
            if #token.value >= 5 and string.match(token.value, "^%d+$") then
                pending = token.value
            end
            local next_token = tokens[index + 1]
            if token.value == "MostRecent"
                and next_token
                and next_token.kind == "string"
                and next_token.value == "1"
                and stack[depth]
            then
                return stack[depth]
            end
        elseif token.kind == "open" then
            depth = depth + 1
            stack[depth] = pending
            pending = nil
        else
            stack[depth] = nil
            depth = math.max(0, depth - 1)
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
        logger:info("[shortcut-news] get_context: no account block has MostRecent \"1\"; steamid64 is unknown")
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
    return json.encode(context)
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

return {
    log_frontend = log_frontend,
    api_get = api_get,
    cache_clear = cache_clear,
    read_emulator_achievements = read_emulator_achievements,
    emulator_stamp = emulator_stamp,
    emulator_probe = emulator_probe,
    emulator_write_schema = emulator_write_schema,
    overlay_status = overlay_status,
    overlay_install = overlay_install,
    overlay_remove = overlay_remove,
    overlay_test = overlay_test,
    overlay_icons = overlay_icons,
    overlay_migrate_saves = overlay_migrate_saves,
    overlay_migrate_achievements = overlay_migrate_achievements,
    overlay_refresh = overlay_refresh,
    sound_status = sound_status,
    sound_set = sound_set,
    sound_reset = sound_reset,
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
