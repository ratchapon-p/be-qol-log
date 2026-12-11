import { Schema, model } from "mongoose";
import { API_KEY_SCOPES, IApiKey } from "../interfaces/apiKey.interface";

const apiKeySchema = new Schema<IApiKey>(
    {
        userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
        name: { type: String, required: true, trim: true, maxlength: 100 },
        prefix: { type: String, required: true },
        keyHash: { type: String, required: true, select: false },
        scopes: {
            type: [{ type: String, enum: API_KEY_SCOPES }],
            validate: {
                validator: (scopes: string[]) => scopes.length > 0,
                message: "scopes must not be empty",
            },
        },
        expiresAt: { type: Date },
        lastUsedAt: { type: Date },
        revokedAt: { type: Date },
    },
    { timestamps: true },
);

// middleware ค้นหาด้วย hash ของ key ที่ client ส่งมา
apiKeySchema.index({ keyHash: 1 }, { unique: true });
apiKeySchema.index({ userId: 1 });

export const ApiKey = model<IApiKey>("ApiKey", apiKeySchema, "cltApiKeys");
