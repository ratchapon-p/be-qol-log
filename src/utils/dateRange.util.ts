import { AppError } from "./appError.util";
import { ILocalDate, addDays, getLocalDate, localTimeToUtc } from "./zonedDate.util";

// แปลงขอบเขตวันที่จาก query ให้เป็นช่วง [from, to) ของเวลา UTC ตามเขตเวลาของผู้ใช้
//   "2026-12-09"            from = 00:00 วันนั้น, to = 00:00 วันถัดไป (ครอบทั้งวัน: to แบบวันที่ "รวม" วันนั้น)
//   ISO instant (มี Z/offset) ใช้ตรงๆ; from รวม, to ไม่รวม

export interface IDateRange {
    from: Date;
    to: Date; // ไม่รวม
}

export const MAX_SUMMARY_DAYS = 366;
const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const toLocalDate = (value: string): ILocalDate | null => {
    const m = DATE_ONLY_RE.exec(value);
    return m ? { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) } : null;
};

export const resolveBound = (value: string, role: "from" | "to", timezone: string): Date => {
    const local = toLocalDate(value);
    if (!local) return new Date(value);
    return localTimeToUtc(role === "from" ? local : addDays(local, 1), 0, 0, timezone);
};

// ใช้กับรายการ: ระบุได้ข้างเดียว
export const resolveOptionalRange = (
    input: { from?: string; to?: string },
    timezone: string,
): { from?: Date; to?: Date } => {
    const from = input.from === undefined ? undefined : resolveBound(input.from, "from", timezone);
    const to = input.to === undefined ? undefined : resolveBound(input.to, "to", timezone);
    if (from && to && from.getTime() >= to.getTime()) {
        throw new AppError(400, "INVALID_RANGE", "from must be before to");
    }
    return { from, to };
};

export interface ISummaryPeriod {
    current: IDateRange;
    previous: IDateRange;
}

const shiftMonth = (year: number, month: number, delta: number): { year: number; month: number } => {
    const index = year * 12 + (month - 1) + delta;
    return { year: Math.floor(index / 12), month: (index % 12) + 1 };
};

const monthRange = (year: number, month: number, timezone: string): IDateRange => {
    const next = shiftMonth(year, month, 1);
    return {
        from: localTimeToUtc({ year, month, day: 1 }, 0, 0, timezone),
        to: localTimeToUtc({ year: next.year, month: next.month, day: 1 }, 0, 0, timezone),
    };
};

// ช่วงของสรุปยอด + ช่วงก่อนหน้าที่ใช้เทียบ (FR-WEB-01)
//   month "YYYY-MM" หรือไม่ระบุอะไรเลย (= เดือนปัจจุบันตามเขตเวลาผู้ใช้): เทียบกับเดือนปฏิทินก่อนหน้า
//   from/to กำหนดเอง: เทียบกับช่วงที่ยาวเท่ากันและต่อติดก่อนหน้า (ถ้าคร่อมรอยต่อ DST อาจคลาดชั่วโมงเดียว)
export const resolveSummaryPeriod = (
    input: { month?: string; from?: string; to?: string },
    timezone: string,
    now: Date,
): ISummaryPeriod => {
    if (input.from !== undefined && input.to !== undefined) {
        const current = {
            from: resolveBound(input.from, "from", timezone),
            to: resolveBound(input.to, "to", timezone),
        };
        const length = current.to.getTime() - current.from.getTime();
        if (length <= 0) throw new AppError(400, "INVALID_RANGE", "from must be before to");
        if (length > MAX_SUMMARY_DAYS * DAY_MS + DAY_MS / 2) {
            throw new AppError(400, "RANGE_TOO_LARGE", `range must not exceed ${MAX_SUMMARY_DAYS} days`);
        }
        return { current, previous: { from: new Date(current.from.getTime() - length), to: current.from } };
    }

    let year: number;
    let month: number;
    if (input.month !== undefined) {
        [year, month] = input.month.split("-").map(Number);
    } else {
        ({ year, month } = getLocalDate(now, timezone));
    }
    const previous = shiftMonth(year, month, -1);
    return { current: monthRange(year, month, timezone), previous: monthRange(previous.year, previous.month, timezone) };
};
