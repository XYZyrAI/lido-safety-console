import type { Address } from "viem";
import type { BeaconSpecConstants } from "./types.js";

export const TOOL_VERSION = "0.1.0";
export const SCHEMA_VERSION = "1.0.0" as const;
export const MAINNET_CHAIN_ID = 1;
export const ZERO_ADDRESS: Address = "0x0000000000000000000000000000000000000000";

export const DEFAULT_RPC_URLS: readonly string[] = [
  "https://ethereum-rpc.publicnode.com",
  "https://cloudflare-eth.com",
  "https://eth.drpc.org",
];

export const DEFAULT_BEACON_URL = "https://ethereum-beacon-api.publicnode.com";
export const DEFAULT_ROUTESCAN_URL = "https://api.routescan.io/v2/network/mainnet/evm/1/etherscan/api";

export const CONTRACTS = {
  circuitBreakerLip34: {
    address: "0x6019CB557978296BA3C08a7B73225C0975DFB2F7" as Address,
    deployBlock: 24993190,
  },
  circuitBreakerLidoLend: {
    address: "0xd0A81A130a303237d338A0b5835edcB011Ab3afd" as Address,
    deployBlock: 26291263,
  },
  delegationFactory: {
    address: "0xD990770eB2B4b6062EDdB06892fF179C693b46e6" as Address,
    deployBlock: 25875135,
  },
  oracleReportSanityChecker: {
    address: "0x147f8d3cf3004FAf9Bf94E88B54b6C06De507be9" as Address,
    deployBlock: 25437712,
  },
  twg: {
    address: "0xDC00116a0D3E064427dA2600449cfD2566B3037B" as Address,
    deployBlock: 23346245,
  },
  consolidationGateway: {
    address: "0x17be979344f2c2cC806229a532D92f8742C10462" as Address,
    deployBlock: 25437713,
  },
  topUpGateway: {
    address: "0x3FC2C71579D80790Aaa3fc7Be8B66ac39dC57374" as Address,
    deployBlock: 25437710,
  },
  consolidationBus: {
    address: "0xd907CE33B4Be423823d1CFFe80BD147E8b8554C8" as Address,
    deployBlock: 25437721,
  },
  lidoLocator: "0xC1d0b3DE6792Bf6b4b37EccdcC24e45978Cfd2Eb" as Address,
  stETH: "0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84" as Address,
  wstETH: "0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0" as Address,
  withdrawalQueue: "0x889edC2eDab5f40e902b864aD4d7AdE8E412F9B1" as Address,
  stakingRouter: "0xFdDf38947aFB03C621C71b06C9C70bce73f12999" as Address,
  accountingOracle: "0x852deD011285fe67063a08005c71a85690503Cee" as Address,
  vebo: "0x0De4Ea0184c2ad0BacA7183356Aea5B8d5Bf5c6e" as Address,
  dualGovernance: "0xC1db28B3301331277e307FDCfF8DE28242A4486E" as Address,
  emergencyProtectedTimelock: "0xCE0425301C85c5Ea2A0873A2dEe44d78E02D2316" as Address,
  aragonAgent: "0x3e40D73EB977Dc6a537aF587D48316feE66E9C8c" as Address,
  evmScriptExecutor: "0xFE5986E06210aC1eCC1aDCafc0cc7f8D63B3F977" as Address,
} as const;

export const EVENT_TOPICS = {
  pauserSet: "0xd92c3c28ed17463268f864776463c4c2154f89b18156d3edf77c0e37d0476913",
  heartbeatUpdated: "0x4ea9e94baeeb3668b47d8d9b4cc8f5a1784d783dd263d7d76f8c10d6a10aed44",
  pauseTriggered: "0x9628d25c6e4299393a2779652c1df703eb599acae5fc406c6ef98e92c9ccd93e",
  delegationContractDeployed: "0xe0492367084397d062fb1fd206e77935374b90a1465ced1fd4343e3903764f68",
} as const;

export const THRESHOLDS = {
  heartbeatWarnSec: 7n * 86400n,
  heartbeatCriticalSec: 48n * 3600n,
  delegateLowGasWei: 50_000_000_000_000_000n, // 0.05 ETH
  gatewayWarnPct: 10,
  gatewayCriticalPct: 5,
  vote208ProposedConsolidationLimitEthPerDay: 148_275,
  estimatedClRewardsEthPerDay: 1_000,
  defaultReferenceActiveStakeEth: 44_380_000, // t/12260 Dec 4, 2026 baseline (labeled spec_reference)
  referenceActiveStakesEth: [44_000_000, 44_380_000, 44_560_000, 50_000_000, 60_000_000] as const,
} as const;

export const DEFAULT_FULU_SPEC: BeaconSpecConstants = {
  configName: "mainnet-fulu-reference",
  secondsPerSlot: 12,
  slotsPerEpoch: 32,
  epochsPerDay: 225,
  churnLimitQuotient: 65_536,
  minPerEpochChurnLimitElectraEth: 128,
  maxPerEpochActivationExitChurnLimitEth: 256,
  maxEffectiveBalanceElectraEth: 2_048,
  minActivationBalanceEth: 32,
  source: "spec_reference",
};

export interface CanonicalEdfEntry {
  label: string;
  address: Address;
  owner: Address;
  delegate: Address;
  cooldown: number;
}

// Seeded from lidofinance/core/master/deployed-mainnet.json (verified Dec 19, 2026)
export const CANONICAL_EDF_DEPLOYMENTS: readonly CanonicalEdfEntry[] = [
  { label: "lido-dev-team", address: "0x915F0Fa50E1af761B113b41c79ab33Bf4734C36E", owner: "0x2E6e175F57D7a18b3CA5490844034600FC18EF83", delegate: "0x5ecf14e7a3831D44e2F7d4542Ba98C6c96E47420", cooldown: 172800 },
  { label: "p2p", address: "0xe387Ba1d5C9f6306eCe9ac949C7fB6233dD5411E", owner: "0x1E8518cd5835B6775F902e1451a3Dd7b02EB3e8A", delegate: "0xAEbd3E0c29111C02166FB2d560f7158a6ccE6841", cooldown: 172800 },
  { label: "staking-facilities", address: "0x35506190Ca6df385aA6Bc4a970646dd4f49426c1", owner: "0x3d49967d09637B83E465Cc32b1C5d968e3d34eA8", delegate: "0x06d6c4F26354aA1426c0Abd79A5f18A5d5fF684f", cooldown: 172800 },
  { label: "blockscape", address: "0xDc1579636686C082fc3b00B9EB25259A110D0C44", owner: "0xFcBC1BB96b3F521fe7BFD1E2E309eC032F078fDE", delegate: "0x6aF45f506fD171994D26d014Fc079137532Db219", cooldown: 172800 },
  { label: "stakefish", address: "0x031E597BcF680f1f2293b119b4b2B14096B15497", owner: "0xaB61339Cb8A5BBED2dEaC4D2c6E71B912919aBdB", delegate: "0xA4512893C5B8BCD8E7AE1cAa56b8402951720D14", cooldown: 172800 },
  { label: "stakely", address: "0x6A22d74a816662078f2371A7138E7614874cd61d", owner: "0xce0F8F5019856D79840F9463b5D05c44c7d9B791", delegate: "0xc04c1979e37e53FD21E40bd089D311EEfFdb4E00", cooldown: 172800 },
  { label: "depositor-bot", address: "0x6Aa249bA53A3abcaC52F91146583B3eE2Ee4C7F5", owner: "0x2E6e175F57D7a18b3CA5490844034600FC18EF83", delegate: "0x2df4013EF30b09100A027192E700114cD0D13900", cooldown: 172800 },
  { label: "oracle-member-01", address: "0xE75A431A98487DC69A14Bdd13d858E3238e9C1b3", owner: "0x772E9D0387671Ce641f17FD1fCFB3a9cE8ED05fB", delegate: "0x5595033F304217aFDB8ffB35E42C22B72184730b", cooldown: 172800 },
  { label: "oracle-member-02", address: "0xc77d0Bf3AA4778E36a89CDC8bbc9c34d8060637d", owner: "0x84225B558e224dc6C38f4eda1d3591fE6b5E34aa", delegate: "0x82A821E8a2585D1AC8f346BE7Da6995490d21Ca6", cooldown: 172800 },
  { label: "oracle-member-03", address: "0xc7442d4d8F3FfEa0fA4a18Ad3062c8137cE21749", owner: "0x035AcCF7E230f32028a1134134A035dda567C86e", delegate: "0x7abC999C7E1f22a7E12b2A1024bC17676FE18b4b", cooldown: 172800 },
  { label: "oracle-member-04", address: "0x56B3eA8016Da18C6E8CD8135492d242F0dE0DBBC", owner: "0x6057526Da2Dc9Bd23a3C6F1b15C74De2D7593378", delegate: "0x5416CAAb6f37BF81cb2dc7ce0a363AfB9DD92d57", cooldown: 172800 },
  { label: "oracle-member-05", address: "0x4E3F2DEeb59eB9a205D82D17647b3e56422e0FEe", owner: "0x1E8518cd5835B6775F902e1451a3Dd7b02EB3e8A", delegate: "0x565F04cB319EC2295E1fcbBbe5F708687FFcCE75", cooldown: 172800 },
  { label: "oracle-member-06", address: "0xd524101C3c40f71Fce7B9312D299603880a06Bdb", owner: "0x48D10eaec45e330003E62115e56d2A05F29eca70", delegate: "0x4D3aD7E8e591d389B612Fc063f53837E284d3F86", cooldown: 172800 },
  { label: "oracle-member-07", address: "0x99Cd2EF33040879D40BBC77Df81863D97f13C64d", owner: "0x9462A9FfF5646d0b6517D8eac49de49277e89dB9", delegate: "0x375ABa35EA2011Af97b51bd395494C827d1C39BD", cooldown: 172800 },
  { label: "oracle-member-08", address: "0xC4f2704273598d51A0ec76A31C12553ec8f5A891", owner: "0x60D78785B763374bd552F5cE270da77781C6066C", delegate: "0xC10258969442c7957351A0ddc8194D2685B2a2c2", cooldown: 172800 },
  { label: "oracle-member-09", address: "0x5e8Ed9f10307eD6FA793A347e4D0f407D00B9C6f", owner: "0x3F7c24Cc2C91E8BEb20498E61b51a696ffb2AbA5", delegate: "0x2aE828F10DfeE5b4c42f6E61D3d30033D4520753", cooldown: 172800 },
];

export const CANONICAL_EDF_BY_ADDRESS: ReadonlyMap<string, CanonicalEdfEntry> = new Map(
  CANONICAL_EDF_DEPLOYMENTS.map((entry) => [entry.address.toLowerCase(), entry]),
);

// Confirmed lowercase-keyed address labels from lidofinance/core/deployed-mainnet.json & LIVE_ENDPOINTS.md
export const KNOWN_LABELS: Readonly<Record<string, string>> = {
  // Governance / Admins
  "0x3e40d73eb977dc6a537af587d48316fee66e9c8c": "Lido Aragon Agent",
  "0xfe5986e06210ac1ecc1adcafc0cc7f8d63b3f977": "EasyTrack EVMScriptExecutor",
  // Confirmed CircuitBreaker pauser committees
  "0x8772e3a2d86b9347a2688f9bc1808a6d8917760c": "CircuitBreaker Committee",
  "0xc52fc3081123073078698f1eac2f1dc7bd71880f": "CSM Committee",
  "0x2570e0b22ad904501dfb0d49575991acb801dd91": "Consolidation Committee",
  "0x604b13ed638663aa0c1eef0c3482e51f228ba2e1": "Lido Lend Pauser (unlabeled)",
  // Core & Oracles
  "0xc1d0b3de6792bf6b4b37eccdcc24e45978cfd2eb": "LidoLocator",
  "0xae7ab96520de3a18e5e111b5eaab095312d7fe84": "Lido (stETH)",
  "0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0": "wstETH",
  "0x889edc2edab5f40e902b864ad4d7ade8e412f9b1": "WithdrawalQueueERC721",
  "0xfddf38947afb03c621c71b06c9c70bce73f12999": "StakingRouter",
  "0x852ded011285fe67063a08005c71a85690503cee": "AccountingOracle",
  "0x0de4ea0184c2ad0baca7183356aea5b8d5bf5c6e": "VEBO",
  "0x147f8d3cf3004faf9bf94e88b54b6c06de507be9": "OracleReportSanityChecker",
  "0x5db427080200c235f2ae8cd17a7be87921f7ad6c": "LazyOracle (stVaults)",
  // Gateways & Safety
  "0xdc00116a0d3e064427da2600449cfd2566b3037b": "TriggerableWithdrawalsGateway",
  "0x17be979344f2c2cc806229a532d92f8742c10462": "ConsolidationGateway",
  "0x3fc2c71579d80790aaa3fc7be8b66ac39dc57374": "TopUpGateway",
  "0xd907ce33b4be423823d1cffe80bd147e8b8554c8": "ConsolidationBus",
  // CSM 0x01
  "0xda7de2ecddfccc6c3af10108db212acbbf9ea83f": "CSM 0x01 CSModule",
  "0x4d72bff1beac69925f8bd12526a39baab069e5da": "CSM 0x01 Accounting",
  "0xd99cc66fec647e68294c6477b40fc7e0f6f618d0": "CSM 0x01 FeeDistributor",
  "0x4d4074628678bd302921c20573eea1ed38ddf7fb": "CSM 0x01 FeeOracle",
  "0xaa328816027f2d32b9f56d190bc9fa4a5c07637f": "CSM 0x01 ValidatorStrikes",
  "0x610b517d380f287c239c93f8ef6ffbd567aa4ba5": "CSM 0x01 Ejector",
  "0xfce7ab839e55de77730716d05b3553e45ab3a5ba": "CSM 0x01 Verifier",
  "0xb8cd8f059ad7a5db8cafde34aab007317f7156c8": "CSM 0x01 PermissionlessGate",
  "0xb314d4a76c457c93150d308787939063f4cc67e0": "CSM 0x01 VettedGate (ICS)",
  // CSM 0x02
  "0x792cd25e4ae3578375031fb55e048e163a804f7b": "CSM 0x02 CSModule",
  "0x3696ddd942a9e156f5d4728505d1b9a32dcef900": "CSM 0x02 Accounting",
  "0x122cdedd0da630b555050976052c262ea25f8335": "CSM 0x02 FeeDistributor",
  "0x0fb5ec09cc975d8e1af43063e51882798814f311": "CSM 0x02 FeeOracle",
  "0x89bd84481f7679732eaddf7d99d02abd8309df65": "CSM 0x02 ValidatorStrikes",
  "0x2ee500885870b020e84e86a09a5d26d1eeec3e5e": "CSM 0x02 Ejector",
  "0x69b4c32a43565e768794d41b4a265f86de61b861": "CSM 0x02 Verifier",
  "0x78e36353fe904c3685585d9f3204d4aacb3ad506": "CSM 0x02 PermissionlessGate",
  // Curated v2 & Legacy
  "0xda5f930ce326eb5205085d66c72a4e79d60cb8c1": "CuratedModule v2",
  "0x2f91e3a8c5d6593bf4f8403fcfeccd62df59f6f6": "Curated v2 Accounting",
  "0x367d23c756599c20dcc8d6943f4976e8f88d60d7": "Curated v2 FeeDistributor",
  "0x8eefcdbd984c30e472bcbf545783d051cb5114e5": "Curated v2 FeeOracle",
  "0xf4618370a1fbf46905b16c10817c8cfad924d6db": "Curated v2 ValidatorStrikes",
  "0xe181a377a2d2bde9a83f1474bc3db7a412de091e": "Curated v2 Ejector",
  "0x8c9c8c8c91d6de09d256264b33e7c54794feb033": "Curated v2 Verifier",
  "0x55032650b14df07b85bf18a3a3ec8e0af2e028d5": "Curated v1 NOR",
  "0xae7b191a31f627b4eb1d4dac64eab9976995b433": "Simple DVT NOR",
  // Dual Governance & stVaults
  "0xc1db28b3301331277e307fdcff8de28242a4486e": "DualGovernance",
  "0xce0425301c85c5ea2a0873a2dee44d78e02d2316": "EmergencyProtectedTimelock",
  "0x1d201be093d847f6446530efb0e8fb426d176709": "VaultHub",
  "0xc69685e89cefc327b43b7234ac646451b27c544d": "OperatorGrid",
  "0xf4bf42c6d6a0e38825785048124dbad6c9eaaac3": "PredepositGuarantee",
  "0x0000000000000000000000000000000000000000": "None (0x0)",
};

export const DUAL_GOVERNANCE_STATES: Readonly<Record<number, string>> = {
  0: "NotInitialized",
  1: "Normal",
  2: "VetoSignalling",
  3: "VetoSignallingDeactivation",
  4: "VetoCooldown",
  5: "RageQuit",
};
