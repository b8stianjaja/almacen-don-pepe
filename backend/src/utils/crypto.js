import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const PIN_HASH_SCHEME = 'scrypt';
const SALT_BYTES = 16;
const DERIVED_KEY_BYTES = 32;
const PIN_PATTERN = /^\d{4}$/;
const HEX_PATTERN = /^[0-9a-f]+$/i;

/**
 * Hashes a 4-digit operator PIN using node:crypto scrypt with a per-operator random salt.
 * @param {string} pin
 * @returns {string}
 */
export function hashPin(pin) {
  if (typeof pin !== 'string' || !PIN_PATTERN.test(pin)) {
    throw new Error('Operator PIN must be a 4-digit numeric string.');
  }

  const saltHex = randomBytes(SALT_BYTES).toString('hex');
  const hashHex = scryptSync(pin, saltHex, DERIVED_KEY_BYTES).toString('hex');
  return `${PIN_HASH_SCHEME}$${saltHex}$${hashHex}`;
}

/**
 * Verifies a 4-digit PIN against a stored scrypt hash using constant-time comparison.
 * @param {string} pin
 * @param {string} storedHash
 * @returns {boolean}
 */
export function verifyPin(pin, storedHash) {
  if (typeof pin !== 'string' || !PIN_PATTERN.test(pin)) {
    return false;
  }
  if (typeof storedHash !== 'string') {
    return false;
  }

  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== PIN_HASH_SCHEME) {
    return false;
  }

  const [, saltHex, expectedHex] = parts;
  if (
    !saltHex ||
    !expectedHex ||
    !HEX_PATTERN.test(saltHex) ||
    !HEX_PATTERN.test(expectedHex) ||
    expectedHex.length !== DERIVED_KEY_BYTES * 2
  ) {
    return false;
  }

  const expectedBuffer = Buffer.from(expectedHex, 'hex');
  if (expectedBuffer.length !== DERIVED_KEY_BYTES) {
    return false;
  }

  const derivedBuffer = scryptSync(pin, saltHex, DERIVED_KEY_BYTES);
  return timingSafeEqual(derivedBuffer, expectedBuffer);
}
