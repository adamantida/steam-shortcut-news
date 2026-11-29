---Pure parsers for local emulator achievement stores.
---No filesystem, network or Steam globals: every function is deterministic and
---safe to unit test. Lua 5.1 / LuaJIT syntax.
local M = {}

---Sections that hold store metadata, never achievements.
local META_SECTIONS = {
    steamachievements = true,
    steamstats = true,
}

local function trim(text)
    return (string.gsub(text, "^%s*(.-)%s*$", "%1"))
end

---Remove one matching pair of surrounding single or double quotes.
local function strip_quotes(value)
    local first = string.sub(value, 1, 1)
    if #value >= 2 and (first == '"' or first == "'") and string.sub(value, -1) == first then
        return string.sub(value, 2, -2)
    end
    return value
end

local function is_meta_section(name)
    return META_SECTIONS[string.lower(trim(name))] == true
end

local function as_boolean(value)
    if value == true then
        return true
    end
    if value == false or value == nil then
        return false
    end
    if type(value) == "number" then
        return value ~= 0
    end
    if type(value) == "string" then
        local text = string.lower(trim(value))
        return text == "true" or text == "1" or text == "unlocked" or text == "yes"
    end
    return false
end

local function as_time(value)
    local number = tonumber(value)
    if not number or number ~= number or number < 0 then
        return 0
    end
    return number
end

---Parse an INI file into { [section] = { [lowercase key] = value } }.
---Handles a UTF-8 BOM, CRLF, ; and # comment lines, [section] headers and
---key=value lines (split on the first =, trimmed, unquoted). Section names keep
---their case; keys are lowercased. [SteamAchievements] and [SteamStats] are
---metadata and are skipped.
---@param text string|nil
---@return table
function M.parse_ini(text)
    local sections = {}
    if type(text) ~= "string" or text == "" then
        return sections
    end

    if string.sub(text, 1, 3) == "\239\187\191" then
        text = string.sub(text, 4)
    end
    text = string.gsub(text, "\r\n", "\n")
    text = string.gsub(text, "\r", "\n")

    local current = nil
    for line in string.gmatch(text .. "\n", "([^\n]*)\n") do
        local trimmed = trim(line)
        local first = string.sub(trimmed, 1, 1)

        if trimmed == "" or first == ";" or first == "#" then
            -- blank line or comment
        else
            local header = string.match(trimmed, "^%[(.*)%]$")
            if header then
                local name = trim(header)
                if name ~= "" and not is_meta_section(name) then
                    current = name
                    if not sections[current] then
                        sections[current] = {}
                    end
                else
                    current = nil
                end
            elseif current then
                local separator = string.find(trimmed, "=", 1, true)
                if separator then
                    local key = trim(string.sub(trimmed, 1, separator - 1))
                    local value = strip_quotes(trim(string.sub(trimmed, separator + 1)))
                    if key ~= "" then
                        sections[current][string.lower(key)] = value
                    end
                end
            end
        end
    end

    return sections
end

---Normalize a decoded GSE/Goldberg achievements.json object.
---Every key is an entry: { earned = false } is valid and still counted.
---@param value table|nil decoded JSON object keyed by achievement API name
---@return table { earned = { [name] = { earned = boolean, time = number } }, entries = number }
function M.normalize_gse(value)
    local earned = {}
    local entries = 0

    if type(value) ~= "table" then
        return { earned = earned, entries = 0 }
    end

    for name, entry in pairs(value) do
        if type(name) == "string" and name ~= "" then
            local flag = false
            local time = 0

            if type(entry) == "table" then
                flag = as_boolean(entry.earned)
                time = as_time(entry.earned_time or entry.time)
            elseif entry ~= nil then
                flag = as_boolean(entry)
            end

            earned[name] = { earned = flag, time = time }
            entries = entries + 1
        end
    end

    return { earned = earned, entries = entries }
end

---Normalize section-per-achievement INI files (RUNE, CODEX, OnlineFix).
---RUNE/CODEX use Achieved/UnlockTime, OnlineFix uses achieved/timestamp; the
---caller picks the keys through opts. Every non-meta section is one entry.
---@param sections table|nil result of parse_ini
---@param opts table|nil { achieved_key = string, time_key = string }
---@return table { earned = { [name] = { earned = boolean, time = number } }, entries = number }
function M.normalize_sections(sections, opts)
    opts = opts or {}
    local achieved_key = string.lower(opts.achieved_key or opts.earned_key or opts.achieved or "achieved")
    local time_key = string.lower(opts.time_key or opts.time or "unlocktime")
    local earned = {}
    local entries = 0

    if type(sections) ~= "table" then
        return { earned = earned, entries = 0 }
    end

    for name, values in pairs(sections) do
        if type(name) == "string" and name ~= "" and not is_meta_section(name) and type(values) == "table" then
            local row = {}
            for key, value in pairs(values) do
                if type(key) == "string" then
                    row[string.lower(key)] = value
                end
            end

            local time = as_time(row[time_key])
            local flag = as_boolean(row[achieved_key])
            -- RUNE writes UnlockTime only when the achievement was earned.
            if row[achieved_key] == nil and time > 0 then
                flag = true
            end

            earned[name] = { earned = flag, time = time }
            entries = entries + 1
        end
    end

    return { earned = earned, entries = entries }
end

return M
