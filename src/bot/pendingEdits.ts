// สถานะ "กำลังรอยอดใหม่" หลังผู้ใช้กดปุ่มแก้ยอด: บอทส่งข้อความถามแบบ force reply แล้วจำว่าข้อความถามนั้น (chat + message id)
// เป็นของรายการไหน ผู้ใช้ต้องตอบ (reply) ข้อความนั้น ข้อความธรรมดาที่ไม่ใช่การตอบจึงยังเป็นการบันทึกรายการใหม่ ไม่กำกวม
// เก็บในหน่วยความจำของ process เดียว: restart แล้วหาย (ผู้ใช้แค่กดแก้ยอดใหม่) มีอายุและจำนวนจำกัด

export interface IPendingEdit {
    // "meal" = แก้แคลอรี่ (entryId คือ id ของมื้อ) ไม่ระบุ = แก้ยอดเงินของรายการ
    kind?: "meal";
    entryId: string;
    // ข้อความยืนยันเดิมที่มีปุ่ม (ไว้แก้ข้อความให้ตรงยอดใหม่) ไม่มี = ไม่แก้
    confirmMessageId?: number;
}

interface IStored extends IPendingEdit {
    expiresAt: number;
}

export class PendingEdits {
    private readonly items = new Map<string, IStored>();

    constructor(
        private readonly ttlMs: number = 10 * 60_000,
        private readonly maxSize: number = 100,
    ) {}

    private key(chatId: number, promptMessageId: number): string {
        return `${chatId}:${promptMessageId}`;
    }

    set(chatId: number, promptMessageId: number, edit: IPendingEdit, now: number = Date.now()): void {
        const key = this.key(chatId, promptMessageId);
        this.items.delete(key);
        this.items.set(key, { ...edit, expiresAt: now + this.ttlMs });
        while (this.items.size > this.maxSize) {
            const oldest = this.items.keys().next();
            if (oldest.done) break;
            this.items.delete(oldest.value);
        }
    }

    get(chatId: number, promptMessageId: number, now: number = Date.now()): IPendingEdit | undefined {
        const key = this.key(chatId, promptMessageId);
        const stored = this.items.get(key);
        if (!stored) return undefined;
        if (stored.expiresAt <= now) {
            this.items.delete(key);
            return undefined;
        }
        return {
            ...(stored.kind ? { kind: stored.kind } : {}),
            entryId: stored.entryId,
            confirmMessageId: stored.confirmMessageId,
        };
    }

    delete(chatId: number, promptMessageId: number): void {
        this.items.delete(this.key(chatId, promptMessageId));
    }

    get size(): number {
        return this.items.size;
    }
}
