---Read-only access to local emulator achievement stores.
---Fixed Windows locations only; no paths or account names leave this module.
local fs = require("fs")
local json = require("json")
local logger = require("logger")

local formats = require("emulator_formats")

---Millennium's UTF-8-aware helpers (newer builds). Every call is guarded, so an
---older Millennium without a `utils` module still runs on the CRT fallback.
local utils = nil
do
    local called, module = pcall(require, "utils")
    if called and type(module) == "table" then
        utils = module
    end
end

local M = {}

---How long one AppID answer is reused before the stores are read again. The
---panel polls the probe every 15 s, so the TTL has to be longer than that or
---every poll misses the cache and re-reads all five stores.
local CACHE_TTL = 20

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

---Save roots (the `remote` folder) for each emulator family. The overlay only
---needs the Goldberg target, but the panel offers the old RUNE/CODEX/GSE saves
---before the game starts and cannot see them anymore.
local SAVE_STORES = {
    { key = "gse", env = "APPDATA", segments = { "GSE Saves", "%d", "remote" } },
    { key = "goldberg", env = "APPDATA", segments = { "Goldberg SteamEmu Saves", "%d", "remote" } },
    { key = "rune", env = "PUBLIC", segments = { "Documents", "Steam", "RUNE", "%d", "remote" } },
    { key = "codex", env = "PUBLIC", segments = { "Documents", "Steam", "CODEX", "%d", "remote" } },
}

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
        if appid ~= math.floor(appid) or appid <= 0 or appid > 4294967295 then
            return nil
        end
        -- %.0f, not %d: a 32-bit Lua 5.1 build truncates shortcut AppIDs.
        return string.format("%.0f", appid)
    end
    if type(appid) ~= "string" then
        return nil
    end

    local text = trim(appid)
    if not string.match(text, "^%d+$") then
        return nil
    end
    text = string.gsub(text, "^0+", "")
    local number = text ~= "" and tonumber(text) or nil
    if not number or number <= 0 or number > 4294967295 then
        return nil
    end
    return text
end

---Environment value for one variable. `utils.getenv` is UTF-8-aware and is
---preferred; `os.getenv` (ANSI on Windows) keeps old builds working.
---@param name string
---@return string|nil
local function environment_path(name)
    local value = nil
    if utils and type(utils.getenv) == "function" then
        local called, result = pcall(utils.getenv, name)
        if called and type(result) == "string" and result ~= "" then
            value = result
        end
    end
    if not value then
        local called, result = pcall(os.getenv, name)
        if called and type(result) == "string" and result ~= "" then
            value = result
        end
    end
    if type(value) ~= "string" then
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

---Read a whole store file. `utils.read_file` is UTF-8-aware; CRT `io.open`
---is the fallback for old builds and refused paths.
---@param path string
---@return string|nil
local function read_file(path)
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

---File time of one store, or nil when the build cannot tell: no
---`fs.last_write_time`, a thrown error, or a non-positive value. nil means
---"unknown" and must never be reported as 0.
---@param path string
---@return number|nil
local function last_write_time(path)
    if type(path) ~= "string" or path == "" then
        return nil
    end
    if type(fs.last_write_time) ~= "function" then
        return nil
    end
    local called, value = pcall(fs.last_write_time, path)
    if not called then
        return nil
    end
    local number = tonumber(value)
    if not number or number <= 0 then
        return nil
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

---Newest known file wins; ties and unknown file times fall back to the fixed
---store priority. An unknown time is never compared as a number, so a build
---without `fs.last_write_time` keeps a deterministic answer instead of crashing.
---@param left table
---@param right table
---@return boolean
local function candidate_before(left, right)
    local left_known = type(left.mtime) == "number"
    local right_known = type(right.mtime) == "number"
    if left_known and right_known then
        if left.mtime ~= right.mtime then
            return left.mtime > right.mtime
        end
    elseif left_known ~= right_known then
        return left_known
    end
    return PRIORITY[left.key] < PRIORITY[right.key]
end

local function build(appid, preferred)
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

    -- The running emulator's store wins when it has data: a GSE game whose
    -- Goldberg folder happens to be newer must not be read from Goldberg.
    -- Known file times sort next (newest wins); unknown times fall back to the
    -- fixed store priority, so the winner stays deterministic.
    table.sort(candidates, function(left, right)
        if preferred then
            local left_preferred = left.key == preferred and (tonumber(left.entries) or 0) > 0
            local right_preferred = right.key == preferred and (tonumber(right.entries) or 0) > 0
            if left_preferred ~= right_preferred then
                return left_preferred
            end
        end
        return candidate_before(left, right)
    end)

    local best = candidates[1]
    local sources = {}
    for index, candidate in ipairs(candidates) do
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
---`mtime` stays 0 for wire compatibility; `mtimeKnown` says whether the build
---could actually read a file time, so the UI never presents unknown as 0.
---@param appid number|string
---@return table[] { key = string, path = string, exists = boolean, mtime = number, mtimeKnown = boolean }
function M.paths(appid)
    local identifier = normalize_appid(appid)
    local result = {}
    if not identifier then
        return result
    end

    for _, store in ipairs(STORES) do
        local path = store_path(store, identifier)
        if path then
            local mtime = last_write_time(path)
            local exists = mtime ~= nil
            if type(fs.exists) == "function" then
                local called, value = pcall(fs.exists, path)
                if called and value == true then
                    exists = true
                end
            end
            if not exists and type(fs.is_directory) == "function" then
                local called, value = pcall(fs.is_directory, path)
                if called and value == true then
                    exists = true
                end
            end
            result[#result + 1] = {
                key = store.key,
                path = path,
                exists = exists,
                mtime = mtime or 0,
                mtimeKnown = mtime ~= nil,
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
            if mtime then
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
function M.read(appid, preferred)
    local identifier = normalize_appid(appid)
    if not identifier then
        return empty_result()
    end

    local current = os.time()
    local cache_key = identifier .. "|" .. tostring(preferred or "")
    local hit = cache[cache_key]
    if hit and hit.expires > current then
        return copy_result(hit.value)
    end

    local called, value = pcall(build, identifier, preferred)
    if not called or type(value) ~= "table" then
        debug_log("could not read emulator stores")
        value = empty_result()
    end

    cache[cache_key] = { value = value, expires = current + CACHE_TTL }
    return copy_result(value)
end

local function join_path(dir, name)
    local last = string.sub(dir, -1)
    if last == "\\" or last == "/" then
        return dir .. name
    end
    return dir .. "\\" .. name
end

local function dirname(path)
    return string.match(path, "^(.*)[\\/][^\\/]*$")
end

---Every file below `root`, as absolute paths. Missing `fs.list_recursive` (old
---Millennium) simply yields no files instead of failing the whole panel.
local function list_files(root)
    local files = {}
    if type(fs.list_recursive) ~= "function" then
        return files
    end
    local called, entries = pcall(fs.list_recursive, root)
    if not called or type(entries) ~= "table" then
        return files
    end
    for _, entry in ipairs(entries) do
        if type(entry) == "table" and entry.is_file == true and type(entry.path) == "string" then
            files[#files + 1] = entry.path
        end
    end
    return files
end

local function copy_binary(source, destination)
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

local function file_size(path)
    local handle = io.open(path, "rb")
    if not handle then
        return 0
    end
    local length = handle:seek("end") or 0
    handle:close()
    return length
end

---Fixed save roots for one AppID. `files`/`bytes` are read-only hints for the UI.
---@param appid number|string
---@return table[] { key = string, path = string, exists = boolean, files = number, bytes = number }
function M.save_dirs(appid)
    local identifier = normalize_appid(appid)
    local result = {}
    if not identifier then
        return result
    end

    for _, store in ipairs(SAVE_STORES) do
        local path = store_path(store, identifier)
        if path then
            local files = list_files(path)
            local bytes = 0
            for _, file in ipairs(files) do
                bytes = bytes + file_size(file)
            end
            local exists = #files > 0
            if not exists and type(fs.is_directory) == "function" then
                local called, value = pcall(fs.is_directory, path)
                exists = called and value == true
            end
            if not exists and type(fs.exists) == "function" then
                local called, value = pcall(fs.exists, path)
                exists = called and value == true
            end
            result[#result + 1] = {
                key = store.key,
                path = path,
                exists = exists,
                files = #files,
                bytes = bytes,
            }
        end
    end

    return result
end

---Copy every save file from one emulator store into another (default Goldberg).
---Existing target files are backed up next to themselves; the source is never
---deleted. Never throws.
---@param appid number|string
---@param from string one of gse/goldberg/rune/codex
---@param target string|nil default "goldberg"
---@return table { ok = boolean, reason = string|nil, from = string, target = string, copied = number, backups = number, targetPath = string }
function M.migrate_saves(appid, from, target)
    local identifier = normalize_appid(appid)
    if not identifier then
        return { ok = false, reason = "invalid-appid" }
    end

    local source_store = nil
    local target_store = nil
    local wanted_target = target or "goldberg"
    for _, store in ipairs(SAVE_STORES) do
        if store.key == from then
            source_store = store
        end
        if store.key == wanted_target then
            target_store = store
        end
    end
    if not source_store or not target_store then
        return { ok = false, reason = "unknown-store" }
    end
    if source_store.key == target_store.key then
        return { ok = false, reason = "same-store" }
    end

    local source_path = store_path(source_store, identifier)
    local target_path = store_path(target_store, identifier)
    if not source_path or not target_path then
        return { ok = false, reason = "no-path" }
    end

    local files = list_files(source_path)
    if #files == 0 then
        return { ok = false, reason = "no-files", from = source_store.key, target = target_store.key }
    end

    if type(fs.create_directories) == "function" then
        pcall(fs.create_directories, target_path)
    end

    local copied = 0
    local backups = 0
    for _, source_file in ipairs(files) do
        local relative = string.gsub(string.sub(source_file, #source_path + 1), "^[\\/]+", "")
        if relative ~= "" then
            local destination = join_path(target_path, relative)
            local parent = dirname(destination)
            if parent and type(fs.create_directories) == "function" then
                pcall(fs.create_directories, parent)
            end
            if last_write_time(destination) ~= nil then
                if copy_binary(destination, destination .. ".bak-" .. tostring(os.time())) then
                    backups = backups + 1
                end
            end
            if copy_binary(source_file, destination) then
                copied = copied + 1
            end
        end
    end

    return {
        ok = copied > 0,
        reason = copied > 0 and nil or "copy-failed",
        from = source_store.key,
        target = target_store.key,
        copied = copied,
        backups = backups,
        targetPath = target_path,
    }
end

---Merge one earned map into another without losing locked rows. Existing
---entries keep their fields; an earned copy entry always wins and its unlock
---time replaces the old one. Returns the merged map and how many names changed
---from locked or missing to earned.
---@param existing table|nil Goldberg-shaped map (name -> { earned, earned_time })
---@param earned table|nil map from M.read (name -> { earned, time })
---@return table merged, number migrated
function M.merge_earned(existing, earned)
    local merged = {}
    if type(existing) == "table" then
        for name, entry in pairs(existing) do
            if type(name) == "string" and type(entry) == "table" then
                merged[name] = {
                    earned = entry.earned == true,
                    earned_time = tonumber(entry.earned_time or entry.time) or 0,
                }
            end
        end
    end

    local migrated = 0
    if type(earned) == "table" then
        for name, entry in pairs(earned) do
            if type(name) == "string" and type(entry) == "table" and entry.earned == true then
                local current = merged[name]
                if not current or current.earned ~= true then
                    migrated = migrated + 1
                end
                merged[name] = {
                    earned = true,
                    earned_time = tonumber(entry.earned_time or entry.time) or 0,
                }
            end
        end
    end
    return merged, migrated
end

---Replace `path` with the already-written `temporary`. The Windows CRT
---rename refuses to replace an existing file, so the old store is moved aside
---and put back when the swap fails: the player's store is never deleted before
---the new copy is in place.
---@param temporary string
---@param path string
---@return boolean
local function replace_file(temporary, path)
    if os.rename(temporary, path) then
        return true
    end
    -- A missing destination cannot be preserved, but an existing 0-byte store
    -- is a corrupt store and must still be replaced: only "no file at all"
    -- means there is nothing to park as .old.
    local existing = io.open(path, "rb")
    if not existing then
        pcall(os.remove, temporary)
        return false
    end
    existing:close()
    local backup = path .. ".old"
    pcall(os.remove, backup)
    if not os.rename(path, backup) then
        pcall(os.remove, temporary)
        return false
    end
    if os.rename(temporary, path) then
        pcall(os.remove, backup)
        return true
    end
    -- Restore the previous store; keep the temporary when the restore failed.
    if os.rename(backup, path) then
        pcall(os.remove, temporary)
    end
    return false
end

---Write a Goldberg-shaped achievements map. Used by the migration and by
---data_restore; JSON is text, but it is still written as bytes so no UTF-8
---helper can change the payload. The store is written to a temporary next to
---it, size-checked, then swapped in: a failed write leaves the old store
---untouched instead of truncating it.
---@param path string
---@param map table
---@return boolean
function M.write_earned(path, map)
    if type(path) ~= "string" or path == "" or type(map) ~= "table" then
        return false
    end
    local encoded_ok, encoded = pcall(json.encode, map)
    if not encoded_ok or type(encoded) ~= "string" then
        return false
    end
    local temporary = path .. ".tmp"
    -- A stale temporary from an earlier failed attempt must not be mistaken
    -- for the fresh copy.
    pcall(os.remove, temporary)
    local output = io.open(temporary, "wb")
    if not output then
        return false
    end
    local wrote, write_result = pcall(output.write, output, encoded)
    local closed_ok, closed = pcall(output.close, output)
    if not wrote or write_result == nil or not closed_ok or closed ~= true then
        pcall(os.remove, temporary)
        return false
    end
    -- The handle's own results and the file's size both have to prove the
    -- bytes reached the disk before the old store is touched.
    if file_size(temporary) ~= #encoded then
        pcall(os.remove, temporary)
        return false
    end
    return replace_file(temporary, path)
end

---Path of the achievements file for one writable store (gse or goldberg).
---The INI stores are read-only, so they answer nil.
---Fixed path of one store, whatever its format. Read-only helper for callers
---that parse the file themselves (the RUNE/CODEX achievement count).
---@param store_key string
---@param appid any
---@return string|nil
function M.store_path(store_key, appid)
    local identifier = normalize_appid(appid)
    if not identifier then
        return nil
    end
    for _, store in ipairs(STORES) do
        if store.key == store_key then
            return store_path(store, identifier)
        end
    end
    return nil
end

---@param store_key string
---@param appid any
---@return string|nil
function M.achievements_path(store_key, appid)
    local identifier = normalize_appid(appid)
    if not identifier then
        return nil
    end
    for _, store in ipairs(STORES) do
        if store.key == store_key then
            if store.format ~= "gse" then
                return nil
            end
            return store_path(store, identifier)
        end
    end
    return nil
end

---Merge the unlocked entries of one emulator store into another (default
---Goldberg). Existing target entries are kept and backed up; the source file is
---never changed. DD2 uses numeric API names ("1", "2", ...), so the RUNE INI
---keys map straight onto Goldberg's achievements.json keys.
---@param appid number|string
---@param from string one of gse/goldberg/onlinefix/rune/codex
---@param target string|nil default "goldberg"
---@return table { ok = boolean, reason = string|nil, from = string, target = string, migrated = number, targetPath = string, backup = string|nil }
function M.migrate_achievements(appid, from, target)
    local identifier = normalize_appid(appid)
    if not identifier then
        return { ok = false, reason = "invalid-appid" }
    end

    local source_store = nil
    local target_store = nil
    local wanted_target = target or "goldberg"
    for _, store in ipairs(STORES) do
        if store.key == from then
            source_store = store
        end
        if store.key == wanted_target then
            target_store = store
        end
    end
    if not source_store or not target_store then
        return { ok = false, reason = "unknown-store" }
    end
    if source_store.key == target_store.key then
        return { ok = false, reason = "same-store" }
    end

    local source = read_store(source_store, identifier)
    if not source or source.entries == 0 then
        return { ok = false, reason = "no-achievements", from = source_store.key, target = target_store.key }
    end

    local target_path = store_path(target_store, identifier)
    if not target_path then
        return { ok = false, reason = "no-path" }
    end

    local existing = read_file(target_path)
    local decoded = nil
    if existing and existing ~= "" then
        decoded = decode_json(existing)
    end

    local merged, migrated = M.merge_earned(decoded, source.earned)

    if migrated == 0 then
        return {
            ok = true,
            from = source_store.key,
            target = target_store.key,
            migrated = 0,
            targetPath = target_path,
        }
    end

    local backup = nil
    if existing and existing ~= "" then
        backup = target_path .. ".bak-" .. tostring(os.time())
        copy_binary(target_path, backup)
    end

    local parent = dirname(target_path)
    if parent and type(fs.create_directories) == "function" then
        pcall(fs.create_directories, parent)
    end

    if not M.write_earned(target_path, merged) then
        return { ok = false, reason = "write-failed", path = target_path }
    end

    return {
        ok = true,
        from = source_store.key,
        target = target_store.key,
        migrated = migrated,
        targetPath = target_path,
        backup = backup,
    }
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
