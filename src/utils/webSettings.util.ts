// WEB_BASE_URL: ที่อยู่ที่เบราว์เซอร์ใช้เปิดระบบ ใช้ทำลิงก์ login ตรวจ Origin (กัน CSRF) และตัดสินว่า cookie ต้องเป็น Secure
// ไม่ตั้ง = http://localhost:<port> นอกเครื่องตัวเองต้องเป็น https เสมอ (cookie และลิงก์จะถูกดักอ่านได้ถ้าเป็น http)

export interface IWebSettings {
    origin: string;
    secureCookie: boolean;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export const parseWebSettings = (raw: string | undefined, port: string | number): IWebSettings => {
    let url: URL;
    try {
        url = new URL(raw?.trim() || `http://localhost:${port}`);
    } catch {
        throw new Error("WEB_BASE_URL is not a valid URL");
    }
    if (url.protocol !== "https:" && !(url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname))) {
        throw new Error("WEB_BASE_URL must be https (http is allowed for localhost only)");
    }
    if (url.pathname !== "/" || url.search || url.hash || url.username || url.password) {
        throw new Error("WEB_BASE_URL must be just the origin, e.g. https://qol.example.com");
    }
    return { origin: url.origin, secureCookie: url.protocol === "https:" };
};
