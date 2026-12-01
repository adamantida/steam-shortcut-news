---Base64 encode for the notification-sound preview (#28).
---
---The client toast plays a WAV from the plugin data folder through an audio
---data URL, which needs the bytes as base64. The library is encode-only:
---uploads were removed in 0.9.2, so nothing decodes base64 in Lua any more.

local M = {}

local ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

---Encode raw bytes. Returns nil for a non-string so a broken caller never turns
---into the string "nil".
---@param bytes string|nil
---@return string|nil
function M.encode(bytes)
    if type(bytes) ~= "string" then
        return nil
    end

    local length = #bytes
    if length == 0 then
        return ""
    end

    local out = {}
    local index = 1
    while index <= length do
        local first = string.byte(bytes, index)
        local second = index + 1 <= length and string.byte(bytes, index + 1) or nil
        local third = index + 2 <= length and string.byte(bytes, index + 2) or nil

        local a = math.floor(first / 4)
        local b = (first % 4) * 16 + (second and math.floor(second / 16) or 0)
        local c = second and ((second % 16) * 4 + (third and math.floor(third / 64) or 0)) or nil
        local d = third and (third % 64) or nil

        out[#out + 1] = string.sub(ALPHABET, a + 1, a + 1)
        out[#out + 1] = string.sub(ALPHABET, b + 1, b + 1)
        out[#out + 1] = c and string.sub(ALPHABET, c + 1, c + 1) or "="
        out[#out + 1] = d and string.sub(ALPHABET, d + 1, d + 1) or "="
        index = index + 3
    end
    return table.concat(out)
end

return M
