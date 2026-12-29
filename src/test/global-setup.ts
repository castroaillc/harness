import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client, escapeIdentifier } from "pg";

/** Creates the test database if needed, applies migrations, and empties it. */
export default async function setup(): Promise<void> {
    const url = new URL(process.env.DATABASE_URL!);
    const database = url.pathname.slice(1);
    // The tables get emptied below, so never run against a real database
    if (!database.endsWith("_test")) {
        throw new Error(`Refusing to run tests on "${database}": the name must end in "_test"`);
    }

    const adminUrl = new URL(url);
    adminUrl.pathname = "/postgres";
    await withClient(adminUrl, async (client) => {
        const { rowCount } = await client.query("select 1 from pg_database where datname = $1", [database]);
        if (!rowCount) await client.query(`create database ${escapeIdentifier(database)}`);
    });

    await withClient(url, async (client) => {
        await migrate(drizzle(client), { migrationsFolder: "drizzle" });
        const { rows } = await client.query<{ tablename: string }>(
            "select tablename from pg_tables where schemaname = 'public'",
        );
        if (rows.length > 0) {
            await client.query(`truncate ${rows.map((row) => escapeIdentifier(row.tablename)).join(", ")} cascade`);
        }
    });
}

async function withClient(url: URL, run: (client: Client) => Promise<void>): Promise<void> {
    const client = new Client({ connectionString: url.toString() });
    await client.connect();
    try {
        await run(client);
    } finally {
        await client.end();
    }
}
