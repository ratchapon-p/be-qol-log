import { randomBytes } from "crypto";
import mongoose from "mongoose";
import { syncAllIndexes } from "../models";
import { config } from "../static/config";

// ช่วย integration test (*.itest.ts): ต่อ MongoDB ตาม .env (dev) แต่ใช้ "ฐานข้อมูลชั่วคราว" ชื่อสุ่ม
// <DATABASE_NAME>_itest_<hex> ไม่แตะข้อมูลในฐานจริง แล้ว drop ทิ้งตอนจบ
// ถ้ากระบวนการถูกฆ่าก่อน teardown จะเหลือฐาน *_itest_* ค้าง ลบมือได้
const TEMP_DB_PATTERN = /_itest_[0-9a-f]{8}$/;

export interface ITestDb {
    dbName: string;
    teardown: () => Promise<void>;
}

export const setupTestDb = async (): Promise<ITestDb> => {
    const { connectionString, username, password, databaseName } = config.mongoSetting;
    if (!connectionString || !databaseName) {
        throw new Error("integration test ต้องมี CONNECTION_STRING และ DATABASE_NAME ใน .env");
    }

    const dbName = `${databaseName}_itest_${randomBytes(4).toString("hex")}`;
    await mongoose.connect(connectionString, {
        dbName,
        autoIndex: false,
        user: username,
        pass: password,
        serverSelectionTimeoutMS: 15000,
    });

    // กันพลาด: ต้องเป็นฐานชั่วคราวที่เราตั้งชื่อเองเท่านั้นก่อนทำอะไรต่อ
    if (!TEMP_DB_PATTERN.test(mongoose.connection.name)) {
        await mongoose.disconnect();
        throw new Error(`refusing to use database "${mongoose.connection.name}"`);
    }

    await syncAllIndexes();

    return {
        dbName,
        teardown: async () => {
            if (TEMP_DB_PATTERN.test(mongoose.connection.name)) {
                await mongoose.connection.dropDatabase();
            }
            await mongoose.disconnect();
        },
    };
};
