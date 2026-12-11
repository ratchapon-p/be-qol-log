import { connection } from "mongoose";
import { dbConnect } from "../configs/dbConnect.config";
import { API_KEY_SCOPES, ApiKeyScope } from "../interfaces/apiKey.interface";
import { User } from "../models";
import { createApiKey, isApiKeyScope, listApiKeys, revokeApiKey } from "../services/auth.service";

// จัดการ API key ของเจ้าของระบบ (FR-SEC-04) — ยังไม่มีหน้าเว็บจนกว่า phase 2
//   yarn apikey create --name n8n --scopes entries:read,entries:write [--days 90]
//   yarn apikey list
//   yarn apikey revoke <id>
// key จริงพิมพ์ออก stdout ครั้งเดียวตอน create (ไม่ผ่าน logger และไม่เก็บที่ใด) ถ้าทำหายต้องสร้างใหม่

const USAGE = `usage:
  yarn apikey create --name <name> --scopes <scope,scope> [--days <n>]
  yarn apikey list
  yarn apikey revoke <id>
scopes: ${API_KEY_SCOPES.join(", ")}
`;

const out = (text: string) => process.stdout.write(`${text}\n`);

class UsageError extends Error {}

const flag = (args: string[], name: string): string | undefined => {
    const i = args.indexOf(`--${name}`);
    if (i === -1) return undefined;
    const value = args[i + 1];
    if (value === undefined || value.startsWith("--")) throw new UsageError(`--${name} needs a value`);
    return value;
};

const parseCreate = (args: string[]) => {
    const name = flag(args, "name")?.trim();
    if (!name || name.length > 100) throw new UsageError("--name is required (max 100 characters)");

    const scopeList = (flag(args, "scopes") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    if (scopeList.length === 0) throw new UsageError("--scopes is required");
    const unknown = scopeList.filter((s) => !isApiKeyScope(s));
    if (unknown.length > 0) throw new UsageError(`unknown scope: ${unknown.join(", ")}`);

    const daysText = flag(args, "days");
    let expiresAt: Date | undefined;
    if (daysText !== undefined) {
        const days = Number(daysText);
        if (!Number.isInteger(days) || days < 1 || days > 3650) throw new UsageError("--days must be an integer between 1 and 3650");
        expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    }
    return { name, scopes: [...new Set(scopeList)] as ApiKeyScope[], expiresAt };
};

const run = async (): Promise<void> => {
    const [command, ...args] = process.argv.slice(2);
    if (!["create", "list", "revoke"].includes(command ?? "")) throw new UsageError("unknown or missing command");

    // validate ก่อนต่อ DB: พิมพ์ผิดจะได้ไม่ต้องรอการเชื่อมต่อ
    const createInput = command === "create" ? parseCreate(args) : undefined;
    const revokeId = command === "revoke" ? args[0] : undefined;
    if (command === "revoke" && !/^[0-9a-fA-F]{24}$/.test(revokeId ?? "")) throw new UsageError("revoke needs a key id (see: yarn apikey list)");

    await dbConnect();
    const owner = await User.findOne({ role: "owner" }).lean();
    if (!owner) throw new Error("no owner user yet — start the server once (it bootstraps the owner from OWNER_TELEGRAM_USER_ID)");

    if (createInput) {
        const key = await createApiKey(owner._id, createInput);
        out(`created: ${key.name} (id ${key.id}, scopes ${key.scopes.join(",")}, expires ${key.expiresAt ?? "never"})`);
        out("");
        out("API key (shown once — store it now, it cannot be retrieved later):");
        out(key.plain);
    } else if (revokeId) {
        const key = await revokeApiKey(owner._id, revokeId);
        out(`revoked: ${key.name} (${key.prefix}…) at ${key.revokedAt}`);
    } else {
        const keys = await listApiKeys(owner._id);
        if (keys.length === 0) out("no api keys");
        for (const k of keys) {
            const state = k.revokedAt ? "revoked" : k.expiresAt && Date.parse(k.expiresAt) <= Date.now() ? "expired" : "active";
            out(`${k.id}  ${k.prefix}…  ${state.padEnd(7)}  ${k.name}  [${k.scopes.join(",")}]  expires=${k.expiresAt ?? "never"}  lastUsed=${k.lastUsedAt ?? "-"}`);
        }
    }
};

run()
    .catch((error) => {
        if (error instanceof UsageError) {
            process.stderr.write(`error: ${error.message}\n\n${USAGE}`);
        } else {
            process.stderr.write(`error: ${error instanceof Error ? error.message : String(error)}\n`);
        }
        process.exitCode = 1;
    })
    .finally(() => connection.close());
