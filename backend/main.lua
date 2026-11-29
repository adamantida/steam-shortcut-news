local logger = require("logger")
local millennium = require("millennium")
local fs = require("fs")
local json = require("json")

local steam = require("steam")
local emulators = require("emulators")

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
        return string.format("%d", appid)
    end

    if type(appid) == "string" then
        local text = string.gsub(appid, "^%s*(.-)%s*$", "%1")
        local numeric = string.match(text, "^%d+$") and tonumber(text) or nil
        if not numeric or numeric <= 0 or numeric > 4294967295 then
            return nil
        end
        return string.format("%d", numeric)
    end

    return nil
end

---Achievement progress from a local emulator store for one real store AppID.
---Accepts a bare number/string or the table the frontend callable sends
---({ appid = ... }) and always answers with JSON, never an error.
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

local function read_file(path)
    if type(path) ~= "string" then
        return nil
    end
    local handle = io.open(path, "rb")
    if not handle then
        return nil
    end
    local contents = handle:read("*a")
    handle:close()
    return contents
end

---SteamID64 of the account Steam is currently logged in with.
local function most_recent_steamid(steam_path)
    if type(steam_path) ~= "string" or steam_path == "" then
        return nil
    end

    local contents = read_file(fs.join(steam_path, "config", "loginusers.vdf"))
    if not contents then
        return nil
    end

    local candidate = nil
    for line in string.gmatch(contents, "[^\r\n]+") do
        local steamid = string.match(line, '^%s*"(%d+)"%s*$')
        if steamid then
            candidate = steamid
        elseif string.match(line, '^%s*"MostRecent"%s+"1"%s*$') then
            return candidate
        end
    end

    return candidate
end

---First numeric account folder under <steam>/userdata, used when loginusers.vdf
---cannot be read.
local function first_userdir(steam_path)
    if type(steam_path) ~= "string" or steam_path == "" then
        return nil, nil
    end

    local userdata = fs.join(steam_path, "userdata")
    local exists_ok, exists = pcall(fs.exists, userdata)
    if not exists_ok or not exists then
        return nil, userdata
    end

    local listed_ok, entries = pcall(fs.list, userdata)
    if not listed_ok then
        return nil, userdata
    end

    local fallback = nil
    for _, entry in ipairs(entries or {}) do
        local name = entry.name
        if not name and type(entry.path) == "string" then
            name = string.match(entry.path, "[^/\\]+$")
        end
        if entry.is_directory and string.match(name or "", "^%d+$") then
            fallback = fallback or name
        end
    end

    return fallback, userdata
end

local STEAM_ID_BASE = "76561197960265728"

---Exact decimal addition of two non-negative integer strings.
---SteamID64 is larger than the 53 bits a Lua number can hold, so plain
---arithmetic would silently round the account id onto the wrong account.
---@param base string
---@param value string
---@return string|nil
local function add_decimal(base, value)
    if type(base) ~= "string" or type(value) ~= "string" then
        return nil
    end
    if not string.match(base, "^%d+$") or not string.match(value, "^%d+$") then
        return nil
    end

    local left = #base
    local right = #value
    local carry = 0
    local digits = {}

    while left > 0 or right > 0 or carry > 0 do
        local sum = carry
        if left > 0 then
            sum = sum + tonumber(string.sub(base, left, left))
            left = left - 1
        end
        if right > 0 then
            sum = sum + tonumber(string.sub(value, right, right))
            right = right - 1
        end
        carry = math.floor(sum / 10)
        table.insert(digits, 1, tostring(sum % 10))
    end

    return table.concat(digits)
end

---Account and path information the frontend needs.
---Returns empty strings instead of failing when Steam is not detected yet.
---@return string JSON
function get_context()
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
        return json.encode({
            steamid64 = "",
            steam_path = "",
            userdata_path = "",
        })
    end

    local steamid = most_recent_steamid(steam_path)
    local accountid, userdata = first_userdir(steam_path)

    if type(steamid) ~= "string" and accountid then
        steamid = add_decimal(STEAM_ID_BASE, accountid)
    end

    return json.encode({
        steamid64 = steamid or "",
        steam_path = steam_path,
        userdata_path = userdata or "",
    })
end

local function on_frontend_loaded()
    logger:info("Shortcut News: frontend loaded")
end

local function on_load()
    logger:info("Shortcut News: backend loaded")
    millennium.ready()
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
    get_context = get_context,
    on_frontend_loaded = on_frontend_loaded,
    on_load = on_load,
    on_unload = on_unload,
}
