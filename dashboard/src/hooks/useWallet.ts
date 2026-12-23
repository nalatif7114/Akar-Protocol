import { BrowserProvider, getAddress, type Signer } from "ethers";
import { useCallback, useEffect, useState } from "react";

import { appConfig } from "../config";

export interface WalletState {
  available: boolean;
  account: string | null;
  chainId: number | null;
  provider: BrowserProvider | null;
  signer: Signer | null;
  connecting: boolean;
  switching: boolean;
  isCorrectChain: boolean;
  error: string | null;
  connect: () => Promise<void>;
  switchToConfiguredChain: () => Promise<void>;
  clearError: () => void;
}

function walletErrorMessage(error: unknown): string {
  if (error && typeof error === "object") {
    const record = error as { code?: unknown; message?: unknown };
    if (String(record.code) === "4001") return "Permintaan wallet ditolak.";
    if (typeof record.message === "string" && record.message.trim()) {
      return record.message.split("\n")[0]?.slice(0, 220) ?? "Terjadi kesalahan wallet.";
    }
  }
  return "Terjadi kesalahan wallet.";
}

function chainParams() {
  if (appConfig.chainId === 84532) {
    return {
      chainId: "0x14a34",
      chainName: "Base Sepolia",
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
      rpcUrls: [appConfig.network.rpcUrl],
      blockExplorerUrls: ["https://sepolia.basescan.org"],
    };
  }
  return {
    chainId: "0x7a69",
    chainName: "Anvil Local",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: [appConfig.network.rpcUrl],
  };
}

export function useWallet(): WalletState {
  const [available] = useState(() => typeof window !== "undefined" && Boolean(window.ethereum));
  const [account, setAccount] = useState<string | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [provider, setProvider] = useState<BrowserProvider | null>(null);
  const [signer, setSigner] = useState<Signer | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const syncFromEth = useCallback(async (accountsOverride?: string[]) => {
    const eth = window.ethereum;
    if (!eth) return;
    try {
      const accounts =
        accountsOverride ?? ((await eth.request({ method: "eth_accounts" })) as string[]);
      const chainHex = (await eth.request({ method: "eth_chainId" })) as string;
      const parsedChain = Number.parseInt(chainHex, 16);
      if (Number.isFinite(parsedChain)) setChainId(parsedChain);

      if (!Array.isArray(accounts) || accounts.length === 0) {
        setAccount(null);
        setProvider(null);
        setSigner(null);
        return;
      }

      const browserProvider = new BrowserProvider(eth);
      const nextAccount = getAddress(accounts[0]);
      const nextSigner = await browserProvider.getSigner(nextAccount);
      setAccount(nextAccount);
      setProvider(browserProvider);
      setSigner(nextSigner);
    } catch (syncError) {
      setError(walletErrorMessage(syncError));
    }
  }, []);

  useEffect(() => {
    const eth = window.ethereum;
    if (!eth) return;

    void syncFromEth();

    const handleAccountsChanged = (accounts: unknown) => {
      const list = Array.isArray(accounts)
        ? accounts.filter((entry): entry is string => typeof entry === "string")
        : [];
      void syncFromEth(list);
    };
    const handleChainChanged = () => {
      void syncFromEth();
    };

    eth.on?.("accountsChanged", handleAccountsChanged);
    eth.on?.("chainChanged", handleChainChanged);
    return () => {
      eth.removeListener?.("accountsChanged", handleAccountsChanged);
      eth.removeListener?.("chainChanged", handleChainChanged);
    };
  }, [syncFromEth]);

  const connect = useCallback(async () => {
    const eth = window.ethereum;
    if (!eth) {
      setError("Wallet EVM (MetaMask/kompatibel) tidak terdeteksi di browser.");
      return;
    }
    setConnecting(true);
    setError(null);
    try {
      const accounts = (await eth.request({ method: "eth_requestAccounts" })) as string[];
      await syncFromEth(Array.isArray(accounts) ? accounts : []);
    } catch (connectError) {
      setError(walletErrorMessage(connectError));
    } finally {
      setConnecting(false);
    }
  }, [syncFromEth]);

  const switchToConfiguredChain = useCallback(async () => {
    const eth = window.ethereum;
    if (!eth) {
      setError("Wallet EVM tidak tersedia untuk berpindah jaringan.");
      return;
    }
    setSwitching(true);
    setError(null);
    const target = chainParams();
    try {
      try {
        await eth.request({
          method: "wallet_switchEthereumChain",
          params: [{ chainId: target.chainId }],
        });
      } catch (switchError) {
        const code = switchError && typeof switchError === "object"
          ? (switchError as { code?: unknown }).code
          : undefined;
        const message = switchError instanceof Error ? switchError.message : "";
        const notAdded =
          String(code) === "4902" || /unrecognized chain|not added|try adding/i.test(message);
        if (!notAdded) throw switchError;
        await eth.request({
          method: "wallet_addEthereumChain",
          params: [target],
        });
      }
      await syncFromEth();
    } catch (switchFailure) {
      setError(walletErrorMessage(switchFailure));
    } finally {
      setSwitching(false);
    }
  }, [syncFromEth]);

  const clearError = useCallback(() => setError(null), []);

  return {
    available,
    account,
    chainId,
    provider,
    signer,
    connecting,
    switching,
    isCorrectChain: chainId !== null && chainId === appConfig.chainId,
    error,
    connect,
    switchToConfiguredChain,
    clearError,
  };
}
