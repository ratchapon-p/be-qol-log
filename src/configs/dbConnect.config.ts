import { logger } from "../utils/logger.util";
import { connect } from "mongoose";
import { config } from "../static/config"


export const dbConnect = async(): Promise<void> => {
    try {
        const {
            connectionString,
            username,
            password,
            databaseName
        } = config.mongoSetting

        if (!connectionString) {
        throw new Error("Connection string is missing");
        }

        if (!databaseName) {
        throw new Error("Database name is missing");
        }

        logger.info(`[Database] Connecting...`);

        if (process.env.NODE_ENV === "test") {
            await connect(connectionString, {
                dbName: databaseName,
                autoIndex: false,
            });
        } else {
            await connect(connectionString, {
                dbName: databaseName,
                autoIndex: false,
                user: username,
                pass: password,
            });
        }

        logger.info(`[Database] connected.`);
    } catch (error) {
        if (error instanceof Error) {
            logger.error(`Can't connect to database: ${error.message}`);
        }
        throw error;
    }
}