import { CategoryType } from "../interfaces/category.interface";

interface IDefaultCategory {
    type: CategoryType;
    name: string;
    icon: string;
    keywords: string[];
}

// หมวดสำรองเมื่อจับคำสำคัญไม่ได้ (มีทั้งรายจ่ายและรายรับ ดู DEFAULT_CATEGORIES)
export const FALLBACK_CATEGORY_NAME = "อื่นๆ";

// หมวดเริ่มต้นสำหรับผู้ใช้ไทย (FR-DATA-04) keywords เป็นตัวพิมพ์เล็กทั้งหมด
// "อื่นๆ" ไม่มี keyword เพื่อใช้เป็น fallback เมื่อจับหมวดไม่ได้
export const DEFAULT_CATEGORIES: IDefaultCategory[] = [
    { type: "expense", name: "อาหารและเครื่องดื่ม", icon: "🍜", keywords: ["ข้าว", "กาแฟ", "ชา", "ชานม", "น้ำ", "ก๋วยเตี๋ยว", "ขนม", "อาหาร", "กิน", "เบียร์"] },
    { type: "expense", name: "เดินทาง", icon: "🚗", keywords: ["แท็กซี่", "grab", "bolt", "bts", "mrt", "รถเมล์", "วิน", "น้ำมัน", "ทางด่วน", "ที่จอดรถ"] },
    { type: "expense", name: "บิลและที่พัก", icon: "🧾", keywords: ["ค่าไฟ", "ค่าน้ำ", "ค่าเน็ต", "ค่าโทร", "ค่าเช่า", "บิล"] },
    { type: "expense", name: "ช้อปปิ้ง", icon: "🛍️", keywords: ["shopee", "lazada", "เสื้อ", "รองเท้า", "ซื้อ"] },
    { type: "expense", name: "สุขภาพ", icon: "💊", keywords: ["หมอ", "ยา", "โรงพยาบาล", "ฟิตเนส", "ทันตกรรม"] },
    { type: "expense", name: "บันเทิง", icon: "🎬", keywords: ["หนัง", "เกม", "netflix", "spotify", "คอนเสิร์ต"] },
    { type: "expense", name: "อื่นๆ", icon: "📦", keywords: [] },
    { type: "income", name: "เงินเดือน", icon: "💼", keywords: ["เงินเดือน", "salary"] },
    { type: "income", name: "รายได้พิเศษ", icon: "💰", keywords: ["ฟรีแลนซ์", "โบนัส", "ขายของ"] },
    { type: "income", name: "อื่นๆ", icon: "📦", keywords: [] },
];
