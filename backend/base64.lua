---Base64 encode for the notification-sound preview (#28).
---
---The client toast plays a WAV from the plugin data folder through an audio
---data URL, which needs the bytes as base64. The Steam page also sends icon
---bytes back as base64, so the library decodes as well.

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

local DECODE = {}
for index = 1, #ALPHABET do
    DECODE[string.byte(ALPHABET, index)] = index - 1
end

---Decode standard base64 (the page sends icon bytes this way). Returns nil for
---anything that is not a complete, padded base64 string.
---@param text string|nil
---@return string|nil
function M.decode(text)
    if type(text) ~= "string" then
        return nil
    end
    local cleaned = string.gsub(text, "[^%w%+/=]", "")
    if #cleaned == 0 or #cleaned % 4 ~= 0 then
        return nil
    end
    local out = {}
    for index = 1, #cleaned, 4 do
        local a, b, c, d = string.byte(cleaned, index, index + 3)
        local first, second = DECODE[a], DECODE[b]
        if not first or not second then
            return nil
        end
        local third, fourth = DECODE[c], DECODE[d]
        if c == 61 then
            if d ~= 61 then
                return nil
            end
            third, fourth = 0, 0
        elseif d == 61 then
            fourth = 0
        elseif not third or not fourth then
            return nil
        end
        local value = first * 262144 + second * 4096 + third * 64 + fourth
        out[#out + 1] = string.char(math.floor(value / 65536) % 256)
        if c ~= 61 then
            out[#out + 1] = string.char(math.floor(value / 256) % 256)
        end
        if d ~= 61 then
            out[#out + 1] = string.char(value % 256)
        end
    end
    return table.concat(out)
end

return M
