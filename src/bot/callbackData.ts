// callback_data ของปุ่ม inline (Telegram จำกัด 64 ไบต์): "<รหัสการกระทำ>:<entryId หรือ mealId>[:<categoryId>]"
// ObjectId 24 ตัว + รหัสหมวด 24 ตัว + prefix = 53 ไบต์ จึงพอดี ไม่ต้องเก็บสถานะฝั่ง server
// ถอดรหัสแบบเข้มงวด: อะไรที่ไม่ตรงรูปแบบ = null (ผู้ใช้เก่า/ข้อมูลปลอมไม่ทำให้ handler พัง)

export type EntryCallbackAction =
    | { kind: "delete" | "restore" | "chooseCategory" | "editAmount" | "cancel" | "deleteFromBatch"; entryId: string }
    | { kind: "setCategory"; entryId: string; categoryId: string };

export type MealCallbackAction = { kind: "mealConfirm" | "mealEdit" | "mealDelete" | "mealRestore"; mealId: string };

export type CallbackAction = EntryCallbackAction | MealCallbackAction;

const OBJECT_ID = /^[0-9a-f]{24}$/;

const SIMPLE_PREFIX = {
    delete: "d",
    restore: "r",
    chooseCategory: "c",
    editAmount: "a",
    cancel: "x",
    deleteFromBatch: "m",
} as const;

const MEAL_PREFIX = {
    mealConfirm: "k",
    mealEdit: "e",
    mealDelete: "z",
    mealRestore: "u",
} as const;

type SimpleKind = keyof typeof SIMPLE_PREFIX;
type MealKind = keyof typeof MEAL_PREFIX;

const byPrefix = <K extends string>(prefixes: Record<K, string>): Map<string, K> =>
    new Map((Object.entries(prefixes) as [K, string][]).map(([kind, prefix]) => [prefix, kind]));

const SIMPLE_BY_PREFIX = byPrefix<SimpleKind>(SIMPLE_PREFIX);
const MEAL_BY_PREFIX = byPrefix<MealKind>(MEAL_PREFIX);

export const encodeCallback = (action: CallbackAction): string => {
    if ("mealId" in action) return `${MEAL_PREFIX[action.kind]}:${action.mealId}`;
    return action.kind === "setCategory"
        ? `s:${action.entryId}:${action.categoryId}`
        : `${SIMPLE_PREFIX[action.kind]}:${action.entryId}`;
};

export const decodeCallback = (data: string): CallbackAction | null => {
    const parts = data.split(":");
    const [prefix, id, categoryId] = parts;
    if (id === undefined || !OBJECT_ID.test(id)) return null;

    if (prefix === "s") {
        return parts.length === 3 && categoryId !== undefined && OBJECT_ID.test(categoryId)
            ? { kind: "setCategory", entryId: id, categoryId }
            : null;
    }
    if (parts.length !== 2) return null;
    const mealKind = MEAL_BY_PREFIX.get(prefix);
    if (mealKind !== undefined) return { kind: mealKind, mealId: id };
    const kind = SIMPLE_BY_PREFIX.get(prefix);
    return kind !== undefined ? { kind, entryId: id } : null;
};
