// Tests du contrat Next Candle (chaîne locale Hardhat). Lancer : npm test
const assert = require("node:assert/strict");
const hre = require("hardhat");
const { parseEther, getAddress } = require("viem");

const ROUND = 300n;
const E = (x) => parseEther(String(x));

async function now() { return (await (await hre.viem.getPublicClient()).getBlock()).timestamp; }
async function setTime(t) { await hre.network.provider.send("evm_setNextBlockTimestamp", [Number(t)]); await hre.network.provider.send("evm_mine"); }
async function expectRevert(p, name) {
  await assert.rejects(p, (e) => { assert.match(String(e.message || e), new RegExp(name)); return true; });
}

describe("NextCandle", function () {
  let c, pub, owner, keeper, treasury, alice, bob, carol, round;

  beforeEach(async () => {
    [owner, keeper, treasury, alice, bob, carol] = await hre.viem.getWalletClients();
    pub = await hre.viem.getPublicClient();
    // frais 3 % sur la cagnotte perdante, mise min 0,1 HYPE, max 100 HYPE
    c = await hre.viem.deployContract("NextCandle", [keeper.account.address, treasury.account.address, 300, E(0.1), E(100)]);
    // se placer au milieu d'une bougie : la prochaine ronde est connue
    const t = await now();
    const base = (t / ROUND + 2n) * ROUND;
    await setTime(base + 120n);   // 3 minutes avant l'ouverture
    round = base + ROUND;
  });

  const as = (w) => ({ account: w.account });
  const bet = (w, green, amt, r = round) => c.write.bet([r, green], { ...as(w), value: E(amt) });

  it("accepte les mises sur la prochaine bougie seulement, avant son ouverture", async () => {
    await bet(alice, true, 1);
    const r = await c.read.rounds([round]);
    assert.equal(r[0], E(1));
    await expectRevert(bet(alice, true, 1, round + ROUND), "BadRound");   // pas deux bougies d'avance
    await expectRevert(bet(alice, true, 1, round - ROUND), "BadRound");   // pas la bougie en cours
    await setTime(round - 10n);                                          // 10 s avant l'ouverture : fermé
    await expectRevert(bet(bob, false, 1, round), "BetsClosed");
    await setTime(round);                                                // la bougie s'ouvre
    await expectRevert(bet(bob, false, 1, round), "BadRound");
  });

  it("refuse les mises hors limites et en pause", async () => {
    await expectRevert(bet(alice, true, 0.05), "BadAmount");
    await bet(alice, true, 60);
    await expectRevert(bet(alice, false, 50), "BadAmount");            // 110 > 100 par joueur et par ronde
    await c.write.setConfig([treasury.account.address, 300, E(0.1), E(100), true], as(owner));
    await expectRevert(bet(bob, true, 1), "Paused");
  });

  it("vert gagne : les gagnants récupèrent leur mise + la cagnotte rouge moins 3 %", async () => {
    await bet(alice, true, 10);   // vert
    await bet(bob, true, 30);     // vert
    await bet(carol, false, 20);  // rouge
    await expectRevert(c.write.settle([round, 69_000_000n, 69_100_000n], as(keeper)), "TooEarly");
    await setTime(round + ROUND);
    await expectRevert(c.write.settle([round, 69_000_000n, 69_100_000n], as(alice)), "NotKeeper");
    await c.write.settle([round, 69_000_000n, 69_100_000n], as(keeper));
    // cagnotte rouge 20, frais 3 % = 0,6, à partager 19,4 entre 40 de vert
    assert.equal(await c.read.claimable([round, alice.account.address]), E(10) + (E(10) * E(19.4)) / E(40));
    assert.equal(await c.read.claimable([round, bob.account.address]), E(30) + (E(30) * E(19.4)) / E(40));
    assert.equal(await c.read.claimable([round, carol.account.address]), 0n);
    assert.equal(await c.read.feesOwed(), E(0.6));

    const before = await pub.getBalance({ address: alice.account.address });
    const h = await c.write.claim([[round]], as(alice));
    const rc = await pub.waitForTransactionReceipt({ hash: h });
    const after = await pub.getBalance({ address: alice.account.address });
    assert.equal(after - before + rc.gasUsed * rc.effectiveGasPrice, E(14.85));
    await expectRevert(c.write.claim([[round]], as(alice)), "BadAmount");   // pas deux fois

    await c.write.claim([[round]], as(bob));
    await c.write.sweepFees(as(carol));                                       // n'importe qui peut envoyer les frais à la trésorerie
    assert.equal(await pub.getBalance({ address: c.address }), 0n);           // tout est distribué, rien ne reste bloqué
  });

  it("rouge gagne", async () => {
    await bet(alice, true, 5);
    await bet(bob, false, 5);
    await setTime(round + ROUND);
    await c.write.settle([round, 69_100_000n, 69_000_000n], as(keeper));
    assert.equal(await c.read.claimable([round, bob.account.address]), E(5) + E(5) - E(0.15));
    assert.equal(await c.read.claimable([round, alice.account.address]), 0n);
  });

  it("ronde nulle : un seul camp, ou clôture = ouverture → remboursement complet, sans frais", async () => {
    await bet(alice, true, 3);
    await setTime(round + ROUND);
    await c.write.settle([round, 69_000_000n, 69_100_000n], as(keeper));
    assert.equal(await c.read.claimable([round, alice.account.address]), E(3));
    assert.equal(await c.read.feesOwed(), 0n);
  });

  it("égalité parfaite remboursée", async () => {
    await bet(alice, true, 2); await bet(bob, false, 2);
    await setTime(round + ROUND);
    await c.write.settle([round, 69_000_000n, 69_000_000n], as(keeper));
    assert.equal(await c.read.claimable([round, alice.account.address]), E(2));
    assert.equal(await c.read.claimable([round, bob.account.address]), E(2));
  });

  it("robot en retard de plus d'une heure : la ronde ne se règle plus, chacun est remboursé", async () => {
    await bet(alice, true, 4); await bet(bob, false, 6);
    await setTime(round + ROUND + 3601n);
    await expectRevert(c.write.settle([round, 1n, 2n], as(keeper)), "TooLate");
    assert.equal(await c.read.claimable([round, alice.account.address]), E(4));
    assert.equal(await c.read.claimable([round, bob.account.address]), E(6));
    await c.write.claim([[round]], as(bob));
  });

  it("le propriétaire ne peut ni toucher les mises, ni monter les frais au-delà de 5 %", async () => {
    await bet(alice, true, 10); await bet(bob, false, 10);
    await expectRevert(c.write.setConfig([treasury.account.address, 501, 0n, 0n, false], as(owner)), "BadFee");
    await expectRevert(c.write.setConfig([treasury.account.address, 100, 0n, 0n, false], as(alice)), "NotOwner");
    await expectRevert(c.write.sweepFees(as(owner)), "BadAmount");          // aucun frais avant règlement
    // un envoi direct de HYPE au contrat est refusé
    await expectRevert(owner.sendTransaction({ to: c.address, value: E(1) }), "BadAmount");
  });

  it("les frais d'une ronde sont figés à sa première mise", async () => {
    await bet(alice, true, 10); await bet(bob, false, 10);
    await c.write.setConfig([treasury.account.address, 500, E(0.1), E(100), false], as(owner));   // 5 % après coup
    await setTime(round + ROUND);
    await c.write.settle([round, 1n, 2n], as(keeper));
    assert.equal(await c.read.feesOwed(), E(0.3));                                   // toujours 3 % pour cette ronde
    assert.equal(await c.read.claimable([round, alice.account.address]), E(19.7));
  });

  it("réclamer plusieurs rondes d'un coup", async () => {
    await bet(alice, true, 1); await bet(bob, false, 1);
    const r1 = round;
    await setTime(r1 + 60n);                            // r1 en cours : on mise sur la suivante
    const r2 = r1 + ROUND;
    await bet(alice, false, 1, r2); await bet(bob, true, 1, r2);
    await setTime(r2 + ROUND);
    await c.write.settle([r1, 100n, 200n], as(keeper));  // r1 verte : alice gagne
    await c.write.settle([r2, 200n, 100n], as(keeper));  // r2 rouge : alice gagne
    const due = (await c.read.claimable([r1, alice.account.address])) + (await c.read.claimable([r2, alice.account.address]));
    assert.equal(due, E(1.97) * 2n);
    await c.write.claim([[r1, r2]], as(alice));
    assert.equal(getAddress(await c.read.owner()), getAddress(owner.account.address));
  });

  it("le propriétaire ne peut pas se nommer robot pour régler une ronde ouverte", async () => {
    await bet(alice, true, 10); await bet(bob, false, 10);                       // robot de la ronde figé : keeper
    await c.write.proposeKeeper([owner.account.address], as(owner));
    await expectRevert(c.write.activateKeeper(as(owner)), "NotReady");           // il faut attendre 24 h
    await setTime(round + ROUND);
    await expectRevert(c.write.settle([round, 2n, 1n], as(owner)), "NotKeeper"); // pas le robot de cette ronde
    await c.write.settle([round, 1n, 2n], as(keeper));
    // même après 24 h, une ronde ouverte avant garde son robot ; les nouvelles prennent le nouveau
    await setTime(round + 86_400n + 600n);
    await c.write.activateKeeper(as(carol));
    assert.equal(getAddress(await c.read.keeper()), getAddress(owner.account.address));
  });

  it("propriété en deux temps, claimTo, pas d'adresse nulle", async () => {
    await c.write.transferOwnership([alice.account.address], as(owner));
    assert.equal(getAddress(await c.read.owner()), getAddress(owner.account.address));
    await c.write.acceptOwnership(as(alice));
    assert.equal(getAddress(await c.read.owner()), getAddress(alice.account.address));
    await bet(alice, true, 2); await bet(bob, false, 2);
    await setTime(round + ROUND);
    await c.write.settle([round, 1n, 2n], as(keeper));
    const before = await pub.getBalance({ address: carol.account.address });
    await c.write.claimTo([[round], carol.account.address], as(alice));
    assert.equal((await pub.getBalance({ address: carol.account.address })) - before, E(3.94));
  });
});
