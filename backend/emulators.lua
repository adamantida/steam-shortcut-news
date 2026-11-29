---Read-only access to local emulator achievement stores.
---Fixed Windows locations only; no paths or account names leave this module.
local fs = require("fs")
local json = require("json")
local logger = require("logger")

local formats = require("emulator_formats")

local M = {}

---How long one AppID answer is reused before the stores are read again.
local CACHE_TTL = 10

---Store order is also the mtime tie-break:
---gse > goldberg > onlinefix > rune > codex.
local STORES = {
    {
        key = "gse",
        env = "APPDATA",
        segments = { "GSE Saves", "%d", "achievements.json" },
        format = "gse",
    },
    {
        key = "goldberg",
        env = "APPDATA",
        segments = { "Goldberg SteamEmu Saves", "%d", "achievements.json" },
        format = "gse",
    },
    {
        key = "onlinefix",
        env = "PUBLIC",
        segments = { "Documents", "OnlineFix", "%d", "Stats", "Achievements.ini" },
        format = "ini",
        achieved_key = "achieved",
        time_key = "timestamp",
    },
    {
        key = "rune",
        env = "PUBLIC",
        segments = { "Documents", "Steam", "RUNE", "%d", "achievements.ini" },
        format = "ini",
        achieved_key = "achieved",
        time_key = "unlocktime",
    },
    {
        key = "codex",
        env = "PUBLIC",
        segments = { "Documents", "Steam", "CODEX", "%d", "achievements.ini" },
        format = "ini",
        achieved_key = "achieved",
        time_key = "unlocktime",
    },
}

local PRIORITY = { gse = 0, goldberg = 1, onlinefix = 2, rune = 3, codex = 4 }

local cache = {}

local function debug_log(message)
    if logger and type(logger.debug) == "function" then
        pcall(logger.debug, logger, "[shortcut-news] " .. tostring(message))
    end
end

local function trim(text)
    return (string.gsub(text, "^%s*(.-)%s*$", "%1"))
end

---Only positive decimal AppIDs may be looked up; this also blocks path tricks.
---@param appid any
---@return string|nil canonical decimal string
local function normalize_appid(appid)
    if type(appid) == "number" then
        if appid ~= math.floor(appid) or appid <= 0 then
            return nil
        end
        return string.format("%d", appid)
    end
    if type(appid) ~= "string" then
        return nil
    end

    local text = trim(appid)
    if not string.match(text, "^%d+$") then
        return nil
    end
    local number = tonumber(text)
    if not number or number <= 0 then
        return nil
    end
    return string.format("%d", number)
end

local function environment_path(name)
    local called, value = pcall(os.getenv, name)
    if not called or type(value) ~= "string" then
        return nil
    end
    value = string.gsub(value, "[\\/]+$", "")
    if value == "" then
        return nil
    end
    return value
end

---Build one fixed store path from %APPDATA% or %PUBLIC%.
local function store_path(store, appid)
    local root = environment_path(store.env)
    if not root then
        return nil
    end

    local path = root
    for _, segment in ipairs(store.segments) do
        if segment == "%d" then
            segment = appid
        end
        path = path .. "\\" .. segment
    end
    return path
end

local function read_file(path)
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

local function last_write_time(path)
    if type(fs.last_write_time) ~= "function" then
        return 0
    end
    local called, value = pcall(fs.last_write_time, path)
    if not called then
        return 0
    end
    local number = tonumber(value)
    if not number or number < 0 then
        return 0
    end
    return number
end

local function decode_json(contents)
    if type(contents) ~= "string" then
        return nil
    end
    -- Notepad and some emulator versions save a UTF-8 BOM; json.decode rejects it.
    if string.sub(contents, 1, 3) == "\239\187\191" then
        contents = string.sub(contents, 4)
    end
    local called, value = pcall(json.decode, contents)
    if not called or type(value) ~= "table" then
        return nil
    end
    return value
end

---Read and normalize one store. Returns nil when it holds no usable entries.
local function read_store(store, appid)
    local path = store_path(store, appid)
    if not path then
        return nil
    end

    local contents = read_file(path)
    if not contents or contents == "" then
        return nil
    end

    local parsed = nil
    if store.format == "gse" then
        local decoded = decode_json(contents)
        if not decoded then
            debug_log("could not parse " .. store.key .. " data")
            return nil
        end
        parsed = formats.normalize_gse(decoded)
    else
        local sections = formats.parse_ini(contents)
        parsed = formats.normalize_sections(sections, {
            achieved_key = store.achieved_key,
            time_key = store.time_key,
        })
    end

    if not parsed or parsed.entries <= 0 then
        return nil
    end

    return {
        key = store.key,
        entries = parsed.entries,
        earned = parsed.earned,
        mtime = last_write_time(path),
    }
end

local function empty_result()
    return { source = "", entries = 0, earned = {}, sources = {} }
end

local function copy_result(result)
    local earned = {}
    for name, entry in pairs(result.earned or {}) do
        earned[name] = {
            earned = entry.earned == true,
            time = tonumber(entry.time) or 0,
        }
    end

    local sources = {}
    for index, name in ipairs(result.sources or {}) do
        sources[index] = name
    end

    return {
        source = result.source or "",
        entries = result.entries or 0,
        earned = earned,
        sources = sources,
    }
end

local function build(appid)
    local candidates = {}
    for _, store in ipairs(STORES) do
        local called, candidate = pcall(read_store, store, appid)
        if called and candidate then
            candidates[#candidates + 1] = candidate
        elseif not called then
            debug_log("could not read " .. store.key .. " store")
        end
    end

    if #candidates == 0 then
        return empty_result()
    end

    -- Candidates are in priority order, so a strictly newer mtime replaces the
    -- current winner and ties keep the higher-priority store.
    local best = candidates[1]
    for index = 2, #candidates do
        if candidates[index].mtime > best.mtime then
            best = candidates[index]
        end
    end

    local ordered = {}
    for index, candidate in ipairs(candidates) do
        ordered[index] = candidate
    end
    table.sort(ordered, function(left, right)
        if left.mtime ~= right.mtime then
            return left.mtime > right.mtime
        end
        return PRIORITY[left.key] < PRIORITY[right.key]
    end)

    local sources = {}
    for index, candidate in ipairs(ordered) do
        sources[index] = candidate.key
    end

    return {
        source = best.key,
        entries = best.entries,
        earned = best.earned,
        sources = sources,
    }
end

---Fixed store paths for one AppID, without reading or parsing any file.
---@param appid number|string
---@return table[] { key = string, path = string, exists = boolean, mtime = number }
function M.paths(appid)
    local identifier = normalize_appid(appid)
    local result = {}
    if not identifier then
        return result
    end

    for _, store in ipairs(STORES) do
        local path = store_path(store, identifier)
        if path then
            local exists = false
            if type(fs.exists) == "function" then
                local called, value = pcall(fs.exists, path)
                exists = called and value == true
            end
            local mtime = last_write_time(path)
            -- A directory with a write time exists even if fs.exists misses it.
            if not exists and mtime > 0 then
                exists = true
            end
            result[#result + 1] = {
                key = store.key,
                path = path,
                exists = exists,
                mtime = mtime,
            }
        end
    end

    return result
end

---Cheap change detector for the emulator stores: the newest file time and its store.
---Reads no file contents, so it is safe to poll once a minute.
---Never throws: unreadable or missing stores simply produce an empty stamp.
---@param appid number|string
---@return table { mtime = number, source = string, sources = table }
function M.stamp(appid)
    local identifier = normalize_appid(appid)
    if not identifier then
        return { mtime = 0, source = "", sources = {} }
    end

    local candidates = {}
    for _, store in ipairs(STORES) do
        local path = store_path(store, identifier)
        if path then
            local mtime = last_write_time(path)
            if mtime > 0 then
                candidates[#candidates + 1] = { key = store.key, mtime = mtime }
            end
        end
    end

    if #candidates == 0 then
        return { mtime = 0, source = "", sources = {} }
    end

    -- Newest file wins; ties keep the higher-priority store, like M.read.
    table.sort(candidates, function(left, right)
        if left.mtime ~= right.mtime then
            return left.mtime > right.mtime
        end
        return PRIORITY[left.key] < PRIORITY[right.key]
    end)

    local sources = {}
    for index, candidate in ipairs(candidates) do
        sources[index] = candidate.key
    end

    return { mtime = candidates[1].mtime, source = candidates[1].key, sources = sources }
end

---Local emulator progress for one store AppID.
---Never throws: unreadable or malformed stores simply produce no entries.
---@param appid number|string
---@return table { source = string, entries = number, earned = table, sources = table }
function M.read(appid)
    local identifier = normalize_appid(appid)
    if not identifier then
        return empty_result()
    end

    local current = os.time()
    local hit = cache[identifier]
    if hit and hit.expires > current then
        return copy_result(hit.value)
    end

    local called, value = pcall(build, identifier)
    if not called or type(value) ~= "table" then
        debug_log("could not read emulator stores")
        value = empty_result()
    end

    cache[identifier] = { value = value, expires = current + CACHE_TTL }
    return copy_result(value)
end

---Drop every cached AppID answer. Returns the number of entries removed.
---@return number
function M.clear_cache()
    local count = 0
    for _ in pairs(cache) do
        count = count + 1
    end
    cache = {}
    return count
end

return M
