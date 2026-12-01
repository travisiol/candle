# Next Candle — la tech

## Ce qu'il y a
| Morceau | Où | Rôle |
|---|---|---|
| Contrat de pari mutuel | `contracts/NextCandle.sol` | Une ronde = une bougie HYPE de 5 min. On mise en HYPE (jeton natif d'Elysium) sur vert ou rouge **avant** l'ouverture. Le robot dépose l'ouverture et la clôture lues sur Hyperliquid. Les gagnants récupèrent leur mise + la cagnotte perdante au prorata, moins les frais (pris sur la cagnotte perdante seulement, **5 % maximum, codé en dur**, et **figés à la première mise de chaque ronde** : un changement de réglage ne touche jamais une ronde déjà ouverte). Ronde à un seul camp, égalité ou robot en retard de plus d'une heure : **tout le monde est remboursé, sans frais**. La maison ne prend jamais l'autre côté. Le propriétaire ne peut pas toucher aux mises. |
| Tests | `test/NextCandle.test.js` | 10 cas (dont frais figés par ronde) : mises, limites, pause, vert, rouge, nulle, égalité, retard du robot, droits du propriétaire, réclamation groupée. `npm test` |
| Robot (keeper) | `../site/api/_lib/keeper.js` | Règle les rondes fermées de la dernière heure qui ont des mises, avec la vraie bougie de Hyperliquid (API publique). Ne touche jamais aux mises. |
| Route du robot | `../site/api/keeper.js` | `/api/keeper` sur Vercel, protégée par `NC_CRON_SECRET`, appelée chaque minute par cron-job.org (gratuit). |
| Lien site ↔ contrat | `src/chain.js` → `../site/js/chain.bundle.js` (`npm run build`) | Wallets (EIP-6963 : Rabby, MetaMask…), ajout du réseau Elysium, cagnotte en direct, mise, gains, réclamation. Chargé seulement à l'ouverture du ticket. |
| Wallet dans l'en-tête | `../site/js/slip.js` (`renderHeader`) | Bouton « Connect wallet » (mèche éteinte → flamme allumée une fois connecté), adresse et solde. La connexion marche même sans contrat déployé. |
| Ticket | `../site/js/slip.js` | Cagnotte de la prochaine ronde en direct (toutes les 4 s), gain estimé, mise, historique « Your candles » (côté, résultat, prix déposés = la preuve, gains), réclamation groupée, carte de partage 1200×630 pour une ronde gagnée (partage natif sur mobile, sinon téléchargement + post X prérempli). |
| Cagnotte dans le hero | `../site/js/hero.js` (`heroPot`) | Une requête `eth_call` toutes les 5 s, sans le module lourd ; cachée tant qu'il n'y a pas de mise. |
| Image d'aperçu | `../site/img/og.jpg` | 1200×630, balises og/twitter dans `index.html`. |
| Réglages du réseau | `../site/js/config.js` | Réseau actif (`mainnet` / `testnet`) et adresse du contrat sur chacun. Test : `?net=local&contract=0x…` |

## Réseaux (vérifiés le 1er déc. 2026)
- **Elysium** : chain 99901, RPC `https://rpc.elysium.kinetiq.xyz`, explorateur `https://elysium.kinetiq.xyz` (`/tx/…`, `/address/…`).
- **Elysium Testnet** : chain 99801, RPC `https://testnet-rpc.elysium.kinetiq.xyz`, explorateur `https://explorer-elysium-testnet.t.conduit.xyz`, robinet `https://testnet.elysium.kinetiq.xyz/faucet/` (captcha + wallet : à faire à la main).
- Les deux répondent en CORS ouvert (le site les lit directement) et ont Multicall3 à l'adresse habituelle.

## Vérifié
- `npm test` : 12/12 (dont frais figés par ronde, robot figé par ronde, propriété en deux temps, claimTo).
- `scripts/e2e-site.mjs` (chaîne locale à l'heure réelle requise) : mise depuis la page, cagnotte dans le ticket et dans le hero, historique, règlement, gains, réclamation, carte de partage, **rondes retrouvées sur la chaîne avec une mémoire de navigateur vide**, défilement du ticket. Tout passe.
- `scripts/wallet-test.mjs` : connexion depuis l'en-tête et le ticket sur la page réelle (Elysium, sans contrat), ajout du réseau, déconnexion, reconnexion.
- `scripts/e2e-local.mjs` : chaîne locale réglée 40 min dans le passé, 3 mises, **le vrai robot règle avec la vraie bougie Hyperliquid** (11h45 UTC : 70.472 → 70.174, rouge), 2e passage sans effet, gains réclamés, contrat vidé (rien de bloqué), frais à la trésorerie.
- Parcours du site dans Chrome avec un wallet simulé sur la chaîne locale : ticket → connexion → mise 5 HYPE vert → cagnotte mise à jour quand un 2e joueur mise rouge → règlement → « 7.91 HYPE waiting for you » → réclamé depuis la page (7,91 HYPE reçus) → le ticket défile sur un petit écran.

## Mise en ligne (prête, pas lancée)
1. `cd site && vercel` (projet `nextcandle`, Root Directory = `site`), puis `vercel --prod`.
2. Variables Vercel (Production) : `NC_RPC`, `NC_CHAIN_ID`, `NC_CHAIN_NAME`, `NC_CONTRACT`, `NC_KEEPER_KEY` (copiée depuis `app/.env.local` sans l'afficher), `NC_CRON_SECRET` (au hasard). Redéployer après.
3. cron-job.org : `GET https://<adresse>/api/keeper` avec l'en-tête `Authorization: Bearer <NC_CRON_SECRET>` chaque minute (le plan gratuit de Vercel n'autorise qu'une tâche par jour). La route répond 401 sans le bon secret (testé).

## Pas encore fait (besoin de toi)
1. **HYPE de test** sur le déployeur `0x83FAdA6B74c1282186cEEb6EE92fFD91F7fc0EF6` (0,1 suffit), via le robinet. Puis `node scripts/deploy.mjs testnet` (le robot reçoit son gaz automatiquement).
2. **Frais** : 3 % proposés (fiche § 6), pas encore validés. **Trésorerie** : un wallet à toi (`NC_TREASURY`), sinon le déployeur.
3. **Réseau principal** : un peu de vrai HYPE sur le déployeur, puis `node scripts/deploy.mjs mainnet --yes`.
4. **Robot en ligne** : déploiement Vercel du dossier `site/` + variables `NC_RPC`, `NC_CHAIN_ID`, `NC_CONTRACT`, `NC_KEEPER_KEY`, `NC_CRON_SECRET` + une tâche cron-job.org chaque minute. En attendant : `node scripts/keeper-once.mjs testnet --loop` depuis ce PC.

## Relecture de sécurité (1er déc., agent neuf) et ce qui a été corrigé
- **Critique corrigé** : le propriétaire pouvait se nommer robot et régler une ronde à son avantage. Maintenant le robot de chaque ronde est **figé à sa première mise**, et changer de robot est **annoncé (événement) et ne prend effet qu'après 24 h** (`proposeKeeper` puis `activateKeeper`).
- **Corrigé** : mises fermées **15 s avant l'ouverture** (écart d'horloge du séquenceur) ; le robot attend que la bougie soit **vraiment close** sur Hyperliquid (10 s après la fin + bougie suivante ouverte) ; les rondes jouées sont **retrouvées sur la chaîne** (événements `Bet`) et mémorisées dès le hash ; frais lus **par ronde** ; noms et icônes des wallets et messages d'erreur **échappés** ; secret du robot **seulement en en-tête** ; durée max de la fonction Vercel 60 s ; propriété en deux temps ; `claimTo` pour les wallets-contrats ; adresses nulles refusées.
- **Accepté** : restes d'arrondi de quelques wei par gagnant (aucun déficit possible).
- **Risque restant, à dire aux joueurs** : les prix sont déposés par le robot et vérifiables sur le graphique de Hyperliquid, mais pas encore prouvés par la chaîne. Le séquenceur d'Elysium décide de l'heure et de l'ordre des transactions. Ce risque baisse quand le contrat lira lui-même le prix via HyperCore (~7 déc., non officiel).

## Clés
`npm run keys` crée `NC_DEPLOYER_KEY` et `NC_KEEPER_KEY` dans `app/.env.local` (jamais affichées, jamais commitées, `.gitignore`). Le robot ne peut que déposer des prix ; le déployeur est le propriétaire (réglages, pause des nouvelles mises — jamais des gains ni des remboursements).
