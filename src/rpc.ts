import { createPublicClient, http, type Address, type PublicClient } from "viem";
import { mainnet } from "viem/chains";
import { DEFAULT_RPC_URLS, MAINNET_CHAIN_ID } from "./config.js";
import type { BlockContext } from "./types.js";
import { sanitizeErrorMessage, sanitizeUrlDisplay } from "./utils.js";

export class ChainIdMismatchError extends Error {
  readonly expected: number;
  readonly observed: number;
  readonly rpcUrl: string;

  constructor(expected: number, observed: number, rpcUrl: string) {
    super(
      `Chain ID mismatch on ${sanitizeUrlDisplay(rpcUrl)}: expected Ethereum Mainnet (${expected}), got ${observed}. Failing closed.`,
    );
    this.name = "ChainIdMismatchError";
    this.expected = expected;
    this.observed = observed;
    this.rpcUrl = sanitizeUrlDisplay(rpcUrl);
  }
}

export function assertMainnetChainId(observedChainId: number, rpcUrl: string): void {
  if (observedChainId !== MAINNET_CHAIN_ID) {
    throw new ChainIdMismatchError(MAINNET_CHAIN_ID, observedChainId, rpcUrl);
  }
}

export interface PinnedRpcSession {
  readonly client: PublicClient;
  readonly context: BlockContext;
  readonly blockNumber: bigint;
  readonly blockTimestamp: bigint;
  readContract<T>(args: {
    address: Address;
    abi: readonly unknown[];
    functionName: string;
    args?: readonly unknown[];
  }): Promise<T>;
  getBalance(address: Address): Promise<bigint>;
  getStorageAt(address: Address, slot: `0x${string}`): Promise<`0x${string}` | undefined>;
  verifyBlockHash(): Promise<void>;
}

function isHistoricalPinUnavailableError(err: unknown): boolean {
  const msg = sanitizeErrorMessage(err).toLowerCase();
  return (
    msg.includes("archive") ||
    msg.includes("missing trie node") ||
    msg.includes("old block") ||
    msg.includes("state is not available") ||
    msg.includes("pruned") ||
    msg.includes("header not found")
  );
}

export async function createPinnedRpcSession(options: {
  rpcUrl?: string;
  timeoutMs?: number;
  retryCount?: number;
}): Promise<PinnedRpcSession> {
  const timeoutMs = options.timeoutMs ?? 12_000;
  const retryCount = options.retryCount ?? 1;
  // If an explicit --rpc URL is supplied, fail closed on that endpoint without silently switching providers.
  const candidates = options.rpcUrl ? [options.rpcUrl] : [...DEFAULT_RPC_URLS];
  const errors: string[] = [];

  for (const url of candidates) {
    const safeUrl = sanitizeUrlDisplay(url);
    const client = createPublicClient({
      chain: mainnet,
      transport: http(url, { timeout: timeoutMs, retryCount, retryDelay: 350 }),
    });
    try {
      const chainId = await client.getChainId();
      assertMainnetChainId(chainId, url);
      const block = await client.getBlock({ blockTag: "latest" });
      if (!block.hash) {
        throw new Error(`RPC ${safeUrl} returned block without hash`);
      }

      const context: BlockContext = {
        chainId,
        rpcUrl: safeUrl,
        blockNumber: block.number,
        blockHash: block.hash,
        blockTimestamp: block.timestamp,
        pinnedAtBlock: true,
        blockSkewed: false,
        hashVerified: false,
        reorgDetected: false,
        pinWarning: null,
        checkedBlockHashAfter: null,
      };

      const markUnpinned = (reason: string): void => {
        if (context.pinnedAtBlock) {
          context.pinnedAtBlock = false;
          context.blockSkewed = true;
          context.pinWarning = `Historical block pin unavailable on ${safeUrl} (${reason}); remaining reads used latest block tag (mixed-block skew possible vs blockTimestamp #${block.number.toString()}).`;
        }
      };

      const session: PinnedRpcSession = {
        client,
        context,
        blockNumber: block.number,
        blockTimestamp: block.timestamp,
        async readContract<T>(callArgs: {
          address: Address;
          abi: readonly unknown[];
          functionName: string;
          args?: readonly unknown[];
        }): Promise<T> {
          const base = {
            address: callArgs.address,
            abi: callArgs.abi,
            functionName: callArgs.functionName,
            ...(callArgs.args ? { args: callArgs.args } : {}),
          };
          if (context.pinnedAtBlock) {
            try {
              const result = await client.readContract({
                ...(base as Parameters<typeof client.readContract>[0]),
                blockNumber: block.number,
              });
              return result as T;
            } catch (err) {
              if (!isHistoricalPinUnavailableError(err)) throw err;
              markUnpinned(sanitizeErrorMessage(err));
            }
          }
          const fallback = await client.readContract(base as Parameters<typeof client.readContract>[0]);
          return fallback as T;
        },
        async getBalance(address: Address): Promise<bigint> {
          if (context.pinnedAtBlock) {
            try {
              return await client.getBalance({ address, blockNumber: block.number });
            } catch (err) {
              if (!isHistoricalPinUnavailableError(err)) throw err;
              markUnpinned(sanitizeErrorMessage(err));
            }
          }
          return client.getBalance({ address });
        },
        async getStorageAt(address: Address, slot: `0x${string}`): Promise<`0x${string}` | undefined> {
          if (context.pinnedAtBlock) {
            try {
              return await client.getStorageAt({ address, slot, blockNumber: block.number });
            } catch (err) {
              if (!isHistoricalPinUnavailableError(err)) throw err;
              markUnpinned(sanitizeErrorMessage(err));
            }
          }
          return client.getStorageAt({ address, slot });
        },
        async verifyBlockHash(): Promise<void> {
          try {
            const after = await client.getBlock({ blockNumber: block.number });
            context.checkedBlockHashAfter = after.hash ?? null;
            if (!after.hash) {
              context.hashVerified = false;
              context.pinnedAtBlock = false;
              context.pinWarning = context.pinWarning
                ? `${context.pinWarning} Post-scan block hash check returned empty hash.`
                : `Post-scan block hash check returned empty hash for block #${block.number.toString()}.`;
            } else if (after.hash.toLowerCase() !== block.hash.toLowerCase()) {
              context.hashVerified = false;
              context.reorgDetected = true;
            } else {
              context.hashVerified = true;
            }
          } catch (err) {
            context.hashVerified = false;
            context.pinnedAtBlock = false;
            context.pinWarning = context.pinWarning
              ? `${context.pinWarning} Post-scan block hash recheck failed: ${sanitizeErrorMessage(err)}`
              : `Post-scan block hash recheck failed: ${sanitizeErrorMessage(err)}`;
          }
        },
      };

      return session;
    } catch (err) {
      if (err instanceof ChainIdMismatchError) {
        // Never mask a wrong-chain error — fail closed immediately.
        throw err;
      }
      errors.push(`${safeUrl}: ${sanitizeErrorMessage(err)}`);
    }
  }

  throw new Error(`All Ethereum Mainnet RPC endpoints failed:\n- ${errors.join("\n- ")}`);
}
