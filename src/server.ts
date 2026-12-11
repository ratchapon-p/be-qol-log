import express from "express"
import helmet from "helmet"
import { Server } from "http"
import { connection } from "mongoose"
import healthCheckRouter from "./routes/healthCheck.route"
import routers from "./routes/routers.route"
import { createAuthRouter } from "./routes/auth.route"
import { defaultLimiters, rateLimit } from "./middlewares/rateLimit.middleware"
import { parseWebSettings } from "./utils/webSettings.util"
import { config } from "./static/config";
import { dbConnect } from "./configs/dbConnect.config";
import { bootstrapOwner } from "./services/auth.service";
import { ITelegramRuntime, setupTelegram } from "./bot/launcher"
import { parseTelegramSettings } from "./bot/settings"
import { parseTrustProxy } from "./utils/trustProxy.util"
import { parseCalorieSettings } from "./utils/calorieSettings.util"
import { createClaudeEstimator } from "./services/calorieEstimator.service"
import { globalErrorHandler, notFoundHandler } from "./middlewares/errorHandler.middleware"
import { logger } from "./utils/logger.util"

const app = express()

app.disable('x-powered-by')
let server: Server
let telegram: ITelegramRuntime | undefined

const shutdown = async(signal: string) => {
    logger.info(`Received signal: ${signal}, gracefully shutting down`)

    const forceExit = setTimeout(() => {
        logger.error("Graceful shutdown timed out, forcing exit")
        process.exit(1)
    }, 25000)
    forceExit.unref()

    try {
        // หยุดรับ update ใหม่ก่อน แล้วค่อยปิด HTTP/DB เพื่อไม่ให้ handler ที่ค้างอยู่เจอ DB ที่ปิดไปแล้ว
        await telegram?.stop()
        logger.info("Stopped Telegram bot")

        await new Promise<void>((resolve, reject) => {
            server.close((err) => (err ? reject(err) : resolve()))
        })
        logger.info("Closed HTTP server")

        await connection.close()
        logger.info("Closed database connection")

        process.exit(0)
    } catch (error) {
        logger.error("Error during shutdown", error)
        process.exit(1)
    }
}

const init = async() => {
    const { port } = config.serverSetting

    try {
        // ตรวจค่าบอทก่อนต่อ DB: token/secret ผิดรูปแบบให้ล้มทันทีพร้อมข้อความที่บอกว่าแก้ตัวแปรไหน
        const telegramSettings = parseTelegramSettings(config.telegramSetting)
        const calorie = parseCalorieSettings(config.calorieSetting)
        const web = parseWebSettings(config.webSetting.baseUrl, port)
        // ต้องตั้งก่อน middleware ใดๆ: rate limit ใช้ req.ip ซึ่งขึ้นกับค่านี้
        app.set("trust proxy", parseTrustProxy(config.trustProxy))

        await dbConnect()
        await bootstrapOwner({ telegramUserId: config.ownerSetting.telegramUserId })

        app.use(helmet())
        app.use(express.urlencoded({ extended: true }));
        app.use(express.json());
        app.use(express.raw());
        app.use(express.text({ type: "text/plain" }));
        app.use('/healthCheck', healthCheckRouter)
        app.use('/api', routers)
        app.use('/auth', rateLimit(defaultLimiters.ip), createAuthRouter(web))
        telegram = setupTelegram(app, telegramSettings, {
            // ไม่ตั้ง WEB_BASE_URL = ยังไม่มี frontend ให้ลิงก์ /login ชี้ไป
            webOrigin: config.webSetting.baseUrl?.trim() ? web.origin : undefined,
            calorie: {
                estimator: calorie.aiEnabled ? createClaudeEstimator({ model: calorie.model }) : null,
                dailyLimit: calorie.dailyLimit,
            },
        })
        logger.info(calorie.aiEnabled ? `[Startup] calorie AI on (${calorie.model})` : "[Startup] calorie AI off")
        app.use(notFoundHandler)
        app.use(globalErrorHandler)

        server = app.listen(port, () => {
            logger.info(`[Startup] Server is running on port: ${port}`);
        });

        await telegram.start()

        ;(["SIGINT", "SIGTERM"] as const).forEach((signal) => {
            process.on(signal, () => shutdown(signal))
        })
    } catch (error) {
        logger.error(`[Startup] Failed to start server: ${error}`)
        process.exit(1)
    }
}

init()

export default app;
