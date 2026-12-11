// rate limiter แบบ fixed window เก็บในหน่วยความจำของ process (FR-SEC-05)
// พอสำหรับระบบส่วนตัวที่รัน instance เดียว (docker-compose): ถ้าวันหนึ่งรันหลาย instance ต้องย้ายตัวนับไป Redis/Mongo
// เป็น class ธรรมดาที่รับเวลาเข้ามาเอง จึงทดสอบได้โดยไม่ต้องรอจริง

export interface IRateLimiterOptions {
    windowMs: number;
    max: number;
    // กันตัวนับโตไม่จำกัดเมื่อมี key แปลกๆ เข้ามาเรื่อยๆ (เกินแล้วทิ้ง key ที่เก่าสุด)
    maxKeys?: number;
}

export interface IRateLimitResult {
    allowed: boolean;
    remaining: number;
    retryAfterSeconds: number;
}

interface IBucket {
    count: number;
    resetAt: number;
}

export class FixedWindowRateLimiter {
    private readonly buckets = new Map<string, IBucket>();
    private readonly maxKeys: number;

    constructor(private readonly options: IRateLimiterOptions) {
        this.maxKeys = options.maxKeys ?? 10_000;
    }

    get max(): number {
        return this.options.max;
    }

    // นับ 1 ครั้ง: allowed = ยังอยู่ในโควตา (ครั้งที่ max พอดียังผ่าน ครั้งที่ max+1 ไม่ผ่าน)
    hit(key: string, now: number = Date.now()): IRateLimitResult {
        let bucket = this.live(key, now);
        if (!bucket) {
            this.makeRoom(now);
            bucket = { count: 0, resetAt: now + this.options.windowMs };
            this.buckets.set(key, bucket);
        }
        bucket.count += 1;
        return this.result(bucket, bucket.count <= this.options.max, now);
    }

    // ดูสถานะโดยไม่นับ: allowed = ยังนับเพิ่มได้อีกอย่างน้อย 1 ครั้ง (ใช้กับตัวนับ "ความล้มเหลว" ที่นับเฉพาะตอนพลาด)
    peek(key: string, now: number = Date.now()): IRateLimitResult {
        const bucket = this.live(key, now) ?? { count: 0, resetAt: now + this.options.windowMs };
        return this.result(bucket, bucket.count < this.options.max, now);
    }

    reset(key: string): void {
        this.buckets.delete(key);
    }

    clear(): void {
        this.buckets.clear();
    }

    get size(): number {
        return this.buckets.size;
    }

    private live(key: string, now: number): IBucket | undefined {
        const bucket = this.buckets.get(key);
        if (bucket && bucket.resetAt <= now) {
            this.buckets.delete(key);
            return undefined;
        }
        return bucket;
    }

    private result(bucket: IBucket, allowed: boolean, now: number): IRateLimitResult {
        return {
            allowed,
            remaining: Math.max(0, this.options.max - bucket.count),
            retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
        };
    }

    private makeRoom(now: number): void {
        if (this.buckets.size < this.maxKeys) return;
        for (const [key, bucket] of this.buckets) {
            if (bucket.resetAt <= now) this.buckets.delete(key);
        }
        // ยังเต็มอยู่ = ทิ้งตัวที่เก่าสุด (Map เรียงตามลำดับที่ใส่)
        while (this.buckets.size >= this.maxKeys) {
            const oldest = this.buckets.keys().next();
            if (oldest.done) break;
            this.buckets.delete(oldest.value);
        }
    }
}
