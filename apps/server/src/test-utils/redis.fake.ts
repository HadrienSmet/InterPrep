import Redis from "ioredis";

type HashValue = string | number;

/**
 * Minimal in-memory implementation of the ioredis hash commands used by the app.
 * Mirrors real Redis semantics that matter for tests (e.g. EXPIRE on a missing key is a no-op returning 0).
 * Every command is a jest.fn() so calls can be asserted.
 */
export class RedisFake {
    private readonly hashes = new Map<string, Map<string, string>>();
    private readonly ttls = new Map<string, number>();

    readonly del = jest.fn(async (...keys: Array<string>) => {
        let deletedCount = 0;
        for (const key of keys) {
            if (this.hashes.delete(key)) deletedCount++;
            this.ttls.delete(key);
        }

        return (deletedCount);
    });
    readonly exists = jest.fn(async (key: string) => (this.hashes.has(key) ? 1 : 0));
    readonly expire = jest.fn(async (key: string, seconds: number) => {
        if (!this.hashes.has(key)) return (0);
        this.ttls.set(key, seconds);

        return (1);
    });
    readonly hexists = jest.fn(async (key: string, field: string) => (this.hashes.get(key)?.has(field) ? 1 : 0));
    readonly hget = jest.fn(async (key: string, field: string) => (this.hashes.get(key)?.get(field) ?? null));
    readonly hgetall = jest.fn(async (key: string) => Object.fromEntries(this.hashes.get(key) ?? new Map<string, string>()));
    readonly hincrby = jest.fn(async (key: string, field: string, increment: number) => {
        const hash = this.getOrCreateHash(key);
        const value = Number(hash.get(field) ?? 0) + increment;
        hash.set(field, String(value));

        return (value);
    });
    readonly hmset = jest.fn(async (key: string, values: Record<string, HashValue>) => {
        const hash = this.getOrCreateHash(key);
        for (const [field, value] of Object.entries(values)) hash.set(field, String(value));

        return ("OK");
    });
    readonly hset = jest.fn(async (key: string, field: string, value: HashValue) => {
        const hash = this.getOrCreateHash(key);
        const isNewField = !hash.has(field);
        hash.set(field, String(value));

        return (isNewField ? 1 : 0);
    });

    /** Returns the TTL set on a key, or undefined when the key has none (would live forever) */
    ttlOf(key: string): number | undefined {
        return (this.ttls.get(key));
    }

    hasKey(key: string): boolean {
        return (this.hashes.has(key));
    }

    asRedis(): Redis {
        return (this as unknown as Redis);
    }

    private getOrCreateHash(key: string): Map<string, string> {
        const existing = this.hashes.get(key);
        if (existing) return (existing);

        const created = new Map<string, string>();
        this.hashes.set(key, created);

        return (created);
    }
}
