import { createLoginToken, LOGIN_TOKEN_TTL_MS, revokeAllSessions } from "../services/session.service";
import { BotContext } from "./context";

// /login /logout: ลิงก์เข้าเว็บใช้ครั้งเดียว (FR-SEC-03) มาถึงตรงนี้ได้เฉพาะเจ้าของในแชตส่วนตัว (bot.ts)
// โทเคนอยู่หลัง # จึงไม่ถูกส่งไปกับ request และไม่ติดใน log ของ server/proxy

export const loginCommand =
    (origin: string | undefined) =>
    async (ctx: BotContext): Promise<void> => {
        if (!origin || !ctx.from) {
            await ctx.reply("ยังไม่ได้ตั้งที่อยู่ของหน้าเว็บ (WEB_BASE_URL) จึงยังเข้าเว็บไม่ได้");
            return;
        }
        const url = `${origin}/login#token=${await createLoginToken(ctx.auth.userId, ctx.from.id)}`;
        const intro = [
            `🔐 ลิงก์เข้าเว็บ ใช้ได้ครั้งเดียว หมดอายุใน ${LOGIN_TOKEN_TTL_MS / 60_000} นาที`,
            "แตะลิงก์เพื่อคัดลอก แล้วเปิดในเบราว์เซอร์ (อย่าส่งต่อให้ใคร)",
            "",
        ].join("\n");
        // ส่งเป็น code: แตะแล้วคัดลอก (Telegram ไม่ทำ localhost ให้กดได้) และปิด preview ไม่ให้ใครเปิดลิงก์แทน
        await ctx.reply(`${intro}\n${url}`, {
            entities: [{ type: "code", offset: intro.length + 1, length: url.length }],
            link_preview_options: { is_disabled: true },
        });
    };

export const logoutCommand = async (ctx: BotContext): Promise<void> => {
    const count = await revokeAllSessions(ctx.auth.userId);
    await ctx.reply(count > 0 ? `🔒 ออกจากระบบเว็บทุกเครื่องแล้ว (${count})` : "🔒 ไม่มีเครื่องไหนเข้าสู่ระบบอยู่ (ยกเลิกลิงก์ที่ค้างให้แล้ว)");
};
