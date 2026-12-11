import { Context, GrammyError } from "grammy";
import { IAuthContext } from "../interfaces/auth.interface";

// ctx.auth ถูกตั้งโดย middleware allowlist ใน bot.ts ก่อนถึง handler ใดๆ (FR-SEC-01): handler อ่านได้โดยไม่ต้องเช็กซ้ำ
export type BotContext = Context & { auth: IAuthContext };

// แก้ข้อความ/ปุ่มซ้ำด้วยเนื้อหาเดิม หรือข้อความถูกลบไปแล้ว ไม่ใช่ความผิดพลาดที่ต้องแจ้งผู้ใช้
export const isIgnorableEditError = (err: unknown): boolean =>
    err instanceof GrammyError &&
    err.error_code === 400 &&
    /message is not modified|message to edit not found|message can't be edited/i.test(err.description);

export const ignoringEditErrors = async (action: () => Promise<unknown>): Promise<void> => {
    try {
        await action();
    } catch (err) {
        if (!isIgnorableEditError(err)) throw err;
    }
};

// เวลาของข้อความตามที่ Telegram บันทึก (ไม่ใช่เวลาที่ประมวลผล): update ที่ถูกส่งซ้ำจะแปลวันที่ "วันนี้/เมื่อวาน" ได้ผลเดิม
export const messageTime = (ctx: BotContext): Date =>
    ctx.message?.date === undefined ? new Date() : new Date(ctx.message.date * 1000);
