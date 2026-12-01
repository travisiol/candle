// Next Candle — réglages du réseau et du contrat. Seul fichier à changer pour passer du testnet au réseau principal.
// En test : ?net=local&contract=0x… (chaîne Hardhat locale) ou ?net=testnet&contract=0x…
(() => {
  const NETWORKS = {
    mainnet: { net: "mainnet", id: 99901, name: "Elysium", rpc: "https://rpc.elysium.kinetiq.xyz", explorer: "https://elysium.kinetiq.xyz", txPath: "/tx/" },
    testnet: { net: "testnet", id: 99801, name: "Elysium Testnet", rpc: "https://testnet-rpc.elysium.kinetiq.xyz", explorer: "https://explorer-elysium-testnet.t.conduit.xyz", txPath: "/tx/" },
    local:   { net: "local",   id: 31337, name: "Local", rpc: "http://127.0.0.1:8546", explorer: "", txPath: "/tx/" },
  };
  // Le contrat déployé sur chaque réseau (vide = pas encore déployé : le ticket le dit, sans bloquer le site).
  const CONTRACTS = { mainnet: "", testnet: "", local: "" };
  const ACTIVE = "mainnet";

  const q = new URLSearchParams(location.search);
  const net = NETWORKS[q.get("net")] ? q.get("net") : ACTIVE;
  window.NC_CONFIG = { ...NETWORKS[net], contract: q.get("contract") || CONTRACTS[net] };
})();
