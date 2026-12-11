import { InlineKeyboard } from "grammy";
import { IAuthContext } from "../interfaces/auth.interface";
import { ICategoryDto, listCategories } from "../services/category.service";
import { IEntryDto } from "../services/entry.service";
import { formatEntryConfirmation, isUncertainCategory } from "./format";
import { categoryKeyboard, entryKeyboard } from "./keyboards";

export interface IView {
    text: string;
    reply_markup: InlineKeyboard;
}

// ชื่อหมวดต้องหาได้แม้หมวดถูก archive ไปแล้ว (รายการเก่ายังอ้างถึง) แต่ตัวเลือกให้เปลี่ยนใช้เฉพาะหมวดที่ยังใช้ได้
export const loadCategories = (auth: IAuthContext): Promise<ICategoryDto[]> =>
    listCategories(auth.userId, { includeArchived: true });

export const choosableCategories = (categories: readonly ICategoryDto[], entry: IEntryDto): ICategoryDto[] =>
    categories.filter((c) => c.archivedAt === undefined && c.type === entry.type);

// ข้อความ + ปุ่มของรายการเดียว; askCategory = เพิ่งบันทึกแล้วเดาหมวดไม่ออก → ให้ปุ่มเลือกหมวดขึ้นก่อน (FR-CAP-04)
export const singleEntryView = (
    entry: IEntryDto,
    categories: readonly ICategoryDto[],
    auth: IAuthContext,
    now: Date,
    askCategory = false,
): IView => {
    const uncertain = askCategory && isUncertainCategory(entry, categories);
    return {
        text: formatEntryConfirmation(entry, { categories, timezone: auth.timezone, now, uncertain }),
        reply_markup: uncertain
            ? categoryKeyboard(entry.id, choosableCategories(categories, entry), "actions")
            : entryKeyboard(entry.id),
    };
};
