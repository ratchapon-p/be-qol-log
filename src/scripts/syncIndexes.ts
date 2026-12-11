import { connection } from "mongoose";
import { dbConnect } from "../configs/dbConnect.config";
import { syncAllIndexes } from "../models";
import { logger } from "../utils/logger.util";

const run = async () => {
    try {
        await dbConnect();
        await syncAllIndexes();
        logger.info("[Database] indexes synced");
        await connection.close();
    } catch (error) {
        logger.error(`[Database] failed to sync indexes: ${error}`);
        process.exit(1);
    }
};

run();
