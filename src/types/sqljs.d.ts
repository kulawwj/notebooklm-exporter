declare module "sql.js" {
  export interface QueryExecResult {
    columns: string[];
    values: Array<Array<string | number | null>>;
  }

  export interface Statement {
    bind(values?: unknown[] | Record<string, unknown>): void;
    free(): boolean;
    get(): Array<string | number | null>;
    getAsObject(params?: unknown[] | Record<string, unknown>): Record<string, unknown>;
    run(values?: unknown[] | Record<string, unknown>): void;
    step(): boolean;
  }

  export interface Database {
    close(): void;
    exec(sql: string, params?: unknown[]): QueryExecResult[];
    export(): Uint8Array;
    prepare(sql: string, params?: unknown[]): Statement;
    run(sql: string, params?: unknown[]): void;
  }

  export interface SqlJsStatic {
    Database: new (data?: Uint8Array | ArrayLike<number>) => Database;
  }

  export interface InitSqlJsConfig {
    locateFile?: (file: string) => string;
  }

  export default function initSqlJs(config?: InitSqlJsConfig): Promise<SqlJsStatic>;
}
