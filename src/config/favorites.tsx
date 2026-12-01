import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
} from 'react';
import { useAuth } from './auth';
import { useTenant } from './tenant';
import {
  type FavoriteRecord,
  getFavoritePropertyKey,
  createFavoriteRecord,
  loadLocalFavorites,
  saveLocalFavorites,
  loadUserFavorites,
  addFavoriteToCloud,
  removeFavoriteFromCloud,
  clearFavoritesInCloud,
} from '../utils/favoritesService';

interface FavoritesContextValue {
  favorites: FavoriteRecord[];
  favoritesCount: number;
  loading: boolean;
  isCloudSynced: boolean;
  isFavorite: (prop: any) => boolean;
  toggleFavorite: (prop: any) => Promise<boolean>;
  clearAllFavorites: () => Promise<void>;
}

const FavoritesContext = createContext<FavoritesContextValue | null>(null);

export const FavoritesProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const { tenant } = useTenant();
  const userId = user?.id || null;
  const isDemoSession = Boolean(user?.isDemoSession);

  const [favorites, setFavorites] = useState<FavoriteRecord[]>(() => loadLocalFavorites(userId));
  const [loading, setLoading] = useState<boolean>(false);
  const [isCloudSynced, setIsCloudSynced] = useState<boolean>(false);

  const favoritesRef = useRef<FavoriteRecord[]>(favorites);
  favoritesRef.current = favorites;

  useEffect(() => {
    let active = true;
    setLoading(true);
    loadUserFavorites(userId, isDemoSession, tenant.id)
      .then((res) => {
        if (!active) return;
        setFavorites(res.items);
        setIsCloudSynced(res.syncedWithCloud);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [userId, isDemoSession, tenant.id]);

  const favoriteKeySet = useMemo(
    () => new Set(favorites.map((item) => item.property_key)),
    [favorites]
  );

  const isFavorite = useCallback(
    (prop: any): boolean => {
      const key = getFavoritePropertyKey(prop);
      return Boolean(key && favoriteKeySet.has(key));
    },
    [favoriteKeySet]
  );

  const toggleFavorite = useCallback(
    async (prop: any): Promise<boolean> => {
      const key = getFavoritePropertyKey(prop);
      if (!key) return false;

      const current = favoritesRef.current;
      const alreadyExists = current.some((item) => item.property_key === key);

      if (alreadyExists) {
        const next = current.filter((item) => item.property_key !== key);
        setFavorites(next);
        saveLocalFavorites(next, userId);

        if (userId && !isDemoSession) {
          await removeFavoriteFromCloud(key, userId);
        }
        return false;
      }

      const record = createFavoriteRecord(prop);
      if (!record) return false;

      const next = [record, ...current];
      setFavorites(next);
      saveLocalFavorites(next, userId);

      if (userId && !isDemoSession) {
        await addFavoriteToCloud(record, userId, tenant.id);
      }
      return true;
    },
    [userId, isDemoSession, tenant.id]
  );

  const clearAllFavorites = useCallback(async (): Promise<void> => {
    setFavorites([]);
    saveLocalFavorites([], userId);
    if (userId && !isDemoSession) {
      await clearFavoritesInCloud(userId);
    }
  }, [userId, isDemoSession]);

  return (
    <FavoritesContext.Provider
      value={{
        favorites,
        favoritesCount: favorites.length,
        loading,
        isCloudSynced,
        isFavorite,
        toggleFavorite,
        clearAllFavorites,
      }}
    >
      {children}
    </FavoritesContext.Provider>
  );
};

export function useFavorites(): FavoritesContextValue {
  const ctx = useContext(FavoritesContext);
  if (!ctx) {
    throw new Error('useFavorites deve ser utilizado dentro de FavoritesProvider');
  }
  return ctx;
}
