/**
 * Narzędzie CLI do generowania bezpiecznego hasha hasła i polecenia SQL
 * dla konta w Cloudflare D1.
 *
 * Użycie:
 *   npx tsx scripts/create-staff-user.ts <login> <hasło> <administrator|planista|dyspozytor|kierowca> [nazwa wyświetlana] [email]
 *
 * Przykład:
 *   npx tsx scripts/create-staff-user.ts admin HasloTajne123# administrator "Główny Administrator" admin@komunikacja.pl
 */
import { generateSalt, hashPassword, normalizeStaffRole } from "../worker/auth";

const args = process.argv.slice(2);
if (args.length < 3) {
  console.log(`
Użycie:
  npx tsx scripts/create-staff-user.ts <login> <hasło> <rola: administrator|planista|dyspozytor|kierowca> [nazwa wyświetlana] [email]

Przykłady:
  npx tsx scripts/create-staff-user.ts admin Tajne123# administrator "Główny Administrator" admin@komunikacja.pl
  npx tsx scripts/create-staff-user.ts planista_anna SuperHaslo456! planista "Anna Nowak" anna@komunikacja.pl
  npx tsx scripts/create-staff-user.ts dyspozytor_jan Bezpieczne123# dyspozytor "Jan Kowalski" jan@komunikacja.pl
  npx tsx scripts/create-staff-user.ts kierowca_piotr Haslo789! kierowca "Piotr Wiśniewski"
`);
  process.exit(0);
}

const [username, password, roleRaw, displayNameRaw, emailRaw] = args;
const role = normalizeStaffRole(roleRaw);
if (!role) {
  console.error(
    `Nieprawidłowa rola: ${roleRaw}. Dozwolone: administrator, planista, dyspozytor, kierowca.`,
  );
  process.exit(1);
}
const displayName = displayNameRaw || username;
const email = emailRaw || null;

const salt = generateSalt();
const hash = await hashPassword(password, salt);
const userId = `usr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
const now = Date.now();

console.log("\n=======================================================");
console.log("Wygenerowane konto służbowe:");
console.log(`  Login:        ${username}`);
console.log(`  Rola:         ${role}`);
console.log(`  Email:        ${email || "(brak)"}`);
console.log(`  Nazwa:        ${displayName}`);
console.log(`  Sól:          ${salt}`);
console.log(`  Hash:         ${hash}`);
console.log("=======================================================\n");

const sql = `INSERT INTO staff_users (id, username, email, password_hash, salt, role, display_name, active, created_at_ms) VALUES ('${userId}', '${username.replace(/'/g, "''")}', ${email ? `'${email.replace(/'/g, "''")}'` : "NULL"}, '${hash}', '${salt}', '${role}', '${displayName.replace(/'/g, "''")}', 1, ${now});`;

console.log("-------------------------------------------------------");
console.log("OPCJA 1: W konsoli WWW w panelu Cloudflare (zakładka Console):");
console.log("Wklej wyłącznie poniższy kod SQL:");
console.log("-------------------------------------------------------");
console.log(sql);
console.log("\n-------------------------------------------------------");
console.log("OPCJA 2: W terminalu (PowerShell / Linux / Mac):");
console.log("-------------------------------------------------------");
console.log(
  `npx wrangler d1 execute mapa2-history --remote --command="${sql.replace(/"/g, '\\"')}"\n`,
);
