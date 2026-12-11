// logger แบบเบา ๆ แทน container.logger เดิม (เขียนลง stdout/stderr โดยไม่ใช้ console)
type Level = "INFO" | "WARN" | "ERROR";

const write = (level: Level, message: string, meta?: unknown) => {
    const line = `${new Date().toISOString()} [${level}] ${message}${meta === undefined ? "" : ` ${JSON.stringify(meta)}`}\n`;
    (level === "ERROR" ? process.stderr : process.stdout).write(line);
};

export const logger = {
    info: (message: string, meta?: unknown) => write("INFO", message, meta),
    warn: (message: string, meta?: unknown) => write("WARN", message, meta),
    error: (message: string, meta?: unknown) => write("ERROR", message, meta),
};
