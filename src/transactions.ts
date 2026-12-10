import { PublicKey, type Signer, type TransactionInstruction, type TransactionSignature } from "@solana/web3.js";

import * as addresses from "./addresses.js";
import { ComptokenProof } from "./comptokenProof.js";
import * as methodBuilders from "./methodBuilders.js";
import type { ComptokenProgram, SolanaWorldIdProgram } from "./types.js";
import * as utils from "./utils.js";

export { methodBuilders };

/** extra instructions to run atomically, in the same transaction as the comptoken instruction */
export type ExtraInstructions = {
    /** instructions to run before the comptoken instruction (e.g. compute budget, token account creation) */
    preInstructions?: TransactionInstruction[];
    /** instructions to run after the comptoken instruction */
    postInstructions?: TransactionInstruction[];
    /** additional signers required by `preInstructions`/`postInstructions` */
    signers?: Signer[];
};

interface RpcBuilder {
    preInstructions(ixs: TransactionInstruction[]): RpcBuilder;
    postInstructions(ixs: TransactionInstruction[]): RpcBuilder;
    signers(signers: Signer[]): RpcBuilder;
    rpc(): Promise<TransactionSignature>;
}

function sendRpc(
    builder: RpcBuilder,
    { preInstructions = [], postInstructions = [], signers = [] }: ExtraInstructions,
): Promise<TransactionSignature> {
    return builder.preInstructions(preInstructions).postInstructions(postInstructions).signers(signers).rpc();
}

export async function addLiquidity({
    program,
    accounts: {
        pool = addresses.getCompUsdcPoolAddresses(program), //
    } = {},
    ...extras
}: {
    program: ComptokenProgram;
    accounts?: {
        pool?: Omit<addresses.CompUsdcPoolAddresses, "poolState">;
    };
} & ExtraInstructions): Promise<TransactionSignature> {
    return sendRpc(methodBuilders.addLiquidityBuilder({ program, accounts: { pool } }), extras);
}

export async function collect({
    program,
    accounts: {
        userWallet,
        userUnstakedTokenAccount = addresses.getUserUnstakedAssociatedTokenAddress(program, userWallet.publicKey), //
    },
    ...extras
}: {
    program: ComptokenProgram;
    accounts: {
        userWallet: Signer;
        userUnstakedTokenAccount?: PublicKey;
    };
} & ExtraInstructions): Promise<TransactionSignature> {
    return sendRpc(
        methodBuilders.collectBuilder({ program, accounts: { userWallet, userUnstakedTokenAccount } }),
        extras,
    );
}

export async function createUserDataAccount({
    program,
    capacity = 0,
    accounts: {
        userWallet,
        payer = userWallet, //
    },
    ...extras
}: {
    program: ComptokenProgram;
    capacity?: number;
    accounts: {
        userWallet: Signer;
        payer?: Signer;
    };
} & ExtraInstructions): Promise<TransactionSignature> {
    return sendRpc(
        methodBuilders.createUserDataAccountBuilder({ program, capacity, accounts: { userWallet, payer } }),
        extras,
    );
}

export async function dailyDistribution({
    program,
    ...extras
}: {
    program: ComptokenProgram;
} & ExtraInstructions): Promise<TransactionSignature> {
    return sendRpc(methodBuilders.dailyDistributionBuilder({ program }), extras);
}

function syncValidBlockhashesRPC({
    program,
    ...extras
}: {
    program: ComptokenProgram;
} & ExtraInstructions): Promise<TransactionSignature> {
    return sendRpc(methodBuilders.syncValidBlockhashesBuilder({ program }), extras);
}

/**
 * Helper to sync valid blockhashes by calling the syncValidBlockhashes instruction and parsing the return data.
 * Unlike other instructions, this does not just submit a transaction; it also retrieves and decodes the return data.
 *
 * to manually retrieve valid blockhashes, use {@link utils.syncValidBlockhashesReturn|syncValidBlockhashesReturn} on the returned signature.
 */
export async function syncValidBlockhashes({
    program,
    ...extras
}: {
    program: ComptokenProgram;
} & ExtraInstructions): Promise<{ sig: TransactionSignature; result: { announced: Buffer; valid: Buffer } }> {
    const sig = await syncValidBlockhashesRPC({ program, ...extras });
    const result = await utils.syncValidBlockhashesReturn({ program, sig });
    return { sig, result };
}

export async function resizeUserDataAccount({
    program,
    newCapacity,
    accounts: {
        userWallet,
        payer = userWallet, //
    },
    ...extras
}: {
    program: ComptokenProgram;
    newCapacity: number;
    accounts: {
        userWallet: Signer;
        payer?: Signer;
    };
} & ExtraInstructions): Promise<TransactionSignature> {
    return sendRpc(
        methodBuilders.resizeUserDataAccountBuilder({ program, newCapacity, accounts: { userWallet, payer } }),
        extras,
    );
}

type ReverifyArgs = {
    program: ComptokenProgram;
    solanaWorldIdProgram: SolanaWorldIdProgram;
    rootHash: Buffer;
    nullifierHash: Buffer;
    proof: Buffer;
    accounts: {
        userWallet: Signer;
    };
} & ExtraInstructions;

/**
 * fetches the user's data to decide whether globalData is needed (only when verification is `unverified`).
 * the fetch happens before the transaction is sent, so it does not see the effects of `preInstructions`.
 * use {@link reverifyTransfer} or {@link reverifySameAccount} to skip the fetch.
 */
export async function reverify({
    program,
    solanaWorldIdProgram,
    rootHash,
    nullifierHash,
    proof,
    accounts: {
        userWallet, //
    },
    ...extras
}: ReverifyArgs): Promise<TransactionSignature> {
    const userData = await program.account.userData.fetch(addresses.getUserDataAddress(program, userWallet.publicKey));
    if ("unverified" in userData.verification) {
        return reverifyTransfer({
            program,
            solanaWorldIdProgram,
            rootHash,
            nullifierHash,
            proof,
            accounts: { userWallet },
            ...extras,
        });
    }
    return reverifySameAccount({
        program,
        solanaWorldIdProgram,
        rootHash,
        nullifierHash,
        proof,
        accounts: { userWallet },
        ...extras,
    });
}

/**
 * reverify a World ID onto an account whose verification is `unverified` (e.g. moving a World ID to a new wallet); requires globalData.
 * World ID must not already be bound to another account
 */
export async function reverifyTransfer({
    program,
    solanaWorldIdProgram,
    rootHash,
    nullifierHash,
    proof,
    accounts: {
        userWallet, //
    },
    ...extras
}: ReverifyArgs): Promise<TransactionSignature> {
    return sendRpc(
        methodBuilders.reverifyBuilder({
            program,
            solanaWorldIdProgram,
            rootHash,
            nullifierHash,
            proof,
            accounts: { userWallet, globalData: addresses.getGlobalDataAddress(program) },
        }),
        extras,
    );
}

/**
 * reverify the same World ID on the account it is already bound to; does not pass globalData.
 */
export async function reverifySameAccount({
    program,
    solanaWorldIdProgram,
    rootHash,
    nullifierHash,
    proof,
    accounts: {
        userWallet, //
    },
    ...extras
}: ReverifyArgs): Promise<TransactionSignature> {
    return sendRpc(
        methodBuilders.reverifyBuilder({
            program,
            solanaWorldIdProgram,
            rootHash,
            nullifierHash,
            proof,
            accounts: { userWallet, globalData: null },
        }),
        extras,
    );
}

export async function stake({
    program,
    amount,
    accounts: {
        userWallet,
        userUnstakedTokenAccount = addresses.getUserUnstakedAssociatedTokenAddress(program, userWallet.publicKey), //
    },
    ...extras
}: {
    program: ComptokenProgram;
    amount: number;
    accounts: {
        userWallet: Signer;
        userUnstakedTokenAccount?: PublicKey;
    };
} & ExtraInstructions): Promise<TransactionSignature> {
    return sendRpc(
        methodBuilders.stakeBuilder({ program, amount, accounts: { userWallet, userUnstakedTokenAccount } }),
        extras,
    );
}

export async function submitMiningProof({
    program,
    proof,
    accounts: {
        userWallet,
        userUnstakedTokenAccount = addresses.getUserUnstakedAssociatedTokenAddress(program, userWallet.publicKey), //
    },
    ...extras
}: {
    program: ComptokenProgram;
    proof: ComptokenProof;
    accounts: {
        userWallet: Signer;
        userUnstakedTokenAccount?: PublicKey;
    };
} & ExtraInstructions): Promise<TransactionSignature> {
    return sendRpc(
        methodBuilders.submitMiningProofBuilder({
            program,
            proof,
            accounts: { userWallet, userUnstakedTokenAccount },
        }),
        extras,
    );
}

export async function unstake({
    program,
    amount,
    accounts: {
        userWallet,
        userUnstakedTokenAccount = addresses.getUserUnstakedAssociatedTokenAddress(program, userWallet.publicKey), //
    },
    ...extras
}: {
    program: ComptokenProgram;
    amount: number;
    accounts: {
        userWallet: Signer;
        userUnstakedTokenAccount?: PublicKey;
    };
} & ExtraInstructions): Promise<TransactionSignature> {
    return sendRpc(
        methodBuilders.unstakeBuilder({ program, amount, accounts: { userWallet, userUnstakedTokenAccount } }),
        extras,
    );
}

export async function unverifyWithProofRecovery({
    program,
    solanaWorldIdProgram,
    rootHash,
    nullifierHash,
    proof,
    accounts: {
        user, //
    },
    ...extras
}: {
    program: ComptokenProgram;
    solanaWorldIdProgram: SolanaWorldIdProgram;
    rootHash: Buffer;
    nullifierHash: Buffer;
    proof: Buffer;
    accounts: {
        user: PublicKey;
    };
} & ExtraInstructions): Promise<TransactionSignature> {
    return sendRpc(
        methodBuilders.unverifyWithProofRecoveryBuilder({
            program,
            solanaWorldIdProgram,
            rootHash,
            nullifierHash,
            proof,
            accounts: { user },
        }),
        extras,
    );
}

export async function unverifyWithWalletSignature({
    program,
    nullifierHash,
    accounts: {
        userWallet, //
    },
    ...extras
}: {
    program: ComptokenProgram;
    nullifierHash: Buffer;
    accounts: {
        userWallet: Signer;
    };
} & ExtraInstructions): Promise<TransactionSignature> {
    return sendRpc(
        methodBuilders.unverifyWithWalletSignatureBuilder({ program, nullifierHash, accounts: { userWallet } }),
        extras,
    );
}

export async function verify({
    program,
    solanaWorldIdProgram,
    rootHash,
    nullifierHash,
    proof,
    accounts: {
        userWallet,
        userUnstakedTokenAccount = addresses.getUserUnstakedAssociatedTokenAddress(program, userWallet.publicKey),
        payer = userWallet,
    },
    ...extras
}: {
    program: ComptokenProgram;
    solanaWorldIdProgram: SolanaWorldIdProgram;
    rootHash: Buffer;
    nullifierHash: Buffer;
    proof: Buffer;
    accounts: {
        userWallet: Signer;
        userUnstakedTokenAccount?: PublicKey;
        payer?: Signer;
    };
} & ExtraInstructions): Promise<TransactionSignature> {
    return sendRpc(
        methodBuilders.verifyBuilder({
            program,
            solanaWorldIdProgram,
            rootHash,
            nullifierHash,
            proof,
            accounts: { userWallet, userUnstakedTokenAccount, payer },
        }),
        extras,
    );
}

// special helper to get total comptoken balance (staked + unstaked) for a user

export async function getComptokenBalance({
    program,
    user,
    userUnstakedTokenAccount = addresses.getUserUnstakedAssociatedTokenAddress(program, user),
}: {
    program: ComptokenProgram;
    user: PublicKey;
    userUnstakedTokenAccount?: PublicKey;
}): Promise<number> {
    const userStakedTokenAccount = addresses.getUserStakedTokensAddress(program, user);

    const [stakedAccountInfo, unstakedAccountInfo] = await Promise.all([
        program.provider.connection.getTokenAccountBalance(userStakedTokenAccount),
        program.provider.connection.getTokenAccountBalance(userUnstakedTokenAccount),
    ]);

    const stakedAmount = Number(stakedAccountInfo.value.amount);
    const unstakedAmount = Number(unstakedAccountInfo.value.amount);

    return stakedAmount + unstakedAmount;
}
