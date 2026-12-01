// Crée les deux clés du projet dans app/.env.local (jamais affichées) : le déployeur (propriétaire du contrat)
// et le robot (keeper). N'écrase jamais une clé existante. Affiche seulement les ADRESSES publiques.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const file = new URL("../.env.local", import.meta.url);
const env = existsSync(file) ? readFileSync(file, "utf8") : "";
const has = (k) => new RegExp("^" + k + "=0x[0-9a-fA-F]{64}", "m").test(env);
let add = "";
for (const k of ["NC_DEPLOYER_KEY", "NC_KEEPER_KEY"]) if (!has(k)) add += `${k}=${generatePrivateKey()}\n`;
if (add) writeFileSync(file, env + (env && !env.endsWith("\n") ? "\n" : "") + add);
const all = readFileSync(file, "utf8");
for (const k of ["NC_DEPLOYER_KEY", "NC_KEEPER_KEY"]) {
  const v = all.match(new RegExp("^" + k + "=(0x[0-9a-fA-F]{64})", "m"))[1];
  console.log(k.replace("_KEY", "").replace("NC_", "").toLowerCase().padEnd(9), privateKeyToAccount(v).address);
}
