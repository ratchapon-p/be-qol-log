import { Types } from "mongoose";
import { IMeal, IMealItem, MealSource, MealStatus } from "../interfaces/meal.interface";
import { AiUsage, Meal } from "../models";
import { AppError, isDuplicateKeyError } from "../utils/appError.util";

export interface IMealDto {
    id: string;
    status: MealStatus;
    source: MealSource;
    items: IMealItem[];
    totalKcal: number;
    aiKcal?: number;
    aiModel?: string;
    eatenAt: string;
    deletedAt?: string;
}

type MealRecord = IMeal & { _id: Types.ObjectId };

const toMealDto = (m: MealRecord): IMealDto => ({
    id: m._id.toString(),
    status: m.status,
    source: m.source,
    items: m.items.map((i) => ({ name: i.name, ...(i.portion ? { portion: i.portion } : {}), kcal: i.kcal })),
    totalKcal: m.totalKcal,
    ...(m.aiKcal == null ? {} : { aiKcal: m.aiKcal }),
    ...(m.aiModel === undefined ? {} : { aiModel: m.aiModel }),
    eatenAt: m.eatenAt.toISOString(),
    ...(m.deletedAt == null ? {} : { deletedAt: m.deletedAt.toISOString() }),
});

const notFound = () => new AppError(404, "MEAL_NOT_FOUND", "Meal not found");

const sumKcal = (items: readonly IMealItem[]): number => items.reduce((sum, i) => sum + i.kcal, 0);

export interface ICreateMealInput {
    source: MealSource;
    items: IMealItem[];
    eatenAt: Date;
    externalId?: string;
    aiModel?: string;
}

// ผลจาก AI เป็น draft เสมอ (ต้องยืนยันก่อนนับ FR-CAL-04) ส่วนที่คนกรอกเองนับทันที
// externalId ซ้ำ = คืนมื้อเดิมโดยไม่สร้างซ้ำ
export const createMeal = async (userId: Types.ObjectId, input: ICreateMealInput): Promise<IMealDto> => {
    const totalKcal = sumKcal(input.items);
    try {
        const doc = await Meal.create({
            ...input,
            userId,
            totalKcal,
            status: input.source === "ai" ? "draft" : "confirmed",
            ...(input.source === "ai" ? { aiKcal: totalKcal } : {}),
        });
        return toMealDto(doc.toObject() as MealRecord);
    } catch (err) {
        if (input.externalId !== undefined && isDuplicateKeyError(err, "externalId")) {
            const existing = await findMealByExternalId(userId, input.externalId);
            if (existing) return existing;
        }
        throw err;
    }
};

// ไม่กรอง deletedAt โดยตั้งใจ: unique index ครอบมื้อที่ soft delete แล้วด้วย
export const findMealByExternalId = async (userId: Types.ObjectId, externalId: string): Promise<IMealDto | null> => {
    const meal = await Meal.findOne({ userId, externalId }).lean();
    return meal ? toMealDto(meal) : null;
};

export const getMeal = async (userId: Types.ObjectId, id: string): Promise<IMealDto> => {
    const meal = await Meal.findOne({ _id: id, userId, deletedAt: null }).lean();
    if (!meal) throw notFound();
    return toMealDto(meal);
};

export const confirmMeal = async (userId: Types.ObjectId, id: string): Promise<IMealDto> => {
    const meal = await Meal.findOneAndUpdate(
        { _id: id, userId, deletedAt: null },
        { $set: { status: "confirmed" } },
        { returnDocument: "after" },
    ).lean();
    if (!meal) throw notFound();
    return toMealDto(meal);
};

export interface IUpdateMealInput {
    // แก้ได้เฉพาะมื้อที่มีรายการเดียว (หลายรายการไม่รู้ว่าหมายถึงชื่อไหน)
    name?: string;
    totalKcal?: number;
    eatenAt?: Date;
    status?: "confirmed";
}

// ผู้ใช้แก้ยอด = ยืนยันไปในตัว; aiKcal คงค่าเดิมไว้เทียบ
export const updateMeal = async (userId: Types.ObjectId, id: string, patch: IUpdateMealInput): Promise<IMealDto> => {
    const meal = await Meal.findOne({ _id: id, userId, deletedAt: null });
    if (!meal) throw notFound();
    if (patch.name !== undefined) {
        if (meal.items.length !== 1) {
            throw new AppError(400, "MEAL_NAME_NOT_EDITABLE", "Name can only be changed on single-item meals");
        }
        meal.items[0].name = patch.name;
    }
    if (patch.totalKcal !== undefined) {
        meal.totalKcal = patch.totalKcal;
        if (meal.items.length === 1) meal.items[0].kcal = patch.totalKcal;
        meal.status = "confirmed";
    }
    if (patch.eatenAt !== undefined) meal.eatenAt = patch.eatenAt;
    if (patch.status !== undefined) meal.status = patch.status;
    await meal.save();
    return toMealDto(meal.toObject() as MealRecord);
};

export const setMealKcal = (userId: Types.ObjectId, id: string, kcal: number): Promise<IMealDto> =>
    updateMeal(userId, id, { totalKcal: kcal });

// ทุกมื้อ (รวม draft) ในช่วง [from, to) ใหม่สุดก่อน
export const listMeals = async (
    userId: Types.ObjectId,
    params: { from?: Date; to?: Date; page: number; limit: number },
): Promise<{ items: IMealDto[]; total: number }> => {
    const { from, to, page, limit } = params;
    const filter = {
        userId,
        deletedAt: null,
        ...(from === undefined && to === undefined
            ? {}
            : { eatenAt: { ...(from === undefined ? {} : { $gte: from }), ...(to === undefined ? {} : { $lt: to }) } }),
    };
    const [meals, total] = await Promise.all([
        Meal.find(filter)
            .sort({ eatenAt: -1, _id: -1 })
            .skip((page - 1) * limit)
            .limit(limit)
            .lean(),
        Meal.countDocuments(filter),
    ]);
    return { items: meals.map(toMealDto), total };
};

export const deleteMeal = async (userId: Types.ObjectId, id: string): Promise<IMealDto> => {
    const meal = await Meal.findOneAndUpdate(
        { _id: id, userId, deletedAt: null },
        { $set: { deletedAt: new Date() } },
        { returnDocument: "after" },
    ).lean();
    if (!meal) throw notFound();
    return toMealDto(meal);
};

export const restoreMeal = async (userId: Types.ObjectId, id: string): Promise<IMealDto> => {
    const meal = await Meal.findOneAndUpdate(
        { _id: id, userId, deletedAt: { $ne: null } },
        { $unset: { deletedAt: 1 } },
        { returnDocument: "after" },
    ).lean();
    if (!meal) throw notFound();
    return toMealDto(meal);
};

// มื้อที่ยืนยันแล้วในช่วง [from, to) เรียงตามเวลาที่กิน (FR-CAL-05)
export const listConfirmedMeals = async (userId: Types.ObjectId, from: Date, to: Date): Promise<IMealDto[]> => {
    const meals = await Meal.find({ userId, deletedAt: null, status: "confirmed", eatenAt: { $gte: from, $lt: to } })
        .sort({ eatenAt: 1, _id: 1 })
        .limit(1000)
        .lean();
    return meals.map(toMealDto);
};

export const countDraftMeals = (userId: Types.ObjectId, from: Date, to: Date): Promise<number> =>
    Meal.countDocuments({ userId, deletedAt: null, status: "draft", eatenAt: { $gte: from, $lt: to } });

// จองโควตาเรียก AI หนึ่งครั้งก่อนเรียกจริง (เรียกแล้วล้มก็นับ: โควตามีไว้คุมค่าใช้จ่าย) false = เต็มแล้ว
// เต็มแล้ว: เงื่อนไข count < limit ไม่ตรงเอกสารเดิม upsert จึงพยายามสร้างใหม่แล้วชน _id (E11000)
export const consumeAiQuota = async (userId: Types.ObjectId, day: string, limit: number): Promise<boolean> => {
    const _id = `${userId.toString()}:${day}`;
    // ลองสองรอบ: สองคำขอแรกของวันที่มาพร้อมกันอาจชน _id กันทั้งที่โควตายังเหลือ
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            await AiUsage.updateOne(
                { _id, count: { $lt: limit } },
                { $inc: { count: 1 }, $setOnInsert: { userId, day } },
                { upsert: true },
            );
            return true;
        } catch (err) {
            if (!isDuplicateKeyError(err)) throw err;
        }
    }
    return false;
};
