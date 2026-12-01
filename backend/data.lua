---The plugin's own data root (#27).
---
---Everything here lives under %APPDATA%\shcut-news and survives a game
---reinstall: the custom notification sound, the installs registry, and a
---per-game mirror of the earned achievements, icon manifest/art and overlay
---config. It is a backup and a display source, never the file an emulator or
---the overlay reads.
---
---All writes stay inside the root. Binary files (WAV, icons) use io.open "wb"
---directly: the UTF-8-aware utils.write_file would corrupt them.

local fs = require("fs")
local json = require("json")

---Millennium's UTF-8-aware helpers (newer builds); guarded like the other
---backend modules so an older build keeps working on the CRT fallback.
local utils = nil
do
    local called, module = pcall(require, "utils")
    if called and type(module) == "table" then
        utils = module
    end
end

local M = {}

local ROOT_NAME = "shcut-news"
local INSTALLS_FILE = "installs.json"
local INSTALLS_VERSION = 1
local VERSION_FILE = "version.json"
-- Every top-level file a game folder may hold. game_files() falls back to this
-- list on builds without fs.list_recursive, so a folder that holds only a
-- stored version is not mistaken for an empty one.
local GAME_FILES = { "meta.json", "achievements.json", "icons.json", "overlay.json", VERSION_FILE }
local VERSION_LABEL_LIMIT = 80
local VERSION_BUILD_LIMIT = 20
local SOUNDS_DIR = "sounds"
local SOUND_FILE = "sound.json"
local DEFAULT_SOUND = "default.wav"

local function trim(text)
    return (string.gsub(text, "^%s*(.-)%s*$", "%1"))
end

---Only positive decimal AppIDs may become path segments.
---@param appid any
---@return string|nil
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

---Environment value, UTF-8-aware utils first, ANSI os.getenv second.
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

local function path_join(dir, name)
    local last = string.sub(dir, -1)
    if last == "\\" or last == "/" then
        return dir .. name
    end
    return dir .. "\\" .. name
end

local function path_dirname(path)
    if type(path) ~= "string" then
        return nil
    end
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

local function is_directory(path)
    if type(path) ~= "string" or path == "" then
        return false
    end
    if type(fs.is_directory) == "function" then
        local called, value = pcall(fs.is_directory, path)
        if called and value == true then
            return true
        end
    end
    return false
end

---Create a directory and every missing parent. Returns true when it exists.
local function ensure_directory(path)
    if type(path) ~= "string" or path == "" then
        return false
    end
    if is_directory(path) then
        return true
    end
    if type(fs.create_directories) == "function" then
        local called, value = pcall(fs.create_directories, path)
        if called and value ~= false and is_directory(path) then
            return true
        end
    end
    if type(fs.create_directory) == "function" then
        local called, value = pcall(fs.create_directory, path)
        if called and value ~= false and is_directory(path) then
            return true
        end
    end
    return is_directory(path)
end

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

---Remove an empty directory. The CRT os.remove cannot do this on Windows;
---fs.remove can, so try it first.
local function delete_directory(path)
    if not is_directory(path) then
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

---Replace `path` with the already-written `temporary`. On POSIX os.rename
---is atomic; the Windows CRT refuses to replace an existing file. The fallback
---moves the old file aside instead of deleting it, so the previous copy is
---never lost: a failed second rename restores it and only then drops the
---temporary.
local function replace_file(temporary, path)
    if os.rename(temporary, path) then
        return true
    end
    if not path_exists(path) then
        -- Nothing to preserve; retrying would only repeat the same failure.
        pcall(os.remove, temporary)
        return false
    end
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
    -- Restore the previous file; keep the temporary when the restore failed.
    if os.rename(backup, path) then
        pcall(os.remove, temporary)
    end
    return false
end

local function list_recursive(root)
    if type(fs.list_recursive) ~= "function" then
        return nil
    end
    local called, entries = pcall(fs.list_recursive, root)
    if not called or type(entries) ~= "table" then
        return nil
    end
    local result = {}
    for _, entry in ipairs(entries) do
        local path = type(entry) == "table" and entry.path or entry
        local is_file = type(entry) ~= "table" or entry.is_file ~= false
        if type(path) == "string" and path ~= "" then
            result[#result + 1] = { path = path, is_file = is_file }
        end
    end
    return result
end

local function relative_to(root, path)
    local prefix = root .. "\\"
    if string.sub(path, 1, #prefix) == prefix then
        return string.sub(path, #prefix + 1)
    end
    prefix = root .. "/"
    if string.sub(path, 1, #prefix) == prefix then
        return string.sub(path, #prefix + 1)
    end
    return nil
end

---Plugin data root, nil when %APPDATA% is unavailable.
---@return string|nil
function M.root()
    local appdata = environment_path("APPDATA")
    if not appdata then
        return nil
    end
    return path_join(appdata, ROOT_NAME)
end

---Per-game data folder. Only decimal AppIDs are accepted.
---@param appid any
---@return string|nil
function M.game_dir(appid)
    local identifier = normalize_appid(appid)
    local root = M.root()
    if not identifier or not root then
        return nil
    end
    return path_join(root, identifier)
end

---Read and decode a JSON file. Returns nil for a missing, unreadable or
---malformed file, never an empty table that would hide the difference.
---@param path string|nil
---@return table|nil
function M.read_json(path)
    local text = read_text(path)
    if type(text) ~= "string" or text == "" then
        return nil
    end
    local called, value = pcall(json.decode, text)
    if not called or type(value) ~= "table" then
        return nil
    end
    return value
end

---Read raw bytes. Used for the WAV and icon mirrors.
---@param path string|nil
---@return string|nil
function M.read_binary(path)
    if type(path) ~= "string" or path == "" then
        return nil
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

---Write raw bytes with io.open "wb". Never through utils.write_file: that
---helper is UTF-8 aware and would corrupt a WAV or an icon.
---@param path string|nil
---@param bytes string|nil
---@return boolean
function M.write_binary(path, bytes)
    if type(path) ~= "string" or path == "" or type(bytes) ~= "string" then
        return false
    end
    local parent = path_dirname(path)
    if parent and not ensure_directory(parent) then
        return false
    end
    local opened, handle = pcall(io.open, path, "wb")
    if not opened or not handle then
        return false
    end
    local wrote, write_result = pcall(handle.write, handle, bytes)
    -- `f:close()` answers nil, err on a failed flush without raising, so the
    -- pcall status alone proves nothing: the handle's own `true` is required.
    local closed_ok, closed = pcall(handle.close, handle)
    return wrote and write_result ~= nil and closed_ok and closed == true
end

---Atomic JSON write: encode, write a .tmp next to the target, then rename.
---@param path string|nil
---@param value table|nil
---@return boolean
function M.write_json(path, value)
    if type(path) ~= "string" or path == "" or type(value) ~= "table" then
        return false
    end
    local encoded_ok, encoded = pcall(json.encode, value)
    if not encoded_ok or type(encoded) ~= "string" then
        return false
    end
    local temporary = path .. ".tmp"
    if not M.write_binary(temporary, encoded) then
        return false
    end
    return replace_file(temporary, path)
end

---Byte size without loading the file.
---@param path string|nil
---@return number
function M.size(path)
    if type(path) ~= "string" or path == "" then
        return 0
    end
    local opened, handle = pcall(io.open, path, "rb")
    if not opened or not handle then
        return 0
    end
    local length = handle:seek("end") or 0
    pcall(handle.close, handle)
    return tonumber(length) or 0
end

---Copy one file byte for byte.
---@param source string|nil
---@param destination string|nil
---@return boolean
function M.copy_file(source, destination)
    local bytes = M.read_binary(source)
    if type(bytes) ~= "string" then
        return false
    end
    return M.write_binary(destination, bytes)
end

---Registry of games the overlay was installed into, sanitised on read.
---@return table<string, table>
function M.installs()
    local root = M.root()
    if not root then
        return {}
    end
    local value = M.read_json(path_join(root, INSTALLS_FILE))
    local raw = type(value) == "table" and value.installs or nil
    if type(raw) ~= "table" then
        return {}
    end
    local result = {}
    for appid, entry in pairs(raw) do
        if type(appid) == "string" and string.match(appid, "^%d+$") and type(entry) == "table" then
            result[appid] = entry
        end
    end
    return result
end

local function save_installs(installs)
    local root = M.root()
    if not root then
        return false
    end
    return M.write_json(path_join(root, INSTALLS_FILE), {
        version = INSTALLS_VERSION,
        installs = installs,
    })
end

---Installs whose load_dlls folder still exists. No write.
---@return table<string, table>
function M.live_installs()
    local result = {}
    for appid, entry in pairs(M.installs()) do
        local load_dir = type(entry) == "table" and entry.loadDir or nil
        if type(load_dir) == "string" and load_dir ~= "" and is_directory(load_dir) then
            result[appid] = entry
        end
    end
    return result
end

---Drop registry entries whose game folder is gone. Returns how many went.
---@return number
function M.prune_installs()
    local installs = M.installs()
    local kept = {}
    local removed = 0
    for appid, entry in pairs(installs) do
        local load_dir = type(entry) == "table" and entry.loadDir or nil
        if type(load_dir) == "string" and load_dir ~= "" and is_directory(load_dir) then
            kept[appid] = entry
        else
            removed = removed + 1
        end
    end
    if removed > 0 then
        save_installs(kept)
    end
    return removed
end

---Remember one install. The key is the shortcut AppID the panel uses.
---@param appid any
---@param exe_path string|nil
---@param load_dir string|nil
---@return boolean
function M.remember_install(appid, exe_path, load_dir)
    local identifier = normalize_appid(appid)
    if not identifier or type(exe_path) ~= "string" or exe_path == "" then
        return false
    end
    if type(load_dir) ~= "string" or load_dir == "" then
        return false
    end
    local installs = M.installs()
    installs[identifier] = {
        exePath = exe_path,
        loadDir = load_dir,
        updated = os.time(),
    }
    return save_installs(installs)
end

---Forget one install. Returns true when an entry was actually removed.
---@param appid any
---@return boolean
function M.forget_install(appid)
    local identifier = normalize_appid(appid)
    if not identifier then
        return false
    end
    local installs = M.installs()
    if installs[identifier] == nil then
        return false
    end
    installs[identifier] = nil
    return save_installs(installs)
end

local function normalized_path(path)
    if type(path) ~= "string" or path == "" then
        return nil
    end
    return string.lower(string.gsub(path, "/", "\\"))
end

---Registry lookup by the paths overlay_target() already validated.
---@param exe_path string|nil
---@param load_dir string|nil
---@return string|nil appid, table|nil entry
function M.install_for_path(exe_path, load_dir)
    local wanted_load = normalized_path(load_dir)
    local wanted_exe = normalized_path(exe_path)
    local installs = M.installs()
    if wanted_load then
        for appid, entry in pairs(installs) do
            if normalized_path(entry.loadDir) == wanted_load then
                return appid, entry
            end
        end
    end
    if wanted_exe then
        for appid, entry in pairs(installs) do
            if normalized_path(entry.exePath) == wanted_exe then
                return appid, entry
            end
        end
    end
    return nil, nil
end

---Resolve the plugin data folder for an AppID. The panel reads the real and
---the shortcut AppID, so a meta.json that names the real AppID still finds the
---folder keyed by the shortcut one.
---@param appid any
---@param steam_appid any|nil
---@return string|nil
function M.find_game(appid, steam_appid)
    local wanted = normalize_appid(appid)
    local real = normalize_appid(steam_appid)
    local target = wanted or real
    if not target then
        return nil
    end
    if wanted then
        local dir = M.game_dir(wanted)
        if dir and is_directory(dir) then
            return wanted
        end
    end
    if real then
        local dir = M.game_dir(real)
        if dir and is_directory(dir) then
            return real
        end
    end
    for key in pairs(M.installs()) do
        local dir = M.game_dir(key)
        if dir and is_directory(dir) then
            local meta = M.read_json(path_join(dir, "meta.json")) or {}
            if tostring(meta.steamAppId or "") == target or tostring(meta.appid or "") == target then
                return key
            end
        end
    end
    return nil
end

---meta.json for one game, or an empty table.
---@param appid any
---@return table
function M.meta(appid)
    local dir = M.game_dir(appid)
    if not dir then
        return {}
    end
    return M.read_json(path_join(dir, "meta.json")) or {}
end

---Merge fields into meta.json without dropping the ones already there.
---Nil values are ignored, so callers can pass optional fields.
---@param appid any
---@param fields table|nil
---@return table|nil
function M.update_meta(appid, fields)
    local identifier = normalize_appid(appid)
    if not identifier then
        return nil
    end
    local dir = M.game_dir(identifier)
    if not dir then
        return nil
    end
    local meta = M.read_json(path_join(dir, "meta.json")) or {}
    for key, value in pairs(fields or {}) do
        if value ~= nil then
            meta[key] = value
        end
    end
    meta.appid = identifier
    if not M.write_json(path_join(dir, "meta.json"), meta) then
        return nil
    end
    return meta
end

local function count_entries(copy)
    local entries = 0
    for name, entry in pairs(copy or {}) do
        if type(name) == "string" and type(entry) == "table" then
            entries = entries + 1
        end
    end
    return entries
end

---Every file of one game folder (recursive), or the known top-level files when
---the build has no fs.list_recursive.
---@param appid any
---@return table[]
function M.game_files(appid)
    local dir = M.game_dir(appid)
    if not dir or not is_directory(dir) then
        return {}
    end
    local entries = list_recursive(dir)
    if entries then
        return entries
    end
    local files = {}
    for _, name in ipairs(GAME_FILES) do
        local path = path_join(dir, name)
        if path_exists(path) then
            files[#files + 1] = { path = path, is_file = true }
        end
    end
    return files
end

---AppIDs that currently have a data folder (or a registry entry), sorted.
---@return string[]
function M.game_ids()
    local root = M.root()
    if not root then
        return {}
    end

    local seen = {}
    local ids = {}
    local function add(appid)
        if type(appid) == "string" and string.match(appid, "^%d+$") and not seen[appid] then
            seen[appid] = true
            ids[#ids + 1] = appid
        end
    end

    for appid in pairs(M.installs()) do
        add(appid)
    end
    local entries = list_recursive(root)
    if entries then
        for _, item in ipairs(entries) do
            local relative = relative_to(root, item.path)
            if relative then
                add(string.match(relative, "^([^\\/]+)"))
            end
        end
    end
    table.sort(ids)
    return ids
end

---Game folders that currently hold data. Each entry is
---{ appid, name, bytes, updated, entries }, sorted by AppID.
---@return table[]
function M.games()
    local result = {}
    for _, appid in ipairs(M.game_ids()) do
        local dir = M.game_dir(appid)
        if dir and is_directory(dir) then
            local bytes = 0
            local has_file = false
            for _, file in ipairs(M.game_files(appid)) do
                if file.is_file ~= false then
                    has_file = true
                    bytes = bytes + M.size(file.path)
                end
            end
            if has_file then
                local meta = M.read_json(path_join(dir, "meta.json")) or {}
                local entries_count = tonumber(meta.entries) or 0
                if entries_count == 0 then
                    entries_count = count_entries(M.read_json(path_join(dir, "achievements.json")))
                end
                local name = type(meta.name) == "string" and meta.name ~= "" and meta.name or appid
                result[#result + 1] = {
                    -- The frontend types appid as a number; JSON has no integer type,
                    -- so encode the decimal string back to a Lua number here.
                    appid = tonumber(appid) or 0,
                    name = name,
                    bytes = bytes,
                    updated = tonumber(meta.updated) or 0,
                    entries = entries_count,
                }
            end
        end
    end
    return result
end

---Validate and trim the fields a caller may store. Only keys present in
---`fields` are returned, so a merge never touches what was not sent. A
---provided but malformed value makes the whole set invalid (nil).
---@param fields table|nil
---@return table|nil
function M.version_fields(fields)
    if type(fields) ~= "table" then
        return nil
    end
    local result = {}

    if fields.label ~= nil then
        if type(fields.label) ~= "string" then
            return nil
        end
        local label = trim(fields.label)
        if #label > VERSION_LABEL_LIMIT or string.find(label, "%c") then
            return nil
        end
        result.label = label
    end

    if fields.buildId ~= nil then
        if type(fields.buildId) ~= "string" then
            return nil
        end
        local build = fields.buildId
        if #build > VERSION_BUILD_LIMIT or (build ~= "" and not string.match(build, "^%d+$")) then
            return nil
        end
        result.buildId = build
    end

    if fields.checkedAt ~= nil then
        local checked = fields.checkedAt
        if type(checked) ~= "number" or checked ~= math.floor(checked) or checked < 0 then
            return nil
        end
        result.checkedAt = checked
    end

    if fields.notifiedBuild ~= nil then
        if type(fields.notifiedBuild) ~= "string" then
            return nil
        end
        local notified = fields.notifiedBuild
        if notified ~= "" and not string.match(notified, "^%d+$") then
            return nil
        end
        result.notifiedBuild = notified
    end

    return result
end

---Stored version for one game. Nil when the AppID is invalid or version.json
---does not exist; missing fields read as empty values.
---@param appid any
---@return table|nil
function M.version(appid)
    local identifier = normalize_appid(appid)
    if not identifier then
        return nil
    end
    local dir = M.game_dir(identifier)
    if not dir then
        return nil
    end
    local record = M.read_json(path_join(dir, VERSION_FILE))
    if type(record) ~= "table" then
        return nil
    end
    local checked = tonumber(record.checkedAt)
    if not checked or checked < 0 or checked ~= math.floor(checked) then
        checked = 0
    end
    return {
        label = type(record.label) == "string" and record.label or "",
        buildId = type(record.buildId) == "string" and record.buildId or "",
        checkedAt = checked,
        notifiedBuild = type(record.notifiedBuild) == "string" and record.notifiedBuild or "",
    }
end

---Merge version fields into <appid>\version.json atomically. A record with
---neither a label nor a build ID has nothing to store: an existing file is
---removed and the empty record is returned. Nil means invalid input or a
---write failure.
---@param appid any
---@param fields table|nil
---@return table|nil
function M.save_version(appid, fields)
    local identifier = normalize_appid(appid)
    if not identifier then
        return nil
    end
    local values = M.version_fields(fields)
    if not values then
        return nil
    end
    local dir = M.game_dir(identifier)
    if not dir then
        return nil
    end

    local path = path_join(dir, VERSION_FILE)
    local record = M.version(identifier) or {
        label = "",
        buildId = "",
        checkedAt = 0,
        notifiedBuild = "",
    }
    for key, value in pairs(values) do
        record[key] = value
    end

    if record.label == "" and record.buildId == "" then
        if path_exists(path) and not delete_file(path) then
            return nil
        end
        return record
    end

    if not M.write_json(path, record) then
        return nil
    end
    return record
end

---Every stored version, one row per game folder that has a version.json.
---@return table[]
function M.versions()
    local result = {}
    for _, appid in ipairs(M.game_ids()) do
        local record = M.version(appid)
        if record then
            result[#result + 1] = {
                appid = tonumber(appid) or 0,
                label = record.label,
                buildId = record.buildId,
                checkedAt = record.checkedAt,
                notifiedBuild = record.notifiedBuild,
            }
        end
    end
    return result
end

---A plain .wav basename from the sounds folder, or nil. Mirrors the overlay's
---own rule: no path separators, no control characters, .wav extension.
---@param value any
---@return string|nil
local function sound_file_name(value)
    if type(value) ~= "string" then
        return nil
    end
    local name = trim(value)
    if name == "" or name == "." or name == ".." or #name > 255 then
        return nil
    end
    if string.find(name, "\\", 1, true) or string.find(name, "/", 1, true) then
        return nil
    end
    if string.find(name, "%c") then
        return nil
    end
    if string.sub(string.lower(name), -4) ~= ".wav" then
        return nil
    end
    return name
end

---Name of a direct child of root, or nil for a nested entry.
---@param root string
---@param path string
---@return string|nil
local function direct_child(root, path)
    local relative = relative_to(root, path)
    if not relative or relative == "" then
        return nil
    end
    if string.find(relative, "\\", 1, true) or string.find(relative, "/", 1, true) then
        return nil
    end
    return relative
end

---Pick a free name in the sounds folder, so a migration never overwrites an
---existing preset.
---@param dir string
---@param base string
---@return string
local function unique_sound_name(dir, base)
    local candidate = base
    local index = 2
    while path_exists(path_join(dir, candidate)) do
        candidate = string.sub(base, 1, #base - 4) .. "-" .. tostring(index) .. ".wav"
        index = index + 1
    end
    return candidate
end

---Folder that holds the notification WAVs. Nil without %APPDATA%.
---@return string|nil
function M.sounds_dir()
    local root = M.root()
    if not root then
        return nil
    end
    return path_join(root, SOUNDS_DIR)
end

---The selected WAV that actually exists in the sounds folder, or "".
---@return string
function M.sound_selected()
    local root = M.root()
    local sounds = M.sounds_dir()
    if not root or not sounds then
        return ""
    end
    local meta = M.read_json(path_join(root, SOUND_FILE))
    if type(meta) ~= "table" then
        return ""
    end
    local name = sound_file_name(meta.selected)
    if not name or not path_exists(path_join(sounds, name)) then
        return ""
    end
    return name
end

---Remember one existing WAV as the notification sound. Returns the canonical
---name, or nil plus a reason (invalid-name, no-appdata, not-found,
---write-failed) so the callable can answer precisely.
---@param name any
---@return string|nil name, string|nil reason
function M.select_sound(name)
    local valid = sound_file_name(name)
    if not valid then
        return nil, "invalid-name"
    end
    local root = M.root()
    local sounds = M.sounds_dir()
    if not root or not sounds then
        return nil, "no-appdata"
    end
    if not path_exists(path_join(sounds, valid)) then
        return nil, "not-found"
    end
    if not M.write_json(path_join(root, SOUND_FILE), { selected = valid }) then
        return nil, "write-failed"
    end
    return valid
end

---Every .wav directly in the sounds folder, sorted by name.
---@return table[] { name = string, bytes = number }
function M.list_sounds()
    local sounds = M.sounds_dir()
    if not sounds or not is_directory(sounds) then
        return {}
    end
    local entries = list_recursive(sounds)
    if not entries then
        return {}
    end
    local result = {}
    for _, entry in ipairs(entries) do
        if entry.is_file ~= false then
            local name = direct_child(sounds, entry.path)
            if name and sound_file_name(name) then
                result[#result + 1] = { name = name, bytes = M.size(entry.path) }
            end
        end
    end
    table.sort(result, function(left, right)
        return left.name < right.name
    end)
    return result
end

---The WAV to play: the requested name when it exists, otherwise the selection,
---otherwise default.wav. Nil when the folder has no usable sound.
---@param requested any
---@return string|nil
function M.resolve_sound(requested)
    local sounds = M.sounds_dir()
    if not sounds then
        return nil
    end
    if requested ~= nil then
        local name = sound_file_name(requested)
        if name and path_exists(path_join(sounds, name)) then
            return name
        end
    end
    local selected = M.sound_selected()
    if selected ~= "" then
        return selected
    end
    if path_exists(path_join(sounds, DEFAULT_SOUND)) then
        return DEFAULT_SOUND
    end
    return nil
end

---Seed the sounds folder from the plugin's overlay/sounds once, then migrate a
---0.9.1 upload (root sound.wav plus { name, bytes, updated }). An existing
---sounds folder is never seeded again and no file is overwritten. Returns the
---number of WAVs copied.
---@param source_dir string|nil
---@return number
function M.seed_sounds(source_dir)
    local root = M.root()
    local target = M.sounds_dir()
    if not root or not target then
        return 0
    end

    local copied = 0
    if not is_directory(target)
        and type(source_dir) == "string"
        and source_dir ~= ""
        and is_directory(source_dir)
    then
        if ensure_directory(target) then
            local entries = list_recursive(source_dir)
            if entries then
                for _, entry in ipairs(entries) do
                    if entry.is_file ~= false then
                        local name = direct_child(source_dir, entry.path)
                        if name and sound_file_name(name) then
                            local destination = path_join(target, name)
                            if not path_exists(destination) and M.copy_file(entry.path, destination) then
                                copied = copied + 1
                            end
                        end
                    end
                end
            end
        end
    end

    local legacy = path_join(root, "sound.wav")
    if path_exists(legacy) then
        local meta = M.read_json(path_join(root, SOUND_FILE))
        if type(meta) == "table" and type(meta.selected) ~= "string" then
            if ensure_directory(target) then
                local base = sound_file_name(meta.name) or "custom.wav"
                local name = unique_sound_name(target, base)
                local destination = path_join(target, name)
                if M.copy_file(legacy, destination) then
                    if M.write_json(path_join(root, SOUND_FILE), { selected = name }) then
                        delete_file(legacy)
                        copied = copied + 1
                    else
                        delete_file(destination)
                    end
                end
            end
        end
    end
    return copied
end

---Delete the 0.9.1 mirrors: <appid>\overlay.json, <appid>\icons.json and the
---<appid>\icons folder (with everything in it). One-time cleanup; missing
---files are skipped. Returns the number of files removed.
---@return number
function M.prune_mirrors()
    local removed = 0
    for _, appid in ipairs(M.game_ids()) do
        local dir = M.game_dir(appid)
        if dir and is_directory(dir) then
            for _, name in ipairs({ "overlay.json", "icons.json" }) do
                local path = path_join(dir, name)
                if path_exists(path) and delete_file(path) then
                    removed = removed + 1
                end
            end

            local icons = path_join(dir, "icons")
            if is_directory(icons) then
                local entries = list_recursive(icons)
                if entries then
                    local directories = {}
                    for _, entry in ipairs(entries) do
                        if entry.is_file == false then
                            directories[#directories + 1] = entry.path
                        elseif path_exists(entry.path) and delete_file(entry.path) then
                            removed = removed + 1
                        end
                    end
                    table.sort(directories, function(left, right)
                        return #left > #right
                    end)
                    for _, path in ipairs(directories) do
                        delete_directory(path)
                    end
                end
                delete_directory(icons)
            end
        end
    end
    return removed
end

---Remove game folders that hold no files at all. Returns how many folders went.
---@return number
function M.prune_games()
    local removed = 0
    for _, appid in ipairs(M.game_ids()) do
        local dir = M.game_dir(appid)
        if dir and is_directory(dir) then
            local has_file = false
            for _, file in ipairs(M.game_files(appid)) do
                if file.is_file ~= false then
                    has_file = true
                    break
                end
            end
            if not has_file then
                local entries = list_recursive(dir)
                if entries then
                    local directories = {}
                    for _, entry in ipairs(entries) do
                        if entry.is_file == false then
                            directories[#directories + 1] = entry.path
                        end
                    end
                    table.sort(directories, function(left, right)
                        return #left > #right
                    end)
                    for _, path in ipairs(directories) do
                        delete_directory(path)
                    end
                end
                if delete_directory(dir) then
                    removed = removed + 1
                end
            end
        end
    end
    return removed
end

---Remove one game's mirror (never sound.wav, sound.json or installs.json).
---Returns the number of files removed and the bytes they held.
---@param appid any
---@return number removed, number bytes
function M.clear_game(appid)
    local identifier = normalize_appid(appid)
    if not identifier then
        return 0, 0
    end
    local dir = M.game_dir(identifier)
    if not dir or not is_directory(dir) then
        return 0, 0
    end

    local removed = 0
    local bytes = 0
    local directories = {}
    for _, file in ipairs(M.game_files(identifier)) do
        if file.is_file == false then
            directories[#directories + 1] = file.path
        elseif path_exists(file.path) then
            bytes = bytes + M.size(file.path)
            if delete_file(file.path) then
                removed = removed + 1
            end
        end
    end

    -- Deepest directories first, then the game folder itself.
    table.sort(directories, function(left, right)
        return #left > #right
    end)
    for _, path in ipairs(directories) do
        delete_directory(path)
    end
    delete_directory(dir)
    return removed, bytes
end

return M
