import { useState, useEffect, useCallback } from 'react';
import { SmsReader, isNativePlatform } from '../services/smsService';

const syncNativeSystemBar = (dark: boolean) => {
  if (!isNativePlatform()) return;
  void SmsReader.setSystemBarStyle({ dark }).catch(() => {
    // 非原生或未实现时静默忽略
  });
};

export function useTheme() {
  const [isDarkMode, setIsDarkMode] = useState(false);

  useEffect(() => {
    const savedTheme = localStorage.getItem('theme');
    const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const shouldUseDark = savedTheme === 'dark' || (!savedTheme && systemDark);

    setIsDarkMode(shouldUseDark);
    document.documentElement.classList.toggle('dark', shouldUseDark);
    syncNativeSystemBar(shouldUseDark);
  }, []);

  const toggleTheme = useCallback(() => {
    setIsDarkMode((previousMode) => {
      const nextMode = !previousMode;
      document.documentElement.classList.toggle('dark', nextMode);
      localStorage.setItem('theme', nextMode ? 'dark' : 'light');
      syncNativeSystemBar(nextMode);
      return nextMode;
    });
  }, []);

  return { isDarkMode, toggleTheme };
}
