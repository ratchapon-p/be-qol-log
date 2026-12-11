import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { readCookie } from "./cookie.util";
import { parseWebSettings } from "./webSettings.util";

describe("parseWebSettings", () => {
    test("ไม่ตั้ง = localhost ตาม port, cookie ไม่ต้อง Secure", () => {
        assert.deepEqual(parseWebSettings(undefined, 8080), { origin: "http://localhost:8080", secureCookie: false });
        assert.deepEqual(parseWebSettings("  ", "3000"), { origin: "http://localhost:3000", secureCookie: false });
    });

    test("https = Secure; ตัด / ท้ายออก", () => {
        assert.deepEqual(parseWebSettings("https://qol.example.com/", 8080), { origin: "https://qol.example.com", secureCookie: true });
    });

    test("http นอกเครื่องตัวเอง, มี path หรือไม่ใช่ URL = ไม่รับ", () => {
        for (const raw of ["http://qol.example.com", "http://192.168.1.5:8080", "https://a.example.com/app", "https://a.example.com/?x=1", "qol", "ftp://localhost"]) {
            assert.throws(() => parseWebSettings(raw, 8080), /WEB_BASE_URL/, raw);
        }
    });
});

describe("readCookie", () => {
    test("หยิบเฉพาะชื่อที่ตรง", () => {
        assert.equal(readCookie("a=1; qol_session=abc; b=2", "qol_session"), "abc");
        assert.equal(readCookie("xqol_session=abc", "qol_session"), undefined);
        assert.equal(readCookie(undefined, "qol_session"), undefined);
    });
});
