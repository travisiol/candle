require("@nomicfoundation/hardhat-viem");

/** Hardhat sert seulement à compiler et à tester en local (chaîne EVM identique à Elysium, un nœud Arbitrum Nitro).
 *  NC_INITIAL_DATE (ISO) démarre la chaîne locale dans le passé : les vraies bougies de Hyperliquid existent déjà,
 *  ce qui permet de tester le robot de bout en bout sans attendre. */
module.exports = {
  solidity: {
    version: "0.8.24",
    settings: { optimizer: { enabled: true, runs: 500 }, evmVersion: "paris" },   // paris : aucun opcode récent, sûr sur Nitro
  },
  networks: {
    hardhat: {
      chainId: 31337,
      ...(process.env.NC_INITIAL_DATE ? { initialDate: process.env.NC_INITIAL_DATE } : {}),
    },
  },
  paths: { sources: "./contracts", tests: "./test", artifacts: "./artifacts", cache: "./cache" },
};
