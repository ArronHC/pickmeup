/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: [
    './index.html',
    './index.tsx',
    './App.tsx',
    './components/**/*.{ts,tsx}',
    './hooks/**/*.{ts,tsx}',
    './services/**/*.{ts,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        glass: {
          light: 'rgba(255, 255, 255, 0.88)',
          dark: 'rgba(15, 23, 42, 0.92)',
          border: 'rgba(255, 255, 255, 0.5)',
          borderDark: 'rgba(255, 255, 255, 0.08)',
        },
      },
    },
  },
  plugins: [],
};
