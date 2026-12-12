const ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";

let lastTime = -1;
const lastRandom = new Uint8Array(16);

/**
 * A 26-character id that sorts by creation time: 10 characters of
 * milliseconds, then 80 random bits (the ULID layout, lower case). Within
 * one millisecond an isolate increments the random part instead, so ids
 * it makes sort in the order it made them.
 */
export function newId(now = Date.now()): string {
	if (now > lastTime) {
		lastTime = now;
		for (const [i, byte] of crypto
			.getRandomValues(new Uint8Array(16))
			.entries()) {
			lastRandom[i] = byte % 32;
		}
	} else {
		// Same millisecond, or the clock stepped back: count up.
		let i = 15;
		while (i >= 0 && lastRandom[i] === 31) lastRandom[i--] = 0;
		if (i >= 0) lastRandom[i]!++;
	}
	let id = "";
	for (let i = 0, time = lastTime; i < 10; i++) {
		id = ALPHABET[time % 32] + id;
		time = Math.floor(time / 32);
	}
	for (const digit of lastRandom) id += ALPHABET[digit];
	return id;
}
