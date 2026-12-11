import { QueryFilter, Types } from "mongoose";
import {
    EntrySource,
    EntryType,
    IEntry,
    IEntryAi,
    IEntryAttachment,
} from "../interfaces/entry.interface";
import { Entry } from "../models";
import { AppError, isDuplicateKeyError } from "../utils/appError.util";
import { assertCategoryUsable, matchCategory } from "./category.service";

export interface IEntryDto {
    id: string;
    type: EntryType;
    amountMinor?: number;
    currency: string;
    categoryId?: string;
    title: string;
    note?: string;
    tags: string[];
    occurredAt: string;
    source: EntrySource;
    externalId?: string;
    attachments: IEntryAttachment[];
    ai?: IEntryAi;
    deletedAt?: string;
    createdAt: string;
    updatedAt: string;
}

type EntryRecord = IEntry & { _id: Types.ObjectId };

// ไม่ส่ง userId และ __v ออกไปให้ client
export const toEntryDto = (e: EntryRecord): IEntryDto => ({
    id: e._id.toString(),
    type: e.type,
    ...(e.amountMinor === undefined ? {} : { amountMinor: e.amountMinor }),
    currency: e.currency,
    ...(e.categoryId === undefined ? {} : { categoryId: e.categoryId.toString() }),
    title: e.title,
    ...(e.note === undefined ? {} : { note: e.note }),
    tags: e.tags,
    occurredAt: e.occurredAt.toISOString(),
    source: e.source,
    ...(e.externalId === undefined ? {} : { externalId: e.externalId }),
    attachments: e.attachments,
    ...(e.ai === undefined ? {} : { ai: e.ai }),
    ...(e.deletedAt === undefined ? {} : { deletedAt: e.deletedAt.toISOString() }),
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString(),
});

const notFound = () => new AppError(404, "ENTRY_NOT_FOUND", "Entry not found");

export interface ICreateEntryInput {
    type: EntryType;
    amountMinor?: number;
    currency?: string;
    // ไม่ระบุ = จัดหมวดอัตโนมัติ (expense/income เท่านั้น)
    categoryId?: string | Types.ObjectId;
    title: string;
    note?: string;
    tags?: string[];
    occurredAt?: Date;
    source: EntrySource;
    // กันบันทึกซ้ำ (FR-CAP-10): "tg:<update_id>:<index>", "line:<eventId>:<index>", "app:<clientUuid>"
    externalId?: string;
    attachments?: IEntryAttachment[];
    ai?: IEntryAi;
}

// created=false = เคยบันทึก externalId นี้แล้ว คืนรายการเดิมโดยไม่สร้างซ้ำ (รวมกรณีที่ถูกลบไปแล้ว: ไม่สร้างกลับมา)
export const createEntry = async (
    userId: Types.ObjectId,
    input: ICreateEntryInput,
): Promise<{ entry: IEntryDto; created: boolean }> => {
    let categoryId = input.categoryId;
    if (input.type !== "note") {
        if (categoryId !== undefined) {
            await assertCategoryUsable(userId, categoryId, input.type);
        } else {
            categoryId = (await matchCategory(userId, input.type, input.title))?.categoryId;
        }
    }

    try {
        const doc = await Entry.create({ ...input, categoryId, userId });
        return { entry: toEntryDto(doc.toObject() as EntryRecord), created: true };
    } catch (err) {
        if (input.externalId !== undefined && isDuplicateKeyError(err, "externalId")) {
            // ไม่กรอง deletedAt โดยตั้งใจ: unique index ครอบรายการที่ soft delete แล้วด้วย
            const existing = await Entry.findOne({ userId, externalId: input.externalId }).lean();
            if (existing) return { entry: toEntryDto(existing), created: false };
        }
        throw err;
    }
};

export const getEntry = async (userId: Types.ObjectId, id: string): Promise<IEntryDto> => {
    const entry = await Entry.findOne({ _id: id, userId, deletedAt: null }).lean();
    if (!entry) throw notFound();
    return toEntryDto(entry);
};

export const ENTRY_SORT_FIELDS = {
    "-occurredAt": { occurredAt: -1, _id: -1 },
    occurredAt: { occurredAt: 1, _id: 1 },
    "-amountMinor": { amountMinor: -1, _id: -1 },
    amountMinor: { amountMinor: 1, _id: 1 },
} as const;

export interface IListEntriesParams {
    from?: Date; // รวม
    to?: Date; // ไม่รวม
    type?: EntryType;
    categoryId?: string;
    minAmountMinor?: number;
    maxAmountMinor?: number;
    q?: string;
    tag?: string;
    sort: keyof typeof ENTRY_SORT_FIELDS;
    // true = ถังขยะ (ลบแล้ว กู้ได้ภายใน 30 วัน) — ข้อยกเว้นเดียวของกฎ deletedAt: null
    trashed: boolean;
    page: number;
    limit: number;
}

const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const buildEntryFilter = (userId: Types.ObjectId, p: Omit<IListEntriesParams, "sort" | "page" | "limit">): QueryFilter<IEntry> => {
    const filter: QueryFilter<IEntry> = { userId, deletedAt: p.trashed ? { $ne: null } : null };
    if (p.type !== undefined) filter.type = p.type;
    if (p.categoryId !== undefined) filter.categoryId = new Types.ObjectId(p.categoryId);
    if (p.from !== undefined || p.to !== undefined) {
        filter.occurredAt = {
            ...(p.from === undefined ? {} : { $gte: p.from }),
            ...(p.to === undefined ? {} : { $lt: p.to }),
        };
    }
    if (p.minAmountMinor !== undefined || p.maxAmountMinor !== undefined) {
        filter.amountMinor = {
            ...(p.minAmountMinor === undefined ? {} : { $gte: p.minAmountMinor }),
            ...(p.maxAmountMinor === undefined ? {} : { $lte: p.maxAmountMinor }),
        };
    }
    if (p.tag !== undefined) filter.tags = p.tag;
    if (p.q !== undefined) {
        // escape เพื่อให้ค้นเป็นข้อความตรงตัว ไม่ใช่ regex ของผู้ใช้ (กัน ReDoS)
        const pattern = new RegExp(escapeRegex(p.q), "i");
        filter.$or = [{ title: pattern }, { note: pattern }];
    }
    return filter;
};

export const listEntries = async (
    userId: Types.ObjectId,
    params: IListEntriesParams,
): Promise<{ items: IEntryDto[]; page: number; limit: number; total: number }> => {
    const filter = buildEntryFilter(userId, params);
    const [items, total] = await Promise.all([
        Entry.find(filter)
            .sort(ENTRY_SORT_FIELDS[params.sort])
            .skip((params.page - 1) * params.limit)
            .limit(params.limit)
            .lean(),
        Entry.countDocuments(filter),
    ]);
    return { items: items.map(toEntryDto), page: params.page, limit: params.limit, total };
};

export interface IUpdateEntryInput {
    title?: string;
    amountMinor?: number;
    // null = ล้างหมวด
    categoryId?: string | null;
    // null = ล้างโน้ต
    note?: string | null;
    tags?: string[];
    occurredAt?: Date;
}

// โหลดแล้ว save (ไม่ใช้ updateOne) เพื่อให้ pre("validate") ของ model ตรวจกฎข้ามฟิลด์ทุกครั้ง
export const updateEntry = async (userId: Types.ObjectId, id: string, patch: IUpdateEntryInput): Promise<IEntryDto> => {
    const entry = await Entry.findOne({ _id: id, userId, deletedAt: null });
    if (!entry) throw notFound();

    if (patch.title !== undefined) entry.title = patch.title;
    if (patch.amountMinor !== undefined) entry.amountMinor = patch.amountMinor;
    if (patch.note !== undefined) entry.note = patch.note ?? undefined;
    if (patch.tags !== undefined) entry.tags = patch.tags;
    if (patch.occurredAt !== undefined) entry.occurredAt = patch.occurredAt;
    if (patch.categoryId !== undefined) {
        if (patch.categoryId === null) {
            entry.categoryId = undefined;
        } else {
            await assertCategoryUsable(userId, patch.categoryId, entry.type);
            entry.categoryId = new Types.ObjectId(patch.categoryId);
        }
    }

    await entry.save();
    return toEntryDto(entry.toObject() as EntryRecord);
};

// soft delete (FR-DATA-03): ลบจริงโดย TTL index หลัง 30 วัน
export const deleteEntry = async (userId: Types.ObjectId, id: string): Promise<IEntryDto> => {
    const entry = await Entry.findOneAndUpdate(
        { _id: id, userId, deletedAt: null },
        { $set: { deletedAt: new Date() } },
        { returnDocument: "after" },
    ).lean();
    if (!entry) throw notFound();
    return toEntryDto(entry);
};

// /undo ของบอท: soft delete รายการที่ "สร้างล่าสุด" (ไม่ใช่ occurredAt ล่าสุด) เรียกซ้ำ = ย้อนไปทีละรายการ
// ไม่มีรายการเหลือ = null
export const undoLastEntry = async (userId: Types.ObjectId): Promise<IEntryDto | null> => {
    const entry = await Entry.findOneAndUpdate(
        { userId, deletedAt: null },
        { $set: { deletedAt: new Date() } },
        { sort: { createdAt: -1, _id: -1 }, returnDocument: "after" },
    ).lean();
    return entry ? toEntryDto(entry) : null;
};

export const restoreEntry = async (userId: Types.ObjectId, id: string): Promise<IEntryDto> => {
    // ข้อยกเว้น deletedAt: null — กู้ได้เฉพาะรายการที่ถูกลบอยู่
    const entry = await Entry.findOneAndUpdate(
        { _id: id, userId, deletedAt: { $ne: null } },
        { $unset: { deletedAt: 1 } },
        { returnDocument: "after" },
    ).lean();
    if (!entry) throw notFound();
    return toEntryDto(entry);
};
