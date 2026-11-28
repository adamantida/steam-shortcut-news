local logger = require("logger")
local millennium = require("millennium")
local fs = require("fs")
local json = require("json")

local steam = require("steam")

---Log a message coming from the frontend into Millennium's plugin backend log.
---@param msg string
---@return string
function log_frontend(msg)
    logger:info("[shortcut-news] " .. tostring(msg))
    return "ok"
end

---Proxy a whitelisted Steam Web API request, with caching.
---@param url string
---@return string raw JSON body
function api_get(url)
    return steam.get(url)
end

---@return number entries dropped
function cache_clear()
    return steam.clear_cache()
end

local function read_file(path)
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

local function first_userdir(steam_path)
    local userdata = fs.join(steam_path, "userdata")
    if not fs.exists(userdata) then
        return nil, userdata
    end

    local fallback = nil
    for _, entry in ipairs(fs.list(userdata) or {}) do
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

---Account and path information the frontend needs.
---@return string JSON
function get_context()
    local steam_path = millennium.steam_path()
    local steamid = most_recent_steamid(steam_path)
    local accountid, userdata = first_userdir(steam_path)

    if not steamid and accountid then
        steamid = tostring(tonumber(accountid) + 76561197960265728)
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
    get_context = get_context,
    on_frontend_loaded = on_frontend_loaded,
    on_load = on_load,
    on_unload = on_unload,
}
