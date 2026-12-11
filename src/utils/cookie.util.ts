// อ่าน cookie ตัวเดียวจาก header (ค่าของเราเป็น base64url จึงไม่ต้อง decode)
export const readCookie = (header: string | undefined, name: string): string | undefined => {
    for (const part of header?.split(";") ?? []) {
        const eq = part.indexOf("=");
        if (eq !== -1 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
    }
    return undefined;
};
