import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";

import { nowIso } from "./time";

export interface Logger {
  info(message: string, extra?: Record<string, unknown>): Promise<void>;
  warn(message: string, extra?: Record<string, unknown>): Promise<void>;
  error(message: string, extra?: Record<string, unknown>): Promise<void>;
}

interface LogPayload {
  level: "INFO" | "WARN" | "ERROR";
  message: string;
  timestamp: string;
  extra?: Record<string, unknown>;
}

class FileLogger implements Logger {
  constructor(private readonly logFilePath: string) {}

  async info(message: string, extra?: Record<string, unknown>): Promise<void> {
    await this.write("INFO", message, extra);
  }

  async warn(message: string, extra?: Record<string, unknown>): Promise<void> {
    await this.write("WARN", message, extra);
  }

  async error(message: string, extra?: Record<string, unknown>): Promise<void> {
    await this.write("ERROR", message, extra);
  }

  private async write(level: LogPayload["level"], message: string, extra?: Record<string, unknown>): Promise<void> {
    const payload: LogPayload = {
      level,
      message,
      timestamp: nowIso(),
      extra
    };

    const line = JSON.stringify(payload);
    const consoleLine = `[${payload.timestamp}] ${level} ${message}`;

    if (level === "ERROR") {
      console.error(consoleLine, extra ?? "");
    } else if (level === "WARN") {
      console.warn(consoleLine, extra ?? "");
    } else {
      console.log(consoleLine, extra ?? "");
    }

    await appendFile(this.logFilePath, `${line}\n`, "utf8");
  }
}

export async function createLogger(logFilePath: string): Promise<Logger> {
  await mkdir(path.dirname(logFilePath), { recursive: true });
  return new FileLogger(logFilePath);
}
