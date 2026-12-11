// ช่วยคำนวณ "วัน" ตาม timezone ของผู้ใช้ (เวลาเก็บเป็น UTC เสมอ — CLAUDE.md ข้อ 3)
// ใช้ Intl อย่างเดียว ไม่พึ่ง library; timezone ต้องเป็น IANA ที่ถูกต้อง ไม่งั้น Intl โยน RangeError

export interface ILocalDate {
    year: number;
    month: number; // 1-12
    day: number; // 1-31
}

interface ILocalDateTimeParts extends ILocalDate {
    hour: number;
    minute: number;
    second: number;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timeZone: string): Intl.DateTimeFormat {
    let formatter = formatterCache.get(timeZone);
    if (!formatter) {
        formatter = new Intl.DateTimeFormat("en-US", {
            timeZone,
            hourCycle: "h23",
            year: "numeric",
            month: "numeric",
            day: "numeric",
            hour: "numeric",
            minute: "numeric",
            second: "numeric",
        });
        formatterCache.set(timeZone, formatter);
    }
    return formatter;
}

function getLocalParts(instantMs: number, timeZone: string): ILocalDateTimeParts {
    const parts = getFormatter(timeZone).formatToParts(new Date(instantMs));
    const read = (type: Intl.DateTimeFormatPartTypes): number => Number(parts.find((p) => p.type === type)?.value);
    return {
        year: read("year"),
        month: read("month"),
        day: read("day"),
        // กันบางสภาพแวดล้อมที่คืน "24" ตอนเที่ยงคืน
        hour: read("hour") % 24,
        minute: read("minute"),
        second: read("second"),
    };
}

// วันที่ (ปฏิทิน) ของ instant นั้นในเขตเวลาที่ระบุ
export function getLocalDate(instant: Date, timeZone: string): ILocalDate {
    const { year, month, day } = getLocalParts(instant.getTime(), timeZone);
    return { year, month, day };
}

// ส่วนต่างระหว่างเวลาท้องถิ่นกับ UTC ณ instant นั้น (มิลลิวินาที, บวกเมื่ออยู่ทางตะวันออกของ UTC)
function getOffsetMs(instantMs: number, timeZone: string): number {
    const p = getLocalParts(instantMs, timeZone);
    const localAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    return localAsUtc - Math.floor(instantMs / 1000) * 1000;
}

// เวลาท้องถิ่น (วัน + ชั่วโมง:นาที) ในเขตเวลานั้น → instant (UTC)
export function localTimeToUtc(localDate: ILocalDate, hour: number, minute: number, timeZone: string): Date {
    const guess = Date.UTC(localDate.year, localDate.month - 1, localDate.day, hour, minute);
    const firstOffset = getOffsetMs(guess, timeZone);
    let utc = guess - firstOffset;
    // ถ้า offset ต่างกัน แปลว่าคร่อมรอยต่อ DST ให้ใช้ offset ณ เวลาที่คำนวณได้
    const secondOffset = getOffsetMs(utc, timeZone);
    if (secondOffset !== firstOffset) utc = guess - secondOffset;
    return new Date(utc);
}

export function addDays(localDate: ILocalDate, days: number): ILocalDate {
    const shifted = new Date(Date.UTC(localDate.year, localDate.month - 1, localDate.day + days));
    return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate() };
}

export function isValidLocalDate(year: number, month: number, day: number): boolean {
    if (month < 1 || month > 12 || day < 1) return false;
    const probe = new Date(Date.UTC(year, month - 1, day));
    return probe.getUTCFullYear() === year && probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day;
}

// <0 เมื่อ a ก่อน b, 0 เมื่อวันเดียวกัน, >0 เมื่อ a หลัง b
export function compareLocalDate(a: ILocalDate, b: ILocalDate): number {
    return a.year - b.year || a.month - b.month || a.day - b.day;
}
