// ตั้งค่าส่วนแคลอรี่จาก env
// AI เปิดเมื่อผู้ใช้เลือกเองเท่านั้น (รูปจะถูกส่งออกไปบริการภายนอก): ใส่ ANTHROPIC_API_KEY
// หรือ CALORIE_AI=on เมื่อใช้ `ant auth login` แทน key ปิดอยู่ก็ยังกรอกแคลอรี่เองได้

export interface ICalorieEnv {
    apiKey?: string;
    ai?: string;
    model?: string;
    dailyLimit?: string;
}

export interface ICalorieSettings {
    aiEnabled: boolean;
    model: string;
    dailyLimit: number;
}

export const DEFAULT_CALORIE_MODEL = "claude-opus-5-5";
export const DEFAULT_CALORIE_DAILY_LIMIT = 20;

export const parseCalorieSettings = (env: ICalorieEnv): ICalorieSettings => {
    const ai = env.ai?.trim().toLowerCase() ?? "";
    if (ai !== "" && ai !== "on" && ai !== "off") throw new Error('CALORIE_AI must be "on", "off" or empty');

    const model = env.model?.trim() || DEFAULT_CALORIE_MODEL;
    if (!model.startsWith("claude-")) throw new Error("CALORIE_MODEL must be a Claude model id, e.g. claude-opus-5-5");

    const rawLimit = env.dailyLimit?.trim() ?? "";
    const dailyLimit = rawLimit === "" ? DEFAULT_CALORIE_DAILY_LIMIT : Number(rawLimit);
    if (!Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 1000) {
        throw new Error("CALORIE_DAILY_LIMIT must be an integer from 1 to 1000");
    }

    const hasKey = (env.apiKey?.trim() ?? "") !== "";
    return { aiEnabled: ai === "on" || (ai !== "off" && hasKey), model, dailyLimit };
};
