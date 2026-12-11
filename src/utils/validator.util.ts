import { z } from "zod";

const text = z.string().trim().min(1);
const amount = z.number().nonnegative();
const bool = z.boolean()
const date = z.coerce.date()

export const initialTransactionSchema = z.object({
    partnerRefId: text,
    siteCode: text,
    deliveryId: text,
    deviceId: text,
    dispenserId: text,
    fuelType: text,
    fuelPrice: amount,
    grossAmount: amount,
    discountAmount: amount,
    netAmount: amount,
    fuelAmount: amount,
    status: text,
    usePrivilege: bool,
});

export const inquiryTransactionSchema = z.object({
    partnerRefId: text
})

export const confirmTransactionSchema = z.object({
    siteCode: text,
    partnerRefId: text,
    actualFuelType: text,
    actualFuelPrice: amount,
    actualGrossAmount: amount,
    actualDiscountAmount: amount,
    actualNetAmount: amount,
    actualFuelAmount: amount,
    journalId: text,
    actualTungngernTransactionRefId: text,
    businessDate: date
})

export type IPosInitialTransaction = z.infer<typeof initialTransactionSchema>;