import { readFile, rename, writeFile, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";

const exportDir = "/workspace/supabase-export";
const dataDir = `${exportDir}/tiavanete`;
const privateDir = `${exportDir}/secrets`;

const read = async (name) => JSON.parse(await readFile(`${dataDir}/${name}.json`, "utf8"));

function sqlValue(value) {
  if (value === null) return "NULL";
  if (Number.isSafeInteger(value)) return String(value);
  if (typeof value === "string") {
    if (value.includes("\0")) {
      return `CAST(X'${Buffer.from(value, "utf8").toString("hex")}' AS TEXT)`;
    }
    return `'${value.replaceAll("'", "''")}'`;
  }
  throw new Error("Tipo de dado inesperado na exportação.");
}

async function main() {
  const tables = {
    materials: await read("materials"),
    comments: await read("comments"),
    site_settings: await read("site_settings"),
    materials_url_backup: await read("materials_url_backup"),
    site_settings_url_backup: await read("site_settings_url_backup"),
  };
  const authUsers = await read("auth_users");
  const roles = new Map();
  for (const { user_id, role } of await read("user_roles")) {
    if (role === "admin" || !roles.has(user_id)) roles.set(user_id, role);
  }
  const hashes = new Map(JSON.parse(await readFile(
    `${privateDir}/tiavanete_auth_password_hashes.json`, "utf8",
  )).map((row) => [row.id, row]));
  tables.users = authUsers.map(({ id, email, created_at, last_sign_in_at }) => {
    const hash = hashes.get(id);
    if (hash?.email?.toLowerCase() !== email.toLowerCase()
        || !/^\$2[aby]\$10\$[./A-Za-z0-9]{53}$/.test(hash.encrypted_password)) {
      throw new Error("Exportação de senhas incompleta ou em formato inesperado.");
    }
    return { id, email, password_hash: hash.encrypted_password, role: roles.get(id) ?? "user",
      created_at, last_sign_in_at };
  });

  const columns = {
    materials: "id title category description file_path file_url file_name file_size mime_type likes_count created_at cover_url",
    comments: "id material_id author_name content created_at",
    site_settings: "key value updated_at",
    materials_url_backup: "id file_url cover_url",
    site_settings_url_backup: "key value updated_at",
    users: "id email password_hash role created_at last_sign_in_at",
  };
  const lines = ["comments", "material_likes", "sessions", "rate_limits", "storage_lock",
    "materials", "site_settings", "users", "materials_url_backup", "site_settings_url_backup"]
    .map((table) => `DELETE FROM ${table};`);
  for (const [table, rows] of Object.entries(tables)) {
    const fields = columns[table].split(" ");
    for (const row of rows) {
      lines.push(`INSERT INTO ${table} (${fields.join(", ")}) VALUES (${fields.map((key) => sqlValue(row[key])).join(", ")});`);
    }
  }
  lines.push("-- Fim da importação.", "");
  const output = `${privateDir}/tiavanete-d1-import.sql`;
  const temp = `${output}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, lines.join("\n"), { flag: "wx", mode: 0o600 });
    await rename(temp, output);
  } finally {
    await rm(temp, { force: true });
  }

  const counts = Object.fromEntries(Object.entries(tables).map(([table, rows]) => [table, rows.length]));
  counts.categories = Object.fromEntries(["mensagens", "imagens", "pdfs"].map((category) =>
    [category, tables.materials.filter((row) => row.category === category).length]));
  const summary = JSON.stringify(counts, null, 2) + "\n";
  await writeFile(`${dataDir}/expected-counts.json`, summary);
  process.stdout.write(summary);
}

main().catch(() => {
  console.error("Não foi possível gerar a importação. Confira os arquivos da exportação e as permissões.");
  process.exitCode = 1;
});
