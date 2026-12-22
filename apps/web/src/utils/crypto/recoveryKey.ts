/**
 * Recovery key of v2 accounts (plan key-management §4.7): 16 random bytes shown as 26 Crockford base32 symbols
 * (most significant bit first, 2 zero padding bits at the end), in groups of 4 joined by "-".
 * Shown to the user once, never sent to the server. Pinned by vectors in src/test/crypto.ts.
 */
export type RecoveryKey = {
	readonly bytes: Uint8Array;
	readonly formatted: string;
};

const RECOVERY_KEY_LENGTH = 16;
const RECOVERY_KEY_SYMBOL_COUNT = 26;
const RECOVERY_KEY_GROUP_SIZE = 4;
const CROCKFORD_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** Crockford decoding aliases: symbols that are easy to misread are read as the digit they look like. */
const CROCKFORD_ALIASES: Record<string, string> = { I: "1", L: "1", O: "0" };

export const formatRecoveryKey = (bytes: Uint8Array): string => {
	if (bytes.length !== RECOVERY_KEY_LENGTH) {
		throw new Error(`A recovery key has ${RECOVERY_KEY_LENGTH} bytes`);
	}

	let symbols = "";
	let bitBuffer = 0;
	let bitCount = 0;
	for (const byte of bytes) {
		bitBuffer = (bitBuffer << 8) | byte;
		bitCount += 8;
		while (bitCount >= 5) {
			symbols += CROCKFORD_ALPHABET[(bitBuffer >> (bitCount - 5)) & 31];
			bitCount -= 5;
			bitBuffer &= (1 << bitCount) - 1;
		}
	}
	if (bitCount > 0) {
		symbols += CROCKFORD_ALPHABET[(bitBuffer << (5 - bitCount)) & 31];
	}

	const groups: Array<string> = [];
	for (let index = 0; index < symbols.length; index += RECOVERY_KEY_GROUP_SIZE) {
		groups.push(symbols.slice(index, index + RECOVERY_KEY_GROUP_SIZE));
	}

	return (groups.join("-"));
};

export const generateRecoveryKey = (): RecoveryKey => {
	const bytes = crypto.getRandomValues(new Uint8Array(RECOVERY_KEY_LENGTH));

	return ({ bytes, formatted: formatRecoveryKey(bytes) });
};

/**
 * Reads a recovery key typed or pasted by the user: case-insensitive, spaces and "-" ignored, I / L read as 1 and O as 0.
 * Returns null for anything that is not exactly 26 symbols of the alphabet with zero padding bits.
 */
export const parseRecoveryKey = (input: string): Uint8Array | null => {
	const symbols = input.toUpperCase().replace(/[\s-]/g, "");
	if (symbols.length !== RECOVERY_KEY_SYMBOL_COUNT) {
		return (null);
	}

	const bytes = new Uint8Array(RECOVERY_KEY_LENGTH);
	let byteIndex = 0;
	let bitBuffer = 0;
	let bitCount = 0;
	for (const symbol of symbols) {
		const symbolValue = CROCKFORD_ALPHABET.indexOf(CROCKFORD_ALIASES[symbol] ?? symbol);
		if (symbolValue === -1) {
			return (null);
		}

		bitBuffer = (bitBuffer << 5) | symbolValue;
		bitCount += 5;
		if (bitCount >= 8) {
			bytes[byteIndex] = (bitBuffer >> (bitCount - 8)) & 0xff;
			byteIndex += 1;
			bitCount -= 8;
			bitBuffer &= (1 << bitCount) - 1;
		}
	}

	return (bitBuffer === 0 ? bytes : null);
};
