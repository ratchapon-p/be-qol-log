import { AiUsage } from "./aiUsage.model";
import { ApiKey } from "./apiKey.model";
import { Category } from "./category.model";
import { Entry } from "./entry.model";
import { LoginToken } from "./loginToken.model";
import { Meal } from "./meal.model";
import { Session } from "./session.model";
import { User } from "./user.model";

export { AiUsage, ApiKey, Category, Entry, LoginToken, Meal, Session, User };

// dbConnect ตั้ง autoIndex: false ไว้ จึงต้องสร้าง index เองด้วย script (yarn db:sync)
// โดยเฉพาะ unique index ของ externalId ที่ใช้กันบันทึกซ้ำ ถ้าไม่ sync การกันซ้ำจะไม่ทำงาน
export const syncAllIndexes = async (): Promise<void> => {
    for (const m of [User, Category, Entry, ApiKey, Meal, AiUsage, LoginToken, Session]) {
        await m.syncIndexes();
    }
};
