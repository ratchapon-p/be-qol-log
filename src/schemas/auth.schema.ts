import { z } from "zod";

export const loginSchema = z.strictObject({
    token: z.string().min(1).max(100),
});
export type LoginBody = z.output<typeof loginSchema>;
