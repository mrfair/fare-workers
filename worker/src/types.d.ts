// worker/src/types.d.ts
declare global {
  interface D1Database {
    prepare(query: string): D1PreparedStatement;
    batch(statements: D1PreparedStatement[]): Promise<any>;
    exec(query: string): Promise<void>;
  }
  interface D1PreparedStatement {
    bind(...values: any[]): D1PreparedStatement;
    first<T = any>(colName?: string): Promise<T | null>;
    all<T = any>(): Promise<{ results: T[] }>;
    run<T = any>(): Promise<T>;
  }
}
export {};
