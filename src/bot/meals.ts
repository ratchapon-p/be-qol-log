import { Api, Filter } from "grammy";
import { EstimateError, IFoodEstimate, IFoodEstimateInput, IFoodEstimator } from "../services/calorieEstimator.service";
import {
    confirmMeal,
    consumeAiQuota,
    countDraftMeals,
    createMeal,
    deleteMeal,
    findMealByExternalId,
    getMeal,
    IMealDto,
    listConfirmedMeals,
    restoreMeal,
    setMealKcal,
} from "../services/meal.service";
import { AppError } from "../utils/appError.util";
import { resolveBound } from "../utils/dateRange.util";
import { logger } from "../utils/logger.util";
import { getLocalDate, ILocalDate } from "../utils/zonedDate.util";
import { MealCallbackAction } from "./callbackData";
import { BotContext, ignoringEditErrors, messageTime } from "./context";
import { isoDate, startOfWeek } from "./dates";
import { parseEatText, parseKcalReply } from "./eatInput";
import {
    AI_DISABLED_TEXT,
    AI_FAILURE_TEXT,
    AI_QUOTA_TEXT,
    deletedMealView,
    EAT_HELP_TEXT,
    formatCalorieReport,
    formatEatAsk,
    formatKcal,
    KCAL_REPLY_ASK_TEXT,
    MEAL_GONE_TEXT,
    mealView,
    NOT_FOOD_TEXT,
} from "./mealFormat";
import { PendingEdits } from "./pendingEdits";
import { redactSecrets } from "./redact";

// ส่วนแคลอรี่ของบอท: /eat /cal รูปอาหาร และปุ่ม ผ่าน allowlist ใน bot.ts มาแล้วทั้งหมด

export type PhotoDownloader = (api: Api, fileId: string) => Promise<Buffer>;

export interface ICalorieDeps {
    // null = ปิด AI (กรอกเองได้อย่างเดียว)
    estimator: IFoodEstimator | null;
    dailyLimit: number;
    downloadPhoto: PhotoDownloader;
}

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

// URL ดาวน์โหลดมี token ของบอทอยู่: ห้าม log URL และ error ต้องผ่าน redactSecrets ก่อนลง log
export const createTelegramDownloader =
    (token: string): PhotoDownloader =>
    async (api, fileId) => {
        const file = await api.getFile(fileId);
        if (!file.file_path) throw new Error("telegram returned no file path");
        const res = await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`, {
            signal: AbortSignal.timeout(15_000),
        });
        if (!res.ok) throw new Error(`telegram file download failed with status ${res.status}`);
        const data = Buffer.from(await res.arrayBuffer());
        if (data.length > MAX_PHOTO_BYTES) throw new Error("photo is too large");
        return data;
    };

const dayRange = (from: ILocalDate, to: ILocalDate, timezone: string): [Date, Date] => [
    resolveBound(isoDate(from), "from", timezone),
    resolveBound(isoDate(to), "to", timezone),
];

// มุมมองของมื้อ + ยอดรวมของวันที่กิน (เฉพาะมื้อที่นับแล้ว)
const viewWithDayTotal = async (ctx: BotContext, meal: IMealDto) => {
    if (meal.status === "draft") return mealView(meal);
    const { userId, timezone } = ctx.auth;
    const day = getLocalDate(new Date(meal.eatenAt), timezone);
    const meals = await listConfirmedMeals(userId, ...dayRange(day, day, timezone));
    return mealView(
        meal,
        meals.reduce((sum, m) => sum + m.totalKcal, 0),
    );
};

export const replyMeal = async (ctx: BotContext, meal: IMealDto): Promise<void> => {
    const view = meal.deletedAt ? deletedMealView(meal) : await viewWithDayTotal(ctx, meal);
    await ctx.reply(view.text, { reply_markup: view.reply_markup });
};

const externalId = (ctx: BotContext): string => `tg:${ctx.update.update_id}:0`;

interface IEstimateOptions {
    externalId?: string;
    eatenAt?: Date;
    // จดรายจ่ายไปแล้วในข้อความเดียวกัน: AI ปิดอยู่หรือของนั้นไม่ใช่อาหาร ให้เงียบ ไม่รบกวนทุกครั้งที่จดค่าของ
    afterExpense?: boolean;
}

// ประเมินด้วย AI แล้วบันทึกเป็น draft; loadInput เรียกหลังผ่านการตรวจแล้วเท่านั้น (ไม่ดาวน์โหลดรูปฟรี)
export const runEstimate = async (
    ctx: BotContext,
    deps: ICalorieDeps,
    loadInput: () => Promise<IFoodEstimateInput>,
    options: IEstimateOptions = {},
): Promise<void> => {
    const { auth } = ctx;
    const id = options.externalId ?? externalId(ctx);
    // Telegram ส่ง update ซ้ำ: ตอบมื้อเดิม ไม่เรียก AI ซ้ำ
    const existing = await findMealByExternalId(auth.userId, id);
    if (existing) {
        await replyMeal(ctx, existing);
        return;
    }
    if (!deps.estimator) {
        if (!options.afterExpense) await ctx.reply(AI_DISABLED_TEXT);
        return;
    }

    const eatenAt = options.eatenAt ?? messageTime(ctx);
    const day = isoDate(getLocalDate(new Date(), auth.timezone));
    if (!(await consumeAiQuota(auth.userId, day, deps.dailyLimit))) {
        await ctx.reply(AI_QUOTA_TEXT);
        return;
    }
    await ctx.replyWithChatAction("typing");

    let estimate: IFoodEstimate;
    try {
        estimate = await deps.estimator.estimate(await loadInput());
    } catch (err) {
        const reason = err instanceof EstimateError ? err.reason : "unavailable";
        logger.error("[Bot] calorie estimate failed", {
            reason,
            error: redactSecrets(err instanceof Error ? err.message : String(err)),
        });
        await ctx.reply(AI_FAILURE_TEXT[reason]);
        return;
    }
    if (estimate.items.length === 0) {
        if (!options.afterExpense) await ctx.reply(NOT_FOOD_TEXT);
        return;
    }

    const meal = await createMeal(auth.userId, {
        source: "ai",
        items: estimate.items,
        aiModel: estimate.model,
        eatenAt,
        externalId: id,
    });
    await replyMeal(ctx, meal);
};

// /eat <อาหาร> [kcal]
export const eatCommand =
    (deps: ICalorieDeps) =>
    async (ctx: BotContext): Promise<void> => {
        const input = parseEatText(typeof ctx.match === "string" ? ctx.match : "");
        switch (input.kind) {
            case "help":
                await ctx.reply(EAT_HELP_TEXT);
                return;
            case "ask":
                await ctx.reply(formatEatAsk(input.reason));
                return;
            case "manual": {
                const meal = await createMeal(ctx.auth.userId, {
                    source: "manual",
                    items: input.items,
                    eatenAt: messageTime(ctx),
                    externalId: externalId(ctx),
                });
                await replyMeal(ctx, meal);
                return;
            }
            case "estimate":
                await runEstimate(ctx, deps, async () => ({ description: input.description }));
        }
    };

// รูปอาหาร (FR-CAL-02): ใช้ขนาดใหญ่สุดที่ Telegram ย่อไว้ให้ ไม่เก็บรูปลงดิสก์หรือฐานข้อมูล (FR-CAL-07)
export const createPhotoHandler =
    (deps: ICalorieDeps) =>
    async (ctx: Filter<BotContext, "message:photo">): Promise<void> => {
        const { photo, caption } = ctx.message;
        const largest = photo[photo.length - 1];
        const description = caption?.replace(/^\/eat(@\w+)?/i, "").trim().slice(0, 500);
        await runEstimate(ctx, deps, async () => ({
            image: { data: await deps.downloadPhoto(ctx.api, largest.file_id), mediaType: "image/jpeg" },
            ...(description ? { description } : {}),
        }));
    };

// /cal: ยอดวันนี้และสัปดาห์นี้ (FR-CAL-05)
export const calCommand = async (ctx: BotContext): Promise<void> => {
    const { userId, timezone } = ctx.auth;
    const today = getLocalDate(messageTime(ctx), timezone);
    const weekStart = startOfWeek(today);
    const range = dayRange(weekStart, today, timezone);
    const [meals, drafts] = await Promise.all([listConfirmedMeals(userId, ...range), countDraftMeals(userId, ...range)]);
    await ctx.reply(formatCalorieReport(meals, { today, weekStart, timezone, drafts }));
};

type CallbackContext = Filter<BotContext, "callback_query:data">;

export const handleMealCallback = async (
    ctx: CallbackContext,
    pending: PendingEdits,
    action: MealCallbackAction,
): Promise<void> => {
    const { userId } = ctx.auth;
    const edit = async (view: ReturnType<typeof mealView>) =>
        ignoringEditErrors(() => ctx.editMessageText(view.text, { reply_markup: view.reply_markup }));

    switch (action.kind) {
        case "mealConfirm":
            await edit(await viewWithDayTotal(ctx, await confirmMeal(userId, action.mealId)));
            return;
        case "mealDelete":
            await edit(deletedMealView(await deleteMeal(userId, action.mealId)));
            return;
        case "mealRestore":
            await edit(await viewWithDayTotal(ctx, await restoreMeal(userId, action.mealId)));
            return;
        case "mealEdit": {
            const meal = await getMeal(userId, action.mealId);
            const prompt = await ctx.reply(
                `✏️ พิมพ์แคลอรี่ใหม่ (ตอนนี้ ${formatKcal(meal.totalKcal)}) ตอบข้อความนี้ เช่น 450`,
                { reply_markup: { force_reply: true, input_field_placeholder: "kcal เช่น 450", selective: true } },
            );
            pending.set(prompt.chat.id, prompt.message_id, {
                kind: "meal",
                entryId: meal.id,
                confirmMessageId: ctx.callbackQuery.message?.message_id,
            });
        }
    }
};

// ตอบ (reply) ข้อความ "พิมพ์แคลอรี่ใหม่"
export const applyKcalReply = async (
    ctx: Filter<BotContext, "message:text">,
    pending: PendingEdits,
    promptMessageId: number,
    edit: { entryId: string; confirmMessageId?: number },
): Promise<void> => {
    const kcal = parseKcalReply(ctx.message.text);
    if (kcal === null) {
        await ctx.reply(KCAL_REPLY_ASK_TEXT);
        return;
    }

    let meal: IMealDto;
    try {
        meal = await setMealKcal(ctx.auth.userId, edit.entryId, kcal);
    } catch (err) {
        if (err instanceof AppError && err.code === "MEAL_NOT_FOUND") {
            pending.delete(ctx.chat.id, promptMessageId);
            await ctx.reply(MEAL_GONE_TEXT);
            return;
        }
        throw err;
    }
    pending.delete(ctx.chat.id, promptMessageId);

    if (edit.confirmMessageId !== undefined) {
        const view = await viewWithDayTotal(ctx, meal);
        const messageId = edit.confirmMessageId;
        await ignoringEditErrors(() =>
            ctx.api.editMessageText(ctx.chat.id, messageId, view.text, { reply_markup: view.reply_markup }),
        );
    }
    await ctx.reply(`✏️ แก้เป็น ${formatKcal(meal.totalKcal)} kcal แล้ว`);
};
