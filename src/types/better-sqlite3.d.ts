declare module 'better-sqlite3' {
  export interface Statement<T = unknown> {
    get(): T | undefined;
  }

  export interface Database {
    close(): void;
    exec(sql: string): unknown;
    pragma(sql: string): unknown;
    prepare<T = unknown>(sql: string): Statement<T>;
  }

  const DatabaseConstructor: {
    new (path: string): Database;
  };

  export default DatabaseConstructor;
}
