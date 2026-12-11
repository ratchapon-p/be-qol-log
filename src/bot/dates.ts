import { addDays, ILocalDate } from "../utils/zonedDate.util";

export const isoDate = (d: ILocalDate): string =>
    `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;

// สัปดาห์เริ่มวันจันทร์ (ISO) นับถึงวันนี้
export const startOfWeek = (today: ILocalDate): ILocalDate => {
    const dayOfWeek = new Date(Date.UTC(today.year, today.month - 1, today.day)).getUTCDay(); // 0 = อาทิตย์
    return addDays(today, -((dayOfWeek + 6) % 7));
};
