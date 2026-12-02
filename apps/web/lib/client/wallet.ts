'use client';

import { createContext, useContext } from 'react';

/** Opens the wallet picker. Set by AppProviders. */
export const ConnectContext = createContext<() => void>(() => {});
export const useConnectWallet = () => useContext(ConnectContext);
