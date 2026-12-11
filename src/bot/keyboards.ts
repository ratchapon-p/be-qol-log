import { InlineKeyboard } from "grammy";
import { ICategoryDto } from "../services/category.service";
import { IEntryDto } from "../services/entry.service";
import { encodeCallback } from "./callbackData";
import { truncate } from "./format";

// รายการเดียว: แก้หมวด / แก้ยอด / ลบ (FR-CAP-03)
export const entryKeyboard = (entryId: string): InlineKeyboard =>
    new InlineKeyboard()
        .text("📂 เปลี่ยนหมวด", encodeCallback({ kind: "chooseCategory", entryId }))
        .text("✏️ แก้ยอด", encodeCallback({ kind: "editAmount", entryId }))
        .text("🗑 ลบ", encodeCallback({ kind: "delete", entryId }));

// ปุ่มเลือกหมวด 2 คอลัมน์; bottom = "cancel" กลับไปปุ่มปกติ, "actions" ใช้ตอนบอทถามหมวดครั้งแรก (ยังแก้ยอด/ลบได้)
export const categoryKeyboard = (
    entryId: string,
    categories: readonly ICategoryDto[],
    bottom: "cancel" | "actions",
): InlineKeyboard => {
    const keyboard = new InlineKeyboard();
    categories.forEach((c, i) => {
        keyboard.text(truncate(`${c.icon ?? "📂"} ${c.name}`, 24), encodeCallback({ kind: "setCategory", entryId, categoryId: c.id }));
        if (i % 2 === 1) keyboard.row();
    });
    if (categories.length % 2 === 1) keyboard.row();
    if (bottom === "cancel") {
        keyboard.text("↩️ ยกเลิก", encodeCallback({ kind: "cancel", entryId }));
    } else {
        keyboard
            .text("✏️ แก้ยอด", encodeCallback({ kind: "editAmount", entryId }))
            .text("🗑 ลบ", encodeCallback({ kind: "delete", entryId }));
    }
    return keyboard;
};

export const restoreKeyboard = (entryId: string): InlineKeyboard =>
    new InlineKeyboard().text("↩️ กู้คืน", encodeCallback({ kind: "restore", entryId }));

// หลายรายการในข้อความเดียว: ปุ่มลบรายการละหนึ่งแถว
export const batchKeyboard = (entries: readonly IEntryDto[]): InlineKeyboard => {
    const keyboard = new InlineKeyboard();
    entries.forEach((entry, i) => {
        if (i > 0) keyboard.row(); // ไม่ปิดท้ายด้วยแถวว่าง (Telegram อาจปฏิเสธ)
        keyboard.text(`🗑 ลบ ${i + 1}. ${truncate(entry.title, 20)}`, encodeCallback({ kind: "deleteFromBatch", entryId: entry.id }));
    });
    return keyboard;
};
