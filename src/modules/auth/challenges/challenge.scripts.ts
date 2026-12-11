export const ISSUE_CHALLENGE_SCRIPT = `
local cooldown = redis.call('PTTL', KEYS[3])
if cooldown > 0 then return { 'COOLDOWN', tostring(math.ceil(cooldown / 1000)) } end
local previous = redis.call('GET', KEYS[1])
if previous then
  local oldKey = ARGV[1] .. previous
  local oldRaw = redis.call('GET', oldKey)
  if oldRaw then
    local ok, old = pcall(cjson.decode, oldRaw)
    if ok and old.sessionKey then redis.call('DEL', old.sessionKey) end
  end
  redis.call('DEL', oldKey)
end
redis.call('SET', KEYS[2], ARGV[3], 'EX', ARGV[4])
redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[4])
redis.call('SET', KEYS[3], '1', 'EX', ARGV[5])
if #KEYS == 4 then redis.call('SET', KEYS[4], ARGV[6], 'EX', ARGV[4]) end
return { 'ISSUED', '0' }
`;

const VERIFY_CHALLENGE = `
local function cleanup()
  redis.call('DEL', KEYS[1])
  if redis.call('GET', KEYS[2]) == ARGV[1] then redis.call('DEL', KEYS[2]) end
end
if redis.call('GET', KEYS[2]) ~= ARGV[1] then return { 'EXPIRED', '0' } end
local raw = redis.call('GET', KEYS[1])
if not raw then return { 'EXPIRED', '0' } end
local ok, data = pcall(cjson.decode, raw)
if not ok or data.purpose ~= ARGV[2] or data.challengeId ~= ARGV[1] then
  cleanup()
  return { 'EXPIRED', '0' }
end
local function consume()
  cleanup()
  if data.sessionKey then redis.call('DEL', data.sessionKey) end
end
if tonumber(data.otpExpiresAt) <= tonumber(ARGV[4]) then
  consume()
  return { 'EXPIRED', '0' }
end
local attempts = tonumber(data.attempts) or 0
local maximum = tonumber(ARGV[5])
if attempts >= maximum then
  consume()
  return { 'ATTEMPTS_EXCEEDED', '0' }
end
local function invalid()
  attempts = attempts + 1
  if attempts >= maximum then
    consume()
    return { 'ATTEMPTS_EXCEEDED', '0' }
  end
  data.attempts = attempts
  redis.call('SET', KEYS[1], cjson.encode(data), 'KEEPTTL')
  return { 'INVALID', tostring(maximum - attempts) }
end
if data.decoy == true or data.otpHash ~= ARGV[3] then return invalid() end
`;

export const VERIFY_EMAIL_CHALLENGE_SCRIPT = `${VERIFY_CHALLENGE}
consume()
return { 'VERIFIED', data.userId }
`;

export const VERIFY_RESET_CHALLENGE_SCRIPT = `${VERIFY_CHALLENGE}
if ARGV[6] == '' or data.userId ~= ARGV[6] then return invalid() end
redis.call('SET', KEYS[3], cjson.encode({
  purpose = 'password_reset', userId = data.userId, expiresAt = tonumber(ARGV[8])
}), 'EX', ARGV[7])
consume()
return { 'VERIFIED', data.userId }
`;

export const CURRENT_CHALLENGE_SCRIPT = `
if redis.call('GET', KEYS[2]) ~= ARGV[1] then return { 'STALE', '0' } end
local raw = redis.call('GET', KEYS[1])
if not raw then return { 'STALE', '0' } end
local ok, data = pcall(cjson.decode, raw)
if not ok or data.decoy == true or data.purpose ~= ARGV[2]
  or data.userId ~= ARGV[3] or data.challengeId ~= ARGV[1]
  or tonumber(data.otpExpiresAt) ~= tonumber(ARGV[4])
  or tonumber(data.otpExpiresAt) <= tonumber(ARGV[5]) then return { 'STALE', '0' } end
return { 'CURRENT', '0' }
`;

export const RESET_SUBJECT_SCRIPT = `
if redis.call('GET', KEYS[2]) ~= ARGV[1] then return { 'EXPIRED', '0' } end
local raw = redis.call('GET', KEYS[1])
if not raw then return { 'EXPIRED', '0' } end
local ok, data = pcall(cjson.decode, raw)
if not ok or data.purpose ~= 'password_reset' or data.challengeId ~= ARGV[1]
  or tonumber(data.expiresAt) <= tonumber(ARGV[2]) then return { 'EXPIRED', '0' } end
if data.decoy == true then return { 'SUBJECT', '' } end
return { 'SUBJECT', data.userId }
`;

export const CONSUME_RESET_GRANT_SCRIPT = `
local raw = redis.call('GET', KEYS[1])
if not raw then return { 'EXPIRED', '0' } end
redis.call('DEL', KEYS[1])
local ok, data = pcall(cjson.decode, raw)
if not ok or data.purpose ~= 'password_reset' or type(data.userId) ~= 'string'
  or tonumber(data.expiresAt) <= tonumber(ARGV[1]) then return { 'EXPIRED', '0' } end
return { 'CONSUMED', data.userId }
`;
