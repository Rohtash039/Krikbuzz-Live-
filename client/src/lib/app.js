// What every page needs: who is signed in, how to say something, and how to sign in.
import { createContext, useContext } from 'react';

export const AppContext = createContext(null);
export const useApp = () => useContext(AppContext);
