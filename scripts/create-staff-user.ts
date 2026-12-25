/**
 * Narzędzie CLI do generowania bezpiecznego hasha hasła i polecenia SQL
 * dla konta w Cloudflare D1.
 *
 * Użycie:
 *   npx tsx scripts/create-staff-user.ts <login> <hasło> <rola: planner|dispatcher> [nazwa wyświetlana]
 *
 * Przykład:
 *   npx tsx scripts/create-staff-user.ts dyspozytor1 HasloTajne123# dispatcher "Jan Kowalski (Dyspozytor)"
 */
import { generateSalt, hashPassword } from "../worker/auth";

const args = process.argv.slice(2);
if (args.length < 3) {
  console.log(`
Użycie:
  npx tsx scripts/create-staff-user.ts <login> <hasło> <planner|dispatcher> [nazwa wyświetlana]

Przykłady:
  npx tsx scripts/create-staff-user.ts dyspozytor_jan Bezpieczne123# dispatcher "Jan Kowalski"
  npx tsx scripts/create-staff-user.ts planista_anna SuperHaslo456! planner "Anna Nowak"
`);
  process.exit(0);
}

const [username, password, roleRaw, ...displayNameParts] = args;
const role = roleRaw.toLowerCase() === "dispatcher" ? "dispatcher" : "planner";
const displayName = displayNameParts.join(" ") || username;

const salt = generateSalt();
const hash = await hashPassword(password, salt);
const userId = `usr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
const now = Date.now();

console.log("\n=======================================================");
console.log("Wygenerowane konto służbowe:");
console.log(`  Login:        ${username}`);
console.log(`  Rola:         ${role}`);
console.log(`  Nazwa:        ${displayName}`);
console.log(`  Sól:          ${salt}`);
console.log(`  Hash:         ${hash}`);
console.log("=======================================================\n");

const sql = `INSERT INTO staff_users (id, username, password_hash, salt, role, display_name, active, created_at_ms) VALUES ('${userId}', '${username.replace(/'/g, "''")}', '${hash}', '${salt}', '${role}', '${displayName.replace(/'/g, "''")}', 1, ${now});`;

console.log("-------------------------------------------------------");
console.log("OPCJA 1: W konsoli WWW w panelu Cloudflare (zakładka Console):");
console.log("Wklej wyłącznie poniższy kod SQL:");
console.log("-------------------------------------------------------");
console.log(sql);
console.log("\n-------------------------------------------------------");
console.log("OPCJA 2: W terminalu (PowerShell / Linux / Mac):");
console.log("-------------------------------------------------------");
console.log(
  `npx wrangler d1 execute mapa2-users --remote --command="${sql.replace(/"/g, '\\"')}"\n`,
);
