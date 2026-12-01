// Route Vercel /api/keeper : appelée chaque minute par un cron (cron-job.org, gratuit), avec la clé secrète.
// Les variables (NC_RPC, NC_CHAIN_ID, NC_CONTRACT, NC_KEEPER_KEY, NC_CRON_SECRET) vivent seulement dans Vercel.
import { runKeeper } from "./_lib/keeper.js";

export default async function handler(req, res) {
  const secret = process.env.NC_CRON_SECRET;
  const given = req.headers["authorization"]?.replace(/^Bearer /, "");   // seulement en en-tête : jamais dans l'URL (journaux)
  if (!secret || given !== secret) return res.status(401).json({ ok: false });
  try {
    const out = await runKeeper(process.env);
    res.status(200).json({ ok: true, settled: out });
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e.shortMessage || e.message || e) });
  }
}
