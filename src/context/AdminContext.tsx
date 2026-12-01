"use client";

import { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from "react";

const ADMIN_PIN = "1234";
const STORAGE_KEY = "kortq_admin";

interface AdminContextValue {
  isAdmin: boolean;
  unlock: (pin: string) => boolean;
  lock: () => void;
}

const AdminContext = createContext<AdminContextValue | null>(null);

const ADMIN_CHANGE_EVENT = "kortq-admin-change";

function subscribeAdmin(onChange: () => void) {
  window.addEventListener(ADMIN_CHANGE_EVENT, onChange);
  return () => window.removeEventListener(ADMIN_CHANGE_EVENT, onChange);
}

export function AdminProvider({ children }: { children: React.ReactNode }) {
  const isAdmin = useSyncExternalStore(
    subscribeAdmin,
    () => window.localStorage.getItem(STORAGE_KEY) === "1",
    () => false,
  );

  const unlock = useCallback((pin: string) => {
    if (pin === ADMIN_PIN) {
      window.localStorage.setItem(STORAGE_KEY, "1");
      window.dispatchEvent(new Event(ADMIN_CHANGE_EVENT));
      return true;
    }
    return false;
  }, []);

  const lock = useCallback(() => {
    window.localStorage.removeItem(STORAGE_KEY);
    window.dispatchEvent(new Event(ADMIN_CHANGE_EVENT));
  }, []);

  const value = useMemo(() => ({ isAdmin, unlock, lock }), [isAdmin, unlock, lock]);

  return <AdminContext.Provider value={value}>{children}</AdminContext.Provider>;
}

export function useAdmin(): AdminContextValue {
  const ctx = useContext(AdminContext);
  if (!ctx) throw new Error("useAdmin must be used within an AdminProvider");
  return ctx;
}
