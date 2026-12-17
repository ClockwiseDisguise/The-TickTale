import { createContext, useContext } from 'react';

/** 只有独立的线下局体验页提供此回调。 */
export const GuestExit = createContext<(() => void) | undefined>(undefined);
export const useGuestExit = () => useContext(GuestExit);
