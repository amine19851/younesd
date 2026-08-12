/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        primary: '#6366f1', // Indigo-500 — matches @theme in index.css
        secondary: '#0f172a', // Slate-900
        accent: '#f59e0b', // Amber-500
      },
    },
  },
  plugins: [],
};
