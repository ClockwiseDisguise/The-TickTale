import { createContext, useContext } from 'react';

/** 线下说书和手动模拟的临时游客局共用退出流程。 */
export const GuestExit = createContext<(() => void) | undefined>(undefined);
export const useGuestExit = () => useContext(GuestExit);
