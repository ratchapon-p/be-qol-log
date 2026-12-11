import { Types } from "mongoose";
import { CategoryType, ICategory } from "../interfaces/category.interface";
import { EntryType } from "../interfaces/entry.interface";
import { Category } from "../models";
import { DEFAULT_CATEGORIES, FALLBACK_CATEGORY_NAME } from "../static/defaultCategories";
import { AppError, isDuplicateKeyError } from "../utils/appError.util";

export interface ICategoryDto {
    id: string;
    type: CategoryType;
    name: string;
    keywords: string[];
    icon?: string;
    sortOrder: number;
    archivedAt?: string;
}

type CategoryRecord = ICategory & { _id: Types.ObjectId };

export const toCategoryDto = (c: CategoryRecord): ICategoryDto => ({
    id: c._id.toString(),
    type: c.type,
    name: c.name,
    keywords: c.keywords,
    ...(c.icon === undefined ? {} : { icon: c.icon }),
    sortOrder: c.sortOrder,
    ...(c.archivedAt === undefined ? {} : { archivedAt: c.archivedAt.toISOString() }),
});

// สร้างหมวดเริ่มต้นให้ผู้ใช้ — เรียกซ้ำได้ปลอดภัย ($setOnInsert ไม่ทับหมวดที่ผู้ใช้แก้ไขแล้ว)
export const seedDefaultCategories = async (userId: Types.ObjectId): Promise<void> => {
    await Category.bulkWrite(
        DEFAULT_CATEGORIES.map((c, index) => ({
            updateOne: {
                filter: { userId, type: c.type, name: c.name },
                update: { $setOnInsert: { ...c, userId, sortOrder: index } },
                upsert: true,
            },
        })),
    );
};

export const listCategories = async (
    userId: Types.ObjectId,
    opts: { type?: CategoryType; includeArchived: boolean },
): Promise<ICategoryDto[]> => {
    const categories = await Category.find({
        userId,
        ...(opts.type === undefined ? {} : { type: opts.type }),
        ...(opts.includeArchived ? {} : { archivedAt: null }),
    })
        .sort({ sortOrder: 1, _id: 1 })
        .lean();
    return categories.map(toCategoryDto);
};

export const createCategory = async (
    userId: Types.ObjectId,
    input: { type: CategoryType; name: string; keywords?: string[]; icon?: string; sortOrder?: number },
): Promise<ICategoryDto> => {
    // ไม่ระบุลำดับ = ต่อท้ายหมวดที่มีอยู่
    let sortOrder = input.sortOrder;
    if (sortOrder === undefined) {
        const last = await Category.findOne({ userId }).sort({ sortOrder: -1 }).select("sortOrder").lean();
        sortOrder = last ? last.sortOrder + 1 : 0;
    }
    try {
        const created = await Category.create({ userId, ...input, sortOrder });
        return toCategoryDto(created.toObject() as CategoryRecord);
    } catch (err) {
        if (isDuplicateKeyError(err)) throw categoryExists();
        throw err;
    }
};

export const updateCategory = async (
    userId: Types.ObjectId,
    id: string,
    patch: { name?: string; keywords?: string[]; icon?: string | null; sortOrder?: number; archived?: boolean },
): Promise<ICategoryDto> => {
    const category = await Category.findOne({ _id: id, userId });
    if (!category) throw new AppError(404, "CATEGORY_NOT_FOUND", "Category not found");

    if (patch.name !== undefined) category.name = patch.name;
    if (patch.keywords !== undefined) category.keywords = patch.keywords;
    if (patch.icon !== undefined) category.icon = patch.icon ?? undefined;
    if (patch.sortOrder !== undefined) category.sortOrder = patch.sortOrder;
    if (patch.archived !== undefined) category.archivedAt = patch.archived ? (category.archivedAt ?? new Date()) : undefined;

    try {
        await category.save();
    } catch (err) {
        if (isDuplicateKeyError(err)) throw categoryExists();
        throw err;
    }
    return toCategoryDto(category.toObject() as CategoryRecord);
};

const categoryExists = () => new AppError(409, "CATEGORY_EXISTS", "A category with this name already exists");

// กฎข้ามเอกสาร (CLAUDE.md ข้อ 7): หมวดต้องเป็นของผู้ใช้ ยังไม่ถูก archive และประเภทตรงกับ entry
export const assertCategoryUsable = async (
    userId: Types.ObjectId,
    categoryId: string | Types.ObjectId,
    entryType: EntryType,
): Promise<void> => {
    const category = await Category.findOne({ _id: categoryId, userId }).select("type archivedAt").lean();
    if (!category) throw new AppError(400, "INVALID_CATEGORY", "Category not found");
    if (category.archivedAt) throw new AppError(400, "INVALID_CATEGORY", "Category is archived");
    if (category.type !== entryType) {
        throw new AppError(400, "INVALID_CATEGORY", `Category type "${category.type}" does not match entry type "${entryType}"`);
    }
};

export interface ICategoryMatch {
    categoryId: Types.ObjectId;
    // keyword = จับคำสำคัญได้; fallback = ไม่เจอคำสำคัญ ใช้หมวด "อื่นๆ" (ให้บอทรู้ว่าเดาไม่ออก)
    via: "keyword" | "fallback";
}

// เลือกหมวดจากชื่อรายการ (FR-DATA-05): คำสำคัญที่ยาวที่สุดที่อยู่ในชื่อชนะ ("น้ำมัน" ชนะ "น้ำ")
// เท่ากัน = หมวดที่ sortOrder ต่ำกว่า (ลำดับใน categories ที่ส่งเข้ามา) ไม่เจอเลย = หมวดชื่อ "อื่นๆ" ถ้ามี
// pure function: categories ต้องเป็นหมวดประเภทเดียวกับ entry และยังไม่ archive
export const pickCategoryByKeywords = (
    title: string,
    categories: readonly Pick<CategoryRecord, "_id" | "name" | "keywords">[],
): ICategoryMatch | null => {
    const haystack = title.toLowerCase();
    let best: { categoryId: Types.ObjectId; length: number } | null = null;
    for (const c of categories) {
        for (const keyword of c.keywords) {
            if (keyword.length > 0 && haystack.includes(keyword) && (best === null || keyword.length > best.length)) {
                best = { categoryId: c._id, length: keyword.length };
            }
        }
    }
    if (best) return { categoryId: best.categoryId, via: "keyword" };

    const fallback = categories.find((c) => c.name === FALLBACK_CATEGORY_NAME);
    return fallback ? { categoryId: fallback._id, via: "fallback" } : null;
};

export const matchCategory = async (
    userId: Types.ObjectId,
    type: CategoryType,
    title: string,
): Promise<ICategoryMatch | null> => {
    const categories = await Category.find({ userId, type, archivedAt: null })
        .sort({ sortOrder: 1, _id: 1 })
        .select("name keywords")
        .lean();
    return pickCategoryByKeywords(title, categories);
};
