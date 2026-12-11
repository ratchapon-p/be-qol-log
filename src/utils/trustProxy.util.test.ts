import test, { describe } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { AddressInfo } from "net";
import { parseTrustProxy } from "./trustProxy.util";

describe("parseTrustProxy", () => {
    test("ไม่ตั้ง/ว่าง/0 = ปิด", () => {
        for (const v of [undefined, "", "  ", "0"]) assert.equal(parseTrustProxy(v), false, String(v));
    });

    test("1-5 = จำนวน hop", () => {
        for (const n of [1, 2, 3, 4, 5]) assert.equal(parseTrustProxy(` ${n} `), n);
    });

    test("ค่าอื่นทุกแบบ throw (โดยเฉพาะ true/IP/ติดลบ/เกิน 5)", () => {
        for (const v of ["true", "false", "loopback", "10.0.0.1", "-1", "6", "1.5", "01", "1 2"]) {
            assert.throws(() => parseTrustProxy(v), /TRUST_PROXY/, v);
        }
    });
});

describe("ผลของ trust proxy ต่อ req.ip (พิสูจน์ว่าทำไมต้องตั้งให้ตรง)", () => {
    const ipSeenBy = async (trust: number | false, forwarded: string): Promise<string> => {
        const app = express();
        app.set("trust proxy", trust);
        app.get("/", (req, res) => {
            res.json({ ip: req.ip });
        });
        const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
            const s = app.listen(0, "127.0.0.1", () => resolve(s));
        });
        try {
            const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, { headers: { "x-forwarded-for": forwarded } });
            return ((await res.json()) as { ip: string }).ip;
        } finally {
            await new Promise<void>((resolve) => server.close(() => resolve()));
        }
    };

    test("ปิด: ปลอม X-Forwarded-For แล้วไม่มีผล", async () => {
        assert.match(await ipSeenBy(false, "203.0.113.9"), /127\.0\.0\.1$/);
    });

    test("1 hop: เชื่อค่าที่ proxy ชั้นเดียวของเราเติมให้ (ตัวขวาสุด) ไม่ใช่ค่าที่ client ปลอมไว้ซ้ายสุด", async () => {
        // client ปลอม 1.1.1.1 → proxy ของเราต่อท้ายด้วย IP จริงที่เห็น 203.0.113.9
        assert.equal(await ipSeenBy(1, "1.1.1.1, 203.0.113.9"), "203.0.113.9");
    });
});
