local http = require("http")
local logger = require("logger")

local M = {}

---Hard ceiling on cached responses, successes and negatives together.
local MAX_ENTRIES = 256
---A failure keeps at most 2 KB of the upstream body; the frontend only classifies it.
local MAX_FAILURE_BODY = 2048
---Seconds http.get may spend on one request.
local HTTP_TIMEOUT = 15
local USER_AGENT = "SteamShortcutNews/0.9.25 (+https://github.com/adamantida/steam-shortcut-news)"

---Only these endpoints may be reached through the backend.
local ALLOWED = {
    { host = "api.steampowered.com", prefix = "/ISteamNews/" },
    { host = "api.steampowered.com", prefix = "/ISteamUserStats/" },
    { host = "api.steampowered.com", prefix = "/IPlayerService/" },
    { host = "store.steampowered.com", prefix = "/api/storesearch/" },
    { host = "store.steampowered.com", prefix = "/api/appdetails" },
    -- The store's own news feed: per-post pictures, update type and version line.
    { host = "store.steampowered.com", prefix = "/events/ajaxgetpartnereventspageable/" },
    -- SteamDB publishes build numbers as RSS. Its edge answers a browser user
    -- agent with 403, so the request keeps the plugin's own UA (see
    -- request_options). Only the RSS path is allowed, never the HTML site.
    { host = "steamdb.info", prefix = "/api/PatchnotesRSS/" },
}

---Cache lifetime in seconds, matched against the request path.
local TTL = {
    { prefix = "/ISteamNews/", ttl = 10 * 60 },
    { prefix = "/ISteamUserStats/GetSchemaForGame", ttl = 24 * 60 * 60 },
    { prefix = "/ISteamUserStats/GetGlobalAchievementPercentagesForApp", ttl = 24 * 60 * 60 },
    { prefix = "/ISteamUserStats/GetPlayerAchievements", ttl = 5 * 60 },
    { prefix = "/IPlayerService/GetOwnedGames", ttl = 60 * 60 },
    { prefix = "/api/storesearch/", ttl = 24 * 60 * 60 },
    { prefix = "/api/appdetails", ttl = 24 * 60 * 60 },
    { prefix = "/events/ajaxgetpartnereventspageable/", ttl = 10 * 60 },
    -- SteamDB republishes a build within an hour; ten minutes keeps the tab
    -- fresh without hammering a third-party service.
    { prefix = "/api/PatchnotesRSS/", ttl = 10 * 60 },
}

---How long a failed response is remembered, so a bad key or a rate limit is not
---retried on every render.
local NEGATIVE_TTL = {
    [401] = 60,
    [403] = 60,
    [429] = 60,
}

---Stable reason words that match the frontend's failure kinds.
local STATUS_REASON = {
    [400] = "bad_request",
    [401] = "unauthorized",
    [403] = "forbidden",
    [404] = "not_found",
    [429] = "rate_limited",
}

local SECRET_NAMES = { "key", "access_token", "token" }

---Cache of responses: key -> { ok, status, body, error, expires, created }.
local cache = {}
---Incremented by clear_cache(). A request that started before a clear must not
---write its (now stale) answer back into the fresh cache.
local generation = 0

local function now()
    return os.time()
end

---Remove secret values from any string that may reach a log line or an error.
---Covers query strings (key=..., access_token=...) and key/value or JSON
---forms ("token": "...").
---@param value string|nil
---@return string
local function redact(value)
    local text = tostring(value or "")
    for _, name in ipairs(SECRET_NAMES) do
        text = string.gsub(text, "([?&]" .. name .. "=)[^&%s\"']*", "%1REDACTED")
        text = string.gsub(text, "(%f[%w]" .. name .. "\"?%s*[:=]%s*\"?)[^&%s\",}]*", "%1REDACTED")
    end
    return text
end

local function split_url(url)
    if type(url) ~= "string" then
        return nil
    end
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

local function negative_ttl(status)
    if status == 0 then
        return 30
    end
    if NEGATIVE_TTL[status] then
        return NEGATIVE_TTL[status]
    end
    if status >= 500 then
        return 30
    end
    return 0
end

local function reason_for(status)
    if STATUS_REASON[status] then
        return STATUS_REASON[status]
    end
    if status >= 500 then
        return "server_error"
    end
    return "http_error"
end

---The raw API key in a query string, nil for a public endpoint. Only the cache
---key consumes the value; it is never logged and never stored.
---@param path string
---@return string|nil
local function secret_value(path)
    local value = string.match(path, "[?&]key=([^&]*)")
    if value == nil then
        value = string.match(path, "[?&]access_token=([^&]*)")
    end
    if value == nil or value == "" then
        return nil
    end
    return value
end

---Non-reversible 64-bit fingerprint of a secret, rendered as 16 hex digits:
---two independent 32-bit passes (djb2 and sdbm) so the cache partition cannot
---be targeted through a known 32-bit value. Two accounts must not share a cache
---entry, but the key itself must never appear in the table. The 16-bit quarters
---keep string.format("%x") inside a C long.
---@param value string
---@return string
local function fingerprint(value)
    local first = 5381
    local second = 0
    for index = 1, #value do
        local byte = string.byte(value, index)
        first = (first * 33 + byte) % 4294967296
        second = (second * 65599 + byte) % 4294967296
    end
    return string.format(
        "%04x%04x%04x%04x",
        math.floor(first / 65536),
        first % 65536,
        math.floor(second / 65536),
        second % 65536
    )
end

---Cache key without the API key, so the secret never lands in logs or keys.
---The fingerprint splits the cache per account without revealing either key.
local function cache_key(host, path)
    local secret = secret_value(path)
    local suffix = secret and ("#" .. fingerprint(secret)) or ""
    return host .. redact(path) .. suffix
end

local function cache_size()
    local count = 0
    for _ in pairs(cache) do
        count = count + 1
    end
    return count
end

---Drop one entry: an expired one if any, otherwise the oldest insertion.
local function evict_one()
    local current = now()
    local expired = nil
    local oldest_key = nil
    local oldest_created = nil

    for key, entry in pairs(cache) do
        if entry.expires <= current then
            expired = key
            break
        end
        if not oldest_created or entry.created < oldest_created then
            oldest_key = key
            oldest_created = entry.created
        end
    end

    local victim = expired or oldest_key
    if not victim then
        return false
    end
    cache[victim] = nil
    return true
end

local function store(key, entry)
    cache[key] = entry
    while cache_size() > MAX_ENTRIES do
        if not evict_one() then
            break
        end
    end
end

---Store one answer only when no cache_clear() happened while it was in flight.
---@param started_generation number
---@param key string
---@param entry table
---@return boolean stored
local function store_if_current(started_generation, key, entry)
    if started_generation ~= generation then
        return false
    end
    store(key, entry)
    return true
end

local function success_envelope(status, body)
    return { ok = true, status = status, body = body, cached = false }
end

---Failure envelopes keep a redacted, 2 KB slice of the upstream body.
local function failure_envelope(status, reason, body)
    local text = body
    if type(text) ~= "string" then
        text = tostring(text or "")
    end
    return {
        ok = false,
        status = status,
        error = reason,
        body = string.sub(redact(text), 1, MAX_FAILURE_BODY),
        cached = false,
    }
end

local function cached_copy(entry)
    return {
        ok = entry.ok,
        status = entry.status,
        body = entry.body,
        error = entry.error,
        cached = true,
    }
end

local function request_options()
    return {
        timeout = HTTP_TIMEOUT,
        user_agent = USER_AGENT,
        -- The host whitelist only covers the first hop; never follow a redirect off it.
        follow_redirects = false,
        headers = {
            ["Accept"] = "application/json",
            ["User-Agent"] = USER_AGENT,
        },
    }
end

---Fetch a whitelisted Steam endpoint.
---@param url string
---@return table envelope { ok, status, body, error, cached }
function M.request(url)
    local host, path = split_url(url)
    if not host then
        return failure_envelope(0, "invalid_url", "only https URLs are supported")
    end
    if not is_allowed(host, path) then
        logger:error("[shortcut-news] blocked request to " .. redact(host .. path))
        return failure_envelope(0, "not_allowed", "endpoint not allowed")
    end

    local key = cache_key(host, path)
    local hit = cache[key]
    if hit then
        if hit.expires > now() then
            logger:info("[shortcut-news] cache hit " .. redact(host .. path))
            return cached_copy(hit)
        end
        cache[key] = nil
    end

    -- A response started before cache_clear() must not refill the cache.
    local started_generation = generation
    logger:info("[shortcut-news] fetch " .. redact(host .. path))

    local called, response, err = pcall(http.get, url, request_options())
    if not called then
        local message = redact(response)
        logger:error("[shortcut-news] request failed: " .. message)
        store_if_current(started_generation, key, {
            ok = false,
            status = 0,
            error = "network",
            body = "",
            expires = now() + negative_ttl(0),
            created = now(),
        })
        return failure_envelope(0, "network", "")
    end

    if type(response) ~= "table" then
        if response == nil then
            local message = redact(err or "no response")
            logger:error("[shortcut-news] request failed: " .. message)
            store_if_current(started_generation, key, {
                ok = false,
                status = 0,
                error = "network",
                body = "",
                expires = now() + negative_ttl(0),
                created = now(),
            })
            return failure_envelope(0, "network", "")
        end
        -- Some http implementations hand back the body directly.
        response = { status = 200, body = response }
    end

    local status = tonumber(response.status or response.status_code) or 200
    local body = response.body or response.content or ""
    if type(body) ~= "string" then
        body = tostring(body)
    end

    if status >= 200 and status < 300 then
        store_if_current(started_generation, key, {
            ok = true,
            status = status,
            body = body,
            expires = now() + ttl_for(path),
            created = now(),
        })
        return success_envelope(status, body)
    end

    local reason = reason_for(status)
    local failure = failure_envelope(status, reason, body)
    logger:error(string.format(
        "[shortcut-news] HTTP %d for %s (%s)",
        status,
        redact(host .. path),
        reason
    ))

    local ttl = negative_ttl(status)
    if ttl > 0 then
        store_if_current(started_generation, key, {
            ok = false,
            status = status,
            error = reason,
            body = failure.body,
            expires = now() + ttl,
            created = now(),
        })
    end

    return failure
end

---Drop every cached response. Returns the number of entries removed.
---@return number
function M.clear_cache()
    local count = cache_size()
    cache = {}
    generation = generation + 1
    logger:info(string.format("[shortcut-news] cache cleared (%d entries)", count))
    return count
end

M.redact = redact
M.ttl_for = ttl_for
M.negative_ttl = negative_ttl
M.fingerprint = fingerprint
M.MAX_ENTRIES = MAX_ENTRIES
M.MAX_FAILURE_BODY = MAX_FAILURE_BODY

return M
