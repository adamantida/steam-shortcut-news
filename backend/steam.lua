local http = require("http")
local json = require("json")
local logger = require("logger")

local M = {}

---Only these Steam endpoints may be reached through the backend.
local ALLOWED = {
    { host = "api.steampowered.com", prefix = "/ISteamNews/" },
    { host = "api.steampowered.com", prefix = "/ISteamUserStats/" },
    { host = "api.steampowered.com", prefix = "/IPlayerService/" },
    { host = "store.steampowered.com", prefix = "/api/storesearch/" },
}

---Cache lifetime in seconds, matched against the request path.
local TTL = {
    { prefix = "/ISteamNews/", ttl = 10 * 60 },
    { prefix = "/ISteamUserStats/GetSchemaForGame", ttl = 24 * 60 * 60 },
    { prefix = "/ISteamUserStats/GetGlobalAchievementPercentagesForApp", ttl = 24 * 60 * 60 },
    { prefix = "/ISteamUserStats/GetPlayerAchievements", ttl = 5 * 60 },
    { prefix = "/IPlayerService/GetOwnedGames", ttl = 60 * 60 },
    { prefix = "/api/storesearch/", ttl = 24 * 60 * 60 },
}

local cache = {}

local function split_url(url)
    local scheme, host, path = string.match(url, "^(https?)://([^/]+)(/.*)$")
    if not scheme or scheme ~= "https" then
        return nil
    end
    return host, path
end

local function is_allowed(host, path)
    for _, entry in ipairs(ALLOWED) do
        if entry.host == host and path:sub(1, #entry.prefix) == entry.prefix then
            return true
        end
    end
    return false
end

local function ttl_for(path)
    for _, entry in ipairs(TTL) do
        if path:sub(1, #entry.prefix) == entry.prefix then
            return entry.ttl
        end
    end
    return 60
end

---Cache key without the API key, so the secret never lands in logs or keys.
local function cache_key(path)
    local stripped = string.gsub(path, "([?&])key=[^&]*", "%1key=")
    return stripped
end

local function now()
    return os.time()
end

---Fetch a Steam endpoint and return the raw JSON body.
---@param url string
---@return string
function M.get(url)
    if type(url) ~= "string" then
        return json.encode({ error = "url must be a string" })
    end

    local host, path = split_url(url)
    if not host then
        return json.encode({ error = "only https URLs are supported" })
    end
    if not is_allowed(host, path) then
        logger:error("[shortcut-news] blocked request to " .. host .. path)
        return json.encode({ error = "endpoint not allowed" })
    end

    local key = host .. cache_key(path)
    local entry = cache[key]
    if entry and entry.expires > now() then
        logger:info("[shortcut-news] cache hit " .. host .. cache_key(path))
        return entry.body
    end

    logger:info("[shortcut-news] fetch " .. host .. cache_key(path))
    local response, err = http.get(url, {
        headers = { ["Accept"] = "application/json" },
    })

    if not response then
        logger:error("[shortcut-news] request failed: " .. tostring(err))
        return json.encode({ error = "request failed: " .. tostring(err) })
    end

    if response.status ~= 200 then
        logger:error(string.format("[shortcut-news] HTTP %s for %s", tostring(response.status), host .. cache_key(path)))
        return json.encode({ error = "http " .. tostring(response.status) })
    end

    local body = response.body or ""
    cache[key] = {
        body = body,
        expires = now() + ttl_for(path),
    }

    return body
end

function M.clear_cache()
    local count = 0
    for _ in pairs(cache) do
        count = count + 1
    end
    cache = {}
    logger:info(string.format("[shortcut-news] cache cleared (%d entries)", count))
    return count
end

return M
