const MIN_PIN_LENGTH = 6;
const MAX_PIN_LENGTH = 12;
const LEGACY_MIN_PIN_LENGTH = 4;

function isWeakPin(pin) {
  if (typeof pin !== 'string') return true;

  // 1. Repetitions of a block
  for (let blockLen = 1; blockLen <= Math.floor(pin.length / 2); blockLen++) {
    if (pin.length % blockLen !== 0) continue;
    const block = pin.slice(0, blockLen);
    const expected = block.repeat(pin.length / blockLen);
    if (pin === expected) return true;
  }

  // 2. Strictly ascending
  let isAscending = true;
  for (let i = 1; i < pin.length; i++) {
    if (Number(pin[i]) !== Number(pin[i - 1]) + 1) {
      isAscending = false;
      break;
    }
  }
  if (isAscending) return true;

  // 3. Strictly descending
  let isDescending = true;
  for (let i = 1; i < pin.length; i++) {
    if (Number(pin[i]) !== Number(pin[i - 1]) - 1) {
      isDescending = false;
      break;
    }
  }
  if (isDescending) return true;

  return false;
}

function validatePinFormat(pin) {
  if (typeof pin !== 'string' || !/^\d+$/.test(pin) || pin.length > MAX_PIN_LENGTH) {
    return { ok: false, code: 'PIN_INVALID_FORMAT' };
  }
  if (pin.length < MIN_PIN_LENGTH) {
    return { ok: false, code: 'PIN_TOO_SHORT' };
  }
  return { ok: true };
}

function validateNewPin(pin, currentPin = null) {
  const format = validatePinFormat(pin);
  if (!format.ok) {
    return format;
  }
  if (currentPin && pin === currentPin) {
    return { ok: false, code: 'PIN_UNCHANGED' };
  }
  if (isWeakPin(pin)) {
    return { ok: false, code: 'PIN_TOO_WEAK' };
  }
  return { ok: true };
}

module.exports = {
  MIN_PIN_LENGTH,
  MAX_PIN_LENGTH,
  LEGACY_MIN_PIN_LENGTH,
  isWeakPin,
  validatePinFormat,
  validateNewPin,
};
