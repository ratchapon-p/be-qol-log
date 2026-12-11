import { PipelineStage, Types } from "mongoose";
import { CategoryType } from "../interfaces/category.interface";
import { Category, Entry } from "../models";
import { IDateRange, ISummaryPeriod } from "../utils/dateRange.util";

export interface ISummaryTotals {
    expenseMinor: number;
    incomeMinor: number;
    netMinor: number; // รายรับ - รายจ่าย (ติดลบได้)
    expenseCount: number;
    incomeCount: number;
}

export interface ISummaryCategoryRow {
    // null = รายการที่ยังไม่มีหมวด
    categoryId: string | null;
    name: string | null;
    icon: string | null;
    type: CategoryType;
    totalMinor: number;
    count: number;
}

export interface ISummaryDailyRow {
    date: string; // YYYY-MM-DD ตามเขตเวลาผู้ใช้
    expenseMinor: number;
    incomeMinor: number;
}

export interface ISummaryRange {
    from: string; // ISO UTC รวม
    to: string; // ISO UTC ไม่รวม
    totals: ISummaryTotals;
    byCategory: ISummaryCategoryRow[];
    daily: ISummaryDailyRow[];
}

export interface ISummaryResult {
    currency: string;
    timezone: string;
    current: ISummaryRange;
    previous: ISummaryRange;
}

// aggregate ไม่ cast ค่าให้เหมือน find: userId ต้องเป็น ObjectId เอง
// ยอดรวมเฉพาะ expense/income สกุลเงินของผู้ใช้ (note ไม่มียอด; คนละสกุลเงินห้ามบวกรวมกัน)
export const buildSummaryPipeline = (
    userId: Types.ObjectId,
    currency: string,
    range: IDateRange,
    timezone: string,
): PipelineStage[] => [
    {
        $match: {
            userId,
            deletedAt: null,
            type: { $in: ["expense", "income"] },
            currency,
            occurredAt: { $gte: range.from, $lt: range.to },
        },
    },
    {
        $facet: {
            totals: [{ $group: { _id: "$type", totalMinor: { $sum: "$amountMinor" }, count: { $sum: 1 } } }],
            byCategory: [
                {
                    $group: {
                        _id: { categoryId: "$categoryId", type: "$type" },
                        totalMinor: { $sum: "$amountMinor" },
                        count: { $sum: 1 },
                    },
                },
                { $sort: { totalMinor: -1 } },
            ],
            daily: [
                {
                    $group: {
                        _id: { $dateToString: { format: "%Y-%m-%d", date: "$occurredAt", timezone } },
                        expenseMinor: { $sum: { $cond: [{ $eq: ["$type", "expense"] }, "$amountMinor", 0] } },
                        incomeMinor: { $sum: { $cond: [{ $eq: ["$type", "income"] }, "$amountMinor", 0] } },
                    },
                },
                { $sort: { _id: 1 } },
            ],
        },
    },
];

interface IFacetResult {
    totals: { _id: "expense" | "income"; totalMinor: number; count: number }[];
    byCategory: { _id: { categoryId?: Types.ObjectId; type: CategoryType }; totalMinor: number; count: number }[];
    daily: { _id: string; expenseMinor: number; incomeMinor: number }[];
}

const aggregateRange = async (
    userId: Types.ObjectId,
    currency: string,
    range: IDateRange,
    timezone: string,
): Promise<{ facets: IFacetResult; range: IDateRange }> => {
    const [facets] = await Entry.aggregate<IFacetResult>(buildSummaryPipeline(userId, currency, range, timezone));
    return { facets: facets ?? { totals: [], byCategory: [], daily: [] }, range };
};

export const getSummary = async (
    userId: Types.ObjectId,
    opts: { currency: string; timezone: string; period: ISummaryPeriod },
): Promise<ISummaryResult> => {
    const [current, previous] = await Promise.all([
        aggregateRange(userId, opts.currency, opts.period.current, opts.timezone),
        aggregateRange(userId, opts.currency, opts.period.previous, opts.timezone),
    ]);

    // ชื่อหมวดรวม archived ด้วย (ไม่กรอง archivedAt) เพราะ entry เก่ายังอ้างหมวดที่เลิกใช้แล้ว
    const categoryIds = new Map<string, Types.ObjectId>();
    for (const { facets } of [current, previous]) {
        for (const row of facets.byCategory) {
            if (row._id.categoryId) categoryIds.set(row._id.categoryId.toString(), row._id.categoryId);
        }
    }
    const categories = categoryIds.size
        ? await Category.find({ userId, _id: { $in: [...categoryIds.values()] } })
              .select("name icon")
              .lean()
        : [];
    const byId = new Map(categories.map((c) => [c._id.toString(), c]));

    const shape = ({ facets, range }: { facets: IFacetResult; range: IDateRange }): ISummaryRange => {
        const expense = facets.totals.find((t) => t._id === "expense");
        const income = facets.totals.find((t) => t._id === "income");
        const expenseMinor = expense?.totalMinor ?? 0;
        const incomeMinor = income?.totalMinor ?? 0;
        return {
            from: range.from.toISOString(),
            to: range.to.toISOString(),
            totals: {
                expenseMinor,
                incomeMinor,
                netMinor: incomeMinor - expenseMinor,
                expenseCount: expense?.count ?? 0,
                incomeCount: income?.count ?? 0,
            },
            byCategory: facets.byCategory.map((row) => {
                const category = row._id.categoryId ? byId.get(row._id.categoryId.toString()) : undefined;
                return {
                    categoryId: row._id.categoryId?.toString() ?? null,
                    name: category?.name ?? null,
                    icon: category?.icon ?? null,
                    type: row._id.type,
                    totalMinor: row.totalMinor,
                    count: row.count,
                };
            }),
            daily: facets.daily.map((d) => ({ date: d._id, expenseMinor: d.expenseMinor, incomeMinor: d.incomeMinor })),
        };
    };

    return { currency: opts.currency, timezone: opts.timezone, current: shape(current), previous: shape(previous) };
};
