import { Schema, model } from "mongoose";
import {
    IMeal,
    IMealItem,
    MAX_MEAL_ITEMS,
    MAX_MEAL_KCAL,
    MAX_MEAL_NAME_LENGTH,
    MEAL_SOURCES,
    MEAL_STATUSES,
} from "../interfaces/meal.interface";

const SOFT_DELETE_RETENTION_SECONDS = 30 * 24 * 60 * 60;

const kcalField = {
    type: Number,
    min: [0, "kcal must not be negative"] as [number, string],
    max: [MAX_MEAL_KCAL, "kcal is too large"] as [number, string],
    validate: { validator: Number.isSafeInteger, message: "kcal must be an integer" },
};

const itemSchema = new Schema<IMealItem>(
    {
        name: { type: String, required: true, trim: true, maxlength: MAX_MEAL_NAME_LENGTH },
        portion: { type: String, trim: true, maxlength: MAX_MEAL_NAME_LENGTH },
        kcal: { ...kcalField, required: true },
    },
    { _id: false },
);

const mealSchema = new Schema<IMeal>(
    {
        userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
        status: { type: String, enum: MEAL_STATUSES, required: true },
        source: { type: String, enum: MEAL_SOURCES, required: true },
        items: {
            type: [itemSchema],
            validate: {
                validator: (items: IMealItem[]) => items.length >= 1 && items.length <= MAX_MEAL_ITEMS,
                message: `a meal needs 1-${MAX_MEAL_ITEMS} items`,
            },
        },
        totalKcal: { ...kcalField, required: true },
        aiKcal: kcalField,
        aiModel: { type: String, trim: true },
        eatenAt: { type: Date, required: true },
        externalId: { type: String, trim: true },
        deletedAt: { type: Date },
    },
    { timestamps: true },
);

mealSchema.index({ userId: 1, deletedAt: 1, eatenAt: -1 });

// กันบันทึกซ้ำ (Telegram ส่ง update เดิมซ้ำ) เหมือน cltEntries
mealSchema.index(
    { userId: 1, externalId: 1 },
    { unique: true, partialFilterExpression: { externalId: { $type: "string" } } },
);

mealSchema.index({ deletedAt: 1 }, { expireAfterSeconds: SOFT_DELETE_RETENTION_SECONDS });

export const Meal = model<IMeal>("Meal", mealSchema, "cltMeals");
