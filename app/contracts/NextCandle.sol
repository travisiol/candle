// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title Next Candle — pari mutuel sur la bougie HYPE de 5 minutes de Hyperliquid
/// @notice Une ronde = une bougie de 5 min, identifiée par son heure d'ouverture (en secondes, multiple de 300).
///         On mise en HYPE (jeton natif d'Elysium) sur verte ou rouge AVANT l'ouverture de la bougie.
///         Après la clôture, le robot (keeper) dépose l'ouverture et la clôture lues sur Hyperliquid.
///         Les gagnants récupèrent leur mise plus une part de la cagnotte perdante, au prorata,
///         moins les frais du jeu prélevés sur la cagnotte perdante seulement.
///         Ronde nulle (un seul camp, ou clôture = ouverture), ou ronde non réglée dans l'heure : tout le monde est remboursé, sans frais.
///         La maison ne prend jamais l'autre côté d'un pari.
///         Confiance : le robot de chaque ronde est figé à sa première mise ; changer de robot est annoncé et ne prend
///         effet qu'après 24 h ; les mises ferment 15 s avant l'ouverture de la bougie.
contract NextCandle {
    uint256 public constant ROUND = 300;              // une bougie de 5 minutes
    uint256 public constant SETTLE_WINDOW = 1 hours;  // au-delà, la ronde n'est plus réglable : remboursement
    uint16 public constant MAX_FEE_BPS = 500;         // les frais ne peuvent jamais dépasser 5 %
    uint256 public constant BET_LOCK = 15;            // les mises ferment 15 s avant l'ouverture (écart d'horloge du séquenceur)
    uint256 public constant KEEPER_DELAY = 24 hours;  // un changement de robot est public et attend 24 h

    uint8 internal constant OPEN = 0;
    uint8 internal constant GREEN = 1;
    uint8 internal constant RED = 2;
    uint8 internal constant VOID = 3;

    struct Round {
        uint128 green;      // total misé sur vert (wei)
        uint128 red;        // total misé sur rouge (wei)
        uint64 openPrice;   // ouverture de la bougie Hyperliquid, x 1e6
        uint64 closePrice;  // clôture de la bougie Hyperliquid, x 1e6
        uint8 result;       // 0 ouverte, 1 verte, 2 rouge, 3 nulle (remboursée)
        uint16 feeBps;      // frais figés à la première mise de la ronde : un changement de réglage ne touche jamais une ronde déjà ouverte
        uint128 fee;        // frais pris sur la cagnotte perdante (wei)
    }

    mapping(uint256 => Round) public rounds;
    mapping(uint256 => mapping(address => uint256)) public greenOf;
    mapping(uint256 => mapping(address => uint256)) public redOf;
    mapping(uint256 => mapping(address => bool)) public claimed;
    mapping(uint256 => address) public roundKeeper;   // le robot de la ronde, figé à sa première mise

    address public owner;
    address public pendingOwner;
    address public keeper;
    address public pendingKeeper;
    uint256 public pendingKeeperAt;   // date à partir de laquelle pendingKeeper peut devenir le robot
    address public treasury;
    uint16 public feeBps;
    uint256 public minBet;
    uint256 public maxBet;      // par ronde et par joueur (0 = sans limite)
    bool public paused;         // bloque seulement les nouvelles mises, jamais les gains ni les remboursements
    uint256 public feesOwed;    // frais pas encore envoyés à la trésorerie

    uint256 private locked = 1;

    event Bet(uint256 indexed round, address indexed player, bool green, uint256 amount);
    event Settled(uint256 indexed round, uint64 openPrice, uint64 closePrice, uint8 result, uint256 fee);
    event Claimed(uint256 indexed round, address indexed player, uint256 amount);
    event Config(address treasury, uint16 feeBps, uint256 minBet, uint256 maxBet, bool paused);
    event OwnerChanged(address owner);
    event OwnerProposed(address owner);
    event KeeperProposed(address keeper, uint256 activeAt);
    event KeeperChanged(address keeper);

    error NotOwner();
    error NotKeeper();
    error BadRound();
    error BetsClosed();
    error Paused();
    error BadAmount();
    error TooEarly();
    error AlreadySettled();
    error TooLate();
    error BadFee();
    error Reentrant();
    error TransferFailed();
    error NotReady();
    error ZeroAddress();

    modifier onlyOwner() { if (msg.sender != owner) revert NotOwner(); _; }
    modifier noReentry() { if (locked != 1) revert Reentrant(); locked = 2; _; locked = 1; }

    constructor(address keeper_, address treasury_, uint16 feeBps_, uint256 minBet_, uint256 maxBet_) {
        if (feeBps_ > MAX_FEE_BPS) revert BadFee();
        if (keeper_ == address(0) || treasury_ == address(0)) revert ZeroAddress();
        owner = msg.sender;
        keeper = keeper_;
        treasury = treasury_;
        feeBps = feeBps_;
        minBet = minBet_;
        maxBet = maxBet_;
        emit OwnerChanged(msg.sender);
        emit KeeperChanged(keeper_);
        emit Config(treasury_, feeBps_, minBet_, maxBet_, false);
    }

    // ------------------------------------------------------------------ jeu

    /// @notice La prochaine bougie sur laquelle on peut miser (celle qui s'ouvre au prochain multiple de 5 min).
    function nextRound() public view returns (uint256) {
        return (block.timestamp / ROUND + 1) * ROUND;
    }

    /// @notice Miser sur la prochaine bougie. `round` doit être son heure d'ouverture (secondes).
    function bet(uint256 round, bool green) external payable {
        if (paused) revert Paused();
        if (round % ROUND != 0 || round != nextRound()) revert BadRound();
        if (block.timestamp + BET_LOCK >= round) revert BetsClosed();
        if (msg.value == 0 || msg.value < minBet) revert BadAmount();
        uint256 mine = greenOf[round][msg.sender] + redOf[round][msg.sender] + msg.value;
        if (maxBet != 0 && mine > maxBet) revert BadAmount();

        Round storage r = rounds[round];
        if (r.green == 0 && r.red == 0) { r.feeBps = feeBps; roundKeeper[round] = keeper; }
        if (green) { r.green += uint128(msg.value); greenOf[round][msg.sender] += msg.value; }
        else { r.red += uint128(msg.value); redOf[round][msg.sender] += msg.value; }
        emit Bet(round, msg.sender, green, msg.value);
    }

    /// @notice Le robot dépose l'ouverture et la clôture de la bougie Hyperliquid (x 1e6), après sa clôture.
    function settle(uint256 round, uint64 openPrice, uint64 closePrice) external {
        address k = roundKeeper[round];
        if (msg.sender != (k == address(0) ? keeper : k)) revert NotKeeper();
        if (round % ROUND != 0) revert BadRound();
        if (block.timestamp < round + ROUND) revert TooEarly();
        if (block.timestamp > round + ROUND + SETTLE_WINDOW) revert TooLate();
        Round storage r = rounds[round];
        if (r.result != OPEN) revert AlreadySettled();
        if (openPrice == 0 || closePrice == 0) revert BadAmount();

        r.openPrice = openPrice;
        r.closePrice = closePrice;
        if (r.green == 0 || r.red == 0 || openPrice == closePrice) {
            r.result = VOID;
        } else {
            r.result = closePrice > openPrice ? GREEN : RED;
            uint256 losers = r.result == GREEN ? r.red : r.green;
            uint256 fee = (losers * r.feeBps) / 10_000;
            r.fee = uint128(fee);
            feesOwed += fee;
        }
        emit Settled(round, openPrice, closePrice, r.result, r.fee);
    }

    /// @notice Ce qu'un joueur peut réclamer sur une ronde (0 si rien, ou déjà réclamé).
    function claimable(uint256 round, address player) public view returns (uint256) {
        if (claimed[round][player]) return 0;
        Round storage r = rounds[round];
        uint256 g = greenOf[round][player];
        uint256 d = redOf[round][player];
        if (g + d == 0) return 0;
        uint8 res = r.result;
        if (res == OPEN) {
            // jamais réglée dans le délai : remboursement
            if (block.timestamp > round + ROUND + SETTLE_WINDOW) return g + d;
            return 0;
        }
        if (res == VOID) return g + d;
        uint256 winPool = res == GREEN ? r.green : r.red;
        uint256 losePool = res == GREEN ? r.red : r.green;
        uint256 stake = res == GREEN ? g : d;
        if (stake == 0) return 0;
        return stake + (stake * (losePool - r.fee)) / winPool;
    }

    /// @notice Réclamer ses gains ou remboursements sur plusieurs rondes d'un coup.
    function claim(uint256[] calldata roundList) external { _claim(roundList, msg.sender); }

    /// @notice Pareil, mais envoyé à une autre adresse (wallets-contrats qui refusent le HYPE natif).
    function claimTo(uint256[] calldata roundList, address to) external {
        if (to == address(0)) revert ZeroAddress();
        _claim(roundList, to);
    }

    function _claim(uint256[] calldata roundList, address to) internal noReentry {
        uint256 total;
        for (uint256 i; i < roundList.length; ++i) {
            uint256 round = roundList[i];
            uint256 amt = claimable(round, msg.sender);
            if (amt == 0) continue;
            claimed[round][msg.sender] = true;
            total += amt;
            emit Claimed(round, msg.sender, amt);
        }
        if (total == 0) revert BadAmount();
        (bool ok, ) = to.call{value: total}("");
        if (!ok) revert TransferFailed();
    }

    // ------------------------------------------------------------------ frais et réglages

    /// @notice Envoie les frais accumulés à la trésorerie. N'importe qui peut l'appeler.
    function sweepFees() external noReentry {
        uint256 amt = feesOwed;
        if (amt == 0) revert BadAmount();
        feesOwed = 0;
        (bool ok, ) = treasury.call{value: amt}("");
        if (!ok) revert TransferFailed();
    }

    function setConfig(address treasury_, uint16 feeBps_, uint256 minBet_, uint256 maxBet_, bool paused_) external onlyOwner {
        if (feeBps_ > MAX_FEE_BPS) revert BadFee();
        if (treasury_ == address(0)) revert ZeroAddress();
        treasury = treasury_;
        feeBps = feeBps_;
        minBet = minBet_;
        maxBet = maxBet_;
        paused = paused_;
        emit Config(treasury_, feeBps_, minBet_, maxBet_, paused_);
    }

    /// @notice Changer de robot : annoncé publiquement, effectif seulement après 24 h, et jamais pour une ronde déjà ouverte.
    function proposeKeeper(address keeper_) external onlyOwner {
        if (keeper_ == address(0)) revert ZeroAddress();
        pendingKeeper = keeper_;
        pendingKeeperAt = block.timestamp + KEEPER_DELAY;
        emit KeeperProposed(keeper_, pendingKeeperAt);
    }

    /// @notice N'importe qui peut activer le robot annoncé une fois le délai passé.
    function activateKeeper() external {
        if (pendingKeeper == address(0) || block.timestamp < pendingKeeperAt) revert NotReady();
        keeper = pendingKeeper;
        pendingKeeper = address(0);
        emit KeeperChanged(keeper);
    }

    /// @notice Propriété en deux temps : le nouveau propriétaire doit accepter.
    function transferOwnership(address owner_) external onlyOwner {
        if (owner_ == address(0)) revert ZeroAddress();
        pendingOwner = owner_;
        emit OwnerProposed(owner_);
    }

    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert NotOwner();
        owner = pendingOwner;
        pendingOwner = address(0);
        emit OwnerChanged(owner);
    }

    receive() external payable { revert BadAmount(); }
}
