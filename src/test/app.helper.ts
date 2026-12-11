import express from "express";
import { Server } from "http";
import { AddressInfo } from "net";
import { Types } from "mongoose";
import { ApiKeyScope } from "../interfaces/apiKey.interface";
import { IAuthContext } from "../interfaces/auth.interface";
import { globalErrorHandler, notFoundHandler } from "../middlewares/errorHandler.middleware";
import { createAuthRouter } from "../routes/auth.route";
import routers from "../routes/routers.route";
import { config } from "../static/config";
import { parseWebSettings } from "../utils/webSettings.util";

// origin ที่ระบบยอมรับ (ตรงกับที่ routers ใช้ตรวจ CSRF)
export const TEST_WEB = parseWebSettings(config.webSetting.baseUrl, config.serverSetting.port);

// app จำลองสำหรับทดสอบ route: ต่อ routers จริงเหมือน server.ts แต่แทน auth ข้อ 4 ด้วย header ของ test
//   ไม่ส่ง x-test-user          = ไม่ได้ล็อกอิน (ต้องได้ 401)
//   x-test-user: <ObjectId>     = ล็อกอินเป็นผู้ใช้นั้น (timezone Asia/Bangkok, THB)
//   x-test-scopes: a,b          = จำกัด scope แบบ API key (ไม่ส่ง = "all")
export interface ITestServer {
    baseUrl: string;
    close: () => Promise<void>;
}

export const startTestServer = async (): Promise<ITestServer> => {
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
        const user = req.header("x-test-user");
        if (user) {
            const scopes = req.header("x-test-scopes");
            const auth: IAuthContext = {
                userId: new Types.ObjectId(user),
                timezone: "Asia/Bangkok",
                currency: "THB",
                source: scopes ? "n8n" : "web",
                scopes: scopes ? (scopes.split(",") as ApiKeyScope[]) : "all",
            };
            res.locals.auth = auth;
        }
        next();
    });
    app.use("/api", routers);
    app.use("/auth", createAuthRouter(TEST_WEB));
    app.use(notFoundHandler);
    app.use(globalErrorHandler);

    const server: Server = await new Promise((resolve) => {
        const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const { port } = server.address() as AddressInfo;
    return {
        baseUrl: `http://127.0.0.1:${port}/api`,
        close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
    };
};

export interface IApiResponse {
    status: number;
    body: { data?: unknown; pagination?: unknown; code?: string; message?: string; details?: unknown };
}

export const makeClient = (baseUrl: string, headers: Record<string, string>) => {
    const call = async (method: string, path: string, body?: unknown): Promise<IApiResponse> => {
        const res = await fetch(`${baseUrl}${path}`, {
            method,
            headers: { ...headers, ...(body === undefined ? {} : { "content-type": "application/json" }) },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        return { status: res.status, body: (await res.json()) as IApiResponse["body"] };
    };
    return {
        get: (path: string) => call("GET", path),
        post: (path: string, body?: unknown) => call("POST", path, body),
        patch: (path: string, body: unknown) => call("PATCH", path, body),
        delete: (path: string) => call("DELETE", path),
    };
};
