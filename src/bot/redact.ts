// token ของบอทอยู่ใน URL ของ Telegram API: ข้อความ error ที่หลุดมาจากไลบรารี/เครือข่ายอาจมี token ติดมา ต้องปิดก่อนลง log
export const redactSecrets = (text: string): string =>
    text.replace(/\d{6,}:[A-Za-z0-9_-]{20,}/g, "<bot-token>").replace(/sk-ant-[A-Za-z0-9_-]{8,}/g, "<api-key>");
